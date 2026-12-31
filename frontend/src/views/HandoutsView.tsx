import { ChevronRight, Download, Eye, FileDown, FilePlus2, Layers, MessageCircleQuestion, NotebookPen, Pencil, Printer, RotateCcw, Sparkles, SquareDashed, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useAppData } from '../app/data';
import { useFeedback } from '../app/feedback';
import { AnswerSheet } from '../components/AnswerSheet';
import { useCloze } from '../components/Cloze';
import { ErrorForm } from '../components/ErrorForm';
import { FlashcardGenerateModal } from '../components/FlashcardGenerateModal';
import { Fold } from '../components/Fold';
import { GenerateHandout } from '../components/GenerateHandout';
import { HandoutEditor } from '../components/HandoutEditor';
import { HandoutQaDrawer } from '../components/HandoutQaDrawer';
import { InteractiveFrame, readInteractive } from '../components/InteractiveFrame';
import { Markdown } from '../components/Markdown';
import { MindmapView } from '../components/MindmapView';
import { SourceRefLink } from '../components/SourceRefLink';
import { Button, Empty, IconButton, Loading, LoadError, MiniSelect, Modal, Notice, PageHeader, SearchBox, Tag } from '../components/ui';
import { api, errorText } from '../lib/api';
import { cx, entries, KIND_LABEL, safeFilename, stamp, type ErrorDraft } from '../lib/format';
import { useLoad, useStored } from '../lib/hooks';
import { findQuestions, splitAnswers, type Question } from '../lib/markdown';
import { printPage, type PrintLayout } from '../lib/print';
import { href, navigate, useRoute } from '../lib/router';
import type { CourseDetail, Handout, HandoutKind, HandoutQa, PdfExport } from '../lib/types';

export default function HandoutsView() {
  const { id } = useRoute();
  return id ? <Reader key={id} id={id} /> : <Library />;
}

const statusTag = (handout: Handout) =>
  handout.status === 'graded' ? <Tag tone="ok">已批改</Tag> : handout.submissions?.length ? <Tag tone="pen">已作答</Tag> : <Tag>待作答</Tag>;

function Library() {
  const { courses, courseTitle } = useAppData();
  const [course, setCourse] = useStored('tys.handouts.course', '');
  const [kind, setKind] = useState<HandoutKind | ''>('');
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState<'ai' | 'manual' | null>(null);
  // A course deleted since the last visit would otherwise filter everything out.
  const filter = courses.some((item) => item.id === course) ? course : '';
  const { data, error, reload } = useLoad(`handouts:${filter}`, () => api.get<Handout[]>('/handouts', { course_id: filter }));
  const needle = search.trim().toLowerCase();
  const shown = data?.filter((item) => (!kind || item.kind === kind) && (!needle || `${item.day_label} ${item.title}`.toLowerCase().includes(needle)));

  return (
    <>
      <PageHeader
        title="讲义工坊"
        actions={
          <>
            <Button icon={<FilePlus2 size={16} />} onClick={() => setCreating('manual')}>手动新建</Button>
            <Button variant="primary" icon={<Sparkles size={16} />} onClick={() => setCreating('ai')}>AI 写讲义</Button>
          </>
        }
      >
        每份讲义都带练习和折叠的答案，可以在线作答，也能打印出来写。
      </PageHeader>

      <div className="mb-5 grid gap-2.5 sm:grid-cols-[minmax(0,1.4fr)_10rem_minmax(0,1fr)]">
        <MiniSelect label="按课程筛选" value={filter} onChange={setCourse} options={[['', '全部课程'], ...courses.map((item) => [item.id, item.title] as const)]} />
        <MiniSelect<HandoutKind | ''> label="按类型筛选" value={kind} onChange={setKind} options={[['', '全部类型'], ...entries(KIND_LABEL)]} />
        <SearchBox value={search} onChange={setSearch} label="搜索讲义标题" />
      </div>

      {error ? (
        <LoadError message={error} onRetry={reload} />
      ) : !shown ? (
        <div className="sheet"><Loading rows={4} /></div>
      ) : !shown.length ? (
        <div className="sheet">
          <Empty title={data?.length ? '没有符合条件的讲义' : '还没有讲义'} action={!data?.length && <Button variant="primary" onClick={() => setCreating('ai')}>写第一份讲义</Button>}>
            {data?.length ? '换个课程或关键词试试。' : '给出主题，AI 会写好导图、例题、分层练习和解析。'}
          </Empty>
        </div>
      ) : (
        <ul className="sheet divide-y divide-line">
          {shown.map((item) => {
            const figures = item.interactive_htmls?.length ?? 0;
            return (
              <li key={item.id}>
                <a href={href('handouts', item.id)} className="group flex items-center gap-4 px-4 py-4.5 transition-colors hover:bg-well sm:px-6">
                  <span className="w-14 shrink-0 self-start font-num text-xl leading-snug font-bold text-pen">{item.day_label}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-base leading-snug font-semibold">{item.title}</span>
                    <span className="mt-1 block text-[13px] leading-relaxed text-muted">
                      {KIND_LABEL[item.kind]}，{courseTitle(item.course_id)}
                      {figures > 0 && `，${figures} 个互动图`}
                    </span>
                  </span>
                  <span className="flex shrink-0 flex-col items-end gap-1.5 text-xs text-faint">
                    {statusTag(item)}
                    <span className="hidden sm:inline">{stamp(item.created_at).slice(0, 10)}</span>
                  </span>
                  <ChevronRight size={18} className="hidden shrink-0 text-line-strong transition group-hover:translate-x-0.5 group-hover:text-pen sm:block" aria-hidden />
                </a>
              </li>
            );
          })}
        </ul>
      )}

      {creating === 'ai' && <GenerateHandout preset={{ courseId: filter || null }} onClose={() => setCreating(null)} onDone={reload} />}
      {creating === 'manual' && <HandoutEditor courseId={filter || null} onClose={() => setCreating(null)} onSaved={(saved) => navigate(href('handouts', saved.id))} />}
    </>
  );
}

