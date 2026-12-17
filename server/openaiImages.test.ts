import assert from 'node:assert/strict'
import test from 'node:test'
import { OPENAI_IMAGE_MODELS, supportsImageModel } from '../src/types/portrait.js'
import { fetchProviderModels } from './nanoBananaRequest.js'
import {
  decomposeCharacterPipeline,
  generateCharacterWithNB3,
  testGeminiConnection,
  resolveModels,
  type GeminiConfig,
} from './nanoBanana.js'
import { executeCardJob } from './holo.js'

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGBgAAAABQABpfZFQAAAAABJRU5ErkJggg=='
const sourceImage = 'data:image/png;base64,' + png
const success = () => Response.json({ data: [{ b64_json: png }] })
const config: GeminiConfig = {
  provider: 'openai',
  apiKey: 'offline-fixture-only',
  baseUrl: 'https://ignored.invalid',
}

test('official catalog separates image IDs without restricting language model families', async () => {
  const result = await fetchProviderModels({ ...config, provider: 'openai' }, async (url, init) => {
    assert.equal(String(url), 'https://api.openai.com/v1/models')
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer ' + config.apiKey)
    return Response.json({
      data: [...OPENAI_IMAGE_MODELS, 'gpt-5-mini', 'gpt-image-3', 'banana3', 'custom-lm'].map((id) => ({ id })),
    })
  })
  assert.deepEqual(result, { imageModels: OPENAI_IMAGE_MODELS, languageModels: ['gpt-5-mini', 'custom-lm'] })
  assert.equal(supportsImageModel('google', 'gpt-image-2'), false)
  assert.equal(supportsImageModel('third-party', 'vendor/gpt-image-2.5'), true)
  assert.equal(supportsImageModel('openai', 'gpt-image-2.6'), false)
  assert.throws(() => resolveModels({ ...config, imageModel: 'banana3' }))
})

test('five official image IDs use JSON for prompts and multipart for registered edits in both workspaces', async () => {
  for (const imageModel of OPENAI_IMAGE_MODELS) {
    const requests: Request[] = []
    const cfg: GeminiConfig = {
      ...config,
      imageModel,
      providerFetch: async (url, init) => {
        requests.push(new Request(url, init))
        return success()
      },
    }
    const portrait = await generateCharacterWithNB3(cfg, {
      prompt: 'fixture',
      aspectRatio: '3:4',
      imageSize: '1K',
    })
    assert.equal(portrait.imageUrl, sourceImage)
    assert.equal(requests[0].url, 'https://api.openai.com/v1/images/generations')
    const json = await requests[0].json()
    assert.equal(json.model, imageModel)
    assert.equal(json.size, '960x1280')
    assert.equal(json.background, imageModel === 'gpt-image-2' ? undefined : 'transparent')
    await generateCharacterWithNB3(cfg, { prompt: 'fixture', referenceImage: sourceImage })
    const result = await executeCardJob(cfg, {
      operation: 'subject',
      sourceImage,
      jobId: 'cutout',
      imageSize: '2K',
    })
    assert.equal(result.images[0].role, 'subject')
    await assert.rejects(executeCardJob(cfg, { operation: 'split', sourceImage, jobId: 'split' }), /分别请求/)
    assert.equal(requests.length, 3)
    await executeCardJob(cfg, {
      operation: 'artwork',
      sourceImage,
      styleImage: sourceImage,
      logoImage: sourceImage,
      prompt: 'style',
      jobId: 'trio',
    })
    for (const [index, req] of requests.entries()) {
      assert.equal(req.headers.get('authorization'), 'Bearer ' + config.apiKey)
      assert.equal(req.redirect, 'error')
      if (index === 0) continue
      assert.equal(req.url, 'https://api.openai.com/v1/images/edits')
      const form = await req.formData()
      assert.equal(form.get('model'), imageModel)
      if (index === 3) assert.equal(form.getAll('image[]').length, 3)
      else assert.equal(Buffer.from(await (form.get('image') as File).arrayBuffer()).toString('base64'), png)
      if (index === 2) assert.equal(form.get('size'), '1536x2304')
    }
  }
})

test('vision and fast Live2D splitting use chat plus one edit per actual part', async () => {
  const requests: Request[] = []
  const cfg: GeminiConfig = {
    ...config,
    providerFetch: async (url, init) => {
      requests.push(new Request(url, init))
      return String(url).endsWith('/chat/completions')
        ? Response.json({ choices: [{ message: { content: '{"landmarks":{}}' } }] })
        : success()
    },
  }
  assert.match((await testGeminiConnection(cfg)).message, /OpenAI/)
  const result = await decomposeCharacterPipeline(cfg, sourceImage, { mode: 'fast-layered' }, () => {})
  assert.equal(requests[1].url, 'https://api.openai.com/v1/chat/completions')
  assert.equal((await requests[1].json()).messages[0].content[1].image_url.url, sourceImage)
  assert.ok(result.parts.length >= 4 && result.parts.every((p) => p.source === 'gpt-image'))
  assert.equal(requests.length, 2 + result.parts.length)
  assert.ok(requests.slice(2).every((r) => r.url === 'https://api.openai.com/v1/images/edits'))
})

test('gateway aliases, cancellation and 8K rejection do not replay requests or leak errors', async () => {
  const requests: string[] = []
  const cfg: GeminiConfig = {
    ...config,
    provider: 'third-party',
    baseUrl: 'https://relay.invalid/prefix/v1',
    imageModel: 'gpt-image-2.6',
    providerFetch: async (url) => {
      requests.push(String(url))
      return Response.json({ error: { message: config.apiKey } }, { status: 403 })
    },
  }
  await assert.rejects(generateCharacterWithNB3(cfg, { prompt: 'fixture', imageSize: '8K' }), /8K/)
  const ac = new AbortController()
  ac.abort()
  await assert.rejects(generateCharacterWithNB3(cfg, { prompt: 'fixture' }, ac.signal), {
    name: 'AbortError',
  })
  await assert.rejects(
    generateCharacterWithNB3(cfg, { prompt: 'fixture' }),
    (e: Error) => e.message.includes('403') && !e.message.includes(config.apiKey),
  )
  assert.deepEqual(requests, ['https://relay.invalid/prefix/v1/images/generations'])
})
