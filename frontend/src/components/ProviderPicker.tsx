import { useAppData } from '../app/data';
import { cx, isLocalBaseUrl, providerLabel } from '../lib/format';
import type { ApiEndpoint, ProviderName } from '../lib/types';

/** Overrides the engine for one request. null follows the default chosen in settings. */
export function ProviderPicker({
  value, onChange, vision = false, disabled, className,
}: {
  value: ProviderName | null;
  onChange: (value: ProviderName | null) => void;
  /** True when images go along, which text-only endpoints and Codex CLI cannot read. */
  vision?: boolean;
  disabled?: boolean;
  className?: string;
}) {
  const { settings } = useAppData();
  const endpoints = settings?.api_endpoints ?? [];
  const fallback = settings && (vision ? settings.default_vision_provider : settings.default_text_provider);

  const isBlocked = (id: ProviderName): boolean => {
    if (!vision) return false;
    if (id === 'codex_cli') return true;
    if (id.startsWith('api:')) {
      const ep = endpoints.find((item) => item.id === id.slice(4));
      return ep ? !ep.supports_vision : false;
    }
    return false;
  };

  const endpointNote = (ep: ApiEndpoint): string => {
    if (vision && !ep.supports_vision) return '未开识图';
    if (!ep.has_api_key && !isLocalBaseUrl(ep.base_url)) return '未填密钥';
    return ep.model;
  };

  const blocked = value !== null && isBlocked(value);
  const codexNote = vision ? '不支持图片' : settings && !settings.codex_cli.enabled ? '未启用' : '';

  return (
    <label className={cx('flex min-w-0 items-center gap-2 text-[13px] text-muted', className)}>
      <span className="shrink-0">本次引擎</span>
      <select
        className="field min-w-0 flex-1 sm:w-56 sm:flex-none pointer-coarse:min-h-11"
        value={blocked ? '' : (value ?? '')}
        disabled={disabled}
        onChange={(event) => onChange((event.target.value || null) as ProviderName | null)}
      >
        <option value="">
          跟随默认{fallback ? `（${providerLabel(fallback, endpoints)}）` : ''}
        </option>
        <option value="manual_relay">手工中转</option>
        {endpoints.map((ep) => {
          const id: ProviderName = `api:${ep.id}`;
          const note = endpointNote(ep);
          return (
            <option key={id} value={id} disabled={vision && !ep.supports_vision}>
              {ep.name}
              {note ? ` · ${note}` : ''}
            </option>
          );
        })}
        <option value="codex_cli" disabled={vision}>
          Codex CLI{codexNote ? ` · ${codexNote}` : ''}
        </option>
      </select>
    </label>
  );
}

/** What to send: a text-only CLI picked before images were attached falls back to the default. */
export const providerFor = (value: ProviderName | null, vision: boolean) =>
  vision && value === 'codex_cli' ? null : value;
