import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createServer as createViteServer } from 'vite';
import type { AgentConfig, AuthStatus } from './src/shared/types';
import { FALCON_COMPACT_BANNER } from './src/shared/ascii';
import {
  claimAdminPassword,
  createSessionRecord,
  deleteSessionRecord,
  deleteWorkstationFile,
  ensureWorkstationInitialized,
  getSessionRecord,
  isAuthClaimed,
  isEnvPasswordActive,
  listConfirmations,
  listCrawls,
  listSessions,
  listWorkstationFiles,
  loadBlueprintFiles,
  loadConfig,
  loadDevices,
  loadRuns,
  readWorkstationFile,
  registerOrTouchDevice,
  saveConfig,
  saveDevices,
  verifyAdminPassword,
  writeWorkstationFile,
} from './src/server/storage';
import { crawlPublicUrl } from './src/server/crawler';
import {
  handleAgent1SessionTurn,
  postAgentChannelMessage,
  runAgent1Confirmations,
  runAgent2IsolatedExecutor,
  startAgent2InBackground,
} from './src/server/agents';

dotenv.config();
ensureWorkstationInitialized();

const PORT = Number(process.env.PORT || 3000);
const SESSION_SECRET = process.env.FALCON_SESSION_SECRET || crypto.randomBytes(32).toString('hex');

interface AuthSessionEntry {
  deviceId: string;
  createdAt: number;
}

const authSessions = new Map<string, AuthSessionEntry>();

function mintSessionToken(deviceId: string): string {
  const random = crypto.randomBytes(24).toString('hex');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(`${deviceId}:${random}`)
    .digest('hex')
    .slice(0, 24);
  const token = `${random}.${sig}`;
  authSessions.set(token, { deviceId, createdAt: Date.now() });
  return token;
}

function getAuthenticatedSession(req: Request): { token: string; deviceId: string } | null {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  const entry = authSessions.get(token);
  if (!entry) return null;
  const device = loadDevices().find((d) => d.id === entry.deviceId);
  if (!device || !device.approved) {
    authSessions.delete(token);
    return null;
  }
  return { token, deviceId: entry.deviceId };
}

function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const session = getAuthenticatedSession(req);
  if (!session) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }
  (req as Request & { deviceId?: string }).deviceId = session.deviceId;
  next();
}

function handleError(res: Response, err: unknown, fallbackStatus = 400): void {
  const message = err instanceof Error ? err.message : 'Request failed';
  res.status(fallbackStatus).json({ error: message });
}

