import type { CardLayer, CardProjectV1, CardView } from '../contracts'

export type Bounds = { x: number; y: number; width: number; height: number }
export type RasterInfo = {
  width: number
  height: number
  bounds: Bounds
  transparent: boolean
}
export type Placement = {
  x: number
  y: number
  width: number
  height: number
  dx: number
  dy: number
}

export const initialView = (): CardView => ({ yaw: 0, pitch: 0, zoom: 1, auto: false })
export const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n))
export const unit = (n: number) => (Number.isFinite(n) ? clamp(n, 0, 1) : 0)
export const radians = (degrees: number) => (degrees * Math.PI) / 180
export const bevel = 0.004
export const thickness = 0.014
export const corner = 0.034

export function changeView(current: CardView, patch: Partial<CardView>): CardView {
  const yaw = Number.isFinite(patch.yaw) ? patch.yaw! : current.yaw
  const pitch = Number.isFinite(patch.pitch) ? patch.pitch! : current.pitch
  const zoom = Number.isFinite(patch.zoom) ? patch.zoom! : current.zoom
  const manual = patch.yaw !== undefined || patch.pitch !== undefined || patch.zoom !== undefined
  return {
    yaw: (((yaw % 360) + 540) % 360) - 180,
    pitch: clamp(pitch, -55, 55),
    zoom: clamp(zoom, 0.5, 3),
    auto: patch.auto ?? (manual ? false : current.auto),
  }
}

export function localView(view: CardView) {
  const x = radians(view.pitch)
  const y = radians(view.yaw)
  return {
    x: -Math.sin(y) * Math.cos(x),
    y: Math.sin(x),
    z: Math.cos(y) * Math.cos(x),
  }
}

export function flippedView(view: CardView): CardView {
  return { yaw: localView(view).z < 0 ? 0 : 180, pitch: 0, zoom: view.zoom, auto: false }
}

// The frontmost sheet has the largest local Z. A negative yaw projects it
// furthest left without reversing UVs or the folded card's compositing order.
export function expandedView(view: CardView = { ...initialView(), yaw: -49, pitch: -13 }): CardView {
  return { ...view, yaw: clamp(view.yaw, -78, -15), auto: false, expanded: true }
}

// Leave a little daylight between adjacent rims at the initial angle.
export const stackGap = (aspect: number) => aspect * 0.92

// Fit the projected bounds of the complete stack, including its tilted top edge.
export function stackFrame(aspect: number, viewport: number, depth: number, view: CardView) {
  const yaw = radians(view.yaw),
    pitch = radians(view.pitch)
  const c = Math.abs(Math.cos(yaw)),
    s = Math.abs(Math.sin(yaw))
  const w = aspect + 2 * bevel,
    z = depth + thickness
  const projectedWidth = c * w + s * z
  const projectedHeight =
    Math.abs(Math.cos(pitch)) * (1 + 2 * bevel) + Math.abs(Math.sin(pitch)) * (s * w + c * z)
  const height = (1.105 * Math.max(projectedHeight, projectedWidth / viewport)) / view.zoom
  return { width: height * viewport, height }
}

export function cameraFrame(aspect: number, viewport: number, zoom: number, exporting: boolean) {
  const padding = exporting ? 1 : 1.105
  const height = (Math.max(1 + 2 * bevel, (aspect + 2 * bevel) / viewport) * padding) / zoom
  return { width: height * viewport, height }
}

export function exportSize(project: CardProjectV1, scale: number, maxSide: number) {
  if (!Number.isFinite(scale) || scale <= 0) throw new Error('Invalid PNG scale')
  const width = Math.round(project.width * scale)
  const height = Math.round(project.height * scale)
  if (width < 1 || height < 1 || Math.max(width, height) > maxSide || width * height > 33554432) {
    throw new Error('PNG dimensions exceed the available rendering limits')
  }
  return { width, height }
}

// Coordinates are fractions of the card, measured from its top left.
// The maximum displacement is shared by the fit calculation and the shader.
export function placeLayer(project: CardProjectV1, layer: CardLayer, image: RasterInfo): Placement {
  const aspect = project.width / project.height
  if (layer.role === 'signature') {
    // Size is a fraction of the face width. Rotation is around this print's center.
    const width = Math.max(0.0001, layer.scale)
    const height = width * aspect * (image.height / image.width)
    return { x: 0.5 + layer.x - width / 2, y: 0.5 + layer.y - height / 2, width, height, dx: 0, dy: 0 }
  }
  const fit = layer.fit ?? (layer.role === 'background' || layer.role === 'back' ? 'cover' : 'contain')
  const ratio = image.width / image.height / aspect
  const fixed = layer.role === 'text' || layer.role === 'back'
  const depth = fixed ? 0 : clamp(layer.depth, -1, 1) * unit(project.effects.parallax)
  const dx = depth * 0.042
  const dy = depth * 0.028
  let width = fit === 'cover' ? Math.max(1, ratio) : Math.min(1, ratio)
  let height = width / ratio
  let margin = 1
  if (fit === 'cover') {
    margin = Math.max(1, (1 + 2 * Math.abs(dx)) / width, (1 + 2 * Math.abs(dy)) / height)
  } else if (layer.role === 'subject' && image.transparent) {
    const b = image.bounds
    const extentX = Math.max(0.001, 0.5 - b.x, b.x + b.width - 0.5)
    const extentY = Math.max(0.001, 0.5 - b.y, b.y + b.height - 0.5)
    margin = Math.min(
      1,
      (0.492 - Math.abs(dx)) / (width * extentX),
      (0.492 - Math.abs(dy)) / (height * extentY),
    )
  }
  const scale = Math.max(0.0001, layer.scale) * margin
  width *= scale
  height *= scale
  return { x: 0.5 + layer.x - width / 2, y: 0.5 + layer.y - height / 2, width, height, dx, dy }
}

export function layerShift(rect: Placement, view: CardView) {
  const v = localView(view)
  const divisor = Math.max(0.35, Math.abs(v.z))
  return {
    x: -clamp(v.x / divisor, -1, 1) * rect.dx,
    y: clamp(v.y / divisor, -1, 1) * rect.dy,
  }
}

export function viewKey(view: CardView, key: string): CardView | undefined {
  switch (key.toLowerCase()) {
    case 'arrowleft':
      return changeView(view, { yaw: view.yaw - 5 })
    case 'arrowright':
      return changeView(view, { yaw: view.yaw + 5 })
    case 'arrowup':
      return changeView(view, { pitch: view.pitch - 5 })
    case 'arrowdown':
      return changeView(view, { pitch: view.pitch + 5 })
    case '+':
    case '=':
      return changeView(view, { zoom: view.zoom * 1.1 })
    case '-':
      return changeView(view, { zoom: view.zoom / 1.1 })
    case 'f':
      return flippedView(view)
    case 'r':
    case 'home':
      return initialView()
    case ' ':
      return changeView(view, { auto: !view.auto })
    default:
      return undefined
  }
}
