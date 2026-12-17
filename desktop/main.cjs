const {
  app,
  dialog,
  BrowserWindow,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  screen,
  safeStorage,
  session,
  shell,
  Tray,
} = require('electron');
const path = require('node:path');
const { writeFile } = require('node:fs/promises');
const { title: PRODUCT_NAME, titlebarHeight, themes } = require('./brand/theme.json');
const { randomBytes } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { createApiSettings, normalizeBaseUrl } = require('./apiSettings.cjs');
const { createProviderNetwork } = require('./providerNetwork.cjs');

// Keep WebGL2 rendering smoothly at 60 FPS even when unfocused / other apps are in foreground!
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('enable-transparent-visuals');
if (process.platform === 'linux') {
  app.commandLine.appendSwitch('disable-gpu-compositing');
}

const isMac = process.platform === 'darwin';
const isWin = process.platform === 'win32';
const appIcon = path.join(__dirname, 'brand', isWin ? 'live-2d-nano.ico' : 'app-icon.png');
const HOTKEY_LABEL = isMac ? '⌘⇧L' : 'Ctrl+Shift+L';

const LOCAL_ORIGIN = 'http://127.0.0.1:37922';
const webPreferences = {
  preload: path.join(__dirname, 'preload.cjs'),
  contextIsolation: true,
  nodeIntegration: false,
  sandbox: true,
  backgroundThrottling: false,
};

let studioWin = null;
let petWin = null;
let petLoad = null;
let tray = null;
let clickThrough = false;
let cursorTimer = null;
let studioServer = null;
let studioOrigin = LOCAL_ORIGIN;
let standalone = true;
let exiting = false;

// Capture the packaged app's historical profile before changing the user-facing name.
// Older portable packages derive this name from package.json `name`, not builder productName.
const profile = process.env.NANOLIVE2D_USER_DATA;
const hasProfileOverride = Boolean(profile && path.isAbsolute(profile));
const legacyProfile = app.isPackaged
  ? path.join(app.getPath('appData'), 'nano-live2d-studio')
  : app.getPath('userData');
app.setName(PRODUCT_NAME);
app.setPath('userData', hasProfileOverride ? profile : legacyProfile);
if (isWin && app.isPackaged) app.setAppUserModelId('com.nanolive2d.desktop');
if (hasProfileOverride) {
  const smokePort = Number(process.env.NANOLIVE2D_SMOKE_HTTP_PORT);
  if (Number.isInteger(smokePort) && smokePort >= 1024 && smokePort <= 65535) {
    studioOrigin = 'http://127.0.0.1:' + smokePort;
  }
  const cdpPort = Number(process.env.NANOLIVE2D_SMOKE_CDP_PORT);
  if (Number.isInteger(cdpPort) && cdpPort >= 1024 && cdpPort <= 65535) {
    app.commandLine.appendSwitch('remote-debugging-address', '127.0.0.1');
    app.commandLine.appendSwitch('remote-debugging-port', String(cdpPort));
  }
}

function caption(theme) {
  return { color: theme.window, symbolColor: theme.text, height: titlebarHeight };
}

function isStudioPage(url, pet) {
  try {
    const target = new URL(url);
    return target.origin === studioOrigin && target.pathname === '/' &&
      (target.searchParams.get('overlay') === '1') === pet;
  } catch {
    return false;
  }
}

function lockNavigation(win, pet) {
  win.webContents.on('will-navigate', (event, url) => {
    if (!isStudioPage(url, pet)) event.preventDefault();
  });
  win.webContents.on('will-redirect', (event, url) => {
    if (!isStudioPage(url, pet)) event.preventDefault();
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    // Deny in-app popups. Only allow ordinary external HTTP(S) links from the main studio.
    if (!pet && /^https?:\/\//i.test(url) && new URL(url).origin !== studioOrigin) {
      void shell.openExternal(url).catch(() => {});
    }
    return { action: 'deny' };
  });
}

function isTrustedFrame(frame, win, pet) {
  return Boolean(frame && win && !win.isDestroyed() && frame === win.webContents.mainFrame &&
    isStudioPage(frame.url, pet));
}

