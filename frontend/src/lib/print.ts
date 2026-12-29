export type PrintLayout = 'compact' | 'loose';

const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));

/** Opens the browser's print dialog. The file name suggested by "save as PDF" comes from document.title. */
export async function printPage(layout: PrintLayout, filename: string): Promise<void> {
  const root = document.documentElement;
  const title = document.title;
  root.dataset.printLayout = layout;
  document.title = filename;
  await document.fonts.ready;
  await frame();
  await frame();
  window.print();
  // print() blocks in desktop browsers. Mobile Safari returns early, so wait for its afterprint event too.
  const restore = () => {
    delete root.dataset.printLayout;
    document.title = title;
  };
  if (/iP(hone|ad|od)/.test(navigator.userAgent)) window.addEventListener('afterprint', restore, { once: true });
  else restore();
}
