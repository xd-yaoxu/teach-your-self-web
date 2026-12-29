import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api } from '../lib/api';
import type { Course, Health, Settings } from '../lib/types';

interface AppData {
  courses: Course[];
  coursesLoaded: boolean;
  settings: Settings | null;
  health: Health | null;
  /** null until the first check finishes. */
  online: boolean | null;
  reloadCourses: () => Promise<void>;
  reloadHealth: () => Promise<void>;
  setSettings: (settings: Settings) => void;
  courseTitle: (id: string | null | undefined) => string;
}

const DataContext = createContext<AppData | null>(null);

export function useAppData(): AppData {
  const value = useContext(DataContext);
  if (!value) throw new Error('useAppData needs DataProvider');
  return value;
}

export function DataProvider({ children }: { children: ReactNode }) {
  const [courses, setCourses] = useState<Course[]>([]);
  const [coursesLoaded, setCoursesLoaded] = useState(false);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [health, setHealth] = useState<Health | null>(null);
  const [online, setOnline] = useState<boolean | null>(null);

  const reloadCourses = useCallback(async () => {
    try {
      setCourses(await api.get<Course[]>('/courses'));
      setCoursesLoaded(true);
    } catch {
      // The view that needs courses reports its own load error; the sidebar shows the connection state.
    }
  }, []);

  const reloadHealth = useCallback(async () => {
    try {
      setHealth(await api.get<Health>('/health'));
      setOnline(true);
    } catch {
      setHealth(null);
      setOnline(false);
    }
  }, []);

  useEffect(() => {
    void reloadHealth();
    const timer = window.setInterval(() => {
      if (!document.hidden) void reloadHealth();
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [reloadHealth]);

  // Also runs when the backend comes back after being offline.
  useEffect(() => {
    if (!online) return;
    void reloadCourses();
    api.get<Settings>('/settings').then(setSettings, () => undefined);
  }, [online, reloadCourses]);

  const value = useMemo<AppData>(
    () => ({
      courses, coursesLoaded, settings, health, online, reloadCourses, reloadHealth, setSettings,
      courseTitle: (id) => courses.find((course) => course.id === id)?.title ?? '未关联课程',
    }),
    [courses, coursesLoaded, settings, health, online, reloadCourses, reloadHealth],
  );
  return <DataContext.Provider value={value}>{children}</DataContext.Provider>;
}
