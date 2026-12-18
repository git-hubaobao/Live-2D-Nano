import { test } from 'node:test'
import assert from 'node:assert/strict'
import JSZip from 'jszip'
import sharp from 'sharp'
import { frameTheme } from './assets'
import { readFile } from 'node:fs/promises'
import { newCard, type PreparedAsset } from './contracts'
import { cardPresets, move, replace } from './editor'
import { exportHtml, exportProject, importProject } from './export'
import { readPlayerData } from './player/data'

const blob = new Blob(
  [
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
      'base64',
    ),
  ],
  { type: 'image/png' },
)
const image: PreparedAsset = {
  blob,
  width: 1,
  height: 1,
  bounds: { x: 0, y: 0, width: 1, height: 1 },
  alpha: 'opaque',
  warnings: [],
}
const fixture = () => replace(newCard(), 'background', image)

test('music samples import as independent projects with opposing depths and a custom back', async () => {
  for (const title of cardPresets) {
    const bytes = await readFile(new URL(`../../public/presets/cards/${title}.zip`, import.meta.url))
    const zip = new Blob([new Uint8Array(bytes)])
    const { project, assets } = await importProject(zip)
    assert.equal(project.title, title)
    const landscape = title === 'A2O'
    assert.deepEqual([project.width, project.height], landscape ? [1536, 1024] : [1024, 1536])
    const cover = await sharp(await readFile(new URL(`../../public/presets/cards/${title}.webp`, import.meta.url))).metadata()
    assert.deepEqual([cover.width, cover.height], landscape ? [384, 256] : [256, 384])
    const signature = project.layers.at(-1)!
    assert.equal(signature.role, 'signature')
    assert.equal(signature.signatureText, title)
    const ink = await sharp(await assets[signature.assetId].arrayBuffer()).extractChannel('alpha').raw().toBuffer()
    assert.ok(ink.some((v) => v === 0) && ink.some((v) => v > 180))
    for (const [id, asset] of Object.entries(project.assets))
      if (id !== signature.assetId) assert.equal(asset.width * project.height, asset.height * project.width)
    const roundTrip = await importProject(await exportProject({project, assets}, blob))
    assert.deepEqual(roundTrip.project.layers, project.layers)
    assert.deepEqual(roundTrip.project.assets, project.assets)
    assert.equal(project.backText, title)
    const artwork = (role: string) => assets[project.layers.find(l => l.role === role)!.assetId]
    assert.notDeepEqual(await artwork('back').arrayBuffer(), await artwork('background').arrayBuffer())
    assert.notEqual(project.id, (await importProject(zip)).project.id)
    const depth = (role: string) => project.layers.find(l => l.role === role)!.depth
    assert.ok(depth('background') < 0 && depth('subject') > 0)
    const frame = project.layers.find((l) => l.role === 'frame')!
    assert.equal(frame.frameStyle, project.lettering)
    assert.equal(project.layers[project.layers.indexOf(frame) + 1].role, 'subject')
    assert.ok(depth('background') < frame.depth && frame.depth < depth('subject'))
    const alpha = async (role: string) => sharp(await artwork(role).arrayBuffer())
      .resize(project.width, project.height).extractChannel('alpha').raw().toBuffer()
    const [border, subject] = await Promise.all([alpha('frame'), alpha('subject')])
    assert.equal(border[(project.height / 2) * project.width + project.width / 2], 0)
    if (landscape) {
      const { width, height } = project
      assert.ok(subject[(height / 2) * width + width / 2] > 180, 'group visible at center')
      assert.ok(subject.every((v, i) => {
        if (v <= 180) return true
        const x = i % width
        const y = Math.floor(i / width)
        return x > width * 0.02 && x < width * 0.98 && y > height * 0.02 && y < height * 0.98
      }), 'group stays within the landscape card margins')
    } else {
      assert.ok(border.some((v, i) => v > 180 && subject[i] > 180), 'subject overlaps frame')
    }
    assert.ok(border.some((v, i) => v > 180 && subject[i] === 0), 'frame visible outside subject')
    assert.equal(depth('subject'), depth('lineart'))
    assert.equal(depth('back'), 0)
  }
})

test('signature transforms and ink survive ZIP and offline playback independently of the subject', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response('/* embedded */'))
  const subject = replace(replace(fixture(), 'subject', image), 'lineart', image)
  const card = replace(subject, 'signature', image)
  const mark = card.project.layers.at(-1)!
  const edited = move(card, mark.id, {
    x: 0.24, y: -0.3, rotation: -37, scale: 0.28, signatureColor: 'silver', signatureText: 'ABC',
  })
  assert.deepEqual(edited.project.layers.slice(0, -1), card.project.layers.slice(0, -1))
  const copy = await importProject(await exportProject(edited, blob))
  const html = await (await exportHtml(copy)).text()
  const data = readPlayerData(html.split('id="holo-data">')[1].split('</script>')[0])
  assert.deepEqual(data.project.layers.at(-1), edited.project.layers.at(-1))
  assert.deepEqual(await data.assets[mark.assetId].arrayBuffer(), await blob.arrayBuffer())
  for (const bad of [{ rotation: 181 }, { signatureColor: 'red' }, { signatureText: {} }]) {
    Object.assign(copy.project.layers.at(-1)!, edited.project.layers.at(-1), bad)
    await assert.rejects(exportProject(copy, blob), /signature/i)
  }
})

