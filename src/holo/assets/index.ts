import type { CardDocument, CardLayer, CardProjectV1, PreparedAsset } from '../contracts'
import { orderedLayers } from '../contracts'
import { drawFrame, type FrameStyle } from './frameArt'

const outlines = new WeakMap<Blob, ReturnType<typeof outline>>()
const usableMasks = new WeakMap<Blob, Promise<boolean>>()

function hasOutlineInk(blob: Blob) {
  let cached = usableMasks.get(blob)
  if (!cached) {
    cached = pixels(blob).then(({ image }) => {
      const data = image.data
      let opaque = true,
        hasAlphaInk = false,
        hasDarkInk = false
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] < 248) opaque = false
        if (data[i + 3] > 4) hasAlphaInk = true
        if (data[i] + data[i + 1] + data[i + 2] < 750) hasDarkInk = true
        if (!opaque && hasAlphaInk) return true
      }
      return opaque && hasDarkInk
    })
    usableMasks.set(blob, cached)
  }
  return cached
}
const generated = new Set(['auto-text', 'auto-back', 'auto-lineart'])
const fonts = '"Segoe UI", "Microsoft YaHei UI", "PingFang SC", sans-serif'

function checkSize(w: number, h: number) {
  if (
    !Number.isSafeInteger(w) ||
    !Number.isSafeInteger(h) ||
    w < 1 ||
    h < 1 ||
    w > 8192 ||
    h > 8192 ||
    w * h > 16777216
  )
    throw new Error('图片尺寸超限，请缩小后重试')
}

function canvas(w: number, h: number) {
  checkSize(w, h)
  const el = document.createElement('canvas')
  el.width = w
  el.height = h
  const ctx = el.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('无法创建卡片画布')
  return ctx
}

function png(ctx: CanvasRenderingContext2D) {
  return new Promise<Blob>((resolve, reject) => {
    ctx.canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('卡片纹理编码失败'))), 'image/png')
  })
}

// Read a small sample of the scene, ignoring transparent and very dark pixels.
async function sceneColor(blob: Blob) {
  const bitmap = await createImageBitmap(blob)
  const ctx = canvas(32, 32)
  try {
    ctx.drawImage(bitmap, 0, 0, 32, 32)
  } finally {
    bitmap.close()
  }
  const { data } = ctx.getImageData(0, 0, 32, 32)
  let r = 0,
    g = 0,
    b = 0,
    total = 0
  for (let i = 0; i < data.length; i += 4) {
    const red = data[i],
      green = data[i + 1],
      blue = data[i + 2]
    const max = Math.max(red, green, blue)
    if (max < 32 || data[i + 3] < 128) continue
    const weight = 1 + (max - Math.min(red, green, blue)) / 24
    r += red * weight
    g += green * weight
    b += blue * weight
    total += weight
  }
  return total ? [r / total, g / total, b / total] : [0, 0, 0]
}

