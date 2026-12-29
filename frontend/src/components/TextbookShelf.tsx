import { BookMarked, ChevronDown, ChevronRight, ExternalLink, FileUp, Sparkles, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { useFeedback } from '../app/feedback';
import { api } from '../lib/api';
import { cx, fileSize } from '../lib/format';
import type { Textbook, TextbookTocItem } from '../lib/types';
import type { HandoutPreset } from './GenerateHandout';
import { Button, Empty, IconButton, SectionTitle, Tag } from './ui';

const MAX_TEXTBOOK_SIZE = 150 * 1024 * 1024;

export function tocPageSpan(toc: TextbookTocItem[], index: number, pageCount: number): { start: number; end: number } {
  const entry = toc[index];
  const start = Math.max(1, entry.page);
  let end = pageCount;
  for (let i = index + 1; i < toc.length; i++) {
    if (toc[i].level <= entry.level && toc[i].page > start) {
      end = toc[i].page - 1;
      break;
    }
  }
  return { start, end: Math.max(start, Math.min(end, start + 17, pageCount)) };
}

export function TextbookShelf({
  courseId,
  textbooks,
  onChanged,
  onPlanWithBook,
  onHandoutFromBook,
}: {
  courseId: string;
  textbooks: Textbook[];
  onChanged: () => void;
  onPlanWithBook: (bookId: string) => void;
  onHandoutFromBook: (preset: HandoutPreset) => void;
}) {
  const { toast, fail, confirm } = useFeedback();
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [over, setOver] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [tocFilter, setTocFilter] = useState('');

  const uploadFiles = async (files: File[]) => {
    const valid = files.filter((file) => {
      if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
        toast({ tone: 'warn', title: `跳过「${file.name}」`, body: '教材存放区仅支持 PDF 文件。' });
        return false;
      }
      if (file.size > MAX_TEXTBOOK_SIZE) {
        toast({ tone: 'warn', title: `跳过「${file.name}」`, body: '单本教材 PDF 不能超过 150 MB。' });
        return false;
      }
      return true;
    });
    if (!valid.length) return;
    setUploading(true);
    try {
      for (const file of valid) {
        const saved = await api.upload<Textbook>(`/courses/${courseId}/textbooks`, file);
        const tocCount = saved.toc?.length ?? 0;
        toast({
          title: `已存入《${saved.title}》`,
          body: `${saved.page_count} 页 · ${saved.has_text_layer ? '文字版' : '扫描版'}${tocCount ? ` · 提取到 ${tocCount} 条书签目录` : ''}`,
        });
        if (tocCount > 0) setExpandedId(saved.id);
      }
      onChanged();
    } catch (error) {
      fail(error, '教材上传失败');
    } finally {
      setUploading(false);
    }
  };

  const remove = async (book: Textbook) => {
    const ok = await confirm({
      title: `移除教材《${book.title}》？`,
      body: '将从这门课的教材存放区删除该 PDF 文件，已生成的章节与讲义不受影响。',
      confirmLabel: '删除教材',
      danger: true,
    });
    if (!ok) return;
    try {
      await api.remove(`/textbooks/${book.id}`);
      if (expandedId === book.id) setExpandedId(null);
      toast({ title: `已删除《${book.title}》` });
      onChanged();
    } catch (error) {
      fail(error, '教材没有删除');
    }
  };

  return (
    <section
      onDragOver={(event) => {
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        if (!uploading) void uploadFiles([...event.dataTransfer.files]);
      }}
    >
      <SectionTitle
        aside={
          <Button
            size="sm"
            variant={textbooks.length ? 'primary' : 'outline'}
            icon={<FileUp size={14} />}
            busy={uploading}
            onClick={() => input.current?.click()}
          >
            {uploading ? '正在解析教材…' : '上传教材 PDF'}
          </Button>
        }
      >
        教科书存放区
      </SectionTitle>

      <input
        ref={input}
        type="file"
        accept="application/pdf,.pdf"
        multiple
        hidden
        onChange={(event) => {
          void uploadFiles([...(event.target.files ?? [])]);
          event.target.value = '';
        }}
      />

      <div className={cx('sheet transition-colors', over && 'border-pen bg-pen-soft')}>
        {textbooks.length === 0 ? (
          <Empty
            title="还没有存放教科书 PDF"
            action={
              <Button variant="primary" icon={<FileUp size={15} />} busy={uploading} onClick={() => input.current?.click()}>
                上传教材或考研辅导书 PDF
              </Button>
            }
          >
            把电子教材拖到这里（单本 ≤ 150 MB），系统会自动提取目录书签与文字层，让 AI 对照原书生成章节地图、学习计划和讲义。
          </Empty>
        ) : (
          <ul className="divide-y divide-line">
            {textbooks.map((book) => {
              const toc = book.toc ?? [];
              const isOpen = expandedId === book.id;
              const needle = tocFilter.trim().toLowerCase();
              const filteredToc = isOpen
                ? toc
                    .map((item, idx) => ({ item, idx }))
                    .filter(({ item }) => !needle || item.title.toLowerCase().includes(needle))
                : [];

              return (
                <li key={book.id} className="px-4 py-4 sm:px-5">
                  <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
                    <div className="min-w-0 flex-1 basis-60">
                      <div className="flex flex-wrap items-center gap-2">
                        <BookMarked size={16} className="shrink-0 text-pen" />
                        <span className="font-semibold text-ink">{book.title}</span>
                        <Tag tone={book.has_text_layer ? 'ok' : 'warn'}>
                          {book.has_text_layer ? '文字版' : '扫描版'}
                        </Tag>
                        {toc.length > 0 && <Tag tone="pen">目录 {toc.length} 条</Tag>}
                      </div>
                      <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                        <span>{book.page_count} 页</span>
                        <span>{fileSize(book.file_size)}</span>
                        <span className="truncate font-mono">{book.original_filename}</span>
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {toc.length > 0 && (
                        <Button
                          size="sm"
                          icon={isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                          onClick={() => {
                            setExpandedId(isOpen ? null : book.id);
                            setTocFilter('');
                          }}
                        >
                          {isOpen ? '收起目录' : '目录选章'}
                        </Button>
                      )}
                      <Button size="sm" icon={<Sparkles size={14} />} onClick={() => onPlanWithBook(book.id)}>
                        按此书排计划
                      </Button>
                      <Button
                        size="sm"
                        onClick={() =>
                          onHandoutFromBook({
                            courseId,
                            textbookId: book.id,
                            topic: '',
                          })
                        }
                      >
                        选页写讲义
                      </Button>
                      <a
                        href={book.file_url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex min-h-8 items-center gap-1 rounded-ctl border border-line-strong px-2.5 text-[13px] font-medium text-ink hover:border-pen hover:text-pen"
                        title="在新标签页打开阅读原书 PDF"
                      >
                        <ExternalLink size={13} />
                        阅读
                      </a>
                      <IconButton label={`删除 ${book.title}`} onClick={() => void remove(book)}>
                        <Trash2 size={15} />
                      </IconButton>
                    </div>
                  </div>

                  {isOpen && toc.length > 0 && (
                    <div className="mt-3 space-y-2 rounded-ctl border border-line bg-well p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs text-muted">
                          点击任意小节旁的「写讲义」，每次只生成 1 篇聚焦单节的讲义并自动带入主题与页码（{book.has_text_layer ? '文字版自动摘录原文' : '扫描版自动转图，≤ 8 页'}）
                        </span>
                        <input
                          type="search"
                          aria-label="搜索教材目录"
                          placeholder="搜索目录关键词…"
                          value={tocFilter}
                          onChange={(event) => setTocFilter(event.target.value)}
                          className="field !min-h-8 w-full !py-1 !text-xs sm:w-52"
                        />
                      </div>
                      <div className="max-h-60 divide-y divide-line overflow-y-auto rounded border border-line bg-sheet">
                        {filteredToc.length === 0 ? (
                          <p className="px-3 py-2 text-xs text-muted">没有匹配的目录项。</p>
                        ) : (
                          filteredToc.slice(0, 120).map(({ item, idx }) => {
                            const span = tocPageSpan(toc, idx, book.page_count);
                            const scanEnd = book.has_text_layer ? span.end : Math.min(span.end, span.start + 7);
                            return (
                              <div
                                key={`${idx}-${item.page}`}
                                className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs hover:bg-well"
                                style={{ paddingLeft: `${0.75 + Math.min(item.level - 1, 3) * 0.9}rem` }}
                              >
                                <span className="min-w-0 flex-1 truncate text-ink" title={item.title}>
                                  {item.title}
                                </span>
                                <span className="shrink-0 font-mono text-[11px] text-faint">
                                  P{span.start}
                                  {scanEnd > span.start ? `–${scanEnd}` : ''}
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    onHandoutFromBook({
                                      courseId,
                                      textbookId: book.id,
                                      topic: item.title,
                                      startPage: span.start,
                                      endPage: scanEnd,
                                    })
                                  }
                                  className="shrink-0 rounded bg-pen-soft px-2 py-0.5 text-[11px] font-medium text-pen hover:bg-pen hover:text-on-pen"
                                >
                                  写讲义
                                </button>
                              </div>
                            );
                          })
                        )}
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
