import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createStudioApp } from './index.js';
import type { GeminiConfig } from './nanoBanana.js';

async function listen(server: Server) {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  assert(address && typeof address !== 'string');
  return `http://127.0.0.1:${address.port}`;
}

test('desktop routes authorize workbench only; unconfigured APILINK rejects all paid routes before network or SSE', async (t) => {
  const makeRequest = globalThis.fetch;
  const server = createServer();
  const origin = await listen(server);
  t.after(() => { server.close(); server.closeAllConnections(); });
  const cfg: GeminiConfig = { provider: 'apilink', apiKey: '', imageModel: 'fixture-model-id' };
  let pet = false;
  server.on('request', createStudioApp({
    origin, distDir: path.resolve('dist'), requestToken: 'pet-fixture', studioToken: 'studio-fixture', getConfig: () => cfg,
    petIsRunning: () => pet, launchPet: async () => { pet = true; }, closePet: () => { pet = false; },
  }));
  let networkAttempts = 0;
  t.mock.method(globalThis, 'fetch', () => { networkAttempts++; throw new Error('Outbound API is forbidden'); });
  const post = (route: string, token?: string, additional: Record<string, string> = {}) => makeRequest(origin + route, {
    method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { 'x-nano-desktop-session': token } : {}), ...additional },
    body: JSON.stringify({ provider: 'google', apiKey: 'body-key-not-trusted', prompt: 'synthetic fixture' }),
  });
  for (const route of ['/api/test-connection', '/api/generate-character', '/api/decompose', '/api/regenerate-part', '/API/DECOmPose/']) {
    assert.equal((await post(route)).status, 403);
    assert.equal((await post(route, 'pet-fixture')).status, 403);
    assert.equal((await post(route, 'studio-fixture', { origin: 'http://external.invalid' })).status, 403);
    const blocked = await post(route, 'studio-fixture');
    assert.equal(blocked.status, 501);
    assert.match(blocked.headers.get('content-type') || '', /application\/json/);
    assert.equal((await blocked.json()).code, 'APILINK_PROTOCOL_UNVERIFIED');
  }
  cfg.provider = 'google';
  // Packaged desktop can never use a Key or provider submitted in the renderer body.
  assert.equal((await post('/api/generate-character', 'studio-fixture')).status, 400);
  assert.equal(networkAttempts, 0);
  assert.deepEqual(await (await makeRequest(`${origin}/api/health`)).json(), { ok: true });
  assert.equal((await post('/api/desktop/launch', 'pet-fixture')).status, 403);
  assert.equal((await (await post('/api/desktop/launch', 'studio-fixture')).json()).running, true);
  assert.equal(pet, true);
  assert.equal((await (await post('/api/desktop/close', 'studio-fixture')).json()).running, false);
  assert.equal(pet, false);
});

test('desktop settings separate provider keys, never return keys via the public view, and require encryption', () => {
  const require = createRequire(import.meta.url);
  const { createApiSettings } = require('../desktop/apiSettings.cjs');
  const profile = mkdtempSync(path.join(tmpdir(), 'nano-settings-test-'));
  const fixtureStorage = {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => 'test-only',
    encryptString: (s: string) => Buffer.from([...s].reverse().join('')),
    decryptString: (b: Buffer) => [...b.toString()].reverse().join(''),
  };
  const fakeKey = 'offline-fixture-secret';
  try {
    let settings = createApiSettings(profile, fixtureStorage);
    const google = { provider: 'google', imageModel: 'google-fixture-id', visionModel: 'google-vision-fixture' };
    const apilink = { provider: 'apilink', imageModel: 'apilink-fixture-id', visionModel: '' };
    assert.equal(settings.readPublic().hasKey, false);
    assert.deepEqual(settings.save({ ...google, apiKey: fakeKey }), { ...google, baseUrl: '', hasKey: true });
    assert.doesNotMatch(readFileSync(path.join(profile, 'api-settings.json'), 'utf8'), new RegExp(fakeKey));
    settings = createApiSettings(profile, fixtureStorage);
    assert.equal(settings.readPrivate().apiKey, fakeKey);
    settings.save({ ...apilink, apiKey: 'apilink-secret-not-used' });
    assert.equal(settings.readPublic().hasKey, true);
    assert.equal(settings.readPrivate().provider, 'third-party');
    assert.equal(settings.readPrivate().apiKey, 'apilink-secret-not-used');
    assert.equal(settings.readPrivate('google').apiKey, fakeKey);
    assert.equal('apiKey' in settings.readPublic('third-party'), false);
    settings.save({provider: 'openai', apiKey: 'fake-openai-only', baseUrl: 'https://ignored.invalid', imageModel: 'gpt-image-2.6-flare', visionModel: 'gpt-5-mini'});
    settings = createApiSettings(profile, fixtureStorage);
    assert.equal(settings.readPrivate().apiKey, 'fake-openai-only');
    assert.equal(settings.readPublic().provider, 'openai');
    assert.equal(settings.readPublic().baseUrl, '');
    assert.equal('apiKey' in settings.readPublic(), false);
    assert.equal(settings.readPrivate('third-party').apiKey, 'apilink-secret-not-used');
    settings.save(google);
    assert.equal(settings.readPrivate().apiKey, fakeKey);
    settings.save({ ...google, clearKey: true });
    assert.equal(settings.readPublic().hasKey, false);
    settings = createApiSettings(profile, { ...fixtureStorage, getSelectedStorageBackend: () => 'basic_text' });
    assert.throws(() => settings.save({ ...google, apiKey: fakeKey }), /系统加密不可用/);
    assert.equal(settings.readPublic().hasKey, false);
  } finally {
    rmSync(profile, { recursive: true, force: true });
  }
});


