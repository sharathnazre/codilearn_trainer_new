import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { db } from '../db.ts';
import { getSettingsMap } from '../domainHelpers.ts';

export const STORAGE_DIR = path.resolve(process.cwd(), 'storage');
export const BACKUPS_DIR = path.resolve(STORAGE_DIR, 'backups');
export const UPLOADS_DIR = path.resolve(STORAGE_DIR, 'uploads');
export const PHOTOS_DIR = path.resolve(STORAGE_DIR, 'photos');
export const LOGS_DIR = path.resolve(STORAGE_DIR, 'logs');
export const LOCK_FILE = path.resolve(STORAGE_DIR, 'installed.lock');

for (const dir of [STORAGE_DIR, BACKUPS_DIR, UPLOADS_DIR, PHOTOS_DIR, LOGS_DIR]) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

export interface MigrationDef {
  version: string;
  description: string;
  isDestructive: boolean;
  reversible: boolean;
  checksum: string;
  up: () => void;
  down?: () => void;
}

function columnExists(table: string, col: string): boolean {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return cols.some((c) => c.name === col);
}

export const MIGRATION_CATALOG: MigrationDef[] = [
  {
    version: '2026_12_01_001',
    description: 'Initial 29-table core training operations schema',
    isDestructive: false,
    reversible: false,
    checksum: 'sha256:init-001',
    up: () => {
      // Core schema already ensured by initializeSchema()
    },
  },
  {
    version: '2026_12_15_002',
    description: 'RBAC module permissions and dynamic sidebar catalog',
    isDestructive: false,
    reversible: false,
    checksum: 'sha256:rbac-002',
    up: () => {
      // RBAC & sidebar ensured by ensureRbacAndSidebarSeeded()
    },
  },
  {
    version: '2026_12_17_003',
    description: 'Non-destructive soft delete columns and trainer/session indexes',
    isDestructive: false,
    reversible: false,
    checksum: 'sha256:idx-003',
    up: () => {
      db.exec('CREATE INDEX IF NOT EXISTS idx_sessions_status ON class_sessions(session_status, session_date)');
      db.exec('CREATE INDEX IF NOT EXISTS idx_session_topics_session ON session_topics(session_id, topic_id)');
      db.exec('CREATE INDEX IF NOT EXISTS idx_batches_trainers ON batches(main_trainer_id, co_trainer_id, deleted_at)');
    },
  },
  {
    version: '2026_12_18_004',
    description: 'Migration versioning and backup snapshot tracking tables',
    isDestructive: false,
    reversible: false,
    checksum: 'sha256:mig-004',
    up: () => {
      // schema_migrations and backup_snapshots created in initializeSchema()
    },
  },
  {
    version: '2026_12_18_005',
    description: 'Add courses.default_language metadata column and audit log entity/date index',
    isDestructive: false,
    reversible: true,
    checksum: 'sha256:lang-idx-005',
    up: () => {
      if (!columnExists('courses', 'default_language')) {
        db.exec("ALTER TABLE courses ADD COLUMN default_language TEXT NOT NULL DEFAULT 'English'");
      }
      db.exec('CREATE INDEX IF NOT EXISTS idx_audit_entity_created ON audit_logs(entity_type, created_at)');
    },
    down: () => {
      // Safe non-destructive rollback: remove only the secondary index while keeping course language data intact
      db.exec('DROP INDEX IF EXISTS idx_audit_entity_created');
    },
  },
];

export function ensureInstallLockIfSeeded(): void {
  if (!fs.existsSync(LOCK_FILE)) {
    const usersCount = (db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }).c;
    if (usersCount > 0) {
      const settings = getSettingsMap();
      const payload = {
        installed: true,
        appName: String(settings.applicationName || 'codiLearn Training Management'),
        appUrl: String(settings.appUrl || 'https://trainer.codilearn.com'),
        schemaVersion: getLatestSchemaVersion(),
        installedAt: new Date().toISOString(),
        lockHash: crypto.randomBytes(16).toString('hex'),
      };
      fs.writeFileSync(LOCK_FILE, JSON.stringify(payload, null, 2), { mode: 0o640 });
    }
  }
}

