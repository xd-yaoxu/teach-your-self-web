import { Check, Copy } from 'lucide-react';
import {
  createContext, memo, useContext, useMemo, useRef, useState, type ComponentPropsWithoutRef, type KeyboardEvent, type MouseEvent,
} from 'react';
import ReactMarkdown, { type Components, type Options } from 'react-markdown';
import rehypeHighlight from 'rehype-highlight';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import { cx } from '../lib/format';
import { copyText } from '../lib/hooks';
import { normalizeMath } from '../lib/markdown';

interface Node {
  type: string;
  value?: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: Node[];
}

/**
 * CommonMark refuses to close "**定义：**对于" because punctuation touches a CJK character.
 * Models write that constantly, so pair up the leftover ** markers here.
 */
function remarkCjkStrong() {
  const visit = (node: Node) => {
    if (!node.children) return;
    node.children.forEach(visit);
    if (!node.children.some((child) => child.type === 'text' && child.value?.includes('**'))) return;
    const pieces: (Node | '**')[] = node.children.flatMap((child) =>
      child.type === 'text' && child.value
        ? child.value.split('**').flatMap((value, index): (Node | '**')[] => {
            const text = value ? [{ type: 'text', value }] : [];
            return index ? ['**', ...text] : text;
          })
        : [child],
    );
    const output: Node[] = [];
    for (let index = 0; index < pieces.length; index++) {
      const piece = pieces[index];
      if (piece !== '**') {
        output.push(piece);
        continue;
      }
      const end = pieces.indexOf('**', index + 1);
      if (end > index + 1) {
        output.push({ type: 'strong', children: pieces.slice(index + 1, end) as Node[] });
        index = end;
      } else {
        output.push({ type: 'text', value: '**' });
      }
    }
    node.children = output;
  };
  return visit;
}

const textOf = (node: Node): string => node.value ?? node.children?.map(textOf).join('') ?? '';

/** Marks the last block of every exercise so the "loose" print layout can leave writing space after it. */
function rehypeQuestionEnds() {
  return (tree: Node) => {
    let last: Node | null = null;
    const close = () => {
      if (last) {
        const before = last.properties?.className;
        last.properties = { ...last.properties, className: [...(Array.isArray(before) ? before : []), 'question-end'] };
      }
      last = null;
    };
    for (const node of tree.children ?? []) {
      if (node.type !== 'element') continue;
      const first = node.children?.[0];
      const starts = node.tagName === 'p' && first?.tagName === 'strong' && textOf(first).startsWith('【');
      if (starts || /^h[1-6]$/.test(node.tagName ?? '')) close();
      if (starts || last) last = node;
    }
    close();
  };
}

/** Bold text that names a part of the page instead of something to remember: "【证明】1.", "（2）", "错因：". */
const LABELS = [
  /^【[^】]+】\s*[\w\-–.（）()]*\s*[.．、:：]?$/,
  /^(?:\d+(?:[-–.]\d+)*\s*[.．、:：]|[（(]\d+[）)]\s*[.．、:：]?)$/,
  /^(?:错因|我的错步|正确思路|思路|定义|定理|性质|推论|引理|证明?|解答?|解析|分析|例题?|注意?|提示|答案|结论|小结|总结|步骤)\s*\d*\s*[.．、:：]?$/,
];
const isLabel = (text: string) => LABELS.some((label) => label.test(text.trim()));

/** Code blocks stay whole, links stay clickable, and nothing may reach inside a rendered formula. */
const isOpaque = (node: Node) => {
  const classes = node.properties?.className;
  return node.tagName === 'pre' || node.tagName === 'a' || (Array.isArray(classes) && classes.some((name) => String(name).startsWith('katex')));
};

const blank = (children: Node[]): Node => ({ type: 'element', tagName: 'mark', properties: {}, children });

