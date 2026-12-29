import { NotebookPen, Plus } from 'lucide-react';
import { useState } from 'react';
import { useAi } from '../app/ai';
import { useAppData } from '../app/data';
import { useFeedback } from '../app/feedback';
import { ErrorForm } from '../components/ErrorForm';
import { ImageStrip, ImageUploader } from '../components/ImageUploader';
import { Markdown } from '../components/Markdown';
import { providerFor, ProviderPicker } from '../components/ProviderPicker';
import { SessionList } from '../components/SessionList';
import {
  Button, Checkbox, Empty, Loading, LoadError, MiniSelect, Notice, PageHeader, SectionTitle, Select, SplitView, Tag, TextArea, TextInput,
} from '../components/ui';
import { api } from '../lib/api';
import { cx, isCompleteError, stamp, toErrorDraft, toText, type ErrorDraft } from '../lib/format';
import { useLoad } from '../lib/hooks';
import { href, navigate, useRoute } from '../lib/router';
import type { ErrorItem, ExamResponse, ProviderName, RawErrorItem, TutorSession, UploadedImage } from '../lib/types';

export default function ExamView() {
  const { id } = useRoute();
  const { courses } = useAppData();
  const [course, setCourse] = useState('');
  const sessions = useLoad(`exam|${course}`, () => api.get<TutorSession[]>('/tutor/sessions', { kind: 'exam_review', course_id: course }));

  return (
    <>
      <PageHeader title="试卷复盘" detail={Boolean(id)} actions={id && id !== 'new' && <Button variant="primary" icon={<Plus size={16} />} onClick={() => navigate('#/exam/new')}>新复盘</Button>}>
        看清分数丢在哪，再决定下一周练什么。
      </PageHeader>
      <SplitView
        open={Boolean(id)}
        list={
          <div className="space-y-3">
            {!id && <Button variant="primary" className="w-full lg:hidden" icon={<Plus size={16} />} onClick={() => navigate('#/exam/new')}>新复盘</Button>}
            <MiniSelect label="按课程筛选" value={course} onChange={setCourse} options={[['', '全部课程'], ...courses.map((item) => [item.id, item.title] as const)]} />
            <SessionList sessions={sessions} view="exam" current={id} empty="复盘过的试卷会留在这里，方便对比几次考试。" />
          </div>
        }
        detail={
          !id || id === 'new'
            ? <NewReview defaultCourse={course} onDone={(session) => { void sessions.reload(); navigate(href('exam', session.id)); }} />
            : <Report key={id} id={id} />
        }
      />
    </>
  );
}

const Back = () => <a href="#/exam" className="mb-2 inline-flex min-h-9 items-center text-sm text-muted underline-offset-4 hover:text-pen hover:underline lg:hidden">返回复盘记录</a>;

function NewReview({ defaultCourse, onDone }: { defaultCourse: string; onDone: (session: TutorSession) => void }) {
  const { courses } = useAppData();
  const { run, busy, elapsed } = useAi();
  const [course, setCourse] = useState(defaultCourse);
  const [title, setTitle] = useState('');
  const [score, setScore] = useState('');
  const [text, setText] = useState('');
  const [images, setImages] = useState<UploadedImage[]>([]);
  const [provider, setProvider] = useState<ProviderName | null>(null);

  const start = async () => {
    const result = await run<ExamResponse>({
      label: '试卷复盘',
      path: '/tutor/exam-review',
      provider: providerFor(provider, images.length > 0),
      body: {
        course_id: course || null, title: title.trim() || '试卷复盘', exam_text: text, score_info: score.trim() || null,
        image_filenames: images.map((image) => image.filename),
      },
    });
    if (result) onDone(result.session);
  };

  return (
    <div>
      <Back />
      <SectionTitle>复盘一张试卷</SectionTitle>
      <div className="sheet">
        <fieldset disabled={busy} className="space-y-4 px-5 py-5 sm:px-7">
          <div className="grid gap-4 sm:grid-cols-2">
            <TextInput label="试卷名称" value={title} onChange={setTitle} placeholder="高数期中 2026 秋" />
            <Select label="所属课程" value={course} onChange={setCourse} options={[['', '不关联'], ...courses.map((item) => [item.id, item.title] as const)]} />
          </div>
          <TextInput label="得分情况" value={score} onChange={setScore} placeholder="78 / 100，大题 5 扣 8 分，填空错 2 个" />
          <ImageUploader value={images} onChange={setImages} label="按页上传试卷照片" disabled={busy} />
          <TextArea label="试卷文字与我的作答" rows={9} value={text} onChange={setText} placeholder="贴题目、自己的答案和扣分点。照片清楚时可以留空" />
        </fieldset>
        <div className="flex flex-wrap items-center gap-3 border-t border-line px-5 py-3 sm:px-7">
          <ProviderPicker value={provider} onChange={setProvider} vision={images.length > 0} disabled={busy} className="mr-auto w-full sm:w-auto" />
          <Button variant="primary" busy={busy} disabled={!text.trim() && !images.length} onClick={start}>{busy ? `正在读卷，${elapsed} 秒` : '开始复盘'}</Button>
        </div>
      </div>
    </div>
  );
}

