import { Eye, EyeOff } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { cx } from '../lib/format';

/** Hides spoilers until asked. The content still prints, because paper answers go on their own page. */
export function Fold({
  label, hint, children, defaultOpen = false, className, print = true,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
  defaultOpen?: boolean;
  className?: string;
  print?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className={className}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="no-print flex min-h-11 w-full items-center gap-2.5 rounded-ctl border border-dashed border-line-strong bg-well px-3.5 py-2 text-left text-sm hover:border-pen"
      >
        {open ? <EyeOff size={16} className="shrink-0 text-muted" /> : <Eye size={16} className="shrink-0 text-pen" />}
        <span className="font-semibold">{open ? `收起${label}` : `展开${label}`}</span>
        {hint && !open && <span className="min-w-0 text-[13px] text-muted">{hint}</span>}
      </button>
      <div className={cx(open ? 'mt-4' : print ? 'hidden print:block' : 'hidden')}>{children}</div>
    </div>
  );
}
