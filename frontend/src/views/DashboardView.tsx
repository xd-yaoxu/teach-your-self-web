import { ArrowRight, Check, ClipboardList, Clock, FilePlus2, Sparkles } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useAppData } from '../app/data';
import { useFeedback } from '../app/feedback';
import { Fold } from '../components/Fold';
import { GenerateHandout, type HandoutPreset } from '../components/GenerateHandout';
import { Markdown } from '../components/Markdown';
import { ReviewButtons, Solution } from '../components/Review';
import { StudyLogModal } from '../components/StudyLogModal';
import { Button, Empty, LinkButton, Loading, LoadError, Notice, SectionTitle, Stat, Tag } from '../components/ui';
import { api } from '../lib/api';
import { addDays, cx, dayDiff, dueText, parseDay, relativeDay, shortDay, TASK_STATUS, weekday } from '../lib/format';
import { useLoad } from '../lib/hooks';
import { oneLine } from '../lib/markdown';
import { href, navigate } from '../lib/router';
import type { CourseOverview, Dashboard, ErrorItem, NextAction, StudyLog, Task, TaskStatus } from '../lib/types';

export default function DashboardView() {
  const { online } = useAppData();
  const dash = useLoad(online === false ? 'offline' : 'dashboard', () => api.get<Dashboard>('/dashboard'));
  const active = useLoad(online === false ? 'offline' : 'active', () => api.get<ErrorItem[]>('/errors', { status: 'active' }));
  const recentLogs = useLoad(online === false ? 'offline' : 'dashboard-logs', () => api.get<StudyLog[]>('/study-logs', { limit: '4' }));
  const [preset, setPreset] = useState<HandoutPreset | null>(null);
  const [loggingToday, setLoggingToday] = useState(false);

  if (!dash.data) {
    return dash.error ? <LoadError message={dash.error} onRetry={dash.reload} /> : <div className="sheet"><Loading rows={5} /></div>;
  }
  const { data } = dash;
  const refresh = () => {
    void dash.reload();
    void active.reload();
    void recentLogs.reload();
  };
  const loggedToday = Boolean(recentLogs.data?.some((log) => log.log_date === data.today));

  if (!data.courses_overview.length) {
    return (
      <div className="sheet">
        <Empty
          title="从第一门课开始"
          action={
            <>
              <LinkButton variant="primary" href="#/courses?new=1">新建课程</LinkButton>
              <LinkButton href="#/settings?section=demo">载入演示数据</LinkButton>
            </>
          }
        >
          建好课程后，这里会按天列出该复习的错题、今天的任务和考试倒计时。
        </Empty>
      </div>
    );
  }

  const todayTasks = data.upcoming_tasks.filter((task) => task.scheduled_date === data.today);
  // The task list is cut at 15, and a pile of late tasks can fill it. The backend counts them all.
  const todayCount = data.today_tasks_count ?? todayTasks.length;
  const minutes = data.today_tasks_minutes ?? todayTasks.reduce((sum, task) => sum + task.estimated_minutes, 0);
  const lateCount = data.overdue_tasks_count ?? data.upcoming_tasks.filter((task) => task.scheduled_date < data.today).length;
  const activeCount = data.courses_overview.reduce((sum, course) => sum + course.active_error_count, 0);
  const exam = data.courses_overview
    .filter((course) => course.days_to_exam !== null && course.days_to_exam >= 0)
    .sort((a, b) => a.days_to_exam! - b.days_to_exam!)[0];
  const day = parseDay(data.today);
  const plan = [
    data.due_errors.length ? `${data.due_errors.length} 道错题等你复习` : '今天没有到期的错题',
    data.due_flashcards_count > 0 && `${data.due_flashcards_count} 张闪卡到期`,
    todayCount ? `排了 ${todayCount} 项任务，约 ${minutes} 分钟` : data.today_total_tasks_count ? '排的任务都做完了' : '没有排任务',
  ].filter(Boolean).join('，');

  return (
    <div className="space-y-8">
      {/* Phones put the next action right under the date, ahead of the score box. */}
      <header className="sheet grid xl:grid-cols-[minmax(0,1fr)_auto]">
        <div className="px-5 py-5 sm:px-7 sm:py-6">
          <h1 className="flex flex-wrap items-baseline gap-x-4 font-title leading-tight font-bold">
            <span className="text-[34px] sm:text-[42px]">{day.getMonth() + 1} 月 {day.getDate()} 日</span>
            <span className="marker px-1 text-[21px] sm:text-2xl">{weekday(data.today)}</span>
          </h1>
          <p className="mt-1.5 text-pretty text-muted">
            {plan}
            {lateCount ? `，另有 ${lateCount} 项任务拖到了今天。` : '。'}
          </p>
          <Button
            className="mt-4"
            icon={<ClipboardList size={16} />}
            onClick={() => setLoggingToday(true)}
          >
            {loggedToday ? '今日已记 · 再补一笔' : '结束今日学习 · 写记录'}
          </Button>
        </div>
        <dl className="score-box grid-cols-2 border-t border-line max-xl:order-last sm:grid-cols-5 xl:grid-cols-[repeat(5,7.25rem)] xl:border-t-0 xl:border-l">
          <Stat size="lg" label="到期错题" value={`${data.due_errors.length} 题`} circled={data.due_errors.length > 0} />
          <div className="group relative grid transition-colors hover:!bg-well">
            <Stat size="lg" label="到期闪卡" value={`${data.due_flashcards_count} 张`} circled={!data.due_errors.length && data.due_flashcards_count > 0} />
            <a href={href('flashcards', null, data.due_flashcards_count ? { mode: 'due' } : {})} className="absolute inset-0 outline-offset-[-2px]" aria-label={data.due_flashcards_count ? `去翻今天到期的 ${data.due_flashcards_count} 张闪卡` : '打开记忆闪卡'}>
              <ArrowRight size={14} className="absolute top-2.5 right-2.5 text-faint transition group-hover:translate-x-0.5 group-hover:text-pen" aria-hidden />
            </a>
          </div>
          <Stat size="lg" label="今日任务" value={`${minutes} 分钟`} />
          <Stat size="lg" label="活跃错题" value={`${activeCount} 题`} />
          <div className="grid max-sm:col-span-2">
            <Stat size="lg" label={exam ? `距${exam.subject}考试` : '最近考试'} value={exam ? `${exam.days_to_exam} 天` : '未安排'} />
          </div>
        </dl>
        {data.next_action && <NextUp queue={data.action_queue?.length ? data.action_queue : [data.next_action]} />}
      </header>

      {data.is_sunday && (
        <Notice
          tone="warn"
          title="周日复盘"
          action={
            <Button
              size="sm"
              icon={<Sparkles size={15} />}
              onClick={() => setPreset({ kind: 'review', topic: '本周知识复盘与错题回顾', courseId: data.courses_overview.find((course) => course.mode === 'self_study')?.id })}
            >
              生成本周复习讲义
            </Button>
          }
        >
          {data.weekly_review_prompt ?? '花十分钟翻一遍本周的错题，再把下周的任务排好。'}
        </Notice>
      )}

      {/* Phones follow the source order. On wide screens progress moves up under the queue. */}
      <div className="grid items-start gap-8 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] xl:grid-rows-[auto_1fr]">
        <DueQueue
          items={data.due_errors}
          today={data.today}
          onReviewed={(id) => {
            dash.setData((current) => current && { ...current, due_errors: current.due_errors.filter((item) => item.id !== id) });
            refresh();
          }}
        />
        <div className="space-y-8 xl:col-start-2 xl:row-span-2 xl:row-start-1">
          <Alerts data={data} onGenerate={setPreset} />
          <Upcoming tasks={data.upcoming_tasks} today={data.today} onChanged={refresh} />
          <section>
            <SectionTitle
              aside={
                <span className="flex items-center gap-4 font-medium text-pen">
                  <button type="button" onClick={() => setLoggingToday(true)} className="font-medium underline-offset-4 hover:underline">
                    写记录
                  </button>
                  <a className="underline-offset-4 hover:underline" href="#/logs">全部记录</a>
                </span>
              }
            >
              近期学习记录
            </SectionTitle>
            <div className="sheet">
              {!recentLogs.data ? (
                <Loading rows={2} />
              ) : recentLogs.data.length === 0 ? (
                <Empty
                  title="每天结束记一笔，AI 越教越懂你"
                  action={
                    <Button size="sm" variant="primary" icon={<ClipboardList size={14} />} onClick={() => setLoggingToday(true)}>
                      生成今日学习记录
                    </Button>
                  }
                >
                  自动汇总今日讲义、导学卡点和错题复习，作为后续 AI 生成讲义与排计划的直接参考。
                </Empty>
              ) : (
                <ul className="divide-y divide-line">
                  {recentLogs.data.map((log) => (
                    <li key={log.id} className="flex gap-3 px-4 py-3.5">
                      <span className="w-11 shrink-0 font-num text-[15px] leading-snug font-bold text-pen">{shortDay(log.log_date)}</span>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm leading-snug font-semibold">{log.title}</p>
                        <p className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] text-muted">
                          <span>{log.course_title ?? '全学科综合'}</span>
                          {log.study_minutes > 0 && <span>{log.study_minutes} 分钟</span>}
                          {log.mood_tag && <Tag tone="ok">{log.mood_tag}</Tag>}
                        </p>
                        {log.next_focus && (
                          <Markdown inline className="mt-1 line-clamp-2 text-[13px] !leading-relaxed text-muted">{oneLine(`下次参考：${log.next_focus}`)}</Markdown>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>
        </div>
        <div className="space-y-8">
          <section>
            <SectionTitle aside={<a className="font-medium text-pen underline-offset-4 hover:underline" href="#/courses">管理课程</a>}>课程进度</SectionTitle>
            <ul className="sheet divide-y divide-line">
              {data.courses_overview.map((course) => <CourseRow key={course.id} course={course} />)}
            </ul>
          </section>
          <section>
            <SectionTitle aside="按时复习时的预计题数">未来两周复习量</SectionTitle>
            <div className="sheet p-5 sm:px-6">{active.data ? <Forecast items={active.data} today={data.today} /> : <Loading rows={2} />}</div>
          </section>
        </div>
      </div>

      {preset && <GenerateHandout preset={preset} onClose={() => setPreset(null)} />}
      {loggingToday && (
        <StudyLogModal
          defaultDate={data.today}
          onClose={() => setLoggingToday(false)}
          onSaved={() => void recentLogs.reload()}
        />
      )}
    </div>
  );
}

const actionKey = (action: NextAction) => `${action.kind}|${action.route}`;

/** The one thing to do now, already chosen. The runners-up are a click away and swap places with it. */
function NextUp({ queue }: { queue: NextAction[] }) {
  const [picked, setPicked] = useState<string | null>(null);
  const current = queue.find((action) => actionKey(action) === picked) ?? queue[0];
  const others = queue.filter((action) => action !== current);
  return (
    <section aria-label="今日下一项" className="border-t border-line bg-pen-soft/35 xl:col-span-2">
      <div key={actionKey(current)} className="flex flex-wrap items-center gap-x-8 gap-y-4 px-5 py-5 sm:px-7" style={{ animation: 'appear 0.2s ease-out' }}>
        <div className="min-w-0 flex-1 basis-72">
          <p className="flex flex-wrap items-center gap-2 text-[13px] text-muted">
            <span className="font-title text-[15px] font-bold text-ink">{current === queue[0] ? '今日下一项' : '改做这一项'}</span>
            <Tag tone={current.urgency === 'high' ? 'bad' : current.urgency === 'normal' ? 'pen' : 'plain'}>{current.badge}</Tag>
            {current.course_title && <span className="min-w-0 truncate">{current.course_title}</span>}
          </p>
          <h2 className="mt-2 font-title text-[22px] leading-snug font-bold break-words sm:text-[25px]">{current.title}</h2>
          <p className="mt-1 text-sm text-pretty text-muted">{current.reason}</p>
        </div>
        <div className="flex items-center gap-4 max-sm:w-full">
          <span className="flex shrink-0 items-center gap-1.5 text-[13px] text-muted">
            <Clock size={15} aria-hidden />
            约 <span className="font-num text-[22px] leading-none font-bold text-ink">{current.estimated_minutes}</span> 分钟
          </span>
          <LinkButton variant="primary" href={current.route} className="!min-h-12 !px-6 !text-base !font-semibold max-sm:flex-1">
            {current.cta_label}
            <ArrowRight size={18} />
          </LinkButton>
        </div>
      </div>
      {others.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-1 gap-y-1 border-t border-line px-3 py-2 text-[13px] sm:px-5">
          <span className="px-2 text-muted">或者先做</span>
          {others.map((action) => (
            <button
              key={actionKey(action)}
              type="button"
              title={action.reason}
              onClick={() => setPicked(actionKey(action))}
              className="flex min-h-8 max-w-full min-w-0 items-center gap-2 rounded-ctl px-2 text-left transition-colors hover:bg-sheet pointer-coarse:min-h-11"
            >
              <span className="shrink-0 text-muted">{action.badge}</span>
              <span className="min-w-0 truncate font-medium text-pen">{action.title}</span>
              <span className="shrink-0 text-faint">{action.estimated_minutes} 分钟</span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

function DueQueue({ items, today, onReviewed }: { items: ErrorItem[]; today: string; onReviewed: (id: string) => void }) {
  const [picked, setPicked] = useState<string | null>(null);
  const current = items.find((item) => item.id === picked) ?? items[0];
  const rest = items.filter((item) => item !== current);

  return (
    <section>
      <SectionTitle aside={items.length > 0 && `还剩 ${items.length} 道`}>今日复习</SectionTitle>
      {!current ? (
        <div className="sheet">
          <Empty title="今天的错题都复习完了" action={<LinkButton href="#/errors">翻翻错题本</LinkButton>}>
            下一批会在到期当天自动出现在这里。
          </Empty>
        </div>
      ) : (
        <div className="sheet">
          <article key={current.id} className="p-5 sm:px-6" style={{ animation: 'appear 0.2s ease-out' }}>
            <div className="mb-3 flex flex-wrap items-center gap-2 text-[13px] text-muted">
              <a href={href('errors', current.id)} className="font-num text-lg leading-none font-bold text-pen underline-offset-4 hover:underline">{current.code}</a>
              <span>{current.course_title}</span>
              <Tag>{current.error_type}</Tag>
              {(current.overdue_days ?? 0) > 0 && <Tag tone="bad">逾期 {current.overdue_days} 天</Tag>}
            </div>
            <Markdown className="text-base">{current.question_md}</Markdown>
            <Fold label="错因与正确思路" hint="先在纸上写出第一步" className="mt-4 mb-4">
              <Solution item={current} />
            </Fold>
            <ReviewButtons
              item={current}
              onReviewed={() => {
                setPicked(null);
                onReviewed(current.id);
              }}
            />
          </article>
          {rest.length > 0 && (
            <ul className="divide-y divide-line border-t border-line">
              {rest.map((item) => (
                <li key={item.id}>
                  <button type="button" onClick={() => setPicked(item.id)} className="flex min-h-11 w-full items-center gap-3 px-5 py-2 text-left text-sm transition-colors hover:bg-well sm:px-6">
                    <span className="font-num font-bold text-pen">{item.code}</span>
                    <span className="min-w-0 flex-1 truncate">{item.error_type}<span className="text-faint">　{item.course_title}</span></span>
                    <span className="shrink-0 text-[13px] text-muted">{dueText(item.next_review_date, today)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}

function Alerts({ data, onGenerate }: { data: Dashboard; onGenerate: (preset: HandoutPreset) => void }) {
  const { high_frequency_alerts: frequent, careless_habit_alerts: habits, chapter_check_suggestions: checks } = data;
  if (!frequent.length && !habits.length && !checks.length) return null;
  return (
    <section>
      <SectionTitle>值得留意</SectionTitle>
      <ul className="sheet divide-y divide-line">
        {frequent.map((alert) => (
          <Alert
            key={`f-${alert.course_id}-${alert.error_type}`}
            tag={<Tag tone="bad">同类错 {alert.count} 道</Tag>}
            title={alert.error_type}
            course={alert.course_title}
            action={
              <Button size="sm" variant="ghost" className="!text-pen" icon={<Sparkles size={14} />} onClick={() => onGenerate({ courseId: alert.course_id, kind: 'special', topic: `${alert.error_type}专项突破`, extra: `我在「${alert.error_type}」上已经错了 ${alert.count} 道，请从最容易卡住的第一步讲起。` })}>
                专项讲义
              </Button>
            }
          />
        ))}
        {habits.map((alert) => (
          <Alert
            key={`h-${alert.course_id}-${alert.habit_label}`}
            tag={<Tag tone="warn">粗心 {alert.count} 次</Tag>}
            title={alert.habit_label}
            course={alert.course_title}
            action={<LinkButton size="sm" variant="ghost" className="!text-pen" href={href('errors', null, { tab: 'careless', course: alert.course_id })}>查看记录</LinkButton>}
          />
        ))}
        {checks.map((check) => (
          <Alert
            key={`c-${check.chapter_id}`}
            tag={<Tag tone={check.status === 'mastered' ? 'ok' : 'warn'}>{check.status === 'mastered' ? '已学完未验收' : '待巩固'}</Tag>}
            title={check.chapter_title}
            course={check.course_title}
            action={
              <Button size="sm" variant="ghost" className="!text-pen" icon={<FilePlus2 size={14} />} onClick={() => onGenerate({ courseId: check.course_id, chapterId: check.chapter_id, kind: 'chapter_check', topic: `${check.chapter_title}章节验收` })}>
                验收卷
              </Button>
            }
          />
        ))}
      </ul>
    </section>
  );
}

function Alert({ tag, title, course, action }: { tag: React.ReactNode; title: string; course: string; action: React.ReactNode }) {
  return (
    <li className="flex items-center gap-2 py-3 pr-2 pl-4">
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm leading-snug font-semibold">{title}{tag}</p>
        <p className="mt-0.5 truncate text-[13px] text-muted">{course}</p>
      </div>
      {action}
    </li>
  );
}

function Upcoming({ tasks, today, onChanged }: { tasks: Task[]; today: string; onChanged: () => void }) {
  const { toast, fail } = useFeedback();
  const [busy, setBusy] = useState<string | null>(null);
  const update = async (task: Task, status: TaskStatus) => {
    setBusy(task.id);
    try {
      await api.patch(`/tasks/${task.id}`, { status });
      toast({
        title: status === 'completed' ? '完成一项' : `已改为${TASK_STATUS[status]}`,
        body: task.topic,
        action: status === 'completed' ? { label: '撤销', onClick: () => void update(task, task.status) } : undefined,
      });
      onChanged();
    } catch (error) {
      fail(error);
    } finally {
      setBusy(null);
    }
  };

  return (
    <section>
      <SectionTitle>近期任务</SectionTitle>
      {!tasks.length ? (
        <div className="sheet">
          <Empty title="没有待办任务" action={<LinkButton href="#/courses">去排计划</LinkButton>}>可以在课程页手动添加，或让 AI 按考期倒排。</Empty>
        </div>
      ) : (
        <ul className="sheet divide-y divide-line">
          {tasks.map((task) => (
            <li key={task.id} className="flex items-start gap-3 px-4 py-3">
              <button
                type="button"
                aria-label={`完成：${task.topic}`}
                title="标记完成"
                disabled={busy === task.id}
                onClick={() => update(task, 'completed')}
                className="group -m-2 p-2 pointer-coarse:-m-3 pointer-coarse:p-3"
              >
                <span className="mt-0.5 flex size-5 items-center justify-center rounded-chip border border-line-strong text-transparent group-hover:border-ok group-hover:text-ok">
                  {busy === task.id ? <span className="spinner text-pen" /> : <Check size={14} strokeWidth={3} />}
                </span>
              </button>
              <div className="min-w-0 flex-1">
                <p className="text-sm leading-snug font-semibold">
                  {task.topic}
                  {task.status === 'in_progress' && <Tag tone="pen" className="ml-2">进行中</Tag>}
                  {task.is_sprint_task && <Tag tone="warn" className="ml-2">冲刺</Tag>}
                </p>
                <p className="mt-0.5 text-[13px] text-muted">
                  <span className={cx(task.scheduled_date < today && 'font-semibold text-mark')}>{relativeDay(task.scheduled_date, today)}</span>
                  {`　${task.estimated_minutes} 分钟　${task.course_title}`}
                </p>
              </div>
              <a
                href={task.handout_id ? href('handouts', task.handout_id) : href('courses', task.course_id)}
                className="inline-flex min-h-8 shrink-0 items-center gap-0.5 text-[13px] font-medium text-pen underline-offset-4 hover:underline pointer-coarse:min-h-11"
              >
                {task.handout_id ? '讲义' : '计划'}
                <ArrowRight size={14} />
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function CourseRow({ course }: { course: CourseOverview }) {
  const { total_chapters: total, mastered_chapters: mastered, in_progress_chapters: learning } = course;
  return (
    <li>
      <button type="button" onClick={() => navigate(href('courses', course.id))} className="block w-full px-5 py-4.5 text-left transition-colors hover:bg-well sm:px-6">
        <span className="flex items-baseline gap-3">
          <span className="min-w-0 flex-1 leading-snug font-semibold">
            {course.title}
            {course.sprint_active && <Tag tone="warn" className="ml-2">冲刺中</Tag>}
          </span>
          <span className="font-num text-[22px] leading-none font-bold">{Math.round(course.progress_percent)}%</span>
        </span>
        {total > 0 && (
          <span className="mt-3 flex gap-0.5" aria-hidden>
            {Array.from({ length: total }, (_, index) => (
              <span
                key={index}
                className={cx('h-2 flex-1 first:rounded-l-full last:rounded-r-full', index < mastered ? 'bg-pen' : index < mastered + learning ? 'bg-pen/45' : 'bg-line')}
              />
            ))}
          </span>
        )}
        <span className="mt-2 flex flex-wrap justify-between gap-x-4 gap-y-0.5 text-[13px] text-muted">
          <span>
            {total ? `${total} 章中已掌握 ${mastered} 章，正在学 ${learning} 章` : '还没有章节'}
            {course.active_error_count > 0 && `，${course.active_error_count} 道活跃错题`}
          </span>
          {course.days_to_exam !== null && (
            <span>{course.days_to_exam > 0 ? `距考试 ${course.days_to_exam} 天` : course.days_to_exam === 0 ? '今天考试' : '考试已结束'}</span>
          )}
        </span>
      </button>
    </li>
  );
}

const DAYS = 14;

function Forecast({ items, today }: { items: ErrorItem[]; today: string }) {
  const [focus, setFocus] = useState<number | null>(null);
  const counts = useMemo(() => {
    const totals = Array<number>(DAYS).fill(0);
    for (const item of items) {
      // Everything overdue lands on today, once per question.
      const days = new Set(item.ebbinghaus_schedule.filter((node) => !node.result).map((node) => Math.max(0, dayDiff(today, node.due_date))));
      days.forEach((offset) => offset < DAYS && totals[offset]++);
    }
    return totals;
  }, [items, today]);
  const peak = Math.max(...counts);
  if (!peak) return <p className="py-6 text-center text-sm text-muted">未来两周没有排定的复习。</p>;
  const peakAt = counts.indexOf(peak);
  const shown = focus ?? peakAt;

  return (
    <figure>
      <figcaption className="mb-2 text-sm">
        <span className="font-semibold">{shortDay(addDays(today, shown))} {weekday(addDays(today, shown))}</span>
        <span className="text-muted">　{counts[shown]} 道{focus === null && '，两周内最多的一天'}</span>
      </figcaption>
      <div className="flex h-28 items-end border-b border-line-strong" onMouseLeave={() => setFocus(null)}>
        {counts.map((count, index) => (
          <button
            key={index}
            type="button"
            aria-label={`${shortDay(addDays(today, index))}，${count} 道`}
            onMouseEnter={() => setFocus(index)}
            onFocus={() => setFocus(index)}
            onBlur={() => setFocus(null)}
            onClick={() => setFocus(index)}
            className="flex h-full flex-1 cursor-default flex-col items-center justify-end px-px outline-offset-[-2px]"
          >
            {(index === shown) && count > 0 && <span className="font-num text-sm leading-tight" aria-hidden>{count}</span>}
            <span
              className={cx('w-full max-w-5 rounded-t-[4px] bg-pen transition-opacity', index !== shown && 'opacity-55')}
              style={{ height: count ? `${Math.max(6, (count / peak) * 80)}%` : 0 }}
            />
          </button>
        ))}
      </div>
      <div className="mt-1 flex text-center text-[11px] text-faint" aria-hidden>
        {counts.map((_, index) => (
          <span key={index} className={cx('flex-1 whitespace-nowrap', index === 0 && 'font-semibold text-ink')}>
            {index === 0 ? '今' : index % 3 === 0 ? shortDay(addDays(today, index)) : ''}
          </span>
        ))}
      </div>
    </figure>
  );
}
