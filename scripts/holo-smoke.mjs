import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, writeFile, readdir, rename } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium, _electron } from 'playwright-core'
import JSZip from 'jszip'
import sharp from 'sharp'
import { createServer } from 'node:http'

const exe = process.argv[2]
const base = path.resolve('artifacts/holo-qa')
await mkdir(base, { recursive: true })
const out = await mkdtemp(path.join(base, exe ? 'packaged-' : 'desktop-'))
console.log(out)
const file = (name) => path.join(out, name)
const profile = await mkdtemp(path.join(tmpdir(), 'nano-holo-'))
const probe = createServer()
await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve))
const smokePort = String(probe.address().port)
await new Promise((resolve) => probe.close(resolve))
const result = { packaged: !!exe, errors: [], checks: [], requests: 0 }
let app, page
const check = (name) => {
  result.checks.push(name)
  console.log(name)
}
const snap = async (name) => page.screenshot({ path: file(name + '.png') })
const button = (name) => page.getByRole('button', { name, exact: true })
const click = async (name) => button(name).click()
const canvas = () => page.locator('.hc-stage canvas')
const ready = async () => page.locator('.hc-stage canvas[data-ready=true]').waitFor()
const enter = async () => {
  await page.locator('.studio-modes button').last().click()
  await ready()
  await canvas().press('r')
  assert.equal(await canvas().getAttribute('data-status'), 'webgl')
}
const back = async () => page.locator('.studio-modes button').first().click()
async function start() {
  const env = { ...process.env, NANOLIVE2D_USER_DATA: profile, DESKTOP_URL: '', GEMINI_API_KEY: '' }
  delete env.ELECTRON_RUN_AS_NODE
  env.NANOLIVE2D_SMOKE_HTTP_PORT = smokePort
  app = await _electron.launch({
    ...(exe ? { executablePath: path.resolve(exe) } : {}),
    args: exe ? [] : ['.'],
    env,
    timeout: 20000,
  })
  page = await app.firstWindow({ timeout: 15000 })
  await app.evaluate(({ session }, dir) => {
    session.defaultSession.on('will-download', (_, item) => {
      const filename = item.getFilename()
      if (!/^[^\\/]+\.(png|zip|html)$/.test(filename)) return item.cancel()
      item.setSavePath(dir + '/' + filename)
    })
  }, out)
  page.setDefaultTimeout(8500)
  page.on('pageerror', (e) => result.errors.push(e.message.slice(0, 200)))
  page.on('console', (m) => {
    if (m.type() === 'error') console.log(m.text().slice(0, 500))
  })
  await page.context().route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.pathname === '/api/holo/generate') result.requests++
    return url.protocol.startsWith('http') && url.hostname !== '127.0.0.1' ? route.abort() : route.continue()
  })
  await page.locator('.studio-modes').waitFor()
  assert.equal(await page.title(), 'PhotoCut')
  assert.equal(await page.locator('.studio-brand').innerText(), 'PhotoCut')
  await page.waitForTimeout(1200)
  if (!result.checks.length) await snap('avatar')
}
async function save(label, ext, baseName = '胡爆爆') {
  await click('导出')
  await click(label)
  await page.locator('.hc dialog').waitFor({ state: 'hidden' })
  const name = baseName + ext
  for (let i = 0; i < 60; i++) {
    const data = await readFile(file(name)).catch(() => null)
    if (data?.length > 1000) return data
    await page.waitForTimeout(100)
  }
  throw Error('Missing ' + name)
}
async function offline() {
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    const context = await browser.newContext({
      offline: true,
      hasTouch: true,
      viewport: { width: 390, height: 844 },
    })
    page = await context.newPage()
    page.setDefaultTimeout(7000)
    const requests = []
    page.on('request', (req) => {
      if (/^https?:/.test(req.url())) requests.push(req.url().split('?')[0])
    })
    await page.goto(pathToFileURL(file('胡爆爆.html')).href)
    await page.locator('#holo-root[data-ready=true][data-backend=webgl]').waitFor()
    await snap('phone')
    await page.tap('#expand')
    await page.waitForTimeout(750)
    assert.equal(await page.getAttribute('#expand', 'aria-pressed'), 'true')
    await snap('phone-expanded')
    await page.tap('#flip')
    assert.equal(await page.getAttribute('#expand', 'aria-pressed'), 'false')
    await page.waitForTimeout(700)
    await page.locator('[data-side=back]').waitFor()
    await snap('phone-back')
    await page.click('#reset')
    await page.setViewportSize({ width: 1280, height: 720 })
    const view = page.locator('#holo-canvas')
    const before = await view.screenshot()
    await page.mouse.move(550, 330)
    await page.mouse.down()
    await page.mouse.move(666, 365, { steps: 8 })
    await page.mouse.up()
    const after = await view.screenshot()
    assert.ok(!before.equals(after))
    await snap('offline')
    await page.click('#zoom-in')
    assert.ok(!after.equals(await view.screenshot()))
    await page.click('#auto')
    const frame = await view.screenshot()
    await page.waitForTimeout(300)
    assert.ok(!frame.equals(await view.screenshot()))
    result.external = requests
    assert.equal(requests.length, 0)
    check('H08 offline Chrome')
  } finally {
    await browser.close()
  }
}
const stats = () =>
  canvas().evaluate((c) => {
    let value
    c.addEventListener(
      'holo-stats',
      (event) => {
        value = event.detail
      },
      { once: true },
    )
    c.dispatchEvent(new Event('holo-measure'))
    return value
  })