async function startServer(): Promise<void> {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json({ limit: '2mb' }));

  // --- Auth & Devices ---

  app.get('/api/auth/status', (req: Request, res: Response) => {
    const envActive = isEnvPasswordActive();
    const claimed = isAuthClaimed();
    const setupRequired = !envActive && !claimed;
    const session = getAuthenticatedSession(req);
    const devices = loadDevices();
    const currentDevice = session ? devices.find((d) => d.id === session.deviceId) : undefined;

    const status: AuthStatus = {
      setupRequired,
      envPasswordActive: envActive,
      authenticated: Boolean(session),
      deviceApproved: Boolean(currentDevice?.approved),
      deviceId: currentDevice?.id ?? null,
      deviceLabel: currentDevice?.label ?? null,
      pendingDeviceRequest: devices.some((d) => !d.approved),
    };
    res.json(status);
  });

  app.post('/api/auth/setup', (req: Request, res: Response) => {
    try {
      const password = String(req.body?.password || '');
      const deviceLabel = String(req.body?.deviceLabel || 'Admin Device');
      if (password.length < 6) {
        res.status(400).json({ error: 'Minimum 6 characters required' });
        return;
      }
      if (!claimAdminPassword(password)) {
        res.status(409).json({ error: 'Already configured' });
        return;
      }
      const device = registerOrTouchDevice({
        label: deviceLabel,
        userAgent: String(req.headers['user-agent'] || ''),
        ip: req.ip,
        autoApproveFirst: true,
      });
      res.json({ token: mintSessionToken(device.id), device });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/auth/login', (req: Request, res: Response) => {
    try {
      const password = String(req.body?.password || '');
      const deviceLabel = String(req.body?.deviceLabel || 'Remote Device');
      if (!verifyAdminPassword(password)) {
        res.status(401).json({ error: 'Invalid password' });
        return;
      }
      const device = registerOrTouchDevice({
        label: deviceLabel,
        userAgent: String(req.headers['user-agent'] || ''),
        ip: req.ip,
        autoApproveFirst: true,
      });
      res.json({ token: mintSessionToken(device.id), device });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/auth/logout', (req: Request, res: Response) => {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      authSessions.delete(authHeader.slice(7).trim());
    }
    res.json({ ok: true });
  });

  app.get('/api/devices', requireAuth, (req: Request, res: Response) => {
    const currentId = (req as Request & { deviceId?: string }).deviceId;
    res.json({ devices: loadDevices().map((d) => ({ ...d, current: d.id === currentId })) });
  });

  app.post('/api/devices/request', requireAuth, (req: Request, res: Response) => {
    const label = String(req.body?.label || 'New Device');
    const devices = loadDevices();
    const device = {
      id: `dev-${crypto.randomBytes(4).toString('hex')}`,
      label: label.trim().slice(0, 60) || 'New Device',
      createdAt: new Date().toISOString(),
      lastSeenAt: new Date().toISOString(),
      approved: false,
      userAgentSummary: 'Remote Browser',
      ipMasked: 'pending',
    };
    devices.unshift(device);
    saveDevices(devices);
    res.json({ device });
  });

  app.post('/api/devices/:id/approve', requireAuth, (req: Request, res: Response) => {
    const devices = loadDevices();
    const target = devices.find((d) => d.id === req.params.id);
    if (!target) {
      res.status(404).json({ error: 'Device not found' });
      return;
    }
    target.approved = true;
    target.lastSeenAt = new Date().toISOString();
    saveDevices(devices);
    res.json({ device: target });
  });

  app.post('/api/devices/:id/revoke', requireAuth, (req: Request, res: Response) => {
    const currentId = (req as Request & { deviceId?: string }).deviceId;
    const devices = loadDevices();
    const target = devices.find((d) => d.id === req.params.id);
    if (!target) {
      res.status(404).json({ error: 'Device not found' });
      return;
    }
    if (target.id === currentId) {
      res.status(400).json({ error: 'Cannot revoke active device' });
      return;
    }
    target.approved = false;
    saveDevices(devices);
    for (const [token, entry] of authSessions.entries()) {
      if (entry.deviceId === target.id) authSessions.delete(token);
    }
    res.json({ device: target });
  });

  // --- Status & Config ---

  app.get('/api/status', requireAuth, (_req: Request, res: Response) => {
    const files = listWorkstationFiles().filter((f) => f.type === 'file');
    res.json({
      banner: FALCON_COMPACT_BANNER,
      config: loadConfig(),
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
      counts: {
        files: files.length,
        confirmations: listConfirmations().length,
        crawls: listCrawls().length,
        runs: loadRuns().length,
        sessions: listSessions().length,
        approvedDevices: loadDevices().filter((d) => d.approved).length,
      },
    });
  });

  app.get('/api/config', requireAuth, (_req: Request, res: Response) => {
    res.json({ config: loadConfig() });
  });

  app.put('/api/config', requireAuth, (req: Request, res: Response) => {
    try {
      const body = req.body as Partial<AgentConfig>;
      res.json({ config: saveConfig(body) });
    } catch (err) {
      handleError(res, err);
    }
  });

  // --- Sessions & Live Dual-Agent Coordination ---

  app.get('/api/sessions', requireAuth, (_req: Request, res: Response) => {
    res.json({ sessions: listSessions() });
  });

  app.post('/api/sessions', requireAuth, (req: Request, res: Response) => {
    const title = String(req.body?.title || 'New Session');
    const session = createSessionRecord(title);
    res.json({ session });
  });

  app.get('/api/sessions/:id', requireAuth, (req: Request, res: Response) => {
    const session = getSessionRecord(req.params.id);
    if (!session) {
      res.status(404).json({ error: 'Session not found' });
      return;
    }
    res.json({ session });
  });

  app.delete('/api/sessions/:id', requireAuth, (req: Request, res: Response) => {
    deleteSessionRecord(req.params.id);
    res.json({ ok: true });
  });

  app.post('/api/sessions/:id/message', requireAuth, async (req: Request, res: Response) => {
    try {
      const text = String(req.body?.text || '').trim();
      if (!text) {
        res.status(400).json({ error: 'Empty message' });
        return;
      }
      const result = await handleAgent1SessionTurn({
        sessionId: req.params.id,
        userText: text,
        config: loadConfig(),
      });
      res.json(result);
    } catch (err) {
      handleError(res, err, 502);
    }
  });

  app.post('/api/sessions/:id/message/stream', requireAuth, async (req: Request, res: Response) => {
    const text = String(req.body?.text || '').trim();
    if (!text) {
      res.status(400).json({ error: 'Empty message' });
      return;
    }
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let closed = false;
    req.on('close', () => {
      closed = true;
    });

    const emit = (payload: unknown) => {
      if (closed || res.writableEnded) return;
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    try {
      await handleAgent1SessionTurn({
        sessionId: req.params.id,
        userText: text,
        config: loadConfig(),
        onEvent: (event) => emit(event),
      });
    } catch (err) {
      emit({
        type: 'error',
        error: err instanceof Error ? err.message : 'Streaming failed',
      });
    } finally {
      if (!closed && !res.writableEnded) {
        res.end();
      }
    }
  });

  app.post('/api/sessions/:id/agent2/start', requireAuth, (req: Request, res: Response) => {
    try {
      const session = getSessionRecord(req.params.id);
      if (!session) {
        res.status(404).json({ error: 'Session not found' });
        return;
      }
      const confirmationFile =
        String(req.body?.confirmationFile || '').trim() ||
        session.confirmationFile ||
        listConfirmations()[0]?.markdownPath ||
        '';
      if (!confirmationFile) {
        res.status(400).json({ error: 'No confirmation file available' });
        return;
      }
      const seedUrls = Array.isArray(req.body?.seedUrls)
        ? req.body.seedUrls.map((u: unknown) => String(u).trim()).filter(Boolean)
        : session.agent2.targetUrls;
      const updated = startAgent2InBackground({
        sessionId: session.id,
        confirmationFile,
        seedUrls,
        config: loadConfig(),
      });
      res.json({ session: updated });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/sessions/:id/agent2/message', requireAuth, (req: Request, res: Response) => {
    const note = String(req.body?.text || '').trim();
    if (!note) {
      res.status(400).json({ error: 'Empty message' });
      return;
    }
    const updated = postAgentChannelMessage(req.params.id, 'agent1', note);
    if (!updated) {
      res.status(404).json({ error: 'Session not found' });
      return;
    }
    res.json({ session: updated });
  });

  // --- Workstation ---

  app.get('/api/workstation', requireAuth, (req: Request, res: Response) => {
    try {
      const dir = typeof req.query.dir === 'string' ? req.query.dir : '';
      res.json({ entries: listWorkstationFiles(dir) });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.get('/api/workstation/file', requireAuth, (req: Request, res: Response) => {
    try {
      const filePath = typeof req.query.path === 'string' ? req.query.path : '';
      res.json({ path: filePath, content: readWorkstationFile(filePath) });
    } catch (err) {
      handleError(res, err, 404);
    }
  });

  app.put('/api/workstation/file', requireAuth, (req: Request, res: Response) => {
    try {
      const filePath = String(req.body?.path || '');
      writeWorkstationFile(filePath, String(req.body?.content ?? ''));
      res.json({ ok: true, path: filePath });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.delete('/api/workstation/file', requireAuth, (req: Request, res: Response) => {
    try {
      const filePath = typeof req.query.path === 'string' ? req.query.path : '';
      deleteWorkstationFile(filePath);
      res.json({ ok: true, path: filePath });
    } catch (err) {
      handleError(res, err);
    }
  });

  // --- Confirmations & Direct Runs ---

  app.get('/api/confirmations', requireAuth, (_req: Request, res: Response) => {
    res.json({ confirmations: listConfirmations() });
  });

  app.get('/api/runs', requireAuth, (_req: Request, res: Response) => {
    res.json({ runs: loadRuns() });
  });

  app.post('/api/agents/plan', requireAuth, async (req: Request, res: Response) => {
    try {
      const task = String(req.body?.task || '').trim();
      const seedUrls = Array.isArray(req.body?.seedUrls)
        ? req.body.seedUrls.map((u: unknown) => String(u).trim()).filter(Boolean)
        : [];
      if (!task) {
        res.status(400).json({ error: 'Empty input' });
        return;
      }
      const doc = await runAgent1Confirmations({
        rawUserTask: task,
        seedUrls,
        config: loadConfig(),
      });
      res.json({ confirmation: doc });
    } catch (err) {
      handleError(res, err, 502);
    }
  });

  app.post('/api/agents/execute', requireAuth, async (req: Request, res: Response) => {
    try {
      const confirmationFile = String(req.body?.confirmationFile || '').trim();
      const seedUrls = Array.isArray(req.body?.seedUrls)
        ? req.body.seedUrls.map((u: unknown) => String(u).trim()).filter(Boolean)
        : [];
      const run = await runAgent2IsolatedExecutor({
        confirmationFile,
        seedUrls,
        config: loadConfig(),
      });
      res.json({ run });
    } catch (err) {
      handleError(res, err, 502);
    }
  });

  // --- Crawls ---

  app.get('/api/crawls', requireAuth, (_req: Request, res: Response) => {
    res.json({ crawls: listCrawls() });
  });

  app.post('/api/crawl', requireAuth, async (req: Request, res: Response) => {
    try {
      const snapshot = await crawlPublicUrl(String(req.body?.url || '').trim(), loadConfig());
      res.json({ snapshot });
    } catch (err) {
      handleError(res, err, 400);
    }
  });

  // --- Blueprints ---

  app.get('/api/blueprints', requireAuth, (_req: Request, res: Response) => {
    res.json({ files: loadBlueprintFiles() });
  });

  // --- Vite / Static ---

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) res.sendFile(indexHtml);
      else res.status(404).send('Build output not found.');
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`falcon Agent server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start falcon Agent server:', err);
  process.exit(1);
});
