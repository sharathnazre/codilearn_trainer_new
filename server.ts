import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import {
  closePool,
  getLastDatabaseError,
  getMysqlConfigSummary,
  initializeSchema,
  isDatabaseReady,
  setDatabaseStatus,
  testMysqlConnection,
} from './server/db.ts';
import { ensureRbacAndSidebarSeeded, seedDatabaseIfEmpty } from './server/seed.ts';
import { importLegacyExportIfTargetEmpty } from './scripts/migrate-sqlite-to-mysql.ts';
import authRoutes from './server/routes/authRoutes.ts';
import learnerRoutes from './server/routes/learnerRoutes.ts';
import batchRoutes from './server/routes/batchRoutes.ts';
import curriculumStaffRoutes from './server/routes/curriculumStaffRoutes.ts';
import sessionProgressRoutes from './server/routes/sessionProgressRoutes.ts';
import systemRoutes from './server/routes/systemRoutes.ts';
import { ensureInstallLockIfSeeded } from './server/services/systemOps.ts';

function readCliArg(name: string): string | undefined {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === `--${name}` && args[i + 1]) return args[i + 1];
    if (a.startsWith(`--${name}=`)) return a.slice(name.length + 3);
  }
  return undefined;
}

function readAppVersion(): string {
  try {
    const pkgPath = path.resolve(process.cwd(), 'package.json');
    const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: string };
    return parsed.version || '1.0.0';
  } catch {
    return '1.0.0';
  }
}

function sanitizeErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || 'Unexpected error');
  const pwd = process.env.MYSQL_PASSWORD;
  if (pwd && pwd.length > 0) {
    return raw.split(pwd).join('***');
  }
  return raw;
}

let initPromise: Promise<boolean> | null = null;

async function ensureDatabaseInitialized(): Promise<boolean> {
  if (isDatabaseReady()) return true;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    try {
      const conn = await testMysqlConnection();
      if (!conn.connected) {
        const msg = conn.error || 'MySQL connection unavailable';
        setDatabaseStatus(false, msg);
        const cfg = getMysqlConfigSummary();
        console.error(
          `[codiLearn DB] MySQL not ready (host=${cfg.host}, port=${cfg.port}, db=${cfg.database || '(unset)'}, user=${cfg.user || '(unset)'}): ${msg}`
        );
        return false;
      }

      await initializeSchema();
      await importLegacyExportIfTargetEmpty();
      await seedDatabaseIfEmpty();
      await ensureRbacAndSidebarSeeded();
      await ensureInstallLockIfSeeded();
      setDatabaseStatus(true, null);
      console.log(`[codiLearn DB] Connected to MySQL (${conn.version || 'MySQL'}) and verified schema.`);
      return true;
    } catch (err) {
      const msg = sanitizeErrorMessage(err);
      setDatabaseStatus(false, msg);
      const cfg = getMysqlConfigSummary();
      console.error(
        `[codiLearn DB] Initialization failed (host=${cfg.host}, port=${cfg.port}, db=${cfg.database || '(unset)'}): ${msg}`
      );
      return false;
    } finally {
      initPromise = null;
    }
  })();

  return initPromise;
}

async function startServer() {
  const appVersion = readAppVersion();

  // Attempt MySQL initialization at startup without crashing HTTP boot if MySQL is temporarily unavailable
  await ensureDatabaseInitialized();

  const app = express();
  const httpServer = http.createServer(app);
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true }));

  // Ensure upload storage directory exists (served strictly via authenticated learner document endpoint)
  const uploadsDir = path.resolve(process.cwd(), 'storage', 'uploads');
  if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });

  // Diagnostic health endpoint (never leaks credentials)
  app.get('/api/health', async (_req, res) => {
    const conn = await testMysqlConnection();
    if (conn.connected && !isDatabaseReady()) {
      await ensureDatabaseInitialized();
    }
    const ready = conn.connected && isDatabaseReady();
    res.status(ready ? 200 : 503).json({
      status: ready ? 'ok' : 'degraded',
      app: 'codiLearn Training Management System',
      version: appVersion,
      database: {
        connected: conn.connected,
        type: 'mysql',
        ...(conn.connected && conn.version ? { version: conn.version } : {}),
      },
      timestamp: new Date().toISOString(),
    });
  });

  // Gate DB-backed API routes cleanly when MySQL is unreachable
  app.use('/api', async (req: Request, res: Response, next: NextFunction) => {
    if (req.path === '/health') {
      next();
      return;
    }
    if (!isDatabaseReady()) {
      const ok = await ensureDatabaseInitialized();
      if (!ok) {
        res.status(503).json({
          error: getLastDatabaseError()
            ? 'Database service unavailable. Please check MySQL configuration or inspect /api/health.'
            : 'Database service unavailable.',
        });
        return;
      }
    }
    next();
  });

  // Mount API routes
  app.use('/api/auth', authRoutes);
  app.use('/api', authRoutes); // exposes /api/search, /api/notifications, /api/settings, /api/audit-logs, /api/hostinger/*
  app.use('/api/learners', learnerRoutes);
  app.use('/api/batches', batchRoutes);
  app.use('/api', curriculumStaffRoutes);
  app.use('/api', sessionProgressRoutes);
  app.use('/api/system', systemRoutes);

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found' });
  });

  // Global error handler for async routes (never crashes process)
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const msg = sanitizeErrorMessage(err);
    console.error('[codiLearn API Error]', msg);
    if (res.headersSent) return;
    res.status(500).json({ error: msg || 'Internal server error' });
  });

  let viteServer: { close: () => Promise<void> } | null = null;

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: hmrDisabled ? true : { server: httpServer },
        allowedHosts: true,
        hmr: hmrDisabled ? false : true,
        ws: hmrDisabled ? false : undefined,
      },
      appType: 'spa',
    });
    viteServer = vite;
    app.use(vite.middlewares);
  }

  const port = Number(readCliArg('port') || process.env.PORT || 3000);
  const host = readCliArg('host') || process.env.HOST || '0.0.0.0';
  httpServer.listen(port, host, () => {
    console.log(`codiLearn TMS server listening on http://${host}:${port}`);
  });

  const shutdown = async () => {
    try {
      if (viteServer) await viteServer.close();
    } catch {
      // ignore
    }
    try {
      await closePool();
    } catch {
      // ignore
    }
    httpServer.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1500).unref();
  };

  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}

startServer().catch((err) => {
  console.error('Failed to start server:', sanitizeErrorMessage(err));
  process.exit(1);
});
