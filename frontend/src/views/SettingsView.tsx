import { BookmarkCheck, Eye, EyeOff, MonitorDown, Pencil, PlugZap, Plus, RefreshCw, RotateCcw, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useAppData } from '../app/data';
import { useFeedback } from '../app/feedback';
import { canInstall, promptInstall } from '../app/install';
import type { Theme } from '../app/theme';
import { BackupSection } from '../components/BackupSection';
import { ThemeSwitch } from '../components/Shell';
import {
  Button, Checkbox, Empty, IconButton, Loading, LoadError, Modal, Notice, PageHeader, SectionTitle, Select, Tag, TextInput,
} from '../components/ui';
import { api, errorText, onDataChange } from '../lib/api';
import { isLocalBaseUrl, providerLabel } from '../lib/format';
import { useLoad } from '../lib/hooks';
import { navigate, useRoute } from '../lib/router';
import type { ApiEndpoint, DemoStatus, ProviderName, Settings, VisionProviderName } from '../lib/types';

export default function SettingsView({ theme, setTheme }: { theme: Theme; setTheme: (theme: Theme) => void }) {
  const { settings, setSettings, online } = useAppData();
  const [error, setError] = useState<string | null>(null);
  const load = async () => {
    try {
      setSettings(await api.get<Settings>('/settings'));
      setError(null);
    } catch (reason) {
      setError(errorText(reason));
    }
  };
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [online]);

  return (
    <div className="max-w-[58rem]">
      <PageHeader title="引擎与设置">
        统一管理各家 API 的 Base URL 与密钥，也可启用本机 Codex CLI；不填任何密钥时默认用手工中转即可完整使用。
      </PageHeader>
      {!settings ? (
        error ? <LoadError message={error} onRetry={load} /> : <div className="sheet"><Loading rows={6} /></div>
      ) : (
        <div className="space-y-8">
          <Defaults settings={settings} />
          <EndpointsSection settings={settings} />
          <CodexSection settings={settings} />
        </div>
      )}
      <div className="mt-8 grid items-start gap-8 md:grid-cols-2">
        <SystemStatus />
        <section>
          <SectionTitle>外观与安装</SectionTitle>
          <div className="sheet space-y-4 p-5">
            <div className="max-w-56"><ThemeSwitch theme={theme} setTheme={setTheme} /></div>
            <Install />
          </div>
        </section>
      </div>
      <BackupSection />
      <DemoData pageReady={Boolean(settings || error)} />
    </div>
  );
}

function useSave() {
  const { setSettings } = useAppData();
  const { toast, fail } = useFeedback();
  const [saving, setSaving] = useState(false);
  const save = async (patch: Record<string, unknown>, title = '设置已保存') => {
    setSaving(true);
    try {
      setSettings(await api.patch<Settings>('/settings', patch));
      toast({ title });
      return true;
    } catch (error) {
      fail(error, '设置没有保存');
      return false;
    } finally {
      setSaving(false);
    }
  };
  return { save, saving };
}

function Defaults({ settings }: { settings: Settings }) {
  const { save, saving } = useSave();
  const endpoints = settings.api_endpoints;
  const textOptions: [ProviderName, string][] = [
    ['manual_relay', '手工中转（免密钥）'],
    ...endpoints.map((ep): [ProviderName, string] => [`api:${ep.id}`, `${ep.name}（${ep.model}）`]),
    ['codex_cli', `Codex CLI${settings.codex_cli.enabled ? '' : '（未启用）'}`],
  ];
  const visionOptions: [VisionProviderName, string][] = [
    ['manual_relay', '手工中转（免密钥）'],
    ...endpoints
      .filter((ep) => ep.supports_vision)
      .map((ep): [VisionProviderName, string] => [`api:${ep.id}`, `${ep.name}（${ep.model}）`]),
  ];

  return (
    <section>
      <SectionTitle>默认引擎</SectionTitle>
      <div className="sheet grid gap-5 p-5 sm:grid-cols-2">
        <Select<ProviderName>
          label="文字任务"
          value={settings.default_text_provider}
          disabled={saving}
          onChange={(value) => save({ default_text_provider: value }, `文字任务改用 ${providerLabel(value, endpoints)}`)}
          options={textOptions}
          hint="写讲义、排计划、出改编题。每次发起任务时也可以临时切换。"
        />
        <Select<VisionProviderName>
          label="带图片的任务"
          value={settings.default_vision_provider}
          disabled={saving}
          onChange={(value) => save({ default_vision_provider: value }, `识图任务改用 ${providerLabel(value, endpoints)}`)}
          options={visionOptions}
          hint="拍照答疑、手写批改、试卷复盘。仅列出已勾选「支持识图」的 API 接口与手工中转。"
        />
      </div>
    </section>
  );
}

