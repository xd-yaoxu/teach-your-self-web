import { Check, Copy } from 'lucide-react';
import { memo, useRef, useState, type ComponentPropsWithoutRef } from 'react';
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

export const Markdown = memo(function Markdown({ children, className, inline }: { children: string; className?: string; inline?: boolean }) {
  return (
    <div className={cx('md', inline && 'md-inline', className)}>
      <ReactMarkdown remarkPlugins={remarkPlugins} rehypePlugins={rehypePlugins} components={components}>
        {normalizeMath(children)}
      </ReactMarkdown>
    </div>
  );
});
