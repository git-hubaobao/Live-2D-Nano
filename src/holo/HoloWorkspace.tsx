import { useEffect, useRef, useState } from 'react'
import {
  ArrowCounterClockwise,
  ArrowClockwise,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Camera,
  DownloadSimple,
  Eye,
  EyeSlash,
  FolderOpen,
  FloppyDisk,
  Globe,
  Key,
  Moon,
  Sun,
  Plus,
  Minus,
  Play,
  Pause,
  ArrowsLeftRight,
  Sliders,
  Stack,
  UploadSimple,
  Sparkle,
  X,
} from '@phosphor-icons/react'
import { useI18n } from '../i18n'
import { createCardRenderer } from './render'
import { prepareAssets, buildTextAndOutline } from './assets'
import { loadDraft, saveDraft, saveCard, listCards } from './storage'
import { exportProject, importProject, exportHtml } from './export'
import { sample, replace, move, download, sky, withFrame, cardPresets } from './editor'
import { addSignature } from './signature'
import { orderedLayers, layerRoles } from './contracts'
import type { FrameStyle } from './assets/frameArt'
import { CardAlbum } from './CardAlbum'
import type {
  CardDocument,
  CardLayer,
  CardMeta,
  CardProjectV1,
  CardRenderer,
  LayerRole,
  PreparedAsset,
  CardView,
} from './contracts'
import { AiPanel } from './AiPanel'
import './workspace.css'

