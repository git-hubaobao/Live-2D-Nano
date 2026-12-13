// Windows portable EXE, no npm install or dev server. The verifier itself uses Node 22+.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, open, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { verifyEmbeddedIcon } from './verify-win-icon.mjs';
import { deflateSync, inflateSync } from 'node:zlib';

const exec = promisify(execFile);
const host = '127.0.0.1';
const wantedPort = 37922;
const pidNumber = (value) => Number.isInteger(value) && value > 0;
const localApi = new Map([
  ['/api/health', 'GET'], ['/api/desktop/status', 'GET'], ['/api/desktop/launch', 'POST'],
  ['/api/desktop/close', 'POST'], ['/api/sync/stream', 'GET'], ['/api/sync/push', 'POST'],
]);
const ui = {
  apiSettings: /^(API 设置|API Settings)$/,
  closeApiSettings: /^(关闭 API 设置|Close API Settings)$/,
  library: /^(角色库|Library)$|打开角色库|Open Character Library/,
  libraryTitle: /^(角色库（示例模型|Character Library \(Samples)/,
  demoAvatar: /^(胡爆爆|Hu Baobao)$/,
  overlay: /^(主播浮窗|Overlay|桌宠|透明桌宠|透明桌宠运行中|Pet Active|Desktop Pet)$/,
  launchPet: /^(一键启动透明桌宠|Launch Desktop Pet)$/,
  closePet: /^(关闭透明桌宠窗口|Close Desktop Pet)$/,
  petCloseTitle: /^(关闭桌面人物|Close desktop pet)$/,
  io: /^(导入导出|Export|Import\/Export)$/,
  import: /^导入\s*\.zip\s*\/\s*\.psd$|^Import\s*\.zip\s*\/\s*\.psd$/i,
};

const usage = `Usage (Windows, Node 22+):
  node scripts/smoke-portable-win.mjs --exe <portable.exe> [--port 37922] [--timeout-ms 120000] [--keep-profile] [--baseline-exe <old-portable.exe>] [--screenshots <directory>]
  node scripts/smoke-portable-win.mjs --self-test
The EXE must support NANOLIVE2D_USER_DATA and NANOLIVE2D_SMOKE_CDP_PORT.
Uses a temporary profile and synthetic test data. AI requests are intercepted and never forwarded. --port describes the app's configured port; it does not change it.
Do not point --exe at an installer or unpacked development executable.`;

function parseArgs(argv) {
  const opts = { port: wantedPort, timeout: 120_000, keep: false };
  while (argv.length) {
    const arg = argv.shift();
    if (arg === '--keep-profile') opts.keep = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg === '--self-test') opts.selfTest = true;
    else if (arg === '--baseline-exe' || arg === '--screenshots') {
      const value = argv.shift();
      assert(value && !value.startsWith('--'), `${arg} requires a path`);
      opts[arg === '--baseline-exe' ? 'baseline' : 'screenshots'] = value;
    } else if (arg === '--exe') {
      opts.exe = argv.shift();
      assert(opts.exe && !opts.exe.startsWith('--'), '--exe requires the path to a portable executable');
    }
    else if (arg === '--port') opts.port = Number(argv.shift());
    else if (arg === '--timeout-ms') opts.timeout = Number(argv.shift());
    else throw new Error(`Unknown option: ${arg}`);
  }
  assert(Number.isInteger(opts.port) && opts.port >= 1024 && opts.port <= 65535, 'Invalid --port');
  assert(Number.isInteger(opts.timeout) && opts.timeout >= 5000, 'Invalid --timeout-ms (minimum 5000)');
  if (!opts.help && !opts.selfTest) assert(opts.exe, usage);
  return opts;
}

function crc32(bytes) {
  let value = 0xffffffff;
  for (const byte of bytes) {
    value ^= byte;
    for (let b = 0; b < 8; b++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  }
  return (value ^ 0xffffffff) >>> 0;
}

function png() {
  const size = 64;
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0); header.writeUInt32BE(size, 4); header[8] = 8; header[9] = 6;
  const pixels = Buffer.alloc(size * (1 + size * 4));
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = y * (1 + size * 4) + 1 + x * 4;
    if ((x - 32) ** 2 + (y - 32) ** 2 < 27 ** 2) {
      pixels.set([x < 32 ? 24 : 235, 160, y < 32 ? 240 : 75, 255], i);
    }
  }
  function chunk(name, data) {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length); out.write(name, 4, 'ascii'); data.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, -4)), out.length - 4);
    return out;
  }
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]);
}

// Stored ZIP entries, so no project dependencies, bundled art or external resources are needed.
function fixtureManifest(id, name) {
  const at = (x, y) => ({ x, y });
  const box = (x, y, w, h) => ({ x, y, w, h });
  const landmarks = {
    headPivot: at(.5, .45), neckPivot: at(.5, .51), headCenter: at(.5, .31),
    faceRadius: { rx: .16, ry: .17 }, eyeR: box(.43, .31, .08, .05), eyeL: box(.57, .31, .08, .05),
    nose: at(.5, .35), mouth: box(.5, .39, .05, .025), browR: { ...at(.43, .27), w: .07 },
    browL: { ...at(.57, .27), w: .07 }, earR: at(.35, .33), earL: at(.65, .33), cheekR: at(.4, .35),
    cheekL: at(.6, .35), bustCenter: box(.5, .68, .3, .2), hairRootR: at(.28, .18),
    hairRootL: at(.72, .18), bangsRoot: at(.5, .14),
  };
  return { id, name, width: 64, height: 64, version: '1.0.0', createdWith: 'local-smart', landmarks,
    parts: [{ id: 'smoke-disc', name: 'Smoke disc', role: 'body', group: 'body', imageUrl: 'parts/disc.png',
      zIndex: 0, visible: true, opacity: 1, depth: 0, pivot: at(.5, .5), bounds: box(0, 0, 64, 64),
      meshCols: 2, meshRows: 2, physicsWeight: 0, followHead: 0, source: 'local-smart' }] };
}

function fixture(id, name) {
  const manifest = fixtureManifest(id, name);
  const image = png();
  const entries = [['rig.model.json', Buffer.from(JSON.stringify(manifest))], ['source.png', image], ['parts/disc.png', image]];
  const local = [], central = [];
  let offset = 0;
  for (const [entry, data] of entries) {
    const nameBytes = Buffer.from(entry);
    const crc = crc32(data);
    const head = Buffer.alloc(30), directory = Buffer.alloc(46);
    head.writeUInt32LE(0x04034b50); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x21, 12);
    head.writeUInt32LE(crc, 14); head.writeUInt32LE(data.length, 18); head.writeUInt32LE(data.length, 22);
    head.writeUInt16LE(nameBytes.length, 26);
    directory.writeUInt32LE(0x02014b50); directory.writeUInt16LE(20, 4); directory.writeUInt16LE(20, 6);
    directory.writeUInt16LE(0x21, 14); directory.writeUInt32LE(crc, 16);
    directory.writeUInt32LE(data.length, 20); directory.writeUInt32LE(data.length, 24);
    directory.writeUInt16LE(nameBytes.length, 28); directory.writeUInt32LE(offset, 42);
    local.push(head, nameBytes, data); central.push(directory, nameBytes);
    offset += head.length + nameBytes.length + data.length;
  }
  const table = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(table.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, table, end]);
}

