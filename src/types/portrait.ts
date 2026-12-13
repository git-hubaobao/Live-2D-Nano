export const PORTRAIT_IMAGE_SIZES = ['1K', '2K', '8K'] as const;
export type PortraitImageSize = (typeof PORTRAIT_IMAGE_SIZES)[number];

export function isPortraitImageSize(value: unknown): value is PortraitImageSize {
  return PORTRAIT_IMAGE_SIZES.some((size) => size === value);
}

export const BANANA3_MODEL_ID = 'gemini-nano-banana-3';

// Match explicit version-3 aliases, not a substring that could also select Pro, 2.x or 30.
export function isBanana3Model(model: unknown): model is string {
  return typeof model === 'string' && /^(?:[a-z0-9_-]+\/)*(?:gemini[-_.])?(?:nano[-_.]?)?banana[-_.]?3$/i.test(model.trim());
}

export function portraitTimeoutMs(size: PortraitImageSize = '2K'): number {
  return size === '1K' ? 210_000 : size === '8K' ? 360_000 : 270_000;
}

// Large base64 images can take longer to download than to generate.
export const PORTRAIT_DOWNLOAD_MS = 600_000;
