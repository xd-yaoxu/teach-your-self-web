import {
  BookMarked, BookOpen, CircleHelp, ClipboardList, CornerDownLeft, FileCheck2, Layers, Library, NotebookPen, Search, X, type LucideIcon,
} from 'lucide-react';
import { lazy, Suspense, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { api, errorText } from '../lib/api';
import { cx } from '../lib/format';
import { navigate } from '../lib/router';
import type { SearchItem, SearchKind, SearchResponse } from '../lib/types';
import { Kbd } from './Kbd';
import { Button, Tag } from './ui';

const KINDS: { value: SearchKind; label: string; icon: LucideIcon }[] = [
  { value: 'handout', label: '讲义', icon: BookOpen },
  { value: 'error', label: '错题', icon: NotebookPen },
  { value: 'flashcard', label: '闪卡', icon: Layers },
  { value: 'course', label: '课程', icon: Library },
  { value: 'textbook', label: '教材', icon: BookMarked },
  { value: 'socratic', label: '导学', icon: CircleHelp },
  { value: 'exam_review', label: '复盘', icon: FileCheck2 },
  { value: 'study_log', label: '记录', icon: ClipboardList },
];
const ICONS = Object.fromEntries(KINDS.map(({ value, icon }) => [value, icon])) as Record<SearchKind, LucideIcon>;
const LIMIT = '40';
const DEBOUNCE = 180;

// Formulas need the large Markdown chunk. The search box is part of every page, so it only asks for it when one turns up.
const Markdown = lazy(() => import('./Markdown').then((module) => ({ default: module.Markdown })));

/** Marks matches in plain text. The pieces are ordinary React strings, so nothing here is read as HTML. */
function Highlight({ text, needle }: { text: string; needle: string }) {
  if (!needle) return text;
  const pattern = needle.split(/\s+/).map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+');
  return text.split(new RegExp(`(${pattern})`, 'gi')).map((part, index) =>
    index % 2 ? <mark key={index} className="marker bg-transparent font-semibold text-ink">{part}</mark> : part);
}

/** Chinese between two dollar signs, other than inside \text{…}, means they do not belong together. */
const isProse = (part: string) => /[\u3000-\u9fff\uff00-\uffef]/.test(part.replace(/\\(?:text|mathrm|mbox)\{[^}]*\}/g, ''));

