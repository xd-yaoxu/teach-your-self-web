import {
  BookOpen, CalendarCheck, CircleHelp, ClipboardList, Ellipsis, FileCheck2, Layers, Library, Monitor, Moon, NotebookPen, Search, Settings2, Sun, type LucideIcon,
} from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { useAppData } from '../app/data';
import type { Theme } from '../app/theme';
import { cx } from '../lib/format';
import { href, useRoute } from '../lib/router';
import { GlobalSearchModal } from './GlobalSearchModal';
import { Kbd, MOD_KEY } from './Kbd';
import { TodayCard } from './TodayCard';
import { Modal } from './ui';

interface NavItem {
  view: string;
  label: string;
  short: string;
  icon: LucideIcon;
}

const NAV: NavItem[] = [
  { view: 'dashboard', label: '学习看板', short: '看板', icon: CalendarCheck },
  { view: 'courses', label: '课程与计划', short: '课程', icon: Library },
  { view: 'handouts', label: '讲义工坊', short: '讲义', icon: BookOpen },
  { view: 'errors', label: '错题本', short: '错题', icon: NotebookPen },
  { view: 'flashcards', label: '记忆闪卡', short: '闪卡', icon: Layers },
  { view: 'socratic', label: '苏格拉底导学', short: '导学', icon: CircleHelp },
  { view: 'exam', label: '试卷复盘', short: '复盘', icon: FileCheck2 },
  { view: 'logs', label: '学习记录', short: '记录', icon: ClipboardList },
  { view: 'settings', label: '引擎与设置', short: '设置', icon: Settings2 },
];

const THEMES: { value: Theme; label: string; icon: LucideIcon }[] = [
  { value: 'light', label: '浅色', icon: Sun },
  { value: 'dark', label: '深色', icon: Moon },
  { value: 'system', label: '跟随系统', icon: Monitor },
];

export function ThemeSwitch({ theme, setTheme }: { theme: Theme; setTheme: (theme: Theme) => void }) {
  return (
    <div role="group" aria-label="外观" className="flex gap-0.5 rounded-ctl bg-line/70 p-0.5">
      {THEMES.map(({ value, label, icon: Icon }) => (
        <button
          key={value}
          type="button"
          aria-label={label}
          aria-pressed={theme === value}
          title={label}
          onClick={() => setTheme(value)}
          className={cx(
            'flex h-7 flex-1 items-center justify-center rounded-[5px] px-2.5 transition-colors pointer-coarse:h-10',
            theme === value ? 'bg-sheet text-pen shadow-press dark:bg-line-strong' : 'text-muted hover:text-ink',
          )}
        >
          <Icon size={15} />
        </button>
      ))}
    </div>
  );
}

export function Connection() {
  const { online, health } = useAppData();
  if (online === null) return <span className="text-faint">正在连接后端</span>;
  return (
    <span className="flex items-center gap-1.5">
      <span className={cx('size-2 shrink-0 rounded-full', online ? 'bg-ok' : 'bg-mark')} aria-hidden />
      {online ? (health?.latex_compiler ? `后端正常，${health.latex_compiler} 可用` : '后端正常，PDF 走浏览器打印') : '后端未连接'}
    </span>
  );
}

function SearchButton({ onClick, className }: { onClick: () => void; className?: string }) {
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      aria-keyshortcuts="Control+K Meta+K"
      onClick={onClick}
      className={cx('flex items-center gap-2.5 rounded-ctl border border-line-strong bg-sheet text-left text-sm text-muted shadow-press transition-colors hover:border-pen hover:text-ink', className)}
    >
      <Search size={16} className="shrink-0 text-pen" />
      <span className="min-w-0 flex-1 truncate">搜索全部内容</span>
      <Kbd className="text-faint">{MOD_KEY} K</Kbd>
    </button>
  );
}

