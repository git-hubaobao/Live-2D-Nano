import { GoogleGenAI } from '@google/genai';
import { isBanana3Model, isGptImage, supportsImageModel, PORTRAIT_DOWNLOAD_MS } from '../src/types/portrait.js';
import { setTimeout as delay } from 'node:timers/promises';

export const OPENAI_SITE = 'https://api.openai.com';
export type NanoBananaProvider = 'openai' | 'google' | 'apilink' | 'third-party';

export class NanoBananaProviderError extends Error {
  readonly status: 400 | 501;

  constructor(readonly code: 'INVALID_NANO_BANANA_PROVIDER' | 'APILINK_PROTOCOL_UNVERIFIED') {
    super(code === 'APILINK_PROTOCOL_UNVERIFIED'
      ? '第三方供应商尚未设置站点 URL，未发送请求。'
      : '不支持的 API 供应商，请选择 Google、OpenAI 或第三方站点。');
    this.name = 'NanoBananaProviderError';
    this.status = code === 'APILINK_PROTOCOL_UNVERIFIED' ? 501 : 400;
  }
}

export function resolveNanoBananaProvider(value: unknown): NanoBananaProvider {
  if (value === undefined || value === 'google') return 'google';
  if (value === 'openai') return 'openai';
  if (value === 'apilink' || value === 'third-party') return value;
  throw new NanoBananaProviderError('INVALID_NANO_BANANA_PROVIDER');
}

export function assertNanoBananaProviderReady(provider: NanoBananaProvider, baseUrl?: string): void {
  if (['apilink', 'third-party'].includes(resolveNanoBananaProvider(provider)) && !baseUrl?.trim()) {
    throw new NanoBananaProviderError('APILINK_PROTOCOL_UNVERIFIED');
  }
}

export function createGoogleNanoBananaClient(
  apiKey: string,
  provider?: NanoBananaProvider,
  providerFetch?: typeof fetch,
): GoogleGenAI {
  assertNanoBananaProviderReady(resolveNanoBananaProvider(provider));
  if (provider === 'openai') throw new Error('OpenAI 不能使用 Google 接口。');
  return new GoogleGenAI({
    apiKey,
    vertexai: false,
    httpOptions: {
      baseUrl: 'https://generativelanguage.googleapis.com',
      apiVersion: 'v1beta',
      timeout: 360_000,
      ...(providerFetch && { fetch: providerFetch }),
    },
  });
}

type GeminiContentPart = { text: string } | { inlineData: { data: string; mimeType: string } };

export class ThirdPartyGeminiHttpError extends Error {
  constructor(readonly status: number, message: string, readonly noChannel = false, readonly retryAfterMs?: number) { super(message); }
}

export class ImageProviderTimeout extends Error {
  constructor(message = '图像请求超时：供应商未在等待时限内返回结果，请稍后重试。') { super(message); }
}

const providerNetworkCodes: Readonly<Record<string, string>> = {
  ERR_NAME_NOT_RESOLVED: '无法解析第三方站点域名，请检查网络或站点地址。',
  ENOTFOUND: '无法解析第三方站点域名，请检查网络或站点地址。',
  EAI_AGAIN: '暂时无法解析第三方站点域名，请检查网络后再试。',
  ERR_INTERNET_DISCONNECTED: '系统网络已断开，请恢复网络连接。',
  ERR_NETWORK_CHANGED: '生成期间系统网络发生切换。',
  ERR_PROXY_CONNECTION_FAILED: '无法连接 Windows 当前使用的代理。',
  ERR_TUNNEL_CONNECTION_FAILED: 'Windows 当前使用的代理无法连接第三方站点。',
  ERR_CONNECTION_REFUSED: '第三方站点拒绝建立连接。',
  ERR_CERT_AUTHORITY_INVALID: '第三方站点或网络代理的证书不受系统信任。',
  ERR_CERT_DATE_INVALID: '第三方站点的证书日期无效，请检查系统时间。',
  ERR_CERT_COMMON_NAME_INVALID: '第三方站点证书与域名不匹配。',
  ERR_SSL_PROTOCOL_ERROR: '与第三方站点建立加密连接失败。',
  ERR_CONNECTION_RESET: '连接被重置。',
  ECONNRESET: '连接被重置。',
  UND_ERR_SOCKET: '连接提前关闭。',
  ERR_CONNECTION_CLOSED: '连接提前关闭。',
  ERR_EMPTY_RESPONSE: '连接关闭前没有返回 HTTP 响应。',
  ERR_HTTP2_PROTOCOL_ERROR: 'HTTP/2 连接异常中止。',
  ERR_HTTP2_PING_FAILED: 'HTTP/2 连接未响应。',
  ERR_CONTENT_LENGTH_MISMATCH: '站点返回的数据没有传完。',
  ERR_INCOMPLETE_CHUNKED_ENCODING: '站点返回的数据没有传完。',
  ERR_CONNECTION_TIMED_OUT: '与第三方站点建立连接超时。',
  ETIMEDOUT: '网络连接超时。',
};

