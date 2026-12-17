export type ApiProvider = 'google' | 'openai' | 'third-party' | 'apilink';

export interface DesktopApiSettings {
  languageModels?: string[];
  provider: ApiProvider;
  hasKey: boolean;
  baseUrl?: string;
  imageModel: string;
  visionModel: string;
}

export interface DesktopApiSettingsInput {
  languageModels?: string[];
  provider: ApiProvider;
  baseUrl?: string;
  imageModel: string;
  visionModel: string;
  apiKey?: string;
  clearKey?: boolean;
}

export interface ProviderModels {
  imageModels: string[];
  languageModels: string[];
  partial?: boolean;
}

export type DesktopNetworkSettings = { mode: 'system' | 'direct' } | { mode: 'manual'; proxyUrl: string };
export type DesktopNetworkTarget = { provider: 'google' | 'openai' | 'third-party'; baseUrl?: string };
export type DesktopNetworkCheck = { ok: true; status: number } | { ok: false; code: 'proxy-auth' | 'timeout' | 'network'; detail?: string };

interface NanoDesktopBridge {
  isDesktop: boolean;
  platform?: string;
  shortcutLabel?: string;
  moveWindowBy?: (dx: number, dy: number) => void;
  resizeWindowBy?: (factor: number) => void;
  setClickThrough?: (locked: boolean) => void;
  closeWindow?: () => void;
  onGlobalCursor?: (cb: (pt: { nx: number; ny: number }) => void) => () => void;
  onClickThroughChanged?: (cb: (locked: boolean) => void) => () => void;
  setStudioTheme?: (mode: 'light' | 'dark') => Promise<boolean>;
  saveOriginal?: (dataUrl: string) => Promise<boolean>;
  getApiSettings?: (provider?: ApiProvider) => Promise<DesktopApiSettings>;
  saveApiSettings?: (input: DesktopApiSettingsInput) => Promise<DesktopApiSettings>;
  getNetworkSettings?: () => Promise<DesktopNetworkSettings>;
  saveNetworkSettings?: (input: DesktopNetworkSettings) => Promise<DesktopNetworkSettings>;
  checkNetwork?: (input: DesktopNetworkTarget) => Promise<DesktopNetworkCheck>;
  getApiModels?: (input: { provider: ApiProvider; baseUrl?: string; apiKey?: string }) => Promise<ProviderModels>;
}

declare global {
  interface Window {
    nanoDesktop?: NanoDesktopBridge;
  }
}

export function getDesktopBridge(): NanoDesktopBridge | undefined {
  if (typeof window !== 'undefined' && window.nanoDesktop?.isDesktop) return window.nanoDesktop;
}

export function isDesktopPetRoute(params: URLSearchParams | null, bridge = getDesktopBridge()): boolean {
  // The original pet route has an explicit flag. Legacy preloads (without API settings)
  // also continue to work when launched in overlay mode.
  return params?.get('desktop') === '1' || Boolean(bridge?.onGlobalCursor && params?.get('overlay') === '1');
}
