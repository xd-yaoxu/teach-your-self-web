import { CalendarPlus, CircleHelp, ClipboardList, FileCheck2, FilePlus2, Flame, Pencil, Plus, Sparkles, Trash2 } from 'lucide-react';
import { useEffect, useId, useState, type ReactNode } from 'react';
import { useAi } from '../app/ai';
import { useAppData } from '../app/data';
import { useFeedback } from '../app/feedback';
import { CourseStudyOverviewPanel } from '../components/CourseStudyOverview';
import { GenerateHandout, type HandoutPreset } from '../components/GenerateHandout';
import { Markdown } from '../components/Markdown';
import { ProviderPicker } from '../components/ProviderPicker';
import { StudyLogModal } from '../components/StudyLogModal';
import { TextbookShelf } from '../components/TextbookShelf';
import {
  Button, Checkbox, Empty, IconButton, LinkButton, Loading, LoadError, MiniSelect, Modal, Notice, PageHeader, SectionTitle, Select, Stat, StatusSelect, Tag, TextArea, TextInput, type Tone,
} from '../components/ui';
import { api } from '../lib/api';
import {
  addDays, CHAPTER_STATUS, cx, dayDiff, entries, FOUNDATION_LABEL, LEVELS, materialSummary, MODE_LABEL, nextDayLabel, relativeDay, shortDay, TASK_STATUS, today, weekday,
} from '../lib/format';
import { useLoad, useStored } from '../lib/hooks';
import { oneLine } from '../lib/markdown';
import { href, navigate, useRoute } from '../lib/router';
import type {
  Chapter, ChapterStatus, ChaptersGenerateResponse, Course, CourseDetail, CourseMode, Foundation, Handout, Level, PlanResponse, ProviderName, SprintOverride, Task, TaskStatus,
} from '../lib/types';

export default function CoursesView() {
  const { id, query } = useRoute();
  const { courses, coursesLoaded, online, reloadCourses } = useAppData();
  const [last, setLast] = useStored<string | null>('tys.course', null);
  const [creating, setCreating] = useState(query.get('new') === '1');
  const current = id ?? (courses.some((course) => course.id === last) ? last : courses[0]?.id) ?? null;

  useEffect(() => {
    if (id) setLast(id);
  }, [id, setLast]);

  if (!coursesLoaded) return online === false ? <LoadError message="后端没有响应。" onRetry={reloadCourses} /> : <div className="sheet"><Loading rows={5} /></div>;

  return (
    <>
      <PageHeader title="课程与计划" actions={<Button variant="primary" icon={<Plus size={16} />} onClick={() => setCreating(true)}>新建课程</Button>}>
        先搭章节地图，再把任务滚动排到每一天。
      </PageHeader>
      {courses.length === 0 ? (
        <div className="sheet">
          <Empty title="还没有课程" action={<Button variant="primary" onClick={() => setCreating(true)}>新建第一门课</Button>}>
            填好基础、每日时长和考试日期，AI 就能据此倒排计划。
          </Empty>
        </div>
      ) : (
        <>
          <nav aria-label="切换课程" className="-mx-1 mb-5 flex gap-2 overflow-x-auto p-1">
            {courses.map((course) => (
              <a
                key={course.id}
                href={href('courses', course.id)}
                aria-current={course.id === current ? 'true' : undefined}
                className={cx(
                  'flex min-h-10 max-w-72 shrink-0 items-center rounded-ctl border px-4 text-sm transition-colors pointer-coarse:min-h-11',
                  course.id === current ? 'border-pen bg-pen-soft font-semibold text-pen' : 'border-line-strong font-medium text-muted hover:border-pen hover:text-pen',
                )}
              >
                <span className="truncate">{course.title}</span>
              </a>
            ))}
          </nav>
          {current && <CourseDetailView key={current} id={current} />}
        </>
      )}
      {creating && (
        <CourseForm
          onClose={() => {
            setCreating(false);
            // Read the live hash: after a save it already points at the new course.
            if (window.location.hash.includes('new=1')) navigate('#/courses', true);
          }}
          onSaved={(course) => {
            void reloadCourses();
            navigate(href('courses', course.id));
          }}
        />
      )}
    </>
  );
}

type Dialog =
  | { type: 'edit' }
  | { type: 'sprint' }
  | { type: 'plan'; textbookIds?: string[] }
  | { type: 'gen_chapters'; textbookIds?: string[] }
  | { type: 'chapter'; chapter?: Chapter }
  | { type: 'task'; task?: Task }
  | { type: 'handout'; preset: HandoutPreset; task?: Task }
  | { type: 'study_log' };

