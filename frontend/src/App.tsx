import { lazy, Suspense, useEffect } from 'react';
import { AiProvider } from './app/ai';
import { DataProvider } from './app/data';
import { FeedbackProvider } from './app/feedback';
import { useTheme } from './app/theme';
import { Shell } from './components/Shell';
import { Loading } from './components/ui';
import { useRoute } from './lib/router';

const DashboardView = lazy(() => import('./views/DashboardView'));
const CoursesView = lazy(() => import('./views/CoursesView'));
const HandoutsView = lazy(() => import('./views/HandoutsView'));
const ErrorsView = lazy(() => import('./views/ErrorsView'));
const FlashcardsView = lazy(() => import('./views/FlashcardsView'));
const SocraticView = lazy(() => import('./views/SocraticView'));
const ExamView = lazy(() => import('./views/ExamView'));
const LogsView = lazy(() => import('./views/LogsView'));
const SettingsView = lazy(() => import('./views/SettingsView'));

const TITLES: Record<string, string> = {
  dashboard: '学习看板',
  courses: '课程与计划',
  handouts: '讲义工坊',
  errors: '错题本',
  flashcards: '记忆闪卡',
  socratic: '苏格拉底导学',
  exam: '试卷复盘',
  logs: '学习记录',
  settings: '引擎与设置',
};

export default function App() {
  const { theme, setTheme } = useTheme();
  const { view, id, query } = useRoute();
  const mode = query.get('mode');

  useEffect(() => {
    document.title = `${TITLES[view] ?? '学习看板'} · Teach Your Self`;
  }, [view]);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [view, id, mode]);

  return (
    <FeedbackProvider>
      <DataProvider>
        <AiProvider>
          <Shell theme={theme} setTheme={setTheme}>
            <Suspense fallback={<Loading />}>
              {view === 'courses' ? <CoursesView />
                : view === 'handouts' ? <HandoutsView />
                : view === 'errors' ? <ErrorsView />
                : view === 'flashcards' ? <FlashcardsView />
                : view === 'socratic' ? <SocraticView />
                : view === 'exam' ? <ExamView />
                : view === 'logs' ? <LogsView />
                : view === 'settings' ? <SettingsView theme={theme} setTheme={setTheme} />
                : <DashboardView />}
            </Suspense>
          </Shell>
        </AiProvider>
      </DataProvider>
    </FeedbackProvider>
  );
}
