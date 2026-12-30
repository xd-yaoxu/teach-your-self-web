/** Something to type exactly as shown, set apart so that it does not look like text that failed to render. */
export const Syntax = ({ children }: { children: string }) => (
  <code className="mx-0.5 rounded-chip border border-line bg-well px-1 py-px font-mono text-[0.95em] whitespace-nowrap text-muted">{children}</code>
);
