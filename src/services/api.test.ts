import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { checkApiHealth, decomposeCharacterStreamApi, generateCharacterApi, loadApiConfig, regeneratePartApi, saveApiConfig, testConnectionApi } from './api';
import { isDesktopPetRoute, type DesktopApiSettings } from './desktopBridge';

function setGlobal(t: TestContext, name: string, value: unknown) {
  const old = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, value });
  t.after(() => { if (old) Object.defineProperty(globalThis, name, old); else Reflect.deleteProperty(globalThis, name); });
}

const google: DesktopApiSettings = { provider: 'google', hasKey: true, imageModel: 'mock-image', visionModel: 'mock-vision' };
const image = 'data:image/png;base64,c3ludGhldGlj';

function fakeWorkbench(t: TestContext, settings: DesktopApiSettings) {
  setGlobal(t, 'window', { nanoDesktop: { isDesktop: true, getApiSettings: async () => settings } });
  setGlobal(t, 'localStorage', {
    getItem: () => assert.fail('Desktop must not read browser-stored credentials'),
    setItem: () => assert.fail('Desktop must not write browser-stored credentials'),
  });
}

test('workbench, desktop pet and ordinary overlay have distinct routes', (t) => {
  fakeWorkbench(t, google);
  assert.equal(isDesktopPetRoute(new URLSearchParams()), false);
  assert.equal(isDesktopPetRoute(new URLSearchParams('overlay=1')), false);
  assert.equal(isDesktopPetRoute(new URLSearchParams('overlay=1&desktop=1')), true);
});

test('desktop settings are read from the bridge and browser credential helpers fail closed', async (t) => {
  fakeWorkbench(t, google);
  t.mock.method(globalThis, 'fetch', () => assert.fail('Health is a bridge-only read in desktop'));
  assert.deepEqual(await checkApiHealth(), { ...google, ok: true, hasServerKey: false });
  assert.equal(loadApiConfig().apiKey, '');
  assert.throws(() => saveApiConfig({ apiKey: 'synthetic', imageModel: '', visionModel: '' }), /desktop bridge/);
});

test('desktop sends only operation data to the local API; connection test sends no config', async (t) => {
  fakeWorkbench(t, google);
  const requests: { url: string; init?: RequestInit }[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    requests.push({ url, init });
    return url === '/api/decompose'
      ? new Response(`data: ${JSON.stringify({ stage: 'complete', parts: [], landmarks: {}, cleanSourceUrl: image })}\n\n`)
      : new Response(JSON.stringify({ ok: true, imageUrl: image, model: 'mock-response' }));
  });

  assert.equal((await generateCharacterApi({ prompt: 'synthetic fixture', referenceImage: image })).imageUrl, image);
  assert.deepEqual((await decomposeCharacterStreamApi({ imageUrl: image, mode: 'fast-layered', imageSize: '1K', removeBgFirst: false, width: 32, height: 32 }, () => {})).parts, []);
  await regeneratePartApi({ sourceImageUrl: image, role: 'front_hair', landmarks: {} as Parameters<typeof regeneratePartApi>[0]['landmarks'], width: 32, height: 32 });
  // Even a stale caller trying to pass a browser config cannot send it on desktop.
  await testConnectionApi({ apiKey: 'synthetic', imageModel: 'not-sent', visionModel: 'not-sent' });

  assert.deepEqual(requests.map(({ url }) => url), ['/api/generate-character', '/api/decompose', '/api/regenerate-part', '/api/test-connection']);
  for (const { init } of requests) {
    assert.deepEqual(init?.headers, { 'Content-Type': 'application/json' });
    if (init?.body) assert.doesNotMatch(String(init.body), /apiKey|imageModel|visionModel/);
  }
  assert.equal(requests[3].init?.body, undefined);
  assert.equal(JSON.parse(String(requests[0].init?.body)).referenceImage, image);
});

test('the workbench waits 15 seconds beyond each provider deadline', async (t) => {
  fakeWorkbench(t, google);
  const deadlines: number[] = [];
  t.mock.method(AbortSignal, 'timeout', (ms: number) => {
    deadlines.push(ms);
    return new AbortController().signal;
  });
  t.mock.method(globalThis, 'fetch', async () => Response.json({ imageUrl: image, model: 'fixture' }));
  for (const imageSize of ['1K', '2K', '8K'] as const) {
    await generateCharacterApi({ prompt: 'offline', imageSize });
  }
  assert.deepEqual(deadlines, [225_000, 285_000, 375_000]);
});

