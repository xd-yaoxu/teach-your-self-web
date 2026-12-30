import { BookMarked, ChevronDown, ChevronRight, Download, ExternalLink, Eye, FileUp, Layers, Sparkles, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { useFeedback } from '../app/feedback';
import { api } from '../lib/api';
import {
  cx, fileSize, isPictureDeck, isScannedPdf, MATERIAL_ACCEPT, MATERIAL_FORMATS, MATERIAL_LABEL, materialKind, materialProblem, materialSummary, PICTURE_DECK_HINT, SHELF_LIMIT,
} from '../lib/format';
import type { Textbook, TextbookTocItem } from '../lib/types';
import { FlashcardGenerateModal } from './FlashcardGenerateModal';
import type { HandoutPreset } from './GenerateHandout';
import { MaterialPreview } from './MaterialPreview';
import { Button, Empty, IconButton, LinkButton, SectionTitle, Tag } from './ui';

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
  const [cardsFrom, setCardsFrom] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState<Textbook | null>(null);

  const uploadFiles = async (files: File[]) => {
    const valid = files.filter((file) => {
      const problem = materialProblem(file, SHELF_LIMIT);
      if (problem) toast({ tone: 'warn', title: `跳过「${file.name}」`, body: problem });
      return !problem;
    });
    if (!valid.length) return;
    setUploading(true);
    let stored = 0;
    // One broken file must not hold back the others.
    for (const file of valid) {
      try {
        const saved = await api.upload<Textbook>(`/courses/${courseId}/textbooks`, file);
        const tocCount = saved.toc?.length ?? 0;
        stored++;
        toast({
          tone: isPictureDeck(saved) ? 'warn' : undefined,
          title: `已存入《${saved.title}》`,
          body: isPictureDeck(saved) ? PICTURE_DECK_HINT : `${materialSummary(saved)}${tocCount ? ` · 提取到 ${tocCount} 条目录` : ''}`,
        });
        if (tocCount > 0) setExpandedId(saved.id);
      } catch (error) {
        fail(error, `「${file.name}」没有上传成功`);
      }
    }
    setUploading(false);
    if (stored) onChanged();
  };

  const remove = async (book: Textbook) => {
    const ok = await confirm({
      title: `删除《${book.title}》？`,
      body: '原文件会从这门课的资料里删除，已生成的章节与讲义不受影响。',
      confirmLabel: '删除资料',
      danger: true,
    });
    if (!ok) return;
    try {
      await api.remove(`/textbooks/${book.id}`);
      if (expandedId === book.id) setExpandedId(null);
      toast({ title: `已删除《${book.title}》` });
      onChanged();
    } catch (error) {
      fail(error, '资料没有删除');
    }
  };

  return (
    <>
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
              {uploading ? '正在解析…' : '上传资料'}
            </Button>
          }
        >
          教材与参考资料
        </SectionTitle>

        <input
          ref={input}
          type="file"
          accept={MATERIAL_ACCEPT}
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
              title="还没有教材或参考资料"
              action={
                <Button variant="primary" icon={<FileUp size={15} />} busy={uploading} onClick={() => input.current?.click()}>
                  选择文件
                </Button>
              }
            >
              教材、课件、笔记和源码都可以拖到这里，一次能拖多份。支持 {MATERIAL_FORMATS}，单个 ≤ {SHELF_LIMIT} MB。目录和正文会自动提取，AI 排计划、写讲义时对照着原文来。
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
                          <span className="min-w-0 font-semibold text-ink">{book.title}</span>
                          <Tag>{MATERIAL_LABEL[materialKind(book)]}</Tag>
                          {isScannedPdf(book) && <Tag tone="warn">扫描版</Tag>}
                          {isPictureDeck(book) && <Tag tone="warn">无文字层，建议转 PDF</Tag>}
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
                          据此排计划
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
                        <Button size="sm" icon={<Layers size={14} />} onClick={() => setCardsFrom(book.id)}>
                          提炼闪卡
                        </Button>
                        {book.can_inline_preview ?? materialKind(book) === 'pdf' ? (
                          <LinkButton size="sm" href={book.file_url} target="_blank" rel="noreferrer" title="在新标签页打开原文件">
                            <ExternalLink size={13} />
                            阅读
                          </LinkButton>
                        ) : (
                          <>
                            <Button size="sm" icon={<Eye size={14} />} onClick={() => setPreviewing(book)}>预览内容</Button>
                            <LinkButton size="sm" href={book.file_url} download={book.original_filename} title="下载原文件">
                              <Download size={13} />
                              下载
                            </LinkButton>
                          </>
                        )}
                        <IconButton label={`删除 ${book.title}`} onClick={() => void remove(book)}>
                          <Trash2 size={15} />
                        </IconButton>
                      </div>
                    </div>

                    {isOpen && toc.length > 0 && (
                      <div className="mt-3 space-y-2 rounded-ctl border border-line bg-well p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs text-muted">
                            点击任意小节旁的「写讲义」，每次只生成 1 篇聚焦单节的讲义并自动带入主题与页码（{isScannedPdf(book) ? '扫描版自动转图，≤ 8 页' : '自动摘录原文'}）
                          </span>
                          <input
                            type="search"
                            aria-label="搜索资料目录"
                            autoComplete="off"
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
                              const scanEnd = isScannedPdf(book) ? Math.min(span.end, span.start + 7) : span.end;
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
      {/* Outside the section: a file dropped on a dialog must not land on the shelf as a new book. */}
      {previewing && <MaterialPreview book={previewing} onClose={() => setPreviewing(null)} />}
      {cardsFrom && (
        <FlashcardGenerateModal preset={{ courseId, source: 'textbook', textbookId: cardsFrom }} onClose={() => setCardsFrom(null)} />
      )}
    </>
  );
}
