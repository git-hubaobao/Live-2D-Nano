import { isPortraitImageSize } from '../src/types/portrait.js';
import express from 'express';
import { ImageProviderTimeout, ThirdPartyGeminiHttpError, ThirdPartyTransportError } from './nanoBananaRequest.js';
import cors from 'cors';
import path from 'node:path';
import fs from 'node:fs';
import { spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createServer, type Server } from 'node:http';
import {
  assertNanoBananaProviderReady,
  DEFAULT_IMAGE_MODEL,
  DEFAULT_VISION_MODEL,
  decomposeCharacterPipeline,
  formatGeminiError,
  generateCharacterWithNB3,
  ImageModelRequired,
  inferAspectRatio,
  isolateCharacterBackground,
  NanoBananaProviderError,
  regenerateSinglePart,
  resolveModels,
  resolveNanoBananaProvider,
  testGeminiConnection,
  type DecomposeMode,
  type GeminiConfig,
} from './nanoBanana.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

type DesktopOptions = {
  origin: string;
  distDir: string;
  requestToken: string;
  studioToken: string;
  getConfig: () => GeminiConfig;
  providerFetch?: typeof fetch;
  portraitProviderFetch?: typeof fetch;
  launchPet: () => Promise<void>;
  closePet: () => void;
  petIsRunning: () => boolean;
};

import { executeCardJob, cardFailure } from './holo.js';

const paidRoutes = new Set(['/test-connection', '/generate-character', '/decompose', '/regenerate-part', '/holo/generate']);