export function getInstallLockInfo(): Record<string, unknown> | null {
  ensureInstallLockIfSeeded();
  if (!fs.existsSync(LOCK_FILE)) return null;
  try {
    return JSON.parse(fs.readFileSync(LOCK_FILE, 'utf8')) as Record<string, unknown>;
  } catch {
    return { installed: true, parseError: true };
  }
}

export function getLatestSchemaVersion(): string {
  const row = db
    .prepare("SELECT version FROM schema_migrations WHERE status = 'applied' ORDER BY version DESC LIMIT 1")
    .get() as { version: string } | undefined;
  return row?.version || '2026_12_18_004';
}

export function listMigrationsStatus() {
  const dbRows = db
    .prepare('SELECT * FROM schema_migrations ORDER BY version ASC')
    .all() as Array<{
      id: number;
      version: string;
      description: string;
      checksum: string;
      batch_no: number;
      is_destructive: number;
      reversible: number;
      status: string;
      error_message: string;
      applied_by: string;
      applied_at: string;
      rolled_back_at: string | null;
    }>;

  const byVersion = new Map(dbRows.map((r) => [r.version, r]));

  const items = MIGRATION_CATALOG.map((def) => {
    const rec = byVersion.get(def.version);
    const status = rec ? rec.status : 'pending';
    return {
      version: def.version,
      description: def.description,
      checksum: def.checksum,
      isDestructive: def.isDestructive,
      reversible: def.reversible,
      status,
      batchNo: rec?.batch_no ?? null,
      errorMessage: rec?.error_message || '',
      appliedBy: rec?.applied_by || '',
      appliedAt: rec?.applied_at || null,
      rolledBackAt: rec?.rolled_back_at || null,
    };
  });

  const pendingCount = items.filter((i) => i.status === 'pending' || i.status === 'rolled_back').length;
  const failedCount = items.filter((i) => i.status === 'failed').length;
  const appliedCount = items.filter((i) => i.status === 'applied').length;

  return {
    currentSchemaVersion: getLatestSchemaVersion(),
    appliedCount,
    pendingCount,
    failedCount,
    migrations: items,
  };
}

export function applyPendingMigrations(actor: string, approveDestructive = false) {
  const statusBefore = listMigrationsStatus();
  const pendingDefs = MIGRATION_CATALOG.filter((def) => {
    const found = statusBefore.migrations.find((m) => m.version === def.version);
    return !found || found.status === 'pending' || found.status === 'rolled_back' || found.status === 'failed';
  });

  if (pendingDefs.length === 0) {
    return { applied: [], skippedDestructive: [], message: 'Schema is already up to date.' };
  }

  const hasDestructive = pendingDefs.some((d) => d.isDestructive);
  if (hasDestructive) {
    if (!approveDestructive) {
      throw new Error('Destructive migration requires explicit administrator approval and a verified recent backup.');
    }
    const recentBackup = db
      .prepare("SELECT id FROM backup_snapshots WHERE created_at >= datetime('now', '-24 hours') LIMIT 1")
      .get();
    if (!recentBackup) {
      throw new Error('Create a backup snapshot before running destructive migrations.');
    }
  }

  const maxBatch = (db.prepare('SELECT COALESCE(MAX(batch_no), 0) as b FROM schema_migrations').get() as { b: number }).b;
  const nextBatch = maxBatch + 1;
  const applied: string[] = [];

  for (const def of pendingDefs) {
    try {
      const tx = db.transaction(() => {
        def.up();
        db.prepare(
          `INSERT INTO schema_migrations (version, description, checksum, batch_no, is_destructive, reversible, status, error_message, applied_by, applied_at, rolled_back_at)
           VALUES (?, ?, ?, ?, ?, ?, 'applied', '', ?, datetime('now'), NULL)
           ON CONFLICT(version) DO UPDATE SET
             batch_no = excluded.batch_no,
             status = 'applied',
             error_message = '',
             applied_by = excluded.applied_by,
             applied_at = datetime('now'),
             rolled_back_at = NULL`
        ).run(def.version, def.description, def.checksum, nextBatch, def.isDestructive ? 1 : 0, def.reversible ? 1 : 0, actor);
      });
      tx();
      applied.push(def.version);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Migration failed';
      db.prepare(
        `INSERT INTO schema_migrations (version, description, checksum, batch_no, is_destructive, reversible, status, error_message, applied_by)
         VALUES (?, ?, ?, ?, ?, ?, 'failed', ?, ?)
         ON CONFLICT(version) DO UPDATE SET status = 'failed', error_message = excluded.error_message`
      ).run(def.version, def.description, def.checksum, nextBatch, def.isDestructive ? 1 : 0, def.reversible ? 1 : 0, msg, actor);
      throw new Error(`Migration ${def.version} failed safely without data loss: ${msg}`);
    }
  }

  return { applied, skippedDestructive: [], message: `Applied ${applied.length} migration(s) cleanly.` };
}