function Report({ id }: { id: string }) {
  const { courseTitle } = useAppData();
  const { data: session, error, reload } = useLoad(id, () => api.get<TutorSession>(`/tutor/sessions/${id}`));
  if (!session) return <><Back />{error ? <LoadError message={error} onRetry={reload} /> : <div className="sheet"><Loading rows={6} /></div>}</>;

  const analysis = session.exam_analysis ?? {};
  const highlights = (analysis.highlights ?? []).map(toText).filter(Boolean);
  const breakthroughs = (analysis.top_breakthroughs ?? []).map(toText).filter(Boolean);
  const reviews = analysis.question_reviews ?? [];
  return (
    <div>
      <Back />
      <header className="mb-4">
        <h2 className="font-title text-2xl leading-snug font-bold">{session.title}</h2>
        <p className="mt-0.5 text-[13px] text-muted">{courseTitle(session.course_id)}　{stamp(session.created_at)}</p>
        {session.student_draft && <p className="mt-1.5 text-lg font-semibold text-mark">{session.student_draft}</p>}
      </header>

      <div className="space-y-7">
        <section>
          <SectionTitle>分数丢在哪</SectionTitle>
          <div className="sheet px-5 py-5 sm:px-7"><LossChart breakdown={analysis.loss_breakdown ?? {}} /></div>
        </section>

        <div className="grid items-start gap-7 xl:grid-cols-2">
          {breakthroughs.length > 0 && (
            <section>
              <SectionTitle>先攻这几处</SectionTitle>
              <ol className="sheet divide-y divide-line">
                {breakthroughs.map((text, index) => (
                  <li key={index} className="flex gap-3.5 px-5 py-3.5">
                    <span className="font-num text-2xl leading-tight font-bold text-pen">{index + 1}</span>
                    <Markdown className="flex-1">{text}</Markdown>
                  </li>
                ))}
              </ol>
            </section>
          )}
          {highlights.length > 0 && (
            <section>
              <SectionTitle>做得好的地方</SectionTitle>
              <ul className="sheet divide-y divide-line">
                {highlights.map((text, index) => <li key={index} className="px-5 py-3.5"><Markdown>{text}</Markdown></li>)}
              </ul>
            </section>
          )}
        </div>

        <Candidates session={session} items={analysis.candidate_errors ?? []} />

        {reviews.length > 0 && (
          <section>
            <SectionTitle>逐题反馈</SectionTitle>
            <ul className="sheet divide-y divide-line">
              {reviews.map((review, index) => {
                const record = (review && typeof review === 'object' && !Array.isArray(review) ? review : { feedback: review }) as Record<string, unknown>;
                const { question_id, id: altId, feedback, ...rest } = record;
                const extra = Object.values(rest).map(toText).filter(Boolean);
                return (
                  <li key={index} className="grid gap-x-4 gap-y-1 px-5 py-4 sm:grid-cols-[4.5rem_minmax(0,1fr)]">
                    <span className="font-num text-lg leading-snug font-bold">{toText(question_id ?? altId) || index + 1}</span>
                    <div className="space-y-1.5">
                      {toText(feedback) && <Markdown>{toText(feedback)}</Markdown>}
                      {extra.map((text, at) => <Markdown key={at} className="text-sm text-muted">{text}</Markdown>)}
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        {(session.question_md || (session.image_paths?.length ?? 0) > 0) && (
          <details className="sheet">
            <summary className="min-h-11 px-5 py-2.5 text-sm font-semibold">查看试卷原文</summary>
            <div className="space-y-4 border-t border-line px-5 py-4">
              <ImageStrip filenames={session.image_paths} />
              {session.question_md && <Markdown>{session.question_md}</Markdown>}
            </div>
          </details>
        )}
      </div>
    </div>
  );
}

const LOSS_LABELS: Record<string, [string, string]> = {
  concept_gap: ['概念缺口', '定义、条件没掌握'],
  method_unfamiliar: ['方法不熟', '知道概念，不会下手'],
  careless: ['粗心失误', '会做但写错'],
  presentation_norm: ['书写规范', '缺步骤、漏条件'],
  time_management: ['时间分配', '没来得及做'],
};

function points(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? Math.abs(value) : null;
  if (typeof value === 'string') {
    const match = /\d+(?:\.\d+)?/.exec(value);
    return match ? Number(match[0]) : null;
  }
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return points(record.points ?? record.score ?? record.value ?? record.loss ?? record.count);
  }
  return null;
}

const rounded = (value: number) => String(Math.round(value * 10) / 10);

/** One measure over five fixed categories, so one hue and a direct label on each bar. */
function LossChart({ breakdown }: { breakdown: Record<string, unknown> }) {
  const known = Object.keys(LOSS_LABELS).map((key) => ({ key, name: LOSS_LABELS[key][0], hint: LOSS_LABELS[key][1], value: points(breakdown[key]) ?? 0 }));
  const other = Object.entries(breakdown)
    .filter(([key]) => !(key in LOSS_LABELS))
    .map(([key, value]) => ({ key, name: key, hint: '', value: points(value) ?? 0 }))
    .filter((row) => row.value > 0);
  const rows = [...known, ...other];
  const total = rows.reduce((sum, row) => sum + row.value, 0);
  const peak = Math.max(...rows.map((row) => row.value));
  if (!total) return <p className="text-sm text-muted">这份材料没有足够的扣分依据，所以没有归因。补充得分情况后重新复盘会更准。</p>;
  const top = rows.find((row) => row.value === peak)!;
  return (
    <figure>
      <figcaption className="mb-4 text-sm">
        可归因的失分共 <strong className="font-num text-xl">{rounded(total)}</strong> 分，其中「{top.name}」最多，占 {Math.round((peak / total) * 100)}%。
      </figcaption>
      <table className="w-full border-collapse text-sm">
        <thead className="sr-only"><tr><th>原因</th><th>失分</th></tr></thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key} title={`${row.name}：${rounded(row.value)} 分，占 ${Math.round((row.value / total) * 100)}%`} className="group">
              <th scope="row" className="w-24 py-2 pr-3 text-left align-middle font-medium sm:w-48">
                {row.name}
                {row.hint && <span className="hidden text-xs font-normal text-faint sm:block">{row.hint}</span>}
              </th>
              <td className="border-l border-line-strong py-2">
                <span className="flex items-center gap-2">
                  <span className="h-5 rounded-r-[4px] bg-mark group-hover:opacity-80" style={{ width: `${(row.value / peak) * 72}%` }} aria-hidden />
                  <span className={cx('whitespace-nowrap', !row.value && 'pl-1 text-faint')}>
                    <span className="font-num text-base">{rounded(row.value)}</span> 分
                    {row.value > 0 && <span className="ml-1.5 text-xs text-muted">{Math.round((row.value / total) * 100)}%</span>}
                  </span>
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

const isCareless = (raw: RawErrorItem) => {
  const type = toText(raw.error_type).toLowerCase();
  return Boolean(raw.is_careless) || type.includes('粗心') || type === 'careless';
};

function Candidates({ session, items }: { session: TutorSession; items: RawErrorItem[] }) {
  const { courses } = useAppData();
  const { toast, fail } = useFeedback();
  const [course, setCourse] = useState(session.course_id ?? courses[0]?.id ?? '');
  const existing = useLoad(course ? `errors|${course}` : null, () => api.get<ErrorItem[]>('/errors', { course_id: course }));
  const [unchecked, setUnchecked] = useState<number[]>([]);
  const [editing, setEditing] = useState<ErrorDraft | null>(null);
  const [busy, setBusy] = useState(false);

  const rows = items.map((raw, index) => {
    const draft = { source_ref: session.title, ...toErrorDraft(raw) };
    const owned = existing.data?.find((item) => item.question_md.trim() === draft.question_md);
    return { index, draft, owned, careless: isCareless(raw), complete: isCompleteError(draft) };
  });
  const ready = rows.filter((row) => !row.owned && !row.careless && row.complete);
  const chosen = ready.filter((row) => !unchecked.includes(row.index));

  const add = async () => {
    setBusy(true);
    try {
      const { created } = await api.post<{ created: ErrorItem[] }>(`/tutor/exam-review/${session.id}/import-errors`, { course_id: course, selected_indices: chosen.map((row) => row.index) });
      toast({ title: `已导入 ${created.length} 道错题`, body: `${created.map((item) => item.code).join('、')}，明天开始第一次复习。`, action: { label: '打开错题本', onClick: () => navigate(href('errors', created[0]?.id)) } });
      await existing.reload();
    } catch (error) {
      fail(error, '错题没有导入');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section>
      <SectionTitle aside={ready.length > 0 && `已选 ${chosen.length} / ${ready.length} 道`}>候选错题</SectionTitle>
      <div className="sheet">
        {!rows.length ? (
          <Empty title="没有建议入本的题">失分主要来自粗心或证据不足。粗心项可以记到「粗心习惯自查」。</Empty>
        ) : (
          <>
            <ul className="divide-y divide-line">
              {rows.map((row) => {
                const selectable = ready.includes(row);
                return (
                  <li key={row.index} className="flex items-start gap-1 px-5 py-4">
                    <Checkbox
                      className="min-w-0 flex-1"
                      checked={selectable && !unchecked.includes(row.index)}
                      disabled={!selectable || busy}
                      onChange={(checked) => setUnchecked((current) => (checked ? current.filter((index) => index !== row.index) : [...current, row.index]))}
                    >
                      <span className="flex flex-wrap items-center gap-2 text-ink">
                        <span className="font-semibold">{row.draft.error_type ?? '未归类'}</span>
                        <span className="text-[13px] text-muted">{[row.draft.chapter_name, row.draft.source_ref].filter(Boolean).join('，')}</span>
                        {row.owned && <Tag tone="ok">已收录为 {row.owned.code}</Tag>}
                        {row.careless && <Tag tone="warn">粗心题，不入本</Tag>}
                        {!row.complete && !row.careless && <Tag tone="bad">信息不全</Tag>}
                      </span>
                      <Markdown className="mt-1.5 text-ink">{row.draft.question_md ?? '缺少题干'}</Markdown>
                      {row.draft.root_cause && <Markdown className="mt-1 text-[13px] text-muted">{`错因：${row.draft.root_cause}`}</Markdown>}
                    </Checkbox>
                    {!row.complete && !row.careless && !row.owned && <Button size="sm" onClick={() => setEditing(row.draft)}>补全</Button>}
                  </li>
                );
              })}
            </ul>
            <div className="flex flex-wrap items-center gap-3 border-t border-line px-5 py-3">
              {session.course_id ? (
                <p className="mr-auto text-[13px] text-muted">导入到「{courses.find((item) => item.id === session.course_id)?.title}」</p>
              ) : (
                <MiniSelect label="导入到哪门课" className="mr-auto !w-64" value={course} onChange={setCourse} options={courses.length ? courses.map((item) => [item.id, item.title] as const) : [['', '请先新建课程']]} />
              )}
              <Button variant="primary" icon={<NotebookPen size={16} />} busy={busy} disabled={!chosen.length || !course} onClick={add}>
                导入所选 {chosen.length} 道
              </Button>
            </div>
          </>
        )}
      </div>
      {existing.error && <Notice tone="warn" className="mt-3">没能核对错题本里已有的题，导入前请留意重复。</Notice>}
      {editing && <ErrorForm courseId={course} lockCourse={Boolean(session.course_id)} draft={editing} note="补上带星号的几项就能收录。" onClose={() => setEditing(null)} onSaved={existing.reload} />}
    </section>
  );
}
