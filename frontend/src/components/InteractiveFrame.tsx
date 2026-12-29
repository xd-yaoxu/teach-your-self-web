import { Maximize2, Minimize2, RotateCcw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { cx } from '../lib/format';
import type { InteractiveHtml } from '../lib/types';
import { IconButton } from './ui';

/** Reports the content height from inside the sandbox, because the parent cannot measure an opaque origin. */
const HEIGHT_REPORTER = `<script>(function(){var send=function(){var b=document.body;if(!b)return;
parent.postMessage({tysFrameHeight:Math.ceil(b.getBoundingClientRect().bottom+parseFloat(getComputedStyle(b).marginBottom||0))},'*')};
addEventListener('load',send);if(window.ResizeObserver&&document.body)new ResizeObserver(send).observe(document.body);send()})()</script>`;

export function readInteractive(item: InteractiveHtml, index: number): { title: string; html: string } | null {
  const html = typeof item === 'string' ? item : item?.html;
  if (typeof html !== 'string' || !html.trim()) return null;
  const title = typeof item === 'string' ? /<title>([^<]+)<\/title>/i.exec(html)?.[1] : item.title;
  return { title: title?.trim() || `互动图 ${index + 1}`, html };
}

/**
 * Model-written HTML runs with scripts but without allow-same-origin: an opaque origin that
 * cannot read this page, its storage or API responses.
 * Enlarging restyles the same iframe instead of mounting a new one, which keeps slider and step state.
 */
export function InteractiveFrame({ title, html: source }: { title: string; html: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const updates = useRef(0);
  const [height, setHeight] = useState(460);
  const [large, setLarge] = useState(false);
  const [version, setVersion] = useState(0);
  const html = source + HEIGHT_REPORTER;

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow) return;
      const value = (event.data as { tysFrameHeight?: unknown } | null)?.tysFrameHeight;
      // The cap stops pages sized in vh from growing with their own frame forever.
      if (typeof value !== 'number' || !Number.isFinite(value) || updates.current > 40) return;
      updates.current++;
      setHeight(Math.min(900, Math.max(220, value)));
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  useEffect(() => {
    if (!large) return;
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && setLarge(false);
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [large]);

  return (
    <figure
      className={cx(
        'no-print flex flex-col overflow-hidden border-line-strong bg-sheet',
        large ? 'fixed inset-0 z-[55] pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]' : 'rounded-md border',
      )}
    >
      <figcaption className="flex items-center gap-1 border-b border-line py-1 pr-1.5 pl-4">
        <span className="min-w-0 flex-1 truncate text-sm font-semibold">{title}</span>
        <IconButton
          label="重新开始"
          onClick={() => {
            updates.current = 0;
            setVersion((current) => current + 1);
          }}
        >
          <RotateCcw size={16} />
        </IconButton>
        <IconButton label={large ? '退出全屏' : '全屏放大'} aria-pressed={large} onClick={() => setLarge(!large)}>
          {large ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
        </IconButton>
      </figcaption>
      <iframe
        key={version}
        ref={frame}
        title={title}
        sandbox="allow-scripts"
        srcDoc={html}
        referrerPolicy="no-referrer"
        className="block w-full bg-white [color-scheme:light]"
        style={large ? { flex: 1 } : { height }}
      />
    </figure>
  );
}
