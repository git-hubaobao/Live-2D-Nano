import { test } from 'node:test'
import { deepEqual, equal, ok, throws } from 'node:assert/strict'
import type { CardLayer, CardProjectV1 } from '../contracts'
import { registerPrints } from './art'
import type { Raster } from './art'
import {
  bevel,
  cameraFrame,
  changeView,
  expandedView,
  exportSize,
  flippedView,
  initialView,
  layerShift,
  localView,
  placeLayer,
  radians,
  stackFrame,
  stackGap,
  viewKey,
} from './layout'

const project: CardProjectV1 = {
  schemaVersion: 1,
  id: 'fixture',
  revision: 1,
  updatedAt: 0,
  mode: 'holographic',
  width: 1024,
  height: 1536,
  title: '卡片',
  number: '001',
  rarity: 'SSR',
  backText: 'BACK',
  effects: { foil: 0.5, sparkle: 0.5, outline: 0.5, parallax: 1, bloom: 0.2 },
  layers: [],
  assets: {},
}
const image = {
  width: 1024,
  height: 1536,
  transparent: true,
  bounds: { x: 0, y: 0, width: 1, height: 1 },
}
function layer(role: CardLayer['role'], patch: Partial<CardLayer> = {}): CardLayer {
  return {
    id: role,
    assetId: role,
    role,
    x: 0,
    y: 0,
    scale: 1,
    depth: 1,
    opacity: 1,
    visible: true,
    ...patch,
  }
}
function near(a: number, b: number) {
  ok(Math.abs(a - b) < 1e-8, `${a} != ${b}`)
}

test('front, tilted, edge and rear views keep bounded local parallax', () => {
  const front = initialView()
  equal(front.auto, false)
  near(localView(front).z, 1)
  const subject = placeLayer(project, layer('subject'), image)
  const background = placeLayer(project, layer('background', { depth: -1 }), image)
  const text = placeLayer(project, layer('text'), image)
  for (const yaw of [-180, -90, -35, 0, 35, 90, 180]) {
    for (const pitch of [-45, 0, 45]) {
      const view = { ...front, yaw, pitch }
      const s = layerShift(subject, view)
      const b = layerShift(background, view)
      near(s.x, -b.x)
      near(s.y, -b.y)
      near(layerShift(text, view).x, 0)
      near(layerShift(text, view).y, 0)
      ok(subject.x + s.x >= 0 && subject.x + subject.width + s.x <= 1)
      ok(subject.y + s.y >= 0 && subject.y + subject.height + s.y <= 1)
      ok(background.x + b.x <= 1e-8 && background.x + background.width + b.x >= 1 - 1e-8)
      ok(background.y + b.y <= 1e-8 && background.y + background.height + b.y >= 1 - 1e-8)
    }
  }
  near(localView({ ...front, yaw: 90 }).z, 0)
  near(localView(flippedView(front)).z, -1)
  deepEqual(flippedView(flippedView(front)), front)
})

test('contain, cover and manual transforms preserve image aspect and positive down', () => {
  const square = { ...image, width: 512, height: 512, transparent: false }
  const contained = placeLayer(project, layer('subject'), square)
  near(contained.width, 1)
  near(contained.height, 2 / 3)
  const covered = placeLayer(project, layer('subject', { fit: 'cover', depth: 0 }), square)
  near(covered.height, 1)
  near(covered.width, 1.5)
  const moved = placeLayer(project, layer('background', { fit: 'contain', x: 0.1, y: 0.2, scale: 2 }), square)
  near(moved.x + moved.width / 2, 0.6)
  near(moved.y + moved.height / 2, 0.7)
  near(moved.width, 2)
  const padded = placeLayer(project, layer('subject'), {
    ...image,
    bounds: { x: 0.2, y: 0.1, width: 0.6, height: 0.8 },
  })
  near(padded.width, 1)
})

test('text on background shares parallax and applies an imported text offset exactly once', () => {
  const layers = [layer('background', { depth: -0.55 }), layer('text'), layer('subject')]
  const doc = { ...project, layers, textPlane: 'background' as const, textOffset: 0.2 }
  const lookup = () => image as Raster
  const [bg, type] = registerPrints(doc, lookup)
  equal(type.rect.dx, bg.rect.dx)
  equal(type.rect.dy, bg.rect.dy)
  layers[1].id = 'auto-text'
  const local = registerPrints(doc, lookup)[1]
  near(type.rect.y - local.rect.y, 0.2)
  equal(registerPrints({ ...doc, textPlane: 'foreground' }, lookup)[2].rect.dx, 0)
})

