import React, { useLayoutEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, KeyRound, Loader2, ShieldCheck, X } from 'lucide-react';
import { DEFAULT_API_CONFIG, loadApiConfig, saveApiConfig, testConnectionApi } from '../services/api';
import { getDesktopBridge, type ApiProvider, type DesktopApiSettings } from '../services/desktopBridge';
import { useI18n } from '../i18n';
import { isLanguageModelId, OPENAI_IMAGE_MODELS, OPENAI_VISION_MODEL, supportsImageModel } from '../types/portrait';
import { NetworkSettings } from './NetworkSettings';

interface ApiSettingsModalProps {
  open: boolean;
  hasServerKey: boolean;
  onClose: () => void;
  onSaved: () => void;
}

type UiProvider = 'google' | 'openai' | 'third-party';
type ModelIds = { imageModel: string; languageModel: string };
type ProviderModels = { imageModels: string[]; languageModels: string[]; loaded?: boolean };
type Snapshot = DesktopApiSettings & {
  baseUrl?: string;
  languageModel?: string;
  provider?: string;
};

const defaults: Record<UiProvider, ModelIds> = {
  google: { imageModel: DEFAULT_API_CONFIG.imageModel, languageModel: DEFAULT_API_CONFIG.visionModel },
  openai: { imageModel: OPENAI_IMAGE_MODELS[0], languageModel: OPENAI_VISION_MODEL },
  'third-party': { imageModel: '', languageModel: '' },
};
const emptyProviderModels: Record<UiProvider, ProviderModels> = {
  google: { imageModels: [DEFAULT_API_CONFIG.imageModel], languageModels: [DEFAULT_API_CONFIG.visionModel] },
  openai: { imageModels: [...OPENAI_IMAGE_MODELS], languageModels: [OPENAI_VISION_MODEL, 'gpt-4.1-mini'] },
  'third-party': { imageModels: [], languageModels: [] },
};
const fieldClass = 'w-full rounded-lg border border-studio-focus px-3 py-2 text-xs font-mono-num focus:border-studio-focus focus:outline-none disabled:bg-slate-100';

function toUiProvider(value: string | undefined): UiProvider {
  if (value === 'openai') return value;
  return value === 'apilink' || value === 'third-party' ? 'third-party' : 'google';
}

function toLegacyProvider(value: UiProvider): ApiProvider {
  return value === 'third-party' ? 'apilink' : value;
}

function normalizeSiteInput(value: string): string {
  return value.trim().replace(/\/+$/, '').replace(/\/v1(?:beta)?$/i, '');
}