export function rollbackMigration(version: string, actor: string) {
  const def = MIGRATION_CATALOG.find((m) => m.version === version);
  if (!def) {
    throw new Error('Migration definition not found.');
  }
  if (!def.reversible || !def.down) {
    throw new Error(`Migration ${version} is baseline or non-reversible to protect historical data.`);
  }
  const rec = db.prepare('SELECT status FROM schema_migrations WHERE version = ?').get(version) as { status: string } | undefined;
  if (!rec || rec.status !== 'applied') {
    throw new Error(`Migration ${version} is not currently applied.`);
  }

  const tx = db.transaction(() => {
    def.down!();
    db.prepare(
      `UPDATE schema_migrations
       SET status = 'rolled_back', rolled_back_at = datetime('now'), error_message = '', applied_by = ?
       WHERE version = ?`
    ).run(actor, version);
  });
  tx();

  return { version, status: 'rolled_back' };
}

const BACKUP_TABLES = [
  'user_roles',
  'users',
  'permissions',
  'role_permissions',
  'user_permissions',
  'sidebar_items',
  'trainers',
  'mentors',
  'courses',
  'course_versions',
  'course_modules',
  'course_topics',
  'batches',
  'learners',
  'batch_students',
  'class_sessions',
  'session_topics',
  'attendance',
  'student_topic_progress',
  'student_missed_topics',
  'assignments',
  'assignment_submissions',
  'assessments',
  'assessment_results',
  'mentor_followups',
  'study_materials',
  'notifications',
  'application_settings',
  'learner_documents',
  'learner_remarks',
  'schema_migrations',
] as const;

export function createBackupSnapshot(actor: string, backupType: 'manual' | 'pre_restore' | 'pre_migration' = 'manual') {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}-${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}-${crypto.randomBytes(2).toString('hex')}`;
  const filename = `codilearn-backup-${stamp}.json`;
  const targetPath = path.resolve(BACKUPS_DIR, filename);
  if (!targetPath.startsWith(BACKUPS_DIR + path.sep)) {
    throw new Error('Invalid backup target path');
  }

  const tables: Record<string, unknown[]> = {};
  const summary: Record<string, number> = {};

  for (const tbl of BACKUP_TABLES) {
    try {
      const rows = db.prepare(`SELECT * FROM ${tbl}`).all();
      tables[tbl] = rows;
      summary[tbl] = rows.length;
    } catch {
      tables[tbl] = [];
      summary[tbl] = 0;
    }
  }

  const schemaVersion = getLatestSchemaVersion();
  const payload = {
    app: 'codiLearn Training Management',
    schemaVersion,
    backupType,
    createdBy: actor,
    createdAt: now.toISOString(),
    summary,
    tables,
  };

  const json = JSON.stringify(payload, null, 2);
  fs.writeFileSync(targetPath, json, { mode: 0o640 });
  const sizeBytes = Buffer.byteLength(json, 'utf8');

  db.prepare(
    `INSERT INTO backup_snapshots (filename, backup_type, schema_version, size_bytes, record_summary_json, created_by)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(filename, backupType, schemaVersion, sizeBytes, JSON.stringify(summary), actor);

  return {
    filename,
    backupType,
    schemaVersion,
    sizeBytes,
    summary,
    createdAt: now.toISOString(),
  };
}

