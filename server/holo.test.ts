import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseCardJob, executeCardJob, CardJobError, cardFailure } from './holo.js'
import worker from '../worker/index.js'

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='
const sourceImage = 'data:image/png;base64,' + png
const artwork = { jobId: 'demo', operation: 'artwork' as const, prompt: 'stars' }
const split = { jobId: 'layers', operation: 'split' as const, sourceImage }
test('invalid inputs are rejected before sending', () => {
  for (const invalid of [
    {},
    { ...artwork, operation: 'unknown' },
    { ...artwork, prompt: ' ' },
    { ...artwork, imageSize: '8K' },
    { ...split, sourceImage: 'https://invalid' },
    { ...split, sourceImage: sourceImage.replace('png', 'jpeg') },
    { ...split, jobId: ' ' },
    { ...artwork, sourceImage, styleImage: sourceImage },
    { ...split, styleImage: sourceImage, logoImage: sourceImage },
    { ...artwork, sourceImage, styleImage: sourceImage, logoImage: 'invalid' },
  ]) {
    assert.throws(() => parseCardJob(invalid), CardJobError)
  }
})
test('artwork forwards character, scene and logo in order', async () => {
  const refs = [sourceImage, sourceImage.replace('CAQAA', 'CAQAB'), sourceImage.replace('CAQAA', 'CAQAC')]
  let body: any
  await executeCardJob({
    provider: 'third-party', apiKey: 'synthetic', imageModel: 'gemini-nano-banana-3',
    baseUrl: 'https://mock.invalid',
    providerFetch: async (_, init) => {
      body = JSON.parse(String(init?.body))
      return Response.json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: png } }] } }] })
    },
  }, { ...artwork, sourceImage: refs[0], styleImage: refs[1], logoImage: refs[2] })
  const parts = body.contents[0].parts
  assert.deepEqual(parts.slice(0, 3).map((p: any) => p.inlineData.data), refs.map(r => r.split(',')[1]))
  assert.match(parts[3].text, /Image 1.*image 2.*image 3/i)
})
test('worker uses shared validation and refuses relay', async () => {
  for (const [body, status] of [
    [{}, 400],
    [{ provider: 'third-party' }, 501],
  ] as const) {
    const result = await worker.fetch(
      new Request('https://local.invalid/api/holo/generate', { method: 'POST', body: JSON.stringify(body) }),
      { ASSETS: { fetch: async () => Response.error() }, GEMINI_API_KEY: 'mock' },
    )
    assert.equal(result.status, status)
  }
})
test('duplicate stays local, abort reaches provider and timeout is sanitized', async () => {
  let calls = 0
  const cfg = {
    provider: 'third-party' as const,
    imageModel: 'gemini-nano-banana-3',
    baseUrl: 'https://mock.invalid',
    apiKey: 'synthetic',
    providerFetch: async (_: unknown, init?: RequestInit) => {
      calls++
      return new Promise<Response>((_, reject) =>
        init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason)),
      )
    },
  }
  const ac = new AbortController()
  const task = executeCardJob(cfg, artwork, ac.signal)
  await assert.rejects(executeCardJob(cfg, artwork), { status: 409 })
  ac.abort()
  await assert.rejects(task, { name: 'AbortError' })
  assert.equal(calls, 1)
  const result = await executeCardJob(
    { ...cfg, providerFetch: async () => new Response('synthetic', { status: 504 }) },
    artwork,
  ).catch(cardFailure)
  assert.ok('status' in result && result.status === 504)
})
test('each operation validates its required input independently', () => {
  assert.throws(() => parseCardJob({ ...artwork, operation: 'back' }), CardJobError)
  assert.equal(parseCardJob({ ...split, operation: 'back' }).sourceImage, sourceImage)
  assert.equal(parseCardJob({ ...artwork, operation: 'background' }).operation, 'background')
  assert.equal(parseCardJob({ ...split, operation: 'subject' }).sourceImage, sourceImage)
  assert.equal(parseCardJob({ ...artwork, sourceImage }).sourceImage, sourceImage)
  assert.equal(parseCardJob({ ...split, prompt: ' retain ornaments ' }).prompt, 'retain ornaments')
})

