import { BookCheck, Lightbulb, NotebookPen, Plus, Send } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useAi } from '../app/ai';
import { useAppData } from '../app/data';
import { useFeedback } from '../app/feedback';
import { ErrorForm } from '../components/ErrorForm';
import { ImageStrip, ImageUploader } from '../components/ImageUploader';
import { InteractiveFrame } from '../components/InteractiveFrame';
import { Markdown } from '../components/Markdown';
import { providerFor, ProviderPicker } from '../components/ProviderPicker';
import { SessionList, STAGES } from '../components/SessionList';
import { Button, Checkbox, Loading, LoadError, MiniSelect, Notice, PageHeader, SectionTitle, Select, SplitView, Tag, TextArea, TextInput } from '../components/ui';
import { api } from '../lib/api';
import { cx, type ErrorDraft } from '../lib/format';
import { useLoad } from '../lib/hooks';
import { href, navigate, useRoute } from '../lib/router';
import type { ErrorItem, ProviderName, SocraticResponse, TutorSession, UploadedImage } from '../lib/types';

export default function SocraticView() {
  const { id, query } = useRoute();
  const { courses } = useAppData();
  const initialCourse = query.get('course') ?? '';
  const [course, setCourse] = useState(initialCourse);
  const sessions = useLoad(`socratic|${course}`, () => api.get<TutorSession[]>('/tutor/sessions', { kind: 'socratic', course_id: course }));

  useEffect(() => {
    if (initialCourse) setCourse(initialCourse);
  }, [initialCourse]);

  return (
    <>
      <PageHeader title="苏格拉底导学" detail={Boolean(id)} actions={id && id !== 'new' && <Button variant="primary" icon={<Plus size={16} />} onClick={() => navigate('#/socratic/new')}>问新题</Button>}>
        先找题眼，再走关键一步，最后才看完整讲解。
      </PageHeader>
      <SplitView
        open={Boolean(id)}
        list={
          <div className="space-y-3">
            {!id && <Button variant="primary" className="w-full lg:hidden" icon={<Plus size={16} />} onClick={() => navigate('#/socratic/new')}>问新题</Button>}
            <MiniSelect label="按课程筛选" value={course} onChange={setCourse} options={[['', '全部课程'], ...courses.map((item) => [item.id, item.title] as const)]} />
            <SessionList sessions={sessions} view="socratic" current={id} empty="问过的题会留在这里，可以随时接着聊。" />
          </div>
        }
        detail={
          !id || id === 'new'
            ? <NewQuestion defaultCourse={course} onStarted={(session) => { void sessions.reload(); navigate(href('socratic', session.id)); }} />
            : <Conversation key={id} id={id} onUpdated={sessions.reload} />
        }
      />
    </>
  );
}

function Stages({ stage }: { stage: number }) {
  return (
    <ol className="grid grid-cols-3 gap-1.5" aria-label={`当前在第 ${stage} 阶段，共 3 阶段`}>
      {STAGES.map(({ title, note }, index) => {
        const step = index + 1;
        return (
          <li key={title} aria-current={step === stage ? 'step' : undefined} className={cx('border-t-[3px] pt-2', step <= stage ? 'border-pen' : 'border-line-strong')}>
            <p className={cx('text-sm font-semibold', step > stage && 'text-faint')}>
              <span className="mr-1 font-num text-base">{step}</span>
              <span className={step === stage ? 'marker' : undefined}>{title}</span>
            </p>
            <p className="mt-0.5 hidden text-xs leading-snug text-muted sm:block">{note}</p>
          </li>
        );
      })}
    </ol>
  );
}

