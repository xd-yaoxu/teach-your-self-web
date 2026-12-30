import { Clock, FilePlus2, Pencil, Plus, Sparkles, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useAppData } from '../app/data';
import { useFeedback } from '../app/feedback';
import { AllCoursesOverviewPanel, CourseStudyOverviewPanel } from '../components/CourseStudyOverview';
import { GenerateHandout, type HandoutPreset } from '../components/GenerateHandout';
import { Markdown } from '../components/Markdown';
import { StudyLogModal } from '../components/StudyLogModal';
import { NextFocus, PointList } from '../components/StudyNotes';
import { Button, Empty, IconButton, Loading, LoadError, MiniSelect, Notice, PageHeader, SearchBox, SectionTitle, Tag } from '../components/ui';
import { api } from '../lib/api';
import { parseDay, weekday } from '../lib/format';
import { useLoad } from '../lib/hooks';
import { href, navigate, useRoute } from '../lib/router';
import type { StudyLog } from '../lib/types';

export default function LogsView() {
  const { courses } = useAppData();
  const { query } = useRoute();
  const { toast, fail, confirm } = useFeedback();
  const [courseFilter, setCourseFilter] = useState('');
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<StudyLog | null>(null);
  const [handoutPreset, setHandoutPreset] = useState<HandoutPreset | null>(null);
  const [overviewTick, setOverviewTick] = useState(0);

  // The sidebar links here with ?new=1. Dropping it afterwards lets the same link work again.
  const wantsNew = query.get('new') === '1';
  useEffect(() => {
    if (!wantsNew) return;
    setEditing(null);
    setModalOpen(true);
    navigate(href('logs'), true);
  }, [wantsNew]);

  const logs = useLoad(`study-logs|${courseFilter}`, () =>
    api.get<StudyLog[]>('/study-logs', { course_id: courseFilter || undefined, limit: '80' }),
  );
  const refreshAll = () => {
    void logs.reload();
    setOverviewTick((n) => n + 1);
  };

  const needle = search.trim().toLowerCase();
  const items = (logs.data ?? []).filter((item) => {
    if (!needle) return true;
    const hay = [
      item.title,
      item.summary,
      item.next_focus ?? '',
      item.student_note ?? '',
      ...(item.mastered_points ?? []),
      ...(item.weak_points ?? []),
    ]
      .join(' ')
      .toLowerCase();
    return hay.includes(needle);
  });

  const remove = async (log: StudyLog) => {
    const ok = await confirm({
      title: `删除学习记录「${log.title}」？`,
      body: '删除后该条记录将不再被后续 AI 备课参考。',
      confirmLabel: '删除记录',
      danger: true,
    });
    if (!ok) return;
    try {
      await api.remove(`/study-logs/${log.id}`);
      toast({ title: '学习记录已删除' });
      refreshAll();
    } catch (err) {
      fail(err, '删除失败');
    }
  };

  return (
    <>
      <PageHeader
        title="学习记录"
        actions={
          <Button
            variant="primary"
            icon={<Plus size={16} />}
            onClick={() => {
              setEditing(null);
              setModalOpen(true);
            }}
          >
            记录今日学习
          </Button>
        }
      >
        每天学习结束后总结一笔。AI 在编写下一篇讲义、排学习计划和苏格拉底导学时，都会自动读取近期记录作为学情记忆。
      </PageHeader>

      <div className="mb-6 grid gap-2.5 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]">
        <MiniSelect
          label="按课程筛选"
          value={courseFilter}
          onChange={setCourseFilter}
          options={[['', '全部课程（全学科总览）'], ...courses.map((c) => [c.id, c.title] as const)]}
        />
        <SearchBox value={search} onChange={setSearch} label="搜索标题、知识点或卡点" />
      </div>

      <div className="mb-9">
        {courseFilter ? (
          <CourseStudyOverviewPanel
            courseId={courseFilter}
            refreshKey={overviewTick}
            onWriteLog={() => {
              setEditing(null);
              setModalOpen(true);
            }}
            onGenerateHandout={setHandoutPreset}
          />
        ) : (
          <AllCoursesOverviewPanel
            refreshKey={overviewTick}
            onSelectCourse={(cid) => setCourseFilter(cid)}
          />
        )}
      </div>

      <SectionTitle aside={logs.data ? `共 ${items.length} 条记录` : undefined}>每日学习记录明细</SectionTitle>

      <Notice tone="pen" className="mb-5">
        每门课程默认会自动引用最近 6 条学习记录、近期苏格拉底导学卡点、活跃错题和前序讲义进度，确保下一篇讲义精准承接今天的状态。
      </Notice>

      {logs.error ? (
        <LoadError message={logs.error} onRetry={logs.reload} />
      ) : !logs.data ? (
        <div className="sheet"><Loading rows={5} /></div>
      ) : items.length === 0 ? (
        <div className="sheet">
          <Empty
            title={logs.data.length ? '没有匹配的学习记录' : '还没有每日学习记录'}
            action={
              !logs.data.length && (
                <Button
                  variant="primary"
                  icon={<Sparkles size={15} />}
                  onClick={() => {
                    setEditing(null);
                    setModalOpen(true);
                  }}
                >
                  写第一条今日学习记录
                </Button>
              )
            }
          >
            {logs.data.length
              ? '换个课程或关键词试试。'
              : '系统会自动汇总你今天做过的讲义、苏格拉底提问和错题复习，一键生成可被后续 AI 参考的学习档案。'}
          </Empty>
        </div>
      ) : (
        <ol className="space-y-4">
          {items.map((log) => {
            const mastered = log.mastered_points ?? [];
            const weak = log.weak_points ?? [];
            const counts = log.activity_snapshot?.counts;
            const day = parseDay(log.log_date);
            return (
              <li key={log.id} className="sheet sm:grid sm:grid-cols-[6.5rem_minmax(0,1fr)]">
                <time
                  dateTime={log.log_date}
                  title={log.log_date}
                  className="flex items-baseline gap-2 border-b border-line bg-well px-5 py-2.5 text-[13px] text-muted sm:flex-col sm:items-center sm:gap-0 sm:border-r sm:border-b-0 sm:px-2 sm:py-5"
                >
                  <span className="font-num text-[28px] leading-none font-bold text-pen sm:text-[40px]">{day.getDate()}</span>
                  <span className="sm:mt-2">{day.getFullYear()} 年 {day.getMonth() + 1} 月</span>
                  <span>{weekday(log.log_date)}</span>
                </time>
                <div className="min-w-0 px-5 py-5 sm:px-6">
                  <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
                    <div className="min-w-0 flex-1 basis-64">
                      <h2 className="font-title text-xl leading-snug font-bold">{log.title}</h2>
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-[13px] text-muted">
                        {log.course_id ? (
                          <a href={href('courses', log.course_id)} className="font-medium text-pen underline-offset-4 hover:underline">
                            {log.course_title ?? '关联课程'}
                          </a>
                        ) : (
                          <Tag>全学科综合</Tag>
                        )}
                        {log.mood_tag && <Tag tone="ok">{log.mood_tag}</Tag>}
                        {log.study_minutes > 0 && (
                          <span className="inline-flex items-center gap-1">
                            <Clock size={13} />
                            {log.study_minutes} 分钟
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="-mr-2 flex items-center max-sm:-ml-2.5">
                      <Button
                        size="sm"
                        variant="ghost"
                        className="!text-pen"
                        icon={<FilePlus2 size={14} />}
                        onClick={() =>
                          setHandoutPreset({
                            courseId: log.course_id,
                            topic: '',
                            extra: log.next_focus
                              ? `承接 ${log.log_date} 学习记录建议：${log.next_focus}`
                              : undefined,
                          })
                        }
                      >
                        按此写下一篇讲义
                      </Button>
                      <IconButton
                        label="编辑记录"
                        onClick={() => {
                          setEditing(log);
                          setModalOpen(true);
                        }}
                      >
                        <Pencil size={15} />
                      </IconButton>
                      <IconButton label="删除记录" onClick={() => void remove(log)}>
                        <Trash2 size={15} />
                      </IconButton>
                    </div>
                  </div>

                  <Markdown className="mt-3 text-[15px] !leading-relaxed text-ink">{log.summary}</Markdown>

                  {(mastered.length > 0 || weak.length > 0) && (
                    <div className="mt-4 grid gap-3 sm:grid-cols-2">
                      <PointList tone="ok" title="已掌握 / 推进亮点" points={mastered} empty="暂无标注" />
                      <PointList tone="bad" title="暴露卡点 / 待巩固" points={weak} empty="本次暂无明显卡点" />
                    </div>
                  )}

                  {log.next_focus && (
                    <div className="mt-4">
                      <NextFocus plain label="下次衔接与 AI 备课参考">{log.next_focus}</NextFocus>
                    </div>
                  )}

                  {log.student_note && (
                    <Markdown inline className="mt-3 text-[13px] !leading-relaxed text-muted">{`我的备注：${log.student_note}`}</Markdown>
                  )}

                  {counts && (
                    <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1 border-t border-line pt-3 text-xs text-faint">
                      <span>当日足迹</span>
                      <span>任务完成 {counts.tasks_completed}</span>
                      <span>讲义 {counts.handouts}</span>
                      <span>导学 {counts.socratic}</span>
                      <span>错题复习 {counts.errors_reviewed}</span>
                      <span>新增错题 {counts.errors_added}</span>
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}

      {modalOpen && (
        <StudyLogModal
          editing={editing}
          defaultCourseId={courseFilter || null}
          onClose={() => {
            setModalOpen(false);
            setEditing(null);
          }}
          onSaved={refreshAll}
        />
      )}

      {handoutPreset && (
        <GenerateHandout
          preset={handoutPreset}
          onClose={() => setHandoutPreset(null)}
          onDone={() => setOverviewTick((n) => n + 1)}
        />
      )}
    </>
  );
}
