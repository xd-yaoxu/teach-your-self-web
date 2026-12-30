import { BookMarked, BookOpen, Brain, FileText, NotebookPen, PenLine, Scale, Sigma, Target } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useAi } from '../app/ai';
import { useAppData } from '../app/data';
import { useFeedback } from '../app/feedback';
import { api, errorText } from '../lib/api';
import {
  cx, entries, FLASHCARD_LIMIT, FOCUS_MODE, isPictureDeck, isScannedPdf, materialProblem, materialSummary, PICTURE_DECK_HINT,
} from '../lib/format';
import { useLoad } from '../lib/hooks';
import { href, navigate } from '../lib/router';
import type {
  CourseDetail, ErrorItem, Flashcard, FlashcardFocusMode, FlashcardsResponse, Handout, PdfAnalysis, PdfUploadAnalysis, ProviderName, TextbookAnalysis,
} from '../lib/types';
import { PdfDrop, PdfOverview, PdfScopePicker, readRange, type PdfRange } from './PdfMaterial';
import { providerFor, ProviderPicker } from './ProviderPicker';
import { Button, Checkbox, LinkButton, Loading, Modal, Notice, Select, Tag, TextArea, TextInput } from './ui';

export type CardMaterial = 'pdf_document' | 'textbook' | 'handout' | 'errors' | 'topic';

export interface FlashcardPreset {
  courseId?: string | null;
  source?: CardMaterial;
  handoutId?: string | null;
  textbookId?: string | null;
}

const MATERIALS: { value: CardMaterial; label: string; icon: typeof BookOpen; span: string }[] = [
  { value: 'pdf_document', label: '上传重点资料', icon: FileText, span: 'col-span-2 sm:col-span-3' },
  { value: 'textbook', label: '课程资料', icon: BookMarked, span: 'sm:col-span-3' },
  { value: 'handout', label: '讲义', icon: BookOpen, span: 'sm:col-span-2' },
  { value: 'errors', label: '活跃错题', icon: NotebookPen, span: 'sm:col-span-2' },
  { value: 'topic', label: '自定义主题', icon: PenLine, span: 'sm:col-span-2' },
];
const FOCUS_ICON: Record<FlashcardFocusMode, typeof BookOpen> = {
  formulas_theorems: Sigma,
  memorization: Brain,
  exam_key_points: Target,
  balanced: Scale,
};
const COUNTS = ['5', '8', '10', '12', '15', '20'];

interface Material {
  course: CourseDetail;
  handouts: Handout[];
  errors: ErrorItem[];
}

/** What the student changed for one document. Everything else follows its analysis. */
interface Choice extends PdfRange {
  focus: FlashcardFocusMode;
  count: string;
}

/** An uploaded file that will not be used after all. Nothing on screen depends on the answer. */
const discardPdf = (token: string) => void api.remove(`/flashcards/pdf/${token}`).catch(() => undefined);