test('theme selection uses the design brief and sampled scene color', () => {
  assert.deepEqual(frameTheme([210, 210, 210], ''), { style: 'orbit' })
  assert.deepEqual(frameTheme([255, 32, 64], ''), { style: 'chrome', accent: '#ff2040' })
  assert.equal(frameTheme([255, 32, 64], '日落').style, 'sunset')
  assert.equal(frameTheme([0, 0, 0], 'starry sky').style, 'stellar')
})

test('custom frame moves independently of subject and outline and survives project export', async () => {
  const d = replace(replace(fixture(), 'subject', image), 'frame', image)
  const frame = d.project.layers.find((l) => l.role === 'frame')!
  const moved = move(d, frame.id, { x: 0.1, opacity: 0.32, depth: -0.15 })
  assert.deepEqual(moved.project.layers.slice(2), d.project.layers.slice(2))
  const custom = replace(moved, 'lineart', image)
  const copy = await importProject(await exportProject(custom, blob))
  assert.deepEqual(copy.project.layers, custom.project.layers)
  assert.ok(!replace(copy, 'background', image, true).assets[frame.assetId])
})

test('landscape cards center a cropped subject using the active canvas dimensions', () => {
  const d = fixture()
  Object.assign(d.project, { width: 1536, height: 1024 })
  const updated = replace(d, 'subject', {
    ...image, width: 1536, height: 1024, bounds: { x: 0, y: 0, width: 768, height: 512 },
  })
  const subject = updated.project.layers.find(l => l.role === 'subject')!
  assert.equal(subject.scale, 1.64)
  assert.equal(subject.x, 0.41)
  assert.equal(subject.y, 0.41)
})

test('subject and custom outline move together, flat cards drop obsolete layers', () => {
  const subject = replace(fixture(), 'subject', image)
  const both = replace(subject, 'lineart', image)
  const d = move(both, both.project.layers[1].id, { x: 0.3, scale: 1.6, depth: 0.6 })
  assert.deepEqual(
    d.project.layers.slice(1).map((l) => [l.x, l.depth, l.scale]),
    [
      [0.3, 0.6, 1.6],
      [0.3, 0.6, 1.6],
    ],
  )
  const flat = replace(d, 'background', image, true)
  assert.equal(Object.keys(flat.assets).length, 1)
  assert.deepEqual(
    flat.project.layers.map((l) => l.role),
    ['background'],
  )
})

test('project keeps effects, text, coordinates and bytes but opens under a fresh ID', async () => {
  const d = fixture()
  d.project.layers[0].x = 0.23
  d.project.textPlane = 'background'
  d.project.textOffset = 0.27
  d.project.effects.foil = 0.9
  d.project.backText = 'Hello 胡爆爆'
  const result = await importProject(await exportProject(d, blob))
  assert.notEqual(result.project.id, d.project.id)
  assert.deepEqual({ ...result.project, id: d.project.id, updatedAt: d.project.updatedAt }, d.project)
  assert.deepEqual(await Object.values(result.assets)[0].arrayBuffer(), await blob.arrayBuffer())
})

test('reject corrupt CRC, invalid ZIP entries, external references, oversized and future manifests', async () => {
  const valid = await exportProject(fixture(), blob)
  const bytes = new Uint8Array(await valid.arrayBuffer())
  bytes[50] ^= 1
  await assert.rejects(importProject(new Blob([bytes])))
  for (const change of ['future', 'path', 'pixels', 'missing', 'extra', 'depth', 'duplicate', 'unknown', 'textPlane', 'square', 'oversize']) {
    const zip = await JSZip.loadAsync(await valid.arrayBuffer())
    const p = JSON.parse(await zip.file('card.json')!.async('text'))
    const a = p.assets[p.layers[0].assetId]
    if (change === 'future') p.schemaVersion = 2
    if (change === 'square') p.width = p.height
    if (change === 'oversize') Object.assign(p, { width: 3072, height: 2048 })
    if (change === 'path') a.path = 'https://example.invalid/asset.png'
    if (change === 'pixels') a.width = 1000000
    if (change === 'missing') zip.remove(a.path)
    if (change === 'extra') zip.file('../stray', 'unexpected', { createFolders: false })
    if (change === 'depth') p.layers[0].depth = 10
    if (change === 'duplicate') p.layers.push(p.layers[0])
    if (change === 'textPlane') p.textPlane = 'lineart'
    if (change === 'unknown') p.auth = 'redacted'
    zip.file('card.json', JSON.stringify(p))
    await assert.rejects(importProject(new Blob([await zip.generateAsync({ type: 'arraybuffer' })])))
  }
})

test('offline export escapes hostile titles and omits hidden artwork', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response('/* embedded */'))
  const d = replace(fixture(), 'middle', image)
  d.project.title = '</script><script>alert(1)</script>'
  d.project.layers[1].visible = false
  const html = await (await exportHtml(d)).text()
  assert.ok(!html.includes(d.project.title))
  assert.ok(!html.includes(d.project.layers[1].assetId))
  const data = readPlayerData(html.split('id="holo-data">')[1].split('</script>')[0])
  assert.equal(data.project.title, d.project.title)
  assert.equal(Object.keys(data.assets).length, 1)
})
