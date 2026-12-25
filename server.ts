import './server/env.ts';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import {
  classifyMysqlError,
  closePool,
  getLastDatabaseError,
  initializeSchema,
  isDatabaseReady,
  setDatabaseStatus,
  testMysqlConnection,
  validateMysqlEnv,
} from './server/db.ts';
import { ensureRbacAndSidebarSeeded, ensureBaseRoles } from './server/seed.ts';
import { bootstrapOwnerFromEnvironment } from './server/bootstrapOwner.ts';
import { runTrainerOperationalMaintenance } from './server/operationalReset.ts';
import authRoutes from './server/routes/authRoutes.ts';
import learnerRoutes from './server/routes/learnerRoutes.ts';
import batchRoutes from './server/routes/batchRoutes.ts';
import curriculumStaffRoutes from './server/routes/curriculumStaffRoutes.ts';
import sessionProgressRoutes from './server/routes/sessionProgressRoutes.ts';
import systemRoutes from './server/routes/systemRoutes.ts';
import crmBridgeRoutes from './server/routes/crmBridgeRoutes.ts';
import lmsSnapshotRoutes from './server/routes/lmsSnapshotRoutes.ts';
import { applyPendingNonDestructiveMigrations, ensureInstallLockIfSeeded } from './server/services/systemOps.ts';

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
        const errorCode = conn.errorCode || 'UNKNOWN_DATABASE_ERROR';
        const msg = conn.message || conn.error || 'MySQL connection unavailable';
        setDatabaseStatus(false, `${errorCode}: ${msg}`);
        console.error(`[codiLearn DB] MySQL connection failed (errorCode=${errorCode}): ${msg}`);
        return false;
      }

      await initializeSchema();
      await ensureBaseRoles();
      await ensureRbacAndSidebarSeeded();
      await bootstrapOwnerFromEnvironment();
      const migResult = await applyPendingNonDestructiveMigrations('system_startup');
      await ensureInstallLockIfSeeded();
      await runTrainerOperationalMaintenance();
      setDatabaseStatus(true, null);
      console.log(
        `[codiLearn DB] Connected to MySQL (${conn.version || 'MySQL'}, schema=${migResult.currentSchemaVersion}, appliedOnBoot=${migResult.applied.length}).`
      );
      return true;
    } catch (err) {
      const classified = classifyMysqlError(err);
      const msg = sanitizeErrorMessage(err);
      setDatabaseStatus(false, `${classified.errorCode}: ${msg}`);
      console.error(
        `[codiLearn DB] Initialization failed (errorCode=${classified.errorCode}): ${classified.message}`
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
  const validation = validateMysqlEnv();
  const envStatus = validation.envStatus;
  console.info(
    `[codiLearn DB] Startup MySQL env status (${validation.isProduction ? 'production' : 'development'}): MYSQL_HOST=${envStatus.MYSQL_HOST}, MYSQL_PORT=${envStatus.MYSQL_PORT}, MYSQL_DATABASE=${envStatus.MYSQL_DATABASE}, MYSQL_USER=${envStatus.MYSQL_USER}, MYSQL_PASSWORD=${envStatus.MYSQL_PASSWORD}`
  );
  if (!validation.valid && validation.missingRequired.length > 0) {
    console.warn(
      `[codiLearn DB] Missing required MySQL environment variable(s): ${validation.missingRequired.join(', ')}`
    );
  }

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

  // Diagnostic health endpoint (never leaks passwords, secrets, or connection strings)
  app.get('/api/health', async (_req, res) => {
    const conn = await testMysqlConnection();
    if (!conn.connected) {
      res.status(503).json({
        status: 'degraded',
        app: 'codiLearn Training Management System',
        version: appVersion,
        database: {
          connected: false,
          type: 'mysql',
          errorCode: conn.errorCode || 'UNKNOWN_DATABASE_ERROR',
          message: conn.message || conn.error || 'MySQL connection unavailable',
        },
        timestamp: new Date().toISOString(),
      });
      return;
    }

    if (!isDatabaseReady()) {
      await ensureDatabaseInitialized();
    }

    const ready = isDatabaseReady();
    res.status(ready ? 200 : 503).json({
      status: ready ? 'ok' : 'degraded',
      app: 'codiLearn Training Management System',
      version: appVersion,
      database: {
        connected: true,
        type: 'mysql',
        connectionTest: conn.connectionTest ?? 1,
        selectedDatabase: conn.selectedDatabase ?? null,
        ...(conn.version ? { version: conn.version } : {}),
        ...(conn.migrationStatus ? { migrationStatus: conn.migrationStatus } : {}),
        ...(!ready
          ? {
              errorCode: 'UNKNOWN_DATABASE_ERROR',
              message: 'MySQL connected, but application schema initialization did not complete',
            }
          : {}),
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

  // Dedicated server-to-server CRM bridge (disabled unless explicitly configured).
  app.use('/api/crm-bridge/v1', crmBridgeRoutes);

  // Mount API routes
  app.use('/api/auth', authRoutes);
  app.use('/api', authRoutes); // exposes /api/search, /api/notifications, /api/settings, /api/audit-logs, /api/hostinger/*
  app.use('/api',lmsSnapshotRoutes);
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

  const distDir = path.resolve(process.cwd(), 'dist');
  const isCompiledBundle =
    import.meta.url.endsWith('/dist/server.js') || import.meta.url.endsWith('\\dist\\server.js');
  const serveBuiltAssets =
    process.env.NODE_ENV === 'production' ||
    (isCompiledBundle && fs.existsSync(path.join(distDir, 'index.html')));

  if (serveBuiltAssets) {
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