test('signature stays above both text planes and keeps its center and aspect at any rotation', () => {
  const signature = layer('signature', { x: 0.2, y: 0.23, scale: 0.34, fit: 'cover', rotation: -30 })
  const layers = [signature, layer('background'), layer('text'), layer('subject')]
  const lookup = () => ({ ...image, width: 1400, height: 450 }) as Raster
  for (const [width, height] of [[1024, 1536], [1536, 1024]]) {
    for (const textPlane of ['foreground', 'background'] as const) {
      const doc = { ...project, width, height, layers, textPlane }
      const print = registerPrints(doc, lookup).at(-1)!
      equal(print.layer, signature)
      const rect = print.rect
      near(rect.width, 0.34)
      near(rect.x + rect.width / 2, 0.7)
      near(rect.y + rect.height / 2, 0.73)
      near((rect.width * width) / (rect.height * height), 1400 / 450)
      near(rect.dx, 0)
      near(rect.dy, 0)
      deepEqual(placeLayer(doc, { ...signature, rotation: 90 }, lookup()), rect)
    }
  }
  signature.visible = false
  equal(registerPrints({ ...project, layers }, lookup).length, 3)
})

test('lineart shares subject placement and generated outlines follow visibility', () => {
  const subject = layer('subject', { x: 0.1, y: -0.2, scale: 1.3, depth: 0.83 })
  const line = layer('lineart', { id: 'auto-lineart', assetId: 'auto-lineart' })
  const layers = [layer('background'), subject, line, layer('text'), layer('back')]
  const lookup = () => image as Raster
  const prints = registerPrints({ ...project, layers }, lookup)
  equal(prints[2].rect, prints[3].rect)
  deepEqual(
    prints.map((p) => p.layer.role),
    ['back', 'background', 'subject', 'lineart', 'text'],
  )
  subject.visible = false
  deepEqual(
    registerPrints({ ...project, layers }, lookup).map((p) => p.layer.role),
    ['back', 'background', 'text'],
  )
})

test('manual controls stop auto, normalize yaw and reject nonfinite values', () => {
  const auto = changeView(initialView(), { auto: true })
  equal(viewKey(auto, 'ArrowRight')?.auto, false)
  equal(viewKey(auto, 'f')?.auto, false)
  deepEqual(viewKey(auto, 'r'), initialView())
  equal(viewKey(auto, ' ')?.auto, false)
  equal(viewKey(auto, 'Escape'), undefined)
  deepEqual(changeView(auto, { yaw: 725, pitch: 500, zoom: -2 }), {
    yaw: 5,
    pitch: 55,
    zoom: 0.5,
    auto: false,
  })
  deepEqual(changeView(initialView(), { zoom: NaN, yaw: Infinity }), initialView())
})

test('the expanded front reads left to right from top to bottom for either text plane', () => {
  const layers = [
    layer('text'),
    layer('subject', { depth: 0.42 }),
    layer('back'),
    layer('frame', { depth: 0 }),
    layer('background', { depth: -0.35 }),
    layer('lineart'),
    layer('middle'),
  ]
  const view = expandedView()
  const aspect = project.width / project.height
  const gap = stackGap(aspect)
  const yaw = radians(view.yaw)
  ok(localView(view).z > 0)
  ok(-gap * Math.sin(yaw) > aspect * Math.cos(yaw))
  for (const textPlane of ['foreground', 'background'] as const) {
    const prints = registerPrints({ ...project, layers, textPlane }, () => image as Raster)
    const front = prints.filter(({ layer }) => layer.role !== 'back')
    const subject = front.findIndex(({ layer }) => layer.role === 'subject')
    equal(front[subject - 1].layer.role, 'frame')
    ok(front[subject - 1].rect.dx < front[subject].rect.dx)
    const leftToRight = front
      .map(({ layer }, index) => ({ role: layer.role, x: index * gap * Math.sin(yaw) }))
      .sort((a, b) => a.x - b.x)
      .map(({ role }) => role)
    deepEqual(
      leftToRight,
      textPlane === 'foreground'
        ? ['text', 'lineart', 'subject', 'frame', 'middle', 'background']
        : ['lineart', 'subject', 'frame', 'middle', 'text', 'background'],
    )
  }
  for (const yaw of [-170, 0, 160]) {
    const rotated = expandedView({ ...view, yaw })
    ok(rotated.yaw < 0 && localView(rotated).z > 0)
  }
})

test('expanded layers stay in frame at the default viewing angle in both orientations', () => {
  const view = expandedView()
  const depth = stackGap(2 / 3) * 5
  for (const ratio of [0.45, 1.1, 2]) {
    const frame = stackFrame(2 / 3, ratio, depth, view)
    ok(frame.width > 2.76 && frame.height > 1.54)
    near(frame.width / frame.height, ratio)
  }
})

test('PNG framing includes bevel and is independent of preview aspect', () => {
  deepEqual(exportSize(project, 1, 4096), { width: 1024, height: 1536 })
  deepEqual(exportSize(project, 2, 4096), { width: 2048, height: 3072 })
  throws(() => exportSize(project, 3, 4096))
  throws(() => exportSize(project, NaN, 4096))
  for (const viewport of [0.4, 2 / 3, 16 / 9]) {
    const frame = cameraFrame(2 / 3, viewport, 1, true)
    ok(frame.width >= 2 / 3 + 2 * bevel - 1e-8)
    ok(frame.height >= 1 + 2 * bevel - 1e-8)
  }
})