type ProviderTransportStage = 'request' | 'response';

function providerNetworkCode(error: unknown): string | undefined {
  // Some versions of Chromium supply only a net::ERR_* message, while Node
  // usually puts a code in the cause. Never surface upstream error text or URLs.
  for (let i = 0; i < 4 && error && typeof error === 'object'; i++) {
    const info = error as { code?: unknown; message?: unknown; cause?: unknown };
    for (const candidate of [info.code, info.message]) {
      if (typeof candidate !== 'string') continue;
      const code = /^(?:net::)?([A-Z][A-Z0-9_]+)$/.exec(candidate)?.[1];
      if (code && Object.hasOwn(providerNetworkCodes, code)) return code;
    }
    error = info.cause;
  }
}

export class ThirdPartyTransportError extends Error {
  constructor(readonly stage: ProviderTransportStage, readonly networkCode?: string) {
    const prefix = stage === 'response' ? '下载第三方生成结果时连接中断' : '连接第三方 API 中断';
    const detail = networkCode ? '（' + networkCode + '）：' + providerNetworkCodes[networkCode] : '，未收到完整响应。';
    super(prefix + detail + '若供应商已记录这次请求，请确认状态后再重试。');
  }
}

function throwProviderTransportError(error: unknown, signal: AbortSignal, stage: ProviderTransportStage): never {
  if (signal.aborted && signal.reason?.name !== 'TimeoutError') signal.throwIfAborted();
  if (signal.reason?.name === 'TimeoutError' || (error instanceof Error && error.name === 'TimeoutError')) {
    throw new ImageProviderTimeout(stage === 'response' ? '第三方已响应，但结果下载超时。请先检查供应商的任务记录，避免重复计费。' : undefined);
  }
  throw new ThirdPartyTransportError(stage, providerNetworkCode(error));
}

type GeminiRelayRequest = {
  model: string; parts: GeminiContentPart[]; image?: { aspectRatio?: string; imageSize?: string };
  signal?: AbortSignal; portraitWaitMs?: number;
};

// Never expose the relay's message: it can contain credentials or the prompt.
async function unavailableError(response: Response): Promise<ThirdPartyGeminiHttpError> {
  const payload = await readBoundedJson(response, 16 * 1024).catch(() => null) as
    { error?: { code?: unknown; type?: unknown; status?: unknown; message?: unknown } } | null;
  const error = payload?.error;
  const codes = [error?.code, error?.type, error?.status];
  const noChannel = codes.some(code => code === 'no_available_channel' || code === 'no_available_provider');
  const message = typeof error?.message === 'string' ? error.message : '';
  const hint = noChannel || /no available channel|无可用渠道|没有可用的渠道/i.test(message)
    ? '供应商没有可用的模型渠道，请检查该模型的分组和可用性。'
    : codes.includes('MODEL_OVERLOADED') || /overloaded|high demand|负载过高|服务繁忙/i.test(message)
      ? '模型服务繁忙。' : '第三方服务暂不可用。';
  const retry = response.headers.get('retry-after')?.trim();
  const wait = retry && /^\d+$/.test(retry) ? Number(retry) * 1000 : retry ? Date.parse(retry) - Date.now() : undefined;
  const retryAfterMs = wait !== undefined && Number.isFinite(wait) ? Math.max(0, wait) : undefined;
  const advice = retryAfterMs ? `建议 ${Math.ceil(retryAfterMs / 1000)} 秒后再试。` : '';
  return new ThirdPartyGeminiHttpError(503, `${hint}（HTTP 503）${advice}请先核对任务记录，避免重复计费。`, noChannel, retryAfterMs);
}

