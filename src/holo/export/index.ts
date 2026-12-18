import JSZip from 'jszip'
import type { AssetMap, CardDocument, CardProjectV1 } from '../contracts'
import { layerRoles, validSignatureFields } from '../contracts'

const MiB = 1024 * 1024
const MAX_TOTAL = 96 * MiB
const MAX_IMAGE = 24 * MiB
const MAX_JSON = 256 * 1024
const MAX_ASSETS = 32
const MAX_PIXELS = 16_777_216
const MAX_ALL_PIXELS = 64 * 1024 * 1024
const extensions: Record<string, string[]> = {
  'image/png': ['png'],
  'image/jpeg': ['jpg', 'jpeg'],
  'image/webp': ['webp'],
}
const decoder = new TextDecoder('utf-8', { fatal: true })

function check(value: unknown, message = '卡片工程格式无效或超出安全限制'): asserts value {
  if (!value) throw new Error(message)
}

function object(value: unknown): asserts value is Record<string, unknown> {
  check(value && typeof value === 'object' && !Array.isArray(value))
}

function fields(value: unknown, keys: string) {
  object(value)
  const allowed = keys.split(' ')
  check(
    Object.keys(value).every((key) => allowed.includes(key)),
    '工程包含未知字段',
  )
}

function identifier(value: unknown): asserts value is string {
  check(
    typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value) && !(value in Object.prototype),
    '无效的卡片或图层标识',
  )
}

function range(value: number, min: number, max: number) {
  check(Number.isFinite(value) && value >= min && value <= max)
}

function dimensions(width: number, height: number) {
  check(
    Number.isInteger(width) &&
      Number.isInteger(height) &&
      width > 0 &&
      height > 0 &&
      width <= 8192 &&
      height <= 8192 &&
      width * height <= MAX_PIXELS,
    '图片尺寸超出限制',
  )
}

function validate(project: CardProjectV1) {
  fields(
    project,
    'schemaVersion id revision updatedAt mode width height title number rarity backText fontScale lettering textPlane textOffset layers effects assets',
  )
  check(project.schemaVersion === 1 && project.mode === 'holographic', '不支持此卡片工程版本')
  identifier(project.id)
  for (const n of [project.revision, project.updatedAt]) check(Number.isSafeInteger(n) && n >= 0)
  dimensions(project.width, project.height)
  check(
    (project.width === 1024 && project.height === 1536) ||
      (project.width === 1536 && project.height === 1024),
    '不支持的卡片尺寸',
  )
  for (const s of [project.title, project.number, project.rarity, project.backText]) {
    check(typeof s === 'string' && s.length <= 4096)
  }
  if (project.fontScale !== undefined) range(project.fontScale, 0.05, 10)
  if (project.textPlane !== undefined) check(['foreground', 'background'].includes(project.textPlane))
  if (project.textOffset !== undefined) range(project.textOffset, -1, 1)
  if (project.lettering !== undefined) check(project.lettering === 'chrome' || project.lettering === 'orbit')
  const effectKeys = 'foil sparkle outline parallax bloom'
  fields(project.effects, effectKeys)
  for (const key of effectKeys.split(' ')) range(project.effects[key as keyof CardProjectV1['effects']], 0, 1)
  object(project.assets)
  const entries = Object.entries(project.assets)
  check(entries.length > 0 && entries.length <= MAX_ASSETS)
  const paths = new Set<string>()
  let pixels = 0
  for (const [id, asset] of entries) {
    identifier(id)
    fields(asset, 'path mime width height')
    dimensions(asset.width, asset.height)
    pixels += asset.width * asset.height
    check(pixels <= MAX_ALL_PIXELS, '工程图片总像素超出限制')
    check(
      typeof asset.path === 'string' &&
        /^assets\/[a-zA-Z0-9_-]{1,160}\.(png|jpg|jpeg|webp)$/i.test(asset.path) &&
        asset.path.startsWith('assets/') &&
        typeof asset.mime === 'string' &&
        Object.hasOwn(extensions, asset.mime) &&
        extensions[asset.mime].includes(asset.path.split('.').pop()!.toLowerCase()),
      '素材路径或格式无效',
    )
    const path = asset.path.toLowerCase()
    check(!paths.has(path), '素材路径重复')
    paths.add(path)
  }
  check(Array.isArray(project.layers) && project.layers.length > 0 && project.layers.length <= 64)
  const ids = new Set<string>()
  const seen = new Set<string>()
  for (const layer of project.layers) {
    fields(layer, 'id role assetId x y scale depth opacity visible fit frameStyle rotation signatureColor signatureText')
    identifier(layer.id)
    identifier(layer.assetId)
    check(!ids.has(layer.id) && Object.hasOwn(project.assets, layer.assetId), '图层重复或缺少素材')
    ids.add(layer.id)
    check(layerRoles.includes(layer.role) && typeof layer.visible === 'boolean')
    check(validSignatureFields(layer), '签名参数无效 / Invalid signature settings')
    if (layer.frameStyle !== undefined)
      check(layer.role === 'frame' && ['chrome', 'orbit', 'stellar', 'sunset'].includes(layer.frameStyle))
    check(!seen.has(layer.role), '图层角色重复')
    seen.add(layer.role)
    if (layer.id.startsWith('auto-') || layer.assetId.startsWith('auto-')) {
      check(
        ['text', 'back', 'lineart'].includes(layer.role) &&
          layer.id === 'auto-' + layer.role &&
          layer.assetId === layer.id,
      )
    }
    check(layer.fit === undefined || layer.fit === 'cover' || layer.fit === 'contain')
    range(layer.x, -16, 16)
    range(layer.y, -16, 16)
    range(layer.scale, 0.001, 100)
    range(layer.depth, -1, 1)
    range(layer.opacity, 0, 1)
  }
}

