import { FileUp, HardDriveDownload, ShieldCheck } from 'lucide-react';
import { useRef, useState } from 'react';
import { useAppData } from '../app/data';
import { useFeedback } from '../app/feedback';
import { api } from '../lib/api';
import { cx, isoDay, stamp } from '../lib/format';
import type { BackupImportResult, BackupPreview, Settings } from '../lib/types';
import { Button, Checkbox, Modal, Notice, SectionTitle, Tag } from './ui';

/** Backup tables in reading order. The last few only appear when one side holds something. */
const TABLES: { key: string; label: string; minor?: boolean }[] = [
  { key: 'courses', label: '课程' },
  { key: 'chapters', label: '章节' },
  { key: 'daily_tasks', label: '任务' },
  { key: 'handouts', label: '讲义' },
  { key: 'error_items', label: '错题' },
  { key: 'flashcards', label: '闪卡' },
  { key: 'flashcard_reviews', label: '闪卡复习记录', minor: true },
  { key: 'tutor_sessions', label: '导学与复盘' },
  { key: 'study_logs', label: '学习记录' },
  { key: 'handout_qa', label: '讲义答疑', minor: true },
  { key: 'careless_logs', label: '粗心记录', minor: true },
  { key: 'textbooks', label: '教材目录', minor: true },
  { key: 'app_settings', label: '引擎与系统设置', minor: true },
];

type ImportMode = 'merge' | 'replace';
interface Picked {
  name: string;
  backup: unknown;
  preview: BackupPreview;
}

function useExport() {
  const { toast, fail } = useFeedback();
  const [exporting, setExporting] = useState(false);
  const exportNow = async () => {
    setExporting(true);
    try {
      const name = await api.save('/system/backup/export?include_settings=true&download=true', `teach-your-self-backup-${isoDay(new Date())}.json`);
      toast({ title: '备份已下载', body: name });
    } catch (error) {
      fail(error, '备份没有导出');
    } finally {
      setExporting(false);
    }
  };
  return { exporting, exportNow };
}

export function BackupSection() {
  const { toast, fail } = useFeedback();
  const { exporting, exportNow } = useExport();
  const input = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  const [picked, setPicked] = useState<Picked | null>(null);

  const read = async (file: File) => {
    setReading(true);
    try {
      let backup: unknown;
      try {
        backup = JSON.parse(await file.text());
      } catch {
        toast({ tone: 'bad', title: '这个文件读不出来', body: `「${file.name}」不是完整的 JSON，请选择从这里导出的备份文件。` });
        return;
      }
      setPicked({ name: file.name, backup, preview: await api.post<BackupPreview>('/system/backup/preview', { backup }) });
    } catch (error) {
      fail(error, '这份备份不能导入');
    } finally {
      setReading(false);
    }
  };

  return (
    <section className="mt-8">
      <SectionTitle>本地数据备份与恢复</SectionTitle>
      <div className="sheet grid divide-line max-sm:divide-y sm:grid-cols-2 sm:divide-x">
        <div className="flex flex-col items-start gap-4 p-5">
          <div className="flex-1">
            <h3 className="font-semibold">导出备份</h3>
            <p className="mt-1 text-sm leading-relaxed text-muted">课程、讲义、错题、闪卡和学习记录存成一个带时间的 .json 文件。不含教材与图片原文件，单次最多支持 20 万条记录。</p>
            <p className="mt-2 flex items-start gap-1.5 text-[13px] leading-relaxed text-ok">
              <ShieldCheck size={15} className="mt-0.5 shrink-0" aria-hidden />
              已自动脱敏剔除所有 API 密钥，可放心存档或换机迁移。
            </p>
          </div>
          <Button variant="primary" icon={<HardDriveDownload size={16} />} busy={exporting} onClick={exportNow}>一键导出备份</Button>
        </div>
        <div className="flex flex-col items-start gap-4 p-5">
          <div className="flex-1">
            <h3 className="font-semibold">导入恢复</h3>
            <p className="mt-1 text-sm leading-relaxed text-muted">选好文件后先对照条目数，确认了才会写入。教材与参考资料原文件、上传的图片都不在备份里，换机时请另外拷贝 data 下的 textbooks 和 uploads 两个文件夹。</p>
          </div>
          <Button icon={<FileUp size={16} />} busy={reading} onClick={() => input.current?.click()}>选择备份文件</Button>
          <input
            ref={input}
            type="file"
            accept=".json,application/json"
            className="hidden"
            aria-label="选择备份文件"
            onChange={(event) => {
              const file = event.target.files?.[0];
              // Cleared so that picking the same file again still counts as a change.
              event.target.value = '';
              if (file) void read(file);
            }}
          />
        </div>
      </div>
      {picked && <ImportModal {...picked} onClose={() => setPicked(null)} />}
    </section>
  );
}

