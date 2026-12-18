import { Router } from 'express';
import { type AuthedRequest, logAudit, requireAuth, requireRoles } from '../auth.ts';
import { db, hashPassword } from '../db.ts';
import { getSettingsMap } from '../domainHelpers.ts';
import {
  applyPendingMigrations,
  createBackupSnapshot,
  getInstallLockInfo,
  listBackupSnapshots,
  listMigrationsStatus,
  resolveBackupFile,
  restoreBackupSnapshot,
  rollbackMigration,
  runDiagnostics,
} from '../services/systemOps.ts';

const router = Router();

// Installer / Lock status overview (Admin only once authenticated)
router.get('/installer/status', requireAuth, requireRoles('admin'), (req: AuthedRequest, res) => {
  const settings = getSettingsMap();
  const lockInfo = getInstallLockInfo();
  const diag = runDiagnostics({
    protocol: req.protocol || 'https',
    host: req.get('host') || 'trainer.codilearn.com',
  });
  const tablesCount = (
    db.prepare("SELECT COUNT(*) as c FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").get() as { c: number }
  ).c;
  const usersCount = (db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }).c;

  res.json({
    installed: Boolean(lockInfo),
    lockInfo,
    tablesCount,
    usersCount,
    appConfig: {
      applicationName: String(settings.applicationName || 'codiLearn Training Management'),
      appUrl: String(settings.appUrl || 'https://trainer.codilearn.com'),
      timeZone: String(settings.timeZone || 'Asia/Kolkata'),
      defaultLanguage: String(settings.defaultLanguage || 'English'),
    },
    requirements: diag.checks.slice(0, 6),
    migrations: listMigrationsStatus(),
  });
});

// Safe re-run / admin recovery validation inside preview wizard (never overwrites existing data)
router.post('/installer/verify-preview', requireAuth, requireRoles('admin'), (req: AuthedRequest, res) => {
  const b = req.body || {};
  const mode = String(b.step || 'check');

  if (mode === 'test_db') {
    const row = db.prepare('SELECT sqlite_version() as version').get() as { version: string };
    const existingUsers = (db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }).c;
    const existingLearners = (db.prepare('SELECT COUNT(*) as c FROM learners WHERE deleted_at IS NULL').get() as { c: number }).c;
    res.json({
      connected: true,
      engine: `SQLite ${row.version} (Live Preview) · Target Hostinger MySQL / MariaDB`,
      existingDataDetected: existingUsers > 0 || existingLearners > 0,
      existingUsers,
      existingLearners,
      recommendation: existingUsers > 0
        ? 'Existing application data detected. Use safe incremental migrations without dropping tables.'
        : 'Empty database ready for initial table creation.',
    });
    return;
  }

  if (mode === 'save_app_config') {
    const appName = String(b.applicationName || 'codiLearn Training Management').trim();
    const appUrl = String(b.appUrl || 'https://trainer.codilearn.com').trim();
    const timeZone = String(b.timeZone || 'Asia/Kolkata').trim();
    const defaultLanguage = String(b.defaultLanguage || 'English').trim();

    if (!appName || !appUrl.startsWith('http')) {
      res.status(400).json({ error: 'Valid Application Name and HTTPS/HTTP Application URL are required.' });
      return;
    }

    const upsert = db.prepare(
      `INSERT INTO application_settings (setting_key, setting_value_json, updated_at)
       VALUES (?, ?, datetime('now'))
       ON CONFLICT(setting_key) DO UPDATE SET setting_value_json = excluded.setting_value_json, updated_at = datetime('now')`
    );
    db.transaction(() => {
      upsert.run('applicationName', JSON.stringify(appName));
      upsert.run('appUrl', JSON.stringify(appUrl));
      upsert.run('timeZone', JSON.stringify(timeZone));
      upsert.run('defaultLanguage', JSON.stringify(defaultLanguage));
    })();
    logAudit(req.user!.id, 'INSTALLER_UPDATE_CONFIG', 'application_settings', null, null, { appName, appUrl, timeZone, defaultLanguage }, req.ip || '');
    res.json({ ok: true, appConfig: { applicationName: appName, appUrl, timeZone, defaultLanguage } });
    return;
  }

  if (mode === 'create_admin') {
    const fullName = String(b.fullName || '').trim();
    const email = String(b.email || '').trim().toLowerCase();
    const username = String(b.username || '').trim().toLowerCase();
    const password = String(b.password || '');
    const confirmPassword = String(b.confirmPassword || '');

    if (!fullName || !email || !username || password.length < 8) {
      res.status(400).json({ error: 'Name, email, username, and an 8+ character password are required.' });
      return;
    }
    if (password !== confirmPassword) {
      res.status(400).json({ error: 'Password and Confirm Password do not match.' });
      return;
    }

    const exists = db.prepare('SELECT id FROM users WHERE LOWER(email) = ? OR LOWER(username) = ?').get(email, username);
    if (exists) {
      res.status(409).json({ error: 'A user with this email or username already exists. Existing accounts were preserved.' });
      return;
    }

    const adminRole = db.prepare("SELECT id FROM user_roles WHERE role_key = 'admin'").get() as { id: number } | undefined;
    if (!adminRole) {
      res.status(500).json({ error: 'Admin role missing. Run database initialization first.' });
      return;
    }

    const id = Number(
      db
        .prepare('INSERT INTO users (email, username, password_hash, full_name, role_id, is_active) VALUES (?, ?, ?, ?, ?, 1)')
        .run(email, username, hashPassword(password), fullName, adminRole.id).lastInsertRowid
    );
    logAudit(req.user!.id, 'INSTALLER_ADD_ADMIN', 'users', id, null, { email, username }, req.ip || '');
    res.status(201).json({ ok: true, id, email, username });
    return;
  }

  res.status(400).json({ error: 'Unsupported installer verification step.' });
});