function headerSize(data: ArrayBuffer, mime: string): [number, number] {
  const v = new DataView(data)
  const u8 = (i: number) => v.getUint8(i)
  const le = (i: number) => v.getUint16(i, true)
  if (mime === 'image/png') {
    check(
      v.getUint32(0) === 0x89504e47 &&
        v.getUint32(4) === 0x0d0a1a0a &&
        v.getUint32(8) === 13 &&
        v.getUint32(12) === 0x49484452,
    )
    return [v.getUint32(16), v.getUint32(20)]
  }
  if (mime === 'image/webp') {
    check(
      v.getUint32(0) === 0x52494646 &&
        v.getUint32(8) === 0x57454250 &&
        v.getUint32(4, true) + 8 === data.byteLength,
    )
    const kind = v.getUint32(12)
    if (kind === 0x56503858) {
      check(!(u8(20) & 2), '不支持动态 WebP')
      return [1 + le(24) + u8(26) * 65536, 1 + le(27) + u8(29) * 65536]
    }
    if (kind === 0x5650384c) {
      check(u8(20) === 0x2f)
      const bits = v.getUint32(21, true)
      return [1 + (bits & 16383), 1 + ((bits >>> 14) & 16383)]
    }
    check(kind === 0x56503820 && le(23) === 0x019d && u8(25) === 0x2a)
    return [le(26) & 16383, le(28) & 16383]
  }
  check(mime === 'image/jpeg' && v.getUint16(0) === 0xffd8)
  let p = 2
  while (p < data.byteLength) {
    check(u8(p++) === 255)
    while (u8(p) === 255) p++
    const marker = u8(p++)
    const size = v.getUint16(p)
    check(size >= 2 && p + size <= data.byteLength && marker !== 0xda)
    if ([0xc0, 0xc1, 0xc2].includes(marker)) return [v.getUint16(p + 5), v.getUint16(p + 3)]
    p += size
  }
  throw new Error('JPEG 数据无效')
}

async function imageBytes(blob: Blob, meta?: CardProjectV1['assets'][string]) {
  check(blob instanceof Blob && blob.size > 0 && blob.size <= MAX_IMAGE, '缺少图片或图片过大')
  check(Object.hasOwn(extensions, blob.type) && (!meta || meta.mime === blob.type), '图片类型不匹配')
  const data = await blob.arrayBuffer()
  const [w, h] = headerSize(data, blob.type)
  dimensions(w, h)
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(blob)
    try {
      dimensions(bitmap.width, bitmap.height)
      check(!meta || (bitmap.width === meta.width && bitmap.height === meta.height), '素材尺寸不匹配')
    } finally {
      bitmap.close()
    }
  } else {
    check(!meta || (w === meta.width && h === meta.height), '素材尺寸不匹配')
  }
  return data
}