function NewQuestion({ defaultCourse, onStarted }: { defaultCourse: string; onStarted: (session: TutorSession) => void }) {
  const { courses } = useAppData();
  const { run, busy, elapsed } = useAi();
  const [course, setCourse] = useState(defaultCourse);
  const [title, setTitle] = useState('');
  const [question, setQuestion] = useState('');
  const [draft, setDraft] = useState('');
  const [images, setImages] = useState<UploadedImage[]>([]);
  const [direct, setDirect] = useState(false);
  const [provider, setProvider] = useState<ProviderName | null>(null);

  const start = async () => {
    const result = await run<SocraticResponse>({
      label: '苏格拉底导学',
      path: '/tutor/socratic/start',
      provider: providerFor(provider, images.length > 0),
      body: {
        course_id: course || null, title: title.trim(), question_md: question, student_draft: draft.trim() || null,
        image_filenames: images.map((image) => image.filename), direct_full: direct,
      },
    });
    if (result) onStarted(result.session);
  };

  return (
    <div>
      <a href="#/socratic" className="mb-2 inline-flex min-h-9 items-center text-sm text-muted underline-offset-4 hover:text-pen hover:underline lg:hidden">返回答疑记录</a>
      <SectionTitle>问一道题</SectionTitle>
      <div className="sheet">
        <fieldset disabled={busy} className="space-y-4 px-5 py-5 sm:px-7">
          <TextArea label="题目" rows={5} value={question} onChange={setQuestion} placeholder="把题目粘贴或写在这里，例如：设 f 在 [0,1] 连续、在 (0,1) 可导，f(0)=0，f(1)=1……" hint="可以直接上传题目图片或扫描 PDF，也可以图文一起；公式写普通文本或 LaTeX 都可以。" />
          <ImageUploader value={images} onChange={setImages} label="上传题目或草稿照片" disabled={busy} />
          <TextArea label="我的草稿" draft rows={6} value={draft} onChange={setDraft} placeholder="写到哪算哪。老师会先肯定做对的步骤，再指出第一处卡点" />
          <div className="grid gap-4 sm:grid-cols-2">
            <Select label="所属课程（关联后自动供 AI 写讲义参考）" value={course} onChange={setCourse} options={[['', '不关联'], ...courses.map((item) => [item.id, item.title] as const)]} />
            <TextInput label="标题" value={title} onChange={setTitle} placeholder="留空则取题目开头" />
          </div>
          <Checkbox checked={direct} onChange={setDirect}>
            跳过引导，直接看完整解析
            <span className="block text-[13px] text-muted">赶时间时用。平时按三步走，记得更牢。</span>
          </Checkbox>
        </fieldset>
        <div className="flex flex-wrap items-center gap-3 border-t border-line px-5 py-3 sm:px-7">
          <ProviderPicker value={provider} onChange={setProvider} vision={images.length > 0} disabled={busy} className="mr-auto w-full sm:w-auto" />
          <Button variant="primary" busy={busy} disabled={!question.trim() && !images.length} onClick={start}>
            {busy ? `老师在看题，${elapsed} 秒` : direct ? '看完整解析' : '开始引导'}
          </Button>
        </div>
      </div>
    </div>
  );
}

const TOUCH = window.matchMedia('(pointer: coarse)').matches;
const STUCK = '我卡住了，请直接给我完整讲解。';