function CountTable({ columns, rows }: { columns: [string, string]; rows: { label: string; left: number; right: number; alert?: boolean }[] }) {
  return (
    <div className="overflow-hidden rounded-ctl border border-line">
      <table className="w-full text-sm">
        <thead>
          <tr className="bg-well text-[13px] text-muted">
            <th scope="col" className="px-4 py-2 text-left font-medium">条目</th>
            {columns.map((name) => <th key={name} scope="col" className="w-24 px-4 py-2 text-right font-medium">{name}</th>)}
          </tr>
        </thead>
        <tbody className="divide-y divide-line border-t border-line">
          {rows.map(({ label, left, right, alert }) => (
            <tr key={label}>
              <th scope="row" className="px-4 py-1.5 text-left font-normal">{label}</th>
              <td className={cx('px-4 py-1.5 text-right font-num text-base', left ? 'font-bold' : 'text-faint')}>{left}</td>
              <td className={cx('px-4 py-1.5 text-right font-num text-base', alert ? 'font-bold text-mark' : right ? undefined : 'text-faint')}>{right}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ImportModal({ name, backup, preview, onClose }: Picked & { onClose: () => void }) {
  const { reloadCourses, setSettings } = useAppData();
  const { fail } = useFeedback();
  const { exporting, exportNow } = useExport();
  const [mode, setMode] = useState<ImportMode>('merge');
  const [keepSettings, setKeepSettings] = useState(true);
  const [understood, setUnderstood] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<BackupImportResult | null>(null);
  const replacing = mode === 'replace';

  const pair = (left: Record<string, number>, right: Record<string, number>) =>
    TABLES.map(({ key, label, minor }) => ({ label, minor, left: left[key] ?? 0, right: right[key] ?? 0 })).filter((row) => !row.minor || row.left || row.right);
  const compared = pair(preview.counts, preview.current_counts).map((row) => ({ ...row, alert: replacing && row.right > row.left }));
  const local = TABLES.reduce((sum, { key }) => sum + (key === 'app_settings' ? 0 : (preview.current_counts[key] ?? 0)), 0);

  const submit = async () => {
    setBusy(true);
    try {
      const response = await api.post<BackupImportResult>('/system/backup/import', { backup, mode, preserve_api_settings: keepSettings });
      setResult(response);
      // The import itself is done; a failed refresh only means this page is a little behind.
      await Promise.all([reloadCourses(), api.get<Settings>('/settings').then(setSettings, () => undefined)]);
    } catch (error) {
      fail(error, '备份没有导入');
    } finally {
      setBusy(false);
    }
  };

  if (result) {
    return (
      <Modal title="导入完成" onClose={onClose} footer={<Button variant="primary" onClick={onClose}>完成</Button>}>
        <p className="mb-4 text-sm text-muted">
          导入了 <strong className="font-num text-lg text-ok">{result.total_imported}</strong> 条，跳过 <strong className="font-num text-lg text-ink">{result.total_skipped}</strong> 条
          {result.total_skipped > 0 && (result.mode === 'merge' ? '。跳过的是本机已有的条目，内容没有改动' : '。跳过的是保留下来的本机设置')}。
        </p>
        <CountTable columns={['导入', '跳过']} rows={pair(result.imported, result.skipped)} />
        <Warnings items={result.warnings} />
      </Modal>
    );
  }

  return (
    <Modal
      title="核对这份备份"
      sticky
      onClose={() => !busy && onClose()}
      footer={
        <>
          <Button disabled={busy} onClick={onClose}>取消</Button>
          <Button variant={replacing ? 'danger' : 'primary'} busy={busy} disabled={!preview.valid || (replacing && !understood)} onClick={submit}>
            {busy ? '正在导入' : replacing ? '清空并覆盖' : '合并导入'}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <div>
          <p className="text-sm font-semibold break-all">{name}</p>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-[13px] text-muted">
            {stamp(preview.exported_at) ? `${stamp(preview.exported_at)} 导出` : '没有写明导出时间'}
            <Tag tone={preview.sanitized ? 'ok' : 'warn'}>{preview.sanitized ? '不含 API 密钥' : '没有脱敏标记'}</Tag>
          </p>
        </div>

        <CountTable columns={['备份里', '本机现有']} rows={compared} />
        <Warnings items={preview.warnings} />

        <fieldset disabled={busy} className="space-y-2">
          <legend className="mb-2 text-[13px] font-medium text-muted">怎么导入</legend>
          {([
            ['merge', '安全合并', '只补上本机没有的条目，已有的一条都不改。'],
            ['replace', '完全覆盖', '先清空本机的学习数据，再写入备份。'],
          ] as const).map(([value, label, note]) => (
            <label
              key={value}
              className={cx(
                'flex cursor-pointer items-start gap-3 rounded-ctl border px-4 py-3 transition-colors',
                mode !== value ? 'border-line-strong hover:border-pen' : value === 'replace' ? 'border-mark bg-mark-soft/50' : 'border-pen bg-pen-soft/50',
              )}
            >
              <input
                type="radio"
                name="backup-import-mode"
                className={cx('mt-1 size-4 shrink-0', value === 'replace' ? 'accent-(--red)' : 'accent-(--pen)')}
                checked={mode === value}
                onChange={() => {
                  setMode(value);
                  setUnderstood(false);
                }}
              />
              <span className="min-w-0 text-sm">
                <span className="font-semibold">{label}</span>
                {value === 'merge' && <Tag tone="ok" className="ml-2">推荐</Tag>}
                <span className="mt-0.5 block text-muted">{note}</span>
              </span>
            </label>
          ))}
        </fieldset>

        {replacing && (
          <Notice
            tone="bad"
            title={local ? `本机现有的 ${local} 条数据会被清空` : '本机的学习数据会被清空'}
            action={<Button size="sm" busy={exporting} onClick={exportNow}>先导出当前数据</Button>}
          >
            导入后无法撤销。{compared.some((row) => row.alert) && '上表标红的几类，本机比备份里多。'}
            <Checkbox checked={understood} disabled={busy} onChange={setUnderstood} className="mt-1 font-medium">我知道会清空，继续覆盖</Checkbox>
          </Notice>
        )}

        <Checkbox checked={keepSettings} disabled={busy} onChange={setKeepSettings}>
          <span className="font-medium">保留当前机器的 API 密钥与引擎设置</span>
          <span className="block text-[13px] text-muted">
            {keepSettings
              ? '备份里的引擎设置会跳过，本机的密钥照常可用。'
              : replacing
                ? '会换成备份里的引擎设置。备份不含密钥，导入后需要重新填写。'
                : '本机还没有引擎设置时，才会写入备份里的那份，密钥需要重新填写。'}
          </span>
        </Checkbox>
      </div>
    </Modal>
  );
}

const Warnings = ({ items }: { items: string[] }) =>
  items.length > 0 && (
    <Notice tone="warn" className="mt-4">
      {items.map((text) => <p key={text}>{text}</p>)}
    </Notice>
  );
