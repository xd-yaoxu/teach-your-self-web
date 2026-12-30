import type {
  ApiEndpoint, ChapterStatus, CourseMode, FlashcardFocusMode, FlashcardRating, FlashcardSource, Foundation, HandoutKind, Level, MaterialFileType, RawErrorItem, ReviewResult, TaskStatus,
} from './types';

export const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ');

export const LEVELS: Level[] = ['本科专业课', '考研公共课', '考研专业课', '期末突击'];

export const MODE_LABEL: Record<CourseMode, string> = {
  self_study: '长期自学',
  exam_prep: '备考',
  review: '复习巩固',
};

export const FOUNDATION_LABEL: Record<Foundation, string> = {
  zero: '零基础',
  basic: '有基础',
  sprint: '冲刺提分',
};

export const CHAPTER_STATUS: Record<ChapterStatus, string> = {
  not_started: '未开始',
  in_progress: '学习中',
  needs_review: '待巩固',
  mastered: '已掌握',
};

export const TASK_STATUS: Record<TaskStatus, string> = {
  pending: '待开始',
  in_progress: '进行中',
  pending_verification: '待验收',
  completed: '已完成',
};

export const KIND_LABEL: Record<HandoutKind, string> = {
  handout: '新课讲义',
  review: '复习讲义',
  chapter_check: '章节验收卷',
  special: '专项突破',
};

export const REVIEW_LABEL: Record<ReviewResult, string> = {
  independent_correct: '独立做对',
  hinted_correct: '看提示做对',
  still_wrong: '仍不会',
};

export const RATING_LABEL: Record<FlashcardRating, string> = {
  forgot: '不会',
  vague: '模糊',
  known: '记住了',
};

export const CARD_SOURCE: Record<FlashcardSource, string> = {
  manual: '手动新建',
  handout: '来自讲义',
  error: '来自错题',
  textbook: '来自教材或资料',
  ai: 'AI 主题',
};

/** What the generated cards should drill. `short` is for tags. */
export const FOCUS_MODE: Record<FlashcardFocusMode, { label: string; short: string; note: string }> = {
  formulas_theorems: { label: '公式与定理', short: '公式定理', note: '条件、结论、变形、反例' },
  memorization: { label: '记忆性知识点', short: '记忆要点', note: '概念要点、时间脉络、精准挖空' },
  exam_key_points: { label: '考前高频考点', short: '高频考点', note: '必背采分点、设问与易错坑' },
  balanced: { label: '综合均衡', short: '综合', note: '概念、思路和易错点都兼顾' },
};

// ───────────────────────────── Study materials

export const MATERIAL_LABEL: Record<MaterialFileType, string> = {
  pdf: 'PDF',
  pptx: 'PPTX',
  docx: 'DOCX',
  markdown: 'Markdown',
  text: 'TXT',
  code: '代码',
};

export const MATERIAL_EXTENSIONS: Record<MaterialFileType, readonly string[]> = {
  pdf: ['.pdf'],
  pptx: ['.pptx'],
  docx: ['.docx'],
  markdown: ['.md', '.markdown'],
  text: ['.txt'],
  code: [
    '.py', '.c', '.cpp', '.cc', '.cxx', '.h', '.hpp', '.java', '.js', '.jsx', '.ts', '.tsx', '.go', '.rs',
    '.sql', '.json', '.yaml', '.yml', '.sh', '.css', '.html',
  ],
};
const SUPPORTED = Object.values(MATERIAL_EXTENSIONS).flat();
const LEGACY_OFFICE = ['.ppt', '.doc', '.xls'];

/** For file inputs. The old Office formats can be picked too: greyed out they would leave the student guessing, picked they get the way out. */
export const MATERIAL_ACCEPT = [...SUPPORTED, ...LEGACY_OFFICE].join(',');
export const MATERIAL_FORMATS = 'PDF、PPTX、DOCX、Markdown、TXT 和常见代码文件';
/** Upload limits in MB: files kept with a course, and files only read once for flashcards. */
export const SHELF_LIMIT = 150;
export const FLASHCARD_LIMIT = 50;

/** Why a file cannot be uploaded, or null when it can. */
export function materialProblem(file: File, limit: number): string | null {
  const ext = /\.[^.]+$/.exec(file.name.toLowerCase())?.[0] ?? '';
  if (LEGACY_OFFICE.includes(ext)) return '暂不支持旧版二进制 .ppt/.doc，请在 WPS 或 Office 中另存为 .pptx/.docx 或 PDF 后再上传。';
  if (!SUPPORTED.includes(ext)) return `暂不支持这种格式，可以上传 ${MATERIAL_FORMATS}。`;
  return file.size > limit * 1024 * 1024 ? `单个文件不能超过 ${limit} MB，请拆分或压缩后再试。` : null;
}

interface MaterialState {
  file_type?: MaterialFileType;
  has_text_layer: boolean;
}

