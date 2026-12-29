import { Trash2 } from 'lucide-react';
import { useAppData } from '../app/data';
import { useFeedback } from '../app/feedback';
import { api } from '../lib/api';
import { cx, stamp } from '../lib/format';
import type { Loadable } from '../lib/hooks';
import { href, navigate } from '../lib/router';
import type { TutorSession } from '../lib/types';
import { Markdown } from './Markdown';
import { Empty, IconButton, Loading, LoadError } from './ui';

export const STAGES = [
  { title: '找题眼', note: '只给方向，第一步由你写' },
  { title: '关键一步', note: '揭示一个转折，结论由你算' },
  { title: '完整讲解', note: '规范推导、踩分点和口诀' },
];

export function SessionList({ sessions, view, current, empty }: { sessions: Loadable<TutorSession[]>; view: 'socratic' | 'exam'; current: string | null; empty: string }) {
  const { fail, confirm } = useFeedback();
  const { courses } = useAppData();
  const remove = async (session: TutorSession) => {
    if (!(await confirm({ title: `删除「${session.title}」？`, body: '这条记录会永久删除，已收录的错题不受影响。', confirmLabel: '删除记录', danger: true }))) return;
    try {
      await api.remove(`/tutor/sessions/${session.id}`);
      if (session.id === current) navigate(`#/${view}`, true);
      await sessions.reload();
    } catch (error) {
      fail(error);
    }
  };
  if (sessions.error) return <LoadError message={sessions.error} onRetry={sessions.reload} />;
  if (!sessions.data) return <div className="sheet"><Loading /></div>;
  if (!sessions.data.length) return <div className="sheet"><Empty title="还没有记录">{empty}</Empty></div>;
  return (
    <ul className="sheet divide-y divide-line lg:max-h-[calc(100dvh-14rem)] lg:overflow-y-auto">
      {sessions.data.map((session) => (
        <li key={session.id} className={cx('flex items-center pr-1.5', session.id === current && 'bg-pen-soft')}>
          <a href={href(view, session.id)} aria-current={session.id === current ? 'true' : undefined} className="min-w-0 flex-1 py-3 pl-4">
            <Markdown inline className="truncate leading-normal font-semibold">{session.title}</Markdown>
            <span className="mt-0.5 block truncate text-[13px] text-muted">
              {view === 'socratic' && `${STAGES[Math.min(session.stage, 3) - 1]?.title ?? ''}，`}
              {stamp(session.updated_at).slice(5)}
              {session.course_id && `，${courses.find((course) => course.id === session.course_id)?.subject ?? ''}`}
            </span>
          </a>
          <IconButton label={`删除${session.title}`} onClick={() => remove(session)}><Trash2 size={15} /></IconButton>
        </li>
      ))}
    </ul>
  );
}
