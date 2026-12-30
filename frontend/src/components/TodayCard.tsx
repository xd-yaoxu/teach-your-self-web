import { ArrowRight, Check, Shuffle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useAppData } from '../app/data';
import { api, onDataChange } from '../lib/api';
import { cx } from '../lib/format';
import { useLoad } from '../lib/hooks';
import { pickQuote, type Stage } from '../lib/quotes';
import { href } from '../lib/router';
import type { Dashboard, TodayActivityResponse } from '../lib/types';

/** What today looks like right now: how much is done, what comes next, and how far along that is. */
function summarize(dash: Dashboard, { activity, existing_logs: logs }: TodayActivityResponse) {
  const { today, due_errors: due, due_flashcards_count: cards } = dash;
  const waiting = new Set(due.map((item) => item.id));
  const reviewed = new Set(activity.errors_reviewed.map((item) => item.id).filter((id) => !waiting.has(id))).size;
  const { tasks_completed: finished, tasks_total: planned, ...rest } = activity.counts;

  const open = dash.upcoming_tasks.some((task) => task.scheduled_date <= today);
  const started = finished > 0 || logs.length > 0 || Object.values(rest).some((count) => count > 0);

  const minutes = logs.reduce((sum, log) => sum + log.study_minutes, 0);
  const stage: Stage = !started ? 'start' : due.length || cards || open ? 'going' : 'done';
  return {
    logged: logs.length ? (minutes ? `已记 ${minutes} 分钟` : '已记录') : '还没记录',
    review: { done: reviewed, total: reviewed + due.length },
    tasks: { done: finished, total: planned },
    cards,
    // The dashboard picks it, so both places always name the same thing.
    next: dash.next_action,
    stage,
  };
}

/** Sits at the foot of the sidebar. Shorter windows drop the quote first, then the next step, then the card. */
export function TodayCard() {
  const { online } = useAppData();
  const { data, reload } = useLoad(online ? 'today' : null, () =>
    Promise.all([api.get<Dashboard>('/dashboard'), api.get<TodayActivityResponse>('/study-logs/today-activity')]),
  );

  // Any save on any page may change these numbers, and so may the phone while this tab is in the background.
  useEffect(() => {
    let timer = 0;
    const soon = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void reload(), 400);
    };
    const onVisible = () => {
      if (!document.hidden) soon();
    };
    const stop = onDataChange(soon);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearTimeout(timer);
      stop();
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [reload]);

  if (!data || !data[0].courses_overview.length) return null;
  const { logged, review, tasks, cards, next, stage } = summarize(...data);

  return (
    <div className="mt-4 mb-5 hidden space-y-3.5 short:mt-2 short:mb-4 short:space-y-3 [@media(min-height:685px)]:block" style={{ animation: 'appear 0.2s ease-out' }}>
      <section aria-label="今日进度" className="sheet text-[13px]">
        <div className="px-3 pt-2.5 pb-3">
          <h2 className="flex items-baseline justify-between gap-2">
            <span className="font-title text-[15px] font-bold">今日</span>
            <span className="text-xs font-normal text-muted">{logged}</span>
          </h2>
          <ul className="mt-1.5 space-y-1">
            <Progress label="复习" {...review} empty="没有到期错题" />
            <li className="flex items-center gap-2.5">
              <span className="shrink-0 text-muted">闪卡</span>
              {cards > 0 ? (
                <a href={href('flashcards', null, { mode: 'due' })} className="group/cards flex flex-1 items-center justify-end gap-1 rounded-chip leading-5 text-pen">
                  <span><span className="font-num text-[15px] font-bold">{cards}</span> 张待翻</span>
                  <ArrowRight size={13} className="shrink-0 transition-transform group-hover/cards:translate-x-0.5" aria-hidden />
                </a>
              ) : (
                <span className="leading-5 text-faint">没有到期闪卡</span>
              )}
            </li>
            <Progress label="任务" {...tasks} empty="没有排任务" />
          </ul>
        </div>
        {next ? (
          <a href={next.route} className="group hidden border-t border-line px-3 pt-2 pb-2.5 transition-colors hover:bg-well [@media(min-height:740px)]:block">
            <span className="flex justify-between gap-2 text-xs text-muted">
              接下来
              <span className={cx(next.urgency === 'high' && 'font-semibold text-mark')}>{next.badge}</span>
            </span>
            <span className="mt-0.5 flex items-end gap-1.5 leading-snug font-semibold text-pen">
              <span title={next.title} className="line-clamp-2 min-w-0 flex-1 short:line-clamp-1">{next.title}</span>
              <ArrowRight size={14} className="mb-0.5 shrink-0 transition-transform group-hover:translate-x-0.5" />
            </span>
          </a>
        ) : (
          <p className="hidden items-center gap-1.5 border-t border-line px-3 py-2.5 font-semibold text-ok [@media(min-height:740px)]:flex">
            <Check size={15} strokeWidth={3} className="shrink-0" />
            今天的都做完了
          </p>
        )}
      </section>
      {/* A new key draws a new line, so each finished item brings a fresh one. */}
      <Quote key={`${stage}|${review.done + tasks.done}`} stage={stage} />
    </div>
  );
}

function Progress({ label, done, total, empty }: { label: string; done: number; total: number; empty: string }) {
  const full = done >= total;
  return (
    <li className="flex items-center gap-2.5">
      <span className="shrink-0 text-muted">{label}</span>
      {total > 0 ? (
        <>
          <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-line" aria-hidden>
            <span
              className={cx('block h-full rounded-full transition-[width] duration-300', full ? 'bg-ok' : 'bg-pen')}
              style={{ width: `${(done / total) * 100}%` }}
            />
          </span>
          <span className={cx('flex shrink-0 items-center gap-1 font-num text-[15px] leading-5 font-bold', full && 'text-ok')}>
            {full && <Check size={13} strokeWidth={3} aria-hidden />}
            {done}/{total}
          </span>
        </>
      ) : (
        <span className="leading-5 text-faint">{empty}</span>
      )}
    </li>
  );
}

/** Click for another one. */
function Quote({ stage }: { stage: Stage }) {
  const [line, setLine] = useState(() => pickQuote(stage));
  return (
    <button
      type="button"
      title="换一句"
      onClick={() => setLine((current) => pickQuote(stage, current))}
      className="group hidden w-full items-end gap-1.5 rounded-ctl px-1 text-left font-title text-sm leading-relaxed text-muted transition-colors hover:text-ink [@media(min-height:795px)]:flex"
    >
      <span key={line} className="min-w-0 flex-1" style={{ animation: 'appear 0.2s ease-out' }}>
        {/* Whole clauses wrap together, so a line never ends in the middle of a word. */}
        {line.match(/[^，]+，?/g)?.map((clause) => <span key={clause} className="inline-block">{clause}</span>)}
      </span>
      <Shuffle size={13} className="mb-1 shrink-0 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" aria-hidden />
    </button>
  );
}
