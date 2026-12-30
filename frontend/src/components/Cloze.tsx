import { RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { cx } from '../lib/format';
import type { ClozeProps } from './Markdown';
import { Button } from './ui';

export interface Cloze {
  on: boolean;
  all: boolean;
  setOn: (on: boolean) => void;
  showAll: () => void;
  /** Covers every blank again, whether it was opened alone or with the rest. */
  again: () => void;
  /** Spread onto <Markdown>. */
  props: Pick<ClozeProps, 'cloze' | 'clozeRevealAll' | 'clozeResetKey'>;
}

export function useCloze(initial = false): Cloze {
  const [on, setOn] = useState(initial);
  const [all, setAll] = useState(false);
  const [round, setRound] = useState(0);
  const again = () => {
    setAll(false);
    setRound((value) => value + 1);
  };
  return {
    on,
    all,
    setOn: (next) => {
      setOn(next);
      again();
    },
    showAll: () => setAll(true),
    again,
    props: { cloze: on, clozeRevealAll: all, clozeResetKey: round },
  };
}

/**
 * Blanks or full text, plus a fresh start. Put it inside a `group/cloze` element together with the text:
 * the note then shows by itself when that text has nothing to blank.
 */
export function ClozeSwitch({ cloze, label = '挖空背诵', emptyNote, className }: {
  cloze: Cloze;
  label?: string;
  emptyNote: string;
  className?: string;
}) {
  return (
    <div className={cx('no-print flex flex-wrap items-center gap-x-2 gap-y-1.5', className)}>
      <div role="group" aria-label="显示方式" className="flex gap-0.5 rounded-ctl bg-line/70 p-0.5">
        {([[true, label], [false, '显示全文']] as const).map(([value, text]) => (
          <button
            key={text}
            type="button"
            aria-pressed={cloze.on === value}
            onClick={() => cloze.on !== value && cloze.setOn(value)}
            className={cx(
              'min-h-7 rounded-[5px] px-2.5 text-[13px] font-medium whitespace-nowrap transition-colors pointer-coarse:min-h-10',
              cloze.on === value ? 'bg-sheet text-pen shadow-press dark:bg-line-strong' : 'text-muted hover:text-ink',
            )}
          >
            {text}
          </button>
        ))}
      </div>
      {cloze.on && (
        <>
          <span className="hidden group-has-[.cloze]/cloze:block">
            <Button size="sm" variant="ghost" icon={<RotateCcw size={14} />} onClick={cloze.again}>重新挖空</Button>
          </span>
          <p className="text-[13px] text-muted group-has-[.cloze]/cloze:hidden">{emptyNote}</p>
        </>
      )}
    </div>
  );
}
