import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { useI18n } from '../i18n';
import type { ApiProvider } from '../services/desktopBridge';

export interface TaskAccess {
  hasApiKey: boolean;
  hasImageModel: boolean;
  imageModel?: string;
  apiProvider: ApiProvider;
  onOpenSettings: () => void;
}

export interface TaskProps extends TaskAccess {
  suspended: boolean;
  onClose: () => void;
}

export interface OriginalImage {
  url: string;
  width: number;
  height: number;
  transparent: boolean;
}

export async function inspectOriginal(url: string): Promise<OriginalImage> {
  const img = new Image();
  img.src = url;
  await img.decode();
  let transparent = false;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 16;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (ctx) {
      ctx.drawImage(img, 0, 0, 16, 16);
      const pixels = ctx.getImageData(0, 0, 16, 16).data;
      transparent = [0, 15, 240, 255].filter((i) => pixels[i * 4 + 3] < 40).length >= 3;
    }
  } catch { /* If alpha cannot be read, default to background removal. */ }
  return { url, width: img.naturalWidth, height: img.naturalHeight, transparent };
}

export async function readOriginal(file: File): Promise<OriginalImage> {
  if (!/^image\/(png|jpeg|webp)$/i.test(file.type) && !/\.(png|jpe?g|webp)$/i.test(file.name)) {
    throw new Error('Unsupported image format');
  }
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
  return inspectOriginal(url);
}

export function useImagePaste(active: boolean, onImage: (file: File) => void) {
  const handler = useRef(onImage);
  useLayoutEffect(() => { handler.current = onImage; });
  useEffect(() => {
    if (!active) return;
    function paste(event: ClipboardEvent) {
      const file = Array.from(event.clipboardData?.items ?? [])
        .find((item) => item.type.startsWith('image/'))?.getAsFile();
      if (file) {
        event.preventDefault();
        handler.current(file);
      }
    }
    window.addEventListener('paste', paste);
    return () => window.removeEventListener('paste', paste);
  }, [active]);
}

export function useUnsavedResult(unsaved: boolean) {
  useEffect(() => {
    if (!unsaved) return;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, [unsaved]);
}

export function TaskDialog({ task, title, suspended, requestClose, children, actions }: {
  task: 'generate' | 'decompose'; title: string; suspended: boolean;
  requestClose: () => void; children: ReactNode; actions: ReactNode;
}) {
  const { tr } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = dialog.current!;
    if (suspended) { if (el.open) el.close(); }
    else if (!el.open) {
      el.showModal();
      el.querySelector<HTMLElement>('[data-initial-focus]')?.focus();
    }
    return () => { if (el.open) el.close(); };
  }, [suspended]);
  return (
    <dialog ref={dialog} className="task-dialog" data-task={task} aria-labelledby={`task-${task}-title`}
      onCancel={(event) => { event.preventDefault(); requestClose(); }}>
      <div className="task-frame">
        <header className="task-header">
          <h2 id={`task-${task}-title`}>{title}</h2>
          <button className="task-icon" type="button" onClick={requestClose} aria-label={tr('关闭创作页', 'Close task')}><X size={19} /></button>
        </header>
        <div className="task-body studio-scroll">{children}</div>
        <footer className="task-footer">{actions}</footer>
      </div>
    </dialog>
  );
}

export function TaskFeedback({ hasApiKey, hasImageModel, apiProvider, onOpenSettings, error }: TaskAccess & { error: string | null }) {
  const { tr } = useI18n();
  const blocked = !hasApiKey || !hasImageModel;
  return <div className="task-feedback">
    {error && <p className="task-error" role="alert">{error}</p>}
    {blocked && <p className="task-error">
      {hasApiKey ? tr('请选择供应商支持的 Nano Banana 3 或 GPT Image 图像模型。', 'Choose a compatible Nano Banana 3 or GPT Image model.') : apiProvider !== 'google' && apiProvider !== 'openai' ? tr('请配置第三方站点和 API 密钥。', 'Set the third-party site and API key.') : tr('尚未配置 API 密钥。', 'No API key configured.')}{' '}
      <button className="task-link" type="button" onClick={onOpenSettings}>{tr('打开设置', 'Open Settings')}</button>
    </p>}
  </div>;
}

export function UnsavedActions({ onDiscard, onKeep }: { onDiscard: () => void; onKeep: () => void }) {
  const { tr } = useI18n();
  return <div className="task-confirm" role="alert">
    <span>{tr('结果尚未保存。要放弃吗？', 'Discard the unsaved result?')}</span>
    <button type="button" className="task-secondary" onClick={onKeep}>{tr('继续编辑', 'Keep editing')}</button>
    <button type="button" className="task-secondary" onClick={onDiscard}>{tr('放弃结果', 'Discard result')}</button>
  </div>;
}
