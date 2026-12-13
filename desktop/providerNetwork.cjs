const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_NETWORK = Object.freeze({ mode: 'system' });

function normalizeNetworkSettings(input) {
  if (input?.mode === 'system' || input?.mode === 'direct') return { mode: input.mode };
  if (input?.mode !== 'manual') throw new Error('请选择有效的网络模式。');
  const raw = typeof input.proxyUrl === 'string' ? input.proxyUrl.trim() : '';
  // A single endpoint, not a Chromium proxy rule list. Do not accept credentials,
  // whitespace, fallback rules, paths, or implicit/default ports.
  const match = raw.length <= 320 && /^(https?|socks5):\/\/(\[[a-f\d:.]+\]|[a-z\d.-]+):(\d{1,5})\/?$/i.exec(raw);
  if (match) {
    const port = Number(match[3]);
    try {
      const host = new URL(`http://${match[2]}`).hostname;
      if (host && port > 0 && port <= 65535) {
        return { mode: 'manual', proxyUrl: `${match[1].toLowerCase()}://${host}:${port}` };
      }
    } catch { /* Use the same safe validation message for all invalid input. */ }
  }
  throw new Error('请输入不含用户名和密码的代理地址，例如 http://127.0.0.1:7890。');
}

function electronProxyConfig(settings) {
  return settings.mode === 'manual'
    ? { mode: 'fixed_servers', proxyRules: settings.proxyUrl }
    : { mode: settings.mode };
}

function createProviderNetwork(userData, apiSession, portraitSession) {
  const file = path.join(userData, 'network-settings.json');
  const temp = file + '.tmp';
  let current = DEFAULT_NETWORK;
  try {
    current = normalizeNetworkSettings(JSON.parse(fs.readFileSync(file, 'utf8')));
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn('[Network] Invalid settings; using system network.');
  }
  const sessions = [apiSession, portraitSession];
  async function eachSession(action) {
    const results = await Promise.allSettled(sessions.map(action));
    if (results.some(result => result.status === 'rejected')) throw new Error('网络设置应用失败，请重试。');
  }
  async function configure(settings) {
    await eachSession(s => s.setProxy(electronProxyConfig(settings)));
    if (settings.mode === 'system') await eachSession(s => s.forceReloadProxyConfig());
    await eachSession(s => s.closeAllConnections());
    await eachSession(s => s.clearHostResolverCache());
  }

  let usable = false;
  const ready = configure(current).then(() => { usable = true; }).catch(() => {
    console.warn('[Network] Could not apply saved network settings.');
  });
  let pending = ready;
  function save(input) {
    const next = normalizeNetworkSettings(input);
    const operation = pending.then(async () => {
      const previous = current;
      try {
        await configure(next);
        if (next.mode !== previous.mode || next.proxyUrl !== previous.proxyUrl) {
          fs.mkdirSync(userData, { recursive: true });
          fs.writeFileSync(temp, JSON.stringify(next) + '\n', { mode: 0o600 });
          fs.renameSync(temp, file);
        }
      } catch {
        usable = false;
        try { fs.unlinkSync(temp); } catch { /* No staged file to remove. */ }
        try { await configure(previous); usable = true; } catch { /* Block provider requests until repaired. */ }
        throw new Error('无法应用或保存网络设置。');
      }
      current = next;
      usable = true;
      return { ...current };
    });
    pending = operation.catch(() => {});
    return operation;
  }

  async function fetchOn(s, input, init, fresh = false) {
    // Wait for the current settings transaction before dispatch; never retry on a different route.
    await pending;
    if (!usable) throw new Error('无法应用网络设置。');
    init?.signal?.throwIfAborted();
    if (fresh) {
      // Keep paid portraits off warmed sockets that could replay a POST before headers.
      await s.closeAllConnections();
      init?.signal?.throwIfAborted();
    }
    return s.fetch(input instanceof URL ? input.href : input, {
      ...init, credentials: 'omit', redirect: 'error', bypassCustomProtocolHandlers: true,
    });
  }
  const providerFetch = (input, init) => fetchOn(apiSession, input, init);
  const portraitProviderFetch = (input, init) => fetchOn(portraitSession, input, init, true);

  async function check(url) {
    const deadline = AbortSignal.timeout(10_000);
    try {
      const res = await providerFetch(url, { method: 'GET', signal: deadline });
      void res.body?.cancel().catch(() => {});
      return res.status === 407 ? { ok: false, code: 'proxy-auth' } : { ok: true, status: res.status };
    } catch (error) {
      if (deadline.aborted) return { ok: false, code: 'timeout' };
      const code = /(?:net::)?\b(ERR_[A-Z0-9_]+)\b/.exec(error?.message ?? '')?.[1];
      if (code === 'ERR_PROXY_AUTH_REQUESTED' || code === 'ERR_PROXY_AUTH_UNSUPPORTED' || code === 'ERR_INVALID_AUTH_CREDENTIALS') {
        return { ok: false, code: 'proxy-auth' };
      }
      return { ok: false, code: 'network', ...(code && { detail: code }) };
    }
  }

  return { ready, read: () => ({ ...current }), save, check, providerFetch, portraitProviderFetch };
}

module.exports = { normalizeNetworkSettings, createProviderNetwork };
