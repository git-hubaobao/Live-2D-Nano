import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import {
  assertNanoBananaProviderReady,
  DEFAULT_IMAGE_MODEL,
  DEFAULT_VISION_MODEL,
  decomposeCharacterPipeline,
  detectCharacterLandmarks,
  generateCharacterWithNB3,
  getDefaultLandmarks,
  isolateCharacterBackground,
  NanoBananaProviderError,
  regenerateSinglePart,
  resolveModels,
  resolveNanoBananaProvider,
  testGeminiConnection,
  type GeminiConfig,
} from './nanoBanana.js';

const FAKE_KEY = 'offline-fixture-key';
// Synthetic 1x1 PNG, not a user image.
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGBgAAAABQABpfZFQAAAAABJRU5ErkJggg==';
const REF_IMAGE = { type: 'image', mime_type: 'image/png', data: PNG };
const DATA_URL = `data:image/png;base64,${PNG}`;
const GOOGLE = { apiKey: FAKE_KEY };

function fixtureInteraction(...content: Array<typeof REF_IMAGE | { type: 'text'; text: string }>): Response {
  return Response.json({ id: 'offline-interaction', status: 'completed', steps: [{ type: 'model_output', content }] });
}

function mockFetch(t: TestContext, ...responses: Response[]) {
  const requests: Array<{ url: string; method: string; headers: Headers; body: Record<string, unknown> }> = [];
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    requests.push({ url: request.url, method: request.method, headers: request.headers, body: await request.json() });
    return responses.shift() ?? Response.json({ error: { message: 'Unexpected outbound call in offline test' } }, { status: 400 });
  });
  return requests;
}

function checkGoogleRequest(request: ReturnType<typeof mockFetch>[number]) {
  assert.equal(request.url, 'https://generativelanguage.googleapis.com/v1beta/interactions');
  assert.equal(request.method, 'POST');
  assert.equal(request.headers.get('x-goog-api-key'), FAKE_KEY);
  assert.equal(request.headers.has('authorization'), false);
}

test('provider resolution only defaults to Google when omitted', () => {
  assert.equal(resolveNanoBananaProvider(undefined), 'google');
  assert.equal(resolveNanoBananaProvider('google'), 'google');
  assert.equal(resolveNanoBananaProvider('apilink'), 'apilink');
  assert.doesNotThrow(() => assertNanoBananaProviderReady('google'));
  for (const invalid of [null, '', 'aplinik', 'APILINK', 1, {}]) {
    assert.throws(() => resolveNanoBananaProvider(invalid), {
      name: 'NanoBananaProviderError', code: 'INVALID_NANO_BANANA_PROVIDER', status: 400,
    });
  }
});

test('APILINK without a site cannot send any request or fall back to Google', async (t) => {
  const requests = mockFetch(t);
  const cfg: GeminiConfig = { apiKey: FAKE_KEY, provider: 'apilink', imageModel: 'image-override', visionModel: 'vision-override' };
  const isBlocked = (err: unknown) => err instanceof NanoBananaProviderError
    && err.code === 'APILINK_PROTOCOL_UNVERIFIED' && err.status === 501;
  assert.throws(() => assertNanoBananaProviderReady('apilink'), isBlocked);
  assert.throws(() => resolveModels(cfg), isBlocked);
  await assert.rejects(testGeminiConnection(cfg), isBlocked);
  await assert.rejects(generateCharacterWithNB3(cfg, { prompt: 'offline' }), isBlocked);
  await assert.rejects(generateCharacterWithNB3(cfg, { prompt: 'offline', referenceImage: DATA_URL }), isBlocked);
  await assert.rejects(isolateCharacterBackground(cfg, DATA_URL), isBlocked);
  await assert.rejects(detectCharacterLandmarks(cfg, DATA_URL), isBlocked);
  await assert.rejects(regenerateSinglePart(cfg, DATA_URL, 'body', getDefaultLandmarks(), {}), isBlocked);
  const progress = t.mock.fn();
  await assert.rejects(decomposeCharacterPipeline(cfg, DATA_URL, { mode: 'fast-layered' }, progress), isBlocked);
  assert.equal(progress.mock.callCount(), 0);
  assert.equal(requests.length, 0);
});

