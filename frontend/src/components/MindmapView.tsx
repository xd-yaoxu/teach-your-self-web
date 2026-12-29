import type { Mindmap } from '../lib/types';
import { Markdown } from './Markdown';

export function MindmapView({ map, fallbackTitle }: { map: Mindmap; fallbackTitle: string }) {
  if (!map.nodes?.length) return null;
  return (
    <figure className="break-inside-avoid">
      <div className="grid items-center md:grid-cols-[minmax(9rem,13rem)_minmax(0,1fr)]">
        <div className="rounded-md bg-pen px-4 py-3.5 text-on-pen print:border print:border-black print:bg-white print:text-black">
          <Markdown inline className="leading-snug font-bold">{map.title || fallbackTitle}</Markdown>
          {map.subtitle && <Markdown inline className="mt-1 text-[13px] leading-snug opacity-85">{map.subtitle}</Markdown>}
        </div>
        <ol className="ml-5 md:ml-8">
          {map.nodes.map((node, index) => (
            <li
              key={index}
              className={[
                'relative py-1.5 pl-6',
                // The spine: a vertical line cut to half a row at both ends on wide screens.
                'before:absolute before:top-0 before:bottom-0 before:left-0 before:border-l-2 before:border-pen',
                'after:absolute after:top-1/2 after:left-0 after:w-5 after:border-t-2 after:border-pen',
                'last:before:bottom-1/2 md:first:before:top-1/2',
              ].join(' ')}
            >
              {index === 0 && <span className="absolute top-1/2 -left-8 hidden w-8 md:block" aria-hidden />}
              <div className="rounded-ctl border border-line-strong bg-sheet px-3.5 py-2.5">
                <Markdown inline className="text-sm leading-snug font-bold">{node.title}</Markdown>
                {node.lines?.map((line, lineIndex) => (
                  <Markdown key={lineIndex} inline className="mt-0.5 text-sm leading-relaxed text-muted">
                    {line}
                  </Markdown>
                ))}
              </div>
            </li>
          ))}
        </ol>
      </div>
      {map.footnote && <figcaption className="mt-3 text-[13px] text-faint">{map.footnote}</figcaption>}
    </figure>
  );
}