// ==================== DATABASE MIGRATIONS ====================
router.get('/migrations', requireAuth, requireRoles('admin'), (_req, res) => {
  res.json(listMigrationsStatus());
});

router.post('/migrations/apply', requireAuth, requireRoles('admin'), (req: AuthedRequest, res) => {
  try {
    const approveDestructive = Boolean(req.body?.approveDestructive);
    const result = applyPendingMigrations(req.user!.email, approveDestructive);
    logAudit(req.user!.id, 'APPLY_MIGRATIONS', 'schema_migrations', null, null, result, req.ip || '');
    res.json({ ...result, status: listMigrationsStatus() });
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to apply migrations' });
  }
});

router.post('/migrations/rollback', requireAuth, requireRoles('admin'), (req: AuthedRequest, res) => {
  const version = String(req.body?.version || '').trim();
  if (!version) {
    res.status(400).json({ error: 'Migration version is required.' });
    return;
  }
  try {
    const result = rollbackMigration(version, req.user!.email);
    logAudit(req.user!.id, 'ROLLBACK_MIGRATION', 'schema_migrations', null, null, result, req.ip || '');
    res.json({ ...result, status: listMigrationsStatus() });
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Rollback failed' });
  }
});

// ==================== DIAGNOSTICS ====================
router.get('/diagnostics', requireAuth, requireRoles('admin'), (req, res) => {
  res.json(
    runDiagnostics({
      protocol: req.protocol || 'https',
      host: req.get('host') || 'trainer.codilearn.com',
    })
  );
});

// ==================== BACKUP & RESTORE ====================
router.get('/backups', requireAuth, requireRoles('admin'), (_req, res) => {
  res.json({ backups: listBackupSnapshots() });
});

router.post('/backups', requireAuth, requireRoles('admin'), (req: AuthedRequest, res) => {
  try {
    const created = createBackupSnapshot(req.user!.email, 'manual');
    logAudit(req.user!.id, 'CREATE_BACKUP', 'backup_snapshots', null, null, { filename: created.filename, sizeBytes: created.sizeBytes }, req.ip || '');
    res.status(201).json({ backup: created, backups: listBackupSnapshots() });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Backup creation failed' });
  }
});

router.get('/backups/:filename/download', requireAuth, requireRoles('admin'), (req, res) => {
  try {
    const filePath = resolveBackupFile(req.params.filename);
    res.download(filePath);
  } catch (err: unknown) {
    res.status(404).json({ error: err instanceof Error ? err.message : 'Backup not found' });
  }
});

router.post('/backups/restore', requireAuth, requireRoles('admin'), (req: AuthedRequest, res) => {
  const filename = String(req.body?.filename || '').trim();
  const confirmed = Boolean(req.body?.confirmed);
  if (!filename || !confirmed) {
    res.status(400).json({ error: 'Backup filename and explicit restore confirmation are required.' });
    return;
  }
  try {
    const result = restoreBackupSnapshot(filename, req.user!.email);
    logAudit(req.user!.id, 'RESTORE_BACKUP', 'backup_snapshots', null, null, result, req.ip || '');
    res.json({ ...result, backups: listBackupSnapshots() });
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Restore failed' });
  }
});

export default router;