async function eventually(label, duration, check) {
  const until = performance.now() + duration;
  let last;
  do {
    try { const value = await check(); if (value) return value; last = undefined; }
    catch (error) { last = error; }
    await sleep(180);
  } while (performance.now() < until);
  throw new Error(`Timed out: ${label}${last ? ` (${last.message})` : ''}`);
}

async function unusedPort() {
  const listener = net.createServer();
  await new Promise((resolve, reject) => listener.once('error', reject).listen(0, host, resolve));
  const { port } = listener.address();
  await new Promise((resolve, reject) => listener.close((error) => error ? reject(error) : resolve()));
  return port;
}

async function listeners() {
  const { stdout } = await exec('netstat.exe', ['-ano'], { windowsHide: true, timeout: 10_000 });
  return [...stdout.matchAll(/^\s*TCP\s+(\S+):(\d+)\s+(?:0\.0\.0\.0|\[::\]):0\s+\S+\s+(\d+)\s*$/gmi)]
    .map(([, address, port, pid]) => ({ address, port: Number(port), pid: Number(pid) }));
}

async function json(url) {
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(3000) });
  assert(response.ok, `${new URL(url).pathname}: HTTP ${response.status}`);
  return response.json();
}

async function powershell(command, ...args) {
  // All interpolated arguments in these probes are validated numbers, never filesystem paths.
  assert(args.every(pidNumber));
  return (await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `& { ${command} } ${args.join(' ')}`],
    { windowsHide: true, timeout: 15_000 })).stdout.trim();
}

async function verifyProcess(pid, root, targetName) {
  assert(pidNumber(pid) && pidNumber(root));
  const executable = await powershell(`param($owner, $ancestor)
    $item = Get-CimInstance Win32_Process -Filter "ProcessId=$owner"
    $image = $item.ExecutablePath
    for ($i = 0; $item -and $i -lt 16; $i++) {
      if ($item.ProcessId -eq $ancestor) { $image; exit 0 }
      $item = Get-CimInstance Win32_Process -Filter "ProcessId=$($item.ParentProcessId)"
    }
    throw 'Listener owner does not descend from the launched portable EXE'`, pid, root);
  assert(executable && path.basename(executable).toLowerCase().endsWith('.exe'), `Cannot resolve ${targetName} executable`);
  return executable;
}

async function assertX64(executable) {
  const file = await open(executable);
  try {
    const dos = Buffer.alloc(64), pe = Buffer.alloc(6);
    assert.equal((await file.read(dos, 0, 64, 0)).bytesRead, 64);
    assert.equal(dos.toString('ascii', 0, 2), 'MZ');
    assert.equal((await file.read(pe, 0, 6, dos.readUInt32LE(0x3c))).bytesRead, 6);
    assert.equal(pe.readUInt32LE(0), 0x4550);
    assert.equal(pe.readUInt16LE(4), 0x8664, 'The running Electron executable is not AMD64/x64');
  } finally { await file.close(); }
}

class CDP {
  constructor(socket) {
    this.socket = socket;
    this.seq = 0;
    this.pending = new Map();
    this.events = new Map();
    socket.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id) this.pending.get(msg.id)?.(msg.error ? new Error(`${msg.error.code}: ${msg.error.message}`) : null, msg.result);
      else for (const callback of this.events.get(msg.method) ?? []) callback(msg.params);
    });
    socket.addEventListener('close', () => {
      for (const done of this.pending.values()) done(new Error('CDP disconnected'));
    });
  }
  static async connect(raw, port) {
    const url = new URL(raw);
    assert.equal(url.origin, `ws://${host}:${port}`);
    assert(url.pathname.startsWith('/devtools/page/'), 'Not a local CDP page endpoint');
    const socket = new WebSocket(url);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { socket.close(); reject(new Error('CDP socket did not open')); }, 5000);
      socket.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
      socket.addEventListener('error', () => { clearTimeout(timer); reject(new Error('CDP socket could not open')); }, { once: true });
    });
    return new CDP(socket);
  }
  send(method, params = {}) {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const finish = (error, result) => {
        clearTimeout(timer); this.pending.delete(id);
        if (error) reject(error); else resolve(result);
      };
      const timer = setTimeout(() => finish(new Error(`${method} timed out`)), 8000);
      this.pending.set(id, finish);
      try { this.socket.send(JSON.stringify({ id, method, params })); } catch (error) { finish(error); }
    });
  }
  on(method, callback) {
    if (!this.events.has(method)) this.events.set(method, new Set());
    const set = this.events.get(method); set.add(callback);
    return () => set.delete(callback);
  }
  async evaluate(fn, ...args) {
    const expression = `(${fn.toString()})(${args.map((arg) => JSON.stringify(arg)).join(',')})`;
    const result = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result.value;
  }
  close() { this.socket.close(); }
}

function requestDecision(request, origin) {
  const url = new URL(request.url);
  const local = url.origin === origin && !url.username && !url.password;
  const isApi = url.pathname === '/api' || url.pathname.startsWith('/api/');
  const method = request.method.toUpperCase();
  return {
    allow: local && (isApi ? localApi.get(url.pathname) === method : method === 'GET'),
    label: `${method} ${local ? (isApi ? url.pathname : 'local resource') : 'non-local resource'}`,
  };
}

async function installGuard(cdp, origin, reviews, mock = null) {
  cdp.on('Fetch.requestPaused', ({ requestId, request }) => {
    if (mock?.(requestId, request)) return;
    const { allow, label } = requestDecision(request, origin);
    if (!allow) reviews.push(label);
    void cdp.send(allow ? 'Fetch.continueRequest' : 'Fetch.failRequest', allow ? { requestId } : { requestId, errorReason: 'BlockedByClient' }).catch(() => {});
  });
  await cdp.send('Fetch.enable', { patterns: [{ urlPattern: 'http*://*', requestStage: 'Request' }] });
}

async function button(cdp, pattern, click = false) {
  return cdp.evaluate((source, flags, click) => {
    const re = new RegExp(source, flags);
    const el = [...document.querySelectorAll('button')].find((b) => !b.disabled && b.getClientRects().length &&
      [b.textContent.trim(), b.title, b.getAttribute('aria-label') || ''].some((value) => re.test(value)));
    if (el && click) el.click();
    return !!el;
  }, pattern.source, pattern.flags, click);
}

async function selectFile(cdp, filename, timeout, action) {
  await cdp.send('Page.enable');
  await cdp.send('DOM.enable');
  await cdp.send('Page.setInterceptFileChooserDialog', { enabled: true });
  let chosen;
  const off = cdp.on('Page.fileChooserOpened', (params) => { chosen = params; });
  try {
    if (action) assert(await button(cdp, action, true), 'Local input action not found');
    else {
      assert(await button(cdp, ui.io, true), 'Import/export menu button not found');
      await eventually('import ZIP/PSD menu action', timeout, () => button(cdp, ui.import, true));
    }
    const chooser = await eventually('actual file chooser from the import action', timeout, () => chosen);
    assert(chooser.backendNodeId, 'File chooser did not identify its file input');
    await cdp.send('DOM.setFileInputFiles', { files: [filename], backendNodeId: chooser.backendNodeId });
  } finally {
    off();
    await cdp.send('Page.setInterceptFileChooserDialog', { enabled: false });
  }
}

