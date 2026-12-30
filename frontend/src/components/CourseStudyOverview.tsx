import {
  Activity, ArrowRight, BookOpen, ChevronDown, ChevronUp, CircleHelp, ClipboardList, FilePlus2, RefreshCw, Sparkles,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { cx, shortDay, weekday } from '../lib/format';
import { useLoad } from '../lib/hooks';
import { oneLine } from '../lib/markdown';
import { href } from '../lib/router';
import type { AllCoursesOverview, CourseStudyOverview, StudyMilestone, StudyTimelinePoint } from '../lib/types';
import type { HandoutPreset } from './GenerateHandout';
import { Markdown } from './Markdown';
import { NextFocus, PointList } from './StudyNotes';
import { Button, IconButton, Loading, LoadError, SectionTitle, Stat, Tag } from './ui';

function formatHours(minutes: number): string {
  if (!minutes) return '0 分钟';
  if (minutes < 60) return `${minutes} 分钟`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} 小时 ${m} 分` : `${h} 小时`;
}

function formatClock(iso: string): string {
  const idx = iso.indexOf('T');
  return idx >= 0 ? iso.slice(idx + 1, idx + 9) : iso;
}

function milestoneHref(item: StudyMilestone): string | null {
  if (item.kind === 'handout') return href('handouts', item.id);
  if (item.kind === 'socratic') return href('socratic', item.id);
  if (item.kind === 'exam_review') return href('exam', item.id);
  if (item.kind === 'error') return href('errors', item.id);
  return '#/logs';
}

function useLiveRefresh(reload: () => void, refreshKey?: number | string) {
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (refreshKey !== undefined) void reload();
  }, [refreshKey, reload]);

  useEffect(() => {
    const onFocus = () => void reload();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void reload();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [reload]);
}

function TimelineBars({ points }: { points: StudyTimelinePoint[] }) {
  const [focus, setFocus] = useState<number | null>(null);
  const maxVal = Math.max(...points.map((p) => p.minutes), 1);
  const activeCount = points.filter((p) => p.minutes > 0 || p.activity_count > 0).length;
  const shown = focus ?? points.length - 1;
  const current = points[shown];

  return (
    <figure>
      <figcaption className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-[13px]">
        <span>
          <span className="text-sm font-semibold text-ink">近 14 天学习节奏</span>
          <span className="ml-2 text-muted">活跃 {activeCount} / 14 天</span>
        </span>
        {current && (
          <span className="text-muted">
            <span className="font-medium text-ink">{shortDay(current.date)} {weekday(current.date)}</span>
            {' · '}
            {current.minutes > 0 ? `记录 ${current.minutes} 分钟` : '无记录时长'}
            {current.activity_count > 0 ? ` · ${current.activity_count} 次学习操作` : ''}
          </span>
        )}
      </figcaption>
      <div className="flex h-24 items-end border-b border-line-strong" onMouseLeave={() => setFocus(null)}>
        {points.map((pt, idx) => {
          const hasMinutes = pt.minutes > 0;
          const hasActivity = pt.activity_count > 0;
          const selected = idx === shown;
          return (
            <button
              key={pt.date}
              type="button"
              aria-label={`${shortDay(pt.date)}，${pt.minutes} 分钟，${pt.activity_count} 次活动`}
              onMouseEnter={() => setFocus(idx)}
              onFocus={() => setFocus(idx)}
              onClick={() => setFocus(idx)}
              className={cx('flex h-full flex-1 cursor-default flex-col items-center justify-end rounded-t-chip px-0.5 outline-offset-[-2px] transition-colors', selected && 'bg-well')}
            >
              {hasMinutes ? (
                <span
                  className={cx('w-full max-w-5 rounded-t-[4px] bg-pen transition-opacity', !selected && 'opacity-55')}
                  style={{ height: `${Math.max(6, Math.round((pt.minutes / maxVal) * 92))}%` }}
                />
              ) : hasActivity ? (
                <span className="mb-1.5 size-2.5 rounded-full border-2 border-pen" />
              ) : null}
            </button>
          );
        })}
      </div>
      <div className="mt-1 flex text-center text-[11px] text-faint" aria-hidden>
        {points.map((pt, idx) => (
          <span key={pt.date} className={cx('flex-1 whitespace-nowrap', idx === points.length - 1 && 'font-semibold text-ink')}>
            {idx === points.length - 1 ? '今' : idx % 3 === 0 ? shortDay(pt.date) : ''}
          </span>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-3 w-2 rounded-t-[2px] bg-pen" aria-hidden />
          记录的学习时长
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2.5 rounded-full border-2 border-pen" aria-hidden />
          有学习操作，没记时长
        </span>
      </div>
    </figure>
  );
}

export function CourseStudyOverviewPanel({
  courseId,
  refreshKey,
  onWriteLog,
  onGenerateHandout,
  compactHeader = false,
}: {
  courseId: string;
  refreshKey?: number | string;
  onWriteLog?: () => void;
  onGenerateHandout?: (preset: HandoutPreset) => void;
  compactHeader?: boolean;
}) {
  const { data, error, reload } = useLoad(`study-overview:${courseId}`, () =>
    api.get<CourseStudyOverview>(`/courses/${courseId}/study-overview`),
  );
  const [showMilestones, setShowMilestones] = useState(false);
  const [collapsed, setCollapsed] = useState(false);

  useLiveRefresh(reload, refreshKey);

  if (!data) {
    return error ? (
      <LoadError message={error} onRetry={reload} />
    ) : (
      <div className="sheet"><Loading rows={3} /></div>
    );
  }

  const { stats, knowledge_snapshot: snap, recent_14d_timeline: timeline, recent_milestones: milestones } = data;
  const topWeak = snap.persistent_weak_points[0]?.point ?? snap.top_error_types.find((e) => e.active > 0)?.error_type;

  return (
    <section>
      <SectionTitle
        aside={
          <span className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs text-muted" title="每次操作或切回页面自动实时计算">
              <span className="size-2 rounded-full bg-ok" aria-hidden />
              实时总览 · {formatClock(data.generated_at)}
            </span>
            <IconButton label="刷新总览" className="!size-8" onClick={() => void reload()}>
              <RefreshCw size={14} />
            </IconButton>
            {onWriteLog && (
              <Button size="sm" icon={<ClipboardList size={14} />} onClick={onWriteLog}>
                记一笔
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              aria-expanded={!collapsed}
              icon={collapsed ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
              onClick={() => setCollapsed((v) => !v)}
            >
              {collapsed ? '展开' : '收起'}
            </Button>
          </span>
        }
      >
        {compactHeader ? '学科学习记录总览' : `${data.course_title} · 学科学习记录总览`}
      </SectionTitle>

      <div className="sheet">
        {/* Core real-time stats strip */}
        <dl className={cx('score-box grid-cols-2 sm:grid-cols-3 lg:grid-cols-6', !collapsed && 'border-b border-line')}>
          <Stat label="章节掌握" value={`${Math.round(stats.progress_percent)}%`} sub={`${stats.mastered_chapters}/${stats.total_chapters} 章`} />
          <Stat label="累计记录投入" value={formatHours(stats.total_study_minutes)} sub={`${stats.logged_days} 天 · 连续 ${stats.current_streak_days} 天`} />
          <Stat label="讲义与批改" value={`${stats.graded_handouts}/${stats.total_handouts}`} sub="已批改 / 总讲义" />
          <Stat label="苏格拉底导学" value={`${stats.socratic_count} 题`} sub={stats.exam_review_count ? `试卷复盘 ${stats.exam_review_count} 次` : '已纳入 AI 记忆'} />
          <Stat
            label="错题闭环"
            value={`${stats.archived_errors}/${stats.total_errors}`}
            sub={stats.active_errors ? `活跃 ${stats.active_errors} 道` : '暂无活跃错题'}
            alert={stats.due_errors_today > 0}
          />
          <Stat label="计划任务" value={`${stats.completed_tasks}/${stats.total_tasks}`} sub={stats.pending_tasks ? `待完成 ${stats.pending_tasks} 项` : '已清空'} />
        </dl>

        {!collapsed && (
          <div className="space-y-6 p-5 sm:p-6">
            {/* 14-day rhythm */}
            <TimelineBars points={timeline} />

            {/* Knowledge mastery vs weak points */}
            <div className="grid gap-4 lg:grid-cols-2">
              <PointList
                tone="ok"
                title="累计已掌握清单"
                points={snap.mastered_points}
                empty="完成章节掌握打卡或在每日学习记录中标出已掌握要点，会自动沉淀到这里。"
                aside={<span className="text-xs text-muted">{snap.mastered_points.length} 项</span>}
              />

              <PointList
                tone="bad"
                title="持续薄弱卡点与高频错因"
                empty="目前没有待攻克的持续卡点或活跃错因，继续保持。"
                points={snap.persistent_weak_points.slice(0, 6).map((item) => (
                  <>
                    <Markdown inline className="!inline !leading-normal">{item.point}</Markdown>
                    {item.mentions > 1 && <Tag tone="bad" className="ml-1.5 !bg-sheet">提及 {item.mentions} 次</Tag>}
                  </>
                ))}
                aside={
                  onGenerateHandout && topWeak && (
                    <button
                      type="button"
                      onClick={() =>
                        onGenerateHandout({
                          courseId,
                          kind: 'special',
                          topic: `${topWeak.slice(0, 22)}专项突破`,
                          extra: `根据学科学习记录总览，我在「${topWeak}」上反复卡壳，请写一篇聚焦单节的针对性补漏讲义。`,
                        })
                      }
                      className="inline-flex items-center gap-1 text-[13px] font-medium text-pen underline-offset-4 hover:underline"
                    >
                      <Sparkles size={13} />
                      针对写专项讲义
                    </button>
                  )
                }
              >
                {(snap.top_error_types.length > 0 || snap.persistent_weak_points.length > 0) && (
                  <div className="space-y-2.5">
                    {snap.top_error_types.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-3">
                        {snap.top_error_types.map((et) => (
                          <Tag key={et.error_type} tone={et.active > 0 ? 'warn' : 'ok'}>
                            {et.error_type} · 活跃 {et.active} / 攻克 {et.archived}
                          </Tag>
                        ))}
                      </div>
                    )}
                    {snap.frequent_careless_habits.length > 0 && (
                      <p className="text-[13px] text-muted">
                        常见粗心提醒：{snap.frequent_careless_habits.map((h) => `${h.habit}（${h.count} 次）`).join('、')}
                      </p>
                    )}
                  </div>
                )}
              </PointList>
            </div>

            {/* Latest AI next focus */}
            {snap.latest_next_focus && (
              <NextFocus
                label={`最新学习衔接建议（来自 ${snap.latest_next_focus.log_date}《${snap.latest_next_focus.log_title}》）`}
                action={onGenerateHandout && (
                  <Button
                    size="sm"
                    variant="primary"
                    icon={<FilePlus2 size={14} />}
                    onClick={() =>
                      onGenerateHandout({
                        courseId,
                        topic: '',
                        extra: `承接 ${snap.latest_next_focus!.log_date} 学科学习记录建议：${snap.latest_next_focus!.text}`,
                      })
                    }
                  >
                    按此写下一篇讲义
                  </Button>
                )}
              >
                {snap.latest_next_focus.text}
              </NextFocus>
            )}

            {/* Cross-module live recent milestones */}
            <div className="-mb-2 border-t border-line pt-2">
              <button
                type="button"
                aria-expanded={showMilestones}
                onClick={() => setShowMilestones((v) => !v)}
                className="flex min-h-9 w-full items-center justify-between gap-3 text-left text-[13px] font-semibold text-muted hover:text-ink pointer-coarse:min-h-11"
              >
                <span className="inline-flex items-center gap-2">
                  <Activity size={15} className="shrink-0 text-pen" />
                  跨模块实时学习动态（最近 {milestones.length} 条：记录 / 讲义 / 导学 / 错题 / 复盘）
                </span>
                {showMilestones ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
              </button>
              {showMilestones && (
                milestones.length === 0 ? (
                  <p className="mt-1 mb-2 text-[13px] text-muted">这门课还没有学习动态。</p>
                ) : (
                  <ul className="mb-2 divide-y divide-line">
                    {milestones.map((m) => {
                      const link = milestoneHref(m);
                      return (
                        <li key={`${m.kind}-${m.id}`} className="flex items-center gap-3 py-2.5 text-sm">
                          <span className="w-11 shrink-0 font-num text-[15px] font-bold text-muted">{shortDay(m.date)}</span>
                          <span className="w-18 shrink-0">
                            <Tag tone={m.kind === 'study_log' ? 'pen' : m.kind === 'error' ? 'warn' : 'plain'}>{m.badge}</Tag>
                          </span>
                          <div className="min-w-0 flex-1">
                            {link ? (
                              <a href={link} className="block truncate font-medium text-ink hover:text-pen hover:underline">
                                <Markdown inline className="truncate leading-normal">{m.title}</Markdown>
                              </a>
                            ) : (
                              <p className="truncate font-medium text-ink">{m.title}</p>
                            )}
                            {m.detail && <p className="truncate text-xs text-muted">{m.detail}</p>}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

export function AllCoursesOverviewPanel({
  refreshKey,
  onSelectCourse,
}: {
  refreshKey?: number | string;
  onSelectCourse: (courseId: string) => void;
}) {
  const { data, error, reload } = useLoad('study-overview:all', () =>
    api.get<AllCoursesOverview>('/study-logs/overview'),
  );

  useLiveRefresh(reload, refreshKey);

  if (!data) {
    return error ? (
      <LoadError message={error} onRetry={reload} />
    ) : (
      <div className="sheet"><Loading rows={3} /></div>
    );
  }

  const { totals, courses } = data;
  return (
    <section className="space-y-4">
      <SectionTitle
        aside={
          <span className="inline-flex items-center gap-2 text-xs text-muted">
            <span className="size-2 rounded-full bg-ok" aria-hidden />
            全学科实时总览 · {formatClock(data.generated_at)}
            <IconButton label="刷新全学科总览" className="!size-8" onClick={() => void reload()}>
              <RefreshCw size={14} />
            </IconButton>
          </span>
        }
      >
        学科学习记录总览
      </SectionTitle>

      <dl className="sheet score-box grid-cols-2 sm:grid-cols-4">
        <Stat label="累计学习投入" value={formatHours(totals.total_study_minutes)} sub={`${totals.logged_days} 天 · 连续 ${totals.current_streak_days} 天`} />
        <Stat label="每日学习记录" value={`${totals.total_study_logs} 条`} sub={`覆盖 ${totals.course_count} 门学科`} />
        <Stat label="讲义与导学" value={`${totals.total_handouts} 篇`} sub={`苏格拉底导学 ${totals.total_socratic} 题`} />
        <Stat label="错题攻克进度" value={`${totals.total_archived_errors} 题`} sub={`当前活跃 ${totals.total_active_errors} 题`} />
      </dl>

      {courses.length > 0 && (
        <div className="grid gap-4 md:grid-cols-2">
          {courses.map((course) => {
            const { stats, knowledge_snapshot: snap } = course;
            const highlight = snap.latest_next_focus?.text
              ?? snap.persistent_weak_points[0]?.point
              ?? (stats.last_study_date ? `最近记录于 ${course.stats.last_study_date}` : '尚未写入本课每日学习记录');
            return (
              <button
                key={course.course_id}
                type="button"
                onClick={() => onSelectCourse(course.course_id)}
                className="sheet group flex w-full flex-col p-5 text-left transition-colors hover:border-pen"
              >
                <div className="flex w-full items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="truncate font-title text-[17px] leading-snug font-bold group-hover:text-pen">
                      {course.course_title}
                    </h3>
                    <p className="mt-1 text-[13px] text-muted">
                      {course.level} · 累计 {formatHours(stats.total_study_minutes)} · {stats.total_study_logs} 条记录
                    </p>
                  </div>
                  <span className="inline-flex shrink-0 items-center gap-0.5 pt-0.5 text-[13px] font-medium text-pen">
                    展开档案
                    <ArrowRight size={14} className="transition-transform group-hover:translate-x-0.5" />
                  </span>
                </div>

                {/* Progress bar */}
                <div className="mt-4 flex w-full items-center gap-3">
                  <div className="h-2 flex-1 overflow-hidden rounded-full bg-line">
                    <div
                      className="h-full rounded-full bg-pen transition-all"
                      style={{ width: `${Math.min(100, Math.round(stats.progress_percent))}%` }}
                    />
                  </div>
                  <span className="font-num text-lg leading-none font-bold">{Math.round(stats.progress_percent)}%</span>
                </div>

                <div className="mt-3 flex flex-wrap gap-1.5 text-xs">
                  <Tag tone="plain">
                    <BookOpen size={11} />
                    讲义 {stats.total_handouts}
                  </Tag>
                  <Tag tone="plain">
                    <CircleHelp size={11} />
                    导学 {stats.socratic_count}
                  </Tag>
                  <Tag tone={stats.active_errors > 0 ? 'warn' : 'ok'}>
                    错题 活跃 {stats.active_errors} / 攻克 {stats.archived_errors}
                  </Tag>
                </div>

                <Markdown inline className="mt-3 line-clamp-2 text-[13px] !leading-relaxed text-muted">
                  {oneLine(snap.latest_next_focus ? `下次参考：${highlight}` : snap.persistent_weak_points.length ? `重点卡点：${highlight}` : highlight)}
                </Markdown>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
