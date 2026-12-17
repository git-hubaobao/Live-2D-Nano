import type { CardJobInput, CardJobResult } from '../src/holo/contracts.js';
import { requestGptImage, ImageApiError } from './openaiImages.js';
import { isGptImage, portraitTimeoutMs } from '../src/types/portrait.js';
import { resolveModels, type GeminiConfig } from './nanoBanana.js';
import {
  createGoogleNanoBananaClient,
  generateThirdPartyContent,
  ImageProviderTimeout,
  resolveNanoBananaProvider,
  ThirdPartyGeminiHttpError,
  ThirdPartyTransportError,
} from './nanoBananaRequest.js';

type CardOperation = CardJobInput['operation'];
type CardCandidate = CardJobResult['images'][number];
type InlineImage = { data: string; mimeType: string };

const MAX_IMAGE_BYTES = 16 * 1024 * 1024;
const MAX_BASE64_LENGTH = Math.ceil(MAX_IMAGE_BYTES / 3) * 4;
const MAX_RESULT_BYTES = 48 * 1024 * 1024;
const MAX_CANDIDATES = 12;
const MAX_PROMPT_LENGTH = 4000;
const activeJobs = new Set<string>();

export class CardJobError extends Error {
  constructor(
    message: string,
    readonly status: number = 400,
    readonly code: string = 'INVALID_CARD_JOB',
  ) {
    super(message);
    this.name = 'CardJobError';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function imageBytes(data: string): number {
  return data.length / 4 * 3 - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0);
}

// Check the declared type against the binary signature before forwarding or
// returning a data URL. Pixel decoding and alpha inspection belong to prepareAssets.
function validImage(data: unknown, mime: unknown): data is string {
  if (typeof data !== 'string' || typeof mime !== 'string' ||
      !/^image\/(?:png|jpeg|webp)$/.test(mime) ||
      data.length < 16 || data.length > MAX_BASE64_LENGTH ||
      data.length % 4 !== 0 || imageBytes(data) > MAX_IMAGE_BYTES) return false;

  const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0;
  if (/[^A-Za-z0-9+/]/.test(data.slice(0, data.length - padding))) return false;

  try {
    const header = atob(data.slice(0, 32));
    if (mime === 'image/png') {
      return header.startsWith('\x89PNG\r\n\x1a\n') && header.slice(12, 16) === 'IHDR';
    }
    if (mime === 'image/jpeg') return header.startsWith('\xff\xd8\xff');
    return header.startsWith('RIFF') && header.slice(8, 12) === 'WEBP' &&
      ['VP8 ', 'VP8L', 'VP8X'].includes(header.slice(12, 16));
  } catch {
    return false;
  }
}

function parseSource(value: unknown): InlineImage {
  if (typeof value !== 'string' || value.length > MAX_BASE64_LENGTH + 32) {
    throw new CardJobError('源图必须是大小不超过 16 MiB 的 PNG、JPEG 或 WebP 图片。');
  }
  const prefix = /^data:(image\/(?:png|jpeg|webp));base64,/i.exec(value);
  if (!prefix) throw new CardJobError('源图必须使用 PNG、JPEG 或 WebP 的 Base64 Data URL。');
  const mimeType = prefix[1].toLowerCase();
  const data = value.slice(prefix[0].length);
  if (!validImage(data, mimeType)) {
    throw new CardJobError('源图数据无效、格式不匹配或超过 16 MiB。');
  }
  return { data, mimeType };
}

export function parseCardJob(value: unknown): CardJobInput {
  if (!isRecord(value)) throw new CardJobError('缺少全息卡片任务参数。');
  const { operation, jobId, prompt, sourceImage, styleImage, logoImage, aspectRatio, imageSize } = value;
  if (operation !== 'artwork' && operation !== 'split' &&
      operation !== 'background' && operation !== 'subject' && operation !== 'back') {
    throw new CardJobError('不支持的全息卡片操作。');
  }
  if (typeof jobId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(jobId)) {
    throw new CardJobError('缺少或无效的卡片任务 ID。');
  }
  if (aspectRatio !== undefined && aspectRatio !== '2:3') {
    throw new CardJobError('全息卡片仅支持 2:3 画幅。');
  }
  if (imageSize !== undefined && imageSize !== '1K' && imageSize !== '2K') {
    throw new CardJobError('全息卡片仅支持 1K 或 2K 分辨率。');
  }
  if (prompt !== undefined && (typeof prompt !== 'string' ||
      prompt.length > MAX_PROMPT_LENGTH || prompt.includes('\0'))) {
    throw new CardJobError('提示词必须是长度不超过 4000 个字符的有效文本。');
  }
  const description = typeof prompt === 'string' ? prompt.trim() : '';
  if ((operation === 'artwork' || operation === 'background') && !description) {
    throw new CardJobError('请填写插画或背景描述。');
  }
  if ((operation === 'split' || operation === 'subject' || operation === 'back') && sourceImage === undefined) {
    throw new CardJobError('拆层、提取主体或设计卡背需要提供源图。');
  }
  const job: CardJobInput = {
    operation, jobId, aspectRatio: '2:3', imageSize: imageSize ?? '1K',
  };
  if (description) job.prompt = description;
  if ((styleImage !== undefined || logoImage !== undefined) &&
      (operation !== 'artwork' || !sourceImage || !styleImage || !logoImage)) {
    throw new CardJobError('三图制卡需要同时提供人物、风格和标志参考图。');
  }
  let total = 0;
  for (const key of ['sourceImage', 'styleImage', 'logoImage'] as const) {
    if (value[key] === undefined) continue;
    const { data, mimeType } = parseSource(value[key]);
    total += imageBytes(data);
    if (total > 32 * 1024 * 1024) throw new CardJobError('参考图合计不得超过 32 MiB。');
    job[key] = `data:${mimeType};base64,${data}`;
  }
  return job;
}

const instructions: Record<CardOperation, string> = {
  back: [
    'Design one finished, opaque full-bleed 2:3 collectible card REVERSE side, seen straight on.',
    'Derive a unique central emblem from a signature motif or accessory in the supplied front art.',
    'Match its palette and era. Surround the emblem with balanced repeat patterns, intricate engraved',
    'filigree and a precise inset ornamental border. Extend the artwork to every edge.',
    'No portraits, people, faces, letters, words, numbers, watermarks, mockups or perspective.',
  ].join(' '),
  artwork: [
    'Create one complete, full-bleed vertical 2:3 collectible card illustration.',
    'Preserve the identity and visual style of any supplied reference.',
    'Keep the main subject and fine details inside the frame. Leave the lower area visually quiet for a title added later.',
    'Include a complete background. Do not draw typography, borders, card mockups or foil effects.',
  ].join(' '),
  split: [
    'Separate the supplied illustration into individual full-canvas PNG images in this order:',
    '1. An opaque, edge-to-edge background with the subject removed and all occluded scenery seamlessly reconstructed.',
    '2. The complete main subject, including hair, clothing and accessories, on a true transparent alpha background.',
    'Remove overlaid lettering and borders from every layer, restoring the underlying subject and scenery.',
    '3. Optionally, separate existing decorative midground elements on true transparency.',
    'All images must share identical canvas dimensions, framing and pixel coordinates.',
    'Preserve the original colors, style, contours and scale. Never crop, shift, zoom or redraw the subject.',
    'Return separate images, never a contact sheet, grid, checkerboard, labels or a combined preview.',
  ].join(' '),
  background: [
    'Generate one opaque, full-bleed vertical 2:3 background illustration for a collectible card.',
    'Use any reference only for matching scene, lighting, palette and style.',
    'Remove all characters and main subjects. Reconstruct all hidden areas naturally.',
    'Extend scenery to every edge and keep the central composition suitable for a separate foreground subject.',
    'No text, borders, logos, card mockups or transparent holes.',
  ].join(' '),
  subject: [
    'Extract the complete main subject from the supplied illustration as one full-canvas RGBA PNG.',
    'Preserve the exact original position, scale, pose, expression, colors, hair strands, outfit and accessories.',
    'Remove the background using true alpha transparency with clean anti-aliased edges.',
    'Exclude all typography, captions, logos, graphic frames, decorative borders and outline effects from the cutout.',
    'No cropping, recentering, zoom, checkerboard, solid matte, halo or added shadow.',
  ].join(' '),
};

function googleImages(response: unknown): InlineImage[] {
  if (!isRecord(response)) return [];
  const images: InlineImage[] = [];
  function append(block: unknown) {
    if (!isRecord(block) || typeof block.data !== 'string') return;
    const mime = block.mime_type ?? block.mimeType ?? 'image/png';
    if (typeof mime === 'string') images.push({ data: block.data, mimeType: mime });
  }
  if (Array.isArray(response.steps)) {
    for (const step of response.steps) {
      if (!isRecord(step) || step.type !== 'model_output' || !Array.isArray(step.content)) continue;
      for (const block of step.content) {
        if (isRecord(block) && block.type === 'image') append(block);
      }
    }
  }
  if (!images.length && Array.isArray(response.outputs)) {
    for (const block of response.outputs) {
      if (isRecord(block) && block.type === 'image') append(block);
    }
  }
  if (!images.length) append(response.output_image);
  return images;
}

function cardResult(job: CardJobInput, model: string, raw: InlineImage[]): CardJobResult {
  const images: CardCandidate[] = [];
  const warnings: string[] = [];
  let totalBytes = 0;
  for (const [index, candidate] of raw.entries()) {
    if (images.length >= MAX_CANDIDATES) break;
    const mime = candidate.mimeType.toLowerCase();
    if (!validImage(candidate.data, mime)) continue;
    const bytes = imageBytes(candidate.data);
    if (totalBytes + bytes > MAX_RESULT_BYTES) continue;
    totalBytes += bytes;
    const role: CardCandidate['role'] = job.operation === 'split'
      ? index === 0 ? 'background' : index === 1 ? 'subject' : 'middle'
      : job.operation;
    images.push({ index, mime, dataUrl: `data:${mime};base64,${candidate.data}`, role });
  }
  if (!images.length) {
    throw new CardJobError('模型未返回有效的卡片图片，请检查模型支持情况和任务记录。', 502, 'CARD_NO_IMAGE');
  }
  if (images.length !== raw.length) {
    warnings.push('部分候选图格式无效或超过大小、数量限制，已保留其余有效图片。');
  }
  if (job.operation === 'split') {
    if (images.length === 1) {
      images[0].role = 'artwork';
      warnings.push('仅返回一张有效图片，未确认拆层成功。可作为平面卡使用或手动指定图层。');
    } else {
      warnings.push('图层角色仅按请求顺序建议，请核对背景、主体、装饰的实际内容、透明度和对齐位置。');
    }
  } else if (images.length > 1) {
    warnings.push('模型返回多张候选图，请选择需要使用的图片。');
  }
  if (job.operation === 'subject') warnings.push('请检查主体的透明通道、发丝边缘和原图对齐情况。');
  if (images.some(image => image.role === 'subject' && image.mime === 'image/jpeg')) {
    warnings.push('主体候选图为 JPEG，不支持透明通道，请手动修正或更换素材。');
  }
  return { jobId: job.jobId, model, images, warnings };
}

export async function executeCardJob(
  cfg: GeminiConfig,
  input: CardJobInput,
  cancelSignal?: AbortSignal,
): Promise<CardJobResult> {
  cancelSignal?.throwIfAborted();
  const job = parseCardJob(input);
  if (!cfg.apiKey?.trim()) throw new CardJobError('请先在「API 设置」中配置 API Key。');
  const { imageModel } = resolveModels(cfg);
  if (job.operation === 'split' && isGptImage(imageModel)) {
    throw new CardJobError('GPT Image 拆层需分别请求主体和背景。请使用 AI 制卡中的拆分图层。');
  }
  const provider = resolveNanoBananaProvider(cfg.provider);
  if (activeJobs.has(job.jobId)) {
    throw new CardJobError('该卡片任务正在执行，请勿重复提交。', 409, 'CARD_JOB_ACTIVE');
  }
  const imageSize = job.imageSize ?? '1K';
  const deadline = AbortSignal.timeout(portraitTimeoutMs(imageSize));
  const signal = cancelSignal ? AbortSignal.any([cancelSignal, deadline]) : deadline;
  const instruction = job.logoImage
    ? 'Create a single new vertical 2:3 key visual. Image 1 sets the people, image 2 the scene and lighting, image 3 the logo. Integrate all three with consistent perspective and lighting. No collage.'
    : instructions[job.operation];
  const prompt = [instruction, job.prompt && `Artist brief: ${job.prompt}`]
    .filter(Boolean).join('\n');
  const references = [job.sourceImage, job.styleImage, job.logoImage]
    .filter((source): source is string => !!source).map(parseSource);

  activeJobs.add(job.jobId);
  try {
    signal.throwIfAborted();
    let images: InlineImage[];
    if (isGptImage(imageModel)) {
      images = await requestGptImage(cfg, {model: imageModel, references, prompt, aspectRatio: '2:3',
        imageSize, signal, transparent: job.operation === 'subject'});
    } else if (provider === 'google') {
      const ai = createGoogleNanoBananaClient(cfg.apiKey, provider, cfg.providerFetch);
      const response = await (ai.interactions as any).create({
        model: imageModel,
        input: references.length ? [
          ...references.map(({ mimeType, data }) => ({ type: 'image', mime_type: mimeType, data })),
          { type: 'text', text: prompt },
        ] : prompt,
        response_format: {
          type: 'image', mime_type: 'image/png', aspect_ratio: '2:3', image_size: imageSize,
          ...(job.operation === 'subject' && { background: 'transparent' }),
        },
      }, { signal, maxRetries: 0 });
      images = googleImages(response);
    } else {
      // Omitting portraitWaitMs keeps the relay on its single-request path.
      const response = await generateThirdPartyContent(cfg, {
        model: imageModel,
        parts: [...references.map(inlineData => ({ inlineData })), { text: prompt }],
        image: { aspectRatio: '2:3', imageSize },
        signal,
      });
      images = response.images;
    }
    signal.throwIfAborted();
    return cardResult(job, imageModel, images);
  } catch (error) {
    cancelSignal?.throwIfAborted();
    const status = isRecord(error) ? error.status : undefined;
    if (deadline.aborted || error instanceof ImageProviderTimeout ||
        status === 408 || status === 504 || (error instanceof Error && error.name === 'TimeoutError')) {
      throw new ImageProviderTimeout('卡片生成超时，请先核对供应商任务记录，避免重复计费。');
    }
    if (error instanceof ImageApiError) throw new CardJobError(error.message, error.status, 'IMAGE_API_ERROR');
    if (error instanceof CardJobError || error instanceof ThirdPartyGeminiHttpError ||
        error instanceof ThirdPartyTransportError) throw error;
    const message = status === 401 || status === 403 ? '请检查图像模型的 API Key 和使用权限。'
      : status === 429 ? '图像服务额度不足或请求过于频繁。'
      : status === 400 || status === 404 ? '请检查模型是否支持当前卡片操作和分辨率。'
      : '卡片生成失败，请核对供应商任务记录后再试。';
    throw new CardJobError(message, status === 503 ? 503 : 502, 'CARD_PROVIDER_ERROR');
  } finally {
    activeJobs.delete(job.jobId);
  }
}

export function cardFailure(error: unknown) {
  if (error instanceof CardJobError) return { status: error.status, code: error.code, error: error.message };
  if (error instanceof ImageProviderTimeout) return { status: 504, error: '卡片生成超时，请先核对供应商任务记录。' };
  const status = error instanceof ThirdPartyGeminiHttpError && error.status === 503 ? 503 : 502;
  return { status, error: '图像服务不可用，请检查模型设置和供应商任务记录。' };
}