function savedRecord(cdp, id) {
  return cdp.evaluate(async (id) => {
    const dbName = 'nano_live2d_studio_db';
    if (!(await indexedDB.databases()).some((entry) => entry.name === dbName)) return null;
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open(dbName);
      request.onupgradeneeded = () => request.transaction.abort();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise((resolve, reject) => {
        const query = db.transaction('models', 'readonly').objectStore('models').get(id);
        query.onsuccess = () => {
          const rec = query.result;
          resolve(rec ? { id: rec.id, name: rec.meta.name, source: rec.meta.sourceType, parts: rec.model.parts.length,
            png: rec.model.parts[0]?.imageUrl.startsWith('data:image/png;base64,') } : null);
        };
        query.onerror = () => reject(query.error);
      });
    } finally { db.close(); }
  }, id);
}

async function assertCharacterCard(cdp, name, timeout) {
  await eventually('open Character Library', timeout, () => button(cdp, ui.library, true));
  await eventually('imported character displayed in Character Library with decoded thumbnail', timeout,
    () => cdp.evaluate((pattern, name) => {
      const heading = [...document.querySelectorAll('h2,h3')].find((h) => new RegExp(pattern, 'u').test(h.textContent.trim()));
      const card = [...document.images].find((im) => im.alt === name && im.naturalWidth === 64 && im.naturalHeight === 64);
      return !!(heading && card?.getClientRects().length);
    }, ui.libraryTitle.source, name));
}