function extractCleanSelection(range: Range): string {
  const fragment = range.cloneContents();
  fragment.querySelectorAll('.katex').forEach((node) => {
    const tex = node.querySelector('annotation[encoding="application/x-tex"]')?.textContent?.trim();
    if (tex) {
      node.replaceWith(document.createTextNode(node.classList.contains('katex-display') ? `$$${tex}$$` : `$${tex}$`));
    } else {
      node.querySelectorAll('.katex-mathml').forEach((m) => m.remove());
    }
  });
  const holder = document.createElement('div');
  holder.appendChild(fragment);
  return (holder.textContent ?? '').replace(/\s+/g, ' ').trim();
}

function Reader({ id }: { id: string }) {
  const { courseTitle } = useAppData();
  const { toast, fail, confirm } = useFeedback();
  const { data: handout, error, reload, setData } = useLoad(id, () => api.get<Handout>(`/handouts/${id}`));
  const { data: qa, setData: setQa } = useLoad(`handout-qa:${id}`, () => api.get<HandoutQa>(`/handouts/${id}/qa`));
  const [chapterTitle, setChapterTitle] = useState<string>('');
  const [editing, setEditing] = useState(false);
  const [makingCards, setMakingCards] = useState(false);
  const cloze = useCloze();
  const [pickingError, setPickingError] = useState(false);
  const [errorDraft, setErrorDraft] = useState<ErrorDraft | null>(null);
  const [exporting, setExporting] = useState(false);
  const [noCompiler, setNoCompiler] = useState<string | null>(null);
  const [qaOpen, setQaOpen] = useState(false);
  const [pendingQuote, setPendingQuote] = useState<string | null>(null);
  const [selectionPop, setSelectionPop] = useState<{ text: string; x: number; y: number } | null>(null);
  const article = useRef<HTMLDivElement>(null);
  const handoutBodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const updateSelection = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
        setSelectionPop(null);
        return;
      }
      const container = handoutBodyRef.current;
      if (!container) return;
      const range = sel.getRangeAt(0);
      if (!container.contains(range.commonAncestorContainer)) {
        setSelectionPop(null);
        return;
      }
      const text = extractCleanSelection(range);
      if (text.length < 2) {
        setSelectionPop(null);
        return;
      }
      const rect = range.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) {
        setSelectionPop(null);
        return;
      }
      const x = Math.min(Math.max(rect.left + rect.width / 2, 72), window.innerWidth - 72);
      const y = Math.max(rect.top - 10, 52);
      setSelectionPop({ text: text.slice(0, 600), x, y });
    };
    const clearOnScroll = () => setSelectionPop(null);
    document.addEventListener('mouseup', updateSelection);
    document.addEventListener('keyup', updateSelection);
    window.addEventListener('scroll', clearOnScroll, { passive: true });
    return () => {
      document.removeEventListener('mouseup', updateSelection);
      document.removeEventListener('keyup', updateSelection);
      window.removeEventListener('scroll', clearOnScroll);
    };
  }, []);

  useEffect(() => {
    if (!handout?.course_id || !handout.chapter_id) {
      setChapterTitle('');
      return;
    }
    let live = true;
    api.get<CourseDetail>(`/courses/${handout.course_id}`).then(
      (detail) => {
        if (!live) return;
        const found = detail.chapters.find((ch) => ch.id === handout.chapter_id);
        setChapterTitle(found?.title ?? '');
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [handout?.course_id, handout?.chapter_id]);

  const segments = useMemo(() => {
    const text = (handout?.markdown_content ?? '').replace(/^\uFEFF/, '');
    // The page header already shows the title, so drop the leading H1.
    return splitAnswers(text.replace(/^\s*#\s+[^\n]*(?:\n|$)/, ''));
  }, [handout?.markdown_content]);
  const questions = useMemo(() => findQuestions(handout?.markdown_content ?? ''), [handout?.markdown_content]);
  const figures = useMemo(() => (handout?.interactive_htmls ?? []).map(readInteractive).filter((item) => item !== null), [handout?.interactive_htmls]);

  if (!handout) return error ? <LoadError message={error} onRetry={reload} /> : <div className="sheet"><Loading rows={8} /></div>;

  const filename = safeFilename(handout.title);
  const print = (layout: PrintLayout) => printPage(layout, `${filename}-${layout === 'loose' ? '留白做题版' : '紧凑版'}`);

  const exportPdf = async () => {
    setExporting(true);
    setNoCompiler(null);
    try {
      const result = await api.post<PdfExport>(`/handouts/${id}/export-pdf`);
      if (result.pdf_available) {
        setData((current) => current && { ...current, compact_pdf_path: result.compact_pdf_path ?? null, loose_pdf_path: result.loose_pdf_path ?? null });
        toast({ title: '两版 PDF 都排好了', body: '紧凑版适合阅读，留白版适合打印做题。' });
      } else {
        setNoCompiler(result.message ?? '当前环境无法生成 PDF，请使用浏览器打印。');
        await print('compact');
      }
    } catch (reason) {
      toast({ tone: 'bad', title: 'PDF 没有排成功', body: errorText(reason), action: { label: '改用浏览器打印', onClick: () => void print('compact') } });
    } finally {
      setExporting(false);
    }
  };

  const download = async (path: string, name: string) => {
    try {
      const fallback = await api.download(`/handouts/${id}/${path}`, name);
      if (fallback) {
        setNoCompiler(fallback);
        await print(path.endsWith('loose') ? 'loose' : 'compact');
      }
    } catch (reason) {
      fail(reason, '下载没有完成');
    }
  };

  const remove = async () => {
    if (!(await confirm({ title: `删除「${handout.title}」？`, body: '作答记录和批改结果会一起删除，无法恢复。', confirmLabel: '删除讲义', danger: true }))) return;
    try {
      await api.remove(`/handouts/${id}`);
      toast({ title: '讲义已删除' });
      navigate('#/handouts', true);
    } catch (reason) {
      fail(reason);
    }
  };

  const ready = handout.compact_pdf_path && handout.loose_pdf_path;
  return (
    <div className="grid items-start gap-7 xl:grid-cols-[minmax(0,1fr)_12rem] print:!block">
      <div className="group/cloze mx-auto w-full max-w-[68rem] min-w-0 print:max-w-none">
        <a href="#/handouts" className="no-print inline-flex min-h-9 items-center text-sm text-muted underline-offset-4 hover:text-pen hover:underline">返回讲义列表</a>
        <header className="mt-1 mb-5">
          <h1 className="font-title text-[28px] leading-tight font-bold sm:text-[36px]">{handout.title}</h1>
          <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
            <span className="font-num text-base font-bold text-pen">{handout.day_label}</span>
            <span>{KIND_LABEL[handout.kind]}</span>
            <a href={href('courses', handout.course_id)} className="underline-offset-4 hover:text-pen hover:underline">{courseTitle(handout.course_id)}</a>
            <span className="no-print">{statusTag(handout)}</span>
            {handout.source_ref_info && <SourceRefLink source={handout.source_ref_info} courseId={handout.course_id} className="no-print" />}
          </p>
        </header>

        <div className="no-print mb-7 flex flex-wrap items-center gap-2 border-y border-line py-3">
          {ready ? (
            <>
              <Button size="sm" variant="primary" icon={<FileDown size={15} />} onClick={() => download('pdf/compact', `${filename}-紧凑版.pdf`)}>紧凑版 PDF</Button>
              <Button size="sm" variant="primary" icon={<FileDown size={15} />} onClick={() => download('pdf/loose', `${filename}-留白做题版.pdf`)}>留白版 PDF</Button>
            </>
          ) : (
            <Button size="sm" variant="primary" icon={<FileDown size={15} />} busy={exporting} onClick={exportPdf}>{exporting ? '正在排版' : '导出双版 PDF'}</Button>
          )}
          <Button size="sm" icon={<Download size={15} />} onClick={() => download('markdown', `${filename}.md`)}>Markdown</Button>
          <Button size="sm" icon={<Printer size={15} />} onClick={() => print('compact')}>打印</Button>
          <Button size="sm" icon={<Printer size={15} />} onClick={() => print('loose')}>留白打印</Button>
          <Button
            size="sm"
            icon={<MessageCircleQuestion size={15} />}
            onClick={() => setQaOpen(true)}
          >
            {qa?.messages?.length ? `问讲义 · ${Math.ceil(qa.messages.length / 2)}` : '问讲义'}
          </Button>
          <Button
            size="sm"
            icon={<NotebookPen size={15} />}
            onClick={() => {
              if (questions.length > 0) {
                setPickingError(true);
              } else {
                setErrorDraft({ chapter_name: chapterTitle || handout.title, source_ref: handout.title });
              }
            }}
          >
            收录错题
          </Button>
          <Button size="sm" icon={<Layers size={15} />} onClick={() => setMakingCards(true)}>提炼闪卡</Button>
          <Button
            size="sm"
            icon={<SquareDashed size={15} />}
            aria-pressed={cloze.on}
            className={cx(cloze.on && '!border-pen !bg-pen-soft !text-pen')}
            onClick={() => cloze.setOn(!cloze.on)}
          >
            挖空背诵
          </Button>
          <span className="ml-auto flex">
            <IconButton label="编辑讲义" onClick={() => setEditing(true)}><Pencil size={16} /></IconButton>
            <IconButton label="删除讲义" onClick={remove}><Trash2 size={16} /></IconButton>
          </span>
        </div>

        {cloze.on && (
          <div className="no-print sticky top-2 z-20 mb-5 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-ctl border border-pen/40 bg-sheet py-1.5 pr-1.5 pl-3.5 text-[13px] shadow-lift">
            <span className="mr-auto min-w-0 text-muted">
              <span className="hidden group-has-[.cloze]/cloze:inline">重点词已盖住，想好了再点开。</span>
              <span className="group-has-[.cloze]/cloze:hidden">这份讲义没有加粗的重点词，编辑时加粗几处就能挖空。</span>
            </span>
            <span className="flex">
              <span className="hidden group-has-[.cloze]/cloze:flex">
                <Button size="sm" variant="ghost" icon={<Eye size={14} />} disabled={cloze.all} onClick={cloze.showAll}>全部显示</Button>
                <Button size="sm" variant="ghost" icon={<RotateCcw size={14} />} onClick={cloze.again}>重新挖空</Button>
              </span>
              <Button size="sm" variant="ghost" onClick={() => cloze.setOn(false)}>退出</Button>
            </span>
          </div>
        )}

        {noCompiler && (
          <Notice
            tone="warn"
            title="改用浏览器打印"
            className="no-print mb-6"
            action={
              <span className="flex gap-2">
                <Button size="sm" onClick={() => print('compact')}>紧凑版</Button>
                <Button size="sm" onClick={() => print('loose')}>留白做题版</Button>
              </span>
            }
          >
            {noCompiler}在打印窗口里选「另存为 PDF」即可。
          </Notice>
        )}

        <div ref={article} className="space-y-9">
          {handout.mindmap && <MindmapView map={handout.mindmap} fallbackTitle={handout.title} />}
          {figures.length > 0 && (
            <section className="no-print space-y-4" data-toc="互动图">
              {figures.map((figure, index) => <InteractiveFrame key={index} {...figure} />)}
            </section>
          )}
          <div ref={handoutBodyRef} className="sheet handout-body px-5 py-6 text-[16px] sm:px-10 sm:py-9 sm:text-[17px] print:p-0">
            {segments.map((segment, index) =>
              segment.answer ? (
                <Fold key={index} label={segment.heading} hint="先独立做完，再来核对" className="answers print-break my-8" >
                  <div className="md"><h2 className="!mt-0">{segment.heading}</h2></div>
                  <Markdown className="mt-4" {...cloze.props}>{segment.markdown}</Markdown>
                </Fold>
              ) : (
                <Markdown key={index} className={cx(index > 0 && 'mt-8')} {...cloze.props}>{segment.markdown}</Markdown>
              ),
            )}
          </div>
        </div>

        {/* The graded handout comes back without the details of its source. */}
        <AnswerSheet handout={handout} onGraded={(graded) => setData((current) => ({ ...graded, source_ref_info: graded.source_ref_info ?? current?.source_ref_info }))} />
      </div>

      <Contents root={article} version={handout.updated_at} />

      {editing && <HandoutEditor handout={handout} onClose={() => setEditing(false)} onSaved={setData} />}
      {makingCards && <FlashcardGenerateModal preset={{ source: 'handout', courseId: handout.course_id, handoutId: handout.id }} onClose={() => setMakingCards(false)} />}

      {pickingError && (
        <Modal
          title="从本讲义一键收录错题"
          size="md"
          onClose={() => setPickingError(false)}
          footer={
            <>
              <Button
                onClick={() => {
                  setPickingError(false);
                  setErrorDraft({ chapter_name: chapterTitle || handout.title, source_ref: handout.title });
                }}
              >
                手动录入其他题 / 例题
              </Button>
              <Button onClick={() => setPickingError(false)}>关闭</Button>
            </>
          }
        >
          <p className="mb-3 text-sm text-muted">
            选择下面任意一道讲义练习题，将自动把完整题干与末尾参考解析带入错题表单：
          </p>
          <ul className="max-h-80 divide-y divide-line overflow-y-auto rounded-ctl border border-line">
            {questions.map((question: Question) => (
              <li key={question.id}>
                <button
                  type="button"
                  onClick={() => {
                    setPickingError(false);
                    setErrorDraft({
                      chapter_name: chapterTitle || handout.title,
                      error_type: question.tag || handout.title,
                      source_ref: `${handout.title} 第 ${question.id} 题`,
                      question_md: question.fullText || question.stem,
                      correct_approach: question.answerText || undefined,
                    });
                  }}
                  className="flex w-full items-start gap-3 px-3.5 py-3 text-left hover:bg-well"
                >
                  <span className="w-12 shrink-0 font-num text-base font-bold text-pen">{question.id}</span>
                  <span className="min-w-0 flex-1">
                    <span className="mr-2 inline-block rounded bg-well px-1.5 py-0.5 text-[11px] font-medium text-muted">
                      {question.tag}
                    </span>
                    <span className="text-sm text-ink line-clamp-2">{question.stem || question.fullText}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </Modal>
      )}

      {errorDraft && (
        <ErrorForm
          draft={errorDraft}
          courseId={handout.course_id}
          lockCourse
          note="已自动带入讲义题干与参考解析，补充错因后即可直接进入艾宾浩斯复习曲线。"
          onClose={() => setErrorDraft(null)}
          onSaved={(saved) => {
            setErrorDraft(null);
            toast({
              title: `已收录错题 ${saved.code}`,
              body: '明天开始第一次复习。',
              action: { label: '去错题本', onClick: () => navigate(href('errors', saved.id)) },
            });
          }}
        />
      )}

      {selectionPop && (
        <button
          type="button"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            setPendingQuote(selectionPop.text);
            setSelectionPop(null);
            setQaOpen(true);
            window.getSelection()?.removeAllRanges();
          }}
          style={{ left: `${selectionPop.x}px`, top: `${selectionPop.y}px` }}
          className="no-print fixed z-50 inline-flex -translate-x-1/2 -translate-y-full items-center gap-1.5 rounded-ctl bg-pen px-3 py-1.5 text-xs font-semibold text-on-pen shadow-float transition-transform hover:scale-[1.03] hover:bg-pen-hover"
        >
          <MessageCircleQuestion size={14} />
          问老师这段
        </button>
      )}

      {!qaOpen && (
        <button
          type="button"
          onClick={() => setQaOpen(true)}
          className="no-print fixed right-4 bottom-20 z-30 inline-flex min-h-11 items-center gap-2 rounded-sheet border border-pen/30 bg-pen px-4 text-sm font-semibold text-on-pen shadow-float transition-colors hover:bg-pen-hover lg:right-6 lg:bottom-6"
        >
          <MessageCircleQuestion size={17} />
          <span>看不懂？问老师</span>
          {Boolean(qa?.messages?.length) && (
            <span className="rounded-chip bg-on-pen/20 px-1.5 py-0.5 font-num text-xs leading-none">
              {Math.ceil((qa?.messages?.length ?? 0) / 2)}
            </span>
          )}
        </button>
      )}

      <HandoutQaDrawer
        handout={handout}
        qa={qa}
        open={qaOpen}
        pendingQuote={pendingQuote}
        onClearQuote={() => setPendingQuote(null)}
        onClose={() => setQaOpen(false)}
        onUpdated={setQa}
      />
    </div>
  );
}

interface Heading {
  element: HTMLElement;
  text: string;
  level: number;
}

/** Built from the rendered page, so it always matches what is on screen. Folded answers stay out of it. */
function Contents({ root, version }: { root: RefObject<HTMLDivElement | null>; version: string }) {
  const [headings, setHeadings] = useState<Heading[]>([]);
  const [active, setActive] = useState(0);

  useEffect(() => {
    const found = [...(root.current?.querySelectorAll<HTMLElement>('[data-toc], .handout-body h2, .handout-body h3, .answers') ?? [])]
      .filter((element) => element.matches('.answers') || !element.closest('.answers'))
      .map((element): Heading => {
        if (element.dataset.toc) return { element, text: element.dataset.toc, level: 2 };
        if (element.matches('.answers')) return { element, text: '参考答案', level: 2 };
        const copy = element.cloneNode(true) as HTMLElement;
        copy.querySelectorAll('.katex-mathml').forEach((node) => node.remove());
        return { element, text: copy.textContent ?? '', level: Number(element.tagName[1]) };
      });
    const sheet = document.getElementById('answer-sheet');
    if (sheet) found.push({ element: sheet, text: '提交作业批改', level: 2 });
    setHeadings(found);

    const onScroll = () => {
      let index = 0;
      found.forEach((heading, position) => {
        if (heading.element.getBoundingClientRect().top < 140) index = position;
      });
      setActive(index);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [root, version]);

  if (headings.length < 3) return null;
  return (
    <nav aria-label="本讲目录" className="no-print sticky top-8 hidden max-h-[calc(100dvh-4rem)] overflow-y-auto text-[13px] leading-snug xl:block">
      <p className="mb-2 font-bold">本讲目录</p>
      <ul className="border-l border-line-strong">
        {headings.map(({ element, text, level }, index) => (
          <li key={index}>
            <button
              type="button"
              aria-current={index === active ? 'location' : undefined}
              onClick={() => element.scrollIntoView({ behavior: 'smooth', block: 'start' })}
              className={cx(
                '-ml-px block w-full border-l-2 py-1.5 pr-1 text-left',
                level === 3 ? 'pl-6' : 'pl-3',
                index === active ? 'border-pen font-semibold text-ink' : 'border-transparent text-muted hover:text-ink',
              )}
            >
              {text}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}