export function createStudioApp(desktop?: DesktopOptions) {
  const app = express();
  app.disable('x-powered-by');
  if (desktop) {
    const host = new URL(desktop.origin).host;
    app.use((req, res, next) => {
      if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== desktop.origin)) {
        res.status(403).end();
        return;
      }
      next();
    });
    app.use('/api', (req, res, next) => {
      const token = req.get('x-nano-desktop-session');
      // Normalize exactly as the case-insensitive, non-strict Express route matcher does.
      const route = req.path.toLowerCase().replace(/\/+$/, '');
      const allowed = (route === '/health' && req.method === 'GET') || token === desktop.studioToken ||
        (route.startsWith('/sync/') && token === desktop.requestToken);
      if (!allowed || (paidRoutes.has(route) && token !== desktop.studioToken)) {
        res.status(403).json({ error: '仅允许桌面工作台发起此请求' });
        return;
      }
      next();
    });
  } else {
    app.use(cors());
  }
  app.use(express.json({ limit: '50mb' }));
  if (desktop) {
    app.use((_req, res, next) => {
      res.setHeader('Content-Security-Policy', "frame-ancestors 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'");
      next();
    });
  }

  function resolveRequestConfig(req: express.Request): GeminiConfig {
    if (desktop) return { ...desktop.getConfig(), providerFetch: desktop.providerFetch };
    const body = req.body || {};
    const asText = (value: unknown) => typeof value === 'string' ? value.trim() : '';
    const provider = resolveNanoBananaProvider(body.provider ?? req.get('x-nano-api-provider'));
    if (provider === 'openai') return {
      provider,
      apiKey: asText(req.get('x-openai-api-key')) || asText(body.apiKey),
      imageModel: asText(body.imageModel) || asText(req.get('x-image-model')) || undefined,
      visionModel: asText(body.visionModel) || asText(req.get('x-vision-model')),
    };
    return {
      provider,
      apiKey: asText(body.apiKey) || asText(req.get('x-gemini-api-key')) || asText(process.env.GEMINI_API_KEY),
      imageModel: asText(body.imageModel) || asText(req.get('x-image-model')) || asText(process.env.IMAGE_MODEL) || undefined,
      visionModel: asText(body.visionModel) || asText(req.get('x-vision-model')) || asText(process.env.VISION_MODEL),
    };
  }

  // Gate every paid route before sending SSE headers or invoking the provider.
  app.use('/api', (req, res, next) => {
    if (req.method !== 'POST' || !paidRoutes.has(req.path.toLowerCase().replace(/\/+$/, ''))) return next();
    try {
      const cfg = resolveRequestConfig(req);
      assertNanoBananaProviderReady(resolveNanoBananaProvider(cfg.provider), cfg.baseUrl);
      if (!cfg.apiKey) {
        res.status(400).json({ ok: false, error: '请先在「API 设置」中配置所选服务的 API Key' });
        return;
      }
      if (req.path.toLowerCase().replace(/\/+$/, '') !== '/test-connection') resolveModels(cfg);
      res.locals.cfg = cfg;
      next();
    } catch (err) {
      if (err instanceof NanoBananaProviderError) {
        res.status(err.status).json({ ok: false, code: err.code, error: err.message });
      } else if (err instanceof ImageModelRequired) {
        res.status(400).json({ ok: false, code: 'BANANA3_REQUIRED', error: err.message });
      } else {
        res.status(500).json({ ok: false, error: formatGeminiError(err) });
      }
    }
  });

  function formatRequestError(err: unknown, cfg: GeminiConfig) {
    // Avoid propagating any provider error that accidentally echoes credentials.
    const message = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
    const redacted = message ? message.replaceAll(cfg.apiKey, '[REDACTED]') : undefined;
    return formatGeminiError(redacted);
  }

  app.get('/api/health', (_req, res) => {
    if (desktop) {
      res.json({ ok: true });
      return;
    }
    res.json({
      ok: true,
      provider: 'google-gemini-v1beta',
      hasServerKey: Boolean(process.env.GEMINI_API_KEY?.trim()),
      imageModel: process.env.IMAGE_MODEL?.trim() || DEFAULT_IMAGE_MODEL,
      visionModel: process.env.VISION_MODEL?.trim() || DEFAULT_VISION_MODEL,
    });
  });

  app.post('/api/test-connection', async (req, res) => {
    const cfg: GeminiConfig = res.locals.cfg;
    try {
      const result = await testGeminiConnection(cfg);
      res.json(result);
    } catch (err) {
      res.status(500).json({ ok: false, error: formatRequestError(err, cfg) });
    }
  });

  app.post('/api/holo/generate', async (req, res) => {
    const controller = new AbortController();
    const cancel = () => { if (!res.writableEnded) controller.abort(); };
    res.once('close', cancel);
    try {
      const result = await executeCardJob(res.locals.cfg, req.body, controller.signal);
      if (!controller.signal.aborted) res.json(result);
    } catch (err) {
      const failure = cardFailure(err);
      if (!res.destroyed) res.status(failure.status).json(failure);
    } finally {
      res.off('close', cancel);
    }
  });

  let activeDesktopPortrait: AbortController | undefined;
  app.post('/api/generate-character', async (req, res) => {
    const cfg: GeminiConfig = res.locals.cfg;
    const startedAt = performance.now();
    const portraitFetch = desktop && resolveNanoBananaProvider(cfg.provider) !== 'google' ? desktop.portraitProviderFetch : undefined;
    if (portraitFetch && activeDesktopPortrait && !activeDesktopPortrait.signal.aborted) {
      res.status(409).json({ error: '已有立绘正在生成，请先取消或等待完成。' });
      return;
    }
    const controller = new AbortController();
    if (portraitFetch) activeDesktopPortrait = controller;
    const cancel = () => { if (!res.writableEnded) controller.abort(); };
    res.on('close', cancel);
    try {
      const { prompt, referenceImage, aspectRatio, imageSize } = req.body || {};
      if (!prompt || typeof prompt !== 'string') {
        res.status(400).json({ error: '请提供角色描述提示词' });
        return;
      }
      if (imageSize !== undefined && !isPortraitImageSize(imageSize)) {
        res.status(400).json({ error: '不支持的立绘分辨率，请选择 1K、2K 或 8K。' });
        return;
      }
      const result = await generateCharacterWithNB3(portraitFetch ? { ...cfg, providerFetch: portraitFetch } : cfg, {
        prompt,
        referenceImage,
        aspectRatio,
        imageSize,
      }, controller.signal);
      if (!controller.signal.aborted) res.json(result);
    } catch (err) {
      if (!controller.signal.aborted && !res.destroyed) {
        const unavailable = err instanceof ThirdPartyGeminiHttpError && err.status === 503;
        res.status(unavailable ? 503 : err instanceof ImageProviderTimeout ? 504 : 502).json({
          error: formatRequestError(err, cfg),
          ...(unavailable || err instanceof ThirdPartyTransportError ? {
            code: unavailable ? 'THIRD_PARTY_UNAVAILABLE' : 'THIRD_PARTY_NETWORK',
            elapsedMs: Math.round(performance.now() - startedAt),
          } : {}),
        });
      }
    } finally {
      if (activeDesktopPortrait === controller) activeDesktopPortrait = undefined;
      res.off('close', cancel);
    }
  });

  app.post('/api/decompose', async (req, res) => {
    const cfg: GeminiConfig = res.locals.cfg;

    const { imageUrl, mode, imageSize, removeBgFirst, width, height } = req.body || {};
    if (!imageUrl || typeof imageUrl !== 'string') {
      res.status(400).json({ error: '缺少源图像 imageUrl' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    let closed = false;
    res.on('close', () => {
      closed = true;
    });

    const sendEvent = (payload: Record<string, unknown>) => {
      if (closed) return;
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    try {
      let workingImage = imageUrl;
      const aspectRatio = inferAspectRatio(width, height);
      const { imageModel } = resolveModels(cfg);

      if (removeBgFirst) {
        sendEvent({
          step: 0,
          totalSteps: mode === 'fast-layered' ? 10 : 22,
          stage: 'isolate',
          message: `正在调用 ${imageModel} 进行原生透明 Alpha 通道抠图...`,
        });
        workingImage = await isolateCharacterBackground(cfg, imageUrl, aspectRatio, imageSize || '1K');
      }

      const result = await decomposeCharacterPipeline(
        cfg,
        workingImage,
        {
          mode: (mode as DecomposeMode) || 'precision-face',
          imageSize: imageSize || '1K',
          aspectRatio,
          width: Number(width) || 864,
          height: Number(height) || 1152,
        },
        (ev) => sendEvent(ev)
      );

      sendEvent({
        stage: 'complete',
        done: true,
        parts: result.parts,
        landmarks: result.landmarks,
        cleanSourceUrl: result.cleanSourceUrl,
      });
    } catch (err) {
      sendEvent({
        stage: 'error',
        error: formatRequestError(err, cfg),
        done: true,
      });
    } finally {
      if (!closed) res.end();
    }
  });

  app.post('/api/regenerate-part', async (req, res) => {
    const cfg: GeminiConfig = res.locals.cfg;
    try {
      const { sourceImageUrl, role, landmarks, width, height, imageSize, customInstruction } = req.body || {};
      if (!sourceImageUrl || !role || !landmarks) {
        res.status(400).json({ error: '缺少重绘参数 (sourceImageUrl / role / landmarks)' });
        return;
      }
      const part = await regenerateSinglePart(cfg, sourceImageUrl, role, landmarks, {
        width,
        height,
        imageSize,
        customInstruction,
      });
      res.json({ part });
    } catch (err) {
      res.status(500).json({ error: formatRequestError(err, cfg) });
    }
  });

  // Cross-process 60 FPS live sync hub (Main Studio Tab -> Electron Desktop Pet & OBS Browser Source)
  // Enables ONE single webcam/mic in the browser to drive BOTH the studio page AND Windows/macOS transparent desktop pet!
  const overlaySyncClients = new Set<express.Response>();
  const masterSyncClients = new Set<express.Response>();

  let latestSyncState: {
    params: Record<string, unknown> | null;
    modelId: string | null;
    customModel: Record<string, unknown> | null;
    expression: string | null;
    hairAdjust: Record<string, { offsetX?: number; offsetY?: number; scale?: number }> | null;
    updatedAt: number;
  } = {
    params: null,
    modelId: null,
    customModel: null,
    expression: null,
    hairAdjust: null,
    updatedAt: 0,
  };

  function notifyMastersOverlayCount() {
    const payload = `data: ${JSON.stringify({ type: 'overlay_count', count: overlaySyncClients.size })}\n\n`;
    for (const res of masterSyncClients) {
      try {
        res.write(payload);
      } catch {
        masterSyncClients.delete(res);
      }
    }
  }

  function broadcastToSet(set: Set<express.Response>, msg: Record<string, unknown>) {
    if (set.size === 0) return;
    const payload = `data: ${JSON.stringify(msg)}\n\n`;
    for (const res of set) {
      try {
        res.write(payload);
      } catch {
        set.delete(res);
      }
    }
  }

  function broadcastToOverlays(msg: Record<string, unknown>) {
    broadcastToSet(overlaySyncClients, msg);
  }

  function broadcastToMasters(msg: Record<string, unknown>) {
    broadcastToSet(masterSyncClients, msg);
  }

  app.get('/api/sync/stream', (req, res) => {
    const role = req.query.role === 'master' ? 'master' : 'overlay';
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    if (role === 'master') {
      masterSyncClients.add(res);
      res.write(`data: ${JSON.stringify({ type: 'overlay_count', count: overlaySyncClients.size })}\n\n`);
    } else {
      overlaySyncClients.add(res);
      notifyMastersOverlayCount();
      // Immediately hydrate newly opened desktop pet / OBS overlay with active model & hair adjustments
      if (latestSyncState.modelId) {
        res.write(
          `data: ${JSON.stringify({
            type: 'model',
            modelId: latestSyncState.modelId,
            customModel: latestSyncState.customModel,
          })}\n\n`
        );
      }
      if (latestSyncState.expression) {
        res.write(`data: ${JSON.stringify({ type: 'expression', id: latestSyncState.expression })}\n\n`);
      }
      if (latestSyncState.hairAdjust && latestSyncState.modelId) {
        res.write(
          `data: ${JSON.stringify({
            type: 'hair_adjust',
            modelId: latestSyncState.modelId,
            patches: latestSyncState.hairAdjust,
          })}\n\n`
        );
      }
      if (latestSyncState.params && Date.now() - latestSyncState.updatedAt < 1200) {
        res.write(`data: ${JSON.stringify({ type: 'params', params: latestSyncState.params })}\n\n`);
      }
    }

    const keepAlive = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(keepAlive);
      }
    }, 15000);

    res.on('close', () => {
      clearInterval(keepAlive);
      if (role === 'master') {
        masterSyncClients.delete(res);
      } else {
        overlaySyncClients.delete(res);
        notifyMastersOverlayCount();
      }
    });
  });

  app.post('/api/sync/push', (req, res) => {
    const body = req.body;
    if (!body || typeof body !== 'object') {
      res.status(400).json({ ok: false });
      return;
    }
    const type = body.type;
    const from = body.from === 'overlay' ? 'overlay' : 'master';
    if (type === 'params' && body.params) {
      latestSyncState.params = body.params;
      latestSyncState.updatedAt = Date.now();
      broadcastToOverlays({ type: 'params', params: body.params });
    } else if (type === 'params_stop') {
      latestSyncState.params = null;
      latestSyncState.updatedAt = 0;
      broadcastToOverlays({ type: 'params_stop' });
    } else if (type === 'expression' && typeof body.id === 'string') {
      latestSyncState.expression = body.id;
      if (from === 'overlay') broadcastToMasters({ type: 'expression', id: body.id });
      else broadcastToOverlays({ type: 'expression', id: body.id });
    } else if (type === 'motion' && typeof body.id === 'string') {
      if (from === 'overlay') broadcastToMasters({ type: 'motion', id: body.id });
      else broadcastToOverlays({ type: 'motion', id: body.id });
    } else if (type === 'model' && typeof body.modelId === 'string') {
      latestSyncState.modelId = body.modelId;
      latestSyncState.customModel = body.customModel || null;
      const msg = {
        type: 'model',
        modelId: body.modelId,
        customModel: body.customModel || null,
      };
      if (from === 'overlay') broadcastToMasters(msg);
      else broadcastToOverlays(msg);
    } else if (type === 'hair_adjust' && body.patches) {
      latestSyncState.hairAdjust = body.patches;
      broadcastToOverlays({
        type: 'hair_adjust',
        modelId: body.modelId || latestSyncState.modelId,
        patches: body.patches,
      });
    }
    res.json({ ok: true, clients: overlaySyncClients.size });
  });

  // Local cross-platform borderless transparent desktop avatar launcher (Electron: macOS / Windows / Linux)
  let desktopChild: ChildProcess | null = null;

  app.get('/api/desktop/status', (_req, res) => {
    res.json({
      running: desktop ? desktop.petIsRunning() : Boolean(desktopChild && !desktopChild.killed),
      platform: process.platform,
      overlayClients: overlaySyncClients.size,
    });
  });

  app.post('/api/desktop/launch', async (req, res) => {
    try {
      if (desktop) {
        await desktop.launchPet();
        res.json({ ok: true, running: true, message: '已打开透明桌宠' });
        return;
      }
      if (desktopChild && !desktopChild.killed) {
        res.json({ ok: true, running: true, message: '桌面透明人物窗口已在运行中' });
        return;
      }
      const projectRoot = path.resolve(__dirname, '..');
      const isWin = process.platform === 'win32';
      const electronBin = path.join(projectRoot, 'node_modules', '.bin', isWin ? 'electron.cmd' : 'electron');
      if (!fs.existsSync(electronBin)) {
        res.status(500).json({ ok: false, error: '未检测到本地 Electron，请先执行 npm install' });
        return;
      }
      const origin = typeof req.body?.origin === 'string' && req.body.origin.startsWith('http')
        ? req.body.origin
        : 'http://localhost:5173';
      const targetUrl = `${origin}/?overlay=1&bg=transparent&desktop=1`;

      desktopChild = spawn(electronBin, [path.join(projectRoot, 'desktop', 'main.cjs')], {
        cwd: projectRoot,
        env: { ...process.env, DESKTOP_URL: targetUrl },
        stdio: 'ignore',
        shell: isWin,
      });
      desktopChild.on('exit', () => {
        desktopChild = null;
      });
      const hotkey = process.platform === 'darwin' ? '⌘⇧L' : 'Ctrl+Shift+L';
      res.json({
        ok: true,
        running: true,
        message: `已启动无边框透明桌宠（${hotkey} 切换鼠标穿透，网页面捕自动同步）`,
      });
    } catch (err) {
      res.status(500).json({ ok: false, error: formatGeminiError(err, '启动桌面透明人物失败') });
    }
  });

  app.post('/api/desktop/close', (_req, res) => {
    if (desktop) desktop.closePet();
    if (desktopChild && !desktopChild.killed) {
      desktopChild.kill();
      desktopChild = null;
    }
    res.json({ ok: true, running: false });
  });

  // Production static files
  const distDir = desktop?.distDir ?? path.resolve(__dirname, '../dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  return app;
}

export async function startDesktopServer(options: DesktopOptions): Promise<Server> {
  if (!fs.existsSync(path.join(options.distDir, 'index.html'))) {
    throw new Error('缺少工作台 dist/index.html；请重新打包或执行 npm run build:desktop:app。');
  }
  const address = new URL(options.origin);
  const server = createServer(createStudioApp(options));
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen({ host: '127.0.0.1', port: Number(address.port), exclusive: true }, () => {
      server.off('error', reject);
      resolve();
    });
  });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await import('dotenv/config');
  const port = Number(process.env.PORT) || 3001;
  createStudioApp().listen(port, () => {
    console.log(`[PhotoCut API] Listening on http://localhost:${port}`);
  });
}
