import { FileText, FileUp, WandSparkles } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import {
  cx, fileSize, FLASHCARD_LIMIT, FOCUS_MODE, isPictureDeck, isScannedPdf, MATERIAL_ACCEPT, MATERIAL_FORMATS, MATERIAL_LABEL, materialKind, PICTURE_DECK_HINT,
} from '../lib/format';
import type { PdfAnalysis, PdfSection, PdfUploadAnalysis, TextbookTocItem } from '../lib/types';
import { tocPageSpan } from './TextbookShelf';
import { Button, Notice, Select, Tag, TextInput } from './ui';

/** The most scanned pages a vision model reads in one go. */
export const SCAN_PAGES = 8;

// ───────────────────────────── Choosing the file

/** Takes one study file, of any supported format, by click or drop. Everything inside it accepts the drop, so a second file can land on the analysis too. */
export function PdfDrop({ current, uploading, disabled, onFile, children }: {
  current: PdfUploadAnalysis | null;
  /** Name of the file on its way. */
  uploading: string | null;
  disabled: boolean;
  onFile: (file: File) => void;
  children?: ReactNode;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const locked = disabled || uploading !== null;
  const browse = () => input.current?.click();

  return (
    <div
      className="space-y-3"
      onDragOver={(event) => {
        event.preventDefault();
        setOver(!locked);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        const file = event.dataTransfer.files[0];
        if (file && !locked) onFile(file);
      }}
    >
      <input
        ref={input}
        type="file"
        accept={MATERIAL_ACCEPT}
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file && !locked) onFile(file);
        }}
      />
      {current && !uploading ? (
        <div className={cx('flex items-center gap-3 rounded-ctl border py-2 pr-2 pl-3.5', over ? 'border-dashed border-pen bg-pen-soft' : 'border-line-strong')}>
          <FileText size={18} className="shrink-0 text-pen" aria-hidden />
          <p className="min-w-0 flex-1 text-sm">
            <span className="block truncate font-medium" title={current.original_filename}>{current.original_filename}</span>
            <span className="block text-xs text-faint">{over ? '松手换成这一份' : fileSize(current.file_size)}</span>
          </p>
          <Button size="sm" variant="ghost" onClick={browse}>换一份</Button>
        </div>
      ) : (
        <button
          type="button"
          disabled={locked}
          onClick={browse}
          className={cx(
            'flex min-h-28 w-full flex-col items-center justify-center gap-1.5 rounded-ctl border border-dashed px-4 py-5 text-center transition-colors',
            over ? 'border-pen bg-pen-soft' : 'border-line-strong hover:border-pen hover:bg-well',
          )}
        >
          {uploading ? (
            <span role="status" className="flex max-w-full flex-col items-center gap-1.5">
              <span className="spinner text-xl text-pen" aria-hidden />
              <span className="max-w-full truncate text-sm font-medium">正在分析「{uploading}」</span>
            </span>
          ) : (
            <>
              <FileUp size={22} className="text-pen" aria-hidden />
              <span className="text-sm font-semibold">{over ? '松手开始分析' : '选择资料，或拖到这里'}</span>
              <span className="text-xs leading-relaxed text-pretty text-faint">
                支持 {MATERIAL_FORMATS}，≤ {FLASHCARD_LIMIT} MB。分析在本机完成，不消耗 Token。
              </span>
            </>
          )}
        </button>
      )}
      {children}
    </div>
  );
}

// ───────────────────────────── What the analysis found

