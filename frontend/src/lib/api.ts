export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

const FIELD_LABELS: Record<string, string> = {
  title: '标题',
  subject: '学科',
  daily_minutes: '每日时长',
  exam_date: '考试日期',
  start_date: '开始日期',
  end_date: '结束日期',
  scheduled_date: '日期',
  day_label: '课次编号',
  topic: '主题',
  estimated_minutes: '预计用时',
  order_index: '序号',
  chapter_name: '所在章节',
  error_type: '错题类型',
  question_md: '题干',
  root_cause: '错因',
  correct_approach: '正确思路',
  markdown_content: '正文',
  mindmap: '导图',
  mindmap_json: '导图',
  nodes: '导图节点',
  habit_label: '习惯标签',
  front_md: '正面',
  back_md: '背面',
  hint_md: '提示',
  cloze_keywords: '挖空词',
  tags: '标签',
  count: '数量',
  start_page: '起始页',
  end_page: '结束页',
};

/** FastAPI returns a string for business errors and a list for validation errors. */
function describe(detail: unknown): string | null {
  if (typeof detail === 'string' && detail.trim()) return detail;
  if (!Array.isArray(detail)) return null;
  const parts = detail.map((entry) => {
    const { loc, msg } = entry as { loc?: unknown[]; msg?: string };
    const names = (loc ?? []).filter((key): key is string => typeof key === 'string' && key !== 'body');
    const field = names.map((key) => FIELD_LABELS[key] ?? key).pop();
    const text = (msg ?? '格式不正确').replace(/^Value error, /, '');
    return field ? `${field}：${text}` : text;
  });
  return parts.join('；') || null;
}

const OFFLINE = '后端没有响应。请确认服务已在 127.0.0.1:8000 启动，然后重试。';

async function fail(response: Response): Promise<never> {
  let payload: { detail?: unknown; code?: string } | null = null;
  try {
    payload = await response.json();
  } catch {
    // The dev proxy answers with an empty 5xx body when the backend is down.
  }
  const message = describe(payload?.detail) ?? (response.status >= 500 ? OFFLINE : `请求失败（HTTP ${response.status}）`);
  throw new ApiError(message, response.status, payload?.code);
}

const listeners = new Set<() => void>();

/** Runs after every successful save, for parts of the page that outlive the current view. Returns the unsubscriber. */
export function onDataChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

async function send(path: string, init: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, init);
  } catch {
    throw new ApiError(OFFLINE, 0, 'NETWORK');
  }
  if (!response.ok) return fail(response);
  if (init.method !== 'GET') listeners.forEach((listener) => listener());
  return response;
}

async function json<T>(method: string, path: string, body?: unknown): Promise<T> {
  const response = await send(path, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return response.json() as Promise<T>;
}

type Query = Record<string, string | boolean | null | undefined>;

export function withQuery(path: string, query: Query): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '' && value !== false) params.set(key, String(value));
  }
  const text = params.toString();
  return text ? `${path}?${text}` : path;
}

function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export const api = {
  get: <T>(path: string, query: Query = {}) => json<T>('GET', withQuery(path, query)),
  post: <T>(path: string, body: unknown = {}) => json<T>('POST', path, body),
  patch: <T>(path: string, body: unknown) => json<T>('PATCH', path, body),
  remove: (path: string) => json<{ deleted: boolean; id: string }>('DELETE', path),

  async upload<T>(path: string, file: File, fields?: Record<string, string>): Promise<T> {
    const form = new FormData();
    form.append('file', file);
    if (fields) {
      for (const [key, value] of Object.entries(fields)) form.append(key, value);
    }
    const response = await send(path, { method: 'POST', body: form });
    return response.json() as Promise<T>;
  },

  /**
   * PDF routes answer 200 with JSON when no LaTeX compiler exists, so the content type decides.
   * Returns the fallback message in that case, or null once the download has started.
   */
  async download(path: string, filename: string): Promise<string | null> {
    const response = await send(path, { method: 'GET' });
    if ((response.headers.get('content-type') ?? '').includes('application/json')) {
      const payload = (await response.json()) as { message?: string };
      return payload.message ?? '当前环境无法生成 PDF。';
    }
    saveBlob(await response.blob(), filename);
    return null;
  },

  /** Saves whatever comes back, JSON included, under the server's own file name. Returns that name. */
  async save(path: string, fallbackName: string): Promise<string> {
    const response = await send(path, { method: 'GET' });
    const name = /filename="?([^";]+)"?/i.exec(response.headers.get('content-disposition') ?? '')?.[1] ?? fallbackName;
    saveBlob(await response.blob(), name);
    return name;
  },
};

export const errorText = (error: unknown): string =>
  error instanceof Error && error.message ? error.message : '出现未知错误，请重试。';

export const uploadUrl = (filename: string) => `/api/tutor/uploads/${encodeURIComponent(filename)}`;

export const relayImageUrl = (filename: string, download = false, page?: number) => {
  const params = new URLSearchParams();
  if (download) params.set('download', '1');
  if (page && page > 0) params.set('page', String(page));
  const query = params.toString();
  return `/api/ai/relay-images/${encodeURIComponent(filename)}${query ? `?${query}` : ''}`;
};
