import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { _electron } from 'playwright-core'

const profile = await mkdtemp(path.join(tmpdir(), 'photocut-models-'))
const listen = async server => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return server.address().port
}
const probe = createServer()
const port = await listen(probe)
await new Promise(resolve => probe.close(resolve))
const env = { ...process.env, NANOLIVE2D_USER_DATA: profile, NANOLIVE2D_SMOKE_HTTP_PORT: String(port), DESKTOP_URL: '' }
delete env.ELECTRON_RUN_AS_NODE
const list = Array.from({ length: 600 }, (_, i) => ({ id: 'vendor/model-' + i, supported_endpoint_types: ['responses'] }))
const mock = createServer((req, res) => {
  res.setHeader('Content-Type', 'application/json')
  if (req.url === '/v1beta/models') return res.end(JSON.stringify({ models: [{ name: 'models/custom' }] }))
  assert.equal(req.url, '/v1/models')
  res.end(JSON.stringify({ data: [{ id: 'gpt-6-sol' }, { id: 'gpt-image-2.5-sunburst' },
    'sora-2', 'whisper-1', { id: 'opaque', output_modalities: ['image'] }, ...list] }))
})
const baseUrl = 'http://127.0.0.1:' + await listen(mock)
let app
try {
  for (const first of [true, false]) {
    app = await _electron.launch({ executablePath: path.resolve(process.argv[2]), args: [], env })
    const page = await app.firstWindow()
    page.setDefaultTimeout(10000)
    const click = name => page.getByRole('button', { name, exact: true }).click()
    await page.locator('.studio-modes').waitFor()
    if (first) await page.evaluate(async baseUrl => {
      await window.nanoDesktop.saveNetworkSettings({ mode: 'direct' })
      await window.nanoDesktop.saveApiSettings({ provider: 'third-party', baseUrl, apiKey: 'fixture-only',
        imageModel: 'gpt-image-2.5-sunburst', visionModel: 'gpt-image-2.5-sunburst',
        languageModels: ['gpt-image-2.5-sunburst', 'sora-2', 'gpt-6-sol', 'whisper-1'] })
    }, baseUrl)
    await click('API 设置')
    const dialog = page.locator('.settings-dialog')
    await dialog.locator('input[type=url]').waitFor()
    const pickers = dialog.locator('section[aria-labelledby="api-models-title"] select')
    const language = pickers.nth(1)
    await language.waitFor()
    const options = language.locator('option')
    if (first) {
      assert.deepEqual(await options.allTextContents(), ['gpt-6-sol'])
      await click('获取模型')
      await dialog.getByText(/语言模型可选 602/).waitFor()
    }
    assert.deepEqual(await options.allTextContents(), ['models/custom', 'gpt-6-sol', ...list.map(item => item.id)])
    assert.equal(await pickers.first().locator('option').count(), 1)
    assert.equal(await language.inputValue(), first ? 'gpt-6-sol' : 'vendor/model-599')
    if (first) {
      await language.selectOption('vendor/model-599')
      await click('保存设置')
      await dialog.waitFor({ state: 'hidden' })
    } else {
      await dialog.locator('input[type=password]').first().fill('another-fixture')
      assert.equal(await options.count(), 1)
      await dialog.locator('input[type=url]').fill(baseUrl + '/new')
      assert.equal(await language.inputValue(), '')
    }
    await app.close()
    app = null
  }
  console.log('PASS 602 language options, mixed cache, saved selection after restart, key/site isolation')
} finally {
  if (app) await app.close()
  mock.close()
  await rm(profile, { recursive: true, force: true, maxRetries: 3 })
}
