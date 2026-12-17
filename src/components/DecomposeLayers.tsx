import { useEffect, useRef, useState } from 'react';
import { ImagePlus, LoaderCircle } from 'lucide-react';
import { postProcessDecomposedParts } from '../engine/partPostProcessor';
import { useI18n } from '../i18n';
import { decomposeCharacterStreamApi } from '../services/api';
import { isGptImage } from '../types/portrait';
import type { AvatarModel, RigPart } from '../types/rig';
import { readOriginal, TaskDialog, TaskFeedback, UnsavedActions, useImagePaste, useUnsavedResult, type OriginalImage, type TaskProps } from './TaskDialog';

export function DecomposeLayers(props: TaskProps & {
  initialImage?: OriginalImage;
  onModelReady: (model: AvatarModel) => Promise<void>;
  onImportFile: (file: File) => Promise<void>;
}) {
  const { tr } = useI18n();
  const [source, setSource] = useState<OriginalImage | null>(props.initialImage ?? null);
  const [name, setName] = useState('');
  const [mode, setMode] = useState<'precision-face' | 'fast-layered'>('precision-face');
  const [size, setSize] = useState<'1K' | '2K'>('1K');
  const [background, setBackground] = useState<'auto' | 'keep' | 'remove'>('auto');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'read' | 'import' | 'split' | 'load' | null>(null);
  const [progress, setProgress] = useState<{ step: number; total: number } | null>(null);
  const [parts, setParts] = useState<RigPart[]>([]);
  const [model, setModel] = useState<AvatarModel | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [finishing, setFinishing] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const layered = useRef<HTMLInputElement>(null);
  const lock = useRef(false);
  const abort = useRef<AbortController | null>(null);
  useUnsavedResult(!!model);
  const available = props.hasApiKey && props.hasImageModel;
  useEffect(() => () => abort.current?.abort(), []);

  async function accept(file: File, replace = false) {
    if (lock.current) return;
    if (model && !replace) { setPendingFile(file); return; }
    const isLayered = /\.(zip|psd)$/i.test(file.name);
    lock.current = true; setBusy(isLayered ? 'import' : 'read'); setError(null); setPendingFile(null);
    try {
      if (isLayered) {
        await props.onImportFile(file);
        props.onClose();
      } else {
        const image = await readOriginal(file);
        setSource(image); setModel(null); setParts([]); setProgress(null); setBackground('auto');
        setName(file.name === 'image.png' ? '' : file.name.replace(/\.[^.]+$/, ''));
      }
    } catch (err) {
      setError(isLayered && err instanceof Error ? err.message : tr('无法读取原画，请选择 PNG、JPG 或 WebP。', 'Could not read the artwork. Choose a PNG, JPG or WebP.'));
    } finally { lock.current = false; setBusy(null); }
  }
  useImagePaste(!props.suspended && !busy && !confirm && !pendingFile, (file) => void accept(file));

  async function split() {
    if (lock.current || !source || !available || model) return;
    const controller = new AbortController();
    lock.current = true; abort.current = controller;
    setBusy('split'); setParts([]); setError(null); setProgress(null); setFinishing(false);
    const width = 864;
    const height = Math.max(512, Math.round(source.height / source.width * width));
    try {
      const result = await decomposeCharacterStreamApi({
        imageUrl: source.url, mode, imageSize: size,
        removeBgFirst: background === 'auto' ? !source.transparent : background === 'remove', width, height,
      }, (event) => {
        if (controller.signal.aborted) return;
        if (event.totalSteps > 0 && event.step >= 0) setProgress({ step: event.step, total: event.totalSteps });
        const part = event.part;
        if (part) setParts((previous) => [...previous.filter((entry) => entry.id !== part.id), part]);
      }, controller.signal);
      controller.signal.throwIfAborted();
      setFinishing(true);
      const refined = await postProcessDecomposedParts(result.cleanSourceUrl || source.url, result.parts, result.landmarks, width, height);
      controller.signal.throwIfAborted();
      const gpt = isGptImage(props.imageModel);
      setModel({
        id: (gpt ? 'gpt-image-' : 'nb3-') + Date.now(), name: name.trim() || tr('自定义角色', 'Custom character'), version: gpt ? '1.0.0-gpt-image' : '1.0.0-nb3',
        sourceImageUrl: result.cleanSourceUrl || source.url, width, height, parts: refined,
        landmarks: result.landmarks, createdWith: gpt ? 'gpt-image' : 'nano-banana-3', createdAt: Date.now(),
      });
      setParts(refined);
    } catch (err) {
      setError(controller.signal.aborted ? tr('已取消拆件，可重新开始。', 'Splitting cancelled. You can start again.') :
        err instanceof Error ? err.message : tr('拆件失败，请重试。', 'Splitting failed. Please retry.'));
    } finally { lock.current = false; abort.current = null; setFinishing(false); setBusy(null); setProgress(null); }
  }

  async function load() {
    if (!model || lock.current) return;
    lock.current = true; setBusy('load'); setError(null);
    try { await props.onModelReady(model); props.onClose(); }
    catch { setError(tr('无法载入工作台，请重试。', 'Could not load into the workbench. Please retry.')); }
    finally { lock.current = false; setBusy(null); }
  }

  function requestClose() {
    if (lock.current) return;
    if (model) setConfirm(true);
    else props.onClose();
  }

  const takeFile = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0]; event.currentTarget.value = '';
    if (file) void accept(file);
  };

  return <TaskDialog task="decompose" title={tr('拆分图层', 'Split Layers')} suspended={props.suspended} requestClose={requestClose}
    actions={<>
      <TaskFeedback {...props} error={error} />
      {confirm ? <UnsavedActions onDiscard={props.onClose} onKeep={() => setConfirm(false)} /> :
       pendingFile ? <UnsavedActions onDiscard={() => void accept(pendingFile, true)} onKeep={() => setPendingFile(null)} /> :
        <div className="task-actions">
          {busy === 'split' && <button type="button" className="task-secondary" onClick={() => abort.current?.abort()}>{tr('取消拆件', 'Cancel splitting')}</button>}
          {model ? <button type="button" className="task-primary" disabled={!!busy} onClick={() => void load()}>{tr('载入工作台', 'Load into workbench')}</button> :
           <button type="button" className="task-primary" disabled={!!busy || !source || !available} onClick={() => void split()}>
             {busy === 'split' && <LoaderCircle size={16} className="animate-spin" />}
             {busy === 'split' ? tr('正在拆件…', 'Splitting…') : tr('开始拆件', 'Start splitting')}
           </button>}
        </div>}
    </>}>
    <div className="task-grid">
      <div className="task-fields">
        <div className="task-drop" onDragOver={(e) => e.preventDefault()} onDrop={(e) => {
          e.preventDefault(); const file = e.dataTransfer.files[0]; if (file) void accept(file);
        }}>
          <input hidden ref={input} type="file" accept="image/png,image/jpeg,image/webp" onChange={takeFile} />
          <input hidden ref={layered} type="file" accept=".psd,.zip" onChange={takeFile} />
          <button type="button" className="task-secondary" disabled={!!busy} onClick={() => input.current?.click()}>
            <ImagePlus size={16} />{source ? tr('更换原画', 'Replace artwork') : tr('选择原画', 'Choose artwork')}
          </button>
          <p>{source ? `${source.width} × ${source.height}` : tr('拖入或粘贴 PNG / JPG / WebP', 'Drop or paste a PNG, JPG or WebP')}</p>
          <button type="button" className="task-link" disabled={!!busy} onClick={() => layered.current?.click()}>{tr('本地导入 PSD / ZIP（无需密钥）', 'Import PSD / ZIP locally (no key needed)')}</button>
        </div>
        <fieldset className="task-modes" disabled={!!busy || !!model}>
          <legend>{tr('拆件精度', 'Split quality')}</legend>
          <label><input type="radio" name="split-quality" checked={mode === 'precision-face'} onChange={() => setMode('precision-face')} />{tr('精细拆件 · 适合面捕', 'Detailed · for face tracking')}</label>
          <label><input type="radio" name="split-quality" checked={mode === 'fast-layered'} onChange={() => setMode('fast-layered')} />{tr('快速拆件 · 适合预览', 'Fast · for previews')}</label>
        </fieldset>
        <fieldset disabled={!!busy || !!model} className="task-settings">
          <legend>{tr('拆件设置', 'Layer settings')}</legend>
          <div className="task-options">
            <label className="task-field task-field-wide">{tr('角色名', 'Character name')}<input value={name} onChange={(e) => setName(e.target.value)} /></label>
            <label className="task-field">{tr('分辨率', 'Resolution')}<select value={size} onChange={(e) => setSize(e.target.value as typeof size)}><option>1K</option><option>2K</option></select></label>
            <label className="task-field">{tr('背景', 'Background')}<select value={background} onChange={(e) => setBackground(e.target.value as typeof background)}>
              <option value="auto">{tr('自动判断', 'Automatic')}</option><option value="keep">{tr('保留', 'Keep')}</option><option value="remove">{tr('先去背景', 'Remove first')}</option>
            </select></label>
          </div>
        </fieldset>
      </div>
      <section className="task-preview" aria-labelledby="split-preview-heading">
        <div className="task-preview-heading">
          <h3 id="split-preview-heading">{tr('原画与图层预览', 'Artwork and layer preview')}</h3>
          {source && <span>{source.width} × {source.height}</span>}
        </div>
        {!!parts.length && <p className="task-layer-count" aria-live="polite">{tr(`${parts.length} 个图层`, `${parts.length} layers`)}</p>}
        {busy === 'split' && <div className="task-layer-count" role="status">
          {finishing ? tr('正在对齐图层…', 'Aligning layers…') : progress ?
            <progress aria-label={tr('拆件进度', 'Splitting progress')} max={progress.total} value={progress.step} /> : tr('正在拆件…', 'Splitting…')}
        </div>}
        {parts.length ? <div className="task-thumbs">{parts.map((part) => <figure key={part.id}>
          <div className="checker-thumb"><img src={part.imageUrl} alt="" /></div><figcaption title={part.name}>{part.name}</figcaption>
        </figure>)}</div> : <div className={`task-preview-image ${source ? 'checker-thumb' : ''}`}>
          {source ? <img src={source.url} alt={tr('待拆分原画', 'Artwork to split')} /> : <p>{tr('原画将在这里显示', 'Your artwork will appear here')}</p>}
        </div>}
      </section>
    </div>
  </TaskDialog>;
}