function sendToPet() {
  if (!petWin || petWin.isDestroyed()) return;
  if (petWin.isVisible()) petWin.focus();
  else petWin.show();
}

function focusStudio() {
  if (!studioWin || studioWin.isDestroyed()) return;
  if (studioWin.isMinimized()) studioWin.restore();
  if (!studioWin.isVisible()) studioWin.show();
  studioWin.focus();
}

async function createStudioWindow() {
  studioWin = new BrowserWindow({
    width: 1440, height: 900, minWidth: 920, minHeight: 620,
    title: PRODUCT_NAME, icon: appIcon, backgroundColor: themes.light.window, show: false,
    ...(isWin ? { titleBarStyle: 'hidden', titleBarOverlay: caption(themes.light) } : {}),
    webPreferences: { ...webPreferences, additionalArguments: ['--nano-studio-settings'] },
  });
  if (isWin) studioWin.removeMenu();
  lockNavigation(studioWin, false);
  studioWin.webContents.on('will-prevent-unload', (event) => {
    const close = dialog.showMessageBoxSync(studioWin, {
      title: PRODUCT_NAME, type: 'warning',
      message: '结果尚未保存。要退出吗？ / Close with an unsaved result?',
      buttons: ['继续编辑 / Keep editing', '退出 / Close'], defaultId: 0, cancelId: 0, noLink: true,
    });
    if (close === 1) event.preventDefault(); // Allow Electron to close despite beforeunload.
  });
  studioWin.once('ready-to-show', () => studioWin?.show());
  studioWin.on('closed', () => {
    studioWin = null;
    if (!exiting) app.quit();
  });
  await studioWin.loadURL(`${studioOrigin}/`);
}

