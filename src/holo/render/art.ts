import { orderedLayers, type AssetMap, type CardLayer, type CardProjectV1 } from '../contracts'
import { bevel, cameraFrame, corner, placeLayer, unit } from './layout'
import type { Placement, RasterInfo } from './layout'

export type Raster = RasterInfo & {
  canvas: HTMLCanvasElement
  limit: number
}
export type Print = { layer: CardLayer; raster: Raster; rect: Placement }
export type Artwork = {
  project: CardProjectV1
  assets: AssetMap
  images: Map<Blob, Raster>
  prints: Print[]
}

export function surface(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvas
}

export function context2d(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas 2D is unavailable')
  return ctx
}

function inspect(canvas: HTMLCanvasElement) {
  const scale = Math.min(1, 384 / Math.max(canvas.width, canvas.height))
  const w = Math.max(1, Math.round(canvas.width * scale))
  const h = Math.max(1, Math.round(canvas.height * scale))
  const sample = surface(w, h)
  const ctx = context2d(sample)
  ctx.drawImage(canvas, 0, 0, w, h)
  const data = ctx.getImageData(0, 0, w, h).data
  let left = w,
    top = h,
    right = -1,
    bottom = -1
  let transparent = false
  for (let i = 3, pixel = 0; i < data.length; i += 4, pixel++) {
    const a = data[i]
    if (a < 248) transparent = true
    if (a < 8) continue
    const x = pixel % w
    const y = Math.floor(pixel / w)
    left = Math.min(left, x)
    top = Math.min(top, y)
    right = Math.max(right, x)
    bottom = Math.max(bottom, y)
  }
  sample.width = sample.height = 1
  const bounds =
    right < left
      ? { x: 0, y: 0, width: 0, height: 0 }
      : { x: left / w, y: top / h, width: (right + 1 - left) / w, height: (bottom + 1 - top) / h }
  return { transparent, bounds }
}

async function decode(blob: Blob, limit: number): Promise<Raster> {
  if (blob.type && !/^image\/(?:png|jpeg|webp)$/i.test(blob.type)) {
    throw new Error('Unsupported card image type')
  }
  const bitmap = await createImageBitmap(blob, { premultiplyAlpha: 'premultiply' })
  try {
    const { width, height } = bitmap
    if (!width || !height) throw new Error('Empty card image')
    const scale = Math.min(1, limit / Math.max(width, height))
    const canvas = surface(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)))
    const ctx = context2d(canvas)
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    return { canvas, width, height, limit, ...inspect(canvas) }
  } finally {
    bitmap.close()
  }
}

export function registerPrints(project: CardProjectV1, lookup: (id: string) => Raster): Print[] {
  const subject = project.layers.find(
    (layer) => layer.role === 'subject' && layer.visible && layer.opacity > 0,
  )
  const registration = subject && placeLayer(project, subject, lookup(subject.assetId))
  const prints: Print[] = []
  for (const layer of orderedLayers(project)) {
    if (!layer.visible || layer.opacity <= 0) continue
    if (layer.role === 'lineart' && layer.id === 'auto-lineart' && !subject) continue
    const raster = lookup(layer.assetId)
    const rect =
      (layer === subject || layer.role === 'lineart') && registration
        ? registration
        : placeLayer(project, layer, raster)
    if (layer.role === 'text' && layer.id !== 'auto-text') rect.y += project.textOffset ?? 0
    if (layer.role === 'text' && project.textPlane === 'background') {
      const background = prints.find((p) => p.layer.role === 'background')
      if (background) {
        rect.dx = background.rect.dx
        rect.dy = background.rect.dy
      }
    }
    prints.push({ layer, raster, rect })
  }
  return prints
}

export async function prepareArtwork(
  project: CardProjectV1,
  assets: AssetMap,
  limit: number,
  previous: Artwork | undefined,
  active: () => boolean,
): Promise<Artwork> {
  if (
    project.schemaVersion !== 1 ||
    project.mode !== 'holographic' ||
    !Number.isFinite(project.width) ||
    !Number.isFinite(project.height) ||
    project.width < 1 ||
    project.height < 1
  )
    throw new Error('Invalid card dimensions or schema')
  const images = new Map<Blob, Raster>()
  const sources: AssetMap = Object.create(null)
  for (const layer of project.layers) {
    if (!layer.visible) continue
    const id = layer.assetId
    const blob = Object.hasOwn(assets, id) ? assets[id] : undefined
    if (!(blob instanceof Blob)) throw new Error(`Missing card image: ${id}`)
    sources[id] = blob
    if (images.has(blob)) continue
    const cached = previous?.images.get(blob)
    const reusable =
      cached && (cached.limit >= limit || Math.max(cached.width, cached.height) <= cached.limit)
    const raster = reusable ? cached : await decode(blob, limit)
    if (!active()) throw new DOMException('Card load superseded', 'AbortError')
    images.set(blob, raster)
  }
  const prints = registerPrints(project, (id) => images.get(sources[id])!)
  return { project, assets: sources, images, prints }
}

// Static recovery uses the same placement and selected face as WebGL.
export function composite(
  canvas: HTMLCanvasElement,
  art: Artwork,
  back: boolean,
  zoom: number,
  exporting: boolean,
) {
  const ctx = context2d(canvas)
  const { width: w, height: h } = canvas
  const aspect = art.project.width / art.project.height
  const frame = cameraFrame(aspect, w / h, zoom, exporting)
  const size = h / frame.height
  const width = aspect * size
  ctx.clearRect(0, 0, w, h)
  ctx.save()
  try {
    ctx.imageSmoothingQuality = 'high'
    ctx.translate((w - width) / 2, (h - size) / 2)
    const b = bevel * size
    ctx.fillStyle = '#becbe8'
    ctx.beginPath()
    ctx.roundRect(-b, -b, width + 2 * b, size + 2 * b, (corner + bevel) * size)
    ctx.fill()
    ctx.beginPath()
    ctx.roundRect(0, 0, width, size, corner * size)
    ctx.clip()
    ctx.fillStyle = back ? '#172237' : '#202b49'
    ctx.fillRect(0, 0, width, size)
    for (const { layer, raster, rect } of art.prints) {
      if ((layer.role === 'back') !== back) continue
      ctx.globalCompositeOperation = 'source-over'
      ctx.globalAlpha = unit(layer.opacity)
      if (layer.role === 'lineart') {
        ctx.globalAlpha *= unit(art.project.effects.outline) * 0.6
        ctx.globalCompositeOperation = raster.transparent ? 'screen' : 'multiply'
      }
      ctx.drawImage(raster.canvas, rect.x * width, rect.y * size, rect.width * width, rect.height * size)
    }
  } finally {
    ctx.restore()
  }
}