test('Google text-to-image uses the original Interactions request and extracts image data', async (t) => {
  const requests = mockFetch(t, fixtureInteraction(REF_IMAGE, { type: 'text', text: 'mock caption' }));
  const result = await generateCharacterWithNB3(GOOGLE, { prompt: 'synthetic character' });
  assert.deepEqual(result, { imageUrl: DATA_URL, text: 'mock caption', model: DEFAULT_IMAGE_MODEL });
  assert.equal(requests.length, 1);
  checkGoogleRequest(requests[0]);
  const { body } = requests[0];
  assert.equal(body.model, DEFAULT_IMAGE_MODEL);
  assert.match(String(body.input), /synthetic character/);
  assert.equal(typeof body.input, 'string');
  assert.deepEqual(body.response_format, {
    type: 'image', mime_type: 'image/png', image_size: '2K', aspect_ratio: '3:4', background: 'transparent',
  });
});

test('8K portraits forward the requested size without downscaling or switching models', async (t) => {
  const requests = mockFetch(t, fixtureInteraction(REF_IMAGE));
  const result = await generateCharacterWithNB3(GOOGLE, { prompt: '8K fixture', imageSize: '8K', aspectRatio: '2:3' });
  assert.equal(result.imageUrl, DATA_URL);
  assert.equal(requests.length, 1);
  checkGoogleRequest(requests[0]);
  assert.equal(requests[0].body.model, DEFAULT_IMAGE_MODEL);
  assert.deepEqual(requests[0].body.response_format, {
    type: 'image', mime_type: 'image/png', image_size: '8K', aspect_ratio: '2:3', background: 'transparent',
  });
});

test('Google vision uses the selected model and forwards inline reference data', async (t) => {
  const payload = { hasTwinTails: false, hasAhoge: false, hasLongBackHair: true, landmarks: { eyeL: { x: 0.62 }, eyeR: { x: 0.39 } } };
  const requests = mockFetch(t, fixtureInteraction({ type: 'text', text: JSON.stringify(payload) }));
  const result = await detectCharacterLandmarks({ ...GOOGLE, provider: 'google', visionModel: ' vision-fixture ' }, DATA_URL);
  assert.equal(result.landmarks.eyeL.x, 0.62);
  assert.equal(result.landmarks.eyeR.x, 0.39);
  assert.equal(result.hasLongBackHair, true);
  assert.equal(requests.length, 1);
  checkGoogleRequest(requests[0]);
  assert.equal(requests[0].body.model, 'vision-fixture');
  assert.deepEqual((requests[0].body.input as unknown[])[0], REF_IMAGE);
  assert.match(JSON.stringify((requests[0].body.input as unknown[])[1]), /normalized coordinates/);
});

test('Google extracts one part using the reference and keeps canvas metadata', async (t) => {
  const requests = mockFetch(t, fixtureInteraction(REF_IMAGE));
  const result = await regenerateSinglePart({ ...GOOGLE, imageModel: ' models/nano-banana-3 ' }, DATA_URL, 'body', getDefaultLandmarks(), {
    width: 600, height: 800, imageSize: '1K', customInstruction: 'fixture note',
  });
  assert.equal(result.role, 'body');
  assert.equal(result.imageUrl, DATA_URL);
  assert.equal(result.fullCanvas, true);
  assert.deepEqual(result.bounds, { x: 0, y: 0, w: 600, h: 800 });
  assert.equal(requests.length, 1);
  checkGoogleRequest(requests[0]);
  assert.equal(requests[0].body.model, 'nano-banana-3');
  const [image, prompt] = requests[0].body.input as unknown[];
  assert.deepEqual(image, REF_IMAGE);
  assert.match(JSON.stringify(prompt), /fixture note/);
  assert.deepEqual(requests[0].body.generation_config, { thinking_level: 'high' });
});

