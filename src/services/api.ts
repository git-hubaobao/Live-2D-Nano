import { BANANA3_MODEL_ID, supportsImageModel, OPENAI_IMAGE_MODELS, OPENAI_VISION_MODEL, PORTRAIT_DOWNLOAD_MS, portraitTimeoutMs, type PortraitImageSize } from '../types/portrait';
import { getDesktopBridge, type ApiProvider, type DesktopApiSettings } from './desktopBridge';
import type { AvatarLandmarks, DecomposeProgressEvent, PartRole, RigPart } from '../types/rig';

import type { CardJobInput, CardJobResult } from '../holo/contracts';

export async function runCardJob(input: CardJobInput, signal: AbortSignal): Promise<CardJobResult> {
  const headers = await buildRequestHeaders();
  signal.throwIfAborted();
  const deadline = AbortSignal.timeout(portraitTimeoutMs(input.imageSize ?? '1K') + 15000);
  try {
    const response = await fetch('/api/holo/generate', {
      method: 'POST', headers, body: JSON.stringify(input), signal: AbortSignal.any([signal, deadline]),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'HTTP ' + response.status);
    if (data?.jobId !== input.jobId || !Array.isArray(data.warnings) || !Array.isArray(data.images)
        || !data.images.length || data.images.length > 12
        || !data.images.every((image: any) => /^data:image\/(png|jpeg|webp);base64,/.test(image?.dataUrl))) {
      throw new Error('无效的卡片结果 / Invalid card response');
    }
    return data;
  } catch (error) {
    signal.throwIfAborted();
    if (deadline.aborted) throw new Error('响应超时，请先核对任务记录。 / Timeout. Check provider history.');
    if (error instanceof SyntaxError || error instanceof TypeError) throw new Error('无法读取卡片响应 / Invalid card response');
    throw error;
  }
}

export interface StoredApiConfig {
  provider?: 'openai' | 'google';
  apiKey: string;
  imageModel: string;
  visionModel: string;
}

const STORAGE_KEY = 'nano_live2d_studio_gemini_cfg_v1';

export const DEFAULT_API_CONFIG: StoredApiConfig = {
  apiKey: '',
  imageModel: BANANA3_MODEL_ID,
  visionModel: 'gemini-4-hydrogen',
};

export function loadApiConfig(selection?: 'google' | 'openai'): StoredApiConfig {
  if (getDesktopBridge()) return { ...DEFAULT_API_CONFIG };
  try {
    const provider = selection ?? (localStorage.getItem(STORAGE_KEY + '_active') === 'openai' ? 'openai' : 'google');
    const openai = provider === 'openai';
    const defaults = openai ? {provider, apiKey: '', imageModel: OPENAI_IMAGE_MODELS[0], visionModel: OPENAI_VISION_MODEL} : DEFAULT_API_CONFIG;
    const raw = localStorage.getItem(openai ? STORAGE_KEY + '_openai' : STORAGE_KEY);
    if (!raw) return { ...defaults };
    const parsed = JSON.parse(raw);
    return {
      ...(openai && {provider}),
      apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey : '',
      imageModel: supportsImageModel(provider, parsed.imageModel)
        ? parsed.imageModel.trim()
        : defaults.imageModel,
      visionModel: typeof parsed.visionModel === 'string' && parsed.visionModel.trim()
        ? parsed.visionModel.trim()
        : defaults.visionModel,
    };
  } catch {
    return { ...DEFAULT_API_CONFIG };
  }
}

export function saveApiConfig(cfg: StoredApiConfig): void {
  if (getDesktopBridge()) throw new Error('Use the desktop bridge to save API settings');
  const provider = cfg.provider ?? 'google';
  localStorage.setItem(provider === 'openai' ? STORAGE_KEY + '_openai' : STORAGE_KEY, JSON.stringify(cfg));
  localStorage.setItem(STORAGE_KEY + '_active', provider);
}

function buildHeaders(cfg: StoredApiConfig): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (cfg.provider === 'openai') headers['x-nano-api-provider'] = 'openai';
  if (cfg.apiKey.trim()) headers[cfg.provider === 'openai' ? 'x-openai-api-key' : 'x-gemini-api-key'] = cfg.apiKey.trim();
  if (cfg.imageModel.trim()) headers['x-image-model'] = cfg.imageModel.trim();
  if (cfg.visionModel.trim()) headers['x-vision-model'] = cfg.visionModel.trim();
  return headers;
}

export const PROVIDER_URL_MISSING = 'Set the third-party site URL in API Settings first.';

async function buildRequestHeaders(saved?: DesktopApiSettings): Promise<Record<string, string>> {
  const desktop = getDesktopBridge();
  if (!desktop) return buildHeaders(loadApiConfig());
  const settings = saved ?? await desktop.getApiSettings?.();
  if (!settings) throw new Error('API requests are only available in the desktop workbench');
  if (settings.provider !== 'google' && settings.provider !== 'openai' && !settings.baseUrl) throw new Error(PROVIDER_URL_MISSING);
  if (!settings.hasKey) throw new Error('Set the API key in desktop API settings first');
  // The main process authorizes this same-origin request. No Key or provider credentials
  // pass through renderer request headers or the request body.
  return { 'Content-Type': 'application/json' };
}

export interface ApiHealth {
  ok: boolean;
  hasServerKey: boolean;
  baseUrl?: string;
  hasKey: boolean;
  provider: ApiProvider;
  imageModel: string;
  visionModel: string;
}