export function PdfOverview({ analysis }: { analysis: PdfAnalysis }) {
  const hits = analysis.key_signals;
  const unreadable = isPictureDeck(analysis);
  const signals = [
    ['公式符号', hits.formula_hits], ['定理定义', hits.theorem_hits], ['考点标记', hits.exam_point_hits], ['概念要点', hits.concept_hits],
  ] as const;
  return (
    <section aria-label="分析结果" className="overflow-hidden rounded-ctl border border-line">
      <div className="px-3.5 py-3">
        <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
          <strong className="marker px-1 font-title text-base">
            {unreadable ? '需要先导出为 PDF' : `推荐${FOCUS_MODE[analysis.suggested_focus].label}，${analysis.recommended_count} 张`}
          </strong>
          <span className="flex items-center gap-2 text-[13px] text-muted">
            <Tag tone="pen">{MATERIAL_LABEL[materialKind(analysis)]}</Tag>
            {isScannedPdf(analysis) && <Tag tone="warn">扫描版</Tag>}
            {unreadable && <Tag tone="warn">无文字层</Tag>}
            共 {analysis.page_count} 页
          </span>
        </p>
        <p className="mt-1 text-[13px] leading-relaxed text-pretty text-muted">{unreadable ? PICTURE_DECK_HINT : analysis.suggested_focus_reason}</p>
      </div>
      {/* Pages that are only images have no text to count. */}
      {analysis.has_text_layer && (
        <dl className="score-box grid-cols-4 border-t border-line">
          {signals.map(([label, value]) => (
            <div key={label} className="flex flex-col-reverse items-center px-1 py-2 text-center">
              <dt className="text-xs text-muted">{label}</dt>
              <dd className={cx('font-num text-lg leading-tight font-bold', !value && 'text-faint')}>{value}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}

// ───────────────────────────── Which pages to read

/** A section or table-of-contents entry the pages were filled from. */
export interface PdfPart {
  key: string;
  title: string;
  start: number;
  end: number;
}

/** Both pages empty means the whole document. The part only counts while the pages still touch it. */
export interface PdfRange {
  start: string;
  end: string;
  part: PdfPart | null;
}

const pageNumber = (text: string) => {
  const value = Number(text);
  return text.trim() && Number.isInteger(value) && value > 0 ? value : null;
};

export interface PdfScope {
  start: number | null;
  end: number | null;
  part: PdfPart | null;
  /** Why these pages cannot be sent yet. */
  problem: string | null;
}

export function readRange({ start: from, end: to, part }: PdfRange, pageCount: number, scanned: boolean): PdfScope {
  const start = pageNumber(from);
  const end = pageNumber(to);
  const span = start && end ? end - start + 1 : 0;
  const touches = part && (start || end) && (!start || start <= part.end) && (!end || end >= part.start);
  return {
    start,
    end,
    part: touches ? part : null,
    problem:
      (from.trim() && !start) || (to.trim() && !end) ? '页码要填大于 0 的整数。'
        : Math.max(start ?? 0, end ?? 0) > pageCount ? `这份资料只有 ${pageCount} 页。`
        : start && end && end < start ? '结束页不能小于起始页。'
        : scanned && !start && !end && pageCount > SCAN_PAGES ? '还没有选范围。'
        : scanned && span > SCAN_PAGES ? `扫描版一次最多 ${SCAN_PAGES} 页，现在选了 ${span} 页。`
        : null,
  };
}

const pages = (start: number, end: number) => (end > start ? `P${start}–${end}` : `P${start}`);

export function PdfScopePicker({ sections, toc, pageCount, scanned, range, scope, onChange }: {
  sections: PdfSection[];
  toc: TextbookTocItem[];
  pageCount: number;
  scanned: boolean;
  range: PdfRange;
  scope: PdfScope;
  onChange: (range: PdfRange) => void;
}) {
  const { part, problem } = scope;
  const touched = Boolean(range.start.trim() || range.end.trim());
  const wholeAllowed = !scanned || pageCount <= SCAN_PAGES;
  // A section that covers the whole file says the same as the first choice.
  const parts = sections.filter((section) => section.start_page > 1 || section.end_page < pageCount);
  const rated = !scanned && parts.some((section) => section.priority_score > 0);

  const choose = (next: PdfPart) =>
    onChange({ part: next, start: String(next.start), end: String(scanned ? Math.min(next.end, next.start + SCAN_PAGES - 1) : next.end) });
  const chooseToc = (value: string) => {
    if (!value) return;
    const span = tocPageSpan(toc, Number(value), pageCount);
    choose({ key: `toc-${value}`, title: toc[Number(value)].title, ...span });
  };
  const cut = scanned && part && part.end - part.start + 1 > SCAN_PAGES && !problem;

  return (
    <div role="group" aria-label="提炼范围" className="space-y-3">
      <div>
        <p className="mb-1 flex flex-wrap items-baseline justify-between gap-x-3 text-[13px] font-medium text-muted">
          提炼范围
          {rated && <span className="text-xs font-normal text-faint">横条越长，重点越密</span>}
        </p>
        {!wholeAllowed && (
          <Notice tone="warn" title={`扫描版一次最多读 ${SCAN_PAGES} 页，这份有 ${pageCount} 页`} className="mb-2">
            {parts.length ? '点选下面的一节，或者直接填起止页。' : '请填好起止页。'}
          </Notice>
        )}
        {(wholeAllowed || parts.length > 0) && (
          <div className="overflow-hidden rounded-ctl border border-line-strong">
            {wholeAllowed && (
              <button
                type="button"
                aria-pressed={!touched}
                onClick={() => onChange({ start: '', end: '', part: null })}
                className={cx('flex w-full items-start gap-2.5 px-3.5 py-2.5 text-left -outline-offset-2 transition-colors', touched ? 'hover:bg-well' : 'bg-pen-soft')}
              >
                <WandSparkles size={17} className="mt-0.5 shrink-0 text-pen" aria-hidden />
                <span className="min-w-0 text-sm">
                  <span className={cx('block', touched ? 'font-medium' : 'font-semibold text-pen')}>自动全篇重点提炼</span>
                  <span className="block text-xs leading-relaxed text-muted">
                    {scanned ? `全部 ${pageCount} 页转成图片，交给识图引擎。` : '整份都读。篇幅太长时，自动挑重点最密的页。'}
                  </span>
                </span>
              </button>
            )}
            {parts.length > 0 && (
              <ul className={cx('max-h-64 divide-y divide-line overflow-y-auto overscroll-contain', wholeAllowed && 'border-t border-line-strong')}>
                {parts.map((section) => (
                  <li key={section.index}>
                    <SectionRow
                      section={section}
                      rated={rated}
                      active={part?.key === `section-${section.index}`}
                      onPick={() => choose({ key: `section-${section.index}`, title: section.title, start: section.start_page, end: section.end_page })}
                    />
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      {/* The analysis lists chapters and their sections, up to 40. Deeper entries are only in the table of contents. */}
      {toc.length > parts.length && (
        <Select
          label="按目录细选"
          value={part?.key.startsWith('toc-') ? part.key.slice(4) : ''}
          onChange={chooseToc}
          options={[
            ['', '从目录里选一条'],
            ...toc.map((entry, index) => [String(index), `${'　'.repeat(Math.min(Math.max(entry.level - 1, 0), 2))}${entry.title}（P${entry.page}）`] as const),
          ]}
        />
      )}
      <div>
        <div className="grid grid-cols-2 gap-3">
          <TextInput label="起始页" type="number" inputMode="numeric" min={1} max={pageCount} value={range.start} onChange={(start) => onChange({ ...range, start })} />
          <TextInput label="结束页" type="number" inputMode="numeric" min={1} max={pageCount} value={range.end} onChange={(end) => onChange({ ...range, end })} />
        </div>
        <p role="status" className={cx('mt-1.5 text-xs', problem && touched ? 'text-mark' : 'text-faint')}>
          {problem ?? (
            cut ? `「${part.title}」共 ${part.end - part.start + 1} 页，先取 ${SCAN_PAGES} 页，剩下的可以再提炼一次。`
              : !touched ? '也可以自己填起止页。'
              : scope.start && scope.end ? `会读 ${pages(scope.start, scope.end)}，共 ${scope.end - scope.start + 1} 页。`
              : `只填一个时，${scope.start ? '从这页往后' : '到这页为止'}最多读 ${SCAN_PAGES} 页。`
          )}
        </p>
      </div>
    </div>
  );
}

function SectionRow({ section, rated, active, onPick }: { section: PdfSection; rated: boolean; active: boolean; onPick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      title={section.preview || undefined}
      onClick={onPick}
      className={cx('flex w-full items-start gap-3 px-3.5 py-2.5 text-left -outline-offset-2 transition-colors', active ? 'bg-pen-soft' : 'hover:bg-well')}
    >
      <span className="min-w-0 flex-1">
        <span className={cx('line-clamp-2 text-sm break-words', active ? 'font-semibold text-pen' : 'font-medium')}>{section.title}</span>
        <span className="mt-0.5 block truncate text-xs text-muted">
          <span className="font-num text-[13px]">{pages(section.start_page, section.end_page)}</span>
          {section.highlights.length > 0 && <span className="ml-2">{section.highlights.join(' / ')}</span>}
        </span>
      </span>
      {rated && section.char_count > 0 && (
        <span className="flex shrink-0 flex-col items-end gap-1.5">
          <Tag tone={active ? 'pen' : 'plain'}>{FOCUS_MODE[section.detected_focus].short}</Tag>
          <span role="img" aria-label={`重点密度 ${section.priority_score}，满分 100`} title={`重点密度 ${section.priority_score}`} className="block h-1.5 w-14 overflow-hidden rounded-full bg-line">
            <span className="block h-full rounded-full bg-pen" style={{ width: `${section.priority_score}%` }} />
          </span>
        </span>
      )}
    </button>
  );
}
