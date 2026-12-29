import { FileUp, X } from 'lucide-react';
import { useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { useFeedback } from '../app/feedback';
import { api, uploadUrl } from '../lib/api';
import { cx } from '../lib/format';
import type { UploadedImage, UploadResponse } from '../lib/types';

const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const ACCEPT = [...IMAGE_TYPES, 'application/pdf', '.pdf'].join(',');
const MAX_IMAGE_SIZE = 10 * 1024 * 1024;
const MAX_PDF_SIZE = 25 * 1024 * 1024;

function isPdf(file: File): boolean {
  return file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
}

function isImage(file: File): boolean {
  return IMAGE_TYPES.includes(file.type) || /\.(png|jpe?g|webp)$/i.test(file.name);
}

export function ImageUploader({
  value, onChange, label = '添加图片或扫描 PDF', disabled,
}: {
  value: UploadedImage[];
  onChange: Dispatch<SetStateAction<UploadedImage[]>>;
  label?: string;
  disabled?: boolean;
}) {
  const { toast, fail } = useFeedback();
  const input = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState(0);
  const [over, setOver] = useState(false);

  const add = async (files: File[]) => {
    const accepted = files.filter((file) => {
      let reason: string | null = null;
      if (isPdf(file)) {
        if (file.size > MAX_PDF_SIZE) reason = '单份 PDF 不能超过 25 MB';
      } else if (isImage(file)) {
        if (file.size > MAX_IMAGE_SIZE) reason = '单张图片不能超过 10 MB';
      } else {
        reason = '只支持 PNG、JPEG、WebP 图片或 PDF 扫描件';
      }
      if (reason) toast({ tone: 'warn', title: `没有添加「${file.name}」`, body: reason });
      return !reason;
    });
    setPending((count) => count + accepted.length);
    // One at a time keeps the page order the student chose.
    for (const file of accepted) {
      try {
        const uploaded = await api.upload<UploadResponse>('/tutor/uploads', file);
        if (uploaded.source_type === 'pdf' && uploaded.pages?.length) {
          const pages = uploaded.pages.map((page) => ({ ...page, source_name: file.name }));
          onChange((current) => [...current, ...pages]);
          toast({
            title: `已导入「${file.name}」`,
            body: `自动转为 ${pages.length} 页清晰图片，可逐页预览或移除多余空白页。`,
          });
        } else {
          onChange((current) => [...current, { ...uploaded, source_name: file.name }]);
        }
      } catch (error) {
        fail(error, `「${file.name}」上传失败`);
      } finally {
        setPending((count) => count - 1);
      }
    }
  };

  return (
    <div
      onDragOver={(event) => {
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        if (!disabled) void add([...event.dataTransfer.files]);
      }}
      onPaste={(event) => {
        const files = [...event.clipboardData.files];
        if (files.length && !disabled) {
          event.preventDefault();
          void add(files);
        }
      }}
      className={cx('flex flex-wrap items-center gap-2.5 rounded-ctl border border-dashed p-2.5', over ? 'border-pen bg-pen-soft' : 'border-line-strong')}
    >
      {value.map((image, index) => (
        <div key={image.filename} className="relative">
          <a
            href={image.url}
            target="_blank"
            rel="noreferrer"
            title={image.source_name ? `${image.source_name}${image.page ? ` · 第 ${image.page} 页` : ''}` : `附图 ${index + 1}`}
          >
            <img src={image.url} alt={`已上传图片 ${index + 1}`} className="size-18 rounded border border-line-strong object-cover" />
            {image.page && (
              <span className="pointer-events-none absolute bottom-1 left-1 rounded bg-ink/80 px-1 py-0.5 font-mono text-[10px] leading-none text-sheet">
                P{image.page}
              </span>
            )}
          </a>
          <button
            type="button"
            aria-label={`移除图片 ${index + 1}`}
            disabled={disabled}
            className="absolute -top-2 -right-2 rounded-full border border-line-strong bg-sheet p-1 text-muted hover:text-mark pointer-coarse:p-2"
            onClick={() => onChange((current) => current.filter((item) => item.filename !== image.filename))}
          >
            <X size={13} />
          </button>
        </div>
      ))}
      {Array.from({ length: pending }, (_, index) => (
        <div key={index} className="flex size-18 items-center justify-center rounded border border-line text-pen" role="status" aria-label="正在解析上传">
          <span className="spinner" />
        </div>
      ))}
      <button
        type="button"
        disabled={disabled}
        onClick={() => input.current?.click()}
        className="flex min-h-11 flex-1 items-center gap-2.5 rounded px-2 text-left text-sm text-muted hover:text-pen disabled:text-faint"
      >
        <FileUp size={19} className="shrink-0" />
        <span>
          <span className="font-medium">{label}</span>
          <span className="block text-xs text-faint">支持拖入、粘贴或拍照：PNG / JPEG / WebP（≤ 10 MB）或扫描 PDF（≤ 25 MB / 20 页内）</span>
        </span>
      </button>
      <input
        ref={input}
        type="file"
        accept={ACCEPT}
        multiple
        hidden
        onChange={(event) => {
          void add([...(event.target.files ?? [])]);
          event.target.value = '';
        }}
      />
    </div>
  );
}

export function ImageStrip({ filenames }: { filenames: string[] | null | undefined }) {
  if (!filenames?.length) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {filenames.map((name, index) => (
        <a key={name} href={uploadUrl(name)} target="_blank" rel="noreferrer" title="在新标签页打开原图">
          <img src={uploadUrl(name)} alt={`附图 ${index + 1}`} loading="lazy" className="size-20 rounded border border-line-strong object-cover" />
        </a>
      ))}
    </div>
  );
}
