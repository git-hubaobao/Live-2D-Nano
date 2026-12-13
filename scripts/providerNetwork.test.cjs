const assert = require('node:assert/strict');
const { mkdtempSync, readFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { dirname, join, resolve } = require('node:path');
const { test } = require('node:test');
const { createProviderNetwork, normalizeNetworkSettings } = require('../desktop/providerNetwork.cjs');

function profile(t) {
  const dir = mkdtempSync(join(tmpdir(), 'nano-provider-network-'));
  t.after(() => {
    assert.equal(dirname(resolve(dir)), resolve(tmpdir()));
    assert.match(dir, /nano-provider-network-[\w]+$/);
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

function session() {
  const events = [];
  return {
    events,
    async setProxy(config) { events.push(['mode', config.mode, config.proxyRules]); },
    async forceReloadProxyConfig() { events.push(['refresh']); },
    async closeAllConnections() { events.push(['close']); },
    async clearHostResolverCache() { events.push(['dns']); },
    async fetch(input, init) { events.push(['fetch', input, init]); return new Response(null, { status: 403 }); },
  };
}

const manual = { mode: 'manual', proxyUrl: 'socks5://127.0.0.1:1080' };

test('proxy accepts one explicit endpoint without credentials, path or fallbacks', () => {
  assert.deepEqual(normalizeNetworkSettings(manual), manual);
  assert.deepEqual(normalizeNetworkSettings({ mode: 'manual', proxyUrl: ' HTTPS://[::1]:443/ ' }), { mode: 'manual', proxyUrl: 'https://[::1]:443' });
  for (const proxyUrl of ['https://local', 'http://name:pass@local:7890', 'http://local:0', 'http://local:65536', 'http://local:7890/path', 'http://local:7890?x', 'http://local:7890#x', 'http://a:80,direct://', 'http://a:80;https=b', 'file://local:80']) {
    assert.throws(() => normalizeNetworkSettings({ mode: 'manual', proxyUrl }));
  }
  assert.deepEqual(normalizeNetworkSettings({ mode: 'direct', proxyUrl: manual.proxyUrl }), { mode: 'direct' });
});

test('both API sessions switch immediately, refresh system, and restore saved mode on launch', async (t) => {
  const dir = profile(t);
  const api = session(), portrait = session();
  const network = createProviderNetwork(dir, api, portrait);
  await network.ready;
  assert.deepEqual(network.read(), { mode: 'system' });
  assert.deepEqual(api.events, [['mode', 'system', undefined], ['refresh'], ['close'], ['dns']]);
  const change = network.save(manual);
  await network.portraitProviderFetch('https://relay.test/image', { method: 'POST' });
  assert.deepEqual(await change, manual);
  assert.deepEqual(portrait.events.slice(-5).map(e => e[0]), ['mode', 'close', 'dns', 'close', 'fetch']);
  assert.deepEqual(portrait.events.at(-5), ['mode', 'fixed_servers', manual.proxyUrl]);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'network-settings.json'), 'utf8')), manual);
  const next = createProviderNetwork(dir, session(), session());
  await next.ready;
  assert.deepEqual(next.read(), manual);
  await network.save({ mode: 'system' });
  await network.save({ mode: 'system' });
  assert.deepEqual(api.events.at(-3), ['refresh']);
});

test('a partially failed change restores the old route without persisting or retrying provider requests', async (t) => {
  const dir = profile(t);
  const api = session(), portrait = session();
  const set = portrait.setProxy;
  portrait.setProxy = async (config) => {
    if (config.mode === 'fixed_servers') throw new Error('injected failure');
    return set(config);
  };
  const network = createProviderNetwork(dir, api, portrait);
  await network.save({ mode: 'direct' });
  await assert.rejects(network.save(manual));
  assert.deepEqual(network.read(), { mode: 'direct' });
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'network-settings.json'), 'utf8')), { mode: 'direct' });
  await network.providerFetch('https://relay.test/api');
  assert.deepEqual(api.events.findLast(e => e[0] === 'mode'), ['mode', 'direct', undefined]);
  assert.equal(api.events.filter(e => e[0] === 'fetch').length, 1);
});

test('network probe sends no credentials and distinguishes HTTP response from transport or proxy authentication', async (t) => {
  const api = session();
  const network = createProviderNetwork(profile(t), api, session());
  assert.deepEqual(await network.check(new URL('https://relay.test/v1beta/models')), { ok: true, status: 403 });
  const [, url, request] = api.events.at(-1);
  assert.equal(url, 'https://relay.test/v1beta/models');
  assert.equal(request.method, 'GET');
  assert.equal(request.headers, undefined);
  assert.equal(request.credentials, 'omit');
  assert.equal(request.redirect, 'error');
  api.fetch = async () => new Response(null, { status: 407 });
  assert.deepEqual(await network.check(url), { ok: false, code: 'proxy-auth' });
  api.fetch = async () => { throw new Error('net::ERR_PROXY_CONNECTION_FAILED'); };
  assert.deepEqual(await network.check(url), { ok: false, code: 'network', detail: 'ERR_PROXY_CONNECTION_FAILED' });
});
