import { test } from 'node:test'
import { deepEqual, equal, throws } from 'node:assert/strict'
import { readPlayerData } from './data'

const project = {
  schemaVersion: 1,
  mode: 'holographic',
  width: 1024,
  height: 1536,
  title: '</script><script>throw 1</script>胡爆爆',
  effects: {},
  layers: [
    {
      id: 'a',
      role: 'subject',
      assetId: 'a',
      visible: true,
      x: 0,
      y: 0,
      scale: 1,
      depth: 0.5,
      opacity: 1,
    },
  ],
}
const json = (url: string) => JSON.stringify({ project, assets: { a: url } })

test('offline player decodes only embedded raster bytes and keeps titles as text', async () => {
  const result = readPlayerData(json('data:image/png;base64,AQID'))
  equal(result.project.title, project.title)
  equal(result.assets.a.type, 'image/png')
  deepEqual([...new Uint8Array(await result.assets.a.arrayBuffer())], [1, 2, 3])
  equal(Object.getPrototypeOf(result.assets), null)
})

test('player refuses external sources, SVG, malformed base64 and missing assets', () => {
  for (const url of [
    'https://example.invalid/a.png',
    'file:///a.png',
    'blob:deadbeef',
    'data:image/svg+xml;base64,AQID',
    'data:image/png;base64,!',
    'data:image/png;base64,',
  ]) {
    throws(() => readPlayerData(json(url)))
  }
  throws(() => readPlayerData(JSON.stringify({ project, assets: {} })))
  throws(() => readPlayerData(JSON.stringify({ project: { ...project, schemaVersion: 2 }, assets: {} })))
})

test('hidden layers need no embedded payload and inherited keys cannot resolve assets', () => {
  const hidden = { ...project, layers: [{ ...project.layers[0], visible: false }] }
  deepEqual(Object.keys(readPlayerData(JSON.stringify({ project: hidden, assets: {} })).assets), [])
  const inherited = { ...project, layers: [{ ...project.layers[0], assetId: 'constructor' }] }
  throws(() => readPlayerData(JSON.stringify({ project: inherited, assets: {} })))
})
