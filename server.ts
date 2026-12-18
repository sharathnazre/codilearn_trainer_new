import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { db, initializeSchema } from './server/db.ts';
import { seedDatabaseIfEmpty, ensureRbacAndSidebarSeeded } from './server/seed.ts';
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

async function startServer() {
  initializeSchema();
  seedDatabaseIfEmpty();
  ensureRbacAndSidebarSeeded();
  ensureInstallLockIfSeeded();

  const app = express();
  const httpServer = http.createServer(app);
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true }));

  // Ensure upload storage directory exists (served strictly via authenticated learner document endpoint)
  const uploadsDir = path.resolve(process.cwd(), 'storage', 'uploads');
  if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });

  // Mount API routes
  app.use('/api/auth', authRoutes);
  app.use('/api', authRoutes); // exposes /api/search, /api/notifications, /api/settings, /api/audit-logs, /api/hostinger/*
  app.use('/api/learners', learnerRoutes);
  app.use('/api/batches', batchRoutes);
  app.use('/api', curriculumStaffRoutes);
  app.use('/api', sessionProgressRoutes);
  app.use('/api/system', systemRoutes);

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', app: 'codiLearn Training Management System' });
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found' });
  });

  let viteServer: { close: () => Promise<void> } | null = null;

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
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
      db.close();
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
  console.error('Failed to start server:', err);
  process.exit(1);
});