// The project format uses STORE for already compressed rasters. Check both
// directory and local records before JSZip can normalize names or read data.
function inspectZip(data: ArrayBuffer) {
  const v = new DataView(data)
  const u16 = (i: number) => v.getUint16(i, true)
  const u32 = (i: number) => v.getUint32(i, true)
  const end = data.byteLength - 22
  check(end >= 0 && u32(end) === 0x06054b50 && !u32(end + 4) && !u16(end + 20))
  const count = u16(end + 10)
  let p = u32(end + 16)
  check(count >= 3 && count <= MAX_ASSETS + 3 && count === u16(end + 8) && p + u32(end + 12) === end)
  const start = p
  const names = new Set<string>()
  let offset = 0
  for (let i = 0; i < count; i++) {
    check(p + 46 <= end && u32(p) === 0x02014b50)
    const n = u16(p + 28)
    const size = u32(p + 24)
    check(
      n > 0 &&
        n <= 180 &&
        p + 46 + n <= end &&
        !u16(p + 30) &&
        !u16(p + 32) &&
        !u16(p + 34) &&
        !(u16(p + 8) & ~0x800) &&
        !u16(p + 10) &&
        size === u32(p + 20) &&
        u32(p + 42) === offset &&
        u32(p + 38) >>> 28 !== 10,
      '不支持此 ZIP 结构或压缩方式',
    )
    const name = decoder.decode(new Uint8Array(data, p + 46, n))
    check(
      name.length === n &&
        !names.has(name) &&
        /^(card\.json|preview\.(png|jpg|webp)|assets\/(?:[a-zA-Z0-9_-]{1,160}\.(?:png|jpg|jpeg|webp))?)$/i.test(
          name,
        ) &&
        (name === 'assets/' ? size === 0 : size > 0 && size <= (name === 'card.json' ? MAX_JSON : MAX_IMAGE)),
    )
    names.add(name)
    check(
      offset + 30 + n + size <= start &&
        u32(offset) === 0x04034b50 &&
        u16(offset + 6) === u16(p + 8) &&
        !u16(offset + 8) &&
        u32(offset + 14) === u32(p + 16) &&
        u32(offset + 18) === size &&
        u32(offset + 22) === size &&
        u16(offset + 26) === n &&
        !u16(offset + 28) &&
        decoder.decode(new Uint8Array(data, offset + 30, n)) === name,
    )
    offset += 30 + n + size
    p += 46 + n
  }
  check(offset === start && p === end && names.has('card.json'))
  return names
}

export async function exportProject(doc: CardDocument, preview: Blob): Promise<Blob> {
  const project = structuredClone(doc.project)
  const assets = { ...doc.assets }
  validate(project)
  const zip = new JSZip()
  const json = new TextEncoder().encode(JSON.stringify(project))
  check(json.length <= MAX_JSON)
  zip.file('card.json', json)
  const cover = await imageBytes(preview)
  zip.file(`preview.${extensions[preview.type][0]}`, cover)
  let total = json.length + cover.byteLength
  for (const [id, meta] of Object.entries(project.assets)) {
    const bytes = await imageBytes(assets[id], meta)
    total += bytes.byteLength
    check(total <= MAX_TOTAL)
    zip.file(meta.path, bytes, { createFolders: false })
  }
  const data = await zip.generateAsync({ type: 'arraybuffer', compression: 'STORE' })
  check(data.byteLength <= MAX_TOTAL)
  inspectZip(data)
  return new Blob([data], { type: 'application/zip' })
}

