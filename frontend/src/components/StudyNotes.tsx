import { Check, CornerDownRight, Triangle } from 'lucide-react';
import type { ReactNode } from 'react';
import { cx } from '../lib/format';
import { Markdown } from './Markdown';

const NOTE = {
  ok: { icon: Check, box: 'border-ok/30 bg-ok-soft/65 dark:bg-ok-soft/50', ink: 'text-ok' },
  bad: { icon: Triangle, box: 'border-mark/30 bg-mark-soft/65 dark:bg-mark-soft/50', ink: 'text-mark' },
};

/** What was mastered or still hurts, marked the way a teacher ticks a margin. */
export function PointList({ tone, title, points, empty, aside, children }: {
  tone: keyof typeof NOTE;
  title: string;
  /** Strings are read as Markdown. */
  points: ReactNode[];
  empty: string;
  aside?: ReactNode;
  /** Extra rows below the points. They count as content, so the empty text stays hidden. */
  children?: ReactNode;
}) {
  const { icon: Icon, box, ink } = NOTE[tone];
  const blank = !points.length && !children;
  return (
    <div className={cx('min-w-0 rounded-ctl border px-4 py-3.5', blank ? 'border-line bg-well' : box)}>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <p className={cx('text-[13px] font-semibold', blank ? 'text-muted' : ink)}>{title}</p>
        {aside}
      </div>
      {points.length > 0 && (
        <ul className="space-y-1.5 text-sm">
          {points.map((point, index) => (
            <li key={index} className="flex gap-2">
              <Icon size={13} strokeWidth={3} className={cx('mt-[5px] shrink-0', ink)} aria-hidden />
              <div className="min-w-0">{typeof point === 'string' ? <Markdown inline className="!leading-normal">{point}</Markdown> : point}</div>
            </li>
          ))}
        </ul>
      )}
      {children}
      {blank && <p className="text-[13px] leading-relaxed text-muted">{empty}</p>}
    </div>
  );
}

/** Where the next lesson picks up. Plain inside a list of records, boxed where it asks for the next step. */
export function NextFocus({ label, children, action, plain }: { label: ReactNode; children: string; action?: ReactNode; plain?: boolean }) {
  return (
    <div className={cx('flex flex-wrap items-center gap-x-4 gap-y-3 text-sm', !plain && 'rounded-ctl border border-pen/30 bg-pen-soft/65 px-4 py-3.5')}>
      <div className="flex min-w-0 flex-1 basis-64 gap-2.5">
        <CornerDownRight size={16} className="mt-0.5 shrink-0 text-pen" aria-hidden />
        <div className="min-w-0">
          <p className="text-[13px] font-semibold text-pen">{label}</p>
          <Markdown className="mt-0.5 !leading-relaxed">{children}</Markdown>
        </div>
      </div>
      {action}
    </div>
  );
}
