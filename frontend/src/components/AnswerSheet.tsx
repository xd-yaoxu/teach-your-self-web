import { Check, CircleHelp, NotebookPen, Send, TriangleAlert, X } from 'lucide-react';
import { useState } from 'react';
import { useAi } from '../app/ai';
import { useFeedback } from '../app/feedback';
import { api } from '../lib/api';
import { cx, isCompleteError, stamp, toErrorDraft, toText, type ErrorDraft } from '../lib/format';
import { useLoad } from '../lib/hooks';
import type {
  CarelessLog, CarelessLogCreated, ErrorItem, GradeResponse, Grading, Handout, ItemReview, ProviderName, Submission, UploadedImage,
} from '../lib/types';
import { ErrorForm, errorPayload } from './ErrorForm';
import { ImageStrip, ImageUploader } from './ImageUploader';
import { Markdown } from './Markdown';
import { providerFor, ProviderPicker } from './ProviderPicker';
import { Button, SectionTitle, Tag, TextArea } from './ui';

export function AnswerSheet({
  handout, onGraded,
}: {
  handout: Handout;
  onGraded: (handout: Handout) => void;
}) {
  const { run, busy, elapsed } = useAi();
  const { toast } = useFeedback();
  const [notes, setNotes] = useState('');
  const [images, setImages] = useState<UploadedImage[]>([]);
  const [provider, setProvider] = useState<ProviderName | null>(null);
  const grading = readGrading(handout.grading);

  const submit = async () => {
    const result = await run<GradeResponse>({
      label: '批改作答',
      path: `/ai/handouts/${handout.id}/grade`,
      provider: providerFor(provider, images.length > 0),
      body: { answers: '', notes: notes.trim() || null, image_filenames: images.map((image) => image.filename) },
    });
    if (!result) return;
    onGraded(result.handout);
    setImages([]);
    setNotes('');
    toast({ title: '批改完成', body: toText(result.grading.score_summary) || undefined });
    window.setTimeout(() => document.getElementById('grading')?.scrollIntoView({ behavior: 'smooth' }), 60);
  };

  return (
    <div className="no-print mt-10 space-y-9">
      {grading && <GradingReport grading={grading} handout={handout} />}

      <section id="answer-sheet" className="scroll-mt-6">
        <SectionTitle aside={images.length > 0 ? `已传 ${images.length} 页` : '拍照或扫描 PDF 交卷'}>提交作业批改</SectionTitle>
        <div className="sheet">
          <fieldset disabled={busy} className="space-y-4 px-5 py-5 sm:px-6">
            <ImageUploader value={images} onChange={setImages} label="上传手写照片或扫描 PDF" disabled={busy} />
            <TextArea label="想告诉批改老师的话" rows={2} value={notes} onChange={setNotes} placeholder="第 4 题不确定右边的不等号是否严格" />
          </fieldset>
          <div className="flex flex-wrap items-center gap-3 border-t border-line px-5 py-3 sm:px-6">
            <ProviderPicker value={provider} onChange={setProvider} vision={images.length > 0} disabled={busy} className="mr-auto w-full sm:w-auto" />
            <Button variant="primary" icon={<Send size={15} />} busy={busy} disabled={!images.length && !notes.trim()} onClick={submit}>
              {busy ? `正在批改，${elapsed} 秒` : '交卷批改'}
            </Button>
          </div>
        </div>
      </section>

      <History submissions={handout.submissions} />
    </div>
  );
}

function readGrading(raw: Handout['grading']): Grading | null {
  if (!raw) return null;
  // Hand-written records may store the bare list of reviews.
  if (Array.isArray(raw)) return raw.length ? { item_reviews: raw as ItemReview[] } : null;
  return Object.keys(raw).length ? raw : null;
}

const VERDICT = {
  correct: { icon: Check, label: '正确', style: 'bg-ok-soft text-ok' },
  wrong: { icon: X, label: '有误', style: 'bg-mark-soft text-mark' },
  needs_clarification: { icon: CircleHelp, label: '待确认', style: 'bg-hl-soft text-hl-ink' },
};

