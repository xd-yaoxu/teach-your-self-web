import { useMemo, useSyncExternalStore } from 'react';

export interface Route {
  view: string;
  id: string | null;
  query: URLSearchParams;
}

const subscribe = (notify: () => void) => {
  window.addEventListener('hashchange', notify);
  return () => window.removeEventListener('hashchange', notify);
};

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash);
  return useMemo(() => {
    const [path, search = ''] = hash.replace(/^#\/?/, '').split('?');
    const [view = '', id = ''] = path.split('/');
    return { view: view || 'dashboard', id: id ? safeDecode(id) : null, query: new URLSearchParams(search) };
  }, [hash]);
}

export function href(view: string, id?: string | null, query: Record<string, string | null | undefined> = {}): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) if (value) params.set(key, value);
  const search = params.toString();
  return `#/${view}${id ? `/${encodeURIComponent(id)}` : ''}${search ? `?${search}` : ''}`;
}

export function navigate(target: string, replace = false): void {
  if (replace) {
    window.history.replaceState(null, '', target);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  } else {
    window.location.hash = target;
  }
}
