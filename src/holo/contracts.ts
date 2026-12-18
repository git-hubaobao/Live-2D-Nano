import type { FrameStyle } from './assets/frameArt'

export const layerRoles = ['back', 'background', 'middle', 'frame', 'subject', 'lineart', 'text', 'signature'] as const
export const signatureColors = ['gold', 'silver', 'black'] as const
export type SignatureColor = (typeof signatureColors)[number]
export type LayerRole = (typeof layerRoles)[number]
export type CardLayer = {
  id: string
  role: LayerRole
  assetId: string
  x: number
  y: number
  scale: number
  depth: number
  opacity: number
  visible: boolean
  fit?: 'contain' | 'cover'
  frameStyle?: FrameStyle
  signatureText?: string
  signatureColor?: SignatureColor
  rotation?: number
}
export type CardProjectV1 = {
  schemaVersion: 1
  id: string
  revision: number
  updatedAt: number
  mode: 'holographic'
  width: number
  height: number
  title: string
  number: string
  rarity: string
  backText: string
  fontScale?: number
  textPlane?: 'foreground' | 'background'
  textOffset?: number
  lettering?: 'chrome' | 'orbit'
  layers: CardLayer[]
  effects: { foil: number; sparkle: number; outline: number; parallax: number; bloom: number }
  assets: Record<string, { path: string; mime: string; width: number; height: number }>
}
// Signed projects carry the original ink mask and its editable appearance separately.
export function validSignatureFields(layer: CardLayer) {
  const { rotation, signatureColor, signatureText } = layer
  if (layer.role !== 'signature')
    return rotation === undefined && signatureColor === undefined && signatureText === undefined
  return (
    (rotation === undefined || (Number.isFinite(rotation) && Math.abs(rotation) <= 180)) &&
    (signatureColor === undefined || signatureColors.includes(signatureColor)) &&
    (signatureText === undefined || (typeof signatureText === 'string' && signatureText.length <= 4096))
  )
}
// The reverse is painted on its own face. Front layers follow painter's order.
export function orderedLayers(p: Pick<CardProjectV1, 'layers' | 'textPlane'>): CardLayer[] {
  const rank = ({ role }: CardLayer) =>
    role === 'text' && p.textPlane === 'background'
      ? layerRoles.indexOf('background') + 0.5
      : layerRoles.indexOf(role)
  return [...p.layers].sort((a, b) => rank(a) - rank(b))
}
export type AssetMap = Record<string, Blob>
export type CardDocument = { project: CardProjectV1; assets: AssetMap }
export type CardView = { yaw: number; pitch: number; zoom: number; auto: boolean; expanded?: boolean } // degrees, zoom 1 = fit
export type CardRendererOptions = {
  lowPower?: boolean
  onViewChange?: (view: CardView) => void
  onStatus?: (status: 'webgl' | 'fallback' | 'lost', message?: string) => void
}
export interface CardRenderer {
  setProject(project: CardProjectV1, assets: AssetMap): Promise<void>
  setView(view: Partial<CardView>): void
  resize(width: number, height: number, dpr?: number): void
  renderPng(side?: 'front' | 'back', scale?: number): Promise<Blob>
  dispose(): void
  stats(): Record<string, number | string>
}
// A implements CardRenderer, C implements the following signatures in each index.ts.
// assets: prepareAssets(blob:Blob):Promise<PreparedAsset>
// buildTextAndOutline(doc:CardDocument):Promise<CardDocument> returns new doc with text, back and generated outline unless custom lineart/back supplied.
// Generated layer IDs 'auto-text','auto-back','auto-lineart'. C cache by subject Blob. UI stores built docs.
// storage: saveDraft(doc:CardDocument),loadDraft():Promise<CardDocument|null> (one active draft)
// saveCard(doc:CardDocument,thumbnail:Blob),loadCard(id:string):Promise<CardDocument|null>,listCards():Promise<CardMeta[]>,deleteCard(id:string)
// export: exportProject(doc:CardDocument,preview:Blob),exportHtml(doc:CardDocument) return Promise<Blob>, importProject(file:Blob):Promise<CardDocument>
export type PreparedAsset = {
  blob: Blob
  width: number
  height: number
  alpha: 'opaque' | 'transparent' | 'empty'
  bounds: { x: number; y: number; width: number; height: number }
  warnings: string[]
}
export type CardMeta = { id: string; title: string; updatedAt: number; thumbnail: Blob; landscape: boolean }
export type CardJobInput = {
  operation: 'artwork' | 'split' | 'background' | 'subject' | 'back'
  jobId: string
  prompt?: string
  sourceImage?: string // data URL
  styleImage?: string
  logoImage?: string
  aspectRatio?: '2:3'
  imageSize?: '1K' | '2K'
}
export type CardJobResult = {
  jobId: string
  model: string
  images: { index: number; mime: string; dataUrl: string; role: LayerRole | 'artwork' }[]
  warnings: string[]
}
export function newCard(): CardDocument {
  return {
    project: {
      schemaVersion: 1,
      id: crypto.randomUUID(),
      revision: 0,
      updatedAt: Date.now(),
      mode: 'holographic',
      width: 1024,
      height: 1536,
      title: '胡爆爆',
      number: 'No.001',
      rarity: 'SSR',
      backText: 'PhotoCut',
      layers: [],
      effects: { foil: 0.48, sparkle: 0.35, outline: 0.55, parallax: 0.62, bloom: 0.23 },
      assets: {},
    },
    assets: {},
  }
}