export function FlashcardGenerateModal({ preset, onClose, onDone }: {
  preset: FlashcardPreset;
  onClose: () => void;
  /** Runs after the cards are saved, even when the dialog was closed meanwhile. */
  onDone?: (cards: Flashcard[]) => void;
}) {
  const { courses, settings } = useAppData();
  const { toast } = useFeedback();
  const { run, busy, elapsed } = useAi();
  const [courseId, setCourseId] = useState(preset.courseId || courses[0]?.id || '');
  const [source, setSource] = useState<CardMaterial>(preset.source ?? 'handout');
  const [loaded, setLoaded] = useState<Material | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [handoutId, setHandoutId] = useState(preset.handoutId ?? '');
  const [chapterId, setChapterId] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [bookId, setBookId] = useState(preset.textbookId ?? '');
  const [upload, setUpload] = useState<PdfUploadAnalysis | null>(null);
  const [uploading, setUploading] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [edits, setEdits] = useState<Record<string, Partial<Choice>>>({});
  const [topic, setTopic] = useState('');
  const [extra, setExtra] = useState('');
  const [provider, setProvider] = useState<ProviderName | null>(null);
  const open = useRef(true);

  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);

  useEffect(() => {
    if (!courseId) return;
    let live = true;
    setLoadError(null);
    Promise.all([
      api.get<CourseDetail>(`/courses/${courseId}`),
      api.get<Handout[]>('/handouts', { course_id: courseId }),
      api.get<ErrorItem[]>('/errors', { course_id: courseId, status: 'active' }),
    ]).then(
      ([course, handouts, errors]) => live && setLoaded({ course, handouts, errors }),
      (error) => live && setLoadError(errorText(error)),
    );
    return () => {
      live = false;
    };
  }, [courseId]);

  // Data of the previous course may still be on hand while the next one loads.
  const material = loaded?.course.id === courseId ? loaded : null;
  const handouts = material?.handouts ?? [];
  const errors = material?.errors ?? [];
  const books = material?.course.textbooks ?? [];
  const handout = handouts.find((item) => item.id === handoutId) ?? handouts[0];
  const book = books.find((item) => item.id === bookId) ?? books[0];

  const shelf = useLoad(source === 'textbook' && book ? book.id : null, () => api.get<TextbookAnalysis>(`/flashcards/textbooks/${book!.id}/analyze`));
  // The analysis of the previous book stays on hand for one render.
  const bookAnalysis = shelf.data?.textbook_id === book?.id ? shelf.data : null;
  const analysis: PdfAnalysis | null = source === 'pdf_document' ? upload : source === 'textbook' ? bookAnalysis : null;
  // Without an analysis the book record still knows its pages, so they can be typed in.
  const paper = analysis ?? (source === 'textbook' ? book : null) ?? null;
  const scanned = paper !== null && isScannedPdf(paper);
  const unreadable = paper !== null && isPictureDeck(paper);

  const choiceKey = source === 'pdf_document' ? (upload?.pdf_token ?? 'pdf') : source === 'textbook' ? (book?.id ?? 'book') : 'plain';
  const choice: Choice = {
    focus: analysis?.suggested_focus ?? 'balanced',
    count: String(analysis?.recommended_count ?? 8),
    start: '',
    end: '',
    part: null,
    ...edits[choiceKey],
  };
  const choose = (patch: Partial<Choice>) => setEdits((current) => ({ ...current, [choiceKey]: { ...current[choiceKey], ...patch } }));
  const scope = readRange(choice, paper?.page_count ?? 0, scanned);
  const settled = source === 'pdf_document' ? Boolean(upload) && !uploading : source === 'textbook' && Boolean(bookAnalysis || (book && shelf.error));

  // Reading a scan needs an engine that sees images, and the one picked earlier may be text only.
  const blind = scanned && settings?.api_endpoints.some((endpoint) => `api:${endpoint.id}` === provider && !endpoint.supports_vision);
  const engine = blind ? null : providerFor(provider, scanned);
  const relayed = scanned && (engine ?? settings?.default_vision_provider) === 'manual_relay';

  const ready =
    Boolean(courseId) &&
    (source === 'pdf_document' || source === 'textbook' ? settled && !unreadable && !scope.problem
      : source === 'handout' ? Boolean(handout)
      : source === 'errors' ? errors.length > 0
      : Boolean(topic.trim()));

  const changeCourse = (value: string) => {
    setCourseId(value);
    setHandoutId('');
    setChapterId('');
    setPicked([]);
    setBookId('');
  };

  const analyse = async (file: File) => {
    if (busy || uploading) return;
    const problem = materialProblem(file, FLASHCARD_LIMIT);
    setUploadError(problem && `没有添加「${file.name}」：${problem}`);
    if (problem) return;
    setUploading(file.name);
    try {
      const result = await api.upload<PdfUploadAnalysis>('/flashcards/pdf/upload-analyze', file);
      if (!open.current) {
        discardPdf(result.pdf_token);
        return;
      }
      setUpload(result);
      if (upload) discardPdf(upload.pdf_token);
    } catch (error) {
      if (open.current) setUploadError(`「${file.name}」没有分析成功：${errorText(error)}`);
    } finally {
      if (open.current) setUploading(null);
    }
  };
  // While cards are being written the server still reads the file, so closing then leaves it alone.
  const close = () => {
    if (upload && !busy) discardPdf(upload.pdf_token);
    onClose();
  };

  const generate = async () => {
    const result = await run<FlashcardsResponse>({
      label: '提炼闪卡',
      path: '/ai/flashcards/generate',
      provider: engine,
      body: {
        course_id: courseId,
        source_kind: source,
        count: Number(choice.count),
        focus_mode: choice.focus,
        chapter_id: chapterId || null,
        extra_requirements: extra.trim() || null,
        ...(source === 'handout' && { handout_id: handout?.id }),
        ...(source === 'errors' && picked.length > 0 && { error_ids: picked }),
        ...(source === 'textbook' && { textbook_id: book?.id }),
        ...(source === 'pdf_document' && { pdf_token: upload?.pdf_token, pdf_title: upload?.title }),
        ...(paper && { auto_analyze: true, start_page: scope.start, end_page: scope.end, section_title: scope.part?.title ?? null }),
        ...(source === 'topic' && { topic: topic.trim() }),
      },
    });
    if (!result) return;
    onDone?.(result.flashcards);
    toast({
      title: `新增 ${result.count} 张闪卡`,
      body: '已经排进今天，趁热翻一遍记得最牢。',
      action: { label: '现在就翻', onClick: () => navigate(href('flashcards', null, { mode: 'due', course: courseId })) },
    });
    if (open.current) onClose();
  };

  return (
    <Modal
      title="AI 提炼闪卡"
      onClose={close}
      sticky
      footer={
        <>
          <ProviderPicker value={provider} onChange={setProvider} vision={scanned} disabled={busy} className="mr-auto w-full sm:w-auto" />
          <Button onClick={close}>{busy ? '转到后台' : '取消'}</Button>
          <Button variant="primary" busy={busy} disabled={!ready} onClick={generate}>
            {busy ? `正在提炼，${elapsed} 秒` : `提炼 ${choice.count} 张`}
          </Button>
        </>
      }
    >
      <fieldset disabled={busy} className="min-w-0 space-y-4">
        {!courses.length && <Notice tone="warn">还没有课程。请先到「课程」页新建一门。</Notice>}
        {loadError && <Notice tone="bad">{loadError}</Notice>}

        <div role="group" aria-label="从哪里提炼" className="grid grid-cols-2 gap-2 sm:grid-cols-6">
          {MATERIALS.map(({ value, label, icon: Icon, span }) => (
            <button
              key={value}
              type="button"
              aria-pressed={source === value}
              onClick={() => setSource(value)}
              className={cx(
                'flex min-h-11 items-center justify-center gap-2 rounded-ctl border px-2 text-sm font-medium whitespace-nowrap transition-colors',
                span,
                source === value ? 'border-pen bg-pen-soft font-semibold text-pen' : 'border-line-strong bg-sheet text-muted hover:border-pen hover:text-ink',
              )}
            >
              <Icon size={16} className="shrink-0" />
              {label}
            </button>
          ))}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Select label="课程" value={courseId} onChange={changeCourse} options={courses.map((course) => [course.id, course.title] as const)} />
          <Select
            label="归到章节"
            value={chapterId}
            onChange={setChapterId}
            options={[
              ['', source === 'handout' ? '跟随讲义所在章节' : '不关联'],
              ...(material?.course.chapters ?? []).map((chapter) => [chapter.id, `${chapter.order_index}. ${chapter.title}`] as const),
            ]}
          />
        </div>

        {source === 'handout' && (
          handout ? (
            <Select label="讲义" value={handout.id} onChange={setHandoutId} options={handouts.map((item) => [item.id, `${item.day_label}　${item.title}`] as const)} />
          ) : (
            material && <Missing action={<LinkButton size="sm" href="#/handouts" onClick={close}>去写讲义</LinkButton>}>这门课还没有讲义。可以先写一份，或者换成自定义主题。</Missing>
          )
        )}

        {source === 'errors' && (
          errors.length ? (
            <div>
              <p className="mb-1 flex flex-wrap items-baseline justify-between gap-x-3 text-[13px] font-medium text-muted">
                选错题
                <span className="font-normal text-faint">{picked.length ? `已选 ${picked.length} 道` : '不勾选时，取最该复习的 12 道'}</span>
              </p>
              <ul className="max-h-56 divide-y divide-line overflow-y-auto rounded-ctl border border-line-strong">
                {errors.map((item) => (
                  <li key={item.id} className="px-3 py-1 hover:bg-well">
                    <Checkbox
                      checked={picked.includes(item.id)}
                      disabled={busy}
                      onChange={(checked) => setPicked((current) => (checked ? [...current, item.id] : current.filter((id) => id !== item.id)))}
                    >
                      <span className="mr-2 font-num font-bold text-pen">{item.code}</span>
                      {item.error_type}
                      <span className="text-faint">　{item.chapter_name}</span>
                    </Checkbox>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            material && <Missing action={<LinkButton size="sm" href="#/errors" onClick={close}>去错题本</LinkButton>}>这门课没有活跃错题。</Missing>
          )
        )}

        {source === 'pdf_document' && (
          <PdfDrop current={upload} uploading={uploading} disabled={busy} onFile={(file) => void analyse(file)}>
            {uploadError && <Notice tone="bad">{uploadError}</Notice>}
          </PdfDrop>
        )}

        {source === 'textbook' && (
          book ? (
            <Select
              label="资料"
              value={book.id}
              onChange={setBookId}
              options={books.map((item) => [item.id, `${item.title}（${materialSummary(item)}）`] as const)}
            />
          ) : (
            material && <Missing action={<LinkButton size="sm" href={href('courses', courseId)} onClick={close}>去上传资料</LinkButton>}>这门课还没有教材或参考资料。只想用一份文件时，可以换成「上传重点资料」。</Missing>
          )
        )}
        {source === 'textbook' && book && !bookAnalysis && (
          shelf.error ? (
            <Notice tone="warn" title="没有分析出这份资料的结构" action={<Button size="sm" busy={shelf.loading} onClick={() => void shelf.reload()}>重新分析</Button>}>
              {shelf.error}
            </Notice>
          ) : (
            <div className="rounded-ctl border border-line"><Loading rows={3} /></div>
          )
        )}

        {settled && analysis && <PdfOverview analysis={analysis} />}
        {settled && unreadable && !analysis && <Notice tone="warn" title="需要先导出为 PDF">{PICTURE_DECK_HINT}</Notice>}
        {settled && paper && !unreadable && (
          <PdfScopePicker
            key={choiceKey}
            sections={analysis?.sections ?? []}
            toc={paper.toc ?? []}
            pageCount={paper.page_count}
            scanned={scanned}
            range={choice}
            scope={scope}
            onChange={({ start, end, part }) => choose({ start, end, part })}
          />
        )}

        {settled && relayed && (
          <Notice tone="warn">手工中转带不上扫描页的图片。发提示词时，请把所选的 PDF 页一起发给 AI。</Notice>
        )}

        {source === 'topic' && (
          <TextInput label="主题" required autoFocus value={topic} onChange={setTopic} placeholder="三大中值定理的条件与几何意义" />
        )}

        <div>
          <p className="mb-1 text-[13px] font-medium text-muted">记忆聚焦</p>
          <div role="group" aria-label="记忆聚焦模式" className="grid grid-cols-2 gap-2">
            {entries(FOCUS_MODE).map(([mode, { label, note }]) => {
              const Icon = FOCUS_ICON[mode];
              const active = choice.focus === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={active}
                  onClick={() => choose({ focus: mode })}
                  className={cx('rounded-ctl border px-3 py-2 text-left transition-colors', active ? 'border-pen bg-pen-soft' : 'border-line-strong bg-sheet hover:border-pen')}
                >
                  <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-sm">
                    <Icon size={15} className={cx('shrink-0', active ? 'text-pen' : 'text-muted')} aria-hidden />
                    <span className={active ? 'font-semibold text-pen' : 'font-medium'}>{label}</span>
                    {analysis?.suggested_focus === mode && <Tag tone="warn">推荐</Tag>}
                  </span>
                  <span className="mt-0.5 block text-xs leading-relaxed text-muted">{note}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-[8rem_minmax(0,1fr)]">
          <Select label="张数" value={choice.count} onChange={(count) => choose({ count })} options={COUNTS.map((value) => [value, `${value} 张`] as const)} />
          <TextArea label="补充要求" rows={2} value={extra} onChange={setExtra} autoComplete="off" placeholder="多考定理条件和反例，少考计算" />
        </div>
      </fieldset>
    </Modal>
  );
}

const Missing = ({ children, action }: { children: string; action: ReactNode }) => <Notice tone="warn" action={action}>{children}</Notice>;