async function startStandalone() {
  if (isWin) Menu.setApplicationMenu(null);
  ipcMain.handle('studio:theme', (ev, mode) => {
    if (!isTrustedFrame(ev.senderFrame, studioWin, false) || (mode !== 'light' && mode !== 'dark')) return false;
    const theme = themes[mode];
    studioWin.setBackgroundColor(theme.window);
    if (isWin) studioWin.setTitleBarOverlay(caption(theme));
    return true;
  });
  ipcMain.handle('studio:save-original', async (ev, dataUrl) => {
    if (!isTrustedFrame(ev.senderFrame, studioWin, false)) throw new Error('Not a workbench window');
    if (typeof dataUrl !== 'string' || dataUrl.length > 50 * 1024 * 1024) throw new Error('Invalid image');
    const data = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl);
    if (!data) throw new Error('Invalid image');
    const ext = data[1] === 'jpeg' ? 'jpg' : data[1];
    const picked = await dialog.showSaveDialog(studioWin, {
      defaultPath: `${PRODUCT_NAME}.${ext}`, filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
    });
    if (picked.canceled || !picked.filePath) return false;
    await writeFile(picked.filePath, Buffer.from(data[2], 'base64'));
    return true;
  });
  const settings = createApiSettings(app.getPath('userData'), safeStorage);
  // Configure provider traffic only. Keep the workbench, loopback, and pet on their existing session.
  const network = createProviderNetwork(app.getPath('userData'),
    session.fromPartition('nano-api-provider', { cache: false }),
    session.fromPartition('nano-portrait-provider', { cache: false }));
  const { providerFetch, portraitProviderFetch } = network;
  await network.ready;
  ipcMain.handle('studio:network:get', (ev) => {
    if (!isTrustedFrame(ev.senderFrame, studioWin, false)) throw new Error('仅工作台可以读取网络设置。');
    return network.read();
  });
  ipcMain.handle('studio:network:save', (ev, input) => {
    if (!isTrustedFrame(ev.senderFrame, studioWin, false)) throw new Error('仅工作台可以保存网络设置。');
    return network.save(input);
  });
  ipcMain.handle('studio:network:check', (ev, input) => {
    if (!isTrustedFrame(ev.senderFrame, studioWin, false)) throw new Error('仅工作台可以检查网络。');
    if (input?.provider === 'google') return network.check('https://generativelanguage.googleapis.com/v1beta/models');
    if (input?.provider === 'openai') return network.check('https://api.openai.com/v1/models');
    if (input?.provider !== 'third-party') throw new Error('不支持的 API 供应商。');
    const baseUrl = normalizeBaseUrl(input.baseUrl ?? '');
    if (!baseUrl) throw new Error('请先填写第三方站点 URL。');
    return network.check(`${baseUrl}/v1beta/models`);
  });
  ipcMain.handle('studio:api-settings:get', (ev, provider) => {
    if (!isTrustedFrame(ev.senderFrame, studioWin, false)) throw new Error('仅工作台可以读取 API 设置。');
    return settings.readPublic(provider);
  });
  ipcMain.handle('studio:api-settings:save', (ev, input) => {
    if (!isTrustedFrame(ev.senderFrame, studioWin, false)) throw new Error('仅工作台可以保存 API 设置。');
    return settings.save(input);
  });
  ipcMain.handle('studio:api-models:list', async (ev, input) => {
    if (!isTrustedFrame(ev.senderFrame, studioWin, false)) throw new Error('仅工作台可以获取模型列表。');
    if (!input || typeof input !== 'object') throw new Error('模型列表请求格式不正确。');
    const provider = input.provider === 'apilink' ? 'third-party' : input.provider;
    if (provider !== 'google' && provider !== 'openai' && provider !== 'third-party') throw new Error('不支持的 API 供应商。');
    const saved = settings.readPublic(provider);
    const draftKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
    const baseUrl = provider === 'third-party' ? normalizeBaseUrl(input.baseUrl ?? saved.baseUrl) : '';
    if (provider === 'third-party' && !baseUrl) throw new Error('请先填写第三方站点 URL。');
    if (provider === 'third-party' && !draftKey && baseUrl !== saved.baseUrl) {
      throw new Error('站点 URL 已修改，请输入该站点的 API Key。');
    }
    const apiKey = draftKey || settings.readPrivate(provider).apiKey;
    const moduleUrl = pathToFileURL(path.join(__dirname, '../desktop-server/server/nanoBananaRequest.js')).href;
    const { fetchProviderModels } = await import(moduleUrl);
    return fetchProviderModels({ provider, baseUrl, apiKey }, providerFetch);
  });
  const requestToken = randomBytes(32).toString('hex');
  const studioToken = randomBytes(32).toString('hex');
  session.defaultSession.webRequest.onBeforeSendHeaders({ urls: [`${studioOrigin}/api/*`] }, (details, cb) => {
    const requestHeaders = details.requestHeaders;
    for (const name of Object.keys(requestHeaders)) {
      if (name.toLowerCase() === 'x-nano-desktop-session') delete requestHeaders[name];
    }
    if (isTrustedFrame(details.frame, studioWin, false)) requestHeaders['X-Nano-Desktop-Session'] = studioToken;
    else if (isTrustedFrame(details.frame, petWin, true)) requestHeaders['X-Nano-Desktop-Session'] = requestToken;
    cb({ requestHeaders });
  });
  const { startDesktopServer } = await import(pathToFileURL(path.join(__dirname, '../desktop-server/server/index.js')).href);
  studioServer = await startDesktopServer({
    origin: studioOrigin, requestToken, studioToken,
    distDir: path.join(__dirname, '../dist'),
    getConfig: settings.readPrivate,
    providerFetch, portraitProviderFetch,
    launchPet: () => createDesktopAvatarWindow(`${studioOrigin}/?overlay=1&bg=transparent&desktop=1`),
    closePet: () => petWin?.close(),
    petIsRunning: () => Boolean(petWin && !petWin.isDestroyed()),
  });
  await createStudioWindow();
}

function getDefaultBounds() {
  const display = screen.getPrimaryDisplay();
  const area = display.workArea;
  const winW = 410;
  const winH = 520;
  return {
    x: Math.round(area.x + area.width - winW - 18),
    y: Math.round(area.y + area.height - winH),
    width: winW,
    height: winH,
  };
}