export async function checkApiHealth(): Promise<ApiHealth> {
  const desktop = getDesktopBridge();
  if (desktop) {
    if (!desktop.getApiSettings) throw new Error('API settings are only available in the desktop workbench');
    const settings = await desktop.getApiSettings();
    return { ...settings, ok: true, hasServerKey: false };
  }

  const local = loadApiConfig();
  const res = await fetch('/api/health');
  const json = await res.json();
  return {
    ok: Boolean(json.ok),
    hasServerKey: Boolean(json.hasServerKey),
    hasKey: Boolean(local.apiKey.trim() || (local.provider !== 'openai' && json.hasServerKey)),
    provider: local.provider ?? 'google',
    imageModel: local.imageModel || json.imageModel || DEFAULT_API_CONFIG.imageModel,
    visionModel: local.visionModel || json.visionModel || DEFAULT_API_CONFIG.visionModel,
  };
}

export async function testConnectionApi(cfg?: StoredApiConfig): Promise<{
  ok: boolean;
  latencyMs?: number;
  message?: string;
  error?: string;
}> {
  const res = await fetch('/api/test-connection', getDesktopBridge()
    ? { method: 'POST', headers: await buildRequestHeaders() }
    : { method: 'POST', headers: buildHeaders(cfg ?? loadApiConfig()), body: JSON.stringify(cfg) });
  return res.json();
}

export async function generateCharacterApi(params: {
  prompt: string;
  referenceImage?: string;
  aspectRatio?: '3:4' | '1:1' | '2:3';
  imageSize?: PortraitImageSize;
}, cancelSignal?: AbortSignal): Promise<{ imageUrl: string; model: string }> {
  // The local server normally returns its own timeout; this also bounds a stalled local connection.
  const settings = await getDesktopBridge()?.getApiSettings?.();
  const headers = await buildRequestHeaders(settings);
  const downloadMs = settings && settings.provider !== 'google' ? PORTRAIT_DOWNLOAD_MS : 0;
  const deadline = AbortSignal.timeout(portraitTimeoutMs(params.imageSize) + downloadMs + 15_000);
  const signal = cancelSignal ? AbortSignal.any([cancelSignal, deadline]) : deadline;
  try {
    const res = await fetch('/api/generate-character', {
      method: 'POST', headers, body: JSON.stringify(params), signal,
    });
    const json = await res.json().catch((error) => {
      if (signal.aborted) signal.throwIfAborted();
      if (!(error instanceof SyntaxError)) throw error;
      throw new Error('生成服务返回了无效响应（HTTP ' + res.status + '）。');
    });
    if (!res.ok) {
      const message = json.error || 'HTTP ' + res.status;
      const elapsed = typeof json.elapsedMs === 'number' && Number.isFinite(json.elapsedMs) && json.elapsedMs >= 0
        ? '（已等待 ' + Math.round(json.elapsedMs / 1000) + ' 秒）' : '';
      throw new Error(message + (json.code === 'THIRD_PARTY_NETWORK' || json.code === 'THIRD_PARTY_UNAVAILABLE' ? elapsed : ''));
    }
    return json;
  } catch (error) {
    if (deadline.aborted && !cancelSignal?.aborted) throw new Error('等待生成响应超时，请稍后重试。');
    if (signal.aborted) signal.throwIfAborted();
    if (error instanceof TypeError) throw new Error('与本地生成服务的连接中断，请重试。');
    throw error;
  }
}

export async function decomposeCharacterStreamApi(
  params: {
    imageUrl: string;
    mode: 'precision-face' | 'fast-layered';
    imageSize: '1K' | '2K';
    removeBgFirst: boolean;
    width: number;
    height: number;
  },
  onEvent: (ev: DecomposeProgressEvent) => void,
  signal?: AbortSignal
): Promise<{ parts: RigPart[]; landmarks: AvatarLandmarks; cleanSourceUrl: string }> {
  const res = await fetch('/api/decompose', {
    method: 'POST',
    headers: await buildRequestHeaders(),
    body: JSON.stringify(params),
    signal,
  });

  if (!res.ok) {
    const errJson = await res.json().catch(() => ({}));
    throw new Error(errJson.error || `拆件请求失败 (HTTP ${res.status})`);
  }

  const reader = res.body?.getReader();
  if (!reader) throw new Error('浏览器不支持 SSE 流式读取');

  const decoder = new TextDecoder();
  let buffer = '';
  let finalResult: { parts: RigPart[]; landmarks: AvatarLandmarks; cleanSourceUrl: string } | null = null;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const chunks = buffer.split('\n\n');
    buffer = chunks.pop() || '';

    for (const chunk of chunks) {
      const line = chunk
        .split('\n')
        .find((l) => l.startsWith('data: '));
      if (!line) continue;
      const payload = JSON.parse(line.slice(6));
      if (payload.stage === 'error' || payload.error) {
        throw new Error(payload.error || '拆件异常中断');
      }
      if (payload.stage === 'complete') {
        finalResult = {
          parts: payload.parts,
          landmarks: payload.landmarks,
          cleanSourceUrl: payload.cleanSourceUrl,
        };
      } else {
        onEvent(payload as DecomposeProgressEvent);
      }
    }
  }

  if (!finalResult) {
    throw new Error('服务端未返回完整拆件结果');
  }
  return finalResult;
}

export async function regeneratePartApi(params: {
  sourceImageUrl: string;
  role: PartRole;
  landmarks: AvatarLandmarks;
  width: number;
  height: number;
  customInstruction?: string;
}): Promise<{ part: RigPart }> {
  const res = await fetch('/api/regenerate-part', {
    method: 'POST',
    headers: await buildRequestHeaders(),
    body: JSON.stringify(params),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
  return json;
}