export function Thumb({ blob }: { blob: Blob }) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    const u = URL.createObjectURL(blob)
    setUrl(u)
    return () => URL.revokeObjectURL(u)
  }, [blob])
  return url ? <img alt="" src={url} /> : null
}
function Range({
  name,
  value,
  onChange,
  min = 0,
  max = 1,
  degrees = false,
}: {
  name: string
  value: number
  onChange: (n: number) => void
  min?: number
  max?: number
  degrees?: boolean
}) {
  return (
    <label className="hc-slider">
      {name}
      <output>{degrees ? Math.round(value) + '°' : Math.round(value * 100) + '%'}</output>
      <input
        aria-label={name}
        type="range"
        min={min}
        max={max}
        value={value}
        step={degrees ? 1 : 0.01}
        onChange={(e) => onChange(+e.target.value)}
      />
    </label>
  )
}
function SignaturePanel({
  layer, wide, working, change, apply,
}: {
  layer: CardLayer
  wide: boolean
  working: boolean
  change: (patch: Partial<CardLayer>, key?: string) => void
  apply: (text: string) => void
}) {
  const { tr: t } = useI18n()
  const [text, setText] = useState(layer.signatureText ?? '')
  const canApply = !working && !!text.trim() && text.trim() !== layer.signatureText
  const colors = { gold: t('金色', 'Gold'), silver: t('银色', 'Silver'), black: t('黑色', 'Black') }
  const directions = [
    ['x', -1, ArrowLeft, t('左移', 'Move left')],
    ['x', 1, ArrowRight, t('右移', 'Move right')],
    ['y', -1, ArrowUp, t('上移', 'Move up')],
    ['y', 1, ArrowDown, t('下移', 'Move down')],
  ] as const
  return (
    <section className="hc-signature" aria-label={t('签名设置', 'Signature settings')}>
      <h2>
        {t('签名', 'Signature')}
        <i />
        <button onClick={() => change({ visible: !layer.visible })}>
          {layer.visible ? <Eye /> : <EyeSlash />}
          {layer.visible ? t('隐藏签名', 'Hide signature') : t('显示签名', 'Show signature')}
        </button>
      </h2>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (canApply) apply(text.trim())
        }}
      >
        <label>
          {t('签名字样', 'Signature text')}
          <input maxLength={40} value={text} onChange={(e) => setText(e.target.value)} />
        </label>
        <button type="submit" className="pick" disabled={!canApply}>
          {t('应用', 'Apply')}
        </button>
      </form>
      <div className="hc-row" role="group" aria-label={t('签名颜色', 'Signature color')}>
        {(Object.keys(colors) as Array<keyof typeof colors>).map((color) => (
          <button
            key={color}
            aria-pressed={(layer.signatureColor ?? 'gold') === color}
            onClick={() => change({ signatureColor: color })}
          >
            <b data-ink={color} />
            {colors[color]}
          </button>
        ))}
      </div>
      <h2>
        {t('位置和角度', 'Transform')}
        <i />
        <button onClick={() => change({
          x: wide ? 0.3 : 0.21, y: 0.3, scale: wide ? 0.24 : 0.38, rotation: 0, opacity: 1,
        })}>
          <ArrowCounterClockwise />
          {t('重置位置', 'Reset placement')}
        </button>
      </h2>
      <div className="hc-row" role="group" aria-label={t('微调签名位置', 'Nudge signature')}>
        {directions.map(([key, direction, Icon, label]) => {
          const next = Math.round(layer[key] * 100 + direction) / 100
          return (
            <button
              key={label}
              aria-label={label}
              title={label}
              disabled={Math.abs(next) > 0.5}
              onClick={() => change({ [key]: next })}
            >
              <Icon />
            </button>
          )
        })}
      </div>
      <Range name={t('水平', 'Horizontal')} value={layer.x} min={-0.5} max={0.5}
        onChange={(x) => change({ x }, 'x')} />
      <Range name={t('垂直', 'Vertical')} value={layer.y} min={-0.5} max={0.5}
        onChange={(y) => change({ y }, 'y')} />
      <Range name={t('旋转', 'Rotation')} value={layer.rotation ?? 0} min={-180} max={180} degrees
        onChange={(rotation) => change({ rotation }, 'rotation')} />
      <Range name={t('缩放', 'Scale')} value={layer.scale} min={0.05}
        onChange={(scale) => change({ scale }, 'scale')} />
      <Range name={t('不透明度', 'Opacity')} value={layer.opacity}
        onChange={(opacity) => change({ opacity }, 'opacity')} />
    </section>
  )
}
type Props = {
  active: boolean
  frame: Blob | null
  capture: () => Blob | null
  original: string
  settingsOpen: boolean
  openSettings: () => void
  dark: boolean
  toggleTheme: () => void
}
type Panel = 'ai' | 'library' | 'export' | 'import' | ''
const initialView = { yaw: 0, pitch: 0, zoom: 1, auto: false, expanded: false }
export default function HoloWorkspace({
  active,
  frame,
  capture,
  original,
  settingsOpen,
  openSettings,
  dark,
  toggleTheme,
}: Props) {
  const { tr: t, toggleLocale, isEn } = useI18n()
  const [doc, setDoc] = useState<CardDocument>()
  const latest = useRef<CardDocument>(undefined)
  const history = useRef<{ undo: CardDocument[]; redo: CardDocument[] }>({ undo: [], redo: [] })
  const [panel, setPanel] = useState<Panel>('')
  const [drawer, setDrawer] = useState('')
  const [tab, setTab] = useState(0)
  const [role, setRole] = useState<LayerRole>('subject')
  const [pending, setPending] = useState<PreparedAsset>()
  const [target, setTarget] = useState<LayerRole | 'flat'>('subject')
  const [library, setLibrary] = useState<CardMeta[]>([])
  const [notice, setNotice] = useState('')
  const [saved, setSaved] = useState('')
  const [working, setWorking] = useState(false)
  const busy = useRef(false)
  const [low, setLow] = useState(false)
  const [status, setStatus] = useState('')
  const [ready, setReady] = useState<CardDocument>()
  const [display, setDisplay] = useState<CardDocument>()
  const [register, setRegister] = useState(false)
  const [view, setView] = useState<CardView>({
    ...initialView,
    auto: !matchMedia('(prefers-reduced-motion: reduce)').matches,
  })
  const renderer = useRef<CardRenderer | null>(null)
  const lastView = useRef(view)
  const canvas = useRef<HTMLCanvasElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const file = useRef<HTMLInputElement>(null)
  const archive = useRef<HTMLInputElement>(null)
  const properties = useRef<HTMLElement>(null)
  const dirty = useRef(false)
  const queue = useRef(Promise.resolve())
  const [take, setTake] = useState(frame)
  useEffect(() => setTake(frame), [frame])
  const names: Record<LayerRole, string> = {
    background: t('背景', 'Background'),
    middle: t('装饰', 'Decoration'),
    frame: t('装饰框', 'Frame'),
    subject: t('主体', 'Subject'),
    lineart: t('轮廓', 'Outline'),
    text: t('文字', 'Type'),
    signature: t('签名', 'Signature'),
    back: t('卡背', 'Back'),
  }
  function report(err: unknown) {
    setNotice(err instanceof Error ? err.message : String(err))
  }
  async function run(fn: () => Promise<unknown>) {
    if (busy.current) return
    busy.current = true
    setNotice('')
    setWorking(true)
    try {
      await fn()
    } catch (err) {
      report(err)
    } finally {
      busy.current = false
      setWorking(false)
    }
  }
  function publish(next: CardDocument) {
    latest.current = next
    dirty.current = true
    setSaved(t('等待保存', 'Unsaved'))
    setDoc(next)
  }
  const lastEdit = useRef({ time: 0, key: '' })
  function edit(next: CardDocument, key = '') {
    const old = latest.current!
    const now = Date.now()
    if (!key || key !== lastEdit.current.key || now - lastEdit.current.time > 400)
      history.current.undo = [...history.current.undo.slice(-29), old]
    history.current.redo = []
    lastEdit.current = { time: now, key }
    publish({ ...next, project: { ...next.project, revision: old.project.revision + 1, updatedAt: now } })
  }
  function undo(direction: 'undo' | 'redo') {
    const h = history.current
    const previous = h[direction].pop()
    if (!previous) return
    h[direction === 'undo' ? 'redo' : 'undo'].push(latest.current!)
    lastEdit.current.key = ''
    publish({
      ...previous,
      project: { ...previous.project, revision: latest.current!.project.revision + 1, updatedAt: Date.now() },
    })
  }
  useEffect(() => {
    let current = true
    void (async () => {
      let d: CardDocument | null = null
      try {
        d = await loadDraft()
      } catch (err) {
        report(err)
      }
      d ??= await sample()
      if (current) {
        latest.current = d
        setDoc(d)
      }
    })().catch(report)
    return () => {
      current = false
    }
  }, [])
  const built = useRef<{ input: CardDocument; result: Promise<CardDocument> } | null>(null)
  function prepare(input: CardDocument) {
    if (built.current?.input !== input) built.current = { input, result: buildTextAndOutline(input) }
    return built.current.result
  }
  function flush(input: CardDocument) {
    const task = queue.current.then(async () => {
      if (!dirty.current || latest.current !== input) return
      await saveDraft(await prepare(input))
      if (latest.current === input) {
        dirty.current = false
        setSaved(t('草稿已保存', 'Draft saved'))
      }
    })
    queue.current = task.catch(() => {
      setSaved(t('写入失败，请导出工程', 'Save failed. Export ZIP'))
    })
    return task
  }
  useEffect(() => {
    if (!doc || !dirty.current) return
    const timer = setTimeout(() => void flush(doc).catch(report), active ? 500 : 0)
    return () => clearTimeout(timer)
  }, [doc, active])
  useEffect(() => {
    function warn(e: BeforeUnloadEvent) {
      if (dirty.current) {
        e.preventDefault()
        e.returnValue = true
      }
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [])
  useEffect(() => {
    if (!active || !canvas.current) return
    const c = canvas.current
    const r = createCardRenderer(c, {
      lowPower: low,
      onStatus: (s) => setStatus(s),
      onViewChange: (v) => {
        lastView.current = v
        setView((prev) =>
          prev.auto === v.auto &&
          prev.expanded === v.expanded &&
          prev.zoom === v.zoom &&
          Math.cos((prev.yaw * Math.PI) / 180) * Math.cos((v.yaw * Math.PI) / 180) > 0
            ? prev
            : v,
        )
      },
    })
    renderer.current = r
    r.setView(lastView.current)
    const measure = () => c.dispatchEvent(new CustomEvent('holo-stats', { detail: r.stats() }))
    c.addEventListener('holo-measure', measure)
    const resize = () => r.resize(c.clientWidth, c.clientHeight, window.devicePixelRatio)
    const observer = new ResizeObserver(resize)
    observer.observe(c)
    resize()
    return () => {
      c.removeEventListener('holo-measure', measure)
      observer.disconnect()
      renderer.current = null
      r.dispose()
      setReady(undefined)
    }
  }, [active, low, !!doc])
  useEffect(() => {
    if (!active || !doc || !renderer.current) return
    const r = renderer.current
    let live = true
    const timer = setTimeout(
      () =>
        void prepare(doc)
          .then(async (d) => {
            if (live) {
              await r.setProject(d.project, d.assets)
              if (live) {
                setDisplay(d)
                setReady(doc)
              }
            }
          })
          .catch((e) => {
            if (live) report(e)
          }),
      30,
    )
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [doc, active, low])
  useEffect(() => {
    const el = dialog.current
    if (!el || !panel || !active) return
    el.showModal()
    return () => el.close()
  }, [panel, active])
  useEffect(() => {
    if (!active || panel || settingsOpen) return
    function keys(e: KeyboardEvent) {
      if ((e.target as HTMLElement).matches('input,textarea,select')) return
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        undo(e.shiftKey ? 'redo' : 'undo')
      }
      if (e.key === 'Escape') setDrawer('')
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  }, [active, panel, settingsOpen])

  if (!doc)
    return active ? <div className="workbench-stage">{notice || t('准备卡面…', 'Preparing…')}</div> : null
  const d = doc,
    p = d.project
  const shown = ready === d && display ? display : d
  const layer = shown.project.layers.find((l) => l.role === role)
  const imageText = p.layers.some((l) => l.role === 'text' && l.id !== 'auto-text')
  const update = (patch: Partial<CardProjectV1>, key = '') => edit({ ...d, project: { ...p, ...patch } }, key)
  function focusSignature() {
    setRole('signature')
    setTab(0)
    properties.current?.scrollTo(0, 0)
    if (drawer === 'left') setDrawer('right')
    if (!view.expanded) change({ yaw: 0, pitch: 0, auto: false })
  }
  function applySignature(text?: string) {
    void run(async () => {
      const next = await addSignature(d, text ?? (p.title.trim() || t('签名', 'Signature')))
      if (latest.current !== d) return
      edit(next)
      focusSignature()
    })
  }
  function applyFrame(style?: FrameStyle) {
    void run(async () => {
      const next = await withFrame(d, style)
      if (latest.current !== d) return
      edit(next)
      setRole('frame')
      setTab(0)
      if (!view.expanded) change({ yaw: 0, pitch: 0, auto: false })
    })
  }
  function assign(a: PreparedAsset, r: LayerRole | 'flat', portrait = false) {
    if (latest.current !== d) return
    const next = replace(d, r === 'flat' ? 'background' : r, a, portrait || r === 'flat')
    const inserted = next.project.layers.find((l) => l.role === r)
    if (
      register &&
      panel === 'import' &&
      inserted &&
      ['subject', 'middle', 'background', 'frame'].includes(inserted.role)
    ) {
      const aligned = move(next, inserted.id, { x: 0, y: 0, scale: 1, fit: 'cover' })
      edit(aligned)
    } else edit(next)
    setRole(r === 'flat' ? 'background' : r)
    setPanel('')
  }
  function importAsset(blob: Blob, selected?: LayerRole) {
    void run(async () => {
      const a = await prepareAssets(blob)
      if (latest.current !== d) return
      setRegister(!!selected && selected !== 'back' && selected !== 'frame')
      setPending(a)
      setTarget(selected ?? (a.alpha === 'opaque' ? 'flat' : 'subject'))
      setPanel('import')
    })
  }
  async function open(next: CardDocument) {
    await flush(d)
    if (latest.current !== d) return
    history.current = { undo: [], redo: [] }
    lastEdit.current.key = ''
    publish(next)
    setPanel('')
    setRole('subject')
    setTab(0)
    change(initialView)
  }
  const change = (v: Partial<CardView>) => renderer.current?.setView(v)
  const showLibrary = () =>
    run(async () => {
      setLibrary(await listCards())
      setPanel('library')
    })
  async function output(type: string) {
    const r = renderer.current!
    const snapshot = await prepare(d)
    const name = p.title.slice(0, 80) || 'Card'
    if (type === 'html') download(await exportHtml(snapshot, isEn), name + '.html')
    else if (type === 'zip')
      download(await exportProject(snapshot, await r.renderPng('front')), name + '.zip')
    else if (type === 'save') {
      const preview = await r.renderPng('front')
      await saveCard(snapshot, preview)
      if (latest.current === d) setNotice(t('已保存到我的卡片', 'Saved to My cards'))
    } else
      download(
        await r.renderPng(type === 'back' ? 'back' : 'front', type === '2x' ? 2 : 1),
        name + '-' + type + '.png',
      )
    setPanel('')
  }
  const buttonsDisabled = ready !== d || working
  const fields = {
    title: t('卡名', 'Title'),
    number: t('编号', 'Number'),
    rarity: t('稀有度', 'Rarity'),
    backText: t('背面文字', 'Back text'),
  }
  function field(key: keyof typeof fields) {
    return (
      <label>
        {fields[key]}
        <input
          maxLength={key === 'backText' ? 100 : 40}
          value={p[key]}
          onChange={(e) => update({ [key]: e.target.value }, key)}
        />
      </label>
    )
  }
  const effects = {
    foil: t('彩虹膜', 'Foil'),
    sparkle: t('细闪', 'Sparkle'),
    outline: t('轮廓光', 'Outline'),
    parallax: t('视差', 'Parallax'),
    bloom: t('辉光', 'Bloom'),
  }
  const modalTitle = {
    ai: t('AI 制卡', 'AI studio'),
    import: t('导入素材', 'Import artwork'),
    library: t('我的卡片', 'My cards'),
    export: t('导出', 'Export'),
    '': '',
  }
  const decoration = p.layers.find((l) => l.role === 'frame')
  const source = p.layers.find((l) => l.role === 'subject')
  return (
    <section className="hc" hidden={!active} aria-label={t('全息工作台', 'Card studio')}>
      <div className="hc-bar">
        <button onClick={showLibrary}>
          <FolderOpen />
          {modalTitle.library}
        </button>
        <button
          aria-label={t('撤销', 'Undo')}
          title={t('撤销', 'Undo')}
          disabled={!history.current.undo.length}
          onClick={() => undo('undo')}
        >
          <ArrowCounterClockwise />
        </button>
        <button
          aria-label={t('重做', 'Redo')}
          title={t('重做', 'Redo')}
          disabled={!history.current.redo.length}
          onClick={() => undo('redo')}
        >
          <ArrowClockwise />
        </button>
        <small role="status">{saved}</small>
        <i />
        <button onClick={toggleTheme} title={t('主题', 'Theme')}>
          {dark ? <Sun /> : <Moon />}
        </button>
        <button onClick={toggleLocale}>
          <Globe />
          {isEn ? '中' : 'EN'}
        </button>
        <button onClick={openSettings} title={t('API 设置', 'API Settings')}>
          <Key />
          API
        </button>
        <button disabled={buttonsDisabled} onClick={() => run(() => output('save'))}>
          <FloppyDisk />
          {t('保存', 'Save')}
        </button>
        <button className="primary" onClick={() => setPanel('export')}>
          <DownloadSimple />
          {modalTitle.export}
        </button>
      </div>
      <div className="hc-body">
        <aside className={drawer === 'left' ? 'opened' : ''}>
          <h2>
            {t('素材', 'Assets')}
            <i />
            <button className="compact" onClick={() => setDrawer('')}>
              <X />
            </button>
          </h2>
          <button
            className="pick"
            disabled={!take}
            onClick={() => run(async () => assign(await prepareAssets(take!), 'subject', true))}
          >
            <Camera />
            {t('用当前角色制卡', 'Use current pose')}
          </button>
          <div className="hc-row">
            <button
              disabled={!frame}
              onClick={() =>
                run(async () => {
                  const b = capture()
                  if (!b) throw Error(t('角色未就绪', 'Not ready'))
                  setTake(b)
                  assign(await prepareAssets(b), 'subject', true)
                })
              }
            >
              {t('重新取帧', 'Recapture')}
            </button>
            <button
              disabled={!original}
              onClick={() =>
                run(async () =>
                  assign(await prepareAssets(await (await fetch(original)).blob()), 'subject', true),
                )
              }
            >
              {t('还原原画', 'Original')}
            </button>
          </div>
          <div className="hc-row">
            <button onClick={() => file.current?.click()}>
              <UploadSimple />
              {t('导入素材', 'Import')}
            </button>
            <button onClick={() => setPanel('ai')}>
              <Sparkle />
              {modalTitle.ai}
            </button>
          </div>
          <h2>{t('示例卡', 'Samples')}</h2>
          <div className="hc-row hc-presets">
            <button
              type="button"
              disabled={working}
              onClick={() =>
                run(async () => {
                  const next = await sample()
                  await open(next)
                  if (latest.current === next) setDrawer('')
                })
              }
            >
              <img src="/presets/cards/hubaobao.webp" alt="" />
              <span>{t('胡爆爆', 'Hu Baobao')}</span>
            </button>
            {cardPresets.map((name) => (
              <button
                key={name}
                type="button"
                aria-label={name}
                title={name}
                disabled={working}
                onClick={() =>
                  run(async () => {
                    const res = await fetch(`/presets/cards/${name}.zip`)
                    if (!res.ok)
                      throw new Error(
                        `${t('预设加载失败', 'Failed to load preset')}: ${name} (${res.status})`,
                      )
                    const next = await importProject(await res.blob())
                    await open(next)
                    if (latest.current === next) setDrawer('')
                  })
                }
              >
                <img
                  src={`/presets/cards/${name}.webp`}
                  alt=""
                  onError={(e) => {
                    e.currentTarget.hidden = true
                  }}
                />
                <span>{name}</span>
              </button>
            ))}
          </div>
          <input
            hidden
            ref={file}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) importAsset(f, tab === 2 ? 'back' : tab === 0 && role === 'frame' ? 'frame' : undefined)
              e.target.value = ''
            }}
          />
          <input
            hidden
            ref={archive}
            type="file"
            accept=".zip"
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) void run(async () => open(await importProject(f)))
              e.target.value = ''
            }}
          />
          <h2>
            {t('图层', 'Layers')}
            <i />
            <small>{shown.project.layers.length}</small>
          </h2>
          {!p.layers.some((l) => l.role === 'signature') && (
            <button className="hc-add-signature" disabled={working} onClick={() => applySignature()}>
              <Plus /> {t('添加签名', 'Add signature')}
            </button>
          )}
          {!decoration && (
            <button className="hc-add-frame" disabled={working} onClick={() => applyFrame()}>
              <Plus /> {t('添加主题装饰框', 'Add themed frame')}
            </button>
          )}
          {orderedLayers(shown.project)
            .reverse()
            .map((l) => (
              <div key={l.id} className="hc-layer" data-role={l.role} data-chosen={role === l.role}>
                <button
                  onClick={() => {
                    if (l.role === 'signature') return focusSignature()
                    setRole(l.role)
                    setTab(l.role === 'back' ? 2 : 0)
                    if (l.role === 'back' || !view.expanded)
                      change({ yaw: l.role === 'back' ? 180 : 0, pitch: 0, auto: false, expanded: false })
                  }}
                >
                  <Thumb blob={shown.assets[l.assetId]} />
                  {names[l.role]}
                </button>
                <button
                  aria-label={t('切换显隐', 'Visibility') + names[l.role]}
                  onClick={() => edit(move(shown, l.id, { visible: !l.visible }))}
                >
                  {l.visible ? <Eye /> : <EyeSlash />}
                </button>
              </div>
            ))}
          <h2>{t('本地背景', 'Backgrounds')}</h2>
          <div className="hc-row">
            {[false, true].map((warm) => (
              <button
                key={String(warm)}
                onClick={() =>
                  run(async () => {
                    const bg = await prepareAssets(await sky(warm, p.width, p.height))
                    const next = replace(d, 'background', bg)
                    const themed = decoration?.frameStyle
                      ? await withFrame(next, warm ? 'sunset' : 'stellar')
                      : next
                    if (latest.current === d) {
                      edit(themed)
                      setRole('background')
                      setTab(0)
                    }
                  })
                }
              >
                <b className={warm ? 'sunset' : 'orbit'} />
                {warm ? t('日落', 'Sunset') : t('星轨', 'Orbit')}
              </button>
            ))}
          </div>
          <button onClick={() => run(async () => open(await sample()))}>
            <Plus />
            {t('新建示例卡', 'New sample')}
          </button>
        </aside>
        <main>
          <div className="hc-stage">
            <canvas
              key={String(low)}
              ref={canvas}
              tabIndex={0}
              aria-label={t('全息预览', 'Holographic preview')}
              data-status={status}
              data-ready={ready === d}
            />
            {status && status !== 'webgl' && (
              <button className="hc-warning" onClick={() => setLow(!low)}>
                {t('静态预览 · 重建渲染器', 'Static preview · Retry 3D')}
              </button>
            )}
            {notice && !panel && (
              <button role="alert" className="hc-message" onClick={() => setNotice('')}>
                {notice}
                <X />
              </button>
            )}
          </div>
          <div className="hc-bottom">
            <button className="compact" title={t('素材', 'Assets')} onClick={() => setDrawer('left')}>
              <Stack />
            </button>
            <button
              disabled={status !== 'webgl'}
              onClick={() => change({ auto: !view.auto })}
              aria-pressed={status === 'webgl' && view.auto}
            >
              {status === 'webgl' && view.auto ? <Pause /> : <Play />}
              {t('自动旋转', 'Auto')}
            </button>
            <button
              onClick={() =>
                change({
                  yaw: Math.cos((lastView.current.yaw * Math.PI) / 180) < 0 ? 0 : 180,
                  expanded: false,
                  pitch: 0,
                  auto: false,
                })
              }
            >
              <ArrowsLeftRight />
              {t('翻面', 'Flip')}
            </button>
            <button
              disabled={status !== 'webgl' || !ready}
              aria-pressed={!!view.expanded}
              onClick={() => change({ expanded: !view.expanded })}
            >
              <Stack />
              {view.expanded ? t('合拢图层', 'Collapse') : t('展开图层', 'Expand layers')}
            </button>
            <button
              aria-label="−"
              onClick={() => change({ zoom: Math.max(0.5, view.zoom - 0.1), auto: false })}
            >
              <Minus />
            </button>
            <output>{Math.round(view.zoom * 100)}%</output>
            <button
              aria-label="+"
              onClick={() => change({ zoom: Math.min(2.5, view.zoom + 0.1), auto: false })}
            >
              <Plus />
            </button>
            <button onClick={() => change(initialView)}>{t('复位', 'Reset')}</button>
            <button className="compact" onClick={() => setDrawer('right')} title={t('属性', 'Properties')}>
              <Sliders />
            </button>
          </div>
        </main>

        <aside ref={properties} className={drawer === 'right' ? 'opened' : ''}>
          <div className="hc-tabs">
            {[t('卡面', 'Front'), t('材质', 'Effects'), names.back].map((n, i) => (
              <button
                key={i}
                aria-pressed={tab === i}
                onClick={() => {
                  setTab(i)
                  if (i === 2 || !view.expanded)
                    change({ yaw: i === 2 ? 180 : 0, pitch: 0, auto: false, expanded: false })
                }}
              >
                {n}
              </button>
            ))}
            <button className="compact" onClick={() => setDrawer('')}>
              <X />
            </button>
          </div>
          {tab === 0 && role === 'signature' && layer ? (
            <SignaturePanel
              key={layer.assetId + ':' + layer.signatureText}
              layer={layer}
              wide={p.width > p.height}
              working={working}
              change={(patch, key) => edit(move(d, layer.id, patch), key ? 'signature-' + key : '')}
              apply={applySignature}
            />
          ) : tab === 0 && role === 'frame' && decoration ? (
            <>
              <label>
                {t('装饰框风格', 'Frame style')}
                <select
                  disabled={working}
                  value={decoration.frameStyle ?? 'custom'}
                  onChange={(e) => applyFrame(e.target.value as FrameStyle)}
                >
                  {!decoration.frameStyle && (
                    <option value="custom">{t('自定义图片', 'Custom image')}</option>
                  )}
                  <option value="chrome">{t('铬红舞台', 'Chrome stage')}</option>
                  <option value="orbit">{t('银白轨道', 'Silver orbit')}</option>
                  <option value="stellar">{t('星月', 'Celestial')}</option>
                  <option value="sunset">{t('落日鎏金', 'Golden sunset')}</option>
                </select>
              </label>
              <div className="hc-row">
                <button disabled={working} onClick={() => applyFrame()}>
                  <Sparkle /> {t('匹配卡面', 'Match card')}
                </button>
                <button disabled={working} onClick={() => file.current?.click()}>
                  <UploadSimple /> {t('导入装饰框', 'Import frame')}
                </button>
              </div>
              <small>
                {t(
                  '装饰框位于主体后方。调低深度可增大与主体的视差。',
                  'Lower the depth to increase parallax behind the subject.',
                )}
              </small>
            </>
          ) : (
            tab === 0 && (
              <>
                {field('title')}
                {imageText && (
                  <button
                    onClick={() =>
                      update({ layers: p.layers.filter((l) => l.role !== 'text'), textOffset: 0 })
                    }
                  >
                    {t('将文字图片替换为可编辑文字', 'Replace text image with editable type')}
                  </button>
                )}
                <label>
                  {t('文字层位置', 'Text layer')}
                  <select
                    value={p.textPlane ?? 'foreground'}
                    onChange={(e) =>
                      update({
                        textPlane: e.target.value as CardProjectV1['textPlane'],
                        textOffset: 0,
                      })
                    }
                  >
                    <option value="foreground">{t('人物前方', 'In front of subject')}</option>
                    <option value="background">
                      {t('背景上方 · 人物后方', 'On background · behind subject')}
                    </option>
                  </select>
                </label>
                <Range
                  name={t('文字纵向偏移', 'Vertical text offset')}
                  min={imageText ? -0.9 : p.textPlane === 'background' ? -0.01 : -0.75}
                  max={imageText ? 0.9 : p.textPlane === 'background' ? 0.89 : 0.03}
                  value={p.textOffset ?? 0}
                  onChange={(textOffset) => update({ textOffset }, 'textOffset')}
                />
                {role === 'lineart' && source && (
                  <button
                    onClick={() =>
                      update({
                        layers: p.layers.filter((l) => l.role !== 'lineart'),
                      })
                    }
                  >
                    {t('从主体重建轮廓', 'Rebuild outline from subject')}
                  </button>
                )}
                <div className="hc-row">
                  {field('number')}
                  {field('rarity')}
                </div>
                <Range
                  name={t('字号', 'Type size')}
                  min={0.6}
                  max={1.4}
                  value={p.fontScale ?? 1}
                  onChange={(fontScale) => update({ fontScale }, 'fontScale')}
                />
              </>
            )
          )}
          {tab === 0 && layer && role !== 'text' && role !== 'back' && role !== 'signature' && (
            <>
              <h2>
                {names[role]} · {t('构图', 'Layout')}
              </h2>
              {(['x', 'y', 'scale', 'depth', 'opacity'] as const).map((k, i) => (
                <Range
                  key={k}
                  name={
                    [
                      t('水平', 'Horizontal'),
                      t('垂直', 'Vertical'),
                      t('缩放', 'Scale'),
                      t('深度', 'Depth'),
                      t('不透明度', 'Opacity'),
                    ][i]
                  }
                  value={layer[k]}
                  min={i === 2 ? 0.1 : i === 4 ? 0 : -1}
                  max={i === 2 ? 3 : 1}
                  onChange={(v) => edit(move(shown, layer.id, { [k]: v }), role + k)}
                />
              ))}
              <div className="hc-row">
                {(['contain', 'cover'] as const).map((fit, i) => (
                  <button
                    key={fit}
                    onClick={() => edit(move(shown, layer.id, { fit, x: 0, y: 0, scale: 1 }))}
                  >
                    {i ? t('填充', 'Fill') : t('适配', 'Fit')}
                  </button>
                ))}
              </div>
            </>
          )}
          {tab === 1 && (
            <>
              {(Object.keys(effects) as Array<keyof typeof effects>).map((k) => (
                <Range
                  key={k}
                  name={effects[k]}
                  value={p.effects[k]}
                  onChange={(v) => update({ effects: { ...p.effects, [k]: v } }, k)}
                />
              ))}
              <label>
                <input type="checkbox" checked={low} onChange={(e) => setLow(e.target.checked)} />{' '}
                {t('低配模式', 'Low power')}
              </label>
            </>
          )}
          {tab === 2 && (
            <>
              {field('backText')}
              <button onClick={() => file.current?.click()}>
                {t('导入自定义卡背', 'Import custom back')}
              </button>
              <button
                onClick={() =>
                  run(async () => {
                    const next = await buildTextAndOutline({
                      ...d,
                      project: { ...p, layers: p.layers.filter((l) => l.role !== 'back') },
                    })
                    if (latest.current === d) edit(next)
                  })
                }
              >
                {t('恢复文字卡背', 'Use text back')}
              </button>
            </>
          )}
        </aside>
      </div>
      <dialog
        className={panel === 'library' ? 'hc-album' : undefined}
        ref={dialog}
        onCancel={() => setPanel('')}
      >
        <h2>
          {modalTitle[panel]}
          <i />
          <button title={t('关闭', 'Close')} onClick={() => setPanel('')}>
            <X />
          </button>
        </h2>
        {notice && panel && <p role="alert">{notice}</p>}
        {panel === 'import' && pending && (
          <>
            <figure>
              <Thumb blob={pending.blob} />
            </figure>
            <p>
              {pending.width} × {pending.height} ·{' '}
              {pending.alpha === 'opaque'
                ? t('不透明，检查是否有棋盘格', 'Opaque. Check for fake transparency')
                : pending.alpha === 'empty'
                  ? t('全透明', 'Empty')
                  : t('有效透明通道', 'Alpha detected')}
            </p>
            <p>{pending.warnings.join(' · ')}</p>
            {source &&
              ['lineart', 'background', 'middle', 'frame'].includes(target) &&
              p.assets[source.assetId].width * pending.height !==
                pending.width * p.assets[source.assetId].height && (
                <p>{t('比例与主体不同，请检查叠加位置', 'Aspect ratios differ. Check registration.')}</p>
              )}
            <label>
              {t('放入图层', 'Use as')}
              <select value={target} onChange={(e) => setTarget(e.target.value as typeof target)}>
                <option value="flat">{t('平面卡（替换正面插画）', 'Flat card (replace front art)')}</option>
                {layerRoles
                  .filter((r) => r !== 'text' && r !== 'signature')
                  .map((r) => (
                    <option key={r} value={r}>
                      {names[r]}
                    </option>
                  ))}
              </select>
            </label>
            {['subject', 'background', 'middle', 'frame'].includes(target) && (
              <label>
                <input type="checkbox" checked={register} onChange={(e) => setRegister(e.target.checked)} />{' '}
                {t('按整张画布对齐（同尺寸分层图）', 'Align full canvas (matching layers)')}
              </label>
            )}
            <button
              className="primary"
              disabled={pending.alpha === 'empty'}
              onClick={() => assign(pending, target)}
            >
              {t('应用', 'Apply')}
            </button>
          </>
        )}
        {panel === 'library' && (
          <CardAlbum
            cards={library}
            currentId={p.id}
            working={working}
            run={run}
            onOpen={open}
            onImport={() => archive.current?.click()}
            onChange={setLibrary}
          />
        )}
        {panel === 'export' && (
          <>
            {Object.entries({
              front: t('正面 PNG', 'Front PNG'),
              back: t('背面 PNG', 'Back PNG'),
              '2x': t('正面 2× PNG', 'Front 2× PNG'),
              html: t('离线交互 HTML', 'Offline HTML'),
              zip: t('可编辑工程 ZIP', 'Project ZIP'),
            }).map(([k, label]) => (
              <button
                key={k}
                disabled={working || (buttonsDisabled && k !== 'html')}
                onClick={() => run(() => output(k))}
              >
                <DownloadSimple />
                {label}
              </button>
            ))}
            <p>
              {t(
                `默认 ${p.width} × ${p.height}。放大受原图清晰度限制。胡爆爆仅供项目演示。`,
                `${p.width} × ${p.height}. Upscaling depends on source detail. Hu Baobao is for demo use.`,
              )}
            </p>
          </>
        )}
        <div hidden={panel !== 'ai'}>
          <AiPanel
            doc={d}
            open={panel === 'ai'}
            complete={async (card, preview, signal) => {
              if (latest.current !== d)
                throw Error(t('当前卡片已变更，请重新打开制卡面板', 'The active card changed'))
              await saveCard(card, preview)
              signal.throwIfAborted()
              if (latest.current !== d) throw Error(t('新卡已存入我的卡片', 'New card saved to My cards'))
              edit(card)
              change(initialView)
              setTab(0)
              setRole('subject')
              setDrawer('')
              setPanel('')
              setNotice(
                t(
                  '新卡已保存 · 可展开图层或翻面查看卡背',
                  'Card saved · Expand layers or flip to view the back',
                ),
              )
            }}
            settings={() => {
              setPanel('')
              openSettings()
            }}
            inspect={importAsset}
          />
        </div>
      </dialog>
    </section>
  )
}
