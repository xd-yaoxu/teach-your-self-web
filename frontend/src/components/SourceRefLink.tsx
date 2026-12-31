import { BookOpenText } from 'lucide-react';
import { useState, type SyntheticEvent } from 'react';
import { useFeedback } from '../app/feedback';
import { api } from '../lib/api';
import { cx } from '../lib/format';
import type { SourceRefInfo, Textbook } from '../lib/types';
import { MaterialPreview } from './MaterialPreview';

const stop = (event: SyntheticEvent) => event.stopPropagation();

function pageRange({ start_page: start, end_page: end }: SourceRefInfo): string {
  const first = start ?? end;
  if (first === null) return '';
  return end !== null && end > first ? `P${first}–P${end}` : `P${first}`;
}

/** Leads back to the pages something was made from: a PDF opens in a new tab, other formats in the preview. */
export function SourceRefLink({ source, courseId, compact = false, className }: {
  source: SourceRefInfo;
  courseId: string;
  /** Leaves the title to the tooltip, for places as narrow as a card header. */
  compact?: boolean;
  className?: string;
}) {
  const { toast, fail } = useFeedback();
  const [loading, setLoading] = useState(false);
  const [book, setBook] = useState<Textbook | null>(null);

  const start = source.start_page ?? source.end_page;
  const pages = pageRange(source);
  const note = source.locator === 'fallback' ? '前几页' : '';
  const full = `回到原文 · 《${source.title}》${pages}${note && `（${note}）`}`;

  const preview = async () => {
    setLoading(true);
    try {
      const books = await api.get<Textbook[]>('/textbooks', { course_id: courseId });
      const found = books.find((item) => item.id === source.textbook_id);
      if (found) setBook(found);
      else toast({ tone: 'warn', title: '原资料已经不在了', body: `《${source.title}》已从这门课的资料里删除。` });
    } catch (error) {
      fail(error, '原文没有打开');
    } finally {
      setLoading(false);
    }
  };

  const look = cx(
    'inline-flex max-w-full min-w-0 items-center gap-1 text-left text-pen underline-offset-4 hover:underline',
    // The margins take back what the larger touch target adds, so the row keeps its height.
    compact ? 'min-h-7 shrink-0 text-[13px] font-medium pointer-coarse:-my-2 pointer-coarse:min-h-11' : 'pointer-coarse:min-h-9',
    className,
  );
  const content = (
    <>
      {loading ? <span className="spinner shrink-0" aria-hidden /> : <BookOpenText size={compact ? 14 : 15} className="shrink-0" aria-hidden />}
      {compact ? (
        <span className="whitespace-nowrap">原文{pages && ` ${pages}`}</span>
      ) : (
        <span className="flex min-w-0">
          <span className="shrink-0">回到原文 · 《</span>
          <span className="truncate">{source.title}</span>
          <span className="shrink-0">》{pages}</span>
        </span>
      )}
      {note && <span className={cx('shrink-0 text-xs text-muted', compact && 'max-sm:hidden')}>{note}</span>}
    </>
  );

  if (source.can_inline_preview) {
    return (
      <a href={`/api/textbooks/${encodeURIComponent(source.textbook_id)}/file#page=${start ?? 1}`} target="_blank" rel="noreferrer" title={full} aria-label={compact ? full : undefined} className={look}>
        {content}
      </a>
    );
  }
  return (
    <>
      <button type="button" disabled={loading} onClick={() => void preview()} title={full} aria-label={compact ? full : undefined} className={look}>
        {content}
      </button>
      {book && (
        // React events leave a dialog through its parent. A click or a swipe in there must not turn the flashcard behind it.
        <span className="contents" onClick={stop} onMouseDown={stop} onTouchStart={stop} onTouchEnd={stop}>
          <MaterialPreview
            book={book}
            initialStartPage={start ?? undefined}
            highlightRange={start === null ? null : [start, Math.max(source.end_page ?? start, start)]}
            onClose={() => setBook(null)}
          />
        </span>
      )}
    </>
  );
}
