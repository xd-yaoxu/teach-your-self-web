import { Check } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useAi } from '../app/ai';
import { useAppData } from '../app/data';
import { useFeedback } from '../app/feedback';
import { api, errorText, withQuery } from '../lib/api';
import { entries, isPictureDeck, isScannedPdf, KIND_LABEL, materialSummary, nextDayLabel, PICTURE_DECK_HINT } from '../lib/format';
import { href, navigate } from '../lib/router';
import type { CourseDetail, Handout, HandoutKind, HandoutResponse, ProviderName, SourceLocateResult } from '../lib/types';
import { providerFor, ProviderPicker } from './ProviderPicker';
import { tocPageSpan } from './TextbookShelf';
import { Button, Checkbox, Modal, Notice, Select, TextArea, TextInput } from './ui';

/** The backend turns away more scanned pages than this at once. */
const SCAN_PAGES = 8;

export interface HandoutPreset {
  courseId?: string | null;
  chapterId?: string | null;
  topic?: string;
  kind?: HandoutKind;
  dayLabel?: string;
  extra?: string;
  textbookId?: string | null;
  startPage?: number | null;
  endPage?: number | null;
}

export function GenerateHandout({
  preset, onClose, onDone,
}: {
  preset: HandoutPreset;
  onClose: () => void;
  /** Runs after the handout is saved, even when the dialog was closed meanwhile. */
  onDone?: (handout: Handout) => void;
}) {
  const { courses } = useAppData();
  const { toast } = useFeedback();
  const { run, busy, elapsed } = useAi();
  const [courseId, setCourseId] = useState(preset.courseId ?? courses[0]?.id ?? '');
  const [detail, setDetail] = useState<CourseDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [chapterId, setChapterId] = useState(preset.chapterId ?? '');
  const [topic, setTopic] = useState(preset.topic ?? '');
  const [kind, setKind] = useState<HandoutKind>(preset.kind ?? 'handout');
  const [dayLabel, setDayLabel] = useState(preset.dayLabel ?? '');
  const [dueErrors, setDueErrors] = useState(true);
  const [includeMemory, setIncludeMemory] = useState(true);
  const [extra, setExtra] = useState(preset.extra ?? '');
  const [textbookId, setTextbookId] = useState(preset.textbookId ?? '');
  const [startPage, setStartPage] = useState(preset.startPage ? String(preset.startPage) : '');
  const [endPage, setEndPage] = useState(preset.endPage ? String(preset.endPage) : '');
  const [tocChoice, setTocChoice] = useState('');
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
    Promise.all([api.get<CourseDetail>(`/courses/${courseId}`), api.get<Handout[]>('/handouts', { course_id: courseId })]).then(
      ([course, handouts]) => {
        if (!live) return;
        setDetail(course);
        setDayLabel((current) => current || nextDayLabel(handouts.map((handout) => handout.day_label)));
      },
      (error) => live && setLoadError(errorText(error)),
    );
    return () => {
      live = false;
    };
  }, [courseId]);

  const chapters = detail?.id === courseId ? detail.chapters : [];
  const textbooks = detail?.id === courseId ? (detail.textbooks ?? []) : [];
  const memory = detail?.id === courseId ? detail.memory_summary : undefined;
  const selectedBook = textbooks.find((book) => book.id === textbookId) ?? null;
  const needsVision = Boolean(selectedBook && isScannedPdf(selectedBook));
  const unreadable = Boolean(selectedBook && isPictureDeck(selectedBook));
  const pageSpanCount =
    startPage.trim() && endPage.trim() && Number(endPage) >= Number(startPage)
      ? Number(endPage) - Number(startPage) + 1
      : 0;

  // Left empty, the pages follow from the topic. Asking ahead shows which ones before any AI runs.
  const automatic = selectedBook && !unreadable && !startPage.trim() && !endPage.trim() && (topic.trim() || chapterId);
  const locateBook = automatic ? selectedBook.id : null;
  const locatePath = locateBook && withQuery(`/textbooks/${locateBook}/locate`, { topic: topic.trim(), chapter_id: chapterId });
  const [located, setLocated] = useState<{ bookId: string; result: SourceLocateResult } | null>(null);
  useEffect(() => {
    if (!locateBook || !locatePath) {
      setLocated(null);
      return;
    }
    let live = true;
    const timer = window.setTimeout(() => {
      api.get<SourceLocateResult>(locatePath).then(
        (result) => live && setLocated({ bookId: locateBook, result }),
        // Only a preview. If something is really wrong, generating will say so.
        () => live && setLocated(null),
      );
    }, 300);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [locateBook, locatePath]);

  const pickToc = (value: string) => {
    setTocChoice(value);
    if (!value || !selectedBook?.toc?.length) return;
    const idx = Number(value);
    const entry = selectedBook.toc[idx];
    if (!entry) return;
    const span = tocPageSpan(selectedBook.toc, idx, selectedBook.page_count);
    const capEnd = needsVision ? Math.min(span.end, span.start + SCAN_PAGES - 1) : span.end;
    setStartPage(String(span.start));
    setEndPage(String(capEnd));
    if (!topic.trim()) setTopic(entry.title);
  };

  const generate = async () => {
    const startNum = startPage.trim() ? Number(startPage) : null;
    const endNum = endPage.trim() ? Number(endPage) : null;
    const result = await run<HandoutResponse>({
      label: '生成讲义',
      path: `/ai/courses/${courseId}/generate-handout`,
      provider: providerFor(provider, needsVision),
      body: {
        chapter_id: chapterId || null,
        topic: topic.trim(),
        kind,
        day_label: dayLabel.trim() || 'D001',
        include_due_errors: dueErrors,
        include_learning_memory: includeMemory,
        extra_requirements: extra.trim() || null,
        textbook_id: textbookId || null,
        start_page: startNum && Number.isInteger(startNum) && startNum > 0 ? startNum : null,
        end_page: endNum && Number.isInteger(endNum) && endNum > 0 ? endNum : null,
      },
    });
    if (!result) return;
    const target = href('handouts', result.handout.id);
    onDone?.(result.handout);
    if (open.current) {
      toast({ title: '讲义写好了', body: result.handout.title });
      onClose();
      navigate(target);
    } else {
      toast({ title: '讲义写好了', body: result.handout.title, action: { label: '打开讲义', onClick: () => navigate(target) } });
    }
  };

  return (
    <Modal
      title="用 AI 写一份讲义"
      onClose={onClose}
      sticky
      footer={
        <>
          <ProviderPicker value={provider} onChange={setProvider} vision={needsVision} disabled={busy} className="mr-auto w-full sm:w-auto" />
          <Button onClick={onClose}>{busy ? '转到后台' : '取消'}</Button>
          <Button variant="primary" busy={busy} disabled={!courseId || !topic.trim() || unreadable} onClick={generate}>
            {busy ? `正在写，${elapsed} 秒` : '生成讲义'}
          </Button>
        </>
      }
    >
      <fieldset disabled={busy} className="space-y-4">
        {!courses.length && <Notice tone="warn">还没有课程。请先到「课程」页新建一门。</Notice>}
        {loadError && <Notice tone="bad">{loadError}</Notice>}
        <TextInput label="主题" required autoFocus value={topic} onChange={setTopic} placeholder="柯西中值定理与比值极限" />
        <div className="grid gap-4 sm:grid-cols-2">
          <Select
            label="课程"
            value={courseId}
            onChange={(value) => {
              setCourseId(value);
              setChapterId('');
              setDayLabel('');
              setTextbookId('');
              setStartPage('');
              setEndPage('');
              setTocChoice('');
            }}
            options={courses.map((course) => [course.id, course.title] as const)}
          />
          <Select
            label="关联章节"
            value={chapterId}
            onChange={setChapterId}
            options={[['', '不关联'], ...chapters.map((chapter) => [chapter.id, `${chapter.order_index}. ${chapter.title}`] as const)]}
          />
          <Select label="讲义类型" value={kind} onChange={setKind} options={entries(KIND_LABEL)} />
          <TextInput label="课次编号" value={dayLabel} onChange={setDayLabel} placeholder="D001" />
        </div>

        {textbooks.length > 0 && (
          <div className="space-y-3 rounded-ctl border border-line bg-well p-3.5">
            <Select
              label="参考教材或资料（可选）"
              hint="PDF / PPTX / DOCX / 笔记 / 代码都可以，在课程页的「教材与参考资料」里上传。"
              value={textbookId}
              onChange={(value) => {
                setTextbookId(value);
                setStartPage('');
                setEndPage('');
                setTocChoice('');
              }}
              options={[
                ['', '不指定（由 AI 自行组织）'],
                ...textbooks.map((book) => [book.id, `${book.title}（${materialSummary(book)}）`] as const),
              ]}
            />
            {unreadable && <Notice tone="warn" title="这份 PPTX 不能直接用来写讲义">{PICTURE_DECK_HINT}也可以先改成「不指定」。</Notice>}
            {selectedBook && !unreadable && (
              <>
                {selectedBook.toc && selectedBook.toc.length > 0 && (
                  <Select
                    label="按目录快捷填入页码"
                    value={tocChoice}
                    onChange={pickToc}
                    options={[
                      ['', '手动填写页码，或留空按主题自动匹配'],
                      ...selectedBook.toc.slice(0, 150).map((entry, idx) => [
                        String(idx),
                        `${'　'.repeat(Math.min(entry.level - 1, 2))}${entry.title}（P${entry.page}）`,
                      ] as const),
                    ]}
                  />
                )}
                <div className="grid gap-3 sm:grid-cols-2">
                  <TextInput
                    label="起始页"
                    type="number"
                    min={1}
                    max={selectedBook.page_count}
                    inputMode="numeric"
                    value={startPage}
                    onChange={setStartPage}
                    placeholder="留空自动匹配"
                  />
                  <TextInput
                    label="结束页"
                    type="number"
                    min={1}
                    max={selectedBook.page_count}
                    inputMode="numeric"
                    value={endPage}
                    onChange={setEndPage}
                    placeholder={`最多 ${selectedBook.page_count}`}
                  />
                </div>
                {located && located.bookId === locateBook && (
                  <Located
                    result={located.result}
                    pageCount={selectedBook.page_count}
                    scanned={needsVision}
                    onFill={(start, end) => {
                      setStartPage(String(start));
                      setEndPage(String(end));
                    }}
                  />
                )}
                {needsVision && (
                  <Notice tone="warn">
                    这份 PDF 是扫描版（无文字层），系统会自动将选定页渲染成高清图片发给识图引擎或手工中转，单次请控制在 8 页以内。
                  </Notice>
                )}
                {selectedBook.has_text_layer && pageSpanCount > 15 && (
                  <Notice tone="plain">
                    当前选了 {pageSpanCount} 页。每次只生成 1 篇聚焦单节的讲义，建议按具体小节逐篇生成，每学完一篇记下学习记录后再生成下一篇。
                  </Notice>
                )}
              </>
            )}
          </div>
        )}

        <TextArea label="补充要求" rows={3} value={extra} onChange={setExtra} placeholder="证明题多一些；例题贴近数学一的难度" />
        <div className="space-y-1.5">
          <Checkbox checked={includeMemory} onChange={setIncludeMemory}>
            <span className="font-medium">参考本学科学习记忆（学习记录、苏格拉底导学卡点、活跃错题与前序讲义）</span>
            <span className="block text-xs text-muted">
              {memory
                ? `当前将自动带入：${memory.study_log_count} 条学习记录 · ${memory.socratic_count} 道苏格拉底导学 · ${memory.active_error_count} 道活跃错题 · ${memory.recent_handout_count} 篇前序讲义`
                : '开启后，AI 会结合该学科的近期学习记录与导学卡点定制本篇内容。'}
            </span>
          </Checkbox>
          <Checkbox checked={dueErrors} onChange={setDueErrors}>把这门课今天到期的错题改编进练习</Checkbox>
        </div>
        <p className="text-xs text-muted">
          单篇聚焦模式：每次严格只生成 1 篇匹配{detail?.daily_minutes ? `每日 ${detail.daily_minutes} 分钟` : '单次'}学习节奏的讲义，学完做每日记录后再生成下一篇。
        </p>
      </fieldset>
    </Modal>
  );
}

