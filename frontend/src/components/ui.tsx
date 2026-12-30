import { ChevronDown, Search, X } from 'lucide-react';
import {
  useEffect, useId, useRef, type ButtonHTMLAttributes, type ComponentPropsWithoutRef, type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { cx } from '../lib/format';

type Variant = 'primary' | 'outline' | 'ghost' | 'danger';

const VARIANTS: Record<Variant, string> = {
  primary: 'bg-pen text-on-pen shadow-press hover:bg-pen-hover disabled:bg-line disabled:text-faint disabled:shadow-none',
  outline: 'border border-line-strong bg-sheet text-ink shadow-press hover:border-pen hover:text-pen disabled:border-line disabled:text-faint disabled:shadow-none',
  ghost: 'text-muted hover:bg-well hover:text-ink disabled:text-faint disabled:hover:bg-transparent',
  danger: 'bg-mark text-sheet shadow-press hover:opacity-90 disabled:opacity-50',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: 'sm' | 'md';
  busy?: boolean;
  icon?: ReactNode;
}

export function Button({ variant = 'outline', size = 'md', busy, icon, className, children, disabled, ...rest }: ButtonProps) {
  return (
    <button
      type="button"
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      className={cx(
        'inline-flex shrink-0 items-center justify-center gap-1.5 rounded-ctl font-medium whitespace-nowrap transition-colors pointer-coarse:min-h-11',
        size === 'sm' ? 'min-h-8 px-2.5 text-[13px]' : 'min-h-10 px-3.5 text-sm',
        VARIANTS[variant],
        className,
      )}
      {...rest}
    >
      {busy ? <span className="spinner" aria-hidden /> : icon}
      {children}
    </button>
  );
}

export function IconButton({ label, className, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cx(
        'inline-flex size-9 shrink-0 items-center justify-center rounded-ctl text-muted transition-colors hover:bg-well hover:text-ink disabled:opacity-40 pointer-coarse:size-11',
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

export function LinkButton({ variant = 'outline', size = 'md', className, ...rest }: ComponentPropsWithoutRef<'a'> & { variant?: Variant; size?: 'sm' | 'md' }) {
  return (
    <a
      className={cx(
        'inline-flex shrink-0 items-center justify-center gap-1.5 rounded-ctl font-medium whitespace-nowrap transition-colors pointer-coarse:min-h-11',
        size === 'sm' ? 'min-h-8 px-2.5 text-[13px]' : 'min-h-10 px-3.5 text-sm',
        VARIANTS[variant],
        className,
      )}
      {...rest}
    />
  );
}

interface FieldProps {
  label: string;
  hint?: ReactNode;
  required?: boolean;
  className?: string;
  children: (id: string, hintId: string | undefined) => ReactNode;
}

export function Field({ label, hint, required, className, children }: FieldProps) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  return (
    <div className={cx('min-w-0', className)}>
      <label htmlFor={id} className="mb-1 block text-[13px] font-medium text-muted">
        {label}
        {required && <span className="text-mark"> *</span>}
      </label>
      {children(id, hintId)}
      {hint && (
        <p id={hintId} className="mt-1 text-xs leading-relaxed text-faint">
          {hint}
        </p>
      )}
    </div>
  );
}

type InputProps = Omit<ComponentPropsWithoutRef<'input'>, 'onChange'> &
  Omit<FieldProps, 'children'> & { onChange: (value: string) => void };

export function TextInput({ label, hint, required, className, onChange, autoComplete = 'off', ...rest }: InputProps) {
  return (
    <Field {...{ label, hint, required, className }}>
      {(id, hintId) => (
        <input
          id={id}
          aria-describedby={hintId}
          required={required}
          autoComplete={autoComplete}
          className="field"
          onChange={(event) => onChange(event.target.value)}
          {...rest}
        />
      )}
    </Field>
  );
}

type AreaProps = Omit<ComponentPropsWithoutRef<'textarea'>, 'onChange'> &
  Omit<FieldProps, 'children'> & { onChange: (value: string) => void; draft?: boolean };

export function TextArea({ label, hint, required, className, onChange, draft, rows = 4, ...rest }: AreaProps) {
  return (
    <Field {...{ label, hint, required, className }}>
      {(id, hintId) => (
        <textarea
          id={id}
          aria-describedby={hintId}
          required={required}
          rows={rows}
          className={cx('field resize-y', draft && 'draft')}
          onChange={(event) => onChange(event.target.value)}
          {...rest}
        />
      )}
    </Field>
  );
}

type SelectProps<T extends string> = Omit<ComponentPropsWithoutRef<'select'>, 'onChange' | 'value'> &
  Omit<FieldProps, 'children'> & {
    value: T;
    onChange: (value: T) => void;
    options: readonly (readonly [T, string])[];
  };

export function Select<T extends string>({ label, hint, required, className, value, onChange, options, ...rest }: SelectProps<T>) {
  return (
    <Field {...{ label, hint, required, className }}>
      {(id, hintId) => (
        <select
          id={id}
          aria-describedby={hintId}
          required={required}
          className="field"
          value={value}
          onChange={(event) => onChange(event.target.value as T)}
          {...rest}
        >
          {options.map(([key, text]) => (
            <option key={key} value={key}>
              {text}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

/** A select without a visible label, for filter rows and table cells. */
export function MiniSelect<T extends string>({
  label, value, onChange, options, className, disabled,
}: {
  label: string;
  value: T;
  onChange: (value: T) => void;
  options: readonly (readonly [T, string])[];
  className?: string;
  disabled?: boolean;
}) {
  return (
    <select
      aria-label={label}
      title={label}
      className={cx('field pointer-coarse:min-h-11', className)}
      value={value}
      disabled={disabled}
      onChange={(event) => onChange(event.target.value as T)}
    >
      {options.map(([key, text]) => (
        <option key={key} value={key}>
          {text}
        </option>
      ))}
    </select>
  );
}

/** The state of one row, set in place. The colour repeats what the text says. */
export function StatusSelect<T extends string>({ label, value, tone, onChange, options }: {
  label: string;
  value: T;
  tone: Tone;
  onChange: (value: T) => void;
  options: readonly (readonly [T, string])[];
}) {
  return (
    <span className={cx('relative inline-flex shrink-0 items-center rounded-full transition-shadow hover:ring-1 hover:ring-current', TONES[tone])}>
      <select
        aria-label={label}
        title={label}
        value={value}
        onChange={(event) => onChange(event.target.value as T)}
        className="min-h-7 appearance-none rounded-full bg-transparent pr-7 pl-3 text-[13px] font-medium pointer-coarse:min-h-11 [&>option]:bg-sheet [&>option]:text-ink"
      >
        {options.map(([key, text]) => (
          <option key={key} value={key}>
            {text}
          </option>
        ))}
      </select>
      <ChevronDown size={13} className="pointer-events-none absolute right-2.5" aria-hidden />
    </span>
  );
}

export function SearchBox({ value, onChange, label }: { value: string; onChange: (value: string) => void; label: string }) {
  return (
    <div className="relative min-w-0">
      <Search size={16} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-faint" aria-hidden />
      <input type="search" autoComplete="off" aria-label={label} placeholder={label} value={value} onChange={(event) => onChange(event.target.value)} className="field !pl-9 pointer-coarse:min-h-11" />
    </div>
  );
}

export function Checkbox({
  checked, onChange, children, disabled, className,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: ReactNode;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <label className={cx('flex items-start gap-2.5 py-1 text-sm', disabled ? 'cursor-not-allowed text-faint' : 'cursor-pointer', className)}>
      <input
        type="checkbox"
        className="mt-[3px] size-4 shrink-0 accent-(--pen)"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="min-w-0">{children}</span>
    </label>
  );
}

export function Tabs<T extends string>({
  label, value, onChange, options, className,
}: {
  label: string;
  value: T;
  onChange: (value: T) => void;
  options: readonly (readonly [T, ReactNode])[];
  className?: string;
}) {
  return (
    <div role="group" aria-label={label} className={cx('flex gap-6 overflow-x-auto shadow-[inset_0_-1px_0_var(--line-strong)]', className)}>
      {options.map(([key, text]) => (
        <button
          key={key}
          type="button"
          aria-pressed={key === value}
          onClick={() => onChange(key)}
          className={cx(
            'min-h-10 border-b-2 px-0.5 text-sm font-medium whitespace-nowrap transition-colors pointer-coarse:min-h-11',
            key === value ? 'border-pen font-semibold text-ink' : 'border-transparent text-muted hover:text-ink',
          )}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

export type Tone = 'plain' | 'pen' | 'ok' | 'warn' | 'bad';

const TONES: Record<Tone, string> = {
  plain: 'bg-well text-muted',
  pen: 'bg-pen-soft text-pen',
  ok: 'bg-ok-soft text-ok',
  warn: 'bg-hl-soft text-hl-ink',
  bad: 'bg-mark-soft text-mark',
};

export function Tag({ tone = 'plain', children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return (
    <span className={cx('inline-flex items-center gap-1 rounded-chip px-1.5 py-0.5 text-xs font-medium whitespace-nowrap', TONES[tone], className)}>
      {children}
    </span>
  );
}

export function Notice({ tone = 'plain', title, children, action, className }: {
  tone?: Tone;
  title?: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cx('flex flex-wrap items-center gap-x-4 gap-y-2 rounded-ctl px-4 py-3 text-sm', TONES[tone], className)}>
      <div className="min-w-0 flex-1 basis-56">
        {title && <p className="font-semibold">{title}</p>}
        {children && <div className={cx('leading-relaxed', Boolean(title) && 'mt-0.5 text-ink')}>{children}</div>}
      </div>
      {action}
    </div>
  );
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-10 text-center">
      <BlankSheet />
      <p className="mt-3 font-semibold">{title}</p>
      {children && <p className="mt-1 max-w-[36em] text-sm leading-relaxed text-muted">{children}</p>}
      {action && <div className="mt-4 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}

/** An unwritten sheet of squared paper with one highlighted line. */
function BlankSheet() {
  return (
    <svg width="44" height="52" viewBox="0 0 44 52" fill="none" aria-hidden>
      <path d="M4.5 1.5h26l9 9v37a3 3 0 0 1-3 3h-32a3 3 0 0 1-3-3v-43a3 3 0 0 1 3-3Z" className="fill-sheet stroke-line-strong" />
      <path d="M30.5 1.5v6a3 3 0 0 0 3 3h6" className="stroke-line-strong" />
      <path d="M8 24.5h28M8 31.5h28M8 38.5h28M15 18v26M22 18v26M29 18v26" className="stroke-grid" />
      <path d="M8 13h15" strokeWidth="5" className="stroke-hl" />
    </svg>
  );
}

export function Loading({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-3 p-5" role="status" aria-label="正在加载">
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="skeleton h-5" style={{ width: `${92 - index * 17}%` }} />
      ))}
    </div>
  );
}

export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="sheet">
      <Empty title="没有加载出来" action={<Button onClick={onRetry}>重新加载</Button>}>
        {message}
      </Empty>
    </div>
  );
}

export function PageHeader({ title, children, actions, detail }: {
  title: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
  /** True while a phone shows one record, where the header would only push the content down. */
  detail?: boolean;
}) {
  return (
    <header className={cx('no-print mb-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-3', detail && 'max-lg:hidden')}>
      <div className="min-w-0">
        <h1 className="font-title text-[28px] leading-tight font-bold sm:text-[34px]">{title}</h1>
        {children && <p className="mt-1.5 max-w-[46em] text-sm text-pretty text-muted">{children}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </header>
  );
}

export function SectionTitle({ children, aside, className }: { children: ReactNode; aside?: ReactNode; className?: string }) {
  return (
    <div className={cx('mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5', className)}>
      <h2 className="font-title text-[19px] leading-snug font-bold">{children}</h2>
      {aside && <div className="text-[13px] text-muted">{aside}</div>}
    </div>
  );
}

/** Digits set large in numerals, with the units around them small: "1 小时 15 分". */
function Quantity({ children }: { children: string }) {
  if (!/\d/.test(children)) return <span className="font-sans text-[17px]">{children}</span>;
  return children.split(/(\d[\d.]*%?(?:\s?\/\s?\d+)?)/).map((part, index) =>
    index % 2 ? part : part.trim() && <span key={index} className="mx-1 font-sans text-[13px] font-normal text-muted">{part.trim()}</span>);
}

/** One cell of a score box. */
export function Stat({ label, value, sub, alert, circled, size = 'md' }: {
  label: string;
  value: string;
  sub?: string;
  alert?: boolean;
  /** Ringed in red pen, for the one number that needs action today. */
  circled?: boolean;
  size?: 'md' | 'lg';
}) {
  return (
    <div className="flex min-w-0 flex-col items-center justify-center px-2 py-4 text-center">
      <dt className="max-w-full truncate text-[13px] text-muted" title={label}>{label}</dt>
      <dd className={cx('relative mt-2 font-num leading-none font-bold whitespace-nowrap', size === 'lg' ? 'text-[34px]' : 'text-[22px]', (alert || circled) && 'text-mark')}>
        <Quantity>{value}</Quantity>
        {circled && (
          <svg viewBox="0 0 100 60" preserveAspectRatio="none" fill="none" className="pointer-events-none absolute -inset-x-4 -inset-y-2 h-[calc(100%+1rem)] w-[calc(100%+2rem)] text-mark" aria-hidden>
            <path d="M66 6C40 0 7 9 4 31c-2 19 25 26 50 24 27-2 45-13 42-31C93 9 62 2 34 10" stroke="currentColor" strokeWidth="2" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          </svg>
        )}
      </dd>
      {sub && <dd className="mt-2 max-w-full truncate text-xs text-faint" title={sub}>{sub}</dd>}
    </div>
  );
}

const openModals: symbol[] = [];
const FOCUSABLE = 'a[href],button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),summary,[tabindex="0"]';

export function Modal({
  title, onClose, children, footer, size = 'md', sticky = false,
}: {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg';
  /** Ignore clicks on the backdrop, for dialogs that hold text the student may lose. */
  sticky?: boolean;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  // Read during the first render: an autoFocus field has already taken focus by the time effects run.
  const opener = useRef(document.activeElement as HTMLElement | null);
  const titleId = useId();

  useEffect(() => {
    const token = Symbol();
    openModals.push(token);
    document.body.style.overflow = 'hidden';
    const root = panel.current!;
    if (!root.contains(document.activeElement)) {
      (root.querySelector<HTMLElement>('[autofocus],[data-autofocus]') ?? root).focus();
    }

    const onKey = (event: KeyboardEvent) => {
      if (openModals.at(-1) !== token) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        close.current();
      } else if (event.key === 'Tab') {
        const items = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((item) => item.offsetParent !== null);
        if (!items.length) return;
        const edge = event.shiftKey ? items[0] : items[items.length - 1];
        const outside = !root.contains(document.activeElement) || document.activeElement === root;
        if (document.activeElement === edge || (outside && event.shiftKey)) {
          event.preventDefault();
          (event.shiftKey ? items[items.length - 1] : items[0]).focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      openModals.splice(openModals.indexOf(token), 1);
      if (!openModals.length) document.body.style.overflow = '';
      opener.current?.focus?.({ preventScroll: true });
    };
  }, []);

  return createPortal(
    <div
      className="no-print fixed inset-0 z-[60] flex items-end justify-center bg-black/45 backdrop-blur-[2px] sm:items-center sm:p-6"
      style={{ animation: 'appear 0.15s ease-out' }}
      onMouseDown={(event) => {
        if (!sticky && event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={cx(
          'flex max-h-[92dvh] w-full flex-col rounded-t-2xl bg-sheet shadow-float outline-none sm:max-h-[88dvh] sm:rounded-xl',
          size === 'sm' ? 'sm:max-w-md' : size === 'lg' ? 'sm:max-w-4xl' : 'sm:max-w-2xl',
        )}
        style={{ animation: 'rise 0.2s cubic-bezier(0.2, 0.8, 0.2, 1)' }}
      >
        <div className="flex items-center justify-between gap-4 border-b border-line py-2.5 pr-2.5 pl-5">
          <h2 id={titleId} className="min-w-0 font-title text-lg leading-snug font-bold">
            {title}
          </h2>
          <IconButton label="关闭" onClick={onClose}>
            <X size={18} />
          </IconButton>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4">{children}</div>
        {footer && (
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line px-5 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

/** List beside detail on wide screens. On phones it shows one at a time and the hash decides which. */
export function SplitView({ list, detail, open }: { list: ReactNode; detail: ReactNode; open: boolean }) {
  return (
    <div className="grid items-start gap-6 lg:grid-cols-[19rem_minmax(0,1fr)] xl:grid-cols-[22rem_minmax(0,1fr)]">
      <div className={cx('min-w-0 lg:sticky lg:top-6 lg:block', open && 'hidden')}>{list}</div>
      <div className={cx('min-w-0 lg:block', !open && 'hidden')}>{detail}</div>
    </div>
  );
}
