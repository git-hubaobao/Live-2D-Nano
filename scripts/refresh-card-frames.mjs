// Regenerate the built-in prints and both preview sizes from the original card layers.
import { readFile, writeFile } from 'node:fs/promises'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import JSZip from 'jszip'
import sharp from 'sharp'

const bundle = await build({
  stdin: {
    resolveDir: process.cwd(),
    contents: `import { cardPresets, sample } from './src/holo/editor'
      import { orderedLayers } from './src/holo/contracts'
      import { frameAsset, buildTextAndOutline } from './src/holo/assets'
      import { importProject } from './src/holo/export'
      import { prepareArtwork, composite, surface } from './src/holo/render/art'
      window.samples = cardPresets
      window.hubaobao = async () => {
        const { project, assets } = await sample()
        const art = await prepareArtwork(project, assets, 2400, undefined, () => true)
        const preview = surface(project.width, project.height)
        composite(preview, art, false, 1, true)
        return preview.toDataURL().split(',')[1]
      }
      window.generate = async (data) => {
        const doc = await importProject(await (await fetch('data:application/zip;base64,' + data)).blob())
        const p = doc.project
        const { width, height } = p
        const { asset, style } = await frameAsset(doc, p.lettering)
        doc.assets.frame = asset.blob
        p.assets.frame = { path:'assets/frame.png', mime:'image/png', width, height }
        p.layers = p.layers.filter(l => l.role !== 'frame')
        p.layers.push({ id:'frame', assetId:'frame', role:'frame', frameStyle:style,
          x:0, y:0, scale:1, depth:0, opacity:1, visible:true, fit:'contain' })
        p.layers = orderedLayers(p)
        const full = await buildTextAndOutline(doc)
        const art = await prepareArtwork(full.project, full.assets, 2400, undefined, () => true)
        const preview = surface(width, height)
        composite(preview, art, false, 1, true)
        return { layers:p.layers, meta:p.assets.frame, frame: new Uint8Array(await asset.blob.arrayBuffer()).toBase64(),
          image:preview.toDataURL().split(',')[1] }
      }`,
  },
  bundle: true,
  write: false,
  platform: 'browser',
})
const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  const page = await browser.newPage({ offline: true })
  await page.route('https://local.invalid/', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }),
  )
  await page.goto('https://local.invalid/')
  await page.route('https://local.invalid/presets/hubaobao/source.png', (route) =>
    route.fulfill({ path: 'public/presets/hubaobao/source.png', contentType: 'image/png' }),
  )
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  await sharp(Buffer.from(await page.evaluate(() => window.hubaobao()), 'base64'))
    .resize({ height: 384 })
    .webp({ quality: 92 })
    .toFile('public/presets/cards/hubaobao.webp')
  for (const name of await page.evaluate(() => window.samples)) {
    const prefix = 'public/presets/cards/' + name
    const input = await readFile(prefix + '.zip')
    const zip = await JSZip.loadAsync(input, { checkCRC32: true })
    const p = JSON.parse(await zip.file('card.json').async('text'))
    const output = await page.evaluate((data) => window.generate(data), input.toString('base64'))
    p.assets.frame = output.meta
    p.layers = output.layers
    const opts = { createFolders: false, date: zip.file('card.json').date }
    zip.file('card.json', JSON.stringify(p), opts)
    zip.file(output.meta.path, Buffer.from(output.frame, 'base64'), opts)
    const image = sharp(Buffer.from(output.image, 'base64'))
    zip.remove(Object.keys(zip.files).find((k) => k.startsWith('preview.')))
    zip.file(
      'preview.webp',
      await image.clone().resize(768, 768, { fit: 'inside' }).webp({ quality: 93 }).toBuffer(),
      opts,
    )
    await writeFile(prefix + '.zip', await zip.generateAsync({ type: 'nodebuffer', compression: 'STORE' }))
    await image
      .resize(384, 384, { fit: 'inside' })
      .webp({ quality: 92 })
      .toFile(prefix + '.webp')
    console.log(
      name,
      p.layers.map((l) => l.role),
    )
  }
} finally {
  await browser.close()
}
