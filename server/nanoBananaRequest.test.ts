import assert from 'node:assert/strict';
import test from 'node:test';
import { fetchGeminiCompatibleModels, fetchProviderModels, generateThirdPartyChat, generateThirdPartyContent, ThirdPartyTransportError } from './nanoBananaRequest.js';

const FIXTURE_KEY = 'synthetic-model-list-key';

test('third-party model listing sends one bounded GET and refuses redirects', async (t) => {
  let requestUrl = '';
  let requestInit: RequestInit | undefined;
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    requestUrl = String(input);
    requestInit = init;
    return Response.json({ models: [
      { name: 'models/image-model', displayName: 'Image model', supportedGenerationMethods: ['generateImages'] },
      { name: 'models/language-model', supportedGenerationMethods: ['generateContent'] },
    ] });
  });

  const result = await fetchGeminiCompatibleModels({
    provider: 'third-party', baseUrl: 'https://api.example.test/v1beta/', apiKey: ` ${FIXTURE_KEY} `,
  });

  assert.equal(requestUrl, 'https://api.example.test/v1beta/models');
  assert.equal(requestInit?.method, 'GET');
  assert.equal(requestInit?.redirect, 'error');
  assert.equal(new Headers(requestInit?.headers).get('x-goog-api-key'), FIXTURE_KEY);
  assert.equal(result.models.length, 2);
  assert.equal(result.models[0].displayName, 'Image model');
});

test('Google model listing uses the official endpoint', async (t) => {
  let requestUrl = '';
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
    requestUrl = String(input);
    return Response.json({ models: [] });
  });

  await fetchGeminiCompatibleModels({ provider: 'google', apiKey: FIXTURE_KEY });
  assert.equal(requestUrl, 'https://generativelanguage.googleapis.com/v1beta/models');
});

test('model listing rejects oversized declared response bodies', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response('{}', {
    headers: { 'content-length': String(2 * 1024 * 1024 + 1) },
  }));

  await assert.rejects(
    fetchGeminiCompatibleModels({ provider: 'google', apiKey: FIXTURE_KEY }),
    /response is too large/,
  );
});

test('model listing rejects oversized streamed response bodies', async (t) => {
  const body = new Uint8Array(2 * 1024 * 1024 + 1);
  t.mock.method(globalThis, 'fetch', async () => new Response(new ReadableStream({
    start(controller) { controller.enqueue(body); controller.close(); },
  })));

  await assert.rejects(
    fetchGeminiCompatibleModels({ provider: 'google', apiKey: FIXTURE_KEY }),
    /response is too large/,
  );
});
test('desktop model listing uses the injected transport and preserves HTTP errors', async (t) => {
  const nodeFetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected Node fetch'); });
  const desktopFetch: typeof fetch = t.mock.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    assert.equal(String(input), 'https://generativelanguage.googleapis.com/v1beta/models');
    assert.equal(new Headers(init?.headers).get('x-goog-api-key'), FIXTURE_KEY);
    return Response.json({}, { status: 403 });
  });
  await assert.rejects(fetchGeminiCompatibleModels({ provider: 'google', apiKey: FIXTURE_KEY }, desktopFetch), /HTTP 403/);
  assert.equal(nodeFetch.mock.callCount(), 0);
});

test('Google model list reports API_KEY_INVALID without forwarding upstream error text', async () => {
  const result = fetchGeminiCompatibleModels({ provider: 'google', apiKey: FIXTURE_KEY }, async () => Response.json({
    error: { status: 'INVALID_ARGUMENT', message: `Unexpected key echo ${FIXTURE_KEY}`, details: [{ reason: 'API_KEY_INVALID' }] },
  }, { status: 400 }));
  await assert.rejects(result, (err: Error) => {
    assert.match(err.message, /HTTP 400.*API_KEY_INVALID/);
    assert.doesNotMatch(err.message, /Unexpected key echo|synthetic-model-list-key/);
    return true;
  });
});