export const materialKind = (item: MaterialState): MaterialFileType => item.file_type ?? 'pdf';
/** Pages that are only images. A vision model can read them, a few at a time. */
export const isScannedPdf = (item: MaterialState) => materialKind(item) === 'pdf' && !item.has_text_layer;
/** Slides that are only images. Nothing can read them until they are exported as a PDF. */
export const isPictureDeck = (item: MaterialState) => materialKind(item) === 'pptx' && !item.has_text_layer;
export const PICTURE_DECK_HINT = '这份 PPTX 读不到文字，可能整页都是截图。请在 Office 或 WPS 里导出为 PDF 再上传，就能交给识图引擎。';

/** "PPTX · 24 页", plus what is wrong with it. */
export const materialSummary = (item: MaterialState & { page_count: number }) =>
  [MATERIAL_LABEL[materialKind(item)], `${item.page_count} 页`, isScannedPdf(item) && '扫描版', isPictureDeck(item) && '无文字层'].filter(Boolean).join(' · ');

export function providerLabel(id: string | null | undefined, endpoints: ApiEndpoint[] = []): string {
  if (!id || id === 'manual_relay') return '手工中转';
  if (id === 'codex_cli') return 'Codex CLI';
  if (id.startsWith('api:')) {
    const target = id.slice(4);
    const found = endpoints.find((ep) => ep.id === target);
    return found ? found.name : 'API 接口';
  }
  return id;
}

export function isLocalBaseUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '::1';
  } catch {
    return false;
  }
}

export const entries = <K extends string, V>(map: Record<K, V>) => Object.entries(map) as [K, V][];

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];
const pad = (value: number) => String(value).padStart(2, '0');

/** Dates without a time are local calendar days. new Date('2026-01-01') would read them as UTC. */
export function parseDay(value: string): Date {
  const [year, month, day] = value.slice(0, 10).split('-').map(Number);
  return new Date(year, month - 1, day);
}

export const isoDay = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
export const today = () => isoDay(new Date());

export function addDays(day: string, count: number): string {
  const date = parseDay(day);
  date.setDate(date.getDate() + count);
  return isoDay(date);
}

export const dayDiff = (from: string, to: string) =>
  Math.round((parseDay(to).getTime() - parseDay(from).getTime()) / 86_400_000);

export const shortDay = (day: string) => {
  const date = parseDay(day);
  return `${date.getMonth() + 1}/${date.getDate()}`;
};

export const weekday = (day: string) => `周${WEEKDAYS[parseDay(day).getDay()]}`;

export function relativeDay(day: string, base = today()): string {
  const diff = dayDiff(base, day);
  if (diff === 0) return '今天';
  if (diff === 1) return '明天';
  if (diff === -1) return '昨天';
  return diff > 0 ? `${diff} 天后` : `${-diff} 天前`;
}

export function dueText(day: string | null, base = today()): string {
  if (!day) return '无待复习';
  const diff = dayDiff(base, day);
  if (diff < 0) return `逾期 ${-diff} 天`;
  return diff === 0 ? '今天到期' : `${relativeDay(day, base)}复习`;
}

export function stamp(value: string | null | undefined): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function fileSize(bytes: number): string {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export const safeFilename = (name: string) => name.replace(/[\\/:*?"<>|]+/g, '_').trim() || '未命名';

/** The next lesson number after the highest D-number already used. */
export function nextDayLabel(labels: string[]): string {
  const highest = labels.reduce((max, label) => Math.max(max, Number(/^D(\d+)$/i.exec(label)?.[1] ?? 0)), 0);
  return `D${String(highest + 1).padStart(3, '0')}`;
}

/** Model output may hold a string, a number or a small object where text is expected. */
export function toText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) return value.map(toText).filter(Boolean).join('\n');
  const record = value as Record<string, unknown>;
  const heading = toText(record.title ?? record.name ?? record.topic ?? record.point);
  const rest = toText(record.detail ?? record.description ?? record.reason ?? record.content ?? record.text ?? record.action);
  if (heading || rest) return [heading && rest ? `**${heading}** ${rest}` : heading || rest].join('');
  return Object.values(record).map(toText).filter(Boolean).join('；');
}

const ERROR_FIELDS = [
  'chapter_name', 'error_type', 'source_ref', 'question_md', 'wrong_step', 'root_cause', 'correct_approach',
] as const;
export type ErrorDraft = Partial<Record<(typeof ERROR_FIELDS)[number], string>>;

export function toErrorDraft(raw: RawErrorItem | null | undefined): ErrorDraft {
  const draft: ErrorDraft = {};
  for (const field of ERROR_FIELDS) {
    const text = toText(raw?.[field]).trim();
    if (text) draft[field] = text;
  }
  return draft;
}

export const REQUIRED_ERROR_FIELDS = ['chapter_name', 'error_type', 'question_md', 'root_cause', 'correct_approach'] as const;
export const isCompleteError = (draft: ErrorDraft) => REQUIRED_ERROR_FIELDS.every((field) => draft[field]);