async function verifyWindows(opts, root) {
  const exe = await realpath(path.resolve(opts.exe));
  assert(/\.exe$/i.test(exe) && (await stat(exe)).isFile(), '--exe must be a portable .exe file');
  const origin = `http://${host}:${opts.port}`;
  const profile = path.join(root, 'nano-live2d-studio');
  const baseline = opts.baseline && await realpath(path.resolve(opts.baseline));
  await verifyEmbeddedIcon(exe);
  const screenshots = opts.screenshots && path.resolve(opts.screenshots);
  if (screenshots) await mkdir(screenshots, { recursive: true });
  const id = `smoke-${randomUUID()}`, name = `Smoke ${id.slice(6, 14)}`;
  const archive = path.join(root, 'synthetic-avatar.zip');
  await mkdir(profile);
  await writeFile(archive, fixture(id, name));
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
    !/API[_-]?KEY|GEMINI|GOOGLE_GENAI|APILINK|OLINK|^PORT$|^NODE_OPTIONS$|^ELECTRON_|^NANOLIVE2D_|^PORTABLE_EXECUTABLE_/i.test(name)));
  // The Windows runner needs Node, but the launched EXE can only resolve system tools.
  const systemRoot = env.SystemRoot ?? env.SYSTEMROOT ?? 'C:\\Windows';
  for (const name of Object.keys(env)) if (name.toLowerCase() === 'path') delete env[name];
  env.PATH = [path.join(systemRoot, 'System32'), systemRoot].join(path.delimiter);
  const availablePorts = async () => {
    const occupied = (await listeners()).filter(({ port }) => [opts.port, 3001, 5173].includes(port));
    assert(!occupied.length, `Stop local app/dev listeners before running this test: ${occupied.map(({ address, port }) => `${address}:${port}`).join(', ')}`);
  };
  const blocked = [];
  const mockState = { enabled: false, generate: [], split: [], errors: [] };
  let child, cdpPort, owner, spawnError;
  const pages = async () => (await json(`http://${host}:${cdpPort}/json/list`)).filter(({ type, url }) => {
    return type === 'page' && url && new URL(url).origin === origin;
  });
  const petRoute = ({ url }) => new URL(url).searchParams.get('desktop') === '1' || new URL(url).searchParams.get('overlay') === '1';
  const checkNoKey = async () => {
    const health = await json(`${origin}/api/health`);
    assert.equal(health.ok, true, 'Local backend health not OK');
    assert.notEqual(health.hasServerKey, true, 'The standalone service unexpectedly loaded a server Key');
  };
  async function launch(imageExe = exe) {
    await availablePorts();
    do { cdpPort = await unusedPort(); } while ([opts.port, 3001, 5173].includes(cdpPort));
    child = spawn(imageExe, [], { cwd: root, stdio: 'ignore', env: {
      ...env, NANOLIVE2D_USER_DATA: profile, NANOLIVE2D_SMOKE_CDP_PORT: String(cdpPort),
    } });
    owner = undefined;
    spawnError = undefined;
    child.once('error', (error) => { spawnError = error; });
    const lease = await eventually('portable startup (packaged Electron creates the opt-in localhost CDP and backend listeners)', opts.timeout, async () => {
      if (spawnError) throw spawnError;
      if (child.exitCode !== null) throw new Error(`Portable launcher exited early with code ${child.exitCode}`);
      const ls = await listeners();
      const debug = ls.filter(({ port }) => port === cdpPort);
      const api = ls.filter(({ port }) => port === opts.port);
      if (!debug.length || !api.length) return null;
      assert(debug.every(({ address }) => address === host), 'CDP is not bound exclusively to 127.0.0.1');
      assert(api.every(({ address }) => address === host), 'Backend is not bound exclusively to 127.0.0.1');
      return { debug: debug[0], api: api[0] };
    });
    const innerExe = await verifyProcess(lease.debug.pid, child.pid, 'CDP');
    owner = lease.debug.pid;
    await assertX64(innerExe);
    if (imageExe === exe) await verifyEmbeddedIcon(innerExe);
    if (lease.api.pid !== owner) await verifyProcess(lease.api.pid, child.pid, 'backend');
    await checkNoKey();
    const target = await eventually('same-origin workbench page (not an overlay)', opts.timeout,
      async () => (await pages()).find((page) => !petRoute(page)));
    const page = await CDP.connect(target.webSocketDebuggerUrl, cdpPort);
    try { await installGuard(page, origin, blocked, imageExe === exe ? artworkMock(page, origin, mockState) : null); }
    catch (error) { page.close(); throw error; }
    return { page, target };
  }
  async function quit() {
    const closed = await powershell(`param($owner)
      $p = Get-Process -Id $owner -ErrorAction Stop
      $p.CloseMainWindow()`, owner);
    assert.equal(closed, 'True', 'The workbench had no native main window to close');
    await eventually('graceful portable exit and both TCP listeners closed', opts.timeout, async () =>
      child.exitCode !== null && !(await listeners()).some(({ port }) => port === cdpPort || port === opts.port));
    assert.equal(child.exitCode, 0, 'Portable EXE exited with a nonzero status');
    const dead = await new Promise((resolve) => {
      const socket = net.createConnection({ host, port: opts.port, timeout: 2500 });
      socket.once('connect', () => { socket.destroy(); resolve(false); });
      socket.once('timeout', () => { socket.destroy(); resolve(false); });
      socket.once('error', (error) => resolve(error.code === 'ECONNREFUSED'));
    });
    assert(dead, 'Expected ECONNREFUSED on the former backend port after application exit');
    owner = undefined;
    child = undefined;
    console.log('PASS shutdown: native window close, launcher exit 0, backend and CDP no longer listen');
  }
  async function workbench(page) {
    await eventually('preload confirms no Key in isolated profile', opts.timeout, () => page.evaluate(async () =>
      (await window.nanoDesktop?.getApiSettings?.())?.hasKey === false));
    await eventually('full workbench, library, import/export, overlay controls, and rendered stage', opts.timeout, async () =>
      await button(page, ui.library) && await button(page, ui.io) && await button(page, ui.overlay) &&
      await page.evaluate(() => {
        const canvas = document.querySelector('canvas');
        return !!(document.title === 'Live 2D Nano' && document.querySelector('.studio-titlebar')?.textContent.trim() === document.title && canvas?.getClientRects().length &&
          canvas.width > 300 && /(?:^|\D)[1-9]\d*\s*FPS\b/.test(document.body.textContent));
      }));
  }
  const stored = { id, name, source: 'imported', parts: 1, png: true };
  let page, pet;
  try {
    if (baseline) {
      page = (await launch(baseline)).page;
      await eventually('old workbench has no credentials and is ready', opts.timeout, async () =>
        await button(page, ui.io) && await page.evaluate(async () => (await window.nanoDesktop?.getApiSettings?.())?.hasKey === false));
      await selectFile(page, archive, opts.timeout);
      assert.deepEqual(await eventually('old portable saves the synthetic rig', opts.timeout, () => savedRecord(page, id)), stored);
      await page.evaluate((settings) => window.nanoDesktop.saveApiSettings(settings), syntheticSettings);
      await quit(); page.close(); page = undefined;
      console.log('PASS upgrade baseline: old package wrote a synthetic rig and encrypted dummy settings');
    }
    let run = await launch();
    page = run.page;
    if (baseline) {
      await eventually('new package restores active character from old package', opts.timeout, () => page.evaluate((id, name) =>
        localStorage.getItem('nano_live2d_active_model_id') === id &&
        [...document.querySelectorAll('span')].some((label) => label.textContent.trim() === name && label.getClientRects().length), id, name));
      assert.deepEqual(await savedRecord(page, id), stored);
      const settings = await page.evaluate(() => window.nanoDesktop.getApiSettings());
      assert.deepEqual(settings, { provider: 'google', hasKey: true, baseUrl: '', imageModel: syntheticSettings.imageModel, visionModel: syntheticSettings.visionModel });
      await page.evaluate((settings) => window.nanoDesktop.saveApiSettings(settings), { provider: 'google', clearKey: true, imageModel: syntheticSettings.imageModel, visionModel: syntheticSettings.visionModel });
      await page.send('Page.reload');
      console.log('PASS upgrade: old ZIP role, active role, model IDs and encrypted dummy key presence in shared profile');
    }
    await workbench(page);
    assert(!(await pages()).some(petRoute), 'The pet should not be open by default');
    assert.deepEqual(await savedRecord(page, id), baseline ? stored : null);
    const initialRecords = await page.evaluate(async () => {
      const known = (await indexedDB.databases()).some((db) => db.name === 'nano_live2d_studio_db');
      if (!known) return 0;
      return new Promise((resolve, reject) => {
        const open = indexedDB.open('nano_live2d_studio_db');
        open.onupgradeneeded = () => open.transaction.abort();
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const count = db.transaction('models', 'readonly').objectStore('models').count();
          count.onsuccess = () => { resolve(count.result); db.close(); };
          count.onerror = () => { reject(count.error); db.close(); };
        };
      });
    });
    assert.equal(initialRecords, baseline ? 1 : 0, 'Unexpected records after startup');
    const publicSettings = await page.evaluate(() => window.nanoDesktop?.getApiSettings?.());
    assert.equal(publicSettings?.hasKey, false, 'The workbench must report no locally configured Key');
    await eventually('Chromium writes IndexedDB only in the dedicated smoke profile', opts.timeout, async () =>
      (await stat(path.join(profile, 'IndexedDB'))).isDirectory());
    console.log('PASS startup: launched portable x64 Electron, no dev listeners, full Studio and no server Key');

    await eventually('open API Settings', opts.timeout, () => button(page, ui.apiSettings, true));
    await eventually('Google and third-party provider options', opts.timeout, () => page.evaluate(() => {
      const select = document.getElementById('api-settings-title')?.closest('dialog')?.querySelector('select');
      if (!select || select.disabled || select.value !== 'google' || !select.querySelector('option[value="third-party"]')) return false;
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, 'third-party');
      select.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }));
    await eventually('empty third-party URL/key cannot fetch models or test settings', opts.timeout, () => page.evaluate(() => {
      const dialog = document.getElementById('api-settings-title')?.closest('dialog');
      const buttons = [...(dialog?.querySelectorAll('button') ?? [])];
      return dialog?.querySelector('input[type="url"]')?.value === '' && dialog?.querySelector('input[type="password"]')?.value === '' &&
        buttons.some(b => /获取模型|get models/i.test(b.textContent) && b.disabled) &&
        buttons.some(b => /测试|test/i.test(b.textContent) && b.disabled);
    }));
    assert(await button(page, ui.closeApiSettings, true));
    console.log('PASS API settings: separate providers; empty third-party URL/key cannot initiate requests');

    const screenshotPreset = await json(`${origin}/presets/hubaobao/rig.json`);
    assert(await button(page, ui.demoAvatar, true));
    await eventually('bundled Hu Baobao preset is active for workbench capture', opts.timeout, () => page.evaluate((id) =>
      localStorage.getItem('nano_live2d_active_model_id') === id, screenshotPreset.id));
    await sleep(2450);
    await verifyTaskShell(page, opts.timeout, screenshots, owner);

    for (const [url, minimum] of [
      ['/mediapipe/face_landmarker.task', 3_000_000],
      ['/mediapipe/wasm/vision_wasm_internal.wasm', 10_000_000],
      ['/mediapipe/wasm/vision_wasm_nosimd_internal.wasm', 10_000_000],
    ]) {
      const res = await fetch(origin + url, { method: 'HEAD', redirect: 'error', signal: AbortSignal.timeout(3000) });
      assert(res.ok && Number(res.headers.get('content-length')) >= minimum &&
        !res.headers.get('content-type')?.startsWith('text/html'), `missing bundled asset: ${url}`);
    }
    console.log('PASS bundled MediaPipe assets: face landmarker and WASM served locally (camera not activated)');


    for (const [preset, folder] of [[ui.demoAvatar, 'hubaobao']]) {
      const spec = await json(`${origin}/presets/${folder}/rig.json`);
      assert(spec.id && spec.parts?.length > 1, `Invalid bundled ${folder} rig`);
      await eventually(`select bundled ${folder} preset`, opts.timeout, () => button(page, preset, true));
      await eventually(`${folder} becomes active and its texture is fetchable/decodable`, opts.timeout,
        () => page.evaluate(async (id, imagePath) => {
          if (localStorage.getItem('nano_live2d_active_model_id') !== id) return false;
          const url = new URL(imagePath, location.href);
          if (url.origin !== location.origin) return false;
          const img = new Image(); img.src = url.href;
          await img.decode();
          return img.naturalWidth > 0 && img.naturalHeight > 0;
        }, spec.id, spec.parts[0].imageUrl));
    }
    console.log('PASS presets: selected Hu Baobao and decoded the packaged texture');

    assert(await button(page, ui.overlay, true), 'Desktop pet menu not found');
    await eventually('launch Desktop Pet action', opts.timeout, () => button(page, ui.launchPet, true));
    const petTarget = await eventually('separate desktop-pet Electron page', opts.timeout,
      async () => (await pages()).find((target) => target.id !== run.target.id && petRoute(target)));
    pet = await CDP.connect(petTarget.webSocketDebuggerUrl, cdpPort);
    await installGuard(pet, origin, blocked);
    await eventually('desktop-pet UI and transparent WebGL canvas', opts.timeout, async () =>
      await button(pet, ui.petCloseTitle) && await pet.evaluate(() => {
        if (document.title === 'Live 2D Nano' && document.querySelector('.studio-titlebar')?.textContent.trim() === document.title) return false;
        const canvas = document.querySelector('canvas');
        if (!canvas?.getClientRects().length || canvas.width <= 300) return false;
        for (let node = canvas; node; node = node.parentElement) {
          const css = getComputedStyle(node);
          if (!['transparent', 'rgba(0, 0, 0, 0)'].includes(css.backgroundColor) || css.backgroundImage !== 'none') return false;
        }
        return canvas.getContext('webgl2')?.getContextAttributes()?.alpha === true;
      }));
    assert.equal(await pet.evaluate(() => document.title), 'Live 2D Nano');
    try { console.log(await nativeProbe('Tray', owner)); }
    catch { console.log('UNVERIFIED tray: Windows Shell accessibility probe unavailable'); }
    assert(await button(page, ui.overlay, true), 'Active desktop pet menu not found');
    await eventually('close Desktop Pet action', opts.timeout, () => button(page, ui.closePet, true));
    await eventually('pet closes but workbench remains', opts.timeout, async () => {
      const targets = await pages();
      return !targets.some(({ id }) => id === petTarget.id) && targets.some(({ id }) => id === run.target.id);
    });
    pet.close(); pet = undefined;
    await checkNoKey();
    console.log('PASS pet: on-demand separate window, alpha-enabled canvas and transparent CSS, closes independently');

    await eventually('open independent split page for PSD import', opts.timeout, () => openTask(page, 'decompose'));
    await selectFile(page, fileURLToPath(new URL('./fixtures/synthetic-layers.psd', import.meta.url)), opts.timeout, /本地导入 PSD \/ ZIP|Import PSD \/ ZIP locally/);
    await eventually('PSD imports into IndexedDB without a key', opts.timeout, async () => {
      const active = await page.evaluate(() => localStorage.getItem('nano_live2d_active_model_id'));
      if (!active?.startsWith('psd-')) return false;
      const record = await savedRecord(page, active);
      return record?.parts === 1 && record.png;
    });
    console.log('PASS PSD: local import via Split Layers path, no API key');
    await selectFile(page, archive, opts.timeout);
    const before = await eventually('synthetic ZIP saved by app into IndexedDB', opts.timeout, () => savedRecord(page, id));
    assert.deepEqual(before, stored);
    await assertCharacterCard(page, name, opts.timeout);
    assert.deepEqual(blocked, [], 'Unexpected renderer requests were blocked');
    console.log('PASS import: chose a generated ZIP using the real import UI, verified library thumbnail and IndexedDB');
    await quit();
    page.close(); page = undefined;

    run = await launch();
    page = run.page;
    await workbench(page);
    await eventually('custom avatar becomes active again after relaunch', opts.timeout,
      () => page.evaluate((id, name) => localStorage.getItem('nano_live2d_active_model_id') === id &&
        [...document.querySelectorAll('span')].some((label) => label.textContent.trim() === name && label.getClientRects().length), id, name));
    await assertCharacterCard(page, name, opts.timeout);
    assert.deepEqual(await savedRecord(page, id), before);
    assert.deepEqual(blocked, [], 'Unexpected renderer requests were blocked');
    console.log('PASS restart: same local origin/profile, imported character restored in Studio, Library and IndexedDB');
    await page.send('Page.reload');
    await workbench(page);
    await verifyMockTasks(page, mockState, opts.timeout, screenshots, owner, root);
    await verifyEmptyStage(page, opts.timeout);
    assert.deepEqual(blocked, [], 'Unexpected renderer requests were blocked');
    await quit();
  } finally {
    pet?.close(); page?.close();
    // A failure never authorizes touching an unrelated process. Only terminate the actual node-spawned process tree.
    if (child?.pid && child.exitCode === null && child.signalCode === null) {
      if (owner) await powershell('param($owner) $p = Get-Process -Id $owner -ErrorAction Stop; $p.CloseMainWindow()', owner).catch(() => {});
      await eventually('cleanup of smoke launcher', 3000, () => child.exitCode !== null || child.signalCode !== null).catch(() => {});
      if (child.exitCode === null && child.signalCode === null) {
        await exec('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, timeout: 10_000 }).catch(() => {});
      }
    }
    const possiblyListening = cdpPort && await listeners().then(
      (rows) => rows.some(({ port }) => port === cdpPort || port === opts.port), () => true);
    if (possiblyListening) {
      opts.keep = true;
      console.error('A smoke listener is still present (or was acquired by another process); leaving the temporary profile untouched.');
    }
  }
}

