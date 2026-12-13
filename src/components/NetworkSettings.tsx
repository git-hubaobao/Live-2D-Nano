import { useEffect, useState } from 'react';
import { useI18n } from '../i18n';
import type { DesktopNetworkCheck, DesktopNetworkSettings, DesktopNetworkTarget } from '../services/desktopBridge';

type Props = {
  read: () => Promise<DesktopNetworkSettings>;
  save: (input: DesktopNetworkSettings) => Promise<DesktopNetworkSettings>;
  check: (input: DesktopNetworkTarget) => Promise<DesktopNetworkCheck>;
  target: DesktopNetworkTarget;
  disabled: boolean;
  onBusyChange: (busy: boolean) => void;
};

const field = 'w-full mt-1.5 rounded-lg border border-studio-line bg-studio-surface px-3 py-2 text-xs text-studio-text disabled:opacity-50';
const button = 'rounded-lg border border-studio-focus bg-studio-surface px-3 py-2 text-xs font-semibold hover:bg-studio-selected disabled:opacity-50';

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, '') : fallback;
}

export function NetworkSettings({ read, save, check, target, disabled, onBusyChange }: Props) {
  const { tr } = useI18n();
  const [saved, setSaved] = useState<DesktopNetworkSettings | null>(null);
  const [mode, setMode] = useState<DesktopNetworkSettings['mode']>('system');
  const [proxyUrl, setProxyUrl] = useState('');
  const [working, setWorking] = useState<'save' | 'check' | null>(null);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void read().then((settings) => {
      if (cancelled) return;
      setSaved(settings);
      setMode(settings.mode);
      if (settings.mode === 'manual') setProxyUrl(settings.proxyUrl);
    }).catch(() => { if (!cancelled) setLoadFailed(true); });
    return () => { cancelled = true; };
  }, [read]);

  useEffect(() => { setResult(null); }, [target.provider, target.baseUrl]);

  const dirty = saved?.mode !== mode || (saved?.mode === 'manual' && saved.proxyUrl !== proxyUrl.trim());
  const locked = disabled || !saved || !!working;

  async function handleApply() {
    if (locked || (mode === 'manual' && !proxyUrl.trim())) return;
    setResult(null);
    setWorking('save');
    onBusyChange(true);
    try {
      const settings = await save(mode === 'manual' ? { mode, proxyUrl } : { mode });
      setSaved(settings);
      if (settings.mode === 'manual') setProxyUrl(settings.proxyUrl);
      setResult({ ok: true, text: dirty ? tr('网络设置已应用。', 'Network settings applied.') : tr('已刷新系统网络。', 'System network refreshed.') });
    } catch (error) {
      setResult({ ok: false, text: errorMessage(error, tr('无法应用网络设置。', 'Could not apply network settings.')) });
    } finally { setWorking(null); onBusyChange(false); }
  }

  async function handleCheck() {
    if (locked || dirty) return;
    setResult(null);
    setWorking('check');
    onBusyChange(true);
    try {
      const response = await check(target);
      if (response.ok) setResult({ ok: true, text: tr(`收到 HTTP ${response.status}，未验证密钥或模型。`, `Received HTTP ${response.status}; key and model not checked.`) });
      else {
        const message = response.code === 'timeout' ? tr('网络检查超时。', 'Network check timed out.') :
          response.code === 'proxy-auth' ? tr('代理要求认证，请使用无需认证的代理。', 'The proxy requires authentication. Use a proxy without authentication.') :
          tr('未收到站点响应，请检查网络或代理地址。', 'No response from the site. Check the network or proxy address.');
        setResult({ ok: false, text: response.detail ? `${message} (${response.detail})` : message });
      }
    } catch (error) {
      setResult({ ok: false, text: errorMessage(error, tr('无法检查网络。', 'Could not check the network.')) });
    } finally { setWorking(null); onBusyChange(false); }
  }

  return <details className="rounded-xl border border-studio-line bg-studio-surface p-3" data-network-settings>
    <summary className="cursor-pointer text-xs font-bold">{tr('网络设置', 'Network Settings')}</summary>
    <div className="mt-3 space-y-3">
      <label className="block text-xs font-semibold">
        {tr('API 网络模式', 'API network mode')}
        <select className={field} value={mode} disabled={locked} onChange={(event) => {
          setMode(event.target.value as DesktopNetworkSettings['mode']); setResult(null);
        }}>
          <option value="system">{tr('跟随系统（默认）', 'System (default)')}</option>
          <option value="direct">{tr('直连（不使用代理）', 'Direct (no proxy)')}</option>
          <option value="manual">{tr('手动代理', 'Manual proxy')}</option>
        </select>
      </label>
      {mode === 'manual' && <label className="block text-xs font-semibold">
        {tr('代理地址（HTTP / HTTPS / SOCKS5）', 'Proxy address (HTTP / HTTPS / SOCKS5)')}
        <input className={field} value={proxyUrl} disabled={locked} maxLength={320} autoComplete="off" spellCheck={false} placeholder="http://127.0.0.1:7890" onChange={(event) => { setProxyUrl(event.target.value); setResult(null); }} />
      </label>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button} disabled={locked || (!dirty && mode !== 'system') || (mode === 'manual' && !proxyUrl.trim())} onClick={() => void handleApply()}>
          {working === 'save' ? tr('应用中…', 'Applying…') : !dirty && mode === 'system' ? tr('刷新系统网络', 'Refresh system network') : tr('应用网络设置', 'Apply network settings')}
        </button>
        <button type="button" className={button} disabled={locked || dirty || (target.provider === 'third-party' && !target.baseUrl?.trim())} onClick={() => void handleCheck()}>
          {working === 'check' ? tr('检查中…', 'Checking…') : tr('检查网络（不发送 Key）', 'Check network (no key)')}
        </button>
      </div>
      {loadFailed && <p className="text-xs text-studio-danger" role="alert">{tr('无法读取网络设置。', 'Could not read network settings.')}</p>}
      {result && <p className={`break-words text-xs ${result.ok ? 'text-studio-text' : 'text-studio-danger'}`} role={result.ok ? 'status' : 'alert'}>{result.text}</p>}
    </div>
  </details>;
}