test('approved desktop API requests use the desktop transport through the Google SDK', async (t) => {
  const localFetch = globalThis.fetch;
  const nodeFetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected Node fetch'); });
  const server = createServer();
  const origin = await listen(server);
  t.after(() => { server.close(); server.closeAllConnections(); });
  const providerFetch = t.mock.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    assert.equal(request.url, 'https://generativelanguage.googleapis.com/v1beta/interactions');
    assert.equal(request.headers.get('x-goog-api-key'), 'offline-desktop-proxy-fixture');
    assert.equal(request.method, 'POST');
    return Response.json({ id: 'offline-fixture', status: 'completed', steps: [{
      type: 'model_output', content: [{ type: 'text', text: '{"status":"ok"}' }],
    }] });
  });
  server.on('request', createStudioApp({
    origin, distDir: path.resolve('dist'), requestToken: 'pet-fixture', studioToken: 'studio-fixture',
    getConfig: () => ({ provider: 'google', apiKey: 'offline-desktop-proxy-fixture' }),
    providerFetch, petIsRunning: () => false, launchPet: async () => {}, closePet: () => {},
  }));
  const res = await localFetch(`${origin}/api/test-connection`, {
    method: 'POST', headers: { 'x-nano-desktop-session': 'studio-fixture' },
  });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).ok, true);
  assert.equal(providerFetch.mock.callCount(), 1);
  assert.equal(nodeFetch.mock.callCount(), 0);
});

test('third-party credentials cannot be silently carried to a new site', () => {
  const { createApiSettings } = createRequire(import.meta.url)('../desktop/apiSettings.cjs');
  const profile = mkdtempSync(path.join(tmpdir(), 'nano-bind-relay-key-'));
  try {
    const settings = createApiSettings(profile, {
      isEncryptionAvailable: () => true,
      encryptString: (key: string) => Buffer.from(key),
      decryptString: (data: Buffer) => data.toString(),
    });
    const original = { provider: 'third-party', baseUrl: 'https://one.example.test/v1beta/', imageModel: 'banana', visionModel: 'vision' };
    const languageModels = ['gpt-6-sol', 'vendor/model', 'models/vendor/model'];
    settings.save({ ...original, apiKey: 'first-fixture', languageModels });
    settings.save({ ...original, baseUrl: 'https://one.example.test' });
    assert.deepEqual(settings.readPublic().languageModels, languageModels);
    assert.equal('languageModels' in settings.readPrivate(), false);
    assert.equal(settings.readPublic('google').languageModels, undefined);
    assert.throws(() => settings.save({ ...original, baseUrl: 'https://two.example.test' }), /重新输入/);
    assert.equal(settings.readPrivate().apiKey, 'first-fixture');
    settings.save({ ...original, baseUrl: 'https://two.example.test', apiKey: 'second-fixture' });
    assert.equal(settings.readPrivate().apiKey, 'second-fixture');
    assert.equal(settings.readPublic().languageModels, undefined);
  } finally { rmSync(profile, { recursive: true, force: true }); }
});