/** Gemini-compatible relays use generateContent rather than Google's Interactions API. */
export async function generateThirdPartyContent(
  config: { baseUrl?: string; apiKey: string; providerFetch?: typeof fetch },
  request: GeminiRelayRequest,
): Promise<{ images: Array<{ data: string; mimeType: string }>; text: string }> {
  const site = normalizeGeminiBaseUrl(config.baseUrl);
  const model = request.model.replace(/^models\//i, '');
  // Some relays advertise namespaced IDs. Encode the ID as one URL segment.
  if (!/^(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9._-]+$/.test(model) || model === '.' || model === '..') throw new Error('模型 ID 格式不正确。');
  const generationConfig = request.image
    ? { responseModalities: ['TEXT', 'IMAGE'], imageConfig: { ...request.image } }
    : { responseModalities: ['TEXT'] };
  const url = `${site}/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const body = JSON.stringify({ contents: [{ role: 'user', parts: request.parts }], generationConfig });
  const send = (signal: AbortSignal, onDownload?: () => void) => requestGeminiContent(config, url, body, signal, onDownload);
  if (request.portraitWaitMs === undefined) return send(request.signal ?? AbortSignal.timeout(360_000));

  // The signal passed to fetch also controls the body. Detach only the first
  // deadline after headers, never the user's cancellation signal.
  const timeout = new AbortController();
  const signal = request.signal ? AbortSignal.any([request.signal, timeout.signal]) : timeout.signal;
  const expire = () => timeout.abort(new DOMException('Portrait timed out', 'TimeoutError'));
  let timer = setTimeout(expire, request.portraitWaitMs);
  try {
    const receive = () => send(signal, () => {
      clearTimeout(timer);
      timer = setTimeout(expire, PORTRAIT_DOWNLOAD_MS);
    });
    try {
      return await receive();
    } catch (error) {
      // Only an explicit pre-routing rejection is safe to resubmit. In particular,
      // a generic 503, a timeout or a broken download may already have been billed.
      if (!(error instanceof ThirdPartyGeminiHttpError) || !error.noChannel || (error.retryAfterMs ?? 0) > 15_000) throw error;
      await delay(Math.max(2000, error.retryAfterMs ?? 0), undefined, { signal }).catch(err => throwProviderTransportError(err, signal, 'request'));
      return await receive();
    }
  } finally {
    clearTimeout(timer);
  }
}

async function requestGeminiContent(
  config: { apiKey: string; providerFetch?: typeof fetch }, url: string, body: string,
  signal: AbortSignal, onDownload?: () => void,
) {
  let response: Response;
  try {
    signal.throwIfAborted();
    response = await (config.providerFetch ?? globalThis.fetch)(url, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': config.apiKey },
      body, redirect: 'error', signal,
    });
  } catch (error) {
    throwProviderTransportError(error, signal, 'request');
  }
  if (!response.ok) {
    if (response.status === 503) throw await unavailableError(response);
    await response.body?.cancel().catch(() => {});
    if (response.status === 408 || response.status === 504) throw new ImageProviderTimeout('第三方供应商返回请求超时（HTTP ' + response.status + '）。请稍后重试。');
    const hint = response.status === 401 || response.status === 403 ? '请检查此站点的 API Key 和模型权限。'
      : response.status === 400 || response.status === 404 ? '请检查模型是否支持本次任务及所选尺寸。'
      : response.status === 429 ? '请检查第三方服务的额度或限流。' : '请稍后重试或检查第三方服务。';
    throw new ThirdPartyGeminiHttpError(response.status, `第三方 API 请求失败（HTTP ${response.status}）。${hint}`);
  }
  onDownload?.();
  type Part = { text?: string; thought?: boolean; inlineData?: { data?: string; mimeType?: string }; inline_data?: { data?: string; mime_type?: string } };
  const payload: { candidates?: Array<{ content?: { parts?: Part[] } }> } = await response.json().catch((error) => {
    if (!signal.aborted && error instanceof SyntaxError) throw new Error('第三方 API 返回了无法解析的响应。');
    throwProviderTransportError(error, signal, 'response');
  });
  const parts = payload.candidates?.[0]?.content?.parts ?? [];
  const images: Array<{ data: string; mimeType: string }> = [];
  const text: string[] = [];
  for (const part of parts) {
    if (part.thought) continue;
    if (typeof part.text === 'string') text.push(part.text);
    const data = part.inlineData?.data ?? part.inline_data?.data;
    const mimeType = part.inlineData?.mimeType ?? part.inline_data?.mime_type;
    if (typeof data === 'string' && typeof mimeType === 'string' && /^image\/(png|jpeg|webp)$/i.test(mimeType)) images.push({ data, mimeType });
  }
  return { images, text: text.join('\n') };
}

export type GeminiCompatibleModel = {
  name: string;
  displayName: string;
  supportedGenerationMethods: string[];
};

const MAX_MODEL_RESPONSE_BYTES = 2 * 1024 * 1024;

export async function readBoundedJson(response: Response, maxBytes = MAX_MODEL_RESPONSE_BYTES): Promise<unknown> {
  const declaredLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    await response.body?.cancel().catch(() => {});
    throw new Error('Model-list response is too large.');
  }
  if (!response.body) throw new Error('Invalid model-list response.');

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw new Error('Model-list response is too large.');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return JSON.parse(new TextDecoder().decode(bytes));
}

async function describeModelListError(response: Response, provider: 'google' | 'third-party'): Promise<string> {
  const label = `获取模型失败（HTTP ${response.status}）`;
  if (provider !== 'google') {
    await response.body?.cancel().catch(() => {});
    return `${label}：请检查站点地址、密钥和接口协议。`;
  }

  // Only report recognised Google error codes. Do not display or log the
  // remote error message, which can include request or account information.
  let error: { status?: unknown; details?: unknown } | undefined;
  try {
    const payload = await readBoundedJson(response);
    if (payload && typeof payload === 'object' && 'error' in payload && payload.error && typeof payload.error === 'object') {
      error = payload.error;
    }
  } catch {
    // Non-JSON, unreadable or oversized error body: report the HTTP status only.
  }
  const reasons = Array.isArray(error?.details)
    ? error.details.flatMap((item) => item && typeof item === 'object' && typeof item.reason === 'string' ? [item.reason] : [])
    : [];
  if (reasons.includes('API_KEY_INVALID')) {
    return `${label}：Google 不接受这个 API Key（API_KEY_INVALID）。请使用 Google AI Studio 为 Gemini API 创建的 Key，只粘贴密钥本身。`;
  }
  if (reasons.includes('SERVICE_DISABLED')) {
    return `${label}：该 Key 的项目未启用 Gemini API（SERVICE_DISABLED）。`;
  }
  if (reasons.includes('API_KEY_SERVICE_BLOCKED')) {
    return `${label}：此 Key 的 API 限制禁止访问 Gemini API（API_KEY_SERVICE_BLOCKED）。`;
  }
  if (error?.status === 'FAILED_PRECONDITION') {
    return `${label}：Google 报告项目不满足调用条件（FAILED_PRECONDITION），请在 AI Studio 检查项目的服务可用性、地区与计费状态。`;
  }
  if (response.status === 400) return `${label}：Google 拒绝了模型列表请求，未返回可识别的原因。请核对所填的是 Google Gemini API Key。`;
  if (response.status === 401 || response.status === 403) return `${label}：请检查 Google Gemini API Key 及其项目权限。`;
  if (response.status === 429) return `${label}：请求受到 Google 配额或频率限制，请稍后重试或检查配额。`;
  return `${label}：请稍后重试或检查 Google 服务状态。`;
}

export function normalizeGeminiBaseUrl(value: unknown): string {
  if (typeof value !== 'string' || value.length > 2048 || /[\x00-\x20\x7f]/.test(value)) {
    throw new Error('Invalid site URL.');
  }
  let url: URL;
  try { url = new URL(value.trim()); } catch { throw new Error('Invalid site URL.'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('Site URL must be HTTP(S) without credentials, query, or fragment.');
  }
  return url.toString().replace(/\/+$/, '').replace(/\/v1(?:beta)?$/i, '');
}

export async function fetchGeminiCompatibleModels(input: {
  provider: unknown;
  baseUrl?: unknown;
  apiKey: string;
}, providerFetch: typeof fetch = globalThis.fetch): Promise<{ models: GeminiCompatibleModel[] }> {
  const provider = input.provider === 'apilink' ? 'third-party' : input.provider;
  const baseUrl = provider === 'google'
    ? 'https://generativelanguage.googleapis.com'
    : provider === 'third-party'
      ? normalizeGeminiBaseUrl(input.baseUrl)
      : '';
  if (!baseUrl) throw new Error('Unsupported API provider.');
  if (typeof input.apiKey !== 'string' || !input.apiKey.trim() || input.apiKey.length > 4096) {
    throw new Error('API Key is required.');
  }

  const signal = AbortSignal.timeout(20_000);
  const models: GeminiCompatibleModel[] = [];
  const seen = new Set<string>();
  let pageToken = '';
  for (let page = 0; page < MAX_MODEL_PAGES; page++) {
    const url = new URL(baseUrl + '/v1beta/models');
    if (pageToken) url.searchParams.set('pageToken', pageToken);
    const payload = await getModelPage(url, { 'x-goog-api-key': input.apiKey.trim() }, providerFetch, signal, provider === 'google' ? 'google' : 'third-party');
    if (!Array.isArray(payload.models)) throw new Error('Invalid model-list response.');
    for (const item of payload.models) {
      if (!isModelId(item?.name)) continue;
      models.push({
        name: item.name,
        displayName: typeof item.displayName === 'string' ? item.displayName.slice(0, 250) : item.name,
        supportedGenerationMethods: Array.isArray(item.supportedGenerationMethods)
          ? item.supportedGenerationMethods.filter((method: unknown): method is string => typeof method === 'string').slice(0, 50)
          : [],
      });
    }
    if (typeof payload.nextPageToken !== 'string' || !payload.nextPageToken) return { models };
    pageToken = nextModelCursor(payload.nextPageToken, seen);
  }
  throw new Error('模型列表页数超出安全上限。');
}

const MAX_MODEL_PAGES = 20;

function nextModelCursor(cursor: string, seen: Set<string>): string {
  if (cursor.length > 2048 || seen.has(cursor)) throw new Error('模型列表分页信息无效。');
  seen.add(cursor);
  return cursor;
}

function isModelId(value: unknown): value is string {
  return typeof value === 'string' && Boolean(value.trim()) && value.length <= 250 && !/[\x00-\x1f\x7f]/.test(value);
}

async function getModelPage(url: URL, headers: HeadersInit, providerFetch: typeof fetch, signal: AbortSignal, provider: 'google' | 'third-party') {
  let response: Response;
  try {
    response = await providerFetch(url.href, { method: 'GET', headers, redirect: 'error', signal });
  } catch {
    if (signal.aborted) throw new Error('获取模型超时，请检查系统网络能否访问所选 API 服务。');
    throw new Error('无法连接所选 API 服务，请检查系统网络或服务地址。');
  }
  if (!response.ok) throw new Error(await describeModelListError(response, provider));
  try {
    const payload = await readBoundedJson(response);
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('Invalid model-list response.');
    return payload as Record<string, any>;
  } catch (error) {
    if (error instanceof Error && error.message === 'Model-list response is too large.') throw error;
    if (signal.aborted) throw new Error('获取模型超时，请检查系统网络能否访问所选 API 服务。');
    throw new Error('Invalid model-list response.');
  }
}

export function isThirdPartyGeminiModel(model: string): boolean {
  return /^(?:models\/)?(?:gemini-|nano[-_. ]?banana)/i.test(model);
}

const geminiImageName = /^(?:models\/)?(?:(?:gemini-)?nano[-_. ]?banana|gemini-[\w.-]*image)/i;
const nonChatName = /(?:^|[\/_. -])(?:embedding|embed|tts|speech|audio|live|realtime|image|video|rerank|moderation|transcri(?:be|ption))(?:$|[\/_. -])|(?:^|\/)(?:dall-e|flux|sdxl|stable-diffusion|imagen|seedream|seedance|wan[\d.-]|veo|whisper|bge|text-embedding)/i;
const explicitChatEndpoint = /^(?:chat(?:[-_ ]?completions?)?|(?:\/v1)?\/chat\/completions|openai[-_ ]chat)$/i;
const nonChatEndpoint = /image[-_ /]?generat|image[-_ /]?edit|video|speech|audio|embedd|rerank|moderation|tts/i;
const distinct = (names: string[]) => [...new Set(names)];

function isOpenAIChatModel(item: any): boolean {
  if (!isModelId(item?.id) || isBanana3Model(item.id)) return false;
  const types: string[] = Array.isArray(item.supported_endpoint_types)
    ? item.supported_endpoint_types.filter((type: unknown): type is string => typeof type === 'string') : [];
  // Trust explicit chat capability even for models with multiple modalities. With generic or
  // absent metadata, omit clearly non-chat IDs rather than guessing a list of supported families.
  if (types.some((type) => explicitChatEndpoint.test(type))) return true;
  if (geminiImageName.test(item.id) || nonChatName.test(item.id) || types.some((type) => nonChatEndpoint.test(type))) return false;
  return !types.length || types.some((type) => /^openai$/i.test(type));
}

async function fetchOpenAICompatibleModels(config: { baseUrl: string; apiKey: string }, providerFetch: typeof fetch): Promise<{ imageModels: string[]; languageModels: string[] }> {
  const signal = AbortSignal.timeout(20_000);
  const imageModels: string[] = [];
  const languageModels: string[] = [];
  const seen = new Set<string>();
  let cursor = '';
  for (let page = 0; page < MAX_MODEL_PAGES; page++) {
    const url = new URL(config.baseUrl + '/v1/models');
    if (cursor) url.searchParams.set('after', cursor);
    const payload = await getModelPage(url, { Authorization: 'Bearer ' + config.apiKey }, providerFetch, signal, 'third-party');
    if (!Array.isArray(payload.data)) throw new Error('语言模型列表格式无效。');
    for (const item of payload.data) {
      if (isModelId(item?.id) && (isBanana3Model(item.id) || isGptImage(item.id))) imageModels.push(item.id);
      else if (isOpenAIChatModel(item)) languageModels.push(item.id);
    }
    if (payload.has_more !== true) return { imageModels, languageModels };
    const next = payload.last_id ?? payload.data.at(-1)?.id;
    if (typeof next !== 'string' || !next) throw new Error('语言模型分页信息无效。');
    cursor = nextModelCursor(next, seen);
  }
  throw new Error('语言模型列表页数超出安全上限。');
}

export async function fetchProviderModels(input: {
  provider: unknown; baseUrl?: unknown; apiKey: string;
}, providerFetch: typeof fetch = globalThis.fetch): Promise<{ imageModels: string[]; languageModels: string[]; partial?: boolean }> {
  const thirdParty = input.provider === 'third-party' || input.provider === 'apilink';
  const baseUrl = thirdParty ? normalizeGeminiBaseUrl(input.baseUrl) : undefined;
  const apiKey = input.apiKey.trim();
  if (!apiKey || apiKey.length > 4096) throw new Error('请先填写 API Key。');
  if (input.provider === 'openai') {
    const catalog = await fetchOpenAICompatibleModels({baseUrl: OPENAI_SITE, apiKey}, providerFetch);
    return {
      imageModels: distinct(catalog.imageModels.filter(id => supportsImageModel('openai', id))),
      languageModels: distinct(catalog.languageModels.filter(id => /^(?:gpt-|o[134](?:-|$))/.test(id))),
    };
  }
  const [gemini, chat] = await Promise.allSettled([
    fetchGeminiCompatibleModels({ ...input, baseUrl, apiKey }, providerFetch),
    baseUrl ? fetchOpenAICompatibleModels({ baseUrl, apiKey }, providerFetch) : Promise.resolve({ imageModels: [], languageModels: [] }),
  ]);
  if (gemini.status === 'rejected' && (!thirdParty || chat.status === 'rejected')) {
    throw new Error(chat.status === 'rejected' ? 'Gemini：' + gemini.reason.message + ' 语言模型：' + chat.reason.message : gemini.reason.message);
  }
  const models = gemini.status === 'fulfilled' ? gemini.value.models : [];
  const languageModels = models.filter(({ name, supportedGenerationMethods: methods }) =>
    (!thirdParty || isThirdPartyGeminiModel(name)) && !isBanana3Model(name) && !geminiImageName.test(name) && !nonChatName.test(name) &&
    (!methods.length || methods.some((method) => /^(?:generateContent|chat|generateText|createInteraction)$/i.test(method))),
  ).map(({ name }) => name);
  const imageModels = models.filter(({ name }) => isBanana3Model(name) || (thirdParty && isGptImage(name))).map(({ name }) => name);
  // Merge catalogs without inventing aliases. Preserve the exact IDs returned by the
  // provider; prefer the Gemini entry for duplicate IDs where both catalogs agree.
  const mergeIds = (primary: string[], secondary: string[]) => {
    const known = new Set(primary.map((name) => name.replace(/^models\//i, '')));
    return distinct([...primary, ...secondary.filter((name) => !known.has(name.replace(/^models\//i, '')))]);
  };
  const partial = thirdParty && (gemini.status === 'rejected' || chat.status === 'rejected');
  return {
    imageModels: mergeIds(imageModels, chat.status === 'fulfilled' ? chat.value.imageModels : []),
    languageModels: mergeIds(languageModels, chat.status === 'fulfilled' ? chat.value.languageModels : []),
    ...(partial && { partial: true }),
  };
}

export async function generateThirdPartyChat(
  config: { baseUrl?: string; apiKey: string; providerFetch?: typeof fetch },
  request: { model: string; prompt: string; image?: { data: string; mimeType: string } },
): Promise<string> {
  const site = normalizeGeminiBaseUrl(config.baseUrl);
  const content = request.image ? [
    { type: 'text', text: request.prompt },
    { type: 'image_url', image_url: { url: `data:${request.image.mimeType};base64,${request.image.data}` } },
  ] : request.prompt;
  let response: Response;
  try {
    response = await (config.providerFetch ?? globalThis.fetch)(`${site}/v1/chat/completions`, {
      method: 'POST', headers: { 'content-type': 'application/json', Authorization: `Bearer ${config.apiKey}` },
      body: JSON.stringify({ model: request.model, messages: [{ role: 'user', content }] }),
      redirect: 'error', signal: AbortSignal.timeout(360_000),
    });
  } catch {
    throw new Error('无法连接语言模型，或请求已超时。');
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    const hint = response.status === 401 || response.status === 403 ? '请检查 API Key 和模型权限。'
      : response.status === 429 ? '请检查额度或限流。'
      : request.image && [400, 415, 422].includes(response.status) ? '此任务需要能读取图片的语言模型，请检查模型是否支持图像输入。'
      : '请检查模型 ID、接口协议和供应商服务状态。';
    throw new Error(`语言模型请求失败（HTTP ${response.status}）。${hint}`);
  }
  const payload = await readBoundedJson(response).catch(() => { throw new Error('语言模型返回了无效的文本响应。'); });
  const message = (payload as { choices?: Array<{ message?: { content?: unknown } }> } | null)?.choices?.[0]?.message;
  const text = typeof message?.content === 'string' ? message.content : '';
  if (!text.trim()) throw new Error('语言模型未返回文本。');
  return text;
}
