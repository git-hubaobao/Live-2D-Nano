import {
  newCard,
  orderedLayers,
  type CardDocument,
  type CardLayer,
  type LayerRole,
  type PreparedAsset,
} from './contracts'
import { prepareAssets, buildTextAndOutline, frameAsset } from './assets'
import type { FrameStyle } from './assets/frameArt'
import { addSignature } from './signature'

export const cardPresets = ['aespa', 'A2O'] as const
export function replace(
  doc: CardDocument,
  role: LayerRole,
  a: PreparedAsset,
  portrait = false,
): CardDocument {
  if (a.alpha === 'empty') throw Error('全透明图片 / Empty image')
  const id = crypto.randomUUID()
  const { width, height, blob, bounds } = a
  const layer: CardLayer = {
    id,
    assetId: id,
    role,
    visible: true,
    x: 0,
    y: 0,
    scale: 1,
    opacity: 1,
    depth: role === 'background' ? -0.35 : role === 'subject' ? 0.42 : 0,
    fit: role === 'background' || role === 'back' ? 'cover' : 'contain',
  }
  const subject = doc.project.layers.find((l) => l.role === 'subject')
  if (role === 'lineart' && subject) Object.assign(layer, transform(subject))
  if (role === 'subject' && bounds.width > 0) {
    const { width: w, height: h } = doc.project
    const fit = Math.min(w / width, h / height)
    layer.scale = Math.min(
      3,
      (w * 0.84) / (bounds.width * fit),
      (h * (portrait ? 1.34 : 0.82)) / (bounds.height * fit),
    )
    layer.x = ((width / 2 - bounds.x - bounds.width / 2) * fit * layer.scale) / w
    layer.y = portrait
      ? -0.43 + ((height / 2 - bounds.y) * fit * layer.scale) / h
      : ((height / 2 - bounds.y - bounds.height / 2) * fit * layer.scale) / h
  }
  let layers = doc.project.layers.filter(
    (l) => l.role !== role && !(role === 'subject' && l.role === 'lineart'),
  )
  if (role === 'subject') {
    // Use the subject as a placeholder until the cached outline has been generated.
    layers.push({ ...layer, id: 'auto-lineart', role: 'lineart' })
  }
  if (role === 'background' && portrait)
    layers = layers.filter((l) => !['subject', 'lineart', 'middle', 'frame'].includes(l.role))
  layers.push(layer)
  layers = orderedLayers({ layers, textPlane: doc.project.textPlane })
  const ext = blob.type === 'image/jpeg' ? 'jpg' : blob.type === 'image/webp' ? 'webp' : 'png'
  const assets = { ...doc.assets, [id]: blob },
    meta = {
      ...doc.project.assets,
      [id]: { path: 'assets/' + id + '.' + ext, mime: blob.type, width, height },
    }
  for (const key of Object.keys(assets))
    if (!layers.some((l) => l.assetId === key)) {
      delete assets[key]
      delete meta[key]
    }
  return { project: { ...doc.project, assets: meta, layers }, assets }
}
export async function withFrame(doc: CardDocument, style?: FrameStyle, hint?: string) {
  const previous = doc.project.layers.find((l) => l.role === 'frame')
  const generated = await frameAsset(doc, style, hint)
  const next = replace(doc, 'frame', generated.asset)
  const layer = next.project.layers.find((l) => l.role === 'frame')!
  layer.frameStyle = generated.style
  if (previous)
    Object.assign(layer, transform(previous), { opacity: previous.opacity, visible: previous.visible })
  return next
}
export function transform({ x, y, scale, fit, depth }: CardLayer) {
  return { x, y, scale, fit, depth }
}
export function move(doc: CardDocument, id: string, patch: Partial<CardLayer>): CardDocument {
  const linked = doc.project.layers.some((l) => l.id === id && ['lineart', 'subject'].includes(l.role))
  const layers = doc.project.layers.map((l) =>
    l.id === id ||
    (linked && ['lineart', 'subject'].includes(l.role) && !('visible' in patch || 'opacity' in patch))
      ? { ...l, ...patch }
      : l,
  )
  return { ...doc, project: { ...doc.project, layers } }
}
export function sky(warm = false, width = 1024, height = 1536) {
  const c = document.createElement('canvas')
  c.width = width
  c.height = height
  const ctx = c.getContext('2d')!
  const g = ctx.createLinearGradient(0, 0, width * (680 / 1024), height)
  const colors = warm
    ? ['#842944', '#f18f62', '#ffe6a9', '#b84b63']
    : ['#11234f', '#286ca1', '#83edd8', '#173657']
  colors.forEach((color, i) => g.addColorStop([0, 0.39, 0.66, 1][i], color))
  ctx.fillStyle = g
  ctx.fillRect(0, 0, c.width, c.height)
  let seed = 737
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  ctx.strokeStyle = '#fcffde99'
  for (let i = 0; i < 10; i++) {
    ctx.beginPath()
    ctx.lineWidth = i % 3 === 0 ? 4 : 1
    ctx.ellipse(width / 2, height * 0.4, 370 + i * 55, 300 + i * 20, -0.67, 0, Math.PI * 2)
    ctx.stroke()
  }
  for (let i = 0; i < 310; i++) {
    const x = rand() * width,
      y = rand() * height,
      s = i % 9 ? rand() * 4 : rand() * 18 + 5
    ctx.fillStyle = i % 3 ? '#fffad9' : '#b9fff8'
    ctx.beginPath()
    ctx.moveTo(x, y - s * 1.6)
    for (const [dx, dy] of [
      [0.16, -0.2],
      [1, 0],
      [0.16, 0.2],
      [0, 1.6],
      [-0.16, 0.2],
      [-1, 0],
      [-0.16, -0.2],
    ])
      ctx.lineTo(x + dx * s, y + dy * s)
    ctx.fill()
  }
  return new Promise<Blob>((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(Error('Canvas')))))
}
export async function sample() {
  const [bg, subject] = await Promise.all([
    sky().then(prepareAssets),
    fetch('/presets/hubaobao/source.png')
      .then((r) => r.blob())
      .then(prepareAssets),
  ])
  const card = replace(replace(newCard(), 'background', bg), 'subject', subject, true)
  return buildTextAndOutline(await addSignature(await withFrame(card, 'stellar')))
}
export function download(blob: Blob, name: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name.replace(/[\\/:*?"<>|]/g, '_')
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 60000)
}