test('desktop third-party portraits reject overlap, abort on disconnect, and allow manual retry', async (t) => {
  const server = createServer();
  const origin = await listen(server);
  t.after(() => { server.close(); server.closeAllConnections(); });
  const cfg: GeminiConfig = { provider: 'third-party', apiKey: 'fixture', baseUrl: 'https://relay.example.test', imageModel: 'gemini-3-pro-image' };
  let calls = 0;
  let start!: () => void;
  const started = new Promise<void>((resolve) => { start = resolve; });
  let abort!: () => void;
  const aborted = new Promise<void>((resolve) => { abort = resolve; });
  server.on('request', createStudioApp({
    origin, distDir: path.resolve('dist'), requestToken: 'pet-fixture', studioToken: 'studio-fixture', getConfig: () => cfg,
    petIsRunning: () => false, launchPet: async () => {}, closePet: () => {},
    providerFetch: async () => assert.fail('Portraits must not reuse the shared provider transport'),
    portraitProviderFetch: async (_request, init) => {
      if (++calls > 1) {
        return Response.json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: 'AA==' } }] } }] });
      }
      return new Promise((_resolve, reject) => {
        init!.signal!.addEventListener('abort', () => { abort(); reject(init!.signal!.reason); }, { once: true });
        start();
      });
    },
  }));
  const post = (signal?: AbortSignal) => fetch(origin + '/api/generate-character', {
    method: 'POST', signal, headers: { 'content-type': 'application/json', 'x-nano-desktop-session': 'studio-fixture' },
    body: JSON.stringify({ prompt: 'fixture', imageSize: '1K' }),
  });
  const blocked = await post();
  assert.equal(blocked.status, 400);
  assert.equal((await blocked.json()).code, 'BANANA3_REQUIRED');
  assert.equal(calls, 0);
  cfg.imageModel = 'gemini-nano-banana-3';
  const client = new AbortController();
  const response = assert.rejects(post(client.signal), { name: 'AbortError' });
  const deadline = AbortSignal.timeout(3000);
  const within = (promise: Promise<void>) => Promise.race([promise, new Promise((_, reject) => deadline.addEventListener('abort', () => reject(deadline.reason), {once: true}))]);
  await within(started);
  const overlap = await post(deadline);
  assert.equal(overlap.status, 409);
  await overlap.json();
  assert.equal(calls, 1);
  client.abort();
  await response;
  await within(aborted);
  assert.equal(calls, 1);
  const retried = await post(deadline);
  assert.equal(retried.status, 200);
  assert.equal((await retried.json()).imageUrl, 'data:image/png;base64,AA==');
  assert.equal(calls, 2);
});

test('desktop exposes actionable 503 status but never the relay response or credentials', async (t) => {
  const server = createServer();
  const origin = await listen(server);
  t.after(() => { server.close(); server.closeAllConnections(); });
  const cfg: GeminiConfig = {
    provider: 'third-party', apiKey: 'fixture-key', baseUrl: 'https://relay.example.test', imageModel: 'gemini-nano-banana-3',
  };
  let calls = 0;
  server.on('request', createStudioApp({
    origin, distDir: path.resolve('dist'), requestToken: 'pet-fixture', studioToken: 'studio-fixture', getConfig: () => cfg,
    petIsRunning: () => false, launchPet: async () => {}, closePet: () => {},
    portraitProviderFetch: async () => {
      calls++;
      return Response.json({ error: { status: 'UNAVAILABLE', message: 'Model overloaded: private-text fixture-key' } },
        { status: 503, headers: { 'retry-after': '8' } });
    },
  }));
  const response = await fetch(origin + '/api/generate-character', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-nano-desktop-session': 'studio-fixture' },
    body: JSON.stringify({ prompt: 'offline portrait', imageSize: '2K' }),
  });
  assert.equal(response.status, 503);
  const json = await response.json();
  assert.equal(json.code, 'THIRD_PARTY_UNAVAILABLE');
  assert.match(json.error, /模型服务繁忙.*HTTP 503.*8 秒/);
  assert.doesNotMatch(JSON.stringify(json), /private-text|fixture-key/);
  assert.equal(calls, 1);
});