export async function importProject(file: Blob): Promise<CardDocument> {
  check(file.size > 0 && file.size <= MAX_TOTAL, '工程文件过大或为空')
  const data = await file.arrayBuffer()
  const names = inspectZip(data)
  const zip = await JSZip.loadAsync(data, { checkCRC32: true })
  const read = async (path: string) => {
    const entry = zip.file(path)
    check(entry && names.delete(path), '缺少工程文件')
    return entry.async('arraybuffer')
  }
  const project: CardProjectV1 = JSON.parse(decoder.decode(await read('card.json')))
  validate(project)
  const assets: AssetMap = {}
  for (const [id, meta] of Object.entries(project.assets)) {
    const blob = new Blob([await read(meta.path)], { type: meta.mime })
    await imageBytes(blob, meta)
    assets[id] = blob
  }
  names.delete('assets/')
  const [preview] = names
  check(names.size === 1 && /^preview\.(png|jpg|webp)$/.test(preview))
  await imageBytes(
    new Blob([await read(preview)], { type: `image/${preview.slice(8).replace('jpg', 'jpeg')}` }),
  )
  return { project: { ...project, id: crypto.randomUUID(), revision: 0, updatedAt: Date.now() }, assets }
}

async function resource(name: string) {
  const response = await fetch(`/${name}`, { redirect: 'error', mode: 'same-origin' })
  check(response.ok, '离线播放器资源不可用')
  const text = await response.text()
  check(text.trim() && !/^\s*</.test(text), '离线播放器资源无效')
  return text
}

// Re-encode visible pixels so the shared file never includes photo metadata or original file attachments.
async function playerRaster(blob: Blob, meta: CardProjectV1['assets'][string]) {
  if (typeof document === 'undefined') return imageBytes(blob, meta)
  const bitmap = await createImageBitmap(blob)
  const c = document.createElement('canvas')
  try {
    const scale = Math.min(1, 3072 / Math.max(bitmap.width, bitmap.height))
    meta.width = c.width = Math.max(1, Math.round(bitmap.width * scale))
    meta.height = c.height = Math.max(1, Math.round(bitmap.height * scale))
    const ctx = c.getContext('2d')!
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(bitmap, 0, 0, c.width, c.height)
    meta.mime = 'image/png'
    meta.path = meta.path.replace(/\.[^.]+$/, '.png')
    const image = await new Promise<Blob>((resolve, reject) =>
      c.toBlob((b) => (b ? resolve(b) : reject(Error('PNG encoding failed')))),
    )
    return image.arrayBuffer()
  } finally {
    bitmap.close()
    c.width = c.height = 1
  }
}

export async function exportHtml(doc: CardDocument, english = false): Promise<Blob> {
  const project = structuredClone(doc.project)
  const source = { ...doc.assets }
  validate(project)
  const [script, license] = await Promise.all([resource('holo-player.js'), resource('holo-license.txt')])
  const assets: Record<string, string> = {}
  project.layers = project.layers.filter((layer) => layer.visible && layer.opacity > 0)
  if (!project.layers.some((layer) => layer.role === 'subject')) {
    project.layers = project.layers.filter((layer) => layer.id !== 'auto-lineart')
  }
  const used = new Set(project.layers.map((layer) => layer.assetId))
  let total = 0
  for (const [id, meta] of Object.entries(project.assets)) {
    if (!used.has(id)) {
      delete project.assets[id]
      continue
    }
    const bytes = new Uint8Array(await playerRaster(source[id], meta))
    total += bytes.length
    check(total <= MAX_TOTAL)
    let binary = ''
    for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768))
    assets[id] = `data:${meta.mime};base64,${btoa(binary)}`
  }
  const escape = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  const json = JSON.stringify({ project, assets }).replaceAll('<', '\\u003c')
  return new Blob(
    [
      `<!doctype html><html lang="${english ? 'en' : 'zh-CN'}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; connect-src data: blob:; base-uri 'none'">
<title>${escape(project.title)}</title><style>html,body,#holo-root{width:100%;height:100%;margin:0;overflow:hidden}body{background:#101527;color:#eef5ff;font-family:system-ui,sans-serif}canvas{touch-action:none}</style></head>
<body><div id="holo-root"></div><pre hidden id="holo-license">${escape(license)}</pre>
<script type="application/json" id="holo-data">${json}</script>
<script>${script.replace(/<\/script/gi, (match) => '<\\/' + match.slice(2))}</script></body></html>`,
    ],
    { type: 'text/html;charset=utf-8' },
  )
}