interface EndpointPreset {
  label: string;
  name: string;
  base_url: string;
  model: string;
  fallback_model: string;
  supports_vision: boolean;
  note?: string;
}

const PRESETS: EndpointPreset[] = [
  {
    label: 'DeepSeek',
    name: 'DeepSeek',
    base_url: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    fallback_model: '',
    supports_vision: false,
  },
  {
    label: 'Google Gemini',
    name: 'Google Gemini',
    base_url: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-4-hydrogen',
    fallback_model: 'gemini-helium',
    supports_vision: true,
    note: '填 Google 官方地址时自动走原生多模态协议，触发 429 限流会自动降级到备用模型。',
  },
  {
    label: 'OpenRouter',
    name: 'OpenRouter',
    base_url: 'https://openrouter.ai/api/v1',
    model: 'deepseek/deepseek-chat',
    fallback_model: '',
    supports_vision: true,
  },
  {
    label: 'Ollama 本地',
    name: 'Ollama 本地',
    base_url: 'http://127.0.0.1:11434/v1',
    model: 'qwen3:8b',
    fallback_model: '',
    supports_vision: false,
    note: '本机 Ollama 无需填写密钥，模型名需与 ollama list 一致。',
  },
  {
    label: '自定义中转',
    name: '自定义 API',
    base_url: 'https://',
    model: 'gpt-4o-mini',
    fallback_model: '',
    supports_vision: true,
  },
];

