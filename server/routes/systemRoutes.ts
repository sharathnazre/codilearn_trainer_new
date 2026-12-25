import { isNewPasswordAllowed } from '../passwordPolicy.ts';
import { Router } from 'express';
import { type AuthedRequest, logAudit, requireAuth, requireRoles } from '../auth.ts';
import { asyncHandler, db, hashPassword, testMysqlConnection, withTransaction } from '../db.ts';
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
router.get(
  '/installer/status',
  requireAuth,
  requireRoles('admin'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const settings = await getSettingsMap();
    const lockInfo = await getInstallLockInfo();
    const diag = await runDiagnostics({
      protocol: req.protocol || 'https',
      host: req.get('host') || 'trainer.codilearn.com',
    });
    const tablesRow = await db.queryOne<{ c: number }>(
      "SELECT COUNT(*) as c FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'"
    );
    const usersRow = await db.queryOne<{ c: number }>('SELECT COUNT(*) as c FROM users');

    res.json({
      installed: Boolean(lockInfo),
      lockInfo,
      tablesCount: Number(tablesRow?.c || 0),
      usersCount: Number(usersRow?.c || 0),
      appConfig: {
        applicationName: String(settings.applicationName || 'codiLearn Training Management'),
        appUrl: String(settings.appUrl || 'https://trainer.codilearn.com'),
        timeZone: String(settings.timeZone || 'Asia/Kolkata'),
        defaultLanguage: String(settings.defaultLanguage || 'English'),
      },
      requirements: diag.checks.slice(0, 6),
      migrations: await listMigrationsStatus(),
    });
  })
);

// Safe re-run / admin recovery validation inside preview wizard (never overwrites existing data)
router.post(
  '/installer/verify-preview',
  requireAuth,
  requireRoles('admin'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const b = req.body || {};
    const mode = String(b.step || 'check');

    if (mode === 'test_db') {
      const conn = await testMysqlConnection();
      const existingUsersRow = await db.queryOne<{ c: number }>('SELECT COUNT(*) as c FROM users');
      const existingLearnersRow = await db.queryOne<{ c: number }>(
        'SELECT COUNT(*) as c FROM learners WHERE deleted_at IS NULL'
      );
      const existingUsers = Number(existingUsersRow?.c || 0);
      const existingLearners = Number(existingLearnersRow?.c || 0);

      res.json({
        connected: conn.connected,
        engine: conn.connected
          ? `MySQL ${conn.version || '8.0'} (mysql2 Pool Active)`
          : `MySQL Disconnected (${conn.error || 'Verify credentials'})`,
        existingDataDetected: existingUsers > 0 || existingLearners > 0,
        existingUsers,
        existingLearners,
        recommendation:
          existingUsers > 0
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

      const upsertSql = `INSERT INTO application_settings (setting_key, setting_value_json, updated_at)
         VALUES (?, ?, NOW())
         ON DUPLICATE KEY UPDATE setting_value_json = VALUES(setting_value_json), updated_at = NOW()`;

      await withTransaction(async (tx) => {
        await tx.execute(upsertSql, ['applicationName', JSON.stringify(appName)]);
        await tx.execute(upsertSql, ['appUrl', JSON.stringify(appUrl)]);
        await tx.execute(upsertSql, ['timeZone', JSON.stringify(timeZone)]);
        await tx.execute(upsertSql, ['defaultLanguage', JSON.stringify(defaultLanguage)]);
      });
      await logAudit(
        req.user!.id,
        'INSTALLER_UPDATE_CONFIG',
        'application_settings',
        null,
        null,
        { appName, appUrl, timeZone, defaultLanguage },
        req.ip || ''
      );
      res.json({ ok: true, appConfig: { applicationName: appName, appUrl, timeZone, defaultLanguage } });
      return;
    }

    if (mode === 'create_admin') {
      const fullName = String(b.fullName || '').trim();
      const email = String(b.email || '').trim().toLowerCase();
      const username = String(b.username || '').trim().toLowerCase();
      const password = String(b.password || '');
      const confirmPassword = String(b.confirmPassword || '');

      if (!fullName || !email || !username || !isNewPasswordAllowed(password)) {
        res.status(400).json({ error: 'Name, email, username, and a unique 12+ character password are required.' });
        return;
      }
      if (password !== confirmPassword) {
        res.status(400).json({ error: 'Password and Confirm Password do not match.' });
        return;
      }

      const exists = await db.queryOne<{ id: number }>(
        'SELECT id FROM users WHERE LOWER(email) = ? OR LOWER(username) = ?',
        [email, username]
      );
      if (exists) {
        res.status(409).json({ error: 'A user with this email or username already exists. Existing accounts were preserved.' });
        return;
      }

      const adminRole = await db.queryOne<{ id: number }>("SELECT id FROM user_roles WHERE role_key = 'admin'");
      if (!adminRole) {
        res.status(500).json({ error: 'Admin role missing. Run database initialization first.' });
        return;
      }

      const ins = await db.execute(
        'INSERT INTO users (email, username, password_hash, full_name, role_id, is_active) VALUES (?, ?, ?, ?, ?, 1)',
        [email, username, hashPassword(password), fullName, adminRole.id]
      );
      const id = ins.insertId;
      await logAudit(req.user!.id, 'INSTALLER_ADD_ADMIN', 'users', id, null, { email, username }, req.ip || '');
      res.status(201).json({ ok: true, id, email, username });
      return;
    }

    res.status(400).json({ error: 'Unsupported installer verification step.' });
  })
);

// ==================== DATABASE MIGRATIONS ====================
router.get(
  '/migrations',
  requireAuth,
  requireRoles('admin'),
  asyncHandler(async (_req, res) => {
    res.json(await listMigrationsStatus());
  })
);

router.post(
  '/migrations/apply',
  requireAuth,
  requireRoles('admin'),
  asyncHandler(async (req: AuthedRequest, res) => {
    try {
      const approveDestructive = Boolean(req.body?.approveDestructive);
      const result = await applyPendingMigrations(req.user!.email, approveDestructive);
      await logAudit(req.user!.id, 'APPLY_MIGRATIONS', 'schema_migrations', null, null, result, req.ip || '');
      res.json({ ...result, status: await listMigrationsStatus() });
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to apply migrations' });
    }
  })
);

router.post(
  '/migrations/rollback',
  requireAuth,
  requireRoles('admin'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const version = String(req.body?.version || '').trim();
    if (!version) {
      res.status(400).json({ error: 'Migration version is required.' });
      return;
    }
    try {
      const result = await rollbackMigration(version, req.user!.email);
      await logAudit(req.user!.id, 'ROLLBACK_MIGRATION', 'schema_migrations', null, null, result, req.ip || '');
      res.json({ ...result, status: await listMigrationsStatus() });
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Rollback failed' });
    }
  })
);

