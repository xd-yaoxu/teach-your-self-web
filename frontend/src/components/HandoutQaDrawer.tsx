import { MessageCircleQuestion, Quote, Send, Sparkles, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useAi } from '../app/ai';
import { useFeedback } from '../app/feedback';
import { api } from '../lib/api';
import type { Handout, HandoutAskResponse, HandoutQa, ProviderName } from '../lib/types';
import { InteractiveFrame } from './InteractiveFrame';
import { Markdown } from './Markdown';
import { ProviderPicker } from './ProviderPicker';
import { Button, IconButton } from './ui';

const QUOTE_PROMPTS = [
  '用大白话重新解释这段',
  '这一步是怎么推出来的？',
  '举一个最简具体例子帮我理解',
  '这里考试容易怎么挖坑？',
];

const GENERAL_PROMPTS = [
  '用大白话帮我串一遍本讲义的核心脉络',
  '这节最容易混淆的概念或前提条件是什么？',
  '例题里的辅助构造/关键思路是怎么想到的？',
  '帮我总结这节最常考的题眼与套路',
];

const TOUCH = typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;

export function HandoutQaDrawer({
  handout,
  qa,
  open,
  pendingQuote,
  onClearQuote,
  onClose,
  onUpdated,
}: {
  handout: Handout;
  qa: HandoutQa | null;
  open: boolean;
  pendingQuote: string | null;
  onClearQuote: () => void;
  onClose: () => void;
  onUpdated: (next: HandoutQa) => void;
}) {
  const { run, busy, elapsed } = useAi();
  const { toast, fail, confirm } = useFeedback();
  const [question, setQuestion] = useState('');
  const [sending, setSending] = useState<{ question: string; quote: string | null } | null>(null);
  const [provider, setProvider] = useState<ProviderName | null>(null);
  const [clearing, setClearing] = useState(false);

  const inputRef = useRef<HTMLTextAreaElement>(null);
  const latestRef = useRef<HTMLLIElement>(null);
  const seenCount = useRef(0);
  const messages = qa?.messages ?? [];

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (open) {
      window.setTimeout(() => inputRef.current?.focus(), 60);
    }
  }, [open, pendingQuote]);

  useEffect(() => {
    if (open && seenCount.current > 0 && messages.length > seenCount.current) {
      latestRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    seenCount.current = messages.length;
  }, [open, messages.length]);

  if (!open) return null;

  const ask = async (rawText: string) => {
    const text = rawText.trim();
    if (!text || busy) return;
    const quoteToSend = pendingQuote?.trim() || null;
    setSending({ question: text, quote: quoteToSend });
    const res = await run<HandoutAskResponse>({
      label: '讲义实时答疑',
      path: `/ai/handouts/${handout.id}/ask`,
      provider,
      body: {
        question: text,
        quote: quoteToSend,
      },
    });
    setSending(null);
    if (!res) return;
    onUpdated(res.qa);
    setQuestion('');
    if (quoteToSend) onClearQuote();
  };

  const clearHistory = async () => {
    if (!messages.length) return;
    const agreed = await confirm({
      title: '清空本篇讲义的答疑记录？',
      body: '清空后将重新开始对话，不影响讲义正文和已保存的学习记录。',
      confirmLabel: '清空对话',
      danger: true,
    });
    if (!agreed) return;
    setClearing(true);
    try {
      await api.remove(`/handouts/${handout.id}/qa`);
      onUpdated({
        id: null,
        handout_id: handout.id,
        course_id: handout.course_id,
        messages: [],
        created_at: null,
        updated_at: null,
      });
      toast({ title: '已清空本篇伴读对话' });
    } catch (err) {
      fail(err, '清空失败');
    } finally {
      setClearing(false);
    }
  };

  const chips = pendingQuote ? QUOTE_PROMPTS : GENERAL_PROMPTS;

  return (
    <>
      {/* Backdrop only on smaller screens; desktop stays non-modal so user can keep reading & highlighting the handout */}
      <div
        aria-hidden
        onClick={onClose}
        className="no-print fixed inset-0 z-40 bg-ink/25 backdrop-blur-[1px] xl:hidden"
      />

      <aside
        aria-label="讲义实时答疑"
        className="no-print fixed inset-y-0 right-0 z-50 flex w-full max-w-[30rem] flex-col border-l border-line-strong bg-paper shadow-float"
        style={{ animation: 'appear 0.16s ease-out' }}
      >
        <header className="flex items-start justify-between gap-2 border-b border-line bg-sheet px-4 py-3.5 sm:px-5">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 font-title text-base font-bold text-ink">
              <MessageCircleQuestion size={18} className="shrink-0 text-pen" />
              看不懂随时问
            </h2>
            <p className="mt-0.5 truncate text-xs text-muted" title={handout.title}>
              伴读：{handout.day_label} {handout.title}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            {messages.length > 0 && (
              <IconButton label="清空本篇答疑记录" disabled={busy || clearing} onClick={() => void clearHistory()}>
                <Trash2 size={15} />
              </IconButton>
            )}
            <IconButton label="关闭伴读答疑" onClick={onClose}>
              <X size={17} />
            </IconButton>
          </div>
        </header>

        <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:px-5" aria-live="polite">
          {messages.length === 0 && !sending && (
            <div className="space-y-4">
              <div className="sheet p-4 text-sm leading-relaxed text-muted">
                <p className="font-semibold text-ink">卡在某一步或概念没看懂？直接发问就行。</p>
                <p className="mt-1">
                  你可以直接输入问题，或者在左侧讲义中<strong className="font-semibold text-ink">用鼠标划选任意一段文字/公式</strong>，点击浮出的「问老师这段」。提问会自动沉淀到本学科学习记忆中。
                </p>
              </div>
              <div>
                <p className="mb-2 flex items-center gap-1.5 text-xs font-medium text-muted">
                  <Sparkles size={13} className="text-pen" />
                  {pendingQuote ? '针对你选中的片段，点一下直接问：' : '或者点下面常见问题直接开聊：'}
                </p>
                <div className="flex flex-wrap gap-2">
                  {chips.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      disabled={busy}
                      onClick={() => void ask(prompt)}
                      className="rounded-ctl border border-line-strong bg-sheet px-3 py-1.5 text-left text-[13px] text-ink transition-colors hover:border-pen hover:bg-pen-soft/45 hover:text-pen disabled:opacity-50"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {messages.length > 0 && (
            <ol className="space-y-4">
              {messages.map((entry, idx) => {
                const isLast = idx === messages.length - 1;
                if (entry.role === 'user') {
                  return (
                    <li key={idx} className="ml-auto max-w-[92%] space-y-2 rounded-ctl bg-pen-soft px-3.5 py-2.5 text-sm">
                      {entry.quote && (
                        <div className="rounded-chip border-l-2 border-pen bg-sheet/80 px-2.5 py-1.5 text-xs text-muted">
                          <p className="mb-0.5 flex items-center gap-1 font-medium text-pen">
                            <Quote size={11} />
                            讲义片段
                          </p>
                          <Markdown className="text-xs leading-relaxed">{entry.quote}</Markdown>
                        </div>
                      )}
                      <Markdown className="text-sm">{entry.content}</Markdown>
                    </li>
                  );
                }
                return (
                  <li key={idx} ref={isLast ? latestRef : undefined} className="sheet scroll-mt-3 space-y-3 px-4 py-3.5">
                    <p className="text-xs font-semibold text-pen">老师实时解答</p>
                    <Markdown className="text-[14.5px]">{entry.content}</Markdown>
                    {entry.interactive_html && <InteractiveFrame title="伴读互动图示" html={entry.interactive_html} />}
                  </li>
                );
              })}
            </ol>
          )}

          {sending && (
            <div className="space-y-3">
              <div className="ml-auto max-w-[92%] space-y-2 rounded-ctl bg-pen-soft px-3.5 py-2.5 text-sm opacity-75">
                {sending.quote && (
                  <div className="rounded-chip border-l-2 border-pen bg-sheet/80 px-2.5 py-1.5 text-xs text-muted">
                    <Markdown className="text-xs leading-relaxed">{sending.quote}</Markdown>
                  </div>
                )}
                <Markdown className="text-sm">{sending.question}</Markdown>
              </div>
              <p className="flex items-center gap-2 px-1 text-xs text-muted">
                <span className="spinner text-pen" />
                老师正在对照讲义解答，{elapsed} 秒
              </p>
            </div>
          )}
        </div>

        <form
          className="border-t border-line-strong bg-sheet p-3.5"
          onSubmit={(event) => {
            event.preventDefault();
            void ask(question);
          }}
        >
          {pendingQuote && (
            <div className="mb-2.5 rounded-ctl border border-pen/30 bg-pen-soft/50 px-3 py-2">
              <div className="mb-1 flex items-center justify-between gap-2 text-xs font-semibold text-pen">
                <span className="flex items-center gap-1">
                  <Quote size={12} />
                  已引用讲义片段
                </span>
                <button
                  type="button"
                  onClick={onClearQuote}
                  aria-label="取消引用片段"
                  className="rounded p-0.5 text-muted hover:bg-sheet hover:text-ink"
                >
                  <X size={13} />
                </button>
              </div>
              <div className="max-h-20 overflow-y-auto text-xs text-ink">
                <Markdown className="text-xs leading-relaxed">{pendingQuote}</Markdown>
              </div>
              {messages.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {QUOTE_PROMPTS.slice(0, 3).map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      disabled={busy}
                      onClick={() => void ask(prompt)}
                      className="rounded-chip border border-pen/25 bg-sheet px-2 py-0.5 text-[11px] font-medium text-pen hover:bg-pen hover:text-on-pen"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <textarea
            ref={inputRef}
            aria-label="向老师提问讲义中看不懂的地方"
            rows={2}
            value={question}
            disabled={busy}
            onChange={(event) => setQuestion(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
                event.preventDefault();
                void ask(question);
              }
            }}
            placeholder={
              pendingQuote
                ? TOUCH
                  ? '这段哪里没看懂？比如：为什么能这样变？'
                  : '这段哪里没看懂？Ctrl+Enter 发送'
                : TOUCH
                  ? '写下讲义里没看懂的步骤或概念'
                  : '写下没看懂的步骤、定义或公式，Ctrl+Enter 发送'
            }
            className="field draft max-h-40 resize-y"
          />

          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <ProviderPicker value={provider} onChange={setProvider} disabled={busy} className="mr-auto" />
            <Button
              size="sm"
              type="submit"
              variant="primary"
              busy={busy}
              disabled={!question.trim()}
              icon={<Send size={14} />}
            >
              发问
            </Button>
          </div>
        </form>
      </aside>
    </>
  );
}