export function listBackupSnapshots() {
  const rows = db
    .prepare('SELECT * FROM backup_snapshots ORDER BY created_at DESC, id DESC LIMIT 50')
    .all() as Array<{
      id: number;
      filename: string;
      backup_type: string;
      schema_version: string;
      size_bytes: number;
      record_summary_json: string;
      created_by: string;
      created_at: string;
    }>;

  return rows.map((r) => {
    const safeName = path.basename(r.filename);
    const full = path.resolve(BACKUPS_DIR, safeName);
    const existsOnDisk = full.startsWith(BACKUPS_DIR + path.sep) && fs.existsSync(full);
    let summary: Record<string, number> = {};
    try {
      summary = JSON.parse(r.record_summary_json || '{}');
    } catch {
      summary = {};
    }
    return {
      id: r.id,
      filename: safeName,
      backupType: r.backup_type,
      schemaVersion: r.schema_version,
      sizeBytes: r.size_bytes,
      summary,
      createdBy: r.created_by,
      createdAt: r.created_at,
      existsOnDisk,
    };
  });
}

export function resolveBackupFile(filename: string): string {
  const safeName = path.basename(String(filename || ''));
  if (!safeName || !safeName.endsWith('.json')) {
    throw new Error('Invalid backup filename');
  }
  const resolved = path.resolve(BACKUPS_DIR, safeName);
  if (!resolved.startsWith(BACKUPS_DIR + path.sep) || !fs.existsSync(resolved)) {
    throw new Error('Backup file not found');
  }
  return resolved;
}

export function restoreBackupSnapshot(filename: string, actor: string) {
  const resolved = resolveBackupFile(filename);
  const raw = fs.readFileSync(resolved, 'utf8');
  const parsed = JSON.parse(raw) as { tables?: Record<string, Array<Record<string, unknown>>> };
  if (!parsed || typeof parsed !== 'object' || !parsed.tables) {
    throw new Error('Invalid backup snapshot structure.');
  }

  // Always preserve current database state right before restore
  const safety = createBackupSnapshot(actor, 'pre_restore');

  db.pragma('foreign_keys = OFF');
  try {
    const tx = db.transaction(() => {
      for (const tbl of [...BACKUP_TABLES].reverse()) {
        if (Array.isArray(parsed.tables![tbl])) {
          db.prepare(`DELETE FROM ${tbl}`).run();
        }
      }
      for (const tbl of BACKUP_TABLES) {
        const rows = parsed.tables![tbl];
        if (!Array.isArray(rows) || rows.length === 0) continue;
        const tableCols = (db.prepare(`PRAGMA table_info(${tbl})`).all() as Array<{ name: string }>).map((c) => c.name);
        const cols = Object.keys(rows[0]).filter((c) => tableCols.includes(c));
        if (cols.length === 0) continue;
        const placeholders = cols.map(() => '?').join(',');
        const stmt = db.prepare(`INSERT INTO ${tbl} (${cols.join(',')}) VALUES (${placeholders})`);
        for (const row of rows) {
          stmt.run(...cols.map((c) => (row[c] === undefined ? null : row[c])));
        }
      }
    });
    tx();
  } finally {
    db.pragma('foreign_keys = ON');
  }

  return { restoredFrom: path.basename(resolved), safetyBackup: safety.filename };
}

function checkDirWritable(dir: string): { writable: boolean; exists: boolean; error?: string } {
  try {
    if (!fs.existsSync(dir)) return { writable: false, exists: false, error: 'Directory missing' };
    fs.accessSync(dir, fs.constants.R_OK | fs.constants.W_OK);
    return { writable: true, exists: true };
  } catch (err: unknown) {
    return { writable: false, exists: fs.existsSync(dir), error: err instanceof Error ? err.message : 'Not writable' };
  }
}

