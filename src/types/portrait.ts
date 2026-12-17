export const PORTRAIT_IMAGE_SIZES = ['1K', '2K', '8K'] as const;
export type PortraitImageSize = (typeof PORTRAIT_IMAGE_SIZES)[number];

export function isPortraitImageSize(value: unknown): value is PortraitImageSize {
  return PORTRAIT_IMAGE_SIZES.some((size) => size === value);
}

export const BANANA3_MODEL_ID = 'gemini-nano-banana-3';
export const OPENAI_IMAGE_MODELS = [
  'gpt-image-2.6-sunburst', 'gpt-image-2.6-flare',
  'gpt-image-2.5-sunburst', 'gpt-image-2.5-flare', 'gpt-image-2',
] as const;
export const OPENAI_VISION_MODEL = 'gpt-5-mini';

// Compatible gateways may list a namespaced ID or an unqualified family alias.
export function isGptImage(model: unknown): model is string {
  return typeof model === 'string' && /^(?:[a-z0-9_.-]+\/)*gpt-image-2(?:[.][56](?:-(?:sunburst|flare))?)?(?:-[0-9]{4}-[0-9]{2}-[0-9]{2})?$/i.test(model.trim());
}

export function supportsImageModel(provider: string, model: unknown): model is string {
  if (provider === 'google') return isBanana3Model(model);
  if (provider === 'openai') return isGptImage(model) && OPENAI_IMAGE_MODELS.some(id =>
    model.trim().replace(/-[0-9]{4}-[0-9]{2}-[0-9]{2}$/, '') === id);
  return (provider === 'third-party' || provider === 'apilink') && (isBanana3Model(model) || isGptImage(model));
}

// Match explicit version-3 aliases, not a substring that could also select Pro, 2.x or 30.
export function isBanana3Model(model: unknown): model is string {
  return typeof model === 'string' && /^(?:[a-z0-9_-]+\/)*(?:gemini[-_.])?(?:nano[-_.]?)?banana[-_.]?3$/i.test(model.trim());
}

// Catalogs and old saved settings may contain only an ID. Do not restrict LLM vendors.
const mediaFamily = /(?:^|[/:_. -])(?:nano[-_. ]?banana|banana\d|dall[-_. ]?e|imagen|flux|stable[-_. ]?diffusion|sdxl|midjourney|ideogram|recraft|seedream|seededit|sora|veo|kling|hailuo|seedance|wan\d|runway|vidu|hunyuanvideo|pixverse|pika|suno|udio|lyria|whisper|bge|jimeng|cogview)(?:\d|[/:_. -]|$)/i;
const nonLanguage = /(?:^|[/:_. -])(?:images?|videos?|music|audio|speech|tts|asr|stt|transcribe|transcription|live|realtime|embeddings?|embed|rerank(?:er)?|moderation|i2v|t2v|t2i|i2i|upscale|inpaint|ocr|3d)(?:\d|[/:_. -]|$)|生图|文生图|文生视频|图生视频|语音合成/i;

export function isLanguageModelId(id: unknown): id is string {
  return typeof id === 'string' && !!id.trim() && !mediaFamily.test(id) && !nonLanguage.test(id);
}

export function portraitTimeoutMs(size: PortraitImageSize = '2K'): number {
  return size === '1K' ? 210_000 : size === '8K' ? 360_000 : 270_000;
}

// Large base64 images can take longer to download than to generate.
export const PORTRAIT_DOWNLOAD_MS = 600_000;
