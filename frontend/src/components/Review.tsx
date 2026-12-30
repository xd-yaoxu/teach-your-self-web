import { Check, Triangle, X } from 'lucide-react';
import { useState } from 'react';
import { useFeedback } from '../app/feedback';
import { api } from '../lib/api';
import { cx, REVIEW_LABEL, shortDay, today } from '../lib/format';
import type { ErrorItem, ReviewResponse, ReviewResult, ScheduleNode } from '../lib/types';
import { ClozeSwitch, useCloze } from './Cloze';
import { Markdown } from './Markdown';

const MARKS: Record<ReviewResult, { icon: typeof Check; text: string; solid: string; hover: string }> = {
  independent_correct: { icon: Check, text: 'text-ok', solid: 'bg-ok text-sheet', hover: 'border-ok/50 bg-ok-soft/70 hover:border-ok hover:bg-ok-soft' },
  hinted_correct: { icon: Triangle, text: 'text-hl-ink', solid: 'bg-hl text-ink', hover: 'border-hl-ink/50 bg-hl-soft/70 hover:border-hl-ink hover:bg-hl-soft' },
  still_wrong: { icon: X, text: 'text-mark', solid: 'bg-mark text-sheet', hover: 'border-mark/50 bg-mark-soft/70 hover:border-mark hover:bg-mark-soft' },
};
const RESULTS = Object.keys(MARKS) as ReviewResult[];