function Conversation({ id, onUpdated }: { id: string; onUpdated: () => void }) {
  const { courses, courseTitle } = useAppData();
  const { toast, fail } = useFeedback();
  const { run, busy, elapsed } = useAi();
  const { data: session, error, reload, setData } = useLoad(id, () => api.get<TutorSession>(`/tutor/sessions/${id}`));
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState<string | null>(null);
  const [provider, setProvider] = useState<ProviderName | null>(null);
  const [collecting, setCollecting] = useState(false);
  const [collected, setCollected] = useState<ErrorItem | null>(null);
  const [bindingCourse, setBindingCourse] = useState(false);
  const latest = useRef<HTMLLIElement>(null);
  const count = session?.messages.length ?? 0;
  const seen = useRef(0);

  useEffect(() => {
    // Bring a new reply to the top of the view. Opening an old session stays at the question.
    if (seen.current && count > seen.current) latest.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    seen.current = count;
  }, [count]);

  const back = <a href="#/socratic" className="mb-2 inline-flex min-h-9 items-center text-sm text-muted underline-offset-4 hover:text-pen hover:underline lg:hidden">返回答疑记录</a>;
  if (!session) return <>{back}{error ? <LoadError message={error} onRetry={reload} /> : <div className="sheet"><Loading rows={6} /></div>}</>;

  const images = session.image_paths ?? [];
  const updateCourse = async (nextCourseId: string) => {
    setBindingCourse(true);
    try {
      const updated = await api.patch<TutorSession>(`/tutor/sessions/${id}`, {
        course_id: nextCourseId || null,
      });
      setData(updated);
      onUpdated();
      toast({
        title: nextCourseId ? `已关联至「${courseTitle(nextCourseId)}」` : '已取消课程关联',
        body: nextCourseId ? '这道题与卡点会被纳入该学科记忆，供后续 AI 写讲义参考。' : undefined,
      });
    } catch (err) {
      fail(err, '关联课程失败');
    } finally {
      setBindingCourse(false);
    }
  };

  const send = async (text: string, full: boolean) => {
    setSending(text);
    const result = await run<SocraticResponse>({
      label: full ? '完整讲解' : '苏格拉底导学',
      path: `/tutor/socratic/${id}/reply`,
      provider: providerFor(provider, images.length > 0),
      images,
      body: { message: text, request_full_solution: full },
    });
    setSending(null);
    if (!result) return;
    setData(result.session);
    setMessage('');
    onUpdated();
  };

  const replies = session.messages.filter((entry) => entry.role === 'assistant');
  const suggested = replies.at(-1)?.suggest_error_book === true;
  const errorDraft: ErrorDraft = {
    source_ref: `导学：${session.title}`,
    question_md: session.question_md || `（题目见图片）${session.title}`,
    wrong_step: session.student_draft ?? '',
    error_type: session.title.replace(/\$[^$]*\$?/g, '').trim().slice(0, 24) || '导学收录',
    root_cause: '独立作答时没有找到突破口，需要引导才能完成。',
    correct_approach: [...replies].reverse().find((entry) => entry.stage === 3)?.content ?? replies.at(-1)?.content ?? '',
  };

  return (
    <div>
      {back}
      <div className="sheet mb-4 px-5 py-4 sm:px-7">
        <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 basis-56">
            <h2 className="font-title text-xl font-bold"><Markdown inline className="leading-snug">{session.title}</Markdown></h2>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <MiniSelect
                label="关联学科"
                value={session.course_id ?? ''}
                disabled={bindingCourse}
                onChange={(val) => void updateCourse(val)}
                options={[['', '未关联课程（点击归入学科）'], ...courses.map((item) => [item.id, item.title] as const)]}
                className="!w-52 !text-xs"
              />
              {session.course_id ? (
                <Tag tone="ok">
                  <BookCheck size={12} />
                  已纳入「{courseTitle(session.course_id)}」AI 记忆
                </Tag>
              ) : (
                <span className="text-xs text-muted">归入学科后，后续 AI 写讲义会自动参考本题卡点</span>
              )}
            </div>
          </div>
          <div className="shrink-0">
            {collected ? (
              <a
                href={href('errors', collected.id)}
                className="inline-flex min-h-8 items-center gap-1.5 rounded-ctl bg-ok-soft px-3 text-[13px] font-semibold text-ok hover:underline"
              >
                已收录 {collected.code} · 查看
              </a>
            ) : (
              <Button size="sm" icon={<NotebookPen size={15} />} onClick={() => setCollecting(true)}>
                收录进错题本
              </Button>
            )}
          </div>
        </div>
        <Stages stage={session.stage} />
      </div>

      <ol className="space-y-5" aria-live="polite">
        {session.messages.map((entry, index) => {
          const last = index === session.messages.length - 1;
          if (entry.role === 'user') {
            const first = index === 0;
            return (
              <li key={index} className="ml-auto w-fit max-w-[92%] min-w-0 rounded-sheet bg-pen-soft px-4 py-3 sm:max-w-[80%]">
                {entry.content ? <Markdown>{entry.content}</Markdown> : <span className="text-sm text-muted">{first ? '题目见图片' : '继续'}</span>}
                {first && session.student_draft && (
                  <div className="mt-3 border-t border-pen/30 pt-2.5">
                    <p className="mb-1 text-[13px] font-semibold text-muted">我的草稿</p>
                    <Markdown>{session.student_draft}</Markdown>
                  </div>
                )}
                {first && images.length > 0 && <div className="mt-3"><ImageStrip filenames={images} /></div>}
              </li>
            );
          }
          return (
            <li key={index} ref={last ? latest : undefined} className="sheet min-w-0 scroll-mt-4 space-y-4 px-5 py-5 sm:px-7">
              <p className="text-[13px] font-semibold text-pen">第 {entry.stage} 步　{STAGES[entry.stage - 1]?.title}</p>
              <Markdown className="text-[16px]">{entry.content}</Markdown>
              {entry.interactive_html && <InteractiveFrame title="互动图" html={entry.interactive_html} />}
            </li>
          );
        })}
        {sending !== null && (
          <>
            <li className="ml-auto w-fit max-w-[92%] rounded-sheet bg-pen-soft px-4 py-3 opacity-70 sm:max-w-[80%]"><Markdown>{sending}</Markdown></li>
            <li className="flex items-center gap-2.5 px-1 text-sm text-muted"><span className="spinner text-pen" />老师在看你的思路，{elapsed} 秒</li>
          </>
        )}
      </ol>

      {suggested && (
        <Notice
          tone="warn"
          title={collected ? `已收录为 ${collected.code}` : '这道题值得收进错题本'}
          className="mt-5"
          action={
            collected
              ? <a href={href('errors', collected.id)} className="text-sm font-semibold underline underline-offset-4">去错题本看看</a>
              : <Button size="sm" icon={<NotebookPen size={15} />} onClick={() => setCollecting(true)}>收录错题</Button>
          }
        >
          {collected ? '明天会提醒你第一次复习。' : '题干、草稿和讲解已经替你填好，确认一下就能收录。'}
        </Notice>
      )}

      <form
        className="sheet z-10 mt-5 p-3 lg:sticky lg:bottom-4 lg:shadow-float"
        onSubmit={(event) => {
          event.preventDefault();
          if (message.trim() && !busy) void send(message.trim(), false);
        }}
      >
        <textarea
          aria-label="写下你的想法"
          rows={2}
          value={message}
          disabled={busy}
          onChange={(event) => setMessage(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) event.currentTarget.form?.requestSubmit();
          }}
          placeholder={session.stage < 3 ? TOUCH ? '写下你的下一步' : '写下你的下一步，Ctrl+Enter 发送' : '还有哪里不明白？'}
          className="field draft max-h-52 resize-y"
        />
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <ProviderPicker value={provider} onChange={setProvider} vision={images.length > 0} disabled={busy} className="mr-auto hidden sm:flex" />
          {session.stage < 3 && (
            <Button size="sm" className="mr-auto sm:mr-0" disabled={busy} icon={<Lightbulb size={15} />} onClick={() => send(message.trim() || STUCK, true)}>我卡住了，直接看完整讲解</Button>
          )}
          <Button size="sm" type="submit" variant="primary" className="max-sm:ml-auto" busy={busy} disabled={!message.trim()} icon={<Send size={15} />}>发送</Button>
        </div>
        <details className="mt-1 sm:hidden">
          <summary className="min-h-8 py-1.5 text-[13px] text-muted">换个引擎</summary>
          <ProviderPicker value={provider} onChange={setProvider} vision={images.length > 0} disabled={busy} />
        </details>
      </form>

      {collecting && <ErrorForm courseId={session.course_id} lockCourse={Boolean(session.course_id)} draft={errorDraft} note="已按这次导学填好，请补上所在章节，并把错因改成自己的话。" onClose={() => setCollecting(false)} onSaved={setCollected} />}
    </div>
  );
}