test('Google model list distinguishes failed preconditions from an invalid key', async () => {
  await assert.rejects(fetchGeminiCompatibleModels({ provider: 'google', apiKey: FIXTURE_KEY }, async () => Response.json({
    error: { status: 'FAILED_PRECONDITION' },
  }, { status: 400 })), /HTTP 400.*FAILED_PRECONDITION/);
});


test('third-party discovery keeps language models across both catalogs and separates media', async () => {
  const requests: string[] = [];
  const result = await fetchProviderModels({ provider: 'apilink', baseUrl: 'https://relay.example.test/prefix/v1/', apiKey: FIXTURE_KEY }, async (input, init) => {
    const url = String(input);
    requests.push(url);
    const headers = new Headers(init?.headers);
    assert.equal(init?.redirect, 'error');
    if (url.endsWith('/v1beta/models')) {
      assert.equal(headers.get('x-goog-api-key'), FIXTURE_KEY);
      assert.equal(headers.get('Authorization'), null);
      return Response.json({ models: [
        { name: 'gemini-nano-banana-3' },
        { name: 'models/gemini-flash', supportedGenerationMethods: ['generateContent'] },
        { name: 'gemini-embedding', supportedGenerationMethods: ['embedContent'] },
        { name: 'gpt-text', supportedGenerationMethods: ['generateContent'] },
      ] });
    }
    assert.equal(headers.get('Authorization'), 'Bearer ' + FIXTURE_KEY);
    assert.equal(headers.get('x-goog-api-key'), null);
    return Response.json({ data: [
      { id: 'gpt-text', supported_endpoint_types: ['openai'] },
      { id: 'vendor/deepseek-chat' },
      { id: 'gemini-flash' },
      { id: 'gemini-chat-only' },
      { id: 'gemini-nano-banana-3', supported_endpoint_types: ['openai'] },
      { id: 'gpt-image-2' },
      { id: 'vendor-tts', supported_endpoint_types: ['openai'] },
      { id: 'unknown-video-alias', supported_endpoint_types: ['openai-video'] },
      { id: 'other-image-alias', supported_endpoint_types: ['openai', 'image-generation'] },
    ] });
  });
  assert.deepEqual(requests, ['https://relay.example.test/prefix/v1beta/models', 'https://relay.example.test/prefix/v1/models']);
  assert.deepEqual(result, { imageModels: ['gemini-nano-banana-3', 'gpt-image-2'], languageModels: [
    'models/gemini-flash', 'gpt-text', 'vendor/deepseek-chat', 'gemini-flash', 'gemini-chat-only',
  ] });
});

test('language picker follows more than 20 pages per protocol and deduplicates only exact IDs', async () => {
  const result = await fetchProviderModels({ provider: 'third-party', baseUrl: 'https://relay.example.test', apiKey: FIXTURE_KEY }, async input => {
    const url = new URL(String(input));
    const google = url.pathname.startsWith('/v1beta/');
    const page = Number(url.searchParams.get(google ? 'pageToken' : 'after') || 1);
    const next = String(page + 1);
    return google
      ? Response.json({ models: [{ name: 'models/vendor-' + page, supportedGenerationMethods: ['custom'] }], ...(page < 25 && { nextPageToken: next }) })
      : Response.json({ data: ['gpt-6-sol', { id: 'vendor-' + page, supported_endpoint_types: ['responses'] }, {}, null, ''], has_more: page < 25, last_id: next });
  });
  assert.equal(result.languageModels.length, 51);
  assert(result.languageModels.includes('models/vendor-25'));
  assert(result.languageModels.includes('vendor-25'));
  assert.equal(result.partial, undefined);
});