function CourseDetailView({ id }: { id: string }) {
  const { reloadCourses } = useAppData();
  const { toast, fail, confirm } = useFeedback();
  const { data: course, error, reload, setData } = useLoad(id, () => api.get<CourseDetail>(`/courses/${id}`));
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [aiNotice, setAiNotice] = useState<{ title: string; summary: string } | null>(null);
  const [overviewTick, setOverviewTick] = useState(0);
  const bumpOverview = () => setOverviewTick((n) => n + 1);
  const reloadCourse = () => {
    void reload();
    bumpOverview();
  };

  if (!course) return error ? <LoadError message={error} onRetry={reload} /> : <div className="sheet"><Loading rows={5} /></div>;
  const close = () => setDialog(null);

  const removeCourse = async () => {
    const agreed = await confirm({
      title: `删除「${course.title}」？`,
      body: '章节、任务、讲义、错题和粗心记录会一起删除，无法恢复。',
      confirmLabel: '删除课程',
      danger: true,
    });
    if (!agreed) return;
    try {
      await api.remove(`/courses/${id}`);
      await reloadCourses();
      toast({ title: '课程已删除' });
      navigate('#/courses', true);
    } catch (reason) {
      fail(reason);
    }
  };

  const setChapterStatus = async (chapter: Chapter, status: ChapterStatus) => {
    try {
      const saved = await api.patch<Chapter>(`/chapters/${chapter.id}`, { status });
      setData((value) => value && { ...value, chapters: value.chapters.map((item) => (item.id === saved.id ? saved : item)) });
      bumpOverview();
      if (status === 'mastered') {
        toast({
          title: `「${chapter.title}」学完了`,
          body: '用一份验收卷检查是否真的掌握。',
          action: { label: '生成验收卷', onClick: () => setDialog({ type: 'handout', preset: checkPreset(id, chapter) }) },
        });
      }
    } catch (reason) {
      fail(reason);
    }
  };

  const removeChapter = async (chapter: Chapter) => {
    if (!(await confirm({ title: `删除「${chapter.title}」？`, body: '相关任务和讲义会保留，只是不再关联这一章。', confirmLabel: '删除章节', danger: true }))) return;
    try {
      await api.remove(`/chapters/${chapter.id}`);
      reloadCourse();
    } catch (reason) {
      fail(reason);
    }
  };

  const patchTask = async (task: Task, change: Partial<Task>) => {
    try {
      const saved = await api.patch<Task>(`/tasks/${task.id}`, change);
      setData((value) => value && { ...value, tasks: value.tasks.map((item) => (item.id === saved.id ? saved : item)) });
      bumpOverview();
    } catch (reason) {
      fail(reason);
    }
  };

  const removeTask = async (task: Task) => {
    if (!(await confirm({ title: '删除这项任务？', body: task.topic, confirmLabel: '删除任务', danger: true }))) return;
    try {
      await api.remove(`/tasks/${task.id}`);
      reloadCourse();
    } catch (reason) {
      fail(reason);
    }
  };

  return (
    <div className="space-y-9">
      <CourseSummary course={course} onEdit={() => setDialog({ type: 'edit' })} onSprint={() => setDialog({ type: 'sprint' })} onDelete={removeCourse} />

      <CourseStudyOverviewPanel
        courseId={id}
        refreshKey={overviewTick}
        compactHeader
        onWriteLog={() => setDialog({ type: 'study_log' })}
        onGenerateHandout={(preset) => setDialog({ type: 'handout', preset })}
      />

      <TextbookShelf
        courseId={id}
        textbooks={course.textbooks ?? []}
        onChanged={() => void reload()}
        onPlanWithBook={(bookId) => setDialog({ type: 'plan', textbookIds: [bookId] })}
        onHandoutFromBook={(preset) => setDialog({ type: 'handout', preset })}
      />

      {aiNotice && (
        <Notice tone="ok" title={aiNotice.title} action={<Button size="sm" variant="ghost" onClick={() => setAiNotice(null)}>知道了</Button>}>
          <Markdown className="!leading-relaxed">{aiNotice.summary}</Markdown>
        </Notice>
      )}

      <div className="grid grid-cols-1 items-start gap-8 xl:grid-cols-2">
        <section>
          <SectionTitle
            aside={
              <span className="flex flex-wrap gap-2">
                <Button size="sm" icon={<Plus size={14} />} onClick={() => setDialog({ type: 'chapter' })}>添加章节</Button>
                <Button size="sm" variant="primary" icon={<Sparkles size={14} />} onClick={() => setDialog({ type: 'gen_chapters' })}>AI 生成章节</Button>
              </span>
            }
          >
            章节地图
          </SectionTitle>
          <div className="sheet">
            {course.chapters.length ? (
              <ol className="px-5 py-2.5 sm:px-6">
                {course.chapters.map((chapter, index) => (
                  <ChapterRow
                    key={chapter.id}
                    chapter={chapter}
                    last={index === course.chapters.length - 1}
                    onStatus={(status) => setChapterStatus(chapter, status)}
                    onEdit={() => setDialog({ type: 'chapter', chapter })}
                    onDelete={() => removeChapter(chapter)}
                    onHandout={() => setDialog({ type: 'handout', preset: { courseId: id, chapterId: chapter.id, topic: chapter.title } })}
                    onCheck={() => setDialog({ type: 'handout', preset: checkPreset(id, chapter) })}
                  />
                ))}
              </ol>
            ) : (
              <Empty
                title="还没有章节"
                action={
                  <span className="flex flex-wrap justify-center gap-2">
                    <Button variant="primary" icon={<Sparkles size={16} />} onClick={() => setDialog({ type: 'gen_chapters' })}>AI 生成章节地图</Button>
                    <Button icon={<Sparkles size={16} />} onClick={() => setDialog({ type: 'plan' })}>连同计划一起排</Button>
                  </span>
                }
              >
                也可以照着教材目录逐章添加。
              </Empty>
            )}
          </div>
        </section>

        <section>
          <SectionTitle
            aside={
              <span className="flex flex-wrap gap-2">
                <Button size="sm" icon={<CalendarPlus size={14} />} onClick={() => setDialog({ type: 'task' })}>添加任务</Button>
                <Button size="sm" variant="primary" icon={<Sparkles size={14} />} onClick={() => setDialog({ type: 'plan' })}>AI 排计划</Button>
              </span>
            }
          >
            滚动任务
          </SectionTitle>
          <TaskList
            tasks={course.tasks}
            chapters={course.chapters}
            onPatch={patchTask}
            onEdit={(task) => setDialog({ type: 'task', task })}
            onDelete={removeTask}
            onHandout={(task) => setDialog({ type: 'handout', task, preset: { courseId: id, chapterId: task.chapter_id, topic: task.topic, dayLabel: task.day_label } })}
          />
        </section>
      </div>

      <div className="grid grid-cols-1 items-start gap-8 xl:grid-cols-2">
        <section>
          <SectionTitle
            aside={
              <a
                href={href('socratic', 'new', { course: id })}
                className="inline-flex min-h-8 items-center gap-1 font-medium text-pen underline-offset-4 hover:underline"
              >
                <CircleHelp size={14} />
                去问本课新题
              </a>
            }
          >
            本课苏格拉底导学（自动供 AI 参考）
          </SectionTitle>
          <div className="sheet">
            {course.recent_socratic?.length ? (
              <ul className="divide-y divide-line">
                {course.recent_socratic.map((item) => (
                  <li key={item.id}>
                    <a href={href('socratic', item.id)} className="flex items-start justify-between gap-3 px-5 py-3.5 transition-colors hover:bg-well">
                      <span className="min-w-0 flex-1">
                        <Markdown inline className="truncate text-sm leading-normal font-semibold">{item.title}</Markdown>
                        <Markdown inline className="mt-0.5 truncate text-[13px] leading-normal text-muted">
                          {item.question_md.trim().split('\n')[0] || '图片题目'}
                        </Markdown>
                      </span>
                      <Tag tone={item.stage >= 3 ? 'ok' : 'pen'}>阶段 {item.stage}/3</Tag>
                    </a>
                  </li>
                ))}
              </ul>
            ) : (
              <Empty title="这门课还没有关联的导学记录">
                在苏格拉底导学中选择本课程提问，题目与卡点就会自动归档到这里，供后续 AI 写讲义参考。
              </Empty>
            )}
          </div>
        </section>

        <section>
          <SectionTitle
            aside={
              <span className="flex items-center gap-3">
                <Button size="sm" icon={<ClipboardList size={14} />} onClick={() => setDialog({ type: 'study_log' })}>
                  记一笔学习记录
                </Button>
                <a href="#/logs" className="font-medium text-pen underline-offset-4 hover:underline">全部</a>
              </span>
            }
          >
            本课学习记录（AI 记忆）
          </SectionTitle>
          <div className="sheet">
            {course.recent_study_logs?.length ? (
              <ul className="divide-y divide-line">
                {course.recent_study_logs.map((log) => (
                  <li key={log.id} className="flex gap-3 px-5 py-3.5">
                    <span className="w-11 shrink-0 font-num text-[15px] leading-snug font-bold text-pen" title={log.log_date}>{shortDay(log.log_date)}</span>
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm leading-snug font-semibold">
                        {log.title}
                        {log.mood_tag && <Tag tone="ok">{log.mood_tag}</Tag>}
                        {!log.course_id && <Tag>全学科综合</Tag>}
                      </p>
                      <Markdown inline className="mt-1 line-clamp-2 text-[13px] !leading-relaxed text-muted">
                        {`${log.study_minutes > 0 ? `${log.study_minutes} 分钟　` : ''}${oneLine(log.next_focus ? `下次参考：${log.next_focus}` : log.summary)}`}
                      </Markdown>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <Empty
                title="还没有本课学习记录"
                action={
                  <Button size="sm" variant="primary" icon={<ClipboardList size={14} />} onClick={() => setDialog({ type: 'study_log' })}>
                    生成今日本课记录
                  </Button>
                }
              >
                每天学完记一笔掌握点与卡点，下次让 AI 写单篇讲义或排计划时会自动衔接着讲。
              </Empty>
            )}
          </div>
        </section>
      </div>

      {dialog?.type === 'edit' && <CourseForm course={course} onClose={close} onSaved={() => { reloadCourse(); void reloadCourses(); }} />}
      {dialog?.type === 'sprint' && <SprintForm course={course} onClose={close} onSaved={() => { reloadCourse(); void reloadCourses(); }} />}
      {dialog?.type === 'plan' && (
        <PlanForm
          course={course}
          initialTextbookIds={dialog.textbookIds}
          onClose={close}
          onDone={(result) => {
            setAiNotice({ title: `已写入 ${result.chapters.length} 章、${result.daily_tasks.length} 项任务`, summary: result.summary });
            reloadCourse();
          }}
        />
      )}
      {dialog?.type === 'gen_chapters' && (
        <ChapterGenerateForm
          course={course}
          initialTextbookIds={dialog.textbookIds}
          onClose={close}
          onDone={(result) => {
            const title = result.replaced_count
              ? `已替换 ${result.replaced_count} 章并生成 ${result.chapters.length} 章`
              : `已生成 ${result.chapters.length} 章`;
            setAiNotice({ title, summary: result.summary });
            reloadCourse();
          }}
        />
      )}
      {dialog?.type === 'chapter' && <ChapterForm course={course} chapter={dialog.chapter} onClose={close} onSaved={reloadCourse} />}
      {dialog?.type === 'task' && <TaskForm course={course} task={dialog.task} onClose={close} onSaved={reloadCourse} />}
      {dialog?.type === 'study_log' && <StudyLogModal defaultCourseId={id} onClose={close} onSaved={reloadCourse} />}
      {dialog?.type === 'handout' && (
        <GenerateHandout
          preset={dialog.preset}
          onClose={close}
          onDone={(handout: Handout) => {
            // The lesson may have been moved to another course in the dialog; the backend rejects cross-course links.
            if (dialog.task && handout.course_id === id) void patchTask(dialog.task, { handout_id: handout.id });
            else bumpOverview();
          }}
        />
      )}
    </div>
  );
}

const checkPreset = (courseId: string, chapter: Chapter): HandoutPreset => ({
  courseId, chapterId: chapter.id, kind: 'chapter_check', topic: `${chapter.title}章节验收`,
});

function sprintState(sprint: SprintOverride | null): 'off' | 'on' | 'waiting' | 'over' {
  if (!sprint || sprint.active === false) return 'off';
  const now = today();
  const end = sprint.end_date ?? sprint.exam_date;
  if (sprint.start_date && sprint.start_date > now) return 'waiting';
  return end && end < now ? 'over' : 'on';
}

function CourseSummary({ course, onEdit, onSprint, onDelete }: { course: CourseDetail; onEdit: () => void; onSprint: () => void; onDelete: () => void }) {
  const state = sprintState(course.sprint_override);
  const sprint = course.sprint_override;
  const days = course.exam_date ? dayDiff(today(), course.exam_date) : null;
  const mastered = course.chapters.filter((chapter) => chapter.status === 'mastered').length;
  const minutes = state === 'on' && sprint?.daily_minutes ? sprint.daily_minutes : course.daily_minutes;
  return (
    <section className="sheet">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 px-5 py-5 sm:px-6">
        <div className="min-w-0 flex-1 basis-72">
          <h2 className="font-title text-2xl leading-snug font-bold">{course.title}</h2>
          <p className="mt-1 text-sm text-muted">
            {[course.level, MODE_LABEL[course.mode], FOUNDATION_LABEL[course.foundation], course.textbook_ref].filter(Boolean).join('，')}
          </p>
          {course.target_goal && <p className="mt-2 text-sm"><span className="text-muted">目标　</span>{course.target_goal}</p>}
        </div>
        <div className="flex items-center gap-1">
          <Button size="sm" variant={state === 'on' ? 'primary' : 'outline'} icon={<Flame size={15} />} onClick={onSprint}>
            {state === 'off' ? '开启冲刺' : '冲刺设置'}
          </Button>
          <IconButton label="编辑课程" onClick={onEdit}><Pencil size={16} /></IconButton>
          <IconButton label="删除课程" onClick={onDelete}><Trash2 size={16} /></IconButton>
        </div>
      </div>
      <dl className="score-box grid-cols-3 border-t border-line">
        <Stat label="已掌握章节" value={`${mastered} / ${course.chapters.length} 章`} />
        <Stat label={state === 'on' ? '冲刺每日' : '每日'} value={`${minutes} 分钟`} />
        <Stat label="距考试" value={days === null ? '未设' : days < 0 ? '已结束' : `${days} 天`} />
      </dl>
      {state !== 'off' && sprint && (
        <p className={cx('flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line px-5 py-2.5 text-sm sm:px-6', state === 'on' ? 'bg-hl-soft text-hl-ink' : 'bg-well text-muted')}>
          <Flame size={15} aria-hidden />
          <span className="font-semibold">{state === 'on' ? '冲刺进行中' : state === 'waiting' ? '冲刺尚未开始' : '冲刺已结束'}</span>
          <span>
            {sprint.start_date ? shortDay(sprint.start_date) : '即日'} 至 {sprint.end_date || sprint.exam_date ? shortDay((sprint.end_date ?? sprint.exam_date)!) : '手动结束'}
          </span>
        </p>
      )}
    </section>
  );
}

const CHAPTER_DOT: Record<ChapterStatus, string> = {
  not_started: 'border-2 border-line-strong bg-sheet text-muted',
  in_progress: 'border-2 border-pen bg-pen-soft text-pen',
  needs_review: 'bg-hl text-ink',
  mastered: 'bg-pen text-on-pen',
};
const CHAPTER_TONE: Record<ChapterStatus, Tone> = { not_started: 'plain', in_progress: 'pen', needs_review: 'warn', mastered: 'ok' };
const TASK_TONE: Record<TaskStatus, Tone> = { pending: 'plain', in_progress: 'pen', pending_verification: 'warn', completed: 'ok' };

function ChapterRow({ chapter, last, onStatus, onEdit, onDelete, onHandout, onCheck }: {
  chapter: Chapter;
  last: boolean;
  onStatus: (status: ChapterStatus) => void;
  onEdit: () => void;
  onDelete: () => void;
  onHandout: () => void;
  onCheck: () => void;
}) {
  return (
    <li className="relative flex gap-3.5 py-3">
      {!last && <span aria-hidden className={cx('absolute top-10 bottom-[-0.75rem] left-[15px] w-0.5', chapter.status === 'mastered' ? 'bg-pen' : 'bg-line-strong')} />}
      <span className={cx('z-[1] flex size-8 shrink-0 items-center justify-center rounded-full font-num text-[15px] font-bold', CHAPTER_DOT[chapter.status])}>
        {chapter.order_index}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <h3 className="min-w-0 flex-1 basis-32 leading-7 font-semibold">{chapter.title}</h3>
          <StatusSelect label={`${chapter.title}的状态`} tone={CHAPTER_TONE[chapter.status]} value={chapter.status} onChange={onStatus} options={entries(CHAPTER_STATUS)} />
        </div>
        {(chapter.week_range || chapter.milestone) && (
          <p className="text-[13px] leading-relaxed text-muted">{[chapter.week_range, chapter.milestone].filter(Boolean).join('　')}</p>
        )}
        {chapter.notes && <p className="mt-1 text-[13px] leading-relaxed whitespace-pre-line text-faint">{chapter.notes}</p>}
        <div className="mt-1 -mr-2 -ml-2.5 flex flex-wrap items-center">
          <Button size="sm" variant="ghost" icon={<FilePlus2 size={14} />} onClick={onHandout}>写讲义</Button>
          <Button size="sm" variant="ghost" icon={<FileCheck2 size={14} />} onClick={onCheck}>出验收卷</Button>
          <span className="ml-auto flex">
            <IconButton label={`编辑${chapter.title}`} onClick={onEdit}><Pencil size={14} /></IconButton>
            <IconButton label={`删除${chapter.title}`} onClick={onDelete}><Trash2 size={14} /></IconButton>
          </span>
        </div>
      </div>
    </li>
  );
}

function TaskList({ tasks, chapters, onPatch, onEdit, onDelete, onHandout }: {
  tasks: Task[];
  chapters: Chapter[];
  onPatch: (task: Task, change: Partial<Task>) => void;
  onEdit: (task: Task) => void;
  onDelete: (task: Task) => void;
  onHandout: (task: Task) => void;
}) {
  const [showDone, setShowDone] = useState(false);
  const now = today();
  const active = tasks.filter((task) => task.status !== 'completed');
  const done = tasks.filter((task) => task.status === 'completed');

  const renderGroups = (items: Task[], isDoneGroup: boolean) => {
    const days = [...new Set(items.map((task) => task.scheduled_date))];
    return days.map((day) => (
      <div key={`${isDoneGroup ? 'done' : 'active'}-${day}`} className="border-b border-line last:border-b-0">
        <p className={cx('flex items-baseline gap-2 border-b border-line bg-well px-5 py-1.5 text-[13px] sm:px-6', !isDoneGroup && day < now ? 'text-mark' : isDoneGroup ? 'text-faint' : 'text-muted')}>
          <span className="font-num text-base font-bold">{shortDay(day)}</span>
          {weekday(day)}　{relativeDay(day, now)}
        </p>
        <ul className="divide-y divide-line">
          {items.filter((task) => task.scheduled_date === day).map((task) => {
            const chapter = chapters.find((item) => item.id === task.chapter_id);
            return (
              <li key={task.id} className="px-5 pt-3.5 pb-2 sm:px-6">
                <div className="flex flex-wrap items-start gap-x-3 gap-y-1.5">
                  <div className="min-w-0 flex-1 basis-44">
                    <p className={cx('leading-snug font-semibold', task.status === 'completed' && 'text-faint line-through')}>
                      <span className="mr-1.5 font-num text-[15px] text-muted">{task.day_label}</span>
                      {task.topic}
                      {task.is_sprint_task && <Tag tone="warn" className="ml-2">冲刺</Tag>}
                    </p>
                    <p className="mt-0.5 text-[13px] leading-relaxed text-muted">
                      {task.estimated_minutes} 分钟{chapter && `　${chapter.title}`}
                    </p>
                    {task.acceptance_criteria && <p className="mt-0.5 text-[13px] leading-relaxed text-muted">验收：{task.acceptance_criteria}</p>}
                  </div>
                  <StatusSelect
                    label={`${task.topic}的状态`}
                    tone={TASK_TONE[task.status]}
                    value={task.status}
                    onChange={(status: TaskStatus) => onPatch(task, { status })}
                    options={entries(TASK_STATUS)}
                  />
                </div>
                <div className="mt-0.5 -mr-2 -ml-2.5 flex items-center">
                  {task.handout_id
                    ? <LinkButton size="sm" variant="ghost" href={href('handouts', task.handout_id)} className="!text-pen">打开讲义</LinkButton>
                    : <Button size="sm" variant="ghost" icon={<FilePlus2 size={14} />} onClick={() => onHandout(task)}>写讲义</Button>}
                  <span className="ml-auto flex">
                    <IconButton label={`编辑任务：${task.topic}`} onClick={() => onEdit(task)}><Pencil size={14} /></IconButton>
                    <IconButton label={`删除任务：${task.topic}`} onClick={() => onDelete(task)}><Trash2 size={14} /></IconButton>
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    ));
  };

  return (
    <div className="sheet">
      {(!tasks.length || (!active.length && !showDone)) && (
        <Empty title={tasks.length ? '任务都完成了' : '还没有任务'}>
          {tasks.length ? '可以继续添加，或让 AI 接着往后排。' : '点「AI 排计划」，按每日时长和考期自动倒排。'}
        </Empty>
      )}
      {active.length > 0 && <div>{renderGroups(active, false)}</div>}
      {showDone && done.length > 0 && (
        <div className={cx(active.length > 0 && 'border-t-2 border-line')}>
          <div className="flex items-center justify-between border-b border-line bg-well/60 px-5 py-1.5 text-xs font-medium text-faint sm:px-6">
            <span>已完成（{done.length} 项）</span>
            <button type="button" onClick={() => setShowDone(false)} className="text-muted transition-colors hover:text-ink">
              收起
            </button>
          </div>
          {renderGroups(done, true)}
        </div>
      )}
      {done.length > 0 && (
        <div className="-mt-px border-t border-line p-2 text-center">
          <Button size="sm" variant="ghost" onClick={() => setShowDone(!showDone)}>{showDone ? '隐藏已完成' : `显示已完成的 ${done.length} 项`}</Button>
        </div>
      )}
    </div>
  );
}

/** Shared frame for the small edit dialogs: runs the save, reports errors, closes on success. */
function FormModal({ title, submitLabel, onClose, onSubmit, children, extra }: {
  title: string;
  submitLabel: string;
  onClose: () => void;
  onSubmit: () => Promise<void>;
  children: ReactNode;
  extra?: ReactNode;
}) {
  const { fail } = useFeedback();
  const [busy, setBusy] = useState(false);
  const formId = useId();
  return (
    <Modal
      title={title}
      sticky
      onClose={onClose}
      footer={
        <>
          {extra}
          <Button onClick={onClose}>取消</Button>
          <Button variant="primary" type="submit" form={formId} busy={busy}>{submitLabel}</Button>
        </>
      }
    >
      <form
        id={formId}
        className="space-y-4"
        onSubmit={async (event) => {
          event.preventDefault();
          setBusy(true);
          try {
            await onSubmit();
            onClose();
          } catch (error) {
            fail(error, '没有保存');
          } finally {
            setBusy(false);
          }
        }}
      >
        {children}
      </form>
    </Modal>
  );
}

function CourseForm({ course, onClose, onSaved }: { course?: Course; onClose: () => void; onSaved: (course: Course) => void }) {
  const [title, setTitle] = useState(course?.title ?? '');
  const [subject, setSubject] = useState(course?.subject ?? '');
  const [level, setLevel] = useState<Level>(course?.level ?? '本科专业课');
  const [mode, setMode] = useState<CourseMode>(course?.mode ?? 'self_study');
  const [foundation, setFoundation] = useState<Foundation>(course?.foundation ?? 'basic');
  const [minutes, setMinutes] = useState(String(course?.daily_minutes ?? 60));
  const [exam, setExam] = useState(course?.exam_date ?? '');
  const [goal, setGoal] = useState(course?.target_goal ?? '');
  const [textbook, setTextbook] = useState(course?.textbook_ref ?? '');

  return (
    <FormModal
      title={course ? '编辑课程' : '新建课程'}
      submitLabel={course ? '保存修改' : '创建课程'}
      onClose={onClose}
      onSubmit={async () => {
        const body = {
          title, subject, level, mode, foundation,
          daily_minutes: Number(minutes),
          exam_date: exam || null,
          target_goal: goal.trim() || null,
          textbook_ref: textbook.trim() || null,
        };
        onSaved(course ? await api.patch<Course>(`/courses/${course.id}`, body) : await api.post<Course>('/courses', body));
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <TextInput label="课程名称" required autoFocus value={title} onChange={setTitle} placeholder="线性代数（考研数学一）" className="sm:col-span-2" />
        <TextInput label="学科" required value={subject} onChange={setSubject} placeholder="线性代数" />
        <Select label="类别" value={level} onChange={setLevel} options={LEVELS.map((value) => [value, value] as const)} />
        <Select label="学习方式" value={mode} onChange={setMode} options={entries(MODE_LABEL)} />
        <Select label="当前基础" value={foundation} onChange={setFoundation} options={entries(FOUNDATION_LABEL)} />
        <TextInput label="每日时长（分钟）" required type="number" min={1} step={1} inputMode="numeric" value={minutes} onChange={setMinutes} />
        <TextInput label="考试日期" type="date" value={exam} onChange={setExam} hint="留空则按知识顺序往后排。" />
        <TextInput label="教材或参考书" value={textbook} onChange={setTextbook} className="sm:col-span-2" />
        <TextArea label="目标" rows={2} value={goal} onChange={setGoal} placeholder="期末 90 分，能独立写完中值定理证明" className="sm:col-span-2" />
      </div>
    </FormModal>
  );
}

function SprintForm({ course, onClose, onSaved }: { course: Course; onClose: () => void; onSaved: () => void }) {
  const { toast } = useFeedback();
  const current = course.sprint_override;
  const [active, setActive] = useState(current ? current.active !== false : true);
  const [start, setStart] = useState(current?.start_date ?? today());
  const [end, setEnd] = useState(current?.end_date ?? course.exam_date ?? addDays(today(), 14));
  const [exam, setExam] = useState(current?.exam_date ?? course.exam_date ?? '');
  const [minutes, setMinutes] = useState(String(current?.daily_minutes ?? Math.round((course.daily_minutes * 1.5) / 5) * 5));
  return (
    <FormModal
      title="考前冲刺"
      submitLabel="保存"
      onClose={onClose}
      onSubmit={async () => {
        await api.post(
          `/courses/${course.id}/sprint-override`,
          active
            ? { active: true, start_date: start || null, end_date: end || null, exam_date: exam || null, daily_minutes: minutes ? Number(minutes) : null }
            : { active: false, clear: true },
        );
        toast({ title: active ? '冲刺模式已开启' : '已回到日常节奏', body: active ? '重新运行「AI 排计划」，新任务会按冲刺节奏安排。' : undefined });
        onSaved();
      }}
    >
      <Checkbox checked={active} onChange={setActive}>
        <span className="font-semibold">开启冲刺</span>
        <span className="block text-muted">临时覆盖每日时长和截止日期，课程原有设置不变。</span>
      </Checkbox>
      <fieldset disabled={!active} className="grid gap-4 sm:grid-cols-2">
        <TextInput label="开始日期" type="date" value={start} max={end || undefined} onChange={setStart} />
        <TextInput label="结束日期" type="date" value={end} min={start || undefined} onChange={setEnd} />
        <TextInput label="考试日期" type="date" value={exam} onChange={setExam} />
        <TextInput label="冲刺每日时长（分钟）" type="number" min={1} step={1} inputMode="numeric" value={minutes} onChange={setMinutes} />
      </fieldset>
    </FormModal>
  );
}

function ChapterForm({ course, chapter, onClose, onSaved }: { course: CourseDetail; chapter?: Chapter; onClose: () => void; onSaved: () => void }) {
  const [order, setOrder] = useState(String(chapter?.order_index ?? Math.max(0, ...course.chapters.map((item) => item.order_index)) + 1));
  const [title, setTitle] = useState(chapter?.title ?? '');
  const [week, setWeek] = useState(chapter?.week_range ?? '');
  const [milestone, setMilestone] = useState(chapter?.milestone ?? '');
  const [status, setStatus] = useState<ChapterStatus>(chapter?.status ?? 'not_started');
  const [notes, setNotes] = useState(chapter?.notes ?? '');
  return (
    <FormModal
      title={chapter ? '编辑章节' : '添加章节'}
      submitLabel={chapter ? '保存修改' : '添加'}
      onClose={onClose}
      onSubmit={async () => {
        const body = {
          order_index: Number(order), title, status,
          week_range: week.trim() || null, milestone: milestone.trim() || null, notes: notes.trim() || null,
        };
        await (chapter ? api.patch(`/chapters/${chapter.id}`, body) : api.post(`/courses/${course.id}/chapters`, body));
        onSaved();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-[6rem_1fr_10rem]">
        <TextInput label="序号" required type="number" min={0} step={1} inputMode="numeric" value={order} onChange={setOrder} />
        <TextInput label="章节名称" required autoFocus value={title} onChange={setTitle} />
        <TextInput label="时间范围" value={week} onChange={setWeek} placeholder="第 3 周" />
      </div>
      <TextInput label="达标标准" value={milestone} onChange={setMilestone} placeholder="能独立写出辅助函数并验证条件" />
      <Select label="状态" value={status} onChange={setStatus} options={entries(CHAPTER_STATUS)} />
      <TextArea label="备注" rows={2} value={notes} onChange={setNotes} />
    </FormModal>
  );
}

function TaskForm({ course, task, onClose, onSaved }: { course: CourseDetail; task?: Task; onClose: () => void; onSaved: () => void }) {
  const [label, setLabel] = useState(task?.day_label ?? nextDayLabel(course.tasks.map((item) => item.day_label)));
  const [date, setDate] = useState(task?.scheduled_date ?? today());
  const [topic, setTopic] = useState(task?.topic ?? '');
  const [chapterId, setChapterId] = useState(task?.chapter_id ?? '');
  const [minutes, setMinutes] = useState(String(task?.estimated_minutes ?? course.daily_minutes));
  const [criteria, setCriteria] = useState(task?.acceptance_criteria ?? '');
  const [sprint, setSprint] = useState(task?.is_sprint_task ?? sprintState(course.sprint_override) === 'on');
  return (
    <FormModal
      title={task ? '编辑任务' : '添加任务'}
      submitLabel={task ? '保存修改' : '添加'}
      onClose={onClose}
      onSubmit={async () => {
        const body = {
          day_label: label, scheduled_date: date, topic, chapter_id: chapterId || null,
          estimated_minutes: Number(minutes), acceptance_criteria: criteria.trim() || null, is_sprint_task: sprint,
        };
        await (task ? api.patch(`/tasks/${task.id}`, body) : api.post(`/courses/${course.id}/tasks`, body));
        onSaved();
      }}
    >
      <TextInput label="任务主题" required autoFocus value={topic} onChange={setTopic} />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextInput label="日期" required type="date" value={date} onChange={setDate} />
        <TextInput label="课次编号" required value={label} onChange={setLabel} />
        <Select
          label="关联章节"
          value={chapterId}
          onChange={setChapterId}
          options={[['', '不关联'], ...course.chapters.map((chapter) => [chapter.id, `${chapter.order_index}. ${chapter.title}`] as const)]}
        />
        <TextInput label="预计用时（分钟）" required type="number" min={1} step={1} inputMode="numeric" value={minutes} onChange={setMinutes} />
      </div>
      <TextArea label="验收标准" rows={2} value={criteria} onChange={setCriteria} placeholder="独立完成三道即时题" />
      <Checkbox checked={sprint} onChange={setSprint}>冲刺任务</Checkbox>
    </FormModal>
  );
}

function PlanForm({
  course, initialTextbookIds, onClose, onDone,
}: {
  course: CourseDetail;
  initialTextbookIds?: string[];
  onClose: () => void;
  onDone: (result: PlanResponse) => void;
}) {
  const { run, busy, elapsed } = useAi();
  const { toast } = useFeedback();
  const books = course.textbooks ?? [];
  const pending = course.tasks.filter((task) => task.status === 'pending').map((task) => task.id);
  const [notes, setNotes] = useState('');
  const [replace, setReplace] = useState(false);
  const [includeMemory, setIncludeMemory] = useState(true);
  const [selectedBooks, setSelectedBooks] = useState<string[]>(() => initialTextbookIds ?? books.map((book) => book.id));
  const [provider, setProvider] = useState<ProviderName | null>(null);
  const toggleBook = (bookId: string, checked: boolean) =>
    setSelectedBooks((current) => (checked ? [...new Set([...current, bookId])] : current.filter((item) => item !== bookId)));
  const generate = async () => {
    const result = await run<PlanResponse>({
      label: '排学习计划',
      path: `/ai/courses/${course.id}/generate-plan`,
      provider,
      body: {
        extra_notes: notes.trim() || null,
        replace_pending: replace,
        // Only what is listed here goes. A task added while the AI is writing stays, and a warning tells about it.
        ...(replace && { expected_pending_ids: pending }),
        textbook_ids: books.length ? selectedBooks : null,
        include_learning_memory: includeMemory,
      },
    });
    if (!result) return;
    toast({ title: '学习计划已更新', body: `新增 ${result.chapters.length} 章、${result.daily_tasks.length} 项任务。` });
    onDone(result);
    onClose();
  };
  return (
    <Modal
      title="让 AI 排学习计划"
      sticky
      onClose={onClose}
      footer={
        <>
          <ProviderPicker value={provider} onChange={setProvider} disabled={busy} className="mr-auto w-full sm:w-auto" />
          <Button onClick={onClose} disabled={busy}>取消</Button>
          <Button variant="primary" busy={busy} onClick={generate}>{busy ? `正在排，${elapsed} 秒` : '生成计划'}</Button>
        </>
      }
    >
      <fieldset disabled={busy} className="space-y-4">
        <p className="text-sm leading-relaxed text-muted">
          会参考你的基础、教材与资料、每日 {course.daily_minutes} 分钟
          {course.exam_date ? `和 ${course.exam_date} 的考试日期倒排` : '，按知识顺序往后排'}。已有 {course.chapters.length} 章不会改动。
        </p>
        {books.length > 0 ? (
          <div className="space-y-1.5 rounded-ctl border border-line bg-well p-3.5">
            <p className="text-[13px] font-medium text-muted">参考教材或资料（AI 会对齐原文的章节与页码）</p>
            {books.map((book) => (
              <Checkbox
                key={book.id}
                checked={selectedBooks.includes(book.id)}
                onChange={(checked) => toggleBook(book.id, checked)}
              >
                <span className="font-medium text-ink">{book.title}</span>
                <span className="ml-2 text-xs text-muted">
                  {materialSummary(book)}
                  {book.toc?.length ? ` · ${book.toc.length} 条目录` : book.has_text_layer ? ' · 参考开头几页' : '，只能参考书名'}
                </span>
              </Checkbox>
            ))}
          </div>
        ) : (
          <p className="rounded-ctl border border-line bg-well px-3.5 py-3 text-[13px] leading-relaxed text-muted">
            先在课程页的「教材与参考资料」里上传教材、课件或笔记（支持 PDF / PPTX / DOCX / 笔记 / 代码），AI 就能对照原文的章节排计划。没有也可以直接生成。
          </p>
        )}
        <TextArea label="补充说明" rows={4} autoFocus value={notes} onChange={setNotes} placeholder="周三晚上有课排不了；不定积分想多留两天" />
        <Checkbox checked={includeMemory} onChange={setIncludeMemory}>
          参考本课学习记忆（近期学习记录、导学卡点与活跃错题）
          {course.memory_summary && (
            <span className="block text-xs text-muted">
              将自动结合 {course.memory_summary.study_log_count} 条学习记录、{course.memory_summary.socratic_count} 道导学提问与 {course.memory_summary.active_error_count} 道活跃错题调整节奏。
            </span>
          )}
        </Checkbox>
        <Checkbox checked={replace} onChange={setReplace} disabled={!pending.length || busy}>
          重排：先删除现有的 {pending.length} 项「待开始」任务
          <span className="block text-[13px] text-muted">进行中、待验收和已完成的任务都会保留。</span>
        </Checkbox>
      </fieldset>
    </Modal>
  );
}

function ChapterGenerateForm({
  course, initialTextbookIds, onClose, onDone,
}: {
  course: CourseDetail;
  initialTextbookIds?: string[];
  onClose: () => void;
  onDone: (result: ChaptersGenerateResponse) => void;
}) {
  const { run, busy, elapsed } = useAi();
  const { toast } = useFeedback();
  const books = course.textbooks ?? [];
  const notStarted = course.chapters.filter((chapter) => chapter.status === 'not_started').map((chapter) => chapter.id);
  const [notes, setNotes] = useState('');
  const [replace, setReplace] = useState(false);
  const [includeMemory, setIncludeMemory] = useState(true);
  const [selectedBooks, setSelectedBooks] = useState<string[]>(() => initialTextbookIds ?? books.map((book) => book.id));
  const [provider, setProvider] = useState<ProviderName | null>(null);
  const toggleBook = (bookId: string, checked: boolean) =>
    setSelectedBooks((current) => (checked ? [...new Set([...current, bookId])] : current.filter((item) => item !== bookId)));
  const generate = async () => {
    const result = await run<ChaptersGenerateResponse>({
      label: '生成章节地图',
      path: `/ai/courses/${course.id}/generate-chapters`,
      provider,
      body: {
        extra_notes: notes.trim() || null,
        replace_not_started: replace,
        ...(replace && { expected_not_started_ids: notStarted }),
        textbook_ids: books.length ? selectedBooks : null,
        include_learning_memory: includeMemory,
      },
    });
    if (!result) return;
    toast({
      title: '章节地图已更新',
      body: result.replaced_count
        ? `已替换 ${result.replaced_count} 章并写入 ${result.chapters.length} 章。`
        : `新增 ${result.chapters.length} 章。`,
    });
    onDone(result);
    onClose();
  };
  return (
    <Modal
      title="让 AI 生成章节地图"
      sticky
      onClose={onClose}
      footer={
        <>
          <ProviderPicker value={provider} onChange={setProvider} disabled={busy} className="mr-auto w-full sm:w-auto" />
          <Button onClick={onClose} disabled={busy}>取消</Button>
          <Button variant="primary" busy={busy} onClick={generate}>{busy ? `正在生成，${elapsed} 秒` : '生成章节'}</Button>
        </>
      }
    >
      <fieldset disabled={busy} className="space-y-4">
        <p className="text-sm leading-relaxed text-muted">
          仅生成本课章节地图与达标标准，不改动右侧滚动任务。
          {course.chapters.length > 0
            ? `当前已有 ${course.chapters.length} 章，默认会接在后面追加。`
            : '会根据课程基础、目标和参考资料从第 1 章开始规划。'}
        </p>
        {books.length > 0 ? (
          <div className="space-y-1.5 rounded-ctl border border-line bg-well p-3.5">
            <p className="text-[13px] font-medium text-muted">参考教材或资料（AI 会对齐原文的目录与页码）</p>
            {books.map((book) => (
              <Checkbox
                key={book.id}
                checked={selectedBooks.includes(book.id)}
                onChange={(checked) => toggleBook(book.id, checked)}
              >
                <span className="font-medium text-ink">{book.title}</span>
                <span className="ml-2 text-xs text-muted">
                  {materialSummary(book)}
                  {book.toc?.length ? ` · ${book.toc.length} 条目录` : book.has_text_layer ? ' · 参考开头几页' : '，只能参考书名'}
                </span>
              </Checkbox>
            ))}
          </div>
        ) : (
          <p className="rounded-ctl border border-line bg-well px-3.5 py-3 text-[13px] leading-relaxed text-muted">
            上传教材、PPT、Word 考纲或代码笔记后，AI 会严格照着目录拆分章节；没有资料也可以直接按学科标准体系生成。
          </p>
        )}
        <TextArea
          label="补充说明"
          rows={3}
          autoFocus
          value={notes}
          onChange={setNotes}
          placeholder="例如：按考研数一考纲拆成 8 章；把中值定理和级数单独拆细"
        />
        <Checkbox checked={includeMemory} onChange={setIncludeMemory}>
          参考本课学习记忆（近期学习记录、导学卡点与活跃错题）
          {course.memory_summary && (
            <span className="block text-xs text-muted">
              将自动结合 {course.memory_summary.study_log_count} 条学习记录、{course.memory_summary.socratic_count} 道导学提问与 {course.memory_summary.active_error_count} 道活跃错题标注重点。
            </span>
          )}
        </Checkbox>
        <Checkbox checked={replace} onChange={setReplace} disabled={!notStarted.length || busy}>
          重排未开始章节：先删除现有的 {notStarted.length} 章「未开始」章节
          <span className="block text-[13px] text-muted">学习中、待巩固和已掌握的章节都会保留，已关联的任务与讲义不会丢失。</span>
        </Checkbox>
      </fieldset>
    </Modal>
  );
}
