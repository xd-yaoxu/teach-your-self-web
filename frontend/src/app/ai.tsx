import { ClipboardPaste, Copy, Download } from 'lucide-react';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button, Modal, Notice, TextArea } from '../components/ui';
import { api, ApiError, errorText, relayImageUrl, uploadUrl } from '../lib/api';
import { copyText, useElapsed } from '../lib/hooks';
import type { AiMeta, ProviderName, RelayImage } from '../lib/types';
import { useFeedback } from './feedback';

export interface AiRequest {
  /** Names the job in dialogs and toasts, such as "生成讲义". */
  label: string;
  path: string;
  body: Record<string, unknown>;
  provider: ProviderName | null;
  /** Images already stored with the session, which the student must attach by hand when relaying. */
  images?: string[];
}

interface RelayJob {
  request: AiRequest;
  bundle: string;
  /** Scanned pages the backend turned into pictures for this job. */
  relayImages: RelayImage[];
  settle: (response: AiMeta | null) => void;
}

type Send = (request: AiRequest) => Promise<AiMeta | null>;
const AiContext = createContext<Send | null>(null);

const payload = ({ body, provider }: AiRequest) => (provider ? { ...body, provider } : body);

/** Points at the first JSON mistake. Unescaped LaTeX backslashes are by far the most common one. */
function jsonProblem(text: string): string | null {
  const start = text.search(/[[{]/);
  if (start < 0) return null;
  const end = Math.max(text.lastIndexOf('}'), text.lastIndexOf(']'));
  if (end < start) return '看起来 JSON 没有复制完整，缺少结尾的括号。';
  try {
    JSON.parse(text.slice(start, end + 1));
    return null;
  } catch {
    return /[^\\]\\[^"\\/bfnrtu]/.test(text)
      ? '这段 JSON 里有未转义的反斜杠。LaTeX 命令需要写成 \\\\frac、\\\\xi 这样的双反斜杠。'
      : '这段内容还不是合法 JSON，请检查引号、逗号和括号。';
  }
}

/** The scanned pages to hand over. The page number stands apart, so a long book title cannot push it out of sight. */
function ScannedPages({ pages }: { pages: RelayImage[] }) {
  return (
    <div className="mt-3 text-sm">
      <p className="text-muted">这次要读的 {pages.length} 张扫描页，请按页码顺序一并发给 AI：</p>
      <ul className="mt-2 grid grid-cols-2 gap-2">
        {pages.map((page) => (
          <li key={page.filename} className="flex min-w-0 gap-2.5 rounded-ctl border border-line p-1.5">
            <a href={page.url} target="_blank" rel="noreferrer" title={`在新标签页看大图：${page.label}`} className="shrink-0">
              <img src={page.url} alt={page.label} className="h-20 w-14 rounded border border-line-strong bg-well object-cover object-top" />
            </a>
            <div className="flex min-w-0 flex-1 flex-col text-xs">
              <span className="font-num text-base leading-tight font-bold text-pen" aria-hidden>P{page.page}</span>
              <span className="line-clamp-2 text-muted" title={page.label}>{page.label}</span>
              <a
                href={relayImageUrl(page.filename, true, page.page)}
                download={`page-${page.page}.png`}
                aria-label={`下载${page.label}`}
                className="mt-auto inline-flex min-h-6 items-center gap-1 font-medium text-pen underline-offset-4 hover:underline pointer-coarse:min-h-9"
              >
                <Download size={13} aria-hidden />
                下载
              </a>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ManualRelayModal({ job, onDone }: { job: RelayJob; onDone: () => void }) {
  const { toast, confirm } = useFeedback();
  const [reply, setReply] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const input = useRef<HTMLDivElement>(null);
  const images = job.request.images ?? (job.request.body.image_filenames as string[] | undefined) ?? [];
  const problem = useMemo(() => jsonProblem(reply), [reply]);

  const finish = (response: AiMeta | null) => {
    const filenames = job.relayImages.map((image) => image.filename);
    // Whatever stays behind is removed by the backend after a day.
    if (filenames.length) void api.post('/ai/relay-images/cleanup', { filenames }).catch(() => undefined);
    job.settle(response);
    onDone();
  };

  const close = async () => {
    if (busy) return;
    if (reply.trim() && !(await confirm({ title: '放弃这份回复？', body: '粘贴的内容不会保留。', confirmLabel: '放弃', danger: true }))) return;
    finish(null);
  };

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      finish(await api.post<AiMeta>(job.request.path, { ...payload(job.request), relay_response: reply }));
    } catch (reason) {
      setError(errorText(reason));
      input.current?.querySelector('textarea')?.focus();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={`手工中转 · ${job.request.label}`}
      size="lg"
      sticky
      onClose={close}
      footer={
        <>
          <Button onClick={close} disabled={busy}>取消</Button>
          <Button variant="primary" busy={busy} disabled={!reply.trim()} onClick={submit}>提交回复</Button>
        </>
      }
    >
      <p className="mb-4 text-sm leading-relaxed text-muted">
        把提示词发给任意 AI 网页版，再把它的回复完整贴回来，效果与直连引擎一致。
      </p>
      <div className="grid gap-5 md:grid-cols-2">
        <section>
          <TextArea label="第 1 步　复制提示词" readOnly value={job.bundle} onChange={() => undefined} className="[&_textarea]:h-64 [&_textarea]:font-mono [&_textarea]:!text-xs" />
          <Button
            className="mt-2 w-full"
            variant={copied ? 'outline' : 'primary'}
            icon={<Copy size={16} />}
            onClick={async () => {
              const done = await copyText(job.bundle);
              setCopied(done);
              if (!done) toast({ tone: 'warn', title: '浏览器拦截了复制', body: '请在文本框里全选后手动复制。' });
            }}
          >
            {copied ? '已复制，可再次复制' : '复制全部提示词'}
          </Button>
          {images.length > 0 && (
            <div className="mt-3 text-sm">
              <p className="text-muted">请把这 {images.length} 张图片一并发给 AI：</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {images.map((name, index) => (
                  <a key={name} href={uploadUrl(name)} target="_blank" rel="noreferrer" title="在新标签页打开原图">
                    <img src={uploadUrl(name)} alt={`附图 ${index + 1}`} className="size-16 rounded border border-line-strong object-cover" />
                  </a>
                ))}
              </div>
            </div>
          )}
          {job.relayImages.length > 0 && <ScannedPages pages={job.relayImages} />}
        </section>
        <section ref={input}>
          <TextArea
            label="第 2 步　粘贴 AI 的回复"
            draft
            className="[&_textarea]:h-64"
            value={reply}
            aria-invalid={error ? true : undefined}
            placeholder={'{ "title": … }\n前后带说明文字或代码围栏也可以'}
            onChange={(value) => {
              setReply(value);
              setError(null);
            }}
          />
          <Button
            className="mt-2 w-full"
            icon={<ClipboardPaste size={16} />}
            onClick={async () => {
              try {
                setReply(await navigator.clipboard.readText());
                setError(null);
              } catch {
                toast({ tone: 'warn', title: '读不到剪贴板', body: '请在上方输入框里按 Ctrl+V 或长按粘贴。' });
              }
            }}
          >
            从剪贴板粘贴
          </Button>
          {error ? (
            <Notice tone="bad" title="这份回复没有通过检查" className="mt-3">
              {error}
              {problem && <span className="mt-1 block">{problem}</span>}
              <span className="mt-1 block text-muted">内容已保留，改好后可以直接再次提交。</span>
            </Notice>
          ) : (
            problem && <Notice tone="warn" className="mt-3">{problem}</Notice>
          )}
        </section>
      </div>
    </Modal>
  );
}

export function AiProvider({ children }: { children: ReactNode }) {
  const [jobs, setJobs] = useState<(RelayJob & { id: number })[]>([]);
  const nextId = useRef(0);

  const send = useCallback<Send>(async (request) => {
    const response = await api.post<AiMeta>(request.path, payload(request));
    if (!response.manual_relay || !response.prompt_bundle) return response;
    const { prompt_bundle: bundle, relay_images: relayImages = [] } = response;
    return new Promise((settle) => setJobs((queue) => [...queue, { id: ++nextId.current, request, bundle, relayImages, settle }]));
  }, []);

  return (
    <AiContext.Provider value={send}>
      {children}
      {jobs[0] && <ManualRelayModal key={jobs[0].id} job={jobs[0]} onDone={() => setJobs((queue) => queue.slice(1))} />}
    </AiContext.Provider>
  );
}

/**
 * Runs one AI workflow. Resolves to null when it was cancelled or failed; the failure is already on screen.
 * Keeps working after the calling component unmounts, so a dialog may be closed while the model is thinking.
 */
export function useAi() {
  const send = useContext(AiContext);
  if (!send) throw new Error('useAi needs AiProvider');
  const { toast } = useFeedback();
  const [busy, setBusy] = useState(false);
  const elapsed = useElapsed(busy);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const run = useCallback(
    async <T extends AiMeta>(request: AiRequest): Promise<T | null> => {
      setBusy(true);
      try {
        const response = await send(request);
        for (const warning of response?.warnings ?? []) toast({ tone: 'warn', title: `${request.label}：请留意`, body: warning });
        return response as T | null;
      } catch (error) {
        const needsSetup = error instanceof ApiError && /KEY_MISSING|DISABLED|NOT_INSTALLED|AUTH_REQUIRED/.test(error.code ?? '');
        toast({
          tone: 'bad',
          title: `${request.label}没有完成`,
          body: errorText(error),
          action: needsSetup ? { label: '去设置引擎', onClick: () => (window.location.hash = '#/settings') } : undefined,
        });
        return null;
      } finally {
        if (mounted.current) setBusy(false);
      }
    },
    [send, toast],
  );

  return { run, busy, elapsed };
}
