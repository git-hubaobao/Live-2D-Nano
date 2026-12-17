import { cleanAndDespillCanvas } from '../engine/partPostProcessor'
import { runCardJob } from '../services/api'
import { buildTextAndOutline, prepareAssets } from './assets'
import { newCard, type PreparedAsset } from './contracts'
import { move, replace, withFrame } from './editor'
import { composite, prepareArtwork, surface } from './render/art'

export const stages = ['artwork', 'subject', 'background', 'back'] as const
export type Stage = (typeof stages)[number]
export type Parts = Partial<Record<Stage, PreparedAsset>>

const briefs = {
  artwork: [
    'Art-direct a NEW premium collectible portrait, not an overlay or a copy of the uploaded picture.',
    'Identify the signature colors, clothing and personality of the character. Build an original atmospheric scene,',
    'a distinctive motif and cinematic lighting around them. Recompose the pose into a single hero portrait.',
    'For photos preserve facial identity, age, proportions and photographic realism. For illustrated characters',
    'preserve their design and drawing style. Keep hair and shoulders clear of the sides with a clean silhouette.',
    'Keep all scenery behind the hero, with quiet space at the top 10% and bottom 16% for separate typography.',
    'Do not reproduce overlaid text, signatures, logos, frames or borders from the reference.',
  ].join(' '),
  subject:
    'Isolate the exact foreground portrait from this newly composed card. Keep every accessory and the full original canvas.',
  background:
    'Reconstruct the exact empty scene of this card, continuing its motifs and lighting behind the removed figure. No duplicate silhouettes.',
  back: 'Use the same visual language as this front illustration. Render just the patterned reverse.',
}

export function encode(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(reader.error)
    reader.onload = () => resolve(String(reader.result))
    reader.readAsDataURL(blob)
  })
}

// Some providers return a solid matte instead of the requested alpha channel.
// Only remove a connected, uniform border. Reject opaque or nearly empty cutouts.
async function cutout(asset: PreparedAsset) {
  const canvas = document.createElement('canvas')
  canvas.width = asset.width
  canvas.height = asset.height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  const bitmap = await createImageBitmap(asset.blob)
  ctx.drawImage(bitmap, 0, 0)
  bitmap.close()
  if (asset.alpha === 'opaque') cleanAndDespillCanvas(canvas)
  const pixels = ctx.getImageData(0, 0, asset.width, asset.height).data
  let clear = 0,
    solid = 0
  for (let i = 3; i < pixels.length; i += 4) {
    if (pixels[i] < 24) clear++
    if (pixels[i] > 180) solid++
  }
  if (Math.min(clear, solid) < asset.width * asset.height * 0.035)
    throw Error('人物未有效分离，请检查模型是否支持透明抠图 / Invalid cutout')
  if (asset.alpha !== 'opaque') return asset
  const png = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(Error('无法保存抠图 / Cutout encoding failed'))),
      'image/png',
    ),
  )
  return prepareAssets(png)
}

export async function generatePart(
  stage: Stage,
  reference: Blob,
  prompt: string,
  imageSize: '1K' | '2K',
  signal: AbortSignal,
) {
  const result = await runCardJob(
    {
      jobId: crypto.randomUUID(),
      operation: stage,
      sourceImage: await encode(reference),
      imageSize,
      aspectRatio: '2:3',
      prompt: (briefs[stage] + (stage === 'artwork' ? ' ' + prompt.trim() : '')).trim(),
    },
    signal,
  )
  let failure: unknown = Error('没有可用图片 / No usable image')
  for (const image of result.images) {
    signal.throwIfAborted()
    try {
      const asset = await prepareAssets(await (await fetch(image.dataUrl)).blob())
      if (Math.abs(asset.width / asset.height - 2 / 3) > 0.04)
        throw Error('模型返回的画幅偏离 2:3，无法可靠对齐 / Unexpected aspect ratio')
      if (stage === 'subject') return await cutout(asset)
      if (asset.alpha !== 'opaque') throw Error('卡面、背景和卡背须完整覆盖画布 / Opaque image required')
      return asset
    } catch (error) {
      failure = error
    }
  }
  throw failure
}

export async function assembleCard(parts: Parts, title: string, prompt = '') {
  if (!parts.artwork || !parts.subject || !parts.background || !parts.back)
    throw Error('缺少素材 / Missing layer')
  let card = newCard()
  card.project.title = title
  card.project.backText = title
  for (const role of ['background', 'subject', 'back'] as const) {
    card = replace(card, role, parts[role]!)
    const layer = card.project.layers.find((l) => l.role === role)!
    // The extraction uses the entire artboard. Preserve its framing instead of re-centering by alpha bounds.
    card = move(card, layer.id, { x: 0, y: 0, scale: 1, fit: 'cover' })
  }
  const assembled = await buildTextAndOutline(await withFrame(card, undefined, prompt))
  const art = await prepareArtwork(assembled.project, assembled.assets, 576, undefined, () => true)
  const canvas = surface(192, 288)
  composite(canvas, art, false, 1, true)
  const preview = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(Error('缩略图生成失败 / Thumbnail failed'))),
      'image/webp',
      0.9,
    ),
  )
  return { card: assembled, preview }
}