test('language models can understand pictures but media-only outputs and specialized endpoints are excluded', async () => {
  const result = await fetchProviderModels({ provider: 'third-party', baseUrl: 'https://relay.example.test', apiKey: FIXTURE_KEY }, async input =>
    String(input).includes('/v1beta/') ? Response.json({ models: [
      { name: 'models/custom-a', supportedGenerationMethods: ['embedContent'] },
      { name: 'models/custom-b', supportedGenerationMethods: ['generateImages'] },
      { name: 'models/opaque-c' },
      { name: 'models/gemini-flash', inputModalities: ['TEXT', 'IMAGE'], outputModalities: ['TEXT'] },
    ] }) : Response.json({ data: [
      'gpt-6-sol', 'vendor/qwen-vl', 'deepseek-chat', 'claude-sonnet', 'vendor/nano-banana-pro',
      'sora-2', 'kling-v2', 'veo3', 'flux.1', 'wan2.2-i2v', 'whisper-1', 'gpt-4o-mini-tts', 'text-embedding-3-small',
      { id: 'opaque-a', architecture: { output_modalities: ['image'] } },
      { id: 'custom-b' },
      { id: 'opaque-b', model_type: 'reranker' },
      { id: 'opaque-c', supported_endpoint_types: ['openai', 'video-generation'] },
      { id: 'vendor/my-llm', supported_endpoint_types: ['responses'], input_modalities: ['image', 'text'] },
    ] }));
  assert.deepEqual(result.languageModels, ['models/gemini-flash', 'gpt-6-sol', 'vendor/qwen-vl', 'deepseek-chat', 'claude-sonnet', 'vendor/my-llm']);
});

test('model discovery stops when a pagination cursor repeats', async () => {
  await assert.rejects(fetchProviderModels({ provider: 'openai', apiKey: FIXTURE_KEY }, async () =>
    Response.json({ data: ['repeated'], has_more: true })), /分页/);
});

test('third-party discovery works with one protocol and retains errors when both reject', async () => {
  const config = { provider: 'third-party', baseUrl: 'https://relay.example.test', apiKey: FIXTURE_KEY };
  const error = () => Response.json({ error: { message: FIXTURE_KEY } }, { status: 403 });
  assert.deepEqual(await fetchProviderModels(config, async (url) => String(url).includes('/v1beta/') ? error() : Response.json({ data: [{ id: 'gpt-text' }] })), { imageModels: [], languageModels: ['gpt-text'], partial: true });
  assert.deepEqual(await fetchProviderModels(config, async (url) => String(url).includes('/v1beta/') ? Response.json({models: [{ name: 'gemini-nano-banana-3' }]}) : error()), { imageModels: ['gemini-nano-banana-3'], languageModels: [], partial: true });
  await assert.rejects(fetchProviderModels(config, async () => error()), (err: Error) => {
    assert.match(err.message, /HTTP 403.*HTTP 403/);
    assert.ok(!err.message.includes(FIXTURE_KEY));
    return true;
  });
});

test('a rejected vision request gives a model-capability hint without echoing the provider body', async () => {
  await assert.rejects(generateThirdPartyChat({
    apiKey: FIXTURE_KEY, baseUrl: 'https://relay.example.test',
    providerFetch: async () => Response.json({ error: { message: FIXTURE_KEY } }, { status: 400 }),
  }, { model: 'text-only', prompt: 'describe colors', image: { data: 'synthetic', mimeType: 'image/png' } }), (err: Error) => {
    assert.match(err.message, /HTTP 400.*图像输入/);
    assert.ok(!err.message.includes(FIXTURE_KEY));
    return true;
  });
});