async function dimensions(width, height) {
  await app.evaluate(
    ({ BrowserWindow }, size) => {
      const win = BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().includes('overlay=1'))
      win.setContentSize(...size)
    },
    [width, height],
  )
  await page.waitForTimeout(300)
}
async function perf() {
  await dimensions(1920, 1080)
  await snap('1080')
  result.gpu = await canvas().evaluate((c) => {
    const gl = c.getContext('webgl2')
    const ext = gl.getExtension('WEBGL_debug_renderer_info')
    return {
      gpu: ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL),
      width: innerWidth,
      height: innerHeight,
      dpr: devicePixelRatio,
    }
  })
  result.profiles = []
  for (let i = 0; i < 2; i++) {
    await click('材质')
    if (i) await page.getByLabel('低配模式').check()
    await ready()
    await page.waitForTimeout(200)
    const duration = process.env.HOLO_PERF ? '30000' : '800'
    await canvas().evaluate(async (c, ms) => {
      const start = performance.now()
      function send(type) {
        const t = (performance.now() - start) / 1000
        c.dispatchEvent(
          new PointerEvent(type, {
            pointerId: 88,
            clientX: 600 + 140 * Math.sin(t * 3),
            clientY: 360 + 60 * Math.cos(t * 4),
          }),
        )
      }
      send('pointerdown')
      while (performance.now() - start < ms) {
        await new Promise(requestAnimationFrame)
        send('pointermove')
      }
      send('pointerup')
    }, Number(duration))
    const info = await stats()
    console.log(info)
    result.profiles.push({ ...info, duration: Number(duration) })
    assert.ok(info.frames > 5)
  }
  await canvas().evaluate((c) => {
    const ext = c.getContext('webgl2').getExtension('WEBGL_lose_context')
    c.addEventListener('webglcontextlost', () => setTimeout(() => ext.restoreContext(), 1200), { once: true })
    ext.loseContext()
  })
  await page.locator('[data-status="lost"]').waitFor()
  await snap('lost')
  await page.locator('[data-status="webgl"]').waitFor()
  await page.waitForTimeout(300)
  await snap('restored')
  await page.getByLabel('低配模式').uncheck()
  await ready()
  await click('卡面')
  check('H11')
}
async function switches() {
  await back()
  await click('手动')
  await page.locator('[title="显示 WebGL2 网格线框"]').click()
  const slider = page.getByRole('slider', { name: '张口幅度' })
  await slider.click({ position: { x: 200, y: 8 } })
  await page.mouse.move(600, 460)
  await page.mouse.wheel(0, -180)
  await page.waitForTimeout(400)
  await snap('mesh')
  await enter()
  await click('用当前角色制卡')
  await page.getByText('草稿已保存', { exact: true }).waitFor()
  await ready()
  await snap('pose')
  const frame = await page.locator('.hc-layer[data-chosen=true] img').evaluate(async (img) => {
    const data = await (await fetch(img.src)).blob()
    return await new Promise((resolve) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result.split(',')[1])
      reader.readAsDataURL(data)
    })
  })
  const pixels = Buffer.from(frame, 'base64')
  await writeFile(file('capture.png'), pixels)
  const alpha = (await sharp(pixels).stats()).channels[3]
  assert.equal(alpha.min, 0)
  assert.equal(alpha.max, 255)
  const subject = () => page.locator('.hc-layer[data-chosen=true] img').getAttribute('src')
  const before = await subject()
  await click('重新取帧')
  await page.waitForFunction(
    (url) => document.querySelector('.hc-layer[data-chosen=true] img')?.src !== url,
    before,
  )
  await ready()
  await back()
  await snap('return')
  check('H02')
  await page.locator('[title="显示 WebGL2 网格线框"]').click()
  await click('主播浮窗')
  await page.getByText('一键启动透明桌宠', { exact: false }).first().click()
  await page.waitForTimeout(1500)
  const pet = app.windows().find((p) => p.url().includes('overlay=1'))
  assert.ok(pet)
  await pet.screenshot({ path: file('pet.png') })
  await page.evaluate(() => {
    window.samples = 0
    window.overlayTest = new EventSource('/api/sync/stream?role=overlay')
    window.overlayTest.onmessage = (e) => {
      if (JSON.parse(e.data).type === 'params') window.samples++
    }
  })
  if (!(await button('弹出网页画中画 (PiP)').isVisible())) await click('透明桌宠运行中')
  await click('弹出网页画中画 (PiP)')
  await page.waitForFunction(() => document.pictureInPictureElement?.currentTime > 0)
  const pip = () => page.evaluate(() => document.pictureInPictureElement?.currentTime ?? null)
  result.pipStart = await pip()
  let pushes = 0
  page.on('request', (r) => {
    if (r.url().endsWith('/api/sync/push') && r.postData()?.includes('"params"')) pushes++
  })
  result.switches = []
  const client = await page.context().newCDPSession(page)
  const count = async (expression) => {
    const { result } = await client.send('Runtime.evaluate', { expression })
    const { listeners } = await client.send('DOMDebugger.getEventListeners', { objectId: result.objectId })
    await client.send('Runtime.releaseObject', { objectId: result.objectId })
    return listeners.length
  }
  for (let i = 0; i < 20; i++) {
    await enter()
    const s = await stats()
    const listeners = await count('document.querySelector(".hc-stage canvas")')
    const documentListeners = await count('document')
    result.switches.push({
      textures: s.textures,
      programs: s.programs,
      geometries: s.geometries,
      pushes,
      listeners,
      documentListeners,
    })
    await back()
  }
  console.log('sync', pushes)
  result.pipEnd = await pip()
  assert.ok(result.pipEnd > result.pipStart)
  result.overlaySamples = await page.evaluate(() => {
    window.overlayTest.close()
    return window.samples
  })
  assert.ok(result.overlaySamples > 10)
  console.log('PiP seconds', result.pipStart, result.pipEnd)
  if (result.pipEnd) await page.evaluate(() => document.exitPictureInPicture())
  assert.ok(pushes > 10)
  assert.equal(new Set(result.switches.map((s) => s.textures)).size, 1)
  assert.equal(new Set(result.switches.map((s) => s.listeners)).size, 1)
  await client.detach()
  await page.evaluate(() => fetch('/api/desktop/close', { method: 'POST' }))
  await enter()
  check('H09 switches')
}
const title = () => page.getByLabel('卡名', { exact: true })
const saved = () => page.getByText('草稿已保存', { exact: true }).waitFor()
async function editAndReopen() {
  const make = async (alpha) =>
    sharp({ create: { width: 160, height: 240, channels: 4, background: { r: 16, g: 120, b: 203, alpha } } })
      .png()
      .toBuffer()
  async function upload(buffer, target) {
    await page
      .locator('.hc aside input[type=file]')
      .first()
      .setInputFiles({ name: 'layer.png', mimeType: 'image/png', buffer })
    const input = page.getByLabel('放入图层')
    if (target === 'flat' || target === 'subject') assert.equal(await input.inputValue(), target)
    else await input.selectOption(target)
    await click('应用')
    await ready()
  }
  await upload(await make(1), 'flat')
  assert.equal(await page.locator('.hc-layer').count(), 4)
  await upload(await make(0.5), 'subject')
  await upload(await make(0.4), 'lineart')
  await page.getByRole('slider', { name: '水平' }).press('ArrowRight')
  await click('切换显隐轮廓')
  await click('撤销')
  await snap('layers')
  await click('重做')
  await click('撤销')
  check('H03')
  await click('我的卡片')
  await button('打开工程 ZIP').waitFor()
  await page.locator('.hc input[accept=".zip"]').setInputFiles(file('胡爆爆.zip'))
  await page.locator('.hc dialog').waitFor({ state: 'hidden' })
  await ready()
  await title().fill('重启测试')
  await saved()
  await click('保存')
  await page.locator('.hc-message').filter({ hasText: '已保存到我的卡片' }).waitFor()
  await app.close()
  app = null
  await start()
  await enter()
  assert.equal(await title().inputValue(), '重启测试')
  await click('我的卡片')
  await page.locator('.hc dialog [title="复制"]').click()
  await page.locator('.hc dialog [title="删除"]').nth(1).waitFor()
  await snap('duplicates')
  page.once('dialog', (dialog) => dialog.accept())
  await page.locator('.hc dialog [title="删除"]').first().click()
  await page.locator('.hc dialog [title="删除"]').nth(1).waitFor({ state: 'detached' })
  await click('重启测试')
  await ready()
  await saved()
  check('H07 restart')
  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (...args) {
      if (this.transaction.db.name === 'nano-holographic-cards')
        throw new DOMException('Synthetic quota', 'QuotaExceededError')
      return original.apply(this, args)
    }
    window.restoreStorage = () => {
      IDBObjectStore.prototype.put = original
    }
  })
  await title().fill('配额测试')
  await page.getByText('写入失败，请导出工程', { exact: true }).waitFor()
  await snap('quota')
  await save('可编辑工程 ZIP', '.zip', '配额测试')
  await page.evaluate(() => window.restoreStorage())
  await title().fill('恢复正常')
  await saved()
  check('H06 quota')
}
async function mockAi() {
  let reply,
    calls = 0
  const img = await sharp({ create: { width: 160, height: 240, channels: 3, background: '#d35342' } })
    .png()
    .toBuffer()
  const subject = await sharp(
    Buffer.from(
      '<svg width="160" height="240"><ellipse cx="80" cy="120" rx="54" ry="95" fill="#e8db42"/></svg>',
    ),
  )
    .png()
    .toBuffer()
  const scene = await sharp({ create: { width: 160, height: 240, channels: 3, background: '#214067' } })
    .png()
    .toBuffer()
  const reverse = await sharp({ create: { width: 160, height: 240, channels: 3, background: '#7b289d' } })
    .png()
    .toBuffer()
  const inputs = []
  const mock = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    inputs.push(JSON.parse(Buffer.concat(chunks).toString()).contents[0].parts)
    calls++
    if (calls === 5) {
      res.writeHead(503)
      res.end('{}')
      return
    }
    const data = [img, img, img, subject, scene, null, reverse][calls]
    reply = () => {
      res.setHeader('Content-Type', 'application/json')
      res.end(
        JSON.stringify({
          candidates: [
            {
              content: { parts: [{ inlineData: { mimeType: 'image/png', data: data.toString('base64') } }] },
            },
          ],
        }),
      )
    }
    if (calls > 1) reply()
  })
  await new Promise((resolve) => mock.listen(0, '127.0.0.1', resolve))
  try {
    await page.evaluate(async (port) => {
      await window.nanoDesktop.saveNetworkSettings({ mode: 'direct' })
      await window.nanoDesktop.saveApiSettings({
        provider: 'third-party',
        baseUrl: 'http://127.0.0.1:' + port,
        apiKey: 'synthetic-only',
        imageModel: 'gemini-nano-banana-3',
        visionModel: 'gemini-4-hydrogen',
      })
    }, mock.address().port)
    await click('AI 制卡')
    await snap('one-click')
    await click('分步生成')
    await page.locator('.ai textarea:visible').fill('mock')
    await click('生成插画')
    await page.keyboard.press('Escape')
    await click('新建示例卡')
    await page.waitForFunction(() => document.querySelector('.hc aside:last-child input')?.value === '胡爆爆')
    await saved()
    await ready()
    assert.equal(calls, 1)
    reply()
    await click('AI 制卡')
    await page.getByText(/其他版本/).waitFor()
    await snap('candidate')
    await click('分配图层')
    await page.getByText(/不透明，检查/).waitFor()
    await page.keyboard.press('Escape')
    assert.equal(await title().inputValue(), '胡爆爆')
    assert.equal(calls, 1)
    check('H05 H06 H12 local relay')
    await click('AI 制卡')
    await click('一键制卡')
    await page
      .locator('.hc-reference input')
      .setInputFiles({ name: 'character.png', mimeType: 'image/png', buffer: subject })
    await page.locator('.hc-complete input[maxlength="40"]').fill('云端')
    await page.getByRole('button', { name: /一键生成整卡/ }).click()
    await page.locator('.hc-complete [role="alert"]').waitFor()
    await snap('resume-card')
    assert.equal(calls, 5)
    assert.equal(await title().inputValue(), '胡爆爆')
    await page.getByRole('button', { name: /继续制卡/ }).click()
    await page.locator('.hc dialog').waitFor({ state: 'hidden' })
    await ready()
    assert.equal(calls, 6)
    assert.equal(await title().inputValue(), '云端')
    for (const parts of inputs.slice(2)) assert.equal(parts[0].inlineData.data, img.toString('base64'))
    assert.match(inputs[5].at(-1).text, /REVERSE/)
    await click('展开图层')
    await page.waitForTimeout(700)
    await snap('generated-layers')
    const project = await JSZip.loadAsync(await save('可编辑工程 ZIP', '.zip', '云端'))
    const card = JSON.parse(await project.file('card.json').async('text'))
    assert.deepEqual(
      card.layers.map((l) => l.role),
      ['back', 'background', 'frame', 'subject', 'lineart', 'text'],
    )
    const id = card.layers.find((l) => l.role === 'back').assetId
    assert.deepEqual(await project.file(card.assets[id].path).async('nodebuffer'), reverse)
    await click('撤销')
    await ready()
    assert.equal(await title().inputValue(), '胡爆爆')
    await click('我的卡片')
    await click('云端')
    await ready()
    await page.locator('.hc-layer').getByRole('button', { name: '卡背', exact: true }).click()
    await page.waitForTimeout(720)
    assert.equal(Math.abs((await stats()).yaw), 180)
    await snap('generated-back')
    check('One-click generation, resume, layers and custom back')
  } finally {
    mock.closeAllConnections()
    mock.close()
  }
}
async function textLayers(originalZip) {
  const layerOrder = () =>
    page.locator('.hc-layer').evaluateAll((rows) =>
      rows
        .map((row) => row.dataset.role)
        .reverse()
        .filter((r) => r !== 'back'),
    )
  await page.getByLabel('文字层位置').selectOption('background')
  await ready()
  assert.deepEqual(await layerOrder(), ['background', 'text', 'frame', 'subject', 'lineart', 'signature'])
  await snap('type-behind')
  await click('展开图层')
  await page.waitForTimeout(700)
  await snap('type-exploded')
  await click('合拢图层')
  await page.waitForTimeout(700)
  await title().fill('背景文字')
  await ready()
  const next = await JSZip.loadAsync(await save('可编辑工程 ZIP', '.zip', '背景文字'))
  const material = async (zip, role) => {
    const p = JSON.parse(await zip.file('card.json').async('text'))
    const layer = p.layers.find((l) => l.role === role)
    return zip.file(p.assets[layer.assetId].path).async('nodebuffer')
  }
  const mask = await material(next, 'lineart')
  assert.deepEqual(mask, await material(originalZip, 'lineart'))
  assert.ok((await sharp(mask).stats()).channels[3].max > 0)
  assert.ok(!(await material(next, 'text')).equals(await material(originalZip, 'text')))
  // A legacy project can have a blank custom outline and a separate type texture.
  const legacy = JSON.parse(await next.file('card.json').async('text'))
  const oldSignature = legacy.layers.find((l) => l.role === 'signature')
  next.remove(legacy.assets[oldSignature.assetId].path)
  delete legacy.assets[oldSignature.assetId]
  legacy.layers = legacy.layers.filter((l) => l !== oldSignature)
  const oldFrame = legacy.layers.find((l) => l.role === 'frame')
  next.remove(legacy.assets[oldFrame.assetId].path)
  delete legacy.assets[oldFrame.assetId]
  legacy.layers = legacy.layers.filter((l) => l !== oldFrame)
  const line = legacy.layers.find((l) => l.role === 'lineart')
  const meta = legacy.assets[line.assetId]
  delete legacy.assets[line.assetId]
  line.id = line.assetId = 'legacy-line'
  legacy.assets[line.assetId] = meta
  const empty = await sharp({
    create: { width: meta.width, height: meta.height, channels: 4, background: '#00000000' },
  })
    .png()
    .toBuffer()
  next.file(meta.path, empty, { createFolders: false })
  next.file('card.json', JSON.stringify(legacy))
  await writeFile(file('legacy.zip'), await next.generateAsync({ type: 'nodebuffer', compression: 'STORE' }))
  await click('我的卡片')
  await button('打开工程 ZIP').waitFor()
  await page.locator('.hc input[accept=".zip"]').setInputFiles(file('legacy.zip'))
  await page.locator('.hc dialog').waitFor({ state: 'hidden' })
  await ready()
  assert.equal(await page.getByLabel('文字层位置').inputValue(), 'background')
  assert.equal(await page.locator('.hc-layer[data-role=frame]').count(), 0)
  await click('添加签名')
  await ready()
  await page.getByLabel('签名字样').fill('PhotoCut')
  await page.locator('.hc-signature button[type=submit]').click()
  await ready()
  await click('银色')
  await click('上移')
  await click('左移')
  await page.getByRole('slider', { name: '旋转', exact: true }).press('ArrowRight')
  await ready()
  await snap('signature')
  await click('撤销')
  await ready()
  await click('重做')
  await ready()
  await click('添加主题装饰框')
  await page.getByLabel('装饰框风格').waitFor()
  await ready()
  await click('主体')
  await title().fill('轮廓修复')
  await ready()
  const repaired = await JSZip.loadAsync(await save('可编辑工程 ZIP', '.zip', '轮廓修复'))
  const signed = JSON.parse(await repaired.file('card.json').async('text')).layers.at(-1)
  assert.deepEqual([signed.role, signed.signatureText, signed.signatureColor, signed.x, signed.y, signed.rotation],
    ['signature', 'PhotoCut', 'silver', 0.2, 0.31, -7])
  assert.deepEqual(await material(repaired, 'lineart'), mask)
  await click('轮廓')
  await click('从主体重建轮廓')
  await ready()
  await click('主体')
  await click('切换显隐文字')
  await ready()
  await click('切换显隐文字')
  await ready()
  await page.getByLabel('文字层位置').selectOption('foreground')
  await ready()
  assert.deepEqual(await layerOrder(), ['background', 'frame', 'subject', 'lineart', 'text', 'signature'])
  await title().fill('胡爆爆')
  await ready()
  check('Independent text plane, stable nonempty outline, ZIP roundtrip')
}
async function sharedApi() {
  const modal = page.locator('.settings-dialog')
  await back()
  await click('API 设置')
  await modal.getByLabel('API 供应商').selectOption('openai')
  const image = modal.locator('section[aria-labelledby="api-models-title"] select').first()
  await modal.getByLabel('OpenAI API Key').waitFor()
  assert.equal(await image.locator('option').count(), 5)
  await image.selectOption('gpt-image-2.5-flare')
  await modal.getByLabel('OpenAI API Key').fill('synthetic-only')
  await click('保存设置')
  await enter()
  await click('AI 制卡')
  await page.getByText('openai · gpt-image-2.5-flare', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await page.locator('.hc-bar [title="API 设置"]').click()
  await modal.locator('select:enabled').first().waitFor()
  assert.equal(await image.inputValue(), 'gpt-image-2.5-flare')
  assert.equal(await modal.getByLabel('OpenAI API Key').inputValue(), '')
  await image.selectOption('gpt-image-2.6-sunburst')
  await snap('openai')
  await click('保存设置')
  await back()
  await click('API 设置')
  await modal.locator('select:enabled').first().waitFor()
  assert.equal(await image.inputValue(), 'gpt-image-2.6-sunburst')
  await click('取消')
  await enter()
  const sent = []
  const fixture = await sharp({ create: { width: 160, height: 240, channels: 3, background: '#36b' } })
    .png()
    .toBuffer()
  const mock = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    sent.push({
      path: req.url,
      body: Buffer.concat(chunks).toString('latin1'),
      type: req.headers['content-type'],
    })
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ data: [{ b64_json: fixture.toString('base64') }] }))
  })
  await new Promise((resolve) => mock.listen(0, '127.0.0.1', resolve))
  try {
    await page.evaluate(async (port) => {
      await window.nanoDesktop.saveNetworkSettings({ mode: 'direct' })
      await window.nanoDesktop.saveApiSettings({
        provider: 'third-party',
        baseUrl: 'http://127.0.0.1:' + port,
        apiKey: 'local-only',
        imageModel: 'gpt-image-2.6-flare',
        visionModel: 'gpt-5-mini',
      })
    }, mock.address().port)
    const responses = await page.evaluate(
      async (data) => {
        const post = async (url, body) => {
          const resp = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          })
          return resp.ok ? resp.status : await resp.text()
        }
        return [
          await post('/api/generate-character', { prompt: 'mock' }),
          await post('/api/holo/generate', { jobId: 'mock-card', operation: 'back', sourceImage: data }),
        ]
      },
      'data:image/png;base64,' + fixture.toString('base64'),
    )
    assert.deepEqual(responses, [200, 200])
    assert.deepEqual(
      sent.map((x) => x.path),
      ['/v1/images/generations', '/v1/images/edits'],
    )
    assert.ok(sent[1].type.includes('multipart/form-data'))
    assert.ok(sent.every((x) => x.body.includes('gpt-image-2.6-flare')))
    assert.ok(sent[1].body.includes('name="image"'))
  } finally {
    mock.closeAllConnections()
    mock.close()
  }
  check('Shared settings, OpenAI key isolation and Electron GPT Image transport')
}
async function framesAndAlbum() {
  await dimensions(1440, 900)
  const samples = page.locator('.hc-presets button')
  assert.deepEqual(await samples.allTextContents(), ['胡爆爆', 'aespa', 'A2O'])
  assert.ok(await samples.evaluateAll((items) => items.every((b) => b.querySelector('img').naturalWidth > 0)))
  await samples.first().click()
  await page.waitForFunction(() => document.querySelector('.hc aside:last-child input')?.value === '胡爆爆')
  await ready()
  await title().fill('胡爆爆 · 星轨')
  await ready()
  await click('保存')
  await page.locator('.hc-message').filter({ hasText: '已保存到我的卡片' }).waitFor()
  await click('新建示例卡')
  await page.waitForFunction(() => document.querySelector('.hc aside:last-child input')?.value === '胡爆爆')
  await ready()
  await click('日落')
  await page.locator('.hc-layer[data-role=background][data-chosen=true]').waitFor()
  await ready()
  await title().fill('胡爆爆 · 日落')
  await ready()
  await click('保存')
  await page.locator('.hc-message').filter({ hasText: '已保存到我的卡片' }).waitFor()
  for (const [name, style] of [
    ['aespa', 'chrome'],
    ['A2O', 'orbit'],
  ]) {
    await click(name)
    await page.waitForFunction((n) => document.querySelector('.hc aside:last-child input')?.value === n, name)
    await ready()
    assert.deepEqual(
      await page.locator('.hc-layer').evaluateAll((rows) => rows.map((row) => row.dataset.role)),
      ['signature', 'text', 'lineart', 'subject', 'frame', 'background', 'back'],
    )
    await click('装饰框')
    assert.equal(await page.getByLabel('装饰框风格').inputValue(), style)
    await page.waitForTimeout(600)
    await snap(name)
    const before = await canvas().screenshot()
    await click('切换显隐装饰框')
    await ready()
    assert.ok(!before.equals(await canvas().screenshot()))
    await click('撤销')
    await ready()
    await click('展开图层')
    await page.waitForTimeout(760)
    assert.equal((await stats()).yaw, -49)
    await snap(name + '-expanded')
    await click('合拢图层')
    await click('保存')
    await page.locator('.hc-message').filter({ hasText: '已保存到我的卡片' }).waitFor()
  }
  await click('我的卡片')
  await page.waitForFunction(() => {
    const images = [...document.querySelectorAll('.hc-album-cover img')]
    return images.length >= 4 && images.every((im) => im.complete && im.naturalWidth)
  })
  const preview = page.locator('.hc-album-grid').getByRole('button', { name: 'A2O', exact: true })
    .locator('.hc-album-cover[data-landscape=true] img')
  const portrait = page.locator('.hc-album-cover:not([data-landscape=true]) img').first()
  assert.deepEqual(await portrait.evaluate((el) => [el.naturalWidth, el.naturalHeight]), [192, 288])
  assert.deepEqual(await preview.evaluate((el) => [el.naturalWidth, el.naturalHeight]), [288, 192])
  assert.equal(
    await page
      .locator('.hc-album-grid li')
      .evaluateAll((tiles) => new Set(tiles.map((t) => t.offsetLeft)).size),
    4,
  )
  await snap('album')
  await page.locator('.hc-album-grid').getByRole('button', { name: 'aespa', exact: true }).click()
  await page.locator('dialog.hc-album').waitFor({ state: 'hidden' })
  await ready()
  await click('装饰框')
  const theme = page.getByLabel('装饰框风格')
  assert.equal(await theme.inputValue(), 'chrome')
  await theme.selectOption('sunset')
  await page.waitForFunction(() => document.querySelector('.hc aside:last-child select').value === 'sunset')
  await ready()
  await click('撤销')
  await ready()
  assert.equal(await theme.inputValue(), 'chrome')
  await click('新建示例卡')
  await page.getByLabel('卡名', { exact: true }).waitFor()
  await ready()
  await click('装饰框')
  assert.equal(await theme.inputValue(), 'stellar')
  await click('日落')
  await page.locator('.hc-layer[data-role=background][data-chosen=true]').waitFor()
  await ready()
  await click('装饰框')
  assert.equal(await theme.inputValue(), 'sunset')
  await snap('sunset')
  await click('主体')
  await title().fill('日落')
  await saved()
  check('All themed samples, frame editing, undo, four-column album and landscape ratio')
}
async function run() {
  await start()
  await enter()
  await button('展开图层').waitFor()
  await page.getByLabel('文字层位置').waitFor()
  await page.waitForFunction(() => {
    const images = document.querySelectorAll('.hc-presets img')
    return images.length >= 2 && Array.from(images).every((image) => image.complete && image.naturalWidth > 0)
  })
  check('PhotoCut branding, preset thumbnails, layer expansion and text controls')
  await snap('studio')
  assert.equal(result.requests, 0)
  check('H01')
  for (const [name, n] of [
    ['left', -6],
    ['right', 6],
    ['edge', 18],
    ['back', 36],
  ]) {
    await canvas().press('r')
    for (let i = 0; i < Math.abs(n); i++) await canvas().press(n < 0 ? 'ArrowLeft' : 'ArrowRight')
    await page.waitForTimeout(100)
    await snap(name)
  }
  await canvas().press('r')
  const raw = async (name) =>
    sharp(file(name + '.png'))
      .extract({ left: 470, top: 110, width: 480, height: 700 })
      .removeAlpha()
      .raw()
      .toBuffer()
  const front = await raw('studio')
  result.difference = {}
  for (const name of ['left', 'right', 'edge', 'back']) {
    const other = await raw(name)
    const diff = front.reduce((sum, x, i) => sum + Math.abs(x - other[i]), 0) / front.length
    assert.ok(diff > 1)
    result.difference[name] = diff
  }
  check('H04')
  await click('展开图层')
  await page.waitForTimeout(750)
  assert.equal((await stats()).spread, 1)
  await snap('expanded')
  await canvas().press('ArrowRight')
  assert.equal((await stats()).yaw, -44)
  const expandedExport = await save('正面 PNG', '-front.png')
  assert.equal((await stats()).spread, 1)
  await click('合拢图层')
  await page.waitForTimeout(750)
  assert.equal((await stats()).spread, 0)
  assert.equal((await stats()).yaw, 0)
  await rename(file('胡爆爆-front.png'), file('expanded-front.png'))
  await click('翻面')
  await click('展开图层')
  await page.waitForTimeout(700)
  await click('主体')
  assert.equal((await stats()).yaw, -49)
  await click('合拢图层')
  await page.waitForTimeout(700)
  assert.equal(Math.abs((await stats()).yaw), 180)
  await click('复位')
  check('3D expansion, navigation and collapse')
  for (const [label, ext] of [
    ['正面 PNG', '-front.png'],
    ['背面 PNG', '-back.png'],
  ]) {
    const data = await save(label, ext)
    const img = sharp(data)
    if (ext === '-front.png') assert.deepEqual(data, expandedExport)
    const { width, height } = await img.metadata()
    assert.deepEqual([width, height], [1024, 1536])
    const stats = await img.stats()
    assert.ok(stats.channels[0].stdev > 15)
  }
  const big = await sharp(await save('正面 2× PNG', '-2x.png')).metadata()
  assert.deepEqual([big.width, big.height], [2048, 3072])
  const html = (await save('离线交互 HTML', '.html')).toString('utf8')
  assert.ok(html.includes('Holo Card Studio contributors') && html.includes('three.js authors'))
  assert.ok(!/synthetic-only|x-gemini-api-key|nanoDesktop/.test(html) && !html.includes('/api/holo/generate'))
  const zip = await JSZip.loadAsync(await save('可编辑工程 ZIP', '.zip'), { checkCRC32: true })
  assert.equal(JSON.parse(await zip.file('card.json').async('text')).layers.length, 7)
  check('H08 files')
  await textLayers(zip)
  await sharedApi()
  if (!process.env.HOLO_SHORT) await perf()
  await dimensions(1280, 720)
  await snap('720')
  await page.locator('.hc-bar [title="主题"]').click()
  await click('EN')
  await dimensions(920, 650)
  await page.locator('.hc-bottom [title="Properties"]').click()
  await snap('compact')
  await page.keyboard.press('Escape')
  await click('中')
  await page.locator('.hc-bar [title="主题"]').click()
  await dimensions(1440, 900)
  check('H10')
  if (!process.env.HOLO_SHORT) await switches()
  await editAndReopen()
  await framesAndAlbum()
  await mockAi()
  await back()
  await click('导入导出')
  await click('导出运行包 (.zip)')
  await page.getByText('已导出实时运行包 (.zip)', { exact: true }).first().waitFor()
  await page.waitForTimeout(500)
  const rig = file((await readdir(out)).find((f) => f.endsWith('_nanolive2d.zip')))
  const bundle = await JSZip.loadAsync(await readFile(rig), { checkCRC32: true })
  assert.equal(JSON.parse(await bundle.file('rig.model.json').async('text')).parts.length, 37)
  await page.locator('input[accept=".zip,.psd"]').setInputFiles(rig)
  await page
    .getByText(/已导入.*37/)
    .first()
    .waitFor()
  await snap('rig-roundtrip')
  check('H12 rig ZIP')
  assert.deepEqual(result.errors, [])
  await app.close()
  app = null
  await offline()
}
try {
  await run()
} catch (err) {
  result.failed = true
  console.error(err)
  if (page && !page.isClosed()) {
    await snap('failure').catch(() => {})
    console.log((await page.locator('body').innerText()).slice(-800))
  }
  process.exitCode = 1
} finally {
  await writeFile(file('result.json'), JSON.stringify(result, null, 2))
  if (app) await app.close()
}