export function frameTheme([r, g, b]: number[], hint: string): { style: FrameStyle; accent?: string } {
  let style: FrameStyle
  if (/日落|落日|夕阳|黄昏|晨曦|sunset|dawn|sunrise/i.test(hint)) style = 'sunset'
  else if (/星空|星轨|月光|星座|银河|星辰|galaxy|starry|moon|celestial/i.test(hint)) style = 'stellar'
  else if (/舞台|摇滚|重金属|演唱会|concert|rock|stage|chrome/i.test(hint)) style = 'chrome'
  else if (/科幻|未来|机械|太空|赛博|sci-fi|space|cyber|mecha|orbit/i.test(hint)) style = 'orbit'
  else if (r > g * 1.5 && r > b * 1.3) style = 'chrome'
  else if (r > b + 16) style = 'sunset'
  else style = (r + g + b) / 3 > 145 ? 'orbit' : 'stellar'
  const high = Math.max(r, g, b)
  if (high - Math.min(r, g, b) < 22) return { style }
  const accent =
    '#' +
    [r, g, b]
      .map((v) =>
        Math.round((v / high) * 255)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  return { style, accent }
}

export async function frameAsset(doc: CardDocument, chosen?: FrameStyle, hint = '') {
  const { width, height, layers, title } = doc.project
  const scene = layers.find((l) => l.role === 'background') ?? layers.find((l) => l.role === 'subject')
  const { style, accent } = chosen
    ? { style: chosen, accent: undefined }
    : frameTheme(scene ? await sceneColor(doc.assets[scene.assetId]) : [0, 0, 0], hint + ' ' + title)
  const ctx = canvas(width, height)
  drawFrame(ctx, style, accent)
  const asset: PreparedAsset = {
    blob: await png(ctx),
    width,
    height,
    alpha: 'transparent',
    warnings: [],
    bounds: { x: 0, y: 0, width, height },
  }
  return { style, asset }
}

async function pixels(blob: Blob) {
  if (!blob.size || blob.size > 24 * 1024 * 1024)
    throw new Error('图片为空或超过 24 MiB / Empty image or over 24 MiB')
  const bytes = new Uint8Array(await blob.slice(0, 12).arrayBuffer())
  const header = String.fromCharCode(...bytes)
  const mime = header.startsWith('\x89PNG\r\n\x1a\n')
    ? 'image/png'
    : header.startsWith('\xff\xd8\xff')
      ? 'image/jpeg'
      : header.startsWith('RIFF') && header.slice(8) === 'WEBP'
        ? 'image/webp'
        : ''
  if (!mime) throw new Error('仅支持 PNG、JPEG 或 WebP 图片')
  const source = blob.type === mime ? blob : blob.slice(0, blob.size, mime)
  const bitmap = await createImageBitmap(source)
  try {
    const { width, height } = bitmap
    const ctx = canvas(width, height)
    ctx.drawImage(bitmap, 0, 0)
    return { ctx, width, height, image: ctx.getImageData(0, 0, width, height), blob: source }
  } finally {
    bitmap.close()
  }
}

export async function prepareAssets(blob: Blob): Promise<PreparedAsset> {
  const { image, width, height, blob: source } = await pixels(blob)
  let left = width,
    top = height,
    right = -1,
    bottom = -1,
    translucent = 0
  for (let y = 0, i = 3; y < height; y++) {
    for (let x = 0; x < width; x++, i += 4) {
      const a = image.data[i]
      if (a < 255) translucent++
      if (!a) continue
      if (x < left) left = x
      if (x > right) right = x
      if (y < top) top = y
      bottom = y
    }
  }
  const alpha = right < 0 ? 'empty' : translucent ? 'transparent' : 'opaque'
  const bounds =
    right < 0
      ? { x: 0, y: 0, width: 0, height: 0 }
      : { x: left, y: top, width: right - left + 1, height: bottom - top + 1 }
  const warnings: string[] = []
  if (alpha === 'empty') warnings.push('图片完全透明，请重新选择素材')
  else if (alpha === 'opaque') warnings.push('未检测到透明区域，可作为背景或平面卡使用')
  else {
    if (translucent < width * height * 0.001) warnings.push('透明区域很少，请检查主体是否已抠图')
    if (left < width * 0.025 || top < height * 0.025 || right >= width * 0.975 || bottom >= height * 0.975)
      warnings.push('主体接近画布边缘，倾斜时可能裁切，请检查构图')
  }
  return { blob: source, width, height, alpha, bounds, warnings }
}

async function outline(blob: Blob) {
  const { ctx, image, width, height } = await pixels(blob)
  const src = image.data
  const out = ctx.createImageData(width, height)
  const dst = out.data
  const stride = width * 4
  let hasInk = false
  const radius = Math.max(1, Math.round(Math.min(width, height) / 700))
  const luma = (i: number) =>
    ((src[i] * 0.2126 + src[i + 1] * 0.7152 + src[i + 2] * 0.0722) * src[i + 3]) / 255
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i += 4) {
      const l = x >= radius ? i - radius * 4 : i
      const r = x + radius < width ? i + radius * 4 : i
      const t = y >= radius ? i - stride * radius : i
      const b = y + radius < height ? i + stride * radius : i
      const a = Math.max(Math.abs(src[l + 3] - src[r + 3]), Math.abs(src[t + 3] - src[b + 3]))
      const light = Math.max(Math.abs(luma(l) - luma(r)), Math.abs(luma(t) - luma(b)))
      const strength = Math.max(a, (light - 24) * 0.65)
      if (strength <= 0) continue
      if (strength > 4) hasInk = true
      dst[i] = 192
      dst[i + 1] = 229
      dst[i + 2] = 255
      dst[i + 3] = strength
    }
  }
  ctx.putImageData(out, 0, 0)
  return { blob: await png(ctx), width, height, hasInk }
}