const syntheticSettings = { provider: 'google', imageModel: 'gemini-nano-banana-3', visionModel: 'smoke-vision-placeholder', apiKey: 'synthetic-not-a-real-key' };
const mockOriginal = `data:image/png;base64,${png().toString('base64')}`;
const taskClose = /^(关闭创作页|Close task)$/;
const generateAction = /^(生成立绘|Generate Portrait)$/;
const splitAction = /^(开始拆件|Start splitting)$/;
const openSettings = /^(打开设置|Open Settings)$/;

function artworkMock(cdp, origin, state) {
  return (requestId, request) => {
    const url = new URL(request.url);
    if (!state.enabled || url.origin !== origin || request.method !== 'POST') return false;
    if (!['/api/generate-character', '/api/decompose'].includes(url.pathname)) return false;
    const isGenerate = url.pathname === '/api/generate-character';
    const log = isGenerate ? state.generate : state.split;
    try { log.push(JSON.parse(request.postData)); }
    catch { log.push(null); state.errors.push('Invalid renderer request body'); }
    const nth = log.length;
    // Always satisfy locally in CDP or block. Never continue a paid endpoint to the app server.
    if (!isGenerate && nth === 1) {
      const pending = setTimeout(() => void cdp.send('Fetch.failRequest', { requestId, errorReason: 'Aborted' }).catch(() => {}), 3000);
      pending.unref();
      return true;
    }
    const send = async () => {
      let body, status = 200, contentType = 'application/json';
      if (isGenerate && nth === 1) { status = 503; body = JSON.stringify({ error: 'Synthetic generation failure' }); }
      else if (isGenerate) body = JSON.stringify({ imageUrl: mockOriginal, model: 'synthetic' });
      else {
        const rig = fixtureManifest('mock', 'Mock');
        const part = { ...rig.parts[0], imageUrl: mockOriginal };
        contentType = 'text/event-stream';
        body = { stage: 'part', step: 1, totalSteps: 2, message: 'Synthetic layer', part };
        body = `data: ${JSON.stringify(body)}\n\ndata: ${JSON.stringify({ stage: 'complete', parts: [part], landmarks: rig.landmarks, cleanSourceUrl: mockOriginal })}\n\n`;
      }
      await cdp.send('Fetch.fulfillRequest', { requestId, responseCode: status,
        responseHeaders: [{ name: 'Content-Type', value: contentType }], body: Buffer.from(body).toString('base64') });
    };
    void sleep(450).then(send).catch(() => state.errors.push('Could not fulfill synthetic renderer request'));
    return true;
  };
}

