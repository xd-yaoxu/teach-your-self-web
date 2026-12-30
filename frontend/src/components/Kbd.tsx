import type { ReactNode } from 'react';
import { cx } from '../lib/format';

export const MOD_KEY = /Mac|iP(hone|ad|od)/.test(navigator.platform) ? '⌘' : 'Ctrl';

/** A key cap. It takes the colour of the text around it and stays away from touch screens. */
export const Kbd = ({ children, className }: { children: ReactNode; className?: string }) => (
  <kbd
    className={cx(
      'inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-chip border border-current/35 px-1 font-sans text-[11px] leading-none font-medium pointer-coarse:hidden',
      className,
    )}
  >
    {children}
  </kbd>
);
