import { useEffect } from 'react';
import { useStored } from '../lib/hooks';

export type Theme = 'light' | 'dark' | 'system';

const media = () => window.matchMedia('(prefers-color-scheme: dark)');

export function useTheme() {
  const [theme, setTheme] = useStored<Theme>('tys.theme', 'system');
  useEffect(() => {
    const query = media();
    const apply = () => {
      const dark = theme === 'dark' || (theme === 'system' && query.matches);
      document.documentElement.classList.toggle('dark', dark);
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#171615' : '#edf0ea');
    };
    apply();
    query.addEventListener('change', apply);
    return () => query.removeEventListener('change', apply);
  }, [theme]);
  return { theme, setTheme };
}