function GradingReport({ grading, handout }: { grading: Grading; handout: Handout }) {
  const { toast, fail } = useFeedback();
  const errors = useLoad(`errors:${handout.course_id}`, () => api.get<ErrorItem[]>('/errors', { course_id: handout.course_id }));
  const logs = useLoad(`logs:${handout.course_id}`, () => api.get<CarelessLog[]>('/careless-logs', { course_id: handout.course_id }));
  const [editing, setEditing] = useState<ErrorDraft | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const reviews = grading.item_reviews ?? [];

  const sourceOf = (review: ItemReview) => `${handout.title} 第 ${toText(review.question_id) || '?'} 题`;
  const draftOf = (review: ItemReview): ErrorDraft | null => {
    if (!review.suggested_error_item) return null;
    return { source_ref: sourceOf(review), ...toErrorDraft(review.suggested_error_item) };
  };
  const existing = (draft: ErrorDraft) => errors.data?.find((item) => item.question_md.trim() === draft.question_md);
  const waiting = reviews.map(draftOf).filter((draft): draft is ErrorDraft => draft !== null && isCompleteError(draft) && !existing(draft));

  const collect = async (drafts: ErrorDraft[], key: string) => {
    setBusy(key);
    const saved: ErrorItem[] = [];
    try {
      for (const draft of drafts) saved.push(await api.post<ErrorItem>('/errors', { ...errorPayload(draft), course_id: handout.course_id }));
      toast({ title: `已收录 ${saved.map((item) => item.code).join('、')}`, body: '明天开始第一次复习。' });
    } catch (error) {
      fail(error, saved.length ? `只收录了 ${saved.length} 道` : '错题没有收录');
    } finally {
      errors.setData((current) => [...(current ?? []), ...saved]);
      setBusy(null);
    }
  };

  const logCareless = async (review: ItemReview, label: string) => {
    setBusy(`log-${review.question_id}`);
    try {
      const log = await api.post<CarelessLogCreated>('/careless-logs', { course_id: handout.course_id, habit_label: label, source_ref: sourceOf(review), note: toText(review.feedback) || null });
      logs.setData((current) => [log, ...(current ?? [])]);
      toast({
        tone: log.alert ? 'warn' : 'ok',
        title: log.alert ? `「${label}」已经是第 ${log.habit_count} 次` : '已记入粗心习惯',
        body: log.alert ? '交卷前请专门检查这一项。' : label,
      });
    } catch (error) {
      fail(error, '粗心记录没有保存');
    } finally {
      setBusy(null);
    }
  };

  return (
    <section id="grading" className="scroll-mt-6">
      <SectionTitle
        aside={waiting.length > 1 && <Button size="sm" variant="primary" busy={busy === 'all'} disabled={busy !== null} onClick={() => collect(waiting, 'all')}>全部收录 {waiting.length} 道错题</Button>}
      >
        批改结果
      </SectionTitle>
      <div className="sheet divide-y divide-line">
        <div className="space-y-3 px-4 py-5 sm:px-6">
          {grading.score_summary && <Markdown className="font-title text-2xl leading-snug font-bold text-mark">{toText(grading.score_summary)}</Markdown>}
          {(grading.praise_highlights?.length ?? 0) > 0 && (
            <ul className="space-y-1.5">
              {grading.praise_highlights!.map((praise, index) => (
                <li key={index} className="flex gap-2">
                  <Check size={17} strokeWidth={3} className="mt-1.5 shrink-0 text-ok" aria-hidden />
                  <Markdown inline>{toText(praise)}</Markdown>
                </li>
              ))}
            </ul>
          )}
          {grading.overall_feedback && <Markdown>{toText(grading.overall_feedback)}</Markdown>}
        </div>
        {reviews.map((review, index) => {
          const { icon: Icon, label, style } = VERDICT[review.verdict as keyof typeof VERDICT] ?? VERDICT.needs_clarification;
          const draft = draftOf(review);
          const owned = draft && existing(draft);
          const habit = toText(review.careless_habit_label);
          const logged = habit && logs.data?.some((log) => log.habit_label === habit && log.source_ref === sourceOf(review));
          return (
            <article key={index} className="flex gap-3.5 px-4 py-4 sm:px-6">
              <span className={cx('flex size-8 shrink-0 items-center justify-center rounded-full', style)} title={label}>
                <Icon size={17} strokeWidth={2.75} />
              </span>
              <div className="min-w-0 flex-1 space-y-2">
                <p className="flex flex-wrap items-center gap-2">
                  <span className="font-num text-lg leading-none font-bold">{toText(review.question_id) || index + 1}</span>
                  <span className="text-[13px] text-muted">{label}</span>
                  {review.is_careless && <Tag tone="warn">粗心</Tag>}
                </p>
                {review.feedback && <Markdown>{toText(review.feedback)}</Markdown>}
                {review.clarification_question && (
                  <div className="rounded-ctl bg-hl-soft px-3.5 py-2.5 text-sm">
                    <Markdown>{toText(review.clarification_question)}</Markdown>
                    <p className="mt-1 text-[13px] text-hl-ink">在下方补充图片或说明，再交一次即可。</p>
                  </div>
                )}
                {habit && (
                  <Button size="sm" icon={<TriangleAlert size={14} />} busy={busy === `log-${review.question_id}`} disabled={Boolean(logged) || busy !== null} onClick={() => logCareless(review, habit)}>
                    {logged ? `已记录：${habit}` : `记入粗心习惯：${habit}`}
                  </Button>
                )}
                {draft && (
                  owned ? (
                    <a href={`#/errors/${owned.id}`} className="inline-flex min-h-8 items-center gap-1.5 text-[13px] font-semibold text-pen underline underline-offset-4">已收录为 {owned.code}</a>
                  ) : (
                    <Button
                      size="sm"
                      icon={<NotebookPen size={14} />}
                      busy={busy === `error-${index}`}
                      disabled={busy !== null}
                      onClick={() => (isCompleteError(draft) ? collect([draft], `error-${index}`) : setEditing(draft))}
                    >
                      {isCompleteError(draft) ? '收录错题' : '补全并收录'}
                    </Button>
                  )
                )}
              </div>
            </article>
          );
        })}
      </div>
      {editing && (
        <ErrorForm
          courseId={handout.course_id}
          lockCourse
          draft={editing}
          note="批改结果里缺了几项，补上后就能收录。"
          onClose={() => setEditing(null)}
          onSaved={(item) => errors.setData((current) => [...(current ?? []), item])}
        />
      )}
    </section>
  );
}

function History({ submissions }: { submissions: Submission[] | null }) {
  if (!submissions?.length) return null;
  return (
    <details className="sheet group">
      <summary className="min-h-11 px-5 py-2.5 text-sm font-semibold">交卷记录（{submissions.length} 次）</summary>
      <ol className="divide-y divide-line border-t border-line">
        {[...submissions].reverse().map((submission, index) => {
          const answers = submission.answers;
          return (
            <li key={index} className="space-y-2 px-5 py-4 text-sm">
              <p className="text-[13px] text-muted">{stamp(submission.submitted_at) || '时间未记录'}</p>
              {typeof answers === 'string'
                ? answers && <Markdown>{answers}</Markdown>
                : Object.entries(answers ?? {}).map(([key, value]) => (
                    <div key={key} className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-3">
                      <span className="font-num font-bold">{key}</span>
                      <Markdown>{toText(value)}</Markdown>
                    </div>
                  ))}
              {submission.notes && <p className="text-muted">附言：{submission.notes}</p>}
              <ImageStrip filenames={submission.image_filenames} />
            </li>
          );
        })}
      </ol>
    </details>
  );
}
