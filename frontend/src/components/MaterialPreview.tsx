import { ArrowLeft, ArrowRight } from 'lucide-react';
import { useState } from 'react';
import { api, ApiError } from '../lib/api';
import { isPictureDeck, MATERIAL_LABEL, materialKind, PICTURE_DECK_HINT } from '../lib/format';
import { useLoad } from '../lib/hooks';
import type { MaterialExcerpt, MaterialFileType, Textbook, TextbookTocItem } from '../lib/types';
import { Markdown } from './Markdown';
import { Button, Loading, LoadError, Modal, Notice, Select, Tag, TextInput } from './ui';

/** Pages per view. One answer holds about 8000 characters, and a page of code alone may take most of that. */
const SPANS = ['1', '3', '5', '10', '20'] as const;
const FIRST_SPAN: Record<MaterialFileType, (typeof SPANS)[number]> = { pdf: '3', pptx: '5', docx: '3', markdown: '3', text: '3', code: '1' };

interface Page {
  number: number;
  title: string;
  body: string;
  /** Speaker notes of a slide. */
  notes: string;
}

/** Pages are cut by length, so one may begin inside a code block. Then its first fence closes instead of opening. */
function startsInCode(text: string): boolean {
  const fences = [...text.matchAll(/^\s{0,3}(?:`{3,}|~{3,})(.*)$/gm)].map((match) => match[1].trim());
  let open = false;
  for (const language of fences) {
    if (open && language) return true;
    open = !open;
  }
  return open && !fences[0];
}

/** Turns extracted lines into Markdown that keeps them apart, with real headings and tables. */
function layOut(text: string, kind: MaterialFileType, toc: TextbookTocItem[]): string {
  if (kind === 'code') return text;
  if (kind === 'markdown') return startsInCode(text) ? `\`\`\`\n${text}` : text;
  const tables = /^\|(?: ?:?-{3,}:? ?\|)+\s*$/m.test(text);
  const lines = text.split('\n').map((line) => {
    const words = line.trim();
    const level = toc.find((entry) => entry.title === words)?.level;
    if (words && level) return { block: 'heading', text: `${'#'.repeat(Math.min(level + 1, 4))} ${words}` };
    if (tables && /^\|.*\|$/.test(words)) return { block: 'table', text: words };
    // Markdown would drop the indent or read it as code.
    const indent = /^[ \t]*/.exec(line)![0];
    return {
      block: kind === 'docx' || !words ? 'paragraph' : 'line',
      text: words && '\u00a0'.repeat(indent.replace(/\t/g, '    ').length) + line.slice(indent.length).trimEnd().replace(/\t/g, '\u2003'),
    };
  });
  return lines
    .map((line, index) => {
      const before = lines[index - 1];
      if (!before) return line.text;
      const joint = line.block !== before.block || line.block === 'heading' || line.block === 'paragraph' ? '\n\n' : line.block === 'table' ? '\n' : '  \n';
      return joint + line.text;
    })
    .join('');
}

/** Splits an excerpt into its pages. A page that was cut off is left for the next view, unless it is too long to ever fit. */
function readPages(excerpt: MaterialExcerpt, kind: MaterialFileType, toc: TextbookTocItem[]): { pages: Page[]; last: number; cut: boolean } {
  const found = new Map<number, { title: string; text: string }>();
  // The limit may fall into the line that opens the next page. Then the page before it is whole.
  const source = excerpt.truncated ? excerpt.text.replace(/\n\n--- 第[^\n]*$/, '') : excerpt.text;
  const whole = source.length < excerpt.text.length || !excerpt.truncated;
  const parts = source.split(/^--- 第 (\d+) 页(?: · (.*))? ---$/m);
  for (let index = 1; index < parts.length; index += 3) {
    found.set(Number(parts[index]), { title: parts[index + 1] ?? '', text: (parts[index + 2] ?? '').replace(/^\n+|\s+$/g, '') });
  }
  const final = [...found.keys()].at(-1) ?? excerpt.start_page;
  const cut = !whole && final <= excerpt.start_page;
  const last = !excerpt.truncated ? excerpt.end_page : cut || whole ? final : final - 1;

  const pages: Page[] = [];
  for (let number = excerpt.start_page; number <= last; number++) {
    const entries = toc.filter((entry) => entry.page === number);
    let { title, text } = found.get(number) ?? { title: '', text: '' };
    let notes = '';
    if (kind === 'pptx') {
      [text, notes = ''] = text.split(/(?:^|\n)\[演讲者备注\]\n/);
      title ||= entries[0]?.title ?? '';
    } else if (kind === 'code') {
      // The first line tells which lines of the file these are.
      title = text.split('\n', 1)[0];
    }
    if (title && (text === title || text.startsWith(`${title}\n`))) text = text.slice(title.length + 1);
    pages.push({ number, title, body: layOut(text, kind, kind === 'pptx' ? [] : entries), notes: layOut(notes, kind, []) });
  }
  return { pages, last, cut };
}

/** The smallest view that holds the whole range, within reason: more than ten pages at once are only a long scroll. */
const spanFor = (from: number, to: number) => SPANS.find((value) => Number(value) >= Math.min(to - from + 1, 10))!;

/** Shows what was extracted from a file the browser cannot open itself. It is also what the AI gets to read. */
export function MaterialPreview({ book, initialStartPage, highlightRange, onClose }: {
  book: Textbook;
  initialStartPage?: number;
  /** Pages a handout or a card was made from. They are marked and easy to get back to. */
  highlightRange?: [number, number] | null;
  onClose: () => void;
}) {
  const kind = materialKind(book);
  const toc = book.toc ?? [];
  const [from, to] = highlightRange ?? [0, 0];
  const home = Math.min(Math.max(initialStartPage ?? (from || 1), 1), book.page_count);
  const [start, setStart] = useState(home);
  const [typed, setTyped] = useState(String(home));
  const [span, setSpan] = useState<(typeof SPANS)[number]>(highlightRange ? spanFor(from, to) : FIRST_SPAN[kind]);
  const end = Math.min(start + Number(span) - 1, book.page_count);

  const { data, error, reload } = useLoad(`${book.id}|${start}|${end}`, async (): Promise<MaterialExcerpt> => {
    try {
      return await api.get<MaterialExcerpt>(`/textbooks/${book.id}/excerpt`, { start_page: String(start), end_page: String(end) });
    } catch (reason) {
      // These slides hold only pictures. Others may have text, so paging goes on.
      if (kind === 'pptx' && reason instanceof ApiError && reason.status === 422) {
        return { mode: 'text', title: book.title, start_page: start, end_page: end, page_count: book.page_count, text: '', truncated: false };
      }
      throw reason;
    }
  });
  const view = data && readPages(data, kind, toc);

  const go = (page: number) => {
    const next = Math.min(Math.max(page, 1), book.page_count);
    setStart(next);
    setTyped(String(next));
  };
  const jump = () => go(Math.trunc(Number(typed)) || start);

  return (
    <Modal
      title={book.title}
      size="lg"
      onClose={onClose}
      footer={
        <>
          <span role="status" className="mr-auto text-[13px] text-muted">
            第 <span className="font-num text-base text-ink">{start}{(view?.last ?? end) > start && `–${view?.last ?? end}`}</span> 页，共 {book.page_count} 页
          </span>
          <Button icon={<ArrowLeft size={16} />} disabled={start <= 1} onClick={() => go(start - Number(span))}>往前</Button>
          <Button disabled={!view || view.last >= book.page_count} onClick={() => view && go(view.last + 1)}>
            往后
            <ArrowRight size={16} aria-hidden />
          </Button>
        </>
      }
    >
      <p className="mb-4 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] text-muted">
        <Tag tone="pen">{MATERIAL_LABEL[kind]}</Tag>
        这是提取出来的文字，AI 读到的也是这些。图片和版式请下载原文件看。
      </p>
      {highlightRange && (
        <p className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-ctl bg-pen-soft px-3.5 py-2 text-[13px]">
          <span>当时参考的是<strong className="mx-1 font-num text-[15px] text-pen">{from === to ? `P${from}` : `P${from}–P${to}`}</strong>，下面标了「参考」的就是。</span>
          {(start > to || (view?.last ?? end) < from) && (
            <button type="button" onClick={() => go(home)} className="min-h-6 font-medium text-pen underline underline-offset-4 pointer-coarse:min-h-9">回到参考页</button>
          )}
        </p>
      )}
      {isPictureDeck(book) && <Notice tone="warn" className="mb-4">{PICTURE_DECK_HINT}</Notice>}
      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-[minmax(0,1fr)_7rem_8rem]">
        {toc.length > 0 && (
          <div className="min-w-0 max-sm:col-span-2">
            <Select
              label="跳到目录"
              value=""
              onChange={(value) => value && go(toc[Number(value)].page)}
              options={[
                ['', '选一条'],
                ...toc.map((entry, index) => [String(index), `${'　'.repeat(Math.min(Math.max(entry.level - 1, 0), 2))}${entry.title}（P${entry.page}）`] as const),
              ]}
            />
          </div>
        )}
        <TextInput
          label="从第几页起"
          type="number"
          inputMode="numeric"
          min={1}
          max={book.page_count}
          value={typed}
          onChange={setTyped}
          onBlur={jump}
          onKeyDown={(event) => event.key === 'Enter' && jump()}
        />
        <Select label="一次看" value={span} onChange={setSpan} options={SPANS.map((value) => [value, `${value} 页`] as const)} />
      </div>

      {error ? (
        <LoadError message={error} onRetry={reload} />
      ) : !view ? (
        <div className="rounded-ctl border border-line"><Loading rows={5} /></div>
      ) : (
        <div className="space-y-3">
          {view.pages.map((page) => (
            <section key={page.number} aria-label={`第 ${page.number} 页`} className="overflow-hidden rounded-ctl border border-line">
              <header className="flex items-baseline gap-2.5 border-b border-line bg-well px-4 py-2">
                <span className="shrink-0 font-num text-[15px] text-pen">P{page.number}</span>
                {page.title && <h3 className="min-w-0 text-sm font-semibold break-words">{page.title}</h3>}
                {page.number >= from && page.number <= to && <Tag tone="pen" className="ml-auto shrink-0">参考</Tag>}
              </header>
              <div className="px-4 py-3">
                {page.body.trim()
                  ? <Markdown className="text-[15px]">{page.body}</Markdown>
                  : !page.notes && <p className="text-[13px] text-faint">{page.title ? '这一页只有标题。' : '这一页没有文字，可能是图片。'}</p>}
                {page.notes && (
                  <div className={page.body.trim() ? 'mt-3 border-t border-dashed border-line-strong pt-2.5' : undefined}>
                    <p className="text-xs font-semibold text-hl-ink">演讲者备注</p>
                    <Markdown className="text-sm text-muted">{page.notes}</Markdown>
                  </div>
                )}
              </div>
            </section>
          ))}
          {view.cut && <Notice tone="warn">这一页太长，只显示了开头一部分。完整内容请下载原文件看。</Notice>}
        </div>
      )}
    </Modal>
  );
}