test('Google thinking-level compatibility retry preserves the model and provider', async (t) => {
  const requests = mockFetch(t,
    Response.json({ error: { code: 400, message: 'Unknown name: thinking_level' } }, { status: 400 }),
    fixtureInteraction(REF_IMAGE),
  );
  const result = await generateCharacterWithNB3(GOOGLE, { prompt: 'retry fixture' });
  assert.equal(result.model, DEFAULT_IMAGE_MODEL);
  assert.equal(requests.length, 2);
  for (const request of requests) checkGoogleRequest(request);
  const { generation_config, ...original } = requests[0].body;
  assert.deepEqual(generation_config, { thinking_level: 'medium' });
  assert.deepEqual(requests[1].body, original);
});

test('Google connection check is a text-only vision request, not an image capability check', async (t) => {
  const requests = mockFetch(t, fixtureInteraction({ type: 'text', text: '{"status":"ok"}' }));
  const result = await testGeminiConnection(GOOGLE);
  assert.equal(result.ok, true);
  assert.equal(requests.length, 1);
  checkGoogleRequest(requests[0]);
  assert.equal(requests[0].body.model, DEFAULT_VISION_MODEL);
  assert.equal(typeof requests[0].body.input, 'string');
  assert.equal(requests[0].body.response_format, undefined);
});

test('third-party generates, edits and recognizes an image over the configured Gemini relay without Google fallback', async (t) => {
  const fixture = `${DATA_URL}`;
  const nodeFetch = t.mock.method(globalThis, 'fetch', () => assert.fail('Third-party requests must use the configured transport'));
  const requests: Array<{ url: string; body: any }> = [];
  const cfg: GeminiConfig = {
    provider: 'third-party', baseUrl: 'https://relay.example.test/v1beta/', apiKey: FAKE_KEY,
    imageModel: 'models/gemini-nano-banana-3', visionModel: 'gemini-vision-test',
    providerFetch: async (input, init) => {
      const req = new Request(input, init);
      assert.equal(req.headers.get('x-goog-api-key'), FAKE_KEY);
      assert.equal(init?.redirect, 'error');
      const body = await req.json();
      requests.push({ url: req.url, body });
      const parts = body.generationConfig.responseModalities.includes('IMAGE')
        ? [{ thought: true, text: 'hidden' }, { inlineData: { data: PNG, mimeType: 'image/png' } }]
        : [{ text: '{"status":"ok"}' }];
      return Response.json({ candidates: [{ content: { parts } }] });
    },
  };
  const generated = await generateCharacterWithNB3(cfg, { prompt: 'synthetic portrait', aspectRatio: '1:1', imageSize: '1K' });
  assert.equal(generated.imageUrl, fixture);
  assert.equal(generated.text, '');
  const edited = await isolateCharacterBackground(cfg, fixture);
  assert.equal(edited, fixture);
  await detectCharacterLandmarks(cfg, fixture);
  assert((await testGeminiConnection(cfg)).ok);
  assert.equal(nodeFetch.mock.callCount(), 0);
  assert.equal(requests[0].url, 'https://relay.example.test/v1beta/models/gemini-nano-banana-3:generateContent');
  assert.deepEqual(requests[0].body.generationConfig.imageConfig, { aspectRatio: '1:1', imageSize: '1K' });
  assert.equal(requests[1].body.contents[0].parts[0].inlineData.data, PNG);
  assert.equal(requests[2].url, 'https://relay.example.test/v1beta/models/gemini-vision-test:generateContent');
  assert.deepEqual(requests[2].body.generationConfig.responseModalities, ['TEXT']);
  assert.equal(requests[2].body.contents[0].parts[0].inlineData.data, PNG);
  assert.equal(requests[3].body.contents[0].parts.length, 1);
});