function chooseModel(options: string[], current: string, preferred: string): string {
  return options.includes(current) ? current : options.find((name) => name.replace(/^models\//i, '') === preferred) || options[0] || '';
}

function withCurrentOption(options: string[], current: string): string[] {
  const value = current.trim();
  return value && !options.includes(value) ? [value, ...options] : options;
}

export const ApiSettingsModal: React.FC<ApiSettingsModalProps> = ({ open, hasServerKey, onClose, onSaved }) => {
  const { tr } = useI18n();
  const desktop = getDesktopBridge();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const modelRequestRef = useRef<AbortController | null>(null);
  const webHasServerKey = !desktop && hasServerKey;
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!open || !dialog) return;
    dialog.showModal();
    return () => { if (dialog.open) dialog.close(); };
  }, [open]);

  const [saved, setSaved] = useState<{ active: UiProvider; byProvider: Record<UiProvider, Snapshot> } | null>(null);
  const [provider, setProvider] = useState<UiProvider>('google');
  const [models, setModels] = useState<Record<UiProvider, ModelIds>>(defaults);
  const [providerModels, setProviderModels] = useState<Record<UiProvider, ProviderModels>>(emptyProviderModels);
  const [baseUrls, setBaseUrls] = useState<Record<UiProvider, string>>({ google: '', openai: '', 'third-party': '' });
  const [keyDrafts, setKeyDrafts] = useState<Record<UiProvider, string>>({ google: '', openai: '', 'third-party': '' });
  const [clearKeys, setClearKeys] = useState<Record<UiProvider, boolean>>({ google: false, openai: false, 'third-party': false });
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [networkBusy, setNetworkBusy] = useState(false);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; msg: string } | null>(null);
  const [readFailed, setReadFailed] = useState(false);

  useLayoutEffect(() => {
    if (!open) {
      setKeyDrafts({ google: '', openai: '', 'third-party': '' });
      setSaved(null);
      return;
    }
    let cancelled = false;
    setSaved(null);
    setProvider('google');
    setModels(defaults);
    setProviderModels(emptyProviderModels);
    setBaseUrls({ google: '', openai: '', 'third-party': '' });
    setKeyDrafts({ google: '', openai: '', 'third-party': '' });
    setClearKeys({ google: false, openai: false, 'third-party': false });
    setFetchingModels(false);
    setResult(null);
    setReadFailed(false);

    (async () => {
      try {
        const profiles: Record<UiProvider, Snapshot> = {
          google: {provider: 'google', hasKey: false, imageModel: '', visionModel: ''},
          openai: {provider: 'openai', hasKey: false, imageModel: '', visionModel: ''},
          'third-party': {provider: 'third-party', hasKey: false, imageModel: '', visionModel: ''},
        };
        let active: UiProvider;
        if (desktop) {
          if (!desktop.getApiSettings || !desktop.saveApiSettings) throw new Error('bridge-unavailable');
          const current = await desktop.getApiSettings();
          active = toUiProvider(current.provider);
          for (const id of Object.keys(profiles) as UiProvider[]) {
            profiles[id] = id === active ? current : await desktop.getApiSettings(toLegacyProvider(id));
          }
        } else {
          active = loadApiConfig().provider ?? 'google';
          for (const id of ['google', 'openai'] as const) {
            const web = loadApiConfig(id);
            profiles[id] = {provider: id, hasKey: Boolean(web.apiKey), imageModel: web.imageModel, visionModel: web.visionModel};
          }
        }
        if (cancelled) return;
        const loaded = {...defaults};
        const catalogs = {...emptyProviderModels};
        for (const id of Object.keys(profiles) as UiProvider[]) {
          const item = profiles[id];
          if (item.languageModels?.length) {
            catalogs[id] = { ...catalogs[id], languageModels: item.languageModels.filter(isLanguageModelId) };
          }
          loaded[id] = {
            imageModel: supportsImageModel(id, item.imageModel) ? item.imageModel : defaults[id].imageModel,
            languageModel: [item.languageModel, item.visionModel].find(isLanguageModelId)
              || catalogs[id].languageModels[0] || defaults[id].languageModel,
          };
        }
        setSaved({active, byProvider: profiles});
        setProvider(active);
        setModels(loaded);
        setProviderModels(catalogs);
        setBaseUrls({google: '', openai: '', 'third-party': profiles['third-party'].baseUrl || ''});
      } catch {
        if (!cancelled) setReadFailed(true);
      }
    })();
    return () => {
      cancelled = true;
      modelRequestRef.current?.abort();
      modelRequestRef.current = null;
    };
  }, [open, desktop, webHasServerKey]);

  if (!open) return null;

  const isThirdParty = provider === 'third-party';
  const ids = models[provider];
  const providerSaved = saved?.byProvider[provider];
  const hasSavedKey = providerSaved?.hasKey;
  const loading = Boolean(desktop && !saved && !readFailed);
  const busy = saving || testing || fetchingModels;
  const disabled = busy || networkBusy || loading || readFailed;
  const key = keyDrafts[provider].trim();
  const clearKey = clearKeys[provider];
  const savedLanguageModel = providerSaved?.languageModel || providerSaved?.visionModel || '';
  const testSavedKey = saved?.active === provider && providerSaved?.hasKey && !key && !clearKey
    && providerSaved.imageModel === ids.imageModel.trim()
    && savedLanguageModel === ids.languageModel.trim()
    && (providerSaved.baseUrl || '') === baseUrls[provider].trim();
  const canTest = !disabled && (!desktop || testSavedKey);
  const siteChanged = isThirdParty && normalizeSiteInput(baseUrls[provider]) !== (providerSaved?.baseUrl || '');
  const canFetchModels = !disabled && Boolean(desktop?.getApiModels)
    && (!isThirdParty || Boolean(baseUrls[provider].trim()))
    && Boolean(key || (hasSavedKey && !clearKey && !siteChanged));

  const readDraft = () => ({
    ...(provider === 'openai' && {provider: 'openai' as const}),
    apiKey: key || (!desktop && !clearKey && provider !== 'third-party' ? loadApiConfig(provider).apiKey : ''),
    imageModel: ids.imageModel.trim(),
    visionModel: ids.languageModel.trim(),
  });

  const setCurrentModels = (next: Partial<ModelIds>) => {
    setModels((draft) => ({ ...draft, [provider]: { ...draft[provider], ...next } }));
    setResult(null);
  };

  const handleFetchModels = async () => {
    if (!canFetchModels || !desktop?.getApiModels || modelRequestRef.current) return;
    const request = new AbortController();
    modelRequestRef.current = request;
    setFetchingModels(true);
    setResult(null);
    // Main-process catalog requests have their own shorter network deadline. Also
    // bound the renderer wait so a stuck IPC response cannot disable the dialog.
    const timer = window.setTimeout(() => request.abort(new Error(tr('获取模型超时，请重试。', 'Loading models timed out. Try again.'))), 25_000);
    try {
      const response = await Promise.race([
        desktop.getApiModels({
          provider,
          ...(isThirdParty ? { baseUrl: baseUrls[provider].trim() } : {}),
          ...(key ? { apiKey: key } : {}),
        }),
        new Promise<never>((_, reject) => {
          request.signal.addEventListener('abort', () => reject(request.signal.reason), { once: true });
        }),
      ]);
      if (modelRequestRef.current !== request) return;
      const next = {
        imageModels: [...new Set(response.imageModels.filter(id => supportsImageModel(provider, id)))],
        languageModels: [...new Set(response.languageModels)], loaded: true,
      };
      setCurrentModels({
        imageModel: chooseModel(next.imageModels, ids.imageModel, defaults[provider].imageModel || DEFAULT_API_CONFIG.imageModel),
        languageModel: chooseModel(next.languageModels, ids.languageModel, defaults[provider].languageModel || DEFAULT_API_CONFIG.visionModel),
      });
      setProviderModels((draft) => ({ ...draft, [provider]: next }));
      const count = tr('语言模型可选 ' + next.languageModels.length + ' 项，图像模型可选 ' + next.imageModels.length + ' 项。',
        'Language options: ' + next.languageModels.length + '. Image options: ' + next.imageModels.length + '.');
      setResult({ ok: !response.partial, msg: response.partial ? count + tr(' 有一类接口未返回模型列表。', ' One of the catalog endpoints failed.') : count });
    } catch (err) {
      if (modelRequestRef.current !== request) return;
      setResult({ ok: false, msg: err instanceof Error ? err.message.replace(/^Error invoking remote method 'studio:api-models:list':\s*(?:Error:\s*)?/, '') : tr('获取模型失败，请检查配置。', 'Could not load models. Check the configuration.') });
    } finally {
      window.clearTimeout(timer);
      if (modelRequestRef.current === request) {
        modelRequestRef.current = null;
        setFetchingModels(false);
      }
    }
  };

  const handleClose = () => {
    if (saving || testing || networkBusy) return;
    const request = modelRequestRef.current;
    modelRequestRef.current = null;
    request?.abort();
    setFetchingModels(false);
    onClose();
  };

  const changeKey = (value: string, clear = false) => {
    setKeyDrafts((draft) => ({ ...draft, [provider]: value }));
    setClearKeys((draft) => ({ ...draft, [provider]: clear }));
    if (providerModels[provider].loaded || providerSaved?.languageModels?.length) {
      setProviderModels((draft) => ({ ...draft, [provider]: emptyProviderModels[provider] }));
      setCurrentModels({ languageModel: !siteChanged && isLanguageModelId(savedLanguageModel) ? savedLanguageModel : defaults[provider].languageModel });
    } else setResult(null);
  };

  const changeThirdPartySite = (value: string) => {
    if (normalizeSiteInput(value) !== normalizeSiteInput(baseUrls['third-party'])) {
      setCurrentModels({ imageModel: '', languageModel: '' });
      setProviderModels((draft) => ({ ...draft, 'third-party': emptyProviderModels['third-party'] }));
    }
    setBaseUrls((draft) => ({ ...draft, 'third-party': value }));
    setResult(null);
  };

  const handleTest = async () => {
    if (!canTest) return;
    setTesting(true);
    setResult(null);
    try {
      const res = await testConnectionApi(desktop ? undefined : readDraft());
      setResult(res.ok
        ? { ok: true, msg: res.message || tr('连接成功', 'Connected') }
        : { ok: false, msg: res.error || tr('连接失败', 'Connection failed') });
    } catch (err) {
      setResult({ ok: false, msg: desktop ? tr('桌面连接测试失败，请检查已保存设置。', 'Desktop connection test failed. Check the saved settings.') : (err instanceof Error ? err.message : tr('网络请求失败', 'Network error')) });
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async () => {
    if (disabled) return;
    setSaving(true);
    setResult(null);
    try {
      const draft = readDraft();
      if (desktop) {
        if (!desktop.saveApiSettings) throw new Error('bridge-unavailable');
        await desktop.saveApiSettings({
          provider: toLegacyProvider(provider),
          imageModel: draft.imageModel,
          visionModel: draft.visionModel,
          ...(providerModels[provider].loaded && { languageModels: providerModels[provider].languageModels }),
          ...(isThirdParty ? { baseUrl: baseUrls[provider].trim(), languageModel: draft.visionModel } : {}),
          ...(clearKey ? { clearKey: true } : draft.apiKey ? { apiKey: draft.apiKey } : {}),
        } as Parameters<typeof desktop.saveApiSettings>[0]);
      } else {
        saveApiConfig(draft);
      }
      onSaved();
      onClose();
    } catch (err) {
      setResult({ ok: false, msg: err instanceof Error ? err.message.replace(/^Error invoking remote method 'studio:api-settings:save':\s*(?:Error:\s*)?/, '') : tr('无法保存 API 设置，请重试。', 'Could not save API settings. Please try again.') });
    } finally {
      setSaving(false);
    }
  };

  const renderModelSelect = (field: keyof ModelIds, label: string, options: string[], placeholder: string) => {
    const available = withCurrentOption(options, ids[field]);
    return (
      <label className="block min-w-0 text-xs font-semibold">
        {label}
        <select
          value={ids[field]}
          disabled={disabled || !available.length}
          onChange={(event) => setCurrentModels({ [field]: event.target.value })}
          className={`${fieldClass} mt-1.5`}
        >
          {!available.length && <option value="">{placeholder}</option>}
          {available.map((model) => <option value={model} key={model}>{model}</option>)}
        </select>
      </label>
    );
  };

  return (
    <dialog ref={dialogRef} aria-labelledby="api-settings-title" className="task-dialog settings-dialog studio-scroll"
      onCancel={(event) => { event.preventDefault(); handleClose(); }}>
      <div>
        <div className="px-5 py-4 border-b border-studio-line flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-studio-accent text-studio-on-accent flex items-center justify-center"><KeyRound className="w-4 h-4" /></div>
            <div>
              <h3 id="api-settings-title" className="text-sm font-bold">{tr('API 设置', 'API Settings')}</h3>
              <p className="text-[11px] text-studio-muted">{tr('Live2D 与全息卡片共用当前供应商和模型', 'Live2D and Holo cards share the selected provider and models')}</p>
            </div>
          </div>
          <button type="button" aria-label={tr('关闭 API 设置', 'Close API Settings')} onClick={handleClose} disabled={saving || testing || networkBusy} className="p-1.5 rounded-lg text-studio-muted hover:bg-studio-selected cursor-pointer disabled:opacity-50"><X className="w-4 h-4" /></button>
        </div>

        <div className="p-5 space-y-4">
          <label className="block text-xs font-semibold">
            {tr('API 供应商', 'API Provider')}
            <select
              value={provider}
              disabled={disabled}
              onChange={(event) => { setProvider(toUiProvider(event.target.value)); setResult(null); }}
              className={`${fieldClass} mt-1.5`}
            >
              <option value="google">{tr('Google 官方', 'Google Official')}</option>
              <option value="openai">{tr('OpenAI 官方', 'OpenAI Official')}</option>
              {desktop && <option value="third-party">{tr('第三方供应商', 'Third-party Provider')}</option>}
            </select>
          </label>

          {isThirdParty && (
            <div className="space-y-3 rounded-xl border border-studio-line bg-studio-surface p-3">
              <label className="block text-xs font-semibold">
                {tr('站点 URL', 'Site URL')}
                <input type="url" value={baseUrls[provider]} disabled={disabled} onChange={(event) => changeThirdPartySite(event.target.value)} placeholder="https://..." className={`${fieldClass} mt-1.5`} />
              </label>
              <label className="block text-xs font-semibold">
                {tr('API Key', 'API Key')}
                <input type="password" value={keyDrafts[provider]} autoComplete="new-password" spellCheck={false} disabled={disabled || clearKey} onChange={(event) => changeKey(event.target.value)} placeholder={hasSavedKey ? tr('已保存，留空保留原密钥', 'Saved; leave blank to keep the existing key') : tr('填写供应商 Key', 'Enter provider key')} className={`${fieldClass} mt-1.5`} />
              </label>
              {hasSavedKey && <label className="flex items-center gap-1.5 text-xs text-slate-700"><input type="checkbox" checked={clearKey} disabled={disabled} onChange={(event) => changeKey('', event.target.checked)} />{tr('保存时清除已保存的密钥', 'Remove the existing key on save')}</label>}
              {siteChanged && hasSavedKey && <p className="text-[11px] text-studio-muted">{tr('站点已更改，请填入这个站点的 Key。', 'Site changed. Enter a key for this site.')}</p>}
            </div>
          )}

          {webHasServerKey && provider === 'google' && <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 flex items-center gap-2 text-xs text-emerald-800"><ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />{tr('服务端已配置 GEMINI_API_KEY。留空使用服务端密钥。', 'The server has GEMINI_API_KEY configured; leave blank to use the server key.')}</div>}

          {!isThirdParty && (
            <div>
              <label htmlFor="api-settings-google-key" className="block text-xs font-semibold mb-1.5">{provider === 'openai' ? 'OpenAI API Key' : 'Google Gemini API Key'}</label>
              <input id="api-settings-google-key" type="password" value={keyDrafts[provider]} autoComplete="new-password" spellCheck={false} disabled={disabled || clearKeys[provider]} onChange={(event) => changeKey(event.target.value)} placeholder={hasSavedKey ? tr('已保存，留空保留原密钥', 'Saved; leave blank to keep the existing key') : ''} className={fieldClass} />
              {desktop && <p className="text-[11px] text-studio-muted mt-1">{tr('密钥由桌面应用在本机加密保存，不写入网页存储。', 'The desktop app encrypts the key locally; it is never written to browser storage.')}</p>}
              {hasSavedKey && <label className="mt-2 flex items-center gap-1.5 text-xs text-slate-700"><input type="checkbox" checked={clearKeys[provider]} disabled={disabled} onChange={(event) => changeKey('', event.target.checked)} />{tr('保存时清除已保存的密钥', 'Remove the existing key on save')}</label>}
            </div>
          )}

          <section aria-labelledby="api-models-title" className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 id="api-models-title" className="text-xs font-bold">{tr('模型设置', 'Models')}</h4>
              </div>
              {desktop && <button type="button" onClick={() => void handleFetchModels()} disabled={!canFetchModels} aria-busy={fetchingModels} className="inline-flex items-center gap-1.5 rounded-lg border border-studio-focus bg-studio-surface hover:bg-studio-selected px-3 py-2 text-xs font-semibold cursor-pointer disabled:opacity-50">{fetchingModels && <Loader2 aria-hidden="true" className="w-3.5 h-3.5 animate-spin" />}{fetchingModels ? tr('获取中…', 'Loading…') : tr('获取模型', 'Get models')}</button>}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {renderModelSelect('imageModel', tr('图像模型', 'Image model'), providerModels[provider].imageModels, providerModels[provider].loaded ? tr('无图像模型', 'No image model') : tr('先获取模型', 'Load models first'))}
              {renderModelSelect('languageModel', tr('语言模型', 'Language model'), providerModels[provider].languageModels, providerModels[provider].loaded ? tr('无语言模型', 'No language models') : tr('先获取模型', 'Load models first'))}
            </div>
            {provider === 'openai' && <p className="text-[11px] text-studio-muted">{tr('Sunburst 适合精细编辑，Flare 适合快速出图。GPT Image 2 已弃用。实际权限以 OpenAI 账户为准，拆件需支持看图的语言模型。', 'Sunburst for detailed edits, Flare for speed. GPT Image 2 is deprecated. Access depends on your account. Splitting requires a vision model.')}</p>}
            {!desktop && <p className="text-[11px] text-studio-muted">{tr('网页版密钥保存在此浏览器，并经当前服务端转发。', 'Web keys are stored in this browser and sent through this server.')}</p>}
            {desktop && !desktop?.getApiModels && <p className="text-[11px] text-studio-muted">{tr('当前桌面 bridge 尚未提供“获取模型”接口，保存和选择已加载的模型仍可用。', 'The current desktop bridge does not expose a model-list API yet; saving and selecting loaded models remain available.')}</p>}
          </section>

          {desktop?.getNetworkSettings && desktop.saveNetworkSettings && desktop.checkNetwork && <NetworkSettings
            read={desktop.getNetworkSettings} save={desktop.saveNetworkSettings} check={desktop.checkNetwork}
            target={{ provider, baseUrl: baseUrls[provider] }} disabled={busy || loading || readFailed} onBusyChange={setNetworkBusy}
          />}

          {loading && <p role="status" className="text-xs text-studio-muted">{tr('正在读取桌面设置…', 'Reading desktop settings…')}</p>}
          {readFailed && <p role="alert" className="text-xs text-studio-focus">{tr('无法读取桌面 API 设置。请重新打开工作台后重试。', 'Could not read desktop API settings. Reopen the workbench and try again.')}</p>}
          {result && <div role="status" className={`rounded-xl border p-3 flex items-center gap-2 text-xs ${result.ok ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-studio-focus bg-studio-accent text-studio-focus'}`}>{result.ok ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}<span>{result.msg}</span></div>}
        </div>

        <div className="px-5 py-3.5 bg-studio-window border-t border-studio-line flex flex-wrap gap-2 items-center justify-between">
          <button type="button" onClick={() => void handleTest()} disabled={!canTest} className="inline-flex items-center gap-1.5 rounded-lg border border-studio-focus bg-studio-surface hover:bg-studio-selected px-3.5 py-2 text-xs font-semibold cursor-pointer disabled:opacity-50">{testing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}{desktop ? tr('测试已保存配置（可能计费）', 'Test Saved Settings (May Incur Charges)') : tr('测试连通性', 'Test Connection')}</button>
          <div className="flex items-center gap-2 ml-auto"><button type="button" onClick={handleClose} disabled={saving || testing || networkBusy} className="rounded-lg px-3.5 py-2 text-xs font-medium text-studio-muted hover:bg-studio-selected cursor-pointer disabled:opacity-50">{tr('取消', 'Cancel')}</button><button type="button" onClick={() => void handleSave()} disabled={disabled} className="rounded-lg bg-studio-accent hover:bg-studio-accent-hover px-4 py-2 text-xs font-semibold text-studio-on-accent cursor-pointer disabled:opacity-50">{tr('保存设置', 'Save Settings')}</button></div>
        </div>
      </div>
    </dialog>
  );
};