test('model discovery follows both catalogs and never offers Banana 2 or Pro in the image picker', async () => {
  const listed = Array.from({ length: 510 }, (_, i) => ({ id: 'unfamiliar-family-' + i }));
  const result = await fetchProviderModels({ provider: 'third-party', baseUrl: 'https://relay.example.test', apiKey: FIXTURE_KEY }, async (input) => {
    const url = new URL(String(input));
    if (url.pathname.includes('/v1beta/')) {
      return url.searchParams.get('pageToken') === 'next-gemini'
        ? Response.json({ models: [{ name: 'models/gemini-flash', supportedGenerationMethods: ['generateContent'] }] })
        : Response.json({ models: [{ name: 'gemini-nano-banana-2.1' }, { name: 'gemini-3-pro-image' }], nextPageToken: 'next-gemini' });
    }
    if (url.searchParams.get('after') === 'next-openai') return Response.json({ data: [
      { id: 'another-lm' },
      { id: 'voice-and-chat', supported_endpoint_types: ['speech', 'chat_completions'] },
      { id: 'photo-generator', supported_endpoint_types: ['image-generation'] },
    ] });
    return Response.json({ data: listed, has_more: true, last_id: 'next-openai' });
  });
  assert.deepEqual(result.imageModels, []);
  assert.equal(result.languageModels.length, 513);
  assert(result.languageModels.includes(listed.at(-1)!.id));
  assert(result.languageModels.includes('another-lm'));
  assert(result.languageModels.includes('voice-and-chat'));
  assert(!result.languageModels.includes('photo-generator'));
});


test('image transport distinguishes an early connection close from an interrupted download and never replays', async () => {
  const model = 'gemini-nano-banana-3';
  const request = { model, parts: [{ text: 'offline fixture' }], image: {} };
  const config = { baseUrl: 'https://relay.example.test', apiKey: FIXTURE_KEY };
  let calls = 0;
  await assert.rejects(generateThirdPartyContent({ ...config, providerFetch: async () => {
    calls++;
    throw new Error('net::ERR_CONNECTION_CLOSED');
  } }, request), (err: unknown) => err instanceof ThirdPartyTransportError && err.stage === 'request'
    && err.networkCode === 'ERR_CONNECTION_CLOSED' && /提前关闭/.test(err.message));
  await assert.rejects(generateThirdPartyContent({ ...config, providerFetch: async () => {
    calls++;
    const body = new ReadableStream({ start(controller) {
      controller.error(new Error(FIXTURE_KEY, { cause: { code: 'ERR_CONTENT_LENGTH_MISMATCH' } }));
    } });
    return new Response(body, { headers: { 'content-type': 'application/json' } });
  } }, request), (err: unknown) => err instanceof ThirdPartyTransportError && err.stage === 'response'
    && err.networkCode === 'ERR_CONTENT_LENGTH_MISMATCH' && !err.message.includes(FIXTURE_KEY));
  assert.equal(calls, 2);
});

test('Banana 3 can be discovered in the OpenAI catalog alone, without renaming the supplier ID', async () => {
  const config = { provider: 'third-party', baseUrl: 'https://relay.example.test', apiKey: FIXTURE_KEY };
  const alias = 'Partner/Nano_Banana3';
  const result = await fetchProviderModels(config, async (input) => String(input).includes('/v1beta/')
    ? new Response(null, { status: 404 })
    : Response.json({ data: [
      { id: alias, supported_endpoint_types: ['gemini', 'openai'] },
      { id: 'banana3' }, { id: 'gemini-nano-banana-2.1' }, { id: 'gemini-3-pro-image' },
      { id: 'gemini-3.1-flash-image' }, { id: 'banana30' , supported_endpoint_types: ['image-generation'] },
      { id: 'custom-vision-model', supported_endpoint_types: ['openai'] },
    ] }));
  assert.deepEqual(result, { imageModels: [alias, 'banana3'], languageModels: [
    'custom-vision-model',
  ], partial: true });
  await generateThirdPartyContent({ ...config, providerFetch: async (input) => {
    assert.equal(String(input), 'https://relay.example.test/v1beta/models/Partner%2FNano_Banana3:generateContent');
    return Response.json({ candidates: [{ content: { parts: [{ inlineData: { data: 'dGVzdA==', mimeType: 'image/png' } }] } }] });
  } }, { model: alias, parts: [{ text: 'fixture' }], image: {} });
});