function updateTrayMenu() {
  if (!tray) return;
  const isVisible = petWin && !petWin.isDestroyed() ? petWin.isVisible() : false;
  const menu = Menu.buildFromTemplate([
    {
      label: PRODUCT_NAME,
      enabled: false,
    },
    { type: 'separator' },
    {
      label: clickThrough ? `解锁鼠标拖动 (${HOTKEY_LABEL})` : `锁定鼠标穿透 (${HOTKEY_LABEL})`,
      click: () => setClickThroughState(!clickThrough),
    },
    {
      label: isVisible ? '隐藏桌宠窗口' : '显示桌宠窗口',
      click: () => {
        if (!petWin || petWin.isDestroyed()) return;
        if (petWin.isVisible()) petWin.hide();
        else petWin.showInactive();
        updateTrayMenu();
      },
    },
    {
      label: '重置位置与默认大小',
      click: () => {
        if (!petWin || petWin.isDestroyed()) return;
        petWin.setBounds(getDefaultBounds());
        if (clickThrough) setClickThroughState(false);
      },
    },
    {
      label: '打开主工作台',
      click: () => standalone ? focusStudio() : void shell.openExternal(studioOrigin),
    },
    { type: 'separator' },
    {
      label: '关闭透明桌宠',
      click: () => petWin?.close(),
    },
  ]);
  tray.setContextMenu(menu);
}

function setClickThroughState(locked) {
  clickThrough = Boolean(locked);
  if (!petWin || petWin.isDestroyed()) return;
  // Both Windows 10/11 and macOS support `{ forward: true }` cleanly!
  petWin.setIgnoreMouseEvents(clickThrough, { forward: true });
  petWin.webContents.send('desktop:click-through-state', clickThrough);
  updateTrayMenu();
}

function createTray() {
  if (tray) return;
  try {
    tray = new Tray(nativeImage.createFromPath(path.join(__dirname, 'brand', 'app-icon.png')));
    tray.setToolTip(`${PRODUCT_NAME} · ${HOTKEY_LABEL}`);
    if (isWin) {
      tray.on('click', () => {
        sendToPet();
      });
    }
    updateTrayMenu();
  } catch {
    // Tray optional on headless environments
  }
}

async function createDesktopAvatarWindow(targetUrl) {
  if (petLoad) return petLoad;
  if (petWin && !petWin.isDestroyed()) {
    sendToPet();
    return;
  }
  petLoad = loadDesktopAvatarWindow(targetUrl);
  try {
    await petLoad;
  } finally {
    petLoad = null;
  }
}

async function loadDesktopAvatarWindow(targetUrl) {
  const startBounds = getDefaultBounds();

  const windowOpts = {
    width: startBounds.width,
    height: startBounds.height,
    x: startBounds.x,
    y: startBounds.y,
    minWidth: 220,
    minHeight: 280,
    maxWidth: 960,
    maxHeight: 1200,
    title: PRODUCT_NAME,
    icon: appIcon,
    transparent: true,
    frame: false,
    hasShadow: false,
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    resizable: true,
    fullscreenable: false,
    skipTaskbar: false,
    show: false,
    webPreferences,
  };

  if (isMac) {
    windowOpts.titleBarStyle = 'customButtonsOnHover';
  }

  petWin = new BrowserWindow(windowOpts);
  clickThrough = false;
  lockNavigation(petWin, true);
  const win = petWin;
  win.on('closed', () => {
    if (cursorTimer) clearInterval(cursorTimer);
    cursorTimer = null;
    petWin = null;
    tray?.destroy();
    tray = null;
  });

  // Platform-specific always-on-top level so the transparent avatar stays above slides, IDE, browsers & OBS!
  if (isWin) {
    petWin.setAlwaysOnTop(true, 'screen-saver');
  } else if (isMac) {
    petWin.setAlwaysOnTop(true, 'floating', 1);
    petWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    petWin.setWindowButtonVisibility(false);
  } else {
    petWin.setAlwaysOnTop(true, 'floating');
  }

  try {
    await win.loadURL(targetUrl);
  } catch (error) {
    if (!win.isDestroyed()) win.destroy();
    throw error;
  }
  if (win.isDestroyed()) return;
  win.showInactive();
  createTray();

  // Stream global OS cursor position (Windows + macOS + Linux) at 30 Hz ONLY when cursor actually moved
  // (avoids unnecessary IPC wakeups while keeping eye gaze silky responsive!)
  let lastCursorX = -99999;
  let lastCursorY = -99999;
  cursorTimer = setInterval(() => {
    if (!petWin || petWin.isDestroyed() || !petWin.isVisible()) return;
    try {
      const pt = screen.getCursorScreenPoint();
      if (pt.x === lastCursorX && pt.y === lastCursorY) return;
      lastCursorX = pt.x;
      lastCursorY = pt.y;
      const b = petWin.getBounds();
      const disp = screen.getDisplayMatching(b).workArea;
      const cx = b.x + b.width * 0.5;
      const cy = b.y + b.height * 0.36;
      const nx = Math.max(-1.4, Math.min(1.4, (pt.x - cx) / Math.max(420, disp.width * 0.42)));
      const ny = Math.max(-1.2, Math.min(1.2, (pt.y - cy) / Math.max(360, disp.height * 0.45)));
      petWin.webContents.send('desktop:cursor', { nx, ny });
    } catch {
      // ignore transient display changes
    }
  }, 33);

  updateTrayMenu();
}