function cachedOutline(blob: Blob) {
  let task = outlines.get(blob)
  if (!task) {
    task = outline(blob).catch((error) => {
      outlines.delete(blob)
      throw error
    })
    outlines.set(blob, task)
  }
  return task
}

function star(c: CanvasRenderingContext2D, x: number, y: number, size: number) {
  c.beginPath()
  for (let i = 0; i < 8; i++) {
    const angle = (i * Math.PI) / 4
    const radius = i % 2 ? size * 0.24 : size
    c.lineTo(x + Math.cos(angle) * radius, y + Math.sin(angle) * radius)
  }
  c.closePath()
  c.fill()
}

const textures = new Map<boolean, { key: string; blob: Blob }>()

async function lettering(p: CardProjectV1, back: boolean) {
  const scale = Math.max(0.5, Math.min(1.6, p.fontScale ?? 1))
  const key = JSON.stringify([
    p.width,
    p.height,
    scale,
    p.lettering,
    !back && p.textPlane,
    !back && p.textOffset,
    ...(back ? [p.backText] : [p.title, p.number, p.rarity]),
  ])
  const cached = textures.get(back)
  if (cached?.key === key) return cached.blob
  const c = canvas(p.width, p.height)
  const { width: w, height: h } = p
  const cx = w / 2
  const wide = w > h
  if (!back) c.translate(0, (p.textOffset ?? 0) * h)
  if (!back && p.textPlane === 'background') {
    // The title is behind the subject. Do not bake the foreground frame or gradient into this plate.
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.shadowColor = 'rgba(0,0,0,.6)'
    c.shadowBlur = 10
    c.fillStyle = '#f5faff'
    c.font = '800 ' + 84 * scale + 'px ' + fonts
    c.fillText(p.title, cx, 76, w - 486)
    c.font = '600 ' + 30 * scale + 'px ' + fonts
    c.textAlign = 'left'
    c.fillText(p.number, 48, 76, 176)
    c.textAlign = 'right'
    c.fillText(p.rarity, w - 48, 76, 176)
    const blob = await png(c)
    textures.set(back, { key, blob })
    return blob
  }
  if (!back) {
    // Keep the type texture transparent outside the glyphs, even when moved across the artwork.
    c.shadowColor = p.lettering === 'orbit' ? 'rgba(255,255,255,.95)' : 'rgba(0,8,24,.95)'
    c.shadowBlur = 7
    c.shadowOffsetY = 2
  }
  if (!back && p.lettering) {
    const dark = p.lettering === 'chrome'
    const ink = dark ? '#eef6ff' : '#183448'
    c.fillStyle = ink
    c.textBaseline = 'middle'
    c.textAlign = 'center'
    c.font = `600 ${32 * scale}px ${fonts}`
    c.fillText(p.title, cx, h - 79, w - 534)
    c.font = `bold ${26 * scale}px Consolas, monospace`
    c.textAlign = 'left'
    c.fillText(p.number, 63, h - 79, 185)
    c.textAlign = 'right'
    c.fillText(p.rarity, w - 63, h - 79, 185)
    const blob = await png(c)
    textures.set(back, { key, blob })
    return blob
  }
  const silver = c.createLinearGradient(0, 0, w, 0)
  silver.addColorStop(0, '#94caff')
  silver.addColorStop(0.48, '#f7fbff')
  silver.addColorStop(0.76, '#fbd7eb')
  silver.addColorStop(1, '#a5d9ff')
  const label = (s: string, x: number, y: number, size: number, max: number, align: CanvasTextAlign) => {
    const value = s.replace(/\s+/g, ' ').trim()
    if (!value) return
    c.textAlign = align
    c.textBaseline = 'middle'
    const weight = size > 45 ? 700 : 600
    const px = size * scale
    c.font = `${weight} ${px}px ${fonts}`
    const fit = Math.min(1, max / Math.max(1, c.measureText(value).width))
    c.font = `${weight} ${px * Math.max(0.55, fit)}px ${fonts}`
    c.fillStyle = silver
    if (!back) {
      c.lineWidth = Math.max(2, px * 0.065)
      c.lineJoin = 'round'
      c.strokeStyle = 'rgba(5,14,32,.62)'
      c.strokeText(value, x, y, max)
    }
    c.fillText(value, x, y, max)
  }
  if (back) {
    const cy = wide ? 440 : 690
    const night = c.createRadialGradient(cx, cy - 20, 0, cx, cy + 10, 930)
    night.addColorStop(0, '#385d87')
    night.addColorStop(0.55, '#152e50')
    night.addColorStop(1, '#080f20')
    c.fillStyle = night
    c.fillRect(0, 0, w, h)
    c.fillStyle = silver
    for (let i = 1; i <= 180; i++) {
      star(c, 55 + ((i * 317) % (w - 113)), 55 + ((i * i * 73) % (h - 155)), i % 13 ? 1.8 : 6)
    }
    c.strokeStyle = silver
    c.lineWidth = 2
    for (let i = 0; i < 5; i++) {
      c.beginPath()
      c.ellipse(cx, cy, wide ? 360 : 430, 144 + i * 24, (i * Math.PI) / 5, 0, Math.PI * 2)
      c.stroke()
    }
    star(c, cx, cy, 128)
    star(c, cx + 230, cy - 319, 23)
    label(p.backText, cx, wide ? 896 : 1275, 58, w - 184, 'center')
    c.beginPath()
    c.roundRect(30, 30, w - 60, h - 60, 35)
    c.stroke()
  } else if (p.title || p.number || p.rarity) {
    label(p.title, 72, h - 229, 82, w - 144, 'left')
    label(p.number, 72, h - 84, 32, 490, 'left')
    label(p.rarity, w - 72, h - 84, 38, 340, 'right')
  }
  const blob = await png(c)
  textures.set(back, { key, blob })
  return blob
}

