import { CircleAlert, CircleCheck, Info, TriangleAlert, X } from 'lucide-react';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button, Modal } from '../components/ui';
import { errorText } from '../lib/api';
import { cx } from '../lib/format';

type Tone = 'ok' | 'info' | 'warn' | 'bad';

interface ToastInput {
  tone?: Tone;
  title: string;
  body?: string;
  action?: { label: string; onClick: () => void };
}

interface ConfirmInput {
  title: string;
  body?: ReactNode;
  confirmLabel: string;
  danger?: boolean;
}

interface Feedback {
  toast: (input: ToastInput) => void;
  /** Shows a caught error. */
  fail: (error: unknown, title?: string) => void;
  confirm: (input: ConfirmInput) => Promise<boolean>;
}

const FeedbackContext = createContext<Feedback | null>(null);

export function useFeedback(): Feedback {
  const value = useContext(FeedbackContext);
  if (!value) throw new Error('useFeedback needs FeedbackProvider');
  return value;
}

const ICONS = { ok: CircleCheck, info: Info, warn: TriangleAlert, bad: CircleAlert };
const ICON_COLOR = { ok: 'text-ok', info: 'text-pen', warn: 'text-hl-ink', bad: 'text-mark' };

function Toast({ toast, onClose }: { toast: ToastInput; onClose: () => void }) {
  const tone = toast.tone ?? 'ok';
  const Icon = ICONS[tone];
  const [held, setHeld] = useState(false);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (held) return;
    const timer = window.setTimeout(() => close.current(), toast.action || tone === 'bad' ? 10_000 : 5_500);
    return () => window.clearTimeout(timer);
  }, [held, toast.action, tone]);

  return (
    <div
      role={tone === 'bad' ? 'alert' : 'status'}
      onMouseEnter={() => setHeld(true)}
      onMouseLeave={() => setHeld(false)}
      className="pointer-events-auto flex w-full items-start gap-2.5 rounded-md border border-line-strong bg-sheet py-3 pr-2 pl-3.5 shadow-float"
      style={{ animation: 'rise 0.2s ease-out' }}
    >
      <Icon size={18} className={cx('mt-0.5 shrink-0', ICON_COLOR[tone])} aria-hidden />
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-semibold">{toast.title}</p>
        {toast.body && <p className="mt-0.5 max-h-40 overflow-y-auto leading-relaxed break-words whitespace-pre-line text-muted">{toast.body}</p>}
        {toast.action && (
          <button
            type="button"
            className="mt-1.5 font-semibold text-pen underline underline-offset-4"
            onClick={() => {
              toast.action?.onClick();
              onClose();
            }}
          >
            {toast.action.label}
          </button>
        )}
      </div>
      <button type="button" aria-label="关闭通知" className="rounded p-1.5 text-faint hover:text-ink" onClick={onClose}>
        <X size={15} />
      </button>
    </div>
  );
}

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<(ToastInput & { id: number })[]>([]);
  const [question, setQuestion] = useState<(ConfirmInput & { resolve: (answer: boolean) => void }) | null>(null);
  const nextId = useRef(0);

  const toast = useCallback((input: ToastInput) => {
    const id = ++nextId.current;
    setToasts((current) => [...current, { ...input, id }].slice(-3));
  }, []);
  const fail = useCallback(
    (error: unknown, title = '操作没有完成') => toast({ tone: 'bad', title, body: errorText(error) }),
    [toast],
  );
  const confirm = useCallback(
    (input: ConfirmInput) => new Promise<boolean>((resolve) => setQuestion({ ...input, resolve })),
    [],
  );
  const answer = (value: boolean) => {
    question?.resolve(value);
    setQuestion(null);
  };

  const value = useMemo(() => ({ toast, fail, confirm }), [toast, fail, confirm]);
  return (
    <FeedbackContext.Provider value={value}>
      {children}
      {question && (
        <Modal
          title={question.title}
          size="sm"
          onClose={() => answer(false)}
          footer={
            <>
              <Button onClick={() => answer(false)}>取消</Button>
              <Button variant={question.danger ? 'danger' : 'primary'} onClick={() => answer(true)}>
                {question.confirmLabel}
              </Button>
            </>
          }
        >
          <div className="text-sm leading-relaxed text-muted">{question.body}</div>
        </Modal>
      )}
      <div className="no-print pointer-events-none fixed inset-x-3 top-[calc(0.75rem+env(safe-area-inset-top))] z-[80] flex flex-col gap-2 sm:top-auto sm:right-5 sm:bottom-5 sm:left-auto sm:w-96">
        {toasts.map((item) => (
          <Toast key={item.id} toast={item} onClose={() => setToasts((current) => current.filter((other) => other.id !== item.id))} />
        ))}
      </div>
    </FeedbackContext.Provider>
  );
}