test('desktop card route gates access, preserves candidates and never replays failed requests', async () => {
  const { createStudioApp } = await import('./index.js')
  const { createServer: makeServer } = await import('node:http')
  const http = makeServer()
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve))
  const address = http.address()
  assert.ok(address && typeof address === 'object')
  const origin = `http://127.0.0.1:${address.port}`
  let key = ''
  let calls = 0
  let provider: 'google' | 'third-party' = 'third-party'
  let response = () =>
    Response.json({
      candidates: [
        {
          content: {
            parts: [
              { inlineData: { mimeType: 'image/png', data: png } },
              { inline_data: { mime_type: 'image/png', data: png } },
            ],
          },
        },
      ],
    })
  const app = createStudioApp({
    origin,
    distDir: 'unused-holo-test-dist',
    requestToken: 'pet',
    studioToken: 'studio',
    getConfig: () => ({
      provider,
      apiKey: key,
      imageModel: 'gemini-nano-banana-3',
      baseUrl: provider === 'google' ? undefined : 'https://relay.invalid',
    }),
    providerFetch: async () => {
      calls++
      return response()
    },
    launchPet: async () => {},
    closePet: () => {},
    petIsRunning: () => false,
  })
  http.on('request', app)
  const post = (jobId: string, token = 'studio', from = origin) =>
    fetch(`${origin}/api/holo/generate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: from, 'x-nano-desktop-session': token },
      body: JSON.stringify({ ...split, jobId }),
    })
  try {
    assert.equal((await post('pet-job', 'pet')).status, 403)
    assert.equal((await post('foreign-job', 'studio', 'https://foreign.invalid')).status, 403)
    assert.equal((await post('missing-key')).status, 400)
    assert.equal(calls, 0)
    key = 'synthetic-secret'
    const multi = await post('relay-multi')
    assert.equal(multi.status, 200)
    const payload = await multi.json()
    assert.equal(payload.jobId, 'relay-multi')
    assert.equal(payload.images.length, 2)
    assert.equal(calls, 1)
    response = () => Response.json({ error: { code: 'no_available_channel', message: key } }, { status: 503 })
    const unavailable = await post('relay-error')
    assert.equal(unavailable.status, 503)
    assert.ok(!(await unavailable.text()).includes(key))
    assert.equal(calls, 2)
    provider = 'google'
    response = () =>
      Response.json({
        id: 'mock',
        status: 'completed',
        steps: [{ type: 'model_output', content: [{ type: 'image', mime_type: 'image/png', data: png }] }],
      })
    const single = await post('google-single')
    assert.equal(single.status, 200)
    const result = await single.json()
    assert.equal(result.images.length, 1)
    assert.equal(result.images[0].role, 'artwork')
    assert.ok(result.warnings.length > 0)
    assert.equal(calls, 3)
    response = () => Response.json({ id: 'mock-empty', status: 'completed', steps: [] })
    assert.equal((await post('google-empty')).status, 502)
    assert.equal(calls, 4)
    response = () =>
      Response.json({
        id: 'mock-multi',
        status: 'completed',
        steps: [
          {
            type: 'model_output',
            content: Array.from({ length: 3 }, () => ({ type: 'image', mime_type: 'image/png', data: png })),
          },
        ],
      })
    const google = await (await post('google-multi')).json()
    assert.deepEqual(
      google.images.map((candidate: { role: string }) => candidate.role),
      ['background', 'subject', 'middle'],
    )
    provider = 'third-party'
    response = () =>
      Response.json({
        candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: png } }] } }],
      })
    const relay = await (await post('relay-single')).json()
    assert.equal(relay.images[0].role, 'artwork')
    assert.equal(calls, 6)
  } finally {
    http.closeAllConnections()
    await new Promise<void>((resolve) => http.close(() => resolve()))
  }
})