async function openTask(page, task, where = 'workbench') {
  return page.evaluate((task, where) => {
    const index = task === 'generate' ? 0 : 1;
    const button = document.querySelectorAll(`[data-entry="${where}"] button`)[index];
    if (!button || !button.getClientRects().length) return false;
    button.focus(); button.click();
    return true;
  }, task, where);
}
const activeTask = (page, type) => page.evaluate((type) => Boolean(document.querySelector(`dialog[data-task="${type}"][open]`)), type);
async function press(page, key, vk) {
  for (const type of ['keyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: vk });
}
async function screenshot(page, dir, name) {
  if (!dir) return;
  const { data } = await page.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
  await writeFile(path.join(dir, `${name}.png`), Buffer.from(data, 'base64'));
}
async function viewport(page) {
  return page.evaluate(() => ({ w: innerWidth, h: innerHeight, dpr: devicePixelRatio }));
}
async function assertEntryLayout(page, timeout) {
  await eventually('both creation buttons are visible, hit-testable and clear of native controls and utilities', timeout, () => page.evaluate(() => {
    const toolbar = document.querySelector('.workbench-tools-right').getBoundingClientRect();
    const controls = navigator.windowControlsOverlay?.getTitlebarAreaRect();
    const buttons = [...document.querySelectorAll('[data-entry="workbench"] button')];
    if (buttons.length !== 2 || !controls?.height || !navigator.windowControlsOverlay.visible || controls.width >= innerWidth) return false;
    return buttons.every((b) => {
      const r = b.getBoundingClientRect();
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return b.contains(hit) && r.top >= controls.height && r.right <= innerWidth &&
        !(r.right > toolbar.left && r.left < toolbar.right && r.bottom > toolbar.top && r.top < toolbar.bottom);
    });
  }));
}

async function nativeProbe(action, owner, destination) {
  assert(pidNumber(owner));
  assert(!destination || path.isAbsolute(destination));
  const script = fileURLToPath(new URL('./smoke-native-window.ps1', import.meta.url));
  const result = await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script,
    '-Owner', String(owner), '-Action', action, ...(destination ? ['-Destination', destination] : [])], { windowsHide: true, timeout: 18000 });
  return result.stdout.trim();
}

async function assertTaskLayout(page, task, timeout, geometry) {
  await eventually(`${geometry}: ${task} settings and primary action are visible`, timeout, () => page.evaluate((task) => {
    const dialog = document.querySelector(`dialog[data-task="${task}"][open]`);
    if (!dialog || dialog.querySelector('details,summary')) return false;
    const controls = [...dialog.querySelectorAll('.task-settings :is(select,input)')];
    if (controls.length !== (task === 'generate' ? 2 : 3)) return false;
    const action = dialog.querySelector('.task-primary');
    const body = dialog.querySelector('.task-body');
    const area = body.getBoundingClientRect();
    const visible = (el, top, bottom) => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return r.width > 0 && r.height > 0 && r.top >= top && r.bottom <= bottom &&
        r.left >= 0 && r.right <= innerWidth && el.contains(hit);
    };
    return body.scrollWidth <= body.clientWidth && visible(action, 36, innerHeight) &&
      dialog.querySelector('.task-preview-image').getBoundingClientRect().height > 0 &&
      controls.every((el) => visible(el, area.top, area.bottom)) &&
      (task !== 'generate' || [...controls[1].options].some((option) => option.value === '8K')) &&
      (task !== 'decompose' || ![...controls[1].options].some((option) => option.value === '8K'));
  }, task));
}

async function verifyTaskShell(page, timeout, screenshots, owner) {
  const actual = await viewport(page);
  const native = await powershell(`param($pidNumber)
    Add-Type 'using System; using System.Runtime.InteropServices; public static class WindowInfo {
      [DllImport("user32.dll")] public static extern IntPtr GetMenu(IntPtr h);
      [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr h);
      [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int command);
    }'
    $p=Get-Process -Id $pidNumber -ErrorAction Stop
    "$($p.MainWindowTitle)|$([WindowInfo]::GetMenu($p.MainWindowHandle))|$([WindowInfo]::GetDpiForWindow($p.MainWindowHandle))"
  `, owner);
  assert.match(native, /^Live 2D Nano\|0\|\d+$/, 'Native title or top-level Windows menu is incorrect');
  console.log(`OBSERVED default packaged viewport ${actual.w}x${actual.h} DIP; Windows DPI ${native.split('|').at(-1)}, DPR ${actual.dpr}`);
  await assertEntryLayout(page, timeout);
  await screenshot(page, screenshots, '01-workbench');
  if (screenshots) {
    try { console.log(await nativeProbe('Capture', owner, path.join(screenshots, '01-workbench-native.png'))); }
    catch { console.log('UNVERIFIED native capture: screen copy failed; renderer screenshots still available'); }
  }
  const minimum = await nativeProbe('Minimum', owner);
  assert.equal(minimum, '920x620 DIP', 'Native window minimum does not match the configured size');
  console.log(`PASS native window rejects undersize resize: ${minimum}`);
  const controls = await nativeProbe('Controls', owner);
  assert.match(controls, /maximize True; minimize True; restored True/);
  console.log(controls);
  await press(page, 'Alt', 18);
  await assertEntryLayout(page, timeout);
  for (const lang of ['en', 'zh-CN']) {
    assert(await button(page, /Switch interface to English|切换界面为简体中文/, true));
    await eventually('localized title and both entry labels', timeout, () => page.evaluate((lang) => {
      const entry = document.querySelector('[data-entry="workbench"]');
      return document.documentElement.lang === lang && document.title === 'Live 2D Nano' &&
        (lang === 'en' ? /Generate Portrait.*Split Layers/.test(entry.textContent) : /生成立绘.*拆分图层/.test(entry.textContent));
    }, lang));
  }
  for (const [mode, color] of [['dark', 'rgb(25, 27, 22)'], ['light', 'rgb(245, 246, 242)']]) {
    assert(await button(page, /切换明暗主题|Toggle Light \/ Dark Theme/, true));
    await eventually('shell, title area and page background update together', timeout, () => page.evaluate((mode, color) => {
      const root = document.querySelector('.workbench');
      return root.dataset.uiTheme === mode && [root, document.querySelector('.studio-titlebar'), document.documentElement]
        .every((node) => getComputedStyle(node).backgroundColor === color);
    }, mode, color));
    if (screenshots && mode === 'dark') {
      try { console.log(await nativeProbe('Capture', owner, path.join(screenshots, '06-workbench-dark-native.png'))); }
      catch { console.log('UNVERIFIED dark native capture: screen copy failed'); }
    }
  }
  for (const task of ['generate', 'decompose']) {
    assert(await openTask(page, task));
    await eventually(`no-key ${task} page opens directly`, timeout, () => activeTask(page, task));
    assert(await page.evaluate((task) => {
      const view = document.querySelector('dialog[open]');
      return view.querySelector('.task-primary').disabled && view.querySelector('.task-feedback').textContent.includes('API') &&
        (task === 'generate' ? !!view.querySelector('textarea') && !view.querySelector('input[type=radio]') : !view.querySelector('textarea') && !!view.querySelector('input[type=radio]'));
    }, task));
    await assertTaskLayout(page, task, timeout, 'default viewport');
    const shot = task === 'generate' ? '02-generate' : '03-decompose';
    await screenshot(page, screenshots, shot);
    if (screenshots) {
      try { await nativeProbe('Capture', owner, path.join(screenshots, `${shot}-native.png`)); }
      catch { console.log(`UNVERIFIED native ${task} capture; renderer screenshot still available`); }
    }
    await press(page, 'Tab', 9);
    assert(await page.evaluate(() => document.querySelector('dialog[open]').contains(document.activeElement)));
    await press(page, 'Escape', 27);
    await eventually('Esc closes unsent task and restores focus to invoking button', timeout, () => page.evaluate(() =>
      !document.querySelector('dialog[open]') && !!document.activeElement.closest('[data-entry="workbench"]')));
  }
  // CDP resize verifies responsive content at target DIP geometries; no system scaling settings are changed.
  for (const [width, height, scale] of [[920, 620, 1], [920, 620, 1.25], [920, 620, 1.5], [740, 540, 1.5], [600, 490, 1.5]]) {
    await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false });
    for (const task of ['generate', 'decompose']) {
      assert(await openTask(page, task));
      await assertTaskLayout(page, task, timeout, `${width}x${height} DPR ${scale}`);
      if (width === 920 && scale === 1) await screenshot(page, screenshots, `07-minimum-${task}`);
      assert(await button(page, taskClose, true));
    }
  }
  await page.send('Emulation.clearDeviceMetricsOverride');
  console.log('PASS shell: native title and no menu; Alt, localization, renderer theme, tab/Esc, and unfolded settings and task buttons at emulated 100%/125%/150%');
}