ipcMain.on('desktop:move-by', (ev, dx, dy) => {
  if (!isTrustedFrame(ev.senderFrame, petWin, true) || !Number.isFinite(dx) || !Number.isFinite(dy)) return;
  const b = petWin.getBounds();
  petWin.setPosition(Math.round(b.x + dx), Math.round(b.y + dy));
});

ipcMain.on('desktop:resize-by', (ev, factor) => {
  if (!isTrustedFrame(ev.senderFrame, petWin, true) || !Number.isFinite(factor)) return;
  const b = petWin.getBounds();
  const nextW = Math.max(240, Math.min(840, Math.round(b.width * factor)));
  const nextH = Math.round(nextW * (520 / 410));
  const nextX = Math.round(b.x + (b.width - nextW) * 0.5);
  const nextY = Math.round(b.y + (b.height - nextH));
  petWin.setBounds({ x: nextX, y: nextY, width: nextW, height: nextH });
});

ipcMain.on('desktop:click-through', (ev, locked) => {
  if (isTrustedFrame(ev.senderFrame, petWin, true)) setClickThroughState(locked);
});

ipcMain.on('desktop:close', (ev) => {
  if (isTrustedFrame(ev.senderFrame, petWin, true)) petWin.close();
});

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => standalone ? focusStudio() : sendToPet());

  app.whenReady().then(async () => {
    // The upstream web dev launcher may explicitly request its existing local overlay.
    // A packaged app never honors DESKTOP_URL or probes for development servers.
    const explicit = !app.isPackaged && process.env.DESKTOP_URL;
    if (explicit) {
      const url = new URL(explicit);
      if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || url.protocol !== 'http:' ||
          url.pathname !== '/' || url.searchParams.get('overlay') !== '1') {
        throw new Error('DESKTOP_URL 必须为显式本地透明桌宠页面。');
      }
      standalone = false;
      studioOrigin = url.origin;
    }
    const isLocalWindow = (wc, requester) => {
      if (wc !== studioWin?.webContents && wc !== petWin?.webContents) return false;
      try { return new URL(requester).origin === studioOrigin; } catch { return false; }
    };
    session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => {
      callback(permission === 'media' && isLocalWindow(wc, details.requestingUrl));
    });
    session.defaultSession.setPermissionCheckHandler((wc, permission, requestingOrigin) =>
      permission === 'media' && isLocalWindow(wc, requestingOrigin));
    if (standalone) await startStandalone();
    else await createDesktopAvatarWindow(explicit);

    globalShortcut.register('CommandOrControl+Shift+L', () => {
      if (petWin) setClickThroughState(!clickThrough);
    });
  }).catch((err) => {
    const message = err?.code === 'EADDRINUSE'
      ? `本地端口 37922 被占用。请关掉占用程序后重新打开工作台，以保留角色库的固定地址。`
      : `启动工作台失败：${err instanceof Error ? err.message : '未知错误'}`;
    dialog.showErrorBox(PRODUCT_NAME, message);
    app.quit();
  });
}

app.on('before-quit', () => { exiting = true; });
app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  if (cursorTimer) clearInterval(cursorTimer);
  if (studioServer) {
    studioServer.close();
    studioServer.closeAllConnections();
  }
});
app.on('window-all-closed', () => app.quit());