export function Shell({ children, theme, setTheme }: { children: ReactNode; theme: Theme; setTheme: (theme: Theme) => void }) {
  const { view, id } = useRoute();
  const { online, reloadHealth } = useAppData();
  const [more, setMore] = useState(false);
  const [searching, setSearching] = useState(false);
  const primary = NAV.slice(0, 5);
  const rest = NAV.slice(5);
  const wideHandout = view === 'handouts' && Boolean(id);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key?.toLowerCase() !== 'k' || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
      // Always taken, because browsers use it for the address bar. Another open dialog may hold unsaved text, so it stays.
      event.preventDefault();
      const occupied = document.querySelector('[aria-modal="true"]') !== null;
      setSearching((open) => !open && !occupied);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="lg:grid lg:grid-cols-[14.5rem_minmax(0,1fr)] print:!block">
      <a href="#main" onClick={(event) => { event.preventDefault(); document.getElementById('main')?.focus(); }} className="no-print sr-only z-[90] rounded bg-pen px-4 py-2 text-on-pen focus:not-sr-only focus:fixed focus:top-3 focus:left-3">
        跳到正文
      </a>

      <aside className="no-print sticky top-0 seal-line hidden h-dvh flex-col px-4 py-6 lg:flex short:py-4">
        <a href="#/dashboard" className="mb-5 flex items-center gap-2.5 rounded-ctl px-1.5 short:mb-3">
          <img src="/icon.svg" alt="" className="size-9" />
          <span className="font-title text-base leading-none font-bold whitespace-nowrap">Teach Your Self</span>
        </a>
        <SearchButton onClick={() => setSearching(true)} className="mb-4 min-h-9 w-full shrink-0 pr-2 pl-2.5 short:mb-2" />
        <nav aria-label="主导航" className="-mx-1 flex-1 space-y-1 overflow-y-auto p-1">
          {NAV.map(({ view: target, label, icon: Icon }) => {
            const active = view === target;
            return (
              <a
                key={target}
                href={href(target)}
                aria-current={active ? 'page' : undefined}
                className={cx(
                  'flex min-h-10 items-center gap-3 rounded-ctl px-2.5 text-[15px] transition-colors short:min-h-8',
                  active ? 'bg-sheet font-bold text-ink shadow-press dark:bg-well' : 'text-muted hover:bg-sheet/60 hover:text-ink',
                  target === 'settings' && 'mt-4 short:mt-2',
                )}
              >
                <Icon size={18} strokeWidth={active ? 2.4 : 1.9} className="shrink-0" />
                <span className={active ? 'marker px-0.5' : 'px-0.5'}>{label}</span>
              </a>
            );
          })}
        </nav>
        <TodayCard />
        <div className="space-y-3 px-1 text-xs leading-snug text-muted">
          <Connection />
          <ThemeSwitch theme={theme} setTheme={setTheme} />
        </div>
      </aside>

      <div className="min-w-0">
        {online === false && (
          <div role="alert" className="no-print flex flex-wrap items-center justify-center gap-x-4 gap-y-1 bg-mark-soft px-4 py-2 text-sm text-mark">
            后端没有响应，请确认服务已在 127.0.0.1:8000 启动。
            <button type="button" className="font-semibold underline underline-offset-4" onClick={() => void reloadHealth()}>
              重新连接
            </button>
          </div>
        )}
        <div className="no-print px-4 pt-[calc(0.75rem+env(safe-area-inset-top))] sm:px-6 lg:hidden">
          <SearchButton onClick={() => setSearching(true)} className="min-h-11 w-full px-3.5" />
        </div>
        <main
          id="main"
          tabIndex={-1}
          className={cx(
            'mx-auto px-4 pt-4 pb-[calc(6.5rem+env(safe-area-inset-bottom))] outline-none sm:px-6 lg:px-10 lg:pt-9 lg:pb-20 print:max-w-none print:p-0',
            wideHandout ? 'max-w-[92rem]' : 'max-w-[78rem]',
          )}
        >
          {children}
        </main>
      </div>

      <nav aria-label="主导航" className="no-print fixed inset-x-0 bottom-0 z-30 grid grid-cols-6 border-t border-line bg-sheet/92 pb-[env(safe-area-inset-bottom)] shadow-[0_-6px_20px_-12px_rgb(0_0_0/0.25)] backdrop-blur-md lg:hidden">
        {primary.map(({ view: target, short, icon: Icon }) => {
          const active = view === target;
          return (
            <a
              key={target}
              href={href(target)}
              aria-current={active ? 'page' : undefined}
              className={cx('flex min-h-14 flex-col items-center justify-center gap-0.5 text-xs', active ? 'font-bold text-ink' : 'text-muted')}
            >
              <Icon size={20} strokeWidth={active ? 2.4 : 1.8} />
              <span className={active ? 'marker px-1' : 'px-1'}>{short}</span>
            </a>
          );
        })}
        <button
          type="button"
          aria-haspopup="dialog"
          onClick={() => setMore(true)}
          className={cx('flex min-h-14 flex-col items-center justify-center gap-0.5 text-xs', rest.some((item) => item.view === view) ? 'font-bold text-ink' : 'text-muted')}
        >
          <Ellipsis size={20} />
          <span className={rest.some((item) => item.view === view) ? 'marker px-1' : 'px-1'}>
            {rest.find((item) => item.view === view)?.short ?? '更多'}
          </span>
        </button>
      </nav>

      {searching && <GlobalSearchModal onClose={() => setSearching(false)} />}
      {more && (
        <Modal title="更多" size="sm" onClose={() => setMore(false)}>
          <SearchButton
            onClick={() => {
              setMore(false);
              setSearching(true);
            }}
            className="mb-3 min-h-11 w-full px-3.5"
          />
          <div className="space-y-1">
            {rest.map(({ view: target, label, icon: Icon }) => (
              <a
                key={target}
                href={href(target)}
                onClick={() => setMore(false)}
                className="flex min-h-12 items-center gap-3 rounded-ctl px-2 font-medium hover:bg-well"
              >
                <Icon size={20} className="text-pen" />
                {label}
              </a>
            ))}
          </div>
          <div className="mt-4 space-y-3 border-t border-line pt-4 text-[13px] text-muted">
            <Connection />
            <ThemeSwitch theme={theme} setTheme={setTheme} />
          </div>
        </Modal>
      )}
    </div>
  );
}