export async function buildTextAndOutline(doc: CardDocument): Promise<CardDocument> {
  const p = doc.project
  const layers = p.layers.filter((l) => !generated.has(l.id)).map((l) => ({ ...l }))
  const line = layers.find((l) => l.role === 'lineart')
  if (
    line &&
    layers.some((l) => l.role === 'subject') &&
    (layers.some((l) => l.role === 'text' && l.assetId === line.assetId) ||
      !(await hasOutlineInk(doc.assets[line.assetId])))
  ) {
    layers.splice(layers.indexOf(line), 1)
  }
  const ids = new Set(layers.map((l) => l.assetId))
  const assets = Object.fromEntries(Object.entries(doc.assets).filter(([id]) => ids.has(id)))
  const manifest = Object.fromEntries(Object.entries(p.assets).filter(([id]) => ids.has(id)))
  for (const id of generated) {
    if (layers.some((l) => l.assetId === id)) throw new Error('自定义图层占用了自动素材 ID')
  }
  const add = (
    role: 'text' | 'back' | 'lineart',
    blob: Blob,
    width = p.width,
    height = p.height,
    subject?: CardLayer,
  ) => {
    const id = `auto-${role}`
    const old = p.layers.find((l) => l.id === id)
    assets[id] = blob
    manifest[id] = { path: `assets/${id}.png`, mime: 'image/png', width, height }
    const layer: CardLayer = {
      id,
      assetId: id,
      role,
      x: subject?.x ?? 0,
      y: subject?.y ?? 0,
      scale: subject?.scale ?? 1,
      depth: subject?.depth ?? (role === 'back' ? -1 : 1),
      fit: subject?.fit ?? 'contain',
      opacity: old?.opacity ?? 1,
      visible: old?.visible ?? true,
    }
    layers.push(layer)
  }
  const subject = layers.find((l) => l.role === 'subject')
  if (subject && !layers.some((l) => l.role === 'lineart')) {
    const source = assets[subject.assetId]
    if (!source) throw new Error('缺少主体素材')
    const mask = await cachedOutline(source)
    if (mask.hasInk) add('lineart', mask.blob, mask.width, mask.height, subject)
  }
  await document.fonts.ready
  if (!layers.some((l) => l.role === 'text')) add('text', await lettering(p, false))
  if (!layers.some((l) => l.role === 'back')) add('back', await lettering(p, true))
  const sorted = orderedLayers({ layers, textPlane: p.textPlane })
  return { project: { ...p, layers: sorted, assets: manifest, effects: { ...p.effects } }, assets }
}