/** Splits Markdown source into text and formulas. The server cuts excerpts by length, so either end may lie inside a formula. */
function split(source: string): { math: boolean; text: string }[] {
  const parts = source.replace(/(?<!\\)\\[()[\]]/g, () => '$').split(/\$\$?/);
  const last = parts.length - 1;
  const offset = source.startsWith('…') && parts.some((part, index) => index % 2 === 1 && isProse(part)) ? 1 : 0;
  return parts.map((part, index) => {
    if ((index + offset) % 2 === 0) return { math: false, text: part.replace(/(^|[\s…])#{1,6}\s+/g, '$1').replace(/`+/g, '') };
    // Half a formula cannot be typeset.
    if (index === 0 || (index === last && source.endsWith('…'))) return { math: false, text: '…' };
    if (index === last) return { math: false, text: `$${part}` };
    return part.trim() && !isProse(part) ? { math: true, text: part.trim() } : { math: false, text: `$${part}$` };
  });
}

/** A title or excerpt as it reads on the page, not as it was typed. */
function Excerpt({ text, needle }: { text: string; needle: string }) {
  return (
    <Suspense fallback={<Highlight text={text} needle={needle} />}>
      {split(text).map((piece, index) =>
        piece.math ? (
          <Markdown key={index} inline className={cx('!inline', needle && piece.text.toLowerCase().includes(needle.toLowerCase()) && 'marker')}>
            {`$${piece.text}$`}
          </Markdown>
        ) : (
          <Highlight key={index} text={piece.text} needle={needle} />
        ))}
    </Suspense>
  );
}

export function GlobalSearchModal({ onClose }: { onClose: () => void }) {
  const [text, setText] = useState('');
  const [composing, setComposing] = useState(false);
  const [kind, setKind] = useState<SearchKind | ''>('');
  const [result, setResult] = useState<SearchResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  const [active, setActive] = useState(0);
  const panel = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const asked = useRef<string | null>(null);
  const opener = useRef(document.activeElement as HTMLElement | null);
  const id = useId();
  const query = text.trim();

  useEffect(() => {
    const back = opener.current;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    input.current?.focus();
    return () => {
      document.body.style.overflow = overflow;
      back?.focus?.({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    // Half-typed pinyin is not a query yet.
    if (composing) return;
    let live = true;
    setLoading(true);
    const typed = asked.current !== null && asked.current !== query;
    const timer = window.setTimeout(async () => {
      asked.current = query;
      try {
        // Counts for the other types only come with an unfiltered request.
        const [all, picked] = await Promise.all([
          api.get<SearchResponse>('/search', { q: query, limit: LIMIT }),
          kind ? api.get<SearchResponse>('/search', { q: query, types: kind, limit: LIMIT }) : null,
        ]);
        if (!live) return;
        setResult({ ...(picked ?? all), counts: all.counts });
        setError(null);
        setActive(0);
        list.current?.scrollTo(0, 0);
      } catch (reason) {
        if (live) setError(errorText(reason));
      } finally {
        if (live) setLoading(false);
      }
    }, typed ? DEBOUNCE : 0);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [query, kind, composing, retry]);

  const items = error ? [] : (result?.items ?? []);
  const needle = result?.query ?? '';
  const open = (item: SearchItem) => {
    onClose();
    navigate(item.route);
  };
  const move = (step: number) => {
    if (!items.length) return;
    const next = (active + step + items.length) % items.length;
    setActive(next);
    document.getElementById(`${id}-${next}`)?.scrollIntoView({ block: 'nearest' });
  };

  const onKeyDown = (event: KeyboardEvent) => {
    // While an input method is open, these keys belong to its candidate list.
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      move(event.key === 'ArrowDown' ? 1 : -1);
    } else if (event.key === 'Enter' && event.target === input.current) {
      event.preventDefault();
      // Until the new results are in, the list still answers the previous query.
      if (items[active] && needle === query) open(items[active]);
    } else if (event.key === 'Tab') {
      const stops = [...panel.current!.querySelectorAll<HTMLElement>('input, button:not(:disabled)')].filter((stop) => stop.offsetParent !== null);
      const edge = event.shiftKey ? stops[0] : stops[stops.length - 1];
      if (document.activeElement === edge) {
        event.preventDefault();
        (event.shiftKey ? stops[stops.length - 1] : stops[0]).focus();
      }
    }
  };

  return createPortal(
    <div
      className="no-print fixed inset-0 z-[70] flex justify-center bg-black/45 backdrop-blur-[2px] sm:items-start sm:px-6 sm:pt-[12vh]"
      style={{ animation: 'appear 0.12s ease-out' }}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label="全局搜索"
        onKeyDown={onKeyDown}
        className="flex w-full flex-col overflow-hidden bg-sheet pt-[env(safe-area-inset-top)] shadow-float max-sm:h-dvh sm:max-h-[70vh] sm:max-w-2xl sm:rounded-xl"
        style={{ animation: 'rise 0.18s cubic-bezier(0.2, 0.8, 0.2, 1)' }}
      >
        <div className="flex items-center gap-3 border-b border-line-strong pr-2 pl-4 sm:pl-5">
          {loading ? <span className="spinner size-[18px] text-pen" aria-hidden /> : <Search size={18} className="shrink-0 text-pen" aria-hidden />}
          <input
            ref={input}
            type="text"
            role="combobox"
            aria-expanded={items.length > 0}
            aria-controls={`${id}-list`}
            aria-activedescendant={items.length ? `${id}-${active}` : undefined}
            aria-autocomplete="list"
            aria-label="搜索课程、讲义、错题和闪卡"
            placeholder="搜课程、讲义、错题、闪卡……"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            enterKeyHint="go"
            value={text}
            onChange={(event) => setText(event.target.value)}
            onCompositionStart={() => setComposing(true)}
            onCompositionEnd={() => setComposing(false)}
            className="h-14 min-w-0 flex-1 bg-transparent text-[17px] outline-none"
          />
          {text && (
            <button type="button" className="shrink-0 rounded-ctl px-2 py-1.5 text-[13px] text-muted hover:bg-well hover:text-ink" onClick={() => { setText(''); input.current?.focus(); }}>
              清空
            </button>
          )}
          <button type="button" aria-label="关闭搜索" title="关闭" onClick={onClose} className="inline-flex size-10 shrink-0 items-center justify-center rounded-ctl text-muted hover:bg-well hover:text-ink">
            <X size={18} />
          </button>
        </div>

        <div role="group" aria-label="按类型筛选" className="flex shrink-0 gap-1.5 overflow-x-auto border-b border-line px-4 py-2.5 sm:px-5">
          {[{ value: '' as const, label: '全部' }, ...KINDS].map(({ value, label }) => {
            const count = value && query && result && !result.recent ? (result.counts[value] ?? 0) : null;
            return (
              <button
                key={value}
                type="button"
                aria-pressed={kind === value}
                onClick={() => {
                  setKind(value);
                  input.current?.focus();
                }}
                className={cx(
                  'inline-flex min-h-8 shrink-0 items-center gap-1.5 rounded-ctl px-2.5 text-[13px] whitespace-nowrap transition-colors pointer-coarse:min-h-10',
                  kind === value ? 'bg-pen-soft font-semibold text-pen' : count === 0 ? 'text-faint hover:bg-well' : 'text-muted hover:bg-well hover:text-ink',
                )}
              >
                {label}
                {count !== null && count > 0 && <span className="font-num text-sm">{count}</span>}
              </button>
            );
          })}
        </div>

        {error ? (
          <div className="flex flex-col items-center gap-3 px-6 py-10 text-center text-sm">
            <p className="text-mark">{error}</p>
            <Button size="sm" onClick={() => setRetry(retry + 1)}>重新搜索</Button>
          </div>
        ) : result && !items.length ? (
          <div className="px-6 py-10 text-center" role="status">
            <p className="font-semibold">{result.recent ? '这一类最近没有动过' : `没有找到「${result.query}」`}</p>
            <p className="mt-1 text-sm text-muted">{result.recent ? '输入关键词，可以搜到更早的内容。' : kind ? '看看其他类型，或者换个说法。' : '换个说法，或者只输入其中一两个字。'}</p>
          </div>
        ) : (
          <>
            <p className="shrink-0 px-4 pt-3 pb-1 text-xs text-muted sm:px-5" role="status">
              {!result ? '正在加载' : result.recent ? '最近活跃' : result.total > items.length ? `共 ${result.total} 条，先列出最相关的 ${items.length} 条` : `共 ${result.total} 条`}
            </p>
            <ul ref={list} id={`${id}-list`} role="listbox" aria-label="搜索结果" className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-2 sm:px-3">
              {items.map((item, index) => {
                const Icon = ICONS[item.type] ?? Search;
                return (
                  <li
                    key={`${item.type}-${item.id}`}
                    id={`${id}-${index}`}
                    role="option"
                    aria-selected={index === active}
                    // The field keeps the focus, so arrow keys go on working after a click.
                    onMouseDown={(event) => event.preventDefault()}
                    onMouseMove={() => index !== active && setActive(index)}
                    onClick={() => open(item)}
                    className={cx('flex cursor-pointer items-start gap-3 rounded-ctl px-2.5 py-2.5 sm:px-3', index === active && 'bg-well')}
                  >
                    <Icon size={18} className={cx('mt-0.5 shrink-0', index === active ? 'text-pen' : 'text-faint')} aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline gap-2">
                        <span className="min-w-0 truncate font-semibold"><Excerpt text={item.title} needle={needle} /></span>
                        <Tag className="shrink-0">{item.badge}</Tag>
                      </span>
                      {item.snippet && item.snippet !== item.title && (
                        <span className="mt-0.5 line-clamp-2 text-[13px] leading-relaxed break-words text-muted"><Excerpt text={item.snippet} needle={needle} /></span>
                      )}
                      {item.subtitle && <span className="mt-0.5 block truncate text-xs text-faint">{item.subtitle}</span>}
                    </span>
                    {index === active && <CornerDownLeft size={15} className="mt-1 shrink-0 text-faint pointer-coarse:hidden" aria-hidden />}
                  </li>
                );
              })}
            </ul>
          </>
        )}

        <p className="hidden shrink-0 items-center gap-4 border-t border-line px-5 py-2 text-xs text-muted sm:flex pointer-coarse:hidden">
          <span className="flex items-center gap-1.5"><Kbd>↑</Kbd><Kbd>↓</Kbd>选择</span>
          <span className="flex items-center gap-1.5"><Kbd>Enter</Kbd>打开</span>
          <span className="flex items-center gap-1.5"><Kbd>Esc</Kbd>关闭</span>
        </p>
      </div>
    </div>,
    document.body,
  );
}