/** What leaving the pages empty will lead to. */
function Located({ result, pageCount, scanned, onFill }: {
  result: SourceLocateResult;
  pageCount: number;
  scanned: boolean;
  onFill: (start: number, end: number) => void;
}) {
  const { start_page: start, end_page: end } = result;
  if (scanned && start !== null && end !== null && end - start + 1 > SCAN_PAGES) {
    const last = start + SCAN_PAGES - 1;
    return (
      <Notice tone="warn" action={<Button size="sm" onClick={() => onFill(start, last)}>填入 P{start}–P{last}</Button>}>
        <span role="status">目录里对应的是 P{start}–P{end}，扫描版一次最多读 {SCAN_PAGES} 页，请选其中一段填入。</span>
      </Notice>
    );
  }
  // The first few pages of a short file are all of it, which is nothing to warn about.
  const whole = result.locator === 'fallback' && result.end_page !== null && result.end_page >= pageCount;
  if (result.locator !== 'toc' && !whole) return <Notice tone="warn"><span role="status">{result.message}</span></Notice>;
  return (
    <p role="status" className="flex items-start gap-1.5 text-[13px] leading-relaxed text-ok">
      <Check size={15} strokeWidth={2.5} className="mt-[3px] shrink-0" aria-hidden />
      {whole ? `这份资料共 ${pageCount} 页，会整份参考` : result.message}
    </p>
  );
}