function EndpointsSection({ settings }: { settings: Settings }) {
  const { setSettings } = useAppData();
  const { toast, fail, confirm } = useFeedback();
  const [editing, setEditing] = useState<ApiEndpoint | 'new' | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, { ok: boolean; text: string }>>({});

  const testEndpoint = async (ep: ApiEndpoint) => {
    setTestingId(ep.id);
    setTestResults((prev) => {
      const next = { ...prev };
      delete next[ep.id];
      return next;
    });
    try {
      const res = await api.post<{ model?: string; warnings?: string[] }>('/settings/test-provider', {
        provider: `api:${ep.id}`,
      });
      const text = ['连接正常', res.model && `模型 ${res.model}`, ...(res.warnings ?? [])].filter(Boolean).join('，');
      setTestResults((prev) => ({ ...prev, [ep.id]: { ok: true, text } }));
    } catch (error) {
      setTestResults((prev) => ({ ...prev, [ep.id]: { ok: false, text: errorText(error) } }));
    } finally {
      setTestingId(null);
    }
  };

  const removeEndpoint = async (ep: ApiEndpoint) => {
    const ok = await confirm({
      title: `删除接口「${ep.name}」？`,
      body: '如果默认文字或识图引擎正指向此接口，会自动回退为手工中转。',
      confirmLabel: '删除接口',
      danger: true,
    });
    if (!ok) return;
    try {
      setSettings(await api.remove(`/settings/endpoints/${encodeURIComponent(ep.id)}`) as unknown as Settings);
      toast({ title: `已删除「${ep.name}」` });
    } catch (error) {
      fail(error, '接口没有删除');
    }
  };

  return (
    <section>
      <SectionTitle
        aside={
          <Button variant="primary" size="sm" icon={<Plus size={15} />} onClick={() => setEditing('new')}>
            添加接口
          </Button>
        }
      >
        API 接口（Base URL 与密钥）
      </SectionTitle>
      <div className="sheet divide-y divide-line">
        {settings.api_endpoints.length === 0 ? (
          <Empty
            title="还没有配置 API 接口"
            action={<Button variant="primary" icon={<Plus size={16} />} onClick={() => setEditing('new')}>添加第一个接口</Button>}
          >
            支持 DeepSeek、Google Gemini、OpenRouter、各类兼容中转站与本地 Ollama；不配置也可以直接用手工中转。
          </Empty>
        ) : (
          settings.api_endpoints.map((ep) => {
            const ref = `api:${ep.id}`;
            const local = isLocalBaseUrl(ep.base_url);
            const isTextDefault = settings.default_text_provider === ref;
            const isVisionDefault = settings.default_vision_provider === ref;
            const result = testResults[ep.id];
            return (
              <div key={ep.id} className="px-5 py-4">
                <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
                  <div className="min-w-0 flex-1 basis-60">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-[15px] font-bold">{ep.name}</h3>
                      {ep.has_api_key ? (
                        <Tag tone="ok">密钥 {ep.api_key}</Tag>
                      ) : local ? (
                        <Tag tone="ok">本地免密</Tag>
                      ) : (
                        <Tag>未填密钥</Tag>
                      )}
                      {ep.supports_vision && <Tag tone="pen">支持识图</Tag>}
                      {isTextDefault && <Tag tone="warn">默认文字</Tag>}
                      {isVisionDefault && <Tag tone="warn">默认识图</Tag>}
                    </div>
                    <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                      <span className="font-mono break-all">{ep.base_url}</span>
                      <span>模型：<strong className="font-mono font-medium text-ink">{ep.model}</strong></span>
                      {ep.fallback_model && (
                        <span>429 备用：<span className="font-mono text-ink">{ep.fallback_model}</span></span>
                      )}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button
                      size="sm"
                      icon={<PlugZap size={14} />}
                      busy={testingId === ep.id}
                      onClick={() => void testEndpoint(ep)}
                    >
                      测试
                    </Button>
                    <IconButton label={`编辑 ${ep.name}`} onClick={() => setEditing(ep)}>
                      <Pencil size={15} />
                    </IconButton>
                    <IconButton label={`删除 ${ep.name}`} onClick={() => void removeEndpoint(ep)}>
                      <Trash2 size={15} />
                    </IconButton>
                  </div>
                </div>
                {result && (
                  <p role="status" className={`mt-2 text-xs ${result.ok ? 'text-ok' : 'text-mark'}`}>
                    {result.text}
                  </p>
                )}
              </div>
            );
          })
        )}
      </div>

      {editing && (
        <EndpointModal
          endpoint={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </section>
  );
}

function EndpointModal({ endpoint, onClose }: { endpoint: ApiEndpoint | null; onClose: () => void }) {
  const { setSettings } = useAppData();
  const { toast, fail, confirm } = useFeedback();
  const [name, setName] = useState(endpoint?.name ?? '');
  const [baseUrl, setBaseUrl] = useState(endpoint?.base_url ?? '');
  const [apiKey, setApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [clearKey, setClearKey] = useState(false);
  const [model, setModel] = useState(endpoint?.model ?? '');
  const [fallbackModel, setFallbackModel] = useState(endpoint?.fallback_model ?? '');
  const [supportsVision, setSupportsVision] = useState(endpoint?.supports_vision ?? false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [fetchedModels, setFetchedModels] = useState<string[]>([]);
  const [modelFilter, setModelFilter] = useState('');
  const [modelError, setModelError] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);

  const local = isLocalBaseUrl(baseUrl);
  const activePreset = PRESETS.find((p) => p.base_url === baseUrl.trim());
  const canSubmit = Boolean(name.trim() && baseUrl.trim() && model.trim());
  const canFetchModels = Boolean(baseUrl.trim() && /^https?:\/\//i.test(baseUrl.trim()));
  const filteredModels = fetchedModels.filter((m) =>
    !modelFilter.trim() || m.toLowerCase().includes(modelFilter.trim().toLowerCase()),
  );

  const applyPreset = (preset: EndpointPreset) => {
    setName(preset.name);
    setBaseUrl(preset.base_url);
    setModel(preset.model);
    setFallbackModel(preset.fallback_model);
    setSupportsVision(preset.supports_vision);
    setFetchedModels([]);
    setModelFilter('');
    setModelError(null);
    setTestResult(null);
  };

  const handleFetchModels = async () => {
    setFetchingModels(true);
    setModelError(null);
    try {
      const cleanedKey = apiKey.trim();
      const res = await api.post<{ models: string[]; count: number }>('/settings/fetch-models', {
        endpoint_id: endpoint && !clearKey ? endpoint.id : null,
        base_url: baseUrl.trim(),
        api_key: cleanedKey && !cleanedKey.includes('****') ? cleanedKey : '',
      });
      setFetchedModels(res.models);
      setModelFilter('');
      if (res.count === 0) {
        setModelError('接口返回了空的模型列表，你可以直接手动填写模型名。');
      } else {
        toast({ title: `已拉取 ${res.count} 个可用模型` });
      }
    } catch (error) {
      setModelError(errorText(error));
    } finally {
      setFetchingModels(false);
    }
  };

  const persist = async (): Promise<string | null> => {
    setSaving(true);
    try {
      const cleanedKey = apiKey.trim();
      const keyPatch = clearKey
        ? { clear_api_key: true }
        : cleanedKey && !cleanedKey.includes('****')
          ? { api_key: cleanedKey }
          : {};
      if (endpoint) {
        const updated = await api.patch<Settings>(`/settings/endpoints/${encodeURIComponent(endpoint.id)}`, {
          name: name.trim(),
          base_url: baseUrl.trim(),
          model: model.trim(),
          fallback_model: fallbackModel.trim(),
          supports_vision: supportsVision,
          ...keyPatch,
        });
        setSettings(updated);
        return endpoint.id;
      }
      const created = await api.post<Settings & { created_id: string }>('/settings/endpoints', {
        name: name.trim(),
        base_url: baseUrl.trim(),
        model: model.trim(),
        fallback_model: fallbackModel.trim(),
        supports_vision: supportsVision,
        api_key: cleanedKey && !cleanedKey.includes('****') ? cleanedKey : '',
      });
      const { created_id: id, ...rest } = created;
      setSettings(rest);
      return id;
    } catch (error) {
      fail(error, '接口配置没有保存');
      return null;
    } finally {
      setSaving(false);
    }
  };

  const handleSave = async () => {
    const id = await persist();
    if (id) {
      toast({ title: endpoint ? '接口已更新' : '接口已添加' });
      onClose();
    }
  };

  const handleSaveAndTest = async () => {
    setTestResult(null);
    const id = await persist();
    if (!id) return;
    setTesting(true);
    try {
      const res = await api.post<{ model?: string; warnings?: string[] }>('/settings/test-provider', {
        provider: `api:${id}`,
      });
      setTestResult({
        ok: true,
        text: ['连接正常', res.model && `模型 ${res.model}`, ...(res.warnings ?? [])].filter(Boolean).join('，'),
      });
      toast({ title: '接口已保存且连接正常' });
    } catch (error) {
      setTestResult({ ok: false, text: errorText(error) });
    } finally {
      setTesting(false);
    }
  };

  const handleClearStoredKey = async () => {
    if (!endpoint?.has_api_key) return;
    const agreed = await confirm({
      title: `清除「${endpoint.name}」的已保存密钥？`,
      body: '保存后将不再保留该密钥。',
      confirmLabel: '标记清除',
      danger: true,
    });
    if (agreed) {
      setClearKey(true);
      setApiKey('');
    }
  };

  return (
    <Modal
      title={endpoint ? `编辑接口 · ${endpoint.name}` : '添加 API 接口'}
      size="md"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose} disabled={saving || testing}>关闭</Button>
          <Button icon={<PlugZap size={15} />} busy={testing} disabled={!canSubmit || saving} onClick={() => void handleSaveAndTest()}>
            保存并测试
          </Button>
          <Button variant="primary" busy={saving} disabled={!canSubmit || testing} onClick={() => void handleSave()}>
            保存
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-xs text-muted">快捷填充</span>
          {PRESETS.map((preset) => (
            <Button
              key={preset.label}
              size="sm"
              className={activePreset === preset ? '!border-pen !text-pen' : undefined}
              onClick={() => applyPreset(preset)}
            >
              {preset.label}
            </Button>
          ))}
        </div>
        {activePreset?.note && <Notice tone="pen">{activePreset.note}</Notice>}

        <TextInput
          label="接口名称"
          required
          value={name}
          onChange={setName}
          placeholder="例如 DeepSeek / Gemini / 我的中转站"
        />
        <TextInput
          label="Base URL"
          required
          type="url"
          value={baseUrl}
          onChange={setBaseUrl}
          placeholder="https://api.deepseek.com/v1"
          hint="填 OpenAI 兼容地址（如 .../v1）或 Google Gemini 官方地址（.../v1beta），后端自动识别协议。"
        />

        <div className="flex items-end gap-2">
          <div className="min-w-0 flex-1 space-y-1.5">
            <label htmlFor="tys-endpoint-token" className="block text-[13px] font-medium text-muted">
              API 密钥
            </label>
            <div className="relative">
              <input
                id="tys-endpoint-token"
                name="tys-api-token"
                type="text"
                inputMode="text"
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                spellCheck={false}
                data-lpignore="true"
                data-1p-ignore="true"
                data-bwignore="true"
                className={`field !pr-10 font-mono ${!showKey && apiKey ? 'secret-mask' : ''}`}
                value={apiKey}
                onChange={(event) => {
                  const value = event.target.value;
                  setApiKey(value);
                  if (value) setClearKey(false);
                }}
                placeholder={
                  clearKey
                    ? '已标记清除，保存后生效'
                    : endpoint?.has_api_key
                      ? `已保存 ${endpoint.api_key}，留空保持不变`
                      : local
                        ? '本地服务可留空'
                        : '粘贴 API Key'
                }
              />
              {apiKey && (
                <button
                  type="button"
                  aria-label={showKey ? '隐藏密钥' : '显示密钥'}
                  title={showKey ? '隐藏密钥' : '显示密钥'}
                  onClick={() => setShowKey((v) => !v)}
                  className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-1 text-muted hover:text-ink"
                >
                  {showKey ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              )}
            </div>
          </div>
          {endpoint?.has_api_key && !clearKey && (
            <Button onClick={() => void handleClearStoredKey()}>清除密钥</Button>
          )}
        </div>

        <div className="space-y-3 rounded-ctl border border-line bg-well p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[13px] font-medium text-muted">模型选择</span>
            <Button
              size="sm"
              icon={<RefreshCw size={13} />}
              busy={fetchingModels}
              disabled={!canFetchModels || saving || testing}
              onClick={() => void handleFetchModels()}
            >
              {fetchedModels.length > 0 ? '重新拉取模型' : '拉取模型列表'}
            </Button>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <TextInput
              label="主模型"
              required
              value={model}
              onChange={setModel}
              list="tys-fetched-models"
              placeholder="如 deepseek-chat / gemini-4-hydrogen"
            />
            <TextInput
              label="429 备用模型（可选）"
              value={fallbackModel}
              onChange={setFallbackModel}
              list="tys-fetched-models"
              placeholder="留空不降级"
            />
          </div>

          {fetchedModels.length > 0 && (
            <datalist id="tys-fetched-models">
              {fetchedModels.map((item) => (
                <option key={item} value={item} />
              ))}
            </datalist>
          )}

          {modelError && <p className="text-xs text-mark">{modelError}</p>}

          {fetchedModels.length > 0 && (
            <div className="space-y-2 border-t border-line pt-2.5">
              <div className="flex items-center gap-2">
                <input
                  type="search"
                  aria-label="筛选已拉取的模型"
                  placeholder={`在 ${fetchedModels.length} 个模型中筛选…`}
                  value={modelFilter}
                  onChange={(event) => setModelFilter(event.target.value)}
                  className="field !min-h-8 !py-1 !text-xs"
                />
                <span className="shrink-0 text-xs text-faint">
                  {filteredModels.length} / {fetchedModels.length}
                </span>
              </div>
              <div className="max-h-40 divide-y divide-line overflow-y-auto rounded border border-line bg-sheet">
                {filteredModels.length === 0 ? (
                  <p className="px-3 py-2 text-xs text-muted">没有匹配的模型，也可以直接在上方手动输入。</p>
                ) : (
                  filteredModels.slice(0, 80).map((item) => {
                    const isPrimary = model === item;
                    const isFallback = fallbackModel === item;
                    return (
                      <div key={item} className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs hover:bg-well">
                        <button
                          type="button"
                          onClick={() => setModel(item)}
                          className="min-w-0 flex-1 truncate text-left font-mono text-ink"
                          title={`设为主模型：${item}`}
                        >
                          {item}
                        </button>
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setModel(item)}
                            className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${isPrimary ? 'bg-pen text-on-pen' : 'bg-well text-muted hover:text-ink'}`}
                          >
                            {isPrimary ? '已选主模型' : '设为主'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setFallbackModel(isFallback ? '' : item)}
                            className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${isFallback ? 'bg-hl-soft text-hl-ink' : 'bg-well text-muted hover:text-ink'}`}
                          >
                            {isFallback ? '已设备用' : '设备用'}
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
              {filteredModels.length > 80 && (
                <p className="text-[11px] text-faint">仅显示前 80 项，请输入关键词缩小筛选范围。</p>
              )}
            </div>
          )}
        </div>

        <Checkbox checked={supportsVision} onChange={setSupportsVision}>
          支持图片识别（启用后可用于拍照答疑、手写批改与试卷复盘）
        </Checkbox>

        {testResult && (
          <Notice tone={testResult.ok ? 'ok' : 'bad'}>{testResult.text}</Notice>
        )}
      </div>
    </Modal>
  );
}

interface CodexModelInfo {
  id: string;
  display_name: string;
  description: string;
  efforts: string[];
  default_effort: string;
}

interface CodexModelsPayload {
  models: CodexModelInfo[];
  default_model: string;
  fetched_at: string | null;
  message: string;
}

const EFFORTS = ['low', 'medium', 'high', 'xhigh'];
const effortOptions = (current: string, allowed: string[] = EFFORTS) =>
  [...new Set([...(allowed.length ? allowed : EFFORTS), current])]
    .filter(Boolean)
    .map((value) => [value, value] as const);

function CodexSection({ settings }: { settings: Settings }) {
  const stored = settings.codex_cli;
  const installed = settings.availability.codex_installed;
  const { save, saving } = useSave();
  const { toast } = useFeedback();
  const [draft, setDraft] = useState(stored);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [fetching, setFetching] = useState(false);
  const [catalog, setCatalog] = useState<CodexModelsPayload | null>(null);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const dirty = JSON.stringify(draft) !== JSON.stringify(stored);

  const loadModels = async (silent = false) => {
    setFetching(true);
    setCatalogError(null);
    try {
      const data = await api.get<CodexModelsPayload>('/settings/codex-models');
      setCatalog(data);
      if (!silent) {
        if (data.models.length > 0) {
          toast({ title: `已读取 ${data.models.length} 个本机 Codex 可用模型` });
        } else if (data.message) {
          setCatalogError(data.message);
        }
      }
    } catch (error) {
      if (!silent) setCatalogError(errorText(error));
    } finally {
      setFetching(false);
    }
  };

  useEffect(() => {
    if (installed) void loadModels(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [installed]);

  const models = catalog?.models ?? [];
  const selectedModel = models.find((m) => m.id === draft.model.trim());
  const [customModelMode, setCustomModelMode] = useState(false);
  const isCustomValue = Boolean(draft.model.trim() && models.length > 0 && !selectedModel);
  const showManualInput = models.length === 0 || customModelMode || isCustomValue;
  const availableEfforts = selectedModel?.efforts?.length ? selectedModel.efforts : EFFORTS;

  const selectModel = (value: string) => {
    if (value === '__custom__') {
      setCustomModelMode(true);
      return;
    }
    setCustomModelMode(false);
    const info = models.find((m) => m.id === value);
    const nextEffort =
      info && info.efforts.length && !info.efforts.includes(draft.reasoning_effort)
        ? (info.default_effort || info.efforts[0])
        : draft.reasoning_effort;
    setDraft({ ...draft, model: value, reasoning_effort: nextEffort });
  };

  const modelOptions: [string, string][] = [
    ['', catalog?.default_model ? `跟随本机默认（${catalog.default_model}）` : '跟随本机默认'],
    ...models.map((m): [string, string] => [
      m.id,
      m.display_name && m.display_name.toLowerCase() !== m.id.toLowerCase()
        ? `${m.display_name}（${m.id}）`
        : m.id,
    ]),
    ['__custom__', '手动输入其他模型名…'],
  ];

  const onSave = () => save({ codex_cli: { ...draft, model: draft.model.trim() } });
  const test = async () => {
    setResult(null);
    if (dirty && !(await onSave())) return;
    setTesting(true);
    try {
      await api.post('/settings/test-provider', { provider: 'codex_cli' });
      setResult({ ok: true, text: '连接正常（ChatGPT 登录态有效）' });
    } catch (error) {
      setResult({ ok: false, text: errorText(error) });
    } finally {
      setTesting(false);
    }
  };

  return (
    <section className="space-y-4">
      <SectionTitle>本地 CLI 与免密中转</SectionTitle>
      <article className="sheet">
        <div className="px-5 py-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex flex-wrap items-center gap-2.5 text-base font-bold">
              Codex CLI
              <Tag tone={installed ? 'ok' : 'plain'}>{installed ? '已安装' : '未安装'}</Tag>
              {stored.enabled && <Tag tone="pen">已启用</Tag>}
            </h3>
            {installed && (
              <Button size="sm" icon={<RefreshCw size={13} />} busy={fetching} onClick={() => void loadModels(false)}>
                {models.length > 0 ? '刷新模型列表' : '拉取模型列表'}
              </Button>
            )}
          </div>
          <p className="mt-1 text-sm leading-relaxed text-muted">
            调用本机 <code className="font-mono text-xs">codex</code> 命令（串行只读空沙盒，走 ChatGPT 登录态）。仅处理文字任务。
          </p>
          <div className="mt-4 space-y-4">
            {!installed && <Notice tone="plain">后端没有找到 codex 命令。安装并登录后，刷新本页即可启用。</Notice>}
            <Checkbox checked={draft.enabled} disabled={!installed && !draft.enabled} onChange={(enabled) => setDraft({ ...draft, enabled })}>
              启用 Codex CLI
            </Checkbox>

            <div className="grid gap-4 sm:grid-cols-2">
              {showManualInput ? (
                <div className="space-y-1.5">
                  <TextInput
                    label="模型"
                    value={draft.model}
                    onChange={(model) => setDraft({ ...draft, model })}
                    placeholder={catalog?.default_model ? `留空则用本机默认（${catalog.default_model}）` : '留空则用 Codex 默认模型'}
                  />
                  {models.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setCustomModelMode(false);
                        if (!selectedModel) setDraft({ ...draft, model: '' });
                      }}
                      className="text-xs text-pen hover:underline"
                    >
                      返回下拉列表选择
                    </button>
                  )}
                </div>
              ) : (
                <Select
                  label="模型"
                  value={draft.model.trim()}
                  onChange={selectModel}
                  options={modelOptions}
                  hint={selectedModel?.description || '直接读取自本机 Codex 账号缓存，各代版本并列可选。'}
                />
              )}
              <Select
                label="推理强度"
                value={draft.reasoning_effort}
                onChange={(reasoning_effort) => setDraft({ ...draft, reasoning_effort })}
                options={effortOptions(draft.reasoning_effort, availableEfforts)}
                hint={selectedModel?.efforts?.length ? `该模型支持：${selectedModel.efforts.join(' / ')}` : undefined}
              />
            </div>

            {catalogError && <p className="text-xs text-mark">{catalogError}</p>}
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-line px-5 py-3">
          <p role="status" className={`mr-auto min-w-0 flex-1 basis-full text-sm empty:hidden sm:basis-48 sm:empty:block ${result ? (result.ok ? 'text-ok' : 'text-mark') : 'text-faint'}`}>
            {result?.text ?? (dirty ? '有未保存的修改' : '')}
          </p>
          <Button icon={<PlugZap size={16} />} busy={testing} disabled={!installed || !draft.enabled || saving} onClick={() => void test()}>
            {dirty ? '保存并测试' : '测试连接'}
          </Button>
          <Button variant="primary" busy={saving} disabled={!dirty || testing} onClick={() => void onSave()}>
            保存
          </Button>
        </div>
      </article>
      <p className="text-xs leading-relaxed text-muted">
        提示：<strong>手工中转</strong>始终可用且不需要任何密钥，任何页面都可以在「本次引擎」下拉框中临时切回手工中转。
      </p>
    </section>
  );
}

function SystemStatus() {
  const { health, online, reloadHealth } = useAppData();
  return (
    <section>
      <SectionTitle aside={<Button size="sm" onClick={reloadHealth}>重新检查</Button>}>系统状态</SectionTitle>
      <dl className="sheet divide-y divide-line text-sm">
        <Row label="后端服务">{online === null ? '检查中' : online ? <Tag tone="ok">正常</Tag> : <Tag tone="bad">未连接</Tag>}</Row>
        <Row label="LaTeX 编译器">
          {health ? health.latex_compiler ? <Tag tone="ok">{health.latex_compiler}</Tag> : <span>未安装，PDF 改走浏览器打印</span> : '未知'}
        </Row>
        <Row label="数据库"><span className="font-mono text-xs break-all">{health?.db_path ?? '未知'}</span></Row>
      </dl>
    </section>
  );
}

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="flex items-baseline justify-between gap-5 px-5 py-3">
    <dt className="shrink-0 text-muted">{label}</dt>
    <dd className="min-w-0 text-right">{children}</dd>
  </div>
);

function Install() {
  const [available, setAvailable] = useState(canInstall);
  const standalone = window.matchMedia('(display-mode: standalone)').matches;
  if (standalone) return <p className="text-sm text-muted">正在以独立应用运行。</p>;
  return available ? (
    <Button
      icon={<MonitorDown size={16} />}
      onClick={async () => {
        await promptInstall();
        setAvailable(false);
      }}
    >
      安装到桌面
    </Button>
  ) : (
    <p className="text-sm leading-relaxed text-muted">想放到桌面或手机主屏幕，请用浏览器菜单里的「安装应用」或「添加到主屏幕」。</p>
  );
}

type OwnCounts = DemoStatus['user_content_counts'];
const OWN_ITEMS: [Exclude<keyof OwnCounts, 'total'>, string][] = [
  ['textbooks', '份资料'],
  ['flashcards', '张闪卡'],
  ['study_logs', '条学习记录'],
  ['tutor_sessions', '次导学或复盘'],
  ['custom_handouts', '份讲义'],
  ['custom_errors', '道错题'],
];
const listOwn = (counts: OwnCounts) => OWN_ITEMS.filter(([key]) => counts[key] > 0).map(([key, unit]) => `${counts[key]} ${unit}`).join('、');

const OwnContentWarning = ({ counts, verb }: { counts: OwnCounts; verb: string }) => (
  <div className="space-y-2">
    <p>
      演示课里有你自己添加的 <strong className="text-mark">{listOwn(counts)}</strong>。{verb}会把它们一起删掉，无法恢复。
    </p>
    <p>想留下来，请先取消，然后点「转为我的课程」；也可以先「导出备份」存一份，不过备份里没有资料原文件。</p>
  </div>
);

function DemoData({ pageReady }: { pageReady: boolean }) {
  const { online, reloadCourses, courseTitle } = useAppData();
  const { toast, fail, confirm } = useFeedback();
  const { query } = useRoute();
  const [busy, setBusy] = useState<'clear' | 'reset' | 'promote' | null>(null);
  const { data: status, error: statusError, reload } = useLoad(online === false ? null : 'demo-status', () => api.get<DemoStatus>('/system/demo-status'));
  // Every save on this page may change it: the buttons below, and an imported backup too.
  useEffect(() => onDataChange(() => void reload()), [reload]);

  // Links from other pages lead right here, once everything above has its final height.
  const section = useRef<HTMLElement>(null);
  const arrived = useRef(false);
  const wanted = query.get('section') === 'demo';
  const settled = pageReady && Boolean(status || statusError || online === false);
  useEffect(() => {
    if (!wanted) arrived.current = false;
    if (!wanted || !settled || arrived.current) return;
    // One frame later, because opening a page first jumps to its top.
    const frame = window.requestAnimationFrame(() => {
      arrived.current = true;
      const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      section.current?.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [wanted, settled]);

  const own = status?.has_demo_courses && status.user_content_counts.total > 0 ? status.user_content_counts : null;

  const promote = async () => {
    const agreed = await confirm({
      title: '转为我的课程？',
      body: `${status?.demo_course_ids.map((id) => `「${courseTitle(id)}」`).join('和') ?? '演示课'}会变成普通课程，你添加的内容和自带的示例讲义、错题都会保留，以后撤除或重置演示数据都不再影响它们。`,
      confirmLabel: '转为我的课程',
    });
    if (!agreed) return;
    setBusy('promote');
    try {
      const { promoted } = await api.post<{ promoted: { title: string }[] }>('/system/demo/promote');
      await reloadCourses();
      toast(promoted.length
        ? { title: '已转为我的课程', body: promoted.map((course) => course.title).join('、'), action: { label: '去看课程', onClick: () => navigate('#/courses') } }
        : { tone: 'info', title: '现在没有演示课需要转换' });
    } catch (error) {
      fail(error, '没有转成我的课程');
    } finally {
      setBusy(null);
    }
  };

  const clear = async () => {
    setBusy('clear');
    try {
      // Asked again right now: something may have been added since this page was opened.
      const { user_content_counts: counts } = await api.get<DemoStatus>('/system/demo-status');
      const agreed = await confirm(counts.total > 0
        ? {
            title: `连同你添加的 ${counts.total} 项内容一起删除？`,
            body: <OwnContentWarning counts={counts} verb="撤除演示数据" />,
            confirmLabel: '全部删除',
            danger: true,
          }
        : {
            title: '撤除演示数据？',
            body: '将移除「高等数学（上）」和「数据结构与算法」两门演示课及其自带的演示讲义与错题，以后重启服务也不会再自动重新灌入。你自己新建的课程与 API 配置不受影响。',
            confirmLabel: '撤除演示数据',
            danger: true,
          });
      if (!agreed) return;
      await api.post('/system/clear-demo', counts.total > 0 ? { confirm_delete_user_content: true } : {});
      await reloadCourses();
      toast({ title: '演示数据已撤除', body: '以后重启也不会再自动重新载入。' });
    } catch (error) {
      fail(error, '演示数据没有撤除');
    } finally {
      setBusy(null);
    }
  };

  const reset = async () => {
    setBusy('reset');
    try {
      // Loading replaces the demo courses, so it deletes just as much as removing them does.
      const { user_content_counts: counts } = await api.get<DemoStatus>('/system/demo-status');
      const agreed = await confirm(counts.total > 0
        ? {
            title: `重置会删掉你添加的 ${counts.total} 项内容`,
            body: <OwnContentWarning counts={counts} verb="重新载入演示课" />,
            confirmLabel: '删除并重置',
            danger: true,
          }
        : {
            title: '载入 / 重置演示数据？',
            body: '「高等数学（上）」和「数据结构与算法」两门演示课会恢复到初始状态，日期对齐到今天。你自己新建的课程不受影响。',
            confirmLabel: '载入演示课程',
            danger: true,
          });
      if (!agreed) return;
      await api.post('/system/seed-demo', { force: true });
      await reloadCourses();
      toast({ title: '演示数据已载入', action: { label: '去看板', onClick: () => navigate('#/dashboard') } });
    } catch (error) {
      fail(error, '演示数据没有载入');
    } finally {
      setBusy(null);
    }
  };

  return (
    <section ref={section} id="demo-section" className="mt-8 scroll-mt-4">
      <SectionTitle>演示数据</SectionTitle>
      {own && (
        <Notice
          tone="warn"
          title={`演示课里有你添加的 ${own.total} 项内容`}
          className="mb-3"
          action={<Button size="sm" variant="primary" icon={<BookmarkCheck size={15} />} busy={busy === 'promote'} disabled={busy !== null} onClick={promote}>转为我的课程</Button>}
        >
          {listOwn(own)}。撤除或重置演示数据会把它们一起删掉，转为我的课程后就一直保留。
        </Notice>
      )}
      <div className="sheet flex flex-wrap items-center justify-between gap-4 p-5">
        <p className="min-w-0 flex-1 basis-64 text-sm leading-relaxed text-muted">
          默认以空白学习库启动，不会自动灌入演示课程；如需体验界面或参考讲义排版，可随时手动载入或撤除内置演示课（不影响你自己的课程与配置）。
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Button icon={<Trash2 size={15} />} busy={busy === 'clear'} disabled={busy !== null} className="!text-mark" onClick={clear}>
            撤除演示数据
          </Button>
          <Button icon={<RotateCcw size={15} />} busy={busy === 'reset'} disabled={busy !== null} onClick={reset}>
            载入演示课程
          </Button>
        </div>
      </div>
    </section>
  );
}