test('a separately configured third-party language model handles text and image recognition via chat completions', async () => {
  const requests: any[] = [];
  const config: GeminiConfig = {
    baseUrl: 'https://relay.example.test/v1/', apiKey: FAKE_KEY, provider: 'third-party',
    imageModel: 'gemini-nano-banana-3', visionModel: 'vendor/gpt-vision',
    providerFetch: async (input, init) => {
      const req = new Request(input, init);
      assert.equal(req.url, 'https://relay.example.test/v1/chat/completions');
      assert.equal(req.headers.get('authorization'), 'Bearer ' + FAKE_KEY);
      assert.equal(req.headers.get('x-goog-api-key'), null);
      assert.equal(init?.redirect, 'error');
      requests.push(await req.json());
      return Response.json({ choices: [{ message: { content: '{"status":"ok"}' } }] });
    },
  };
  const { ok, imageModel } = await testGeminiConnection({ ...config, imageModel: '' });
  assert(ok);
  assert.equal(imageModel, '');
  await detectCharacterLandmarks(config, DATA_URL);
  assert.deepEqual(requests.map(({model}) => model), ['vendor/gpt-vision', 'vendor/gpt-vision']);
  assert.equal(typeof requests[0].messages[0].content, 'string');
  assert.equal(requests[1].messages[0].content[0].type, 'text');
  assert.deepEqual(requests[1].messages[0].content[1], { type: 'image_url', image_url: { url: DATA_URL } });
});

test('third-party Gemini language models only fall back to chat for an unavailable native endpoint', async () => {
  const config: GeminiConfig = {
    baseUrl: 'https://relay.example.test', apiKey: FAKE_KEY, provider: 'third-party',
    imageModel: 'gemini-nano-banana-3', visionModel: 'gemini-flash',
  };
  for (const status of [404, 403]) {
    const calls: string[] = [];
    const run = testGeminiConnection({ ...config, providerFetch: async (input) => {
      calls.push(String(input));
      return calls.length === 1 ? Response.json({}, { status }) : Response.json({ choices: [{ message: { content: 'OK' } }] });
    } });
    if (status === 404) assert((await run).ok);
    else await assert.rejects(run, /HTTP 403/);
    assert.deepEqual(calls, [
      'https://relay.example.test/v1beta/models/gemini-flash:generateContent',
      ...(status === 404 ? ['https://relay.example.test/v1/chat/completions'] : []),
    ]);
  }
});


test('unsupported image models are rejected before generation or edits', async () => {
  const providerFetch: typeof fetch = async () => assert.fail('No request for an unsupported image model');
  for (const imageModel of ['', 'gemini-nano-banana-2.1', 'gemini-nano-banana-3-preview', 'gemini-3-pro-image', 'gpt-image-20', 'gpt-image-2.7']) {
    const cfg: GeminiConfig = { provider: 'third-party', baseUrl: 'https://relay.example.test', apiKey: FAKE_KEY, imageModel, providerFetch };
    await assert.rejects(generateCharacterWithNB3(cfg, { prompt: 'fixture' }), /Nano Banana 3 或 GPT Image/);
    await assert.rejects(isolateCharacterBackground(cfg, DATA_URL), /Nano Banana 3 或 GPT Image/);
  }
});

const relay: GeminiConfig = { provider: 'third-party', baseUrl: 'https://relay.example.test', apiKey: FAKE_KEY, imageModel: DEFAULT_IMAGE_MODEL };
const portraitPayload = { candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: PNG } }] } }] };

test('third-party portraits start a separate download deadline only after a successful response', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const [imageSize, ms] of [['1K', 210_000], ['2K', 270_000], ['8K', 360_000]] as const) {
    const result = await generateCharacterWithNB3({ ...relay, providerFetch: async (_, init) => {
      t.mock.timers.tick(ms - 1);
      assert.equal(init!.signal!.aborted, false);
      const response = Response.json(portraitPayload);
      const read = response.json.bind(response);
      response.json = async () => {
        t.mock.timers.tick(599_999);
        assert.equal(init!.signal!.aborted, false);
        return read();
      };
      return response;
    } }, { prompt: 'offline', imageSize });
    assert.equal(result.imageUrl, DATA_URL);
    await assert.rejects(generateCharacterWithNB3({ ...relay, providerFetch: async (_, init) => {
      t.mock.timers.tick(ms);
      init!.signal!.throwIfAborted();
      return Response.json(portraitPayload);
    } }, { prompt: 'offline', imageSize }), /图像请求超时/);
  }
});