async function pasteImage(page) {
  await page.evaluate(async (data) => {
    const blob = await (await fetch(data)).blob();
    const transfer = new DataTransfer();
    transfer.items.add(new File([blob], 'clipboard.png', { type: 'image/png' }));
    document.activeElement.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: transfer }));
  }, mockOriginal);
}

async function verifyMockTasks(page, state, timeout, screenshots, owner, root) {
  const initialId = await page.evaluate(() => localStorage.getItem('nano_live2d_active_model_id'));
  assert(await openTask(page, 'generate'));
  await eventually('generate dialog', timeout, () => activeTask(page, 'generate'));
  await page.evaluate(() => document.querySelector('dialog[open] textarea').focus());
  await page.send('Input.insertText', { text: 'Synthetic portrait prompt' });
  await pasteImage(page);
  await eventually('pasted image is the reference only', timeout, () => page.evaluate(() => !!document.querySelector('dialog[open] .task-reference img') && !document.querySelector('dialog[open] .task-preview img')));
  await page.evaluate(() => {
    const resolution = document.querySelectorAll('dialog[open] .task-settings select')[1];
    resolution.value = '8K';
    resolution.dispatchEvent(new Event('change', { bubbles: true }));
  });
  assert(await button(page, openSettings, true));
  await eventually('API settings replace visible task', timeout, () => page.evaluate(() => !!document.querySelector('.settings-dialog[open]') && !document.querySelector('dialog[data-task][open]')));
  state.enabled = true;
  await page.evaluate((settings) => window.nanoDesktop.saveApiSettings(settings), syntheticSettings);
  assert(await button(page, ui.closeApiSettings, true));
  await eventually('settings return preserves text and reference, rechecks availability', timeout, () => page.evaluate(() => {
    const task = document.querySelector('dialog[data-task="generate"][open]');
    return task?.querySelector('textarea')?.value === 'Synthetic portrait prompt' && !!task.querySelector('.task-reference img') &&
      task.querySelectorAll('.task-settings select')[1].value === '8K' && !task.querySelector('.task-primary').disabled;
  }));
  const doubleSubmit = () => page.evaluate(() => {
    const action = document.querySelector('dialog[open] .task-primary'); action.click(); action.click();
  });
  await doubleSubmit();
  await eventually('generation failure message and retained retry controls', timeout, () => page.evaluate(() => document.querySelector('dialog[open] [role=alert]')?.textContent.includes('Synthetic generation failure')));
  assert.equal(state.generate.length, 1);
  await doubleSubmit();
  await eventually('generation retry succeeds', timeout, () => page.evaluate(() => document.querySelector('dialog[open] .task-preview img')?.naturalWidth === 64));
  assert.equal(state.generate.length, 2);
  assert.equal(state.generate[1].prompt, 'Synthetic portrait prompt');
  assert.equal(state.generate[1].referenceImage, mockOriginal);
  assert.equal(state.generate[1].aspectRatio, '3:4');
  assert.equal(state.generate[0].imageSize, '8K');
  assert.equal(state.generate[1].imageSize, '8K');
  assert.equal(state.split.length, 0);
  assert.equal(await page.evaluate(() => localStorage.getItem('nano_live2d_active_model_id')), initialId);
  await press(page, 'Escape', 27);
  await eventually('unsaved original close warning', timeout, () => button(page, /继续编辑|Keep editing/, true));
  await screenshot(page, screenshots, '04-generate-result');
  assert(await button(page, /保存图片|Save image/, true));
  const savedOriginal = path.join(root, 'saved-original.png');
  try { await nativeProbe('SaveOriginal', owner, savedOriginal); }
  catch (err) {
    const error = await page.evaluate(() => document.querySelector('dialog[open] .task-error')?.textContent);
    throw new Error(`Native save probe failed${error ? ` (task: ${error})` : ''}`, { cause: err });
  }
  await eventually('native Save As wrote the original PNG', timeout, async () => (await stat(savedOriginal)).size > 0);
  assert.deepEqual(await readFile(savedOriginal), png(), 'Save changed the original PNG bytes');
  await eventually('save confirmation resets unsaved result state', timeout, () => button(page, /再次保存|Save again/));
  assert(await button(page, /用此图拆件|Split this image/, true));
  await eventually('handoff preserves the exact original image', timeout, () => page.evaluate((url) =>
    document.querySelector('dialog[data-task="decompose"][open] .task-preview img')?.getAttribute('src') === url, mockOriginal));
  assert.equal(state.split.length, 0);
  assert.equal(await page.evaluate(() => localStorage.getItem('nano_live2d_active_model_id')), initialId);
  assert(await button(page, splitAction, true));
  await eventually('only user click submits split', timeout, () => state.split.length === 1);
  assert.equal(state.split[0].imageUrl, mockOriginal);
  assert.equal(state.split[0].width, 864);
  assert.equal(state.split[0].height, 864);
  assert.equal(state.split[0].removeBgFirst, false);
  assert(await button(page, /取消拆件|Cancel splitting/, true));
  await eventually('split cancellation preserves original', timeout, () => page.evaluate((url) =>
    document.querySelector('dialog[open] [role=alert]')?.textContent.includes('已取消') &&
    document.querySelector('dialog[open] .task-preview img')?.getAttribute('src') === url, mockOriginal));
  await doubleSubmit();
  await eventually('streamed split result can load into workbench', timeout, () => button(page, /载入工作台|Load into workbench/));
  assert.equal(state.split.length, 2);
  assert.equal(await page.evaluate(() => localStorage.getItem('nano_live2d_active_model_id')), initialId);
  await screenshot(page, screenshots, '05-decompose-result');
  assert(await button(page, /载入工作台|Load into workbench/, true));
  await eventually('explicit load changes active role; source generation result remains available', timeout, () => page.evaluate(() =>
    localStorage.getItem('nano_live2d_active_model_id')?.startsWith('nb3-') && !!document.querySelector('dialog[data-task="generate"][open] .task-preview img')));
  assert(await button(page, taskClose, true));
  await eventually('saved original closes without discard confirmation', timeout, () => page.evaluate(() => !document.querySelector('dialog[open]')));
  assert(await openTask(page, 'decompose'));
  await eventually('direct split entry does not reuse prior handoff', timeout, () => page.evaluate(() =>
    !!document.querySelector('dialog[data-task="decompose"][open]') && !document.querySelector('dialog[open] .task-preview img')));
  await pasteImage(page);
  await eventually('split paste is the source and does not submit', timeout, () => page.evaluate((url) =>
    document.querySelector('dialog[open] .task-preview img')?.getAttribute('src') === url, mockOriginal));
  assert.equal(state.split.length, 2);
  assert(await button(page, taskClose, true));
  assert.deepEqual(state.errors, []);
  state.enabled = false;
  await page.evaluate((settings) => window.nanoDesktop.saveApiSettings(settings), { provider: 'google', clearKey: true, imageModel: syntheticSettings.imageModel, visionModel: syntheticSettings.visionModel });
  console.log('PASS packaged renderer with mocked AI responses: independent drafts/paste, guarded requests, dedupe, retry, explicit handoff, abort and explicit load');
}