// ==================== DIAGNOSTICS ====================
router.get(
  '/diagnostics',
  requireAuth,
  requireRoles('admin'),
  asyncHandler(async (req, res) => {
    res.json(
      await runDiagnostics({
        protocol: req.protocol || 'https',
        host: req.get('host') || 'trainer.codilearn.com',
      })
    );
  })
);

// ==================== BACKUP & RESTORE ====================
router.get(
  '/backups',
  requireAuth,
  requireRoles('admin'),
  asyncHandler(async (_req, res) => {
    res.json({ backups: await listBackupSnapshots() });
  })
);

router.post(
  '/backups',
  requireAuth,
  requireRoles('admin'),
  asyncHandler(async (req: AuthedRequest, res) => {
    try {
      const created = await createBackupSnapshot(req.user!.email, 'manual');
      await logAudit(
        req.user!.id,
        'CREATE_BACKUP',
        'backup_snapshots',
        null,
        null,
        { filename: created.filename, sizeBytes: created.sizeBytes },
        req.ip || ''
      );
      res.status(201).json({ backup: created, backups: await listBackupSnapshots() });
    } catch (err: unknown) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Backup creation failed' });
    }
  })
);

router.get('/backups/:filename/download', requireAuth, requireRoles('admin'), (req, res) => {
  try {
    const filePath = resolveBackupFile(req.params.filename);
    res.download(filePath);
  } catch (err: unknown) {
    res.status(404).json({ error: err instanceof Error ? err.message : 'Backup not found' });
  }
});

router.post(
  '/backups/restore',
  requireAuth,
  requireRoles('admin'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const filename = String(req.body?.filename || '').trim();
    const confirmed = Boolean(req.body?.confirmed);
    if (!filename || !confirmed) {
      res.status(400).json({ error: 'Backup filename and explicit restore confirmation are required.' });
      return;
    }
    try {
      const result = await restoreBackupSnapshot(filename, req.user!.email);
      await logAudit(req.user!.id, 'RESTORE_BACKUP', 'backup_snapshots', null, null, result, req.ip || '');
      res.json({ ...result, backups: await listBackupSnapshots() });
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Restore failed' });
    }
  })
);

export default router;
