import { ClipboardList, Sparkles, Wand2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useAi } from '../app/ai';
import { useAppData } from '../app/data';
import { useFeedback } from '../app/feedback';
import { api, errorText } from '../lib/api';
import { cx, today } from '../lib/format';
import { oneLine } from '../lib/markdown';
import type { ProviderName, StudyLog, StudyLogResponse, TodayActivityResponse } from '../lib/types';
import { Markdown } from './Markdown';
import { ProviderPicker } from './ProviderPicker';
import { Button, Modal, Notice, Select, Tag, TextArea, TextInput } from './ui';

const MOODS = ['高效', '正常', '略疲惫', '卡壳较多'] as const;

function splitLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/^[-*•·\d.、\s]+/, '').trim())
    .filter(Boolean);
}

export function StudyLogModal({
  editing,
  defaultCourseId,
  defaultDate,
  onClose,
  onSaved,
}: {
  editing?: StudyLog | null;
  defaultCourseId?: string | null;
  defaultDate?: string;
  onClose: () => void;
  onSaved: (log: StudyLog) => void;
}) {
  const { courses } = useAppData();
  const { toast, fail } = useFeedback();
  const { run, busy: aiBusy, elapsed } = useAi();

  const [mode, setMode] = useState<'ai' | 'manual'>(editing ? 'manual' : 'ai');
  const [logDate, setLogDate] = useState(editing?.log_date ?? defaultDate ?? today());
  const [courseId, setCourseId] = useState(editing?.course_id ?? defaultCourseId ?? '');
  const [mood, setMood] = useState(editing?.mood_tag ?? '正常');
  const [minutes, setMinutes] = useState(editing ? String(editing.study_minutes) : '');
  const [studentNote, setStudentNote] = useState(editing?.student_note ?? '');

  // Manual/edit form fields
  const [title, setTitle] = useState(editing?.title ?? '');
  const [summary, setSummary] = useState(editing?.summary ?? '');
  const [mastered, setMastered] = useState((editing?.mastered_points ?? []).join('\n'));
  const [weak, setWeak] = useState((editing?.weak_points ?? []).join('\n'));
  const [nextFocus, setNextFocus] = useState(editing?.next_focus ?? '');
  const [provider, setProvider] = useState<ProviderName | null>(null);

  const [activityData, setActivityData] = useState<TodayActivityResponse | null>(null);
  const [loadingActivity, setLoadingActivity] = useState(false);
  const [activityError, setActivityError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let live = true;
    setLoadingActivity(true);
    setActivityError(null);
    api
      .get<TodayActivityResponse>('/study-logs/today-activity', {
        log_date: logDate,
        course_id: courseId || undefined,
      })
      .then(
        (res) => {
          if (!live) return;
          setActivityData(res);
          if (!editing) {
            setMinutes((prev) => (prev === '' ? String(res.activity.estimated_minutes || 0) : prev));
          }
        },
        (err) => {
          if (live) setActivityError(errorText(err));
        },
      )
      .finally(() => {
        if (live) setLoadingActivity(false);
      });
    return () => {
      live = false;
    };
  }, [logDate, courseId, editing]);

  const applyDraft = () => {
    if (!activityData) return;
    const { draft } = activityData;
    setTitle(draft.title);
    setMinutes(String(draft.study_minutes));
    setMood(draft.mood_tag || '正常');
    setSummary(draft.summary);
    setMastered(draft.mastered_points.join('\n'));
    setWeak(draft.weak_points.join('\n'));
    setNextFocus(draft.next_focus);
    setMode('manual');
    toast({ title: '已按当日学习足迹填入草稿', body: '可修改任意一项后直接保存。' });
  };

  const generateWithAi = async () => {
    const numMin = minutes.trim() !== '' && Number.isFinite(Number(minutes)) ? Math.max(0, Math.round(Number(minutes))) : null;
    const res = await run<StudyLogResponse>({
      label: '生成每日学习记录',
      path: '/ai/study-logs/summarize',
      provider,
      body: {
        log_date: logDate,
        course_id: courseId || null,
        study_minutes: numMin,
        mood_tag: mood.trim() || null,
        student_note: studentNote.trim() || null,
      },
    });
    if (!res) return;
    toast({
      title: '今日学习记录已生成并保存',
      body: '后续 AI 写讲义、排计划和导学时会自动参考这条记录。',
    });
    onSaved(res.study_log);
    onClose();
  };

  const saveManual = async () => {
    if (!title.trim() || !summary.trim()) {
      toast({ tone: 'warn', title: '请填写标题和学习总结' });
      return;
    }
    setSaving(true);
    try {
      const payload = {
        log_date: logDate,
        course_id: courseId || null,
        title: title.trim(),
        study_minutes: Math.max(0, Math.round(Number(minutes) || 0)),
        mood_tag: mood.trim() || null,
        summary: summary.trim(),
        mastered_points: splitLines(mastered),
        weak_points: splitLines(weak),
        next_focus: nextFocus.trim() || null,
        student_note: studentNote.trim() || null,
      };
      const saved = editing
        ? await api.patch<StudyLog>(`/study-logs/${editing.id}`, payload)
        : await api.post<StudyLog>('/study-logs', payload);
      toast({
        title: editing ? '学习记录已更新' : '学习记录已保存',
        body: '后续 AI 生成讲义与排计划时会自动参考。',
      });
      onSaved(saved);
      onClose();
    } catch (err) {
      fail(err, '学习记录保存失败');
    } finally {
      setSaving(false);
    }
  };

  const counts = activityData?.activity.counts;
  const totalTouches = counts
    ? counts.tasks_completed + counts.handouts + counts.socratic + counts.errors_reviewed + counts.errors_added + counts.exam_reviews
    : 0;
  const busy = aiBusy || saving;

  return (
    <Modal
      title={editing ? '编辑学习记录' : '结束今日学习 · 写学习记录'}
      size="lg"
      sticky
      onClose={onClose}
      footer={
        mode === 'ai' && !editing ? (
          <>
            <ProviderPicker value={provider} onChange={setProvider} disabled={busy} className="mr-auto w-full sm:w-auto" />
            <Button onClick={onClose} disabled={busy}>取消</Button>
            <Button variant="primary" icon={<Sparkles size={15} />} busy={aiBusy} onClick={generateWithAi}>
              {aiBusy ? `AI 总结中，${elapsed} 秒` : 'AI 生成并保存'}
            </Button>
          </>
        ) : (
          <>
            {!editing && activityData && (
              <Button size="sm" icon={<Wand2 size={14} />} disabled={busy} onClick={applyDraft} className="mr-auto">
                按足迹填草稿
              </Button>
            )}
            <Button onClick={onClose} disabled={busy}>取消</Button>
            <Button variant="primary" busy={saving} onClick={saveManual}>
              {editing ? '保存修改' : '保存记录'}
            </Button>
          </>
        )
      }
    >
      <fieldset disabled={busy} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <TextInput label="日期" type="date" value={logDate} onChange={setLogDate} />
          <Select
            label="所属课程"
            value={courseId}
            onChange={(val) => {
              setCourseId(val);
              if (!editing) setMinutes('');
            }}
            options={[['', '全学科综合（跨课程参考）'], ...courses.map((c) => [c.id, c.title] as const)]}
          />
        </div>

        <div className="rounded-ctl border border-line bg-well p-3.5 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 font-semibold text-ink">
              <ClipboardList size={15} className="text-pen" />
              系统捕捉到的当日学习足迹
            </span>
            {loadingActivity ? (
              <span className="text-xs text-muted">正在汇总…</span>
            ) : (
              <span className="text-xs text-muted">
                {totalTouches > 0 ? `共捕捉 ${totalTouches} 项活动` : '当天暂无系统操作记录，也可直接手写感想'}
              </span>
            )}
          </div>
          {activityError && <p className="mt-2 text-xs text-mark">{activityError}</p>}
          {counts && (
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              <Tag tone={counts.tasks_completed > 0 ? 'ok' : 'plain'}>完成任务 {counts.tasks_completed}</Tag>
              <Tag tone={counts.handouts > 0 ? 'pen' : 'plain'}>讲义 {counts.handouts}</Tag>
              <Tag tone={counts.socratic > 0 ? 'pen' : 'plain'}>苏格拉底导学 {counts.socratic}</Tag>
              <Tag tone={counts.errors_reviewed > 0 ? 'ok' : 'plain'}>复习错题 {counts.errors_reviewed}</Tag>
              <Tag tone={counts.errors_added > 0 ? 'warn' : 'plain'}>新增错题 {counts.errors_added}</Tag>
              {counts.exam_reviews > 0 && <Tag tone="pen">试卷复盘 {counts.exam_reviews}</Tag>}
              {counts.careless > 0 && <Tag tone="warn">粗心提醒 {counts.careless}</Tag>}
            </div>
          )}
          {activityData && totalTouches > 0 && (
            <details className="mt-2 text-xs text-muted">
              <summary className="cursor-pointer py-1 hover:text-ink">查看当日足迹明细</summary>
              <ul className="mt-1.5 space-y-1 border-t border-line pt-2">
                {activityData.activity.handouts_touched.map((h) => (
                  <li key={h.id}><Markdown inline>{oneLine(`讲义：${h.day_label}《${h.title}》${h.score_summary ? `（${h.score_summary}）` : ''}`)}</Markdown></li>
                ))}
                {activityData.activity.socratic_sessions.map((s) => (
                  <li key={s.id}><Markdown inline>{oneLine(`导学：${s.title}（第 ${s.stage} 阶段）`)}</Markdown></li>
                ))}
                {activityData.activity.errors_added.map((e) => (
                  <li key={e.id}><Markdown inline>{oneLine(`新增错题：${e.code}【${e.error_type}】${e.root_cause}`)}</Markdown></li>
                ))}
                {activityData.activity.tasks_today.filter((t) => t.status === 'completed').map((t) => (
                  <li key={t.id}>已完成任务：{t.day_label} {t.topic}</li>
                ))}
              </ul>
            </details>
          )}
        </div>

        {!editing && (
          <div className="flex flex-wrap items-center gap-2 border-b border-line pb-3">
            <button
              type="button"
              onClick={() => setMode('ai')}
              className={cx(
                'inline-flex min-h-9 items-center gap-1.5 rounded-ctl border px-3 text-sm font-medium',
                mode === 'ai' ? 'border-pen bg-pen-soft text-pen' : 'border-line-strong bg-sheet text-muted hover:text-ink',
              )}
            >
              <Sparkles size={14} />
              AI 一键汇总（推荐）
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('manual');
                if (!title.trim() && !summary.trim() && activityData) {
                  const { draft } = activityData;
                  setTitle(draft.title);
                  setSummary(draft.summary);
                  setMastered(draft.mastered_points.join('\n'));
                  setWeak(draft.weak_points.join('\n'));
                  setNextFocus(draft.next_focus);
                }
              }}
              className={cx(
                'inline-flex min-h-9 items-center gap-1.5 rounded-ctl border px-3 text-sm font-medium',
                mode === 'manual' ? 'border-pen bg-pen-soft text-pen' : 'border-line-strong bg-sheet text-muted hover:text-ink',
              )}
            >
              手动填写 / 0 Token 快速保存
            </button>
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <TextInput
            label="学习时长（分钟）"
            type="number"
            min={0}
            max={1440}
            inputMode="numeric"
            value={minutes}
            onChange={setMinutes}
            placeholder="自动估算，可改"
          />
          <div>
            <p className="mb-1.5 text-[13px] font-medium text-muted">今日学习状态</p>
            <div className="flex flex-wrap gap-1.5">
              {MOODS.map((item) => (
                <button
                  key={item}
                  type="button"
                  onClick={() => setMood(item)}
                  className={cx(
                    'min-h-9 rounded-ctl border px-2.5 text-xs font-medium',
                    mood === item ? 'border-pen bg-pen-soft text-pen' : 'border-line-strong bg-sheet text-muted hover:text-ink',
                  )}
                >
                  {item}
                </button>
              ))}
            </div>
          </div>
        </div>

        {mode === 'ai' && !editing ? (
          <>
            <TextArea
              label="想让 AI 记住的今日感受或特别交代（可选）"
              rows={4}
              value={studentNote}
              onChange={setStudentNote}
              placeholder="例如：今天辅助函数构造还是卡壳，希望明天那篇讲义先带我练两道简单题再提难度；或者今天在纸上刷完了课后 1–5 题。"
            />
            <Notice tone="pen">
              AI 会结合上面自动捕捉的今日足迹（讲义批改、苏格拉底导学、错题复习等）和你的备注，提炼出「已掌握点 / 薄弱卡点 / 下次备课建议」存入学习记录，供后续写讲义和排计划自动参考。
            </Notice>
          </>
        ) : (
          <div className="space-y-3.5">
            <TextInput label="记录标题" required value={title} onChange={setTitle} placeholder="2026-12-29 中值定理与辅助函数复习" />
            <TextArea label="今日学习总结" required rows={3} value={summary} onChange={setSummary} placeholder="概括今天学了什么、掌握得如何" />
            <div className="grid gap-3.5 sm:grid-cols-2">
              <TextArea label="已掌握知识点（每行一条）" rows={4} value={mastered} onChange={setMastered} placeholder="罗尔定理三条件核对&#10;闭区间连续性说明" />
              <TextArea label="暴露卡点与薄弱点（每行一条）" rows={4} value={weak} onChange={setWeak} placeholder="乘积型辅助函数构造不熟&#10;导学里第 2 题区间端点漏证" />
            </div>
            <TextArea
              label="给下次学习与 AI 写讲义的建议"
              rows={2}
              value={nextFocus}
              onChange={setNextFocus}
              placeholder="下次讲义聚焦微分方程法构造辅助函数，先慢后快，多给构造动机"
            />
            <TextArea label="个人备注（可选）" rows={2} value={studentNote} onChange={setStudentNote} placeholder="今天有点困，晚自习效率一般" />
          </div>
        )}
      </fieldset>
    </Modal>
  );
}
