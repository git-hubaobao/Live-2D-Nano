import { useEffect, useRef, useState } from 'react';
import { ImagePlus, LoaderCircle } from 'lucide-react';
import brand from '../../desktop/brand/theme.json';
import { generateCharacterApi } from '../services/api';
import { isGptImage, PORTRAIT_IMAGE_SIZES, type PortraitImageSize } from '../types/portrait';
import { getDesktopBridge } from '../services/desktopBridge';
import { useI18n } from '../i18n';
import { inspectOriginal, readOriginal, TaskDialog, TaskFeedback, UnsavedActions, useImagePaste, useUnsavedResult, type OriginalImage, type TaskProps } from './TaskDialog';

export function GeneratePortrait(props: TaskProps & { onUseOriginal: (original: OriginalImage) => void }) {
  const { tr } = useI18n();
  const [prompt, setPrompt] = useState('');
  const [reference, setReference] = useState<OriginalImage | null>(null);
  const [ratio, setRatio] = useState<'3:4' | '1:1' | '2:3'>('3:4');
  const [size, setSize] = useState<PortraitImageSize>('1K');
  const gptImage = isGptImage(props.imageModel);
  useEffect(() => { if (gptImage && size === '8K') setSize('2K'); }, [gptImage, size]);
  const [original, setOriginal] = useState<OriginalImage | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState<'reference' | 'generate' | 'save' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<'close' | 'replace' | null>(null);
  const lock = useRef(false);
  const generation = useRef<AbortController | null>(null);
  const [generationStarted, setGenerationStarted] = useState<number | null>(null);
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => () => generation.current?.abort(), []);
  useEffect(() => {
    if (generationStarted === null) return;
    const timer = window.setInterval(() => setElapsed(Math.floor((Date.now() - generationStarted) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, [generationStarted]);
  const input = useRef<HTMLInputElement>(null);
  useUnsavedResult(!!original && !saved);
  const available = props.hasApiKey && props.hasImageModel;

  async function addReference(file: File) {
    if (lock.current) return;
    lock.current = true; setBusy('reference'); setError(null);
    try { setReference(await readOriginal(file)); }
    catch { setError(tr('无法读取参考图，请选择 PNG、JPG 或 WebP。', 'Could not read the reference. Choose a PNG, JPG or WebP.')); }
    finally { lock.current = false; setBusy(null); }
  }
  useImagePaste(!props.suspended && !busy && !confirm, (file) => void addReference(file));

  async function generate(replacing = false) {
    if (lock.current || !available || !prompt.trim()) return;
    if (!replacing && original && !saved) { setConfirm('replace'); return; }
    const controller = new AbortController();
    generation.current = controller;
    lock.current = true; setBusy('generate'); setError(null); setConfirm(null);
    setElapsed(0); setGenerationStarted(Date.now());
    try {
      const result = await generateCharacterApi({ prompt: prompt.trim(), referenceImage: reference?.url, aspectRatio: ratio, imageSize: size }, controller.signal);
      controller.signal.throwIfAborted();
      const next = await inspectOriginal(result.imageUrl);
      controller.signal.throwIfAborted();
      setOriginal(next);
      setSaved(false);
    } catch (err) {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : tr('生成失败，请重试。', 'Generation failed. Please retry.'));
    } finally {
      if (generation.current === controller) {
        generation.current = null; lock.current = false; setBusy(null); setGenerationStarted(null);
      }
    }
  }

  function cancelGeneration() {
    if (!generation.current) return;
    const controller = generation.current;
    generation.current = null;
    controller.abort();
    lock.current = false; setBusy(null); setGenerationStarted(null);
  }

  async function save() {
    if (lock.current || !original) return;
    lock.current = true; setBusy('save'); setError(null);
    try {
      const bridge = getDesktopBridge();
      if (bridge?.saveOriginal) {
        if (await bridge.saveOriginal(original.url)) setSaved(true);
      } else {
        const link = document.createElement('a');
        const format = /^data:image\/(png|jpeg|webp);base64,/.exec(original.url)?.[1];
        if (!format) throw new Error('Unsupported image format');
        link.href = original.url;
        link.download = `${brand.title}.${format === 'jpeg' ? 'jpg' : format}`;
        link.click(); // Browser controls the download; it does not expose completion here.
        setSaved(true);
      }
    } catch {
      setError(tr('无法保存图片，请重试。', 'Could not save the image. Please retry.'));
    } finally { lock.current = false; setBusy(null); }
  }

  function requestClose() {
    if (generation.current) cancelGeneration();
    else if (lock.current) return;
    if (original && !saved) setConfirm('close');
    else props.onClose();
  }

  return <TaskDialog task="generate" title={tr('生成立绘', 'Generate Portrait')} suspended={props.suspended} requestClose={requestClose}
    actions={<>
      <TaskFeedback {...props} error={error} />
      {confirm === 'close' ? <UnsavedActions onDiscard={props.onClose} onKeep={() => setConfirm(null)} /> :
       confirm === 'replace' ? <div className="task-confirm" role="alert">
         <span>{tr('生成成功后会替换未保存的立绘。', 'A successful generation will replace the unsaved portrait.')}</span>
         <button type="button" className="task-secondary" onClick={() => setConfirm(null)}>{tr('返回', 'Back')}</button>
         <button type="button" className="task-primary" onClick={() => void generate(true)}>{tr('继续生成', 'Generate anyway')}</button>
       </div> : <div className="task-actions">
        {original && <>
          <button type="button" className="task-secondary" disabled={!!busy} onClick={() => void save()}>{saved ? tr('再次保存', 'Save again') : tr('保存图片', 'Save image')}</button>
          <button type="button" className="task-secondary" disabled={!!busy} onClick={() => props.onUseOriginal(original)}>{tr('用此图拆件', 'Split this image')}</button>
        </>}
        {busy === 'generate' && <button type="button" className="task-secondary" onClick={cancelGeneration}>{tr('取消生成', 'Cancel generation')}</button>}
        <button type="button" className="task-primary" disabled={!!busy || !available || !prompt.trim()} onClick={() => void generate()}>
          {busy === 'generate' && <LoaderCircle size={16} className="animate-spin" />}
          {busy === 'generate' ? tr('正在生成立绘…', 'Generating portrait…') : original ? tr('重新生成', 'Generate again') : tr('生成立绘', 'Generate Portrait')}
        </button>
      </div>}
    </>}>
    <div className="task-grid">
      <div className="task-fields">
        <div className="task-prompt">
          <div className="task-prompt-heading">
            <label htmlFor="portrait-prompt">{tr('角色描述', 'Character description')}</label>
            <button className="task-link" type="button" disabled={!!busy} onClick={() => setPrompt(tr('胡爆爆，穿浅绿色连帽卫衣，戴上帽子。黑色短发，圆圆的棕色眼睛，两颊各有一朵粉色小花。正面半身，轻轻微笑，透明背景。', 'Hu Baobao in a lime-green hoodie with the hood up. Short black hair, round brown eyes, a little pink blossom on each cheek. Front-facing, waist up, gentle smile, transparent background.'))}>{tr('使用示例描述', 'Use example prompt')}</button>
          </div>
          <div className="task-field">
            <textarea id="portrait-prompt" data-initial-focus value={prompt} onChange={(e) => setPrompt(e.target.value)} disabled={!!busy}
              placeholder={tr('例如：黑色短发、绿色连帽卫衣，正面半身立绘', 'Example: Short black hair, a green hoodie, front-facing half-body portrait')} />
          </div>
        </div>
        <div className="task-reference">
          <input hidden ref={input} type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => {
            const file = e.currentTarget.files?.[0]; e.currentTarget.value = ''; if (file) void addReference(file);
          }} />
          <button type="button" className="task-secondary" onClick={() => input.current?.click()} disabled={!!busy}>
            <ImagePlus size={16} />{reference ? tr('更换参考图', 'Change reference') : tr('添加参考图', 'Add reference image')}
          </button>
          {reference && <><img src={reference.url} alt={tr('参考图', 'Reference image')} />
            <button type="button" className="task-link" disabled={!!busy} onClick={() => setReference(null)}>{tr('移除', 'Remove')}</button></>}
          {!reference && <span>{tr('可选，可直接粘贴', 'Optional · paste supported')}</span>}
        </div>
        <fieldset disabled={!!busy} className="task-settings">
          <legend>{tr('输出设置', 'Output settings')}</legend>
          <div className="task-options">
            <label className="task-field">{tr('比例', 'Aspect ratio')}
              <select value={ratio} onChange={(e) => setRatio(e.target.value as typeof ratio)}><option>3:4</option><option>1:1</option><option>2:3</option></select>
            </label>
            <label className="task-field">{tr('分辨率', 'Resolution')}
              <select value={size} onChange={(e) => setSize(e.target.value as PortraitImageSize)}>
                {PORTRAIT_IMAGE_SIZES.filter(option => !gptImage || option !== '8K').map((option) => <option key={option}>{option}</option>)}
              </select>
            </label>
          </div>
          {size === '8K' && <p className="task-setting-note">{tr('8K 需所选 API 模型支持。', '8K requires support from the selected API model.')}</p>}
        </fieldset>
      </div>
      <section className="task-preview" aria-labelledby="generation-preview-heading">
        <div className="task-preview-heading">
          <h3 id="generation-preview-heading">{tr('立绘预览', 'Portrait preview')}</h3>
          {original && <span>{original.width} × {original.height}</span>}
        </div>
        <div className={`task-preview-image ${original ? 'checker-thumb' : ''}`}>
          {busy === 'generate' ? <div className="text-center">
            <p role="status">{tr('正在等待图像供应商', 'Waiting for the image provider')}</p>
            <p aria-hidden="true" className="text-xs text-studio-muted tabular-nums mt-1">{Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')}</p>
          </div> : original ? <img src={original.url} alt={tr('生成的原图', 'Generated original')} /> : <p>{tr('立绘将在这里显示', 'Your portrait will appear here')}</p>}
        </div>
      </section>
    </div>
  </TaskDialog>;
}
