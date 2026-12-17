const fs = require('node:fs');
const path = require('node:path');

function normalizeProvider(provider) {
  if (provider === 'google' || provider === 'openai') return provider;
  if (provider === 'third-party' || provider === 'apilink') return 'third-party';
  throw new Error('不支持的 API 供应商。');
}

function normalizeBaseUrl(value) {
  if (typeof value !== 'string' || value.length > 2048 || /[\x00-\x20\x7f]/.test(value)) {
    throw new Error('站点 URL 格式不正确。');
  }
  const raw = value.trim();
  if (!raw) return '';
  let url;
  try { url = new URL(raw); } catch { throw new Error('站点 URL 格式不正确。'); }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('站点 URL 仅支持不含凭据、参数或片段的 HTTP(S) 地址。');
  }
  let normalized = url.toString().replace(/\/+$/, '');
  normalized = normalized.replace(/\/v1(?:beta)?$/i, '');
  return normalized;
}

function createApiSettings(userData, safeStorage) {
  const file = path.join(userData, 'api-settings.json');

  function read() {
    try {
      const obj = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (obj.version === 1 && obj.providers && ['google', 'openai', 'apilink', 'third-party'].includes(obj.provider)) return obj;
    } catch (err) {
      if (err.code !== 'ENOENT') throw new Error('无法读取本机 API 设置。');
    }
    return { version: 1, provider: 'google', providers: {} };
  }

  function getEntry(state, provider) {
    return provider === 'third-party'
      ? (state.providers['third-party'] ?? state.providers.apilink ?? {})
      : (state.providers[provider] ?? {});
  }

  function describe(state, provider = normalizeProvider(state.provider)) {
    provider = normalizeProvider(provider);
    const entry = getEntry(state, provider);
    return {
      provider,
      hasKey: typeof entry.encryptedKey === 'string' && entry.encryptedKey.length > 0,
      baseUrl: entry.baseUrl || '',
      imageModel: entry.imageModel || '',
      visionModel: entry.visionModel || '',
    };
  }

  function readPublic(provider) {
    const state = read();
    const profile = describe(state, provider === undefined ? undefined : normalizeProvider(provider));
    const { languageModels } = getEntry(state, profile.provider);
    return profile.hasKey && Array.isArray(languageModels) ? { ...profile, languageModels } : profile;
  }

  function encryptionAvailable() {
    return safeStorage.isEncryptionAvailable() && safeStorage.getSelectedStorageBackend?.() !== 'basic_text';
  }

  function readPrivate(requestedProvider) {
    const state = read();
    const { hasKey, ...config } = describe(state, requestedProvider === undefined ? undefined : normalizeProvider(requestedProvider));
    const entry = getEntry(state, config.provider);
    let apiKey = '';
    if (hasKey) {
      try {
        if (!encryptionAvailable()) throw new Error();
        apiKey = safeStorage.decryptString(Buffer.from(entry.encryptedKey, 'base64'));
      } catch {
        throw new Error('无法解密本机 API Key，请清除后重新填写。');
      }
    }
    return { ...config, apiKey };
  }

  function checkedText(value, max, fieldName) {
    if (typeof value !== 'string' || value.length > max || /[\x00-\x1f\x7f]/.test(value)) {
      throw new Error(`${fieldName} 格式不正确。`);
    }
    return value.trim();
  }

  function save(input) {
    if (!input) throw new Error('不支持的 API 供应商。');
    const provider = normalizeProvider(input.provider);
    const baseUrl = provider === 'third-party' ? normalizeBaseUrl(input.baseUrl ?? '') : '';
    const imageModel = checkedText(input.imageModel, 250, '图像模型 ID');
    const visionModel = checkedText(input.visionModel, 250, '视觉模型 ID');
    const key = input.apiKey == null ? '' : checkedText(input.apiKey, 4096, 'API Key');
    const state = read();
    const previous = getEntry(state, provider);
    if (provider === 'third-party' && previous.encryptedKey && baseUrl !== (previous.baseUrl || '') && !key && input.clearKey !== true) {
      throw new Error('更换站点 URL 后，请重新输入该站点的 API Key，或明确清除旧 Key。');
    }
    const entry = { ...previous, baseUrl, imageModel, visionModel };
    if (key || input.clearKey || baseUrl !== (previous.baseUrl || '')) delete entry.languageModels;
    if (input.clearKey === true) delete entry.encryptedKey;
    if (key) {
      if (!encryptionAvailable()) throw new Error('系统加密不可用，未保存 API Key。');
      entry.encryptedKey = safeStorage.encryptString(key).toString('base64');
    }
    if (entry.encryptedKey && Array.isArray(input.languageModels)) {
      entry.languageModels = [...new Set(input.languageModels.map(id => checkedText(id, 250, '语言模型 ID')).filter(Boolean))];
    }
    state.provider = provider;
    state.providers[provider] = entry;
    const tmp = `${file}.tmp`;
    fs.mkdirSync(userData, { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(state), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, file);
    return describe(state, provider);
  }

  return { readPublic, readPrivate, save };
}

module.exports = { createApiSettings, normalizeBaseUrl, normalizeProvider };