/** The three marking buttons: tick, triangle, cross. */
export function ReviewButtons({ item, onReviewed }: { item: ErrorItem; onReviewed: (item: ReviewResponse) => void }) {
  const { toast, fail } = useFeedback();
  const [busy, setBusy] = useState<ReviewResult | null>(null);

  const review = async (result: ReviewResult) => {
    setBusy(result);
    try {
      const response = await api.post<ReviewResponse>(`/errors/${item.id}/review`, { result });
      toast({
        tone: result === 'independent_correct' ? 'ok' : 'info',
        title: `${item.code} · ${REVIEW_LABEL[result]}`,
        body: response.message,
      });
      onReviewed(response);
    } catch (error) {
      fail(error, '打卡没有保存');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="no-print grid grid-cols-3 gap-2" role="group" aria-label="这次复习的结果">
      {RESULTS.map((result) => {
        const { icon: Icon, text, hover } = MARKS[result];
        return (
          <button
            key={result}
            type="button"
            disabled={busy !== null}
            onClick={() => review(result)}
            className={cx(
              'flex min-h-12 items-center justify-center gap-1.5 rounded-ctl border px-1 text-[13px] font-semibold whitespace-nowrap transition-colors disabled:opacity-60 max-[400px]:gap-1 max-[400px]:text-xs sm:gap-2 sm:text-sm',
              hover,
            )}
          >
            {busy === result ? <span className="spinner" /> : <Icon size={18} strokeWidth={2.75} className={cx('shrink-0', text)} />}
            {REVIEW_LABEL[result]}
          </button>
        );
      })}
    </div>
  );
}

/** How far memory fades before each planned review. Later intervals are longer but fade more slowly. */
const FADE = [33, 29, 25, 21, 17];

/** The five-step schedule drawn as a forgetting curve that jumps back up at every review. */
export function ReviewTimeline({ schedule }: { schedule: ScheduleNode[] }) {
  const nodes = [...schedule].sort((a, b) => a.due_date.localeCompare(b.due_date));
  const next = nodes.findIndex((node) => !node.result);
  const now = today();
  const lastStep = Math.max(...nodes.map((node) => node.step), 1);
  return (
    <div className="overflow-x-auto pb-1" tabIndex={0} role="group" aria-label={`艾宾浩斯复习时间轴，共 ${lastStep} 步`}>
      <ol className="flex" style={{ minWidth: `${nodes.length * 3.6}rem` }}>
        {nodes.map((node, index) => {
          const low = FADE[Math.min(node.step, FADE.length) - 1];
          const done = node.result !== null;
          const isNext = index === next;
          const Icon = node.result ? MARKS[node.result].icon : null;
          return (
            <li key={`${node.due_date}-${index}`} className="relative min-w-0 flex-1 basis-0">
              <svg viewBox="0 0 100 40" preserveAspectRatio="none" className={cx('block h-14 w-full', done ? 'text-pen' : 'text-line-strong')} aria-hidden>
                <path d={`M0 4C14 ${low * 0.7} 50 ${low} 100 ${low}V40H0Z`} fill="currentColor" opacity={done ? 0.1 : 0.12} />
                <path
                  d={`M0 4C14 ${low * 0.7} 50 ${low} 100 ${low}${index < nodes.length - 1 ? 'V4' : ''}`}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeDasharray={done ? undefined : '5 4'}
                  vectorEffect="non-scaling-stroke"
                />
              </svg>
              <span
                className={cx(
                  'absolute right-0 flex size-6 translate-x-0 items-center justify-center rounded-full ring-2 ring-sheet',
                  node.result ? MARKS[node.result].solid : isNext ? 'bg-pen text-on-pen' : 'border-2 border-line-strong bg-sheet',
                )}
                style={{ top: `${(low / 40) * 3.5 - 0.75}rem` }}
              >
                {Icon ? <Icon size={13} strokeWidth={3.5} /> : isNext && <span className="size-1.5 rounded-full bg-current" />}
              </span>
              <div className="pt-2 pr-0.5 text-right leading-tight">
                <p className={cx('text-xs', isNext ? 'font-bold text-pen' : 'text-muted')}>{node.is_extra ? '加练' : `第 ${node.step} 步`}</p>
                <p className="font-num text-[15px]">{shortDay(node.due_date)}</p>
                <p className={cx('text-[11px]', isNext && node.due_date < now ? 'font-semibold text-mark' : 'text-faint')}>
                  {node.result ? REVIEW_LABEL[node.result] : isNext ? (node.due_date < now ? '已逾期' : node.due_date === now ? '今天' : '下次') : '待复习'}
                </p>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

export function StreakBoxes({ streak, archived }: { streak: number; archived: boolean }) {
  return (
    <div className="flex items-center gap-2 text-[13px] text-muted">
      <span className="flex gap-1" aria-hidden>
        {[1, 2, 3].map((step) => (
          <span
            key={step}
            className={cx(
              'flex size-5 items-center justify-center rounded-chip border',
              streak >= step ? 'border-ok bg-ok text-sheet' : 'border-line-strong',
            )}
          >
            {streak >= step && <Check size={13} strokeWidth={3.5} />}
          </span>
        ))}
      </span>
      {archived ? '已归档' : `连续独立做对 ${Math.min(streak, 3)} / 3，满 3 次归档`}
    </div>
  );
}

/**
 * Bold words are the blanks when there are any. Most solutions are typed without them, so a few whole
 * short clauses step in, picked the way the backend picks them when an error becomes a flashcard.
 */
function blankWords(text: string): string[] | undefined {
  if (/\*\*[^*]+\*\*/.test(text)) return undefined;
  const prose = text.replace(/```[\s\S]*?```|\$\$[\s\S]*?\$\$|\$[^$]*\$|\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\]/g, '\n');
  const clauses = (prose.match(/[\u4e00-\u9fffA-Za-z0-9]+/g) ?? []).filter((clause) => clause.length >= 2 && clause.length <= 14 && !/^\d+$/.test(clause));
  return [...new Set(clauses)].slice(0, 4);
}

export function Solution({ item }: { item: ErrorItem }) {
  const cloze = useCloze();
  return (
    <div className="group/cloze">
      <ClozeSwitch cloze={cloze} label="挖空自测" emptyNote="这道题的解析里没有可挖的词，加粗几个关键词就有了。" className="mb-4" />
      <dl className="space-y-4">
        {item.wrong_step && (
          <div>
            <dt className="mb-0.5 text-[13px] font-semibold text-mark">我的错步</dt>
            <dd><Markdown>{item.wrong_step}</Markdown></dd>
          </div>
        )}
        <div>
          <dt className="mb-0.5 text-[13px] font-semibold text-mark">错因</dt>
          <dd><Markdown {...cloze.props} clozeKeywords={blankWords(item.root_cause)}>{item.root_cause}</Markdown></dd>
        </div>
        <div>
          <dt className="mb-0.5 text-[13px] font-semibold text-ok">正确思路</dt>
          <dd><Markdown {...cloze.props} clozeKeywords={blankWords(item.correct_approach)}>{item.correct_approach}</Markdown></dd>
        </div>
      </dl>
    </div>
  );
}