/** One pattern for all keywords, longest first. Latin words must match whole, so "ln" is not found inside "plane". */
function keywordPattern(keywords: string[]): RegExp {
  const parts = [...keywords]
    .sort((a, b) => b.length - a.length)
    .map((word) => {
      const text = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return `${/^[A-Za-z0-9]/.test(word) ? '(?<![A-Za-z0-9])' : ''}${text}${/[A-Za-z0-9]$/.test(word) ? '(?![A-Za-z0-9])' : ''}`;
    });
  return new RegExp(`(${parts.join('|')})`);
}

/** Wraps every keyword found in plain text and reports how many there were. */
function blankKeywords(node: Node, pattern: RegExp): number {
  if (!node.children || isOpaque(node)) return 0;
  let found = 0;
  node.children = node.children.flatMap((child) => {
    if (child.type !== 'text' || !child.value) {
      found += blankKeywords(child, pattern);
      return [child];
    }
    // The capture group puts the matches at the odd positions.
    const pieces = child.value.split(pattern);
    found += (pieces.length - 1) / 2;
    return pieces.flatMap((value, index): Node[] => {
      if (!value) return [];
      return [index % 2 ? blank([{ type: 'text', value }]) : { type: 'text', value }];
    });
  });
  return found;
}

/** Headings keep their bold words, because the table of contents is read from them. */
function blankStrong(node: Node): void {
  for (const child of node.children ?? []) {
    if (child.type !== 'element' || isOpaque(child) || /^h[1-6]$/.test(child.tagName ?? '')) continue;
    if (child.tagName !== 'strong') blankStrong(child);
    else if (child.children?.length && !isLabel(textOf(child))) child.children = [blank(child.children)];
  }
}

/** Runs last. Markdown never produces <mark> on its own, so the element can stand for a blank. */
function rehypeCloze({ keywords }: { keywords: string[] }) {
  return (tree: Node) => {
    if (keywords.length && blankKeywords(tree, keywordPattern(keywords))) return;
    blankStrong(tree);
  };
}

const ClozeContext = createContext({ all: false, round: 0 });

/**
 * One blank. Hidden words keep their place in the page as transparent text, so line breaks do not move,
 * a selection still quotes the full sentence, and paper shows everything.
 */
function ClozeBlank({ children }: ComponentPropsWithoutRef<'mark'> & { node?: unknown }) {
  const { all, round } = useContext(ClozeContext);
  // A new round or "show all" outdates the choice made here, without an effect or a flash.
  const stamp = `${round}|${all}`;
  const [choice, setChoice] = useState({ stamp, open: all });
  const open = choice.stamp === stamp ? choice.open : all;
  const toggle = () => setChoice({ stamp, open: !open });
  return (
    <span
      role="button"
      tabIndex={0}
      aria-pressed={open}
      aria-label={open ? undefined : '挖空，点击揭晓'}
      title={open ? '点击重新遮住' : '点击揭晓'}
      className="cloze"
      onClick={(event: MouseEvent<HTMLSpanElement>) => {
        event.stopPropagation();
        // The end of a drag selection also arrives as a click.
        if (window.getSelection()?.isCollapsed === false) return;
        toggle();
        // Give the keyboard back to the page after a mouse click. Clicks made with a key report 0.
        if (event.detail > 0) event.currentTarget.blur();
      }}
      onKeyDown={(event: KeyboardEvent<HTMLSpanElement>) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        event.stopPropagation();
        toggle();
      }}
    >
      {children}
    </span>
  );
}