test('third-party portrait UI allows the full download budget and reports 503 without resubmitting', async (t) => {
  fakeWorkbench(t, { ...google, provider: 'third-party', baseUrl: 'https://relay.example.test' });
  const deadlines: number[] = [];
  t.mock.method(AbortSignal, 'timeout', (ms: number) => {
    deadlines.push(ms);
    return new AbortController().signal;
  });
  const calls = t.mock.method(globalThis, 'fetch', async () => Response.json({
    error: 'HTTP 503', code: 'THIRD_PARTY_UNAVAILABLE', elapsedMs: 4200,
  }, { status: 503 }));
  await assert.rejects(generateCharacterApi({ prompt: 'offline', imageSize: '2K' }), /HTTP 503.*4 秒/);
  assert.equal(calls.mock.callCount(), 1);
  assert.deepEqual(deadlines, [885_000]);
});

test('APILINK without a site blocks local calls without Google fallback', async (t) => {
  const apilink: DesktopApiSettings = { provider: 'apilink', hasKey: true, imageModel: '', visionModel: '' };
  fakeWorkbench(t, apilink);
  t.mock.method(globalThis, 'fetch', () => assert.fail('Unverified APILINK must not trigger API requests'));
  assert.deepEqual(await checkApiHealth(), { ...apilink, ok: true, hasServerKey: false });
  await assert.rejects(testConnectionApi(), /third-party site URL/);
  await assert.rejects(generateCharacterApi({ prompt: 'blocked', referenceImage: image }), /third-party site URL/);
});

test('desktop pet and no-Key workbench cannot initiate generation', async (t) => {
  setGlobal(t, 'window', { nanoDesktop: { isDesktop: true } });
  t.mock.method(globalThis, 'fetch', () => assert.fail('Pet or no-Key workbench must not trigger API requests'));
  await assert.rejects(generateCharacterApi({ prompt: 'blocked' }), /only available in the desktop workbench/);
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { nanoDesktop: { isDesktop: true, getApiSettings: async () => ({ ...google, hasKey: false }) } } });
  await assert.rejects(generateCharacterApi({ prompt: 'blocked' }), /Set the API key/);
});

test('web provider switching keeps OpenAI and Google keys and model headers isolated', async (t) => {
  setGlobal(t, 'window', {});
  const storage = new Map<string, string>();
  setGlobal(t, 'localStorage', {
    getItem: (key: string) => storage.get(key),
    setItem: (key: string, value: string) => storage.set(key, value),
  });
  const googleCfg = { apiKey: 'google-only', imageModel: 'gemini-nano-banana-3', visionModel: 'web-vision' };
  const ai = { provider: 'openai' as const, apiKey: 'openai-only', imageModel: 'gpt-image-2.5-flare', visionModel: 'gpt-5-mini' };
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    if (url === '/api/health') return Response.json({ ok: true, hasServerKey: true });
    assert.deepEqual(init?.headers, {
      'Content-Type': 'application/json', 'x-nano-api-provider': 'openai', 'x-openai-api-key': ai.apiKey,
      'x-image-model': ai.imageModel, 'x-vision-model': ai.visionModel,
    });
    return Response.json({ imageUrl: image, model: ai.imageModel });
  });
  saveApiConfig(googleCfg);
  saveApiConfig({ ...ai, apiKey: '' });
  assert.equal((await checkApiHealth()).hasKey, false);
  saveApiConfig(ai);
  assert.deepEqual(loadApiConfig(), ai);
  assert.deepEqual(loadApiConfig('google'), googleCfg);
  assert.equal((await generateCharacterApi({ prompt: 'fixture' })).imageUrl, image);
  saveApiConfig(googleCfg);
  assert.deepEqual(loadApiConfig('openai'), ai);
});

test('browser development keeps the upstream Google Web BYOK behavior', async (t) => {
  setGlobal(t, 'window', {});
  const storage = new Map<string, string>();
  setGlobal(t, 'localStorage', {
    getItem: (key: string) => storage.get(key),
    setItem: (key: string, value: string) => storage.set(key, value),
  });
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    if (url === '/api/health') return new Response(JSON.stringify({ ok: true, hasServerKey: false }));
    assert.deepEqual(init?.headers, {
      'Content-Type': 'application/json', 'x-gemini-api-key': 'synthetic', 'x-image-model': 'gemini-nano-banana-3', 'x-vision-model': 'web-vision',
    });
    return new Response(JSON.stringify({ imageUrl: image, model: 'mock-response' }));
  });
  const cfg = { apiKey: 'synthetic', imageModel: 'gemini-nano-banana-3', visionModel: 'web-vision' };
  saveApiConfig(cfg);
  assert.deepEqual(loadApiConfig(), cfg);
  assert.equal((await checkApiHealth()).provider, 'google');
  assert.equal((await generateCharacterApi({ prompt: 'synthetic fixture' })).imageUrl, image);
});