async function verifyEmptyStage(page, timeout) {
  // Hide demos and remove synthetic records using only this smoke profile, not the user's library.
  await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('nano_live2d_studio_db');
      request.onsuccess = () => resolve(request.result);
      request.onerror = reject;
    });
    const tx = db.transaction('models', 'readwrite');
    await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = reject; tx.objectStore('models').clear(); });
    db.close();
    localStorage.removeItem('nano_live2d_active_model_id');
  });
  await page.send('Page.reload');
  {
    await eventually('open library to hide a demo', timeout, () => button(page, ui.library, true));
    await eventually('hide a demo using real UI', timeout, () => button(page, /从工作台与角色库移除此默认角色|Remove default demo avatar/, true));
    await page.send('Page.reload');
    await eventually('reload finished', timeout, () => button(page, ui.library));
  }
  for (const task of ['generate', 'decompose']) {
    await eventually('empty stage has separate task entries', timeout, () => openTask(page, task, 'empty'));
    await eventually(`empty stage directly opens ${task}`, timeout, () => activeTask(page, task));
    assert(await button(page, taskClose, true));
  }
  assert(await button(page, /导入 PSD \/ ZIP|Import PSD \/ ZIP/));
  assert(await button(page, /恢复默认示例|Restore Demos/, true));
  console.log('PASS empty stage: both direct creation paths, local-import action and demo restoration');
}

async function selfTestCDP() {
  const commands = [];
  // Exercise the CDP client's dispatch and guard without a browser, a user profile or HTTP calls.
  class Socket extends EventTarget {
    send(raw) {
      const command = JSON.parse(raw);
      commands.push(command);
      queueMicrotask(() => this.message(command.method === 'DeliberateError'
        ? { id: command.id, error: { code: -32000, message: 'test failure' } }
        : { id: command.id, result: {} }));
    }
    message(value) { this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(value) })); }
    close() { this.dispatchEvent(new Event('close')); }
  }
  const origin = `http://${host}:${wantedPort}`;
  const socket = new Socket(), cdp = new CDP(socket), blocked = [];
  await installGuard(cdp, origin, blocked);
  const sample = [
    ['GET', `${origin}/api/health`, true],
    ['GET', `${origin}/api/sync/stream?role=master`, true],
    ['POST', `${origin}/api/desktop/launch`, true],
    ['GET', `${origin}/presets/sample.png`, true],
    ['POST', `${origin}/api/decompose`, false],
    ['POST', `${origin}/api/generate-character`, false],
    ['POST', `${origin}/api/test-connection`, false],
    ['GET', `${origin}/api/regenerate-part`, false],
    ['POST', `${origin}/presets/sample.png`, false],
    ['GET', 'https://example.invalid/image', false],
  ];
  for (const [method, url] of sample) {
    const requestId = `req${commands.length}`;
    socket.message({ method: 'Fetch.requestPaused', params: { requestId, request: { method, url } } });
  }
  assert.equal(commands[0].method, 'Fetch.enable');
  assert.deepEqual(commands.slice(1).map(({ method }) => method === 'Fetch.continueRequest'), sample.map(([, , safe]) => safe));
  assert.equal(blocked.length, sample.filter(([, , safe]) => !safe).length);
  await assert.rejects(cdp.send('DeliberateError'), /-32000: test failure/);
  const outstanding = cdp.send('Disconnect');
  cdp.close();
  await assert.rejects(outstanding, /CDP disconnected/);
}

async function selfTest(root) {
  assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926);
  assert.equal(parseArgs(['--exe', 'a.exe', '--port', '49322', '--keep-profile']).port, 49322);
  assert.throws(() => parseArgs(['--exe', 'a.exe', '--port', 'NaN']));
  assert.throws(() => parseArgs(['--exe', '--keep-profile']));
  await selfTestCDP();
  const file = path.join(root, 'synthetic-avatar.zip');
  await writeFile(file, fixture('self-test', 'Synthetic Avatar'));
  const { stdout } = await exec('tar.exe', ['-tf', file], { windowsHide: true });
  assert.deepEqual(stdout.trim().split(/\r?\n/), ['rig.model.json', 'source.png', 'parts/disc.png']);
  const { stdout: manifest } = await exec('tar.exe', ['-xOf', file, 'rig.model.json'], { windowsHide: true });
  assert.equal(JSON.parse(manifest).parts[0].imageUrl, 'parts/disc.png');
  const { stdout: texture } = await exec('tar.exe', ['-xOf', file, 'parts/disc.png'], { windowsHide: true, encoding: 'buffer' });
  assert.equal(texture.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.equal(texture.readUInt32BE(16), 64);
  assert.equal(texture.readUInt32BE(20), 64);
  assert.equal(texture.toString('ascii', 37, 41), 'IDAT');
  const size = texture.readUInt32BE(33);
  const payload = inflateSync(texture.subarray(41, 41 + size));
  assert.equal(payload.length, 64 * (1 + 64 * 4));
  assert.equal(payload[4], 0, 'Synthetic texture corner is transparent');
  assert.equal(payload[(1 + 64 * 4) * 32 + 1 + 4 * 32 + 3], 255, 'Synthetic texture center is opaque');
  const local = net.createServer();
  await new Promise((resolve, reject) => local.once('error', reject).listen(0, host, resolve));
  try {
    const { port } = local.address();
    assert((await listeners()).some((line) => line.pid === process.pid && line.port === port && line.address === host),
      'Windows TCP listener probe did not find its own test socket');
  } finally { await new Promise((resolve) => local.close(resolve)); }
  console.log('PASS self-test: CLI options, synthetic ZIP/PNG, Windows listener probe, and mocked CDP/HTTP guard. No EXE was started.');
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) { console.log(usage); return; }
  assert.equal(process.platform, 'win32', 'Windows is required');
  assert(Number(process.versions.node.split('.')[0]) >= 22, 'Node 22+ is required for the smoke harness');
  const base = await realpath(tmpdir());
  const root = await mkdtemp(path.join(base, 'nano-portable-smoke-'));
  try {
    if (opts.selfTest) await selfTest(root);
    else await verifyWindows(opts, root);
  } finally {
    if (opts.keep) console.log(`Temporary smoke files preserved: ${root}`);
    else {
      const resolved = await realpath(root);
      assert.equal(path.dirname(resolved).toLowerCase(), base.toLowerCase(), 'Refusing recursive cleanup outside OS temp');
      assert(/^nano-portable-smoke-[a-z0-9]+$/i.test(path.basename(resolved)), 'Refusing recursive cleanup of a non-smoke directory');
      await rm(resolved, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
    }
  }
}

main().catch((error) => { console.error('FAIL', error); process.exitCode = 1; });