function CodeBlock({ node, children, className, ...rest }: ComponentPropsWithoutRef<'pre'> & { node?: unknown }) {
  const pre = useRef<HTMLPreElement>(null);
  const [copied, setCopied] = useState(false);
  const child = (node as Node | undefined)?.children?.[0];
  const classes = (child?.properties?.className as string[] | undefined) ?? [];
  const language = classes.find((name) => name.startsWith('language-'))?.slice(9);
  return (
    <div className={cx('code-block', className)}>
      <div className="flex items-center justify-between border-b border-line pr-1 pl-4 text-xs text-muted">
        <span className="font-mono">{language ?? '代码'}</span>
        <button
          type="button"
          className="inline-flex min-h-8 items-center gap-1 rounded px-2 hover:text-ink pointer-coarse:min-h-10"
          onClick={async () => {
            setCopied(await copyText(pre.current?.textContent?.replace(/\n$/, '') ?? ''));
            window.setTimeout(() => setCopied(false), 1800);
          }}
        >
          {copied ? <Check size={13} /> : <Copy size={13} />}
          {copied ? '已复制' : '复制'}
        </button>
      </div>
      <pre ref={pre} tabIndex={0} {...rest}>
        {children}
      </pre>
    </div>
  );
}

const components: Components = {
  pre: CodeBlock,
  mark: ClozeBlank,
  table: ({ node: _, className, ...props }) => (
    <div className={cx('table-scroll', className)} tabIndex={0}>
      <table {...props} />
    </div>
  ),
  a: ({ node: _, href = '', children, ...props }) =>
    href.startsWith('#') ? (
      // The hash belongs to the router, so footnote links scroll instead of navigating.
      <a
        {...props}
        href={href}
        onClick={(event) => {
          event.preventDefault();
          document.getElementById(decodeURIComponent(href.slice(1)))?.scrollIntoView({ block: 'center' });
        }}
      >
        {children}
      </a>
    ) : (
      <a {...props} href={href} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    ),
  img: ({ node: _, alt = '', ...props }) => <img alt={alt} loading="lazy" referrerPolicy="no-referrer" {...props} />,
};

// Raw HTML stays inert text: rehype-raw is deliberately absent, and KaTeX runs without trust.
const remarkPlugins = [remarkGfm, remarkMath, remarkCjkStrong] as Options['remarkPlugins'];
const rehypePlugins = [
  [rehypeKatex, { throwOnError: false, strict: false, trust: false }],
  [rehypeHighlight, { detect: false }],
  rehypeQuestionEnds,
] as Options['rehypePlugins'];

/** Parsing is the slow part, so revealing blanks must not repeat it. `cloze` holds one keyword per line, or null when off. */
const Rendered = memo(function Rendered({ text, cloze }: { text: string; cloze: string | null }) {
  const plugins = useMemo(
    () =>
      cloze === null
        ? rehypePlugins
        : ([...(rehypePlugins ?? []), [rehypeCloze, { keywords: cloze.split('\n').filter(Boolean) }]] as Options['rehypePlugins']),
    [cloze],
  );
  return (
    <ReactMarkdown remarkPlugins={remarkPlugins} rehypePlugins={plugins} components={components}>
      {normalizeMath(text)}
    </ReactMarkdown>
  );
});

export interface ClozeProps {
  /** Turns words into blanks that open one by one. */
  cloze?: boolean;
  /** What to blank. Without keywords, or when none of them occurs, the bold words are used. */
  clozeKeywords?: string[];
  clozeRevealAll?: boolean;
  /** Change it to cover everything again. */
  clozeResetKey?: number;
}

export function Markdown({
  children, className, inline, cloze = false, clozeKeywords, clozeRevealAll = false, clozeResetKey = 0,
}: ClozeProps & { children: string; className?: string; inline?: boolean }) {
  const mode = useMemo(() => ({ all: clozeRevealAll, round: clozeResetKey }), [clozeRevealAll, clozeResetKey]);
  return (
    <div className={cx('md', inline && 'md-inline', className)}>
      {/* Always present, so switching blanks on keeps the existing page elements. */}
      <ClozeContext.Provider value={mode}>
        <Rendered text={children} cloze={cloze ? (clozeKeywords ?? []).map((word) => word.trim()).join('\n') : null} />
      </ClozeContext.Provider>
    </div>
  );
}