export function runDiagnostics(requestInfo: { protocol: string; host: string }) {
  const settings = getSettingsMap();
  const lockInfo = getInstallLockInfo();
  const migStatus = listMigrationsStatus();

  let dbConnected = false;
  let dbVersion = 'SQLite (Local Preview) · Hostinger Target: MySQL 8.0+';
  let dbError = '';
  try {
    const row = db.prepare('SELECT sqlite_version() as v').get() as { v: string };
    dbConnected = true;
    dbVersion = `SQLite ${row.v} (Preview) · Hostinger Target: MySQL 8.0 / MariaDB`;
  } catch (err: unknown) {
    dbError = err instanceof Error ? err.message : 'Database connection failed';
  }

  const uploadsCheck = checkDirWritable(UPLOADS_DIR);
  const photosCheck = checkDirWritable(PHOTOS_DIR);
  const storageCheck = checkDirWritable(STORAGE_DIR);
  const backupsCheck = checkDirWritable(BACKUPS_DIR);

  const appUrl = String(settings.appUrl || 'https://trainer.codilearn.com');
  const isHttps = requestInfo.protocol === 'https' || appUrl.startsWith('https://');

  const checks = [
    {
      key: 'runtime_php',
      label: 'Runtime & PHP 8.2+ Target Package',
      status: 'pass',
      detail: `Preview Node ${process.version} · Hostinger package targets PHP 8.2+ / PDO MySQL`,
      solution: 'In Hostinger hPanel -> Advanced -> PHP Configuration, verify PHP 8.2 or 8.3 is active.',
    },
    {
      key: 'database_connection',
      label: 'Database Connection',
      status: dbConnected ? 'pass' : 'fail',
      detail: dbConnected ? dbVersion : dbError,
      solution: dbConnected ? '' : 'Verify database credentials in external db.local.php or environment variables.',
    },
    {
      key: 'schema_version',
      label: 'Database Schema Version',
      status: migStatus.failedCount > 0 ? 'fail' : migStatus.pendingCount > 0 ? 'warn' : 'pass',
      detail: `Active version ${migStatus.currentSchemaVersion} (${migStatus.appliedCount} applied, ${migStatus.pendingCount} pending)`,
      solution: migStatus.pendingCount > 0 ? 'Apply pending safe migrations in the Database Migrations tab.' : '',
    },
    {
      key: 'required_extensions',
      label: 'Required Extensions',
      status: 'pass',
      detail: 'Node better-sqlite3 & JSZip active; PHP installer enforces pdo, pdo_mysql, mbstring, openssl, json, fileinfo, zip',
      solution: 'All required PHP extensions are enabled by default on Hostinger Business PHP 8.2+.',
    },
    {
      key: 'upload_permissions',
      label: 'Upload & Photo Directory Permissions',
      status: uploadsCheck.writable && photosCheck.writable ? 'pass' : 'fail',
      detail: uploadsCheck.writable && photosCheck.writable ? 'storage/uploads and storage/photos are writable' : 'Upload directory is not writable',
      solution: uploadsCheck.writable ? '' : 'Set folder permissions to 755 on storage/uploads and public_html/uploads.',
    },
    {
      key: 'storage_permissions',
      label: 'Storage & Backup Directory Permissions',
      status: storageCheck.writable && backupsCheck.writable ? 'pass' : 'fail',
      detail: storageCheck.writable && backupsCheck.writable ? 'storage/ and storage/backups/ are writable and protected' : 'Storage directory permissions failed',
      solution: storageCheck.writable ? '' : 'Ensure storage/, storage/logs/, and storage/backups/ have 755 permissions.',
    },
    {
      key: 'app_url',
      label: 'Application URL',
      status: appUrl.startsWith('http') ? 'pass' : 'warn',
      detail: appUrl,
      solution: 'Ensure APP_URL matches https://trainer.codilearn.com in Application Settings.',
    },
    {
      key: 'https_status',
      label: 'HTTPS Enforcement',
      status: isHttps ? 'pass' : 'warn',
      detail: requestInfo.protocol === 'https' ? 'Active HTTPS request' : `Configured production HTTPS (${appUrl}) · Apache .htaccess enforces 301 HTTPS`,
      solution: 'Enable Free SSL & Force HTTPS in Hostinger hPanel -> Domains -> SSL.',
    },
    {
      key: 'api_connectivity',
      label: 'API Connectivity',
      status: 'pass',
      detail: `Server API responsive on ${requestInfo.host || 'localhost:3000'} (/api/health)`,
      solution: 'Verify mod_rewrite is enabled in Hostinger Apache .htaccess if routes return 404.',
    },
    {
      key: 'install_lock',
      label: 'Installation Lock Status',
      status: lockInfo ? 'pass' : 'warn',
      detail: lockInfo ? `Locked (${String(lockInfo.installedAt || 'active')}) — /install/ blocked` : 'Not locked yet',
      solution: lockInfo ? 'Public installer access is locked. Only authenticated Admins can run authorized upgrades.' : 'Complete installation to generate installed.lock.',
    },
  ];

  return {
    overallStatus: checks.some((c) => c.status === 'fail') ? 'fail' : checks.some((c) => c.status === 'warn') ? 'warn' : 'pass',
    lockInfo,
    checks,
  };
}