test('aborting or timing out during an image download never resubmits a portrait', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const cancel of [true, false]) {
    const user = new AbortController();
    let calls = 0;
    await assert.rejects(generateCharacterWithNB3({ ...relay, providerFetch: async (_, init) => {
      calls++;
      const response = Response.json(portraitPayload);
      response.json = async () => {
        if (cancel) user.abort();
        else t.mock.timers.tick(600_000);
        init!.signal!.throwIfAborted();
        return portraitPayload;
      };
      return response;
    } }, { prompt: 'offline' }, user.signal), cancel ? /AbortError/ : /下载超时/);
    assert.equal(calls, 1);
  }
});

test('only a definite routing rejection can recover once, with identical 2K reference payload', async () => {
  const requests: string[] = [];
  const result = await generateCharacterWithNB3({ ...relay, providerFetch: async (_, init) => {
    requests.push(String(init!.body));
    if (requests.length === 1) return Response.json({ error: { code: 'no_available_channel' } }, { status: 503 });
    return Response.json(portraitPayload);
  } }, { prompt: 'offline', imageSize: '2K', aspectRatio: '3:4', referenceImage: DATA_URL });
  assert.equal(result.imageUrl, DATA_URL);
  assert.equal(requests.length, 2);
  assert.equal(requests[0], requests[1]);
  const body = JSON.parse(requests[0]);
  assert.deepEqual(body.generationConfig.imageConfig, { aspectRatio: '3:4', imageSize: '2K' });
  assert.equal(body.contents[0].parts[0].inlineData.data, PNG);
});

test('cancel during a 503 backoff aborts the pending retry', async () => {
  const controller = new AbortController();
  let calls = 0;
  const result = generateCharacterWithNB3({ ...relay, providerFetch: async () => {
    calls++;
    return Response.json({ error: { code: 'no_available_channel' } }, { status: 503, headers: { 'retry-after': '12' } });
  } }, { prompt: 'offline' }, controller.signal);
  await new Promise(resolve => setImmediate(resolve));
  controller.abort();
  await assert.rejects(result, { name: 'AbortError' });
  assert.equal(calls, 1);
});

test('unclassified or long-backoff 503s preserve privacy and do not replay', async () => {
  for (const response of [
    new Response(FAKE_KEY, { status: 503 }),
    Response.json({ error: { message: `no available channel ${FAKE_KEY}` } }, { status: 503 }),
    Response.json({ error: { code: 'no_available_channel' } }, { status: 503, headers: { 'retry-after': '60' } }),
    new Response(FAKE_KEY.repeat(2000), { status: 503 }),
  ]) {
    let calls = 0;
    await assert.rejects(generateCharacterWithNB3({ ...relay, providerFetch: async () => {
      calls++;
      return response;
    } }, { prompt: 'offline' }), (err: unknown) => {
      assert(err instanceof Error);
      assert.match(err.message, /HTTP 503/);
      if (response.headers.has('retry-after')) assert.match(err.message, /60 秒/);
      assert(!err.message.includes(FAKE_KEY));
      return true;
    });
    assert.equal(calls, 1);
  }
});

test('portrait timeout and connection failure are distinct, with no automatic replay', async () => {
  let calls = 0;
  const cfg: GeminiConfig = { provider: 'third-party', baseUrl: 'https://relay.example.test', apiKey: FAKE_KEY, imageModel: DEFAULT_IMAGE_MODEL };
  await assert.rejects(generateCharacterWithNB3({ ...cfg, providerFetch: async () => {
    calls++; return Response.json({}, { status: 504 });
  } }, { prompt: 'fixture' }), /供应商返回请求超时（HTTP 504）/);
  await assert.rejects(generateCharacterWithNB3({ ...cfg, providerFetch: async () => {
    calls++; throw new TypeError('socket test');
  } }, { prompt: 'fixture' }), /连接第三方 API 中断/);
  assert.equal(calls, 2);
});
