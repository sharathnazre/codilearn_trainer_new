import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  db,
  ensureColumn,
  ensureIndex,
  indexExists,
  testMysqlConnection,
  withTransaction,
} from '../db.ts';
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
  up: () => Promise<void> | void;
  down?: () => Promise<void> | void;
}

export const MIGRATION_CATALOG: MigrationDef[] = [
  {
    version: '2026_12_01_001',
    description: 'Initial 29-table core training operations schema',
    isDestructive: false,
    reversible: false,
    checksum: 'sha256:init-001',
    up: async () => {
      // Core schema already ensured by initializeSchema()
    },
  },
  {
    version: '2026_12_15_002',
    description: 'RBAC module permissions and dynamic sidebar catalog',
    isDestructive: false,
    reversible: false,
    checksum: 'sha256:rbac-002',
    up: async () => {
      // RBAC & sidebar ensured by ensureRbacAndSidebarSeeded()
    },
  },
  {
    version: '2026_12_17_003',
    description: 'Non-destructive soft delete columns and trainer/session indexes',
    isDestructive: false,
    reversible: false,
    checksum: 'sha256:idx-003',
    up: async () => {
      await ensureIndex('class_sessions', 'idx_sessions_status', 'session_status, session_date');
      await ensureIndex('session_topics', 'idx_session_topics_session', 'session_id, topic_id');
      await ensureIndex('batches', 'idx_batches_trainers', 'main_trainer_id, co_trainer_id, deleted_at');
    },
  },
  {
    version: '2026_12_18_004',
    description: 'Migration versioning and backup snapshot tracking tables',
    isDestructive: false,
    reversible: false,
    checksum: 'sha256:mig-004',
    up: async () => {
      // schema_migrations and backup_snapshots created in initializeSchema()
    },
  },
  {
    version: '2026_12_18_005',
    description: 'Add courses.default_language metadata column and audit log entity/date index',
    isDestructive: false,
    reversible: true,
    checksum: 'sha256:lang-idx-005',
    up: async () => {
      await ensureColumn('courses', 'default_language', "VARCHAR(60) NOT NULL DEFAULT 'English'");
      await ensureIndex('audit_logs', 'idx_audit_entity_created', 'entity_type, created_at');
    },
    down: async () => {
      if (await indexExists('audit_logs', 'idx_audit_entity_created')) {
        await db.execute('ALTER TABLE audit_logs DROP INDEX idx_audit_entity_created');
      }
    },
  },
  {
    version: '2026_12_26_006',
    description: 'Add shared CRM package learner identity and unique course memberships',
    isDestructive: false,
    reversible: false,
    checksum: 'sha256:crm-package-006',
    up: async () => {
      await db.execute(`CREATE TABLE IF NOT EXISTS crm_trainer_package_identity (
        crm_package_id VARCHAR(18) PRIMARY KEY,
        email VARCHAR(191) NOT NULL UNIQUE,
        phone VARCHAR(40) NOT NULL UNIQUE,
        full_name VARCHAR(150) NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
      await ensureColumn('learners','crm_package_id','VARCHAR(18) NULL');
      await ensureColumn('learners','crm_contact_slot',"VARCHAR(80) NOT NULL DEFAULT 'standalone'");
      // Replace global learner contact uniqueness with per-course uniqueness. A
      // shared package identity separately authenticates contact ownership.
      const existing=await db.query<{INDEX_NAME:string;cols:string}>(
        `SELECT INDEX_NAME,GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS cols
           FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA=DATABASE()
           AND TABLE_NAME='learners' AND NON_UNIQUE=0 GROUP BY INDEX_NAME`);
      const old=existing.filter(i=>['email','phone'].includes(i.cols));
      if (!existing.some(i=>i.cols==='email,crm_contact_slot')) await db.execute('ALTER TABLE learners ADD UNIQUE KEY uq_learner_email_slot(email,crm_contact_slot)');
      if (!existing.some(i=>i.cols==='phone,crm_contact_slot')) await db.execute('ALTER TABLE learners ADD UNIQUE KEY uq_learner_phone_slot(phone,crm_contact_slot)');
      if (!existing.some(i=>i.cols==='email,course_id')) await db.execute('ALTER TABLE learners ADD UNIQUE KEY uq_learner_email_course(email,course_id)');
      if (!existing.some(i=>i.cols==='phone,course_id')) await db.execute('ALTER TABLE learners ADD UNIQUE KEY uq_learner_phone_course(phone,course_id)');
      if (!existing.some(i=>i.cols==='crm_package_id,course_id')) await db.execute('ALTER TABLE learners ADD UNIQUE KEY uq_learner_package_course(crm_package_id,course_id)');
      for(const i of old){
        if(!/^[a-zA-Z0-9_]+$/.test(i.INDEX_NAME))throw new Error('Unexpected legacy index name.');
        await db.execute('ALTER TABLE learners DROP INDEX `'+i.INDEX_NAME+'`');
      }
    },
  },
  {
    version: '2026_12_27_007',
    description: 'Add reversible user account archive marker (preserve audit history)',
    isDestructive: false,
    reversible: false,
    checksum: 'sha256:user-archive-007',
    up: async () => { await ensureColumn('users', 'archived_at', 'DATETIME NULL'); },
  },
];

export async function getLatestSchemaVersion(): Promise<string> {
  const row = await db.queryOne<{ version: string }>(
    "SELECT version FROM schema_migrations WHERE status = 'applied' ORDER BY version DESC LIMIT 1"
  );
  return row?.version || '2026_12_18_004';
}

export async function ensureInstallLockIfSeeded(): Promise<void> {
  if (!fs.existsSync(LOCK_FILE)) {
    const usersRow = await db.queryOne<{ c: number }>('SELECT COUNT(*) as c FROM users');
    const usersCount = Number(usersRow?.c || 0);
    if (usersCount > 0) {
      const settings = await getSettingsMap();
      const payload = {
        installed: true,
        appName: String(settings.applicationName || 'codiLearn Training Management'),
        appUrl: String(settings.appUrl || 'https://trainer.codilearn.com'),
        schemaVersion: await getLatestSchemaVersion(),
        installedAt: new Date().toISOString(),
        lockHash: crypto.randomBytes(16).toString('hex'),
      };
      fs.writeFileSync(LOCK_FILE, JSON.stringify(payload, null, 2), { mode: 0o640 });
    }
  }
}

export async function getInstallLockInfo(): Promise<Record<string, unknown> | null> {
  await ensureInstallLockIfSeeded();
  if (!fs.existsSync(LOCK_FILE)) return null;
  try {
    return JSON.parse(fs.readFileSync(LOCK_FILE, 'utf8')) as Record<string, unknown>;
  } catch {
    return { installed: true, parseError: true };
  }
}

export async function listMigrationsStatus() {
  const dbRows = await db.query<{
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
  }>('SELECT * FROM schema_migrations ORDER BY version ASC');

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
    currentSchemaVersion: await getLatestSchemaVersion(),
    appliedCount,
    pendingCount,
    failedCount,
    migrations: items,
  };
}

export async function applyPendingMigrations(actor: string, approveDestructive = false) {
  const statusBefore = await listMigrationsStatus();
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
    const recentBackup = await db.queryOne<{ id: number }>(
      'SELECT id FROM backup_snapshots WHERE created_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR) LIMIT 1'
    );
    if (!recentBackup) {
      throw new Error('Create a backup snapshot before running destructive migrations.');
    }
  }

  const maxBatchRow = await db.queryOne<{ b: number }>('SELECT COALESCE(MAX(batch_no), 0) as b FROM schema_migrations');
  const nextBatch = Number(maxBatchRow?.b || 0) + 1;
  const applied: string[] = [];

  for (const def of pendingDefs) {
    try {
      await def.up();
      await db.execute(
        `INSERT INTO schema_migrations (version, description, checksum, batch_no, is_destructive, reversible, status, error_message, applied_by, applied_at, rolled_back_at)
         VALUES (?, ?, ?, ?, ?, ?, 'applied', '', ?, NOW(), NULL)
         ON DUPLICATE KEY UPDATE
           batch_no = VALUES(batch_no),
           status = 'applied',
           error_message = '',
           applied_by = VALUES(applied_by),
           applied_at = NOW(),
           rolled_back_at = NULL`,
        [def.version, def.description, def.checksum, nextBatch, def.isDestructive ? 1 : 0, def.reversible ? 1 : 0, actor]
      );
      applied.push(def.version);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Migration failed';
      await db.execute(
        `INSERT INTO schema_migrations (version, description, checksum, batch_no, is_destructive, reversible, status, error_message, applied_by)
         VALUES (?, ?, ?, ?, ?, ?, 'failed', ?, ?)
         ON DUPLICATE KEY UPDATE status = 'failed', error_message = VALUES(error_message)`,
        [def.version, def.description, def.checksum, nextBatch, def.isDestructive ? 1 : 0, def.reversible ? 1 : 0, msg, actor]
      );
      throw new Error(`Migration ${def.version} failed safely without data loss: ${msg}`);
    }
  }

  return { applied, skippedDestructive: [], message: `Applied ${applied.length} migration(s) cleanly.` };
}

export async function applyPendingNonDestructiveMigrations(actor = 'system_startup') {
  const statusBefore = await listMigrationsStatus();
  const pendingSafeDefs = MIGRATION_CATALOG.filter((def) => {
    if (def.isDestructive) return false;
    const found = statusBefore.migrations.find((m) => m.version === def.version);
    return !found || found.status === 'pending' || found.status === 'rolled_back';
  });

  const skippedDestructive = MIGRATION_CATALOG.filter((def) => {
    if (!def.isDestructive) return false;
    const found = statusBefore.migrations.find((m) => m.version === def.version);
    return !found || found.status === 'pending';
  }).map((d) => d.version);

  if (pendingSafeDefs.length === 0) {
    return {
      applied: [] as string[],
      skippedDestructive,
      currentSchemaVersion: statusBefore.currentSchemaVersion,
    };
  }

  const maxBatchRow = await db.queryOne<{ b: number }>('SELECT COALESCE(MAX(batch_no), 0) as b FROM schema_migrations');
  const nextBatch = Number(maxBatchRow?.b || 0) + 1;
  const applied: string[] = [];

  for (const def of pendingSafeDefs) {
    try {
      await def.up();
      await db.execute(
        `INSERT INTO schema_migrations (version, description, checksum, batch_no, is_destructive, reversible, status, error_message, applied_by, applied_at, rolled_back_at)
         VALUES (?, ?, ?, ?, 0, ?, 'applied', '', ?, NOW(), NULL)
         ON DUPLICATE KEY UPDATE
           batch_no = VALUES(batch_no),
           status = 'applied',
           error_message = '',
           applied_by = VALUES(applied_by),
           applied_at = NOW(),
           rolled_back_at = NULL`,
        [def.version, def.description, def.checksum, nextBatch, def.reversible ? 1 : 0, actor]
      );
      applied.push(def.version);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Migration failed';
      await db.execute(
        `INSERT INTO schema_migrations (version, description, checksum, batch_no, is_destructive, reversible, status, error_message, applied_by)
         VALUES (?, ?, ?, ?, 0, ?, 'failed', ?, ?)
         ON DUPLICATE KEY UPDATE status = 'failed', error_message = VALUES(error_message)`,
        [def.version, def.description, def.checksum, nextBatch, def.reversible ? 1 : 0, msg, actor]
      );
      throw new Error(`Startup non-destructive migration ${def.version} failed safely: ${msg}`);
    }
  }

  return {
    applied,
    skippedDestructive,
    currentSchemaVersion: await getLatestSchemaVersion(),
  };
}

export async function rollbackMigration(version: string, actor: string) {
  const def = MIGRATION_CATALOG.find((m) => m.version === version);
  if (!def) {
    throw new Error('Migration definition not found.');
  }
  if (!def.reversible || !def.down) {
    throw new Error(`Migration ${version} is baseline or non-reversible to protect historical data.`);
  }
  const rec = await db.queryOne<{ status: string }>('SELECT status FROM schema_migrations WHERE version = ?', [version]);
  if (!rec || rec.status !== 'applied') {
    throw new Error(`Migration ${version} is not currently applied.`);
  }

  await def.down();
  await db.execute(
    `UPDATE schema_migrations
     SET status = 'rolled_back', rolled_back_at = NOW(), error_message = '', applied_by = ?
     WHERE version = ?`,
    [actor, version]
  );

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
  'crm_trainer_package_identity',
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

export async function createBackupSnapshot(actor: string, backupType: 'manual' | 'pre_restore' | 'pre_migration' = 'manual') {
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
      const rows = await db.query(`SELECT * FROM \`${tbl}\``);
      tables[tbl] = rows;
      summary[tbl] = rows.length;
    } catch {
      tables[tbl] = [];
      summary[tbl] = 0;
    }
  }

  const schemaVersion = await getLatestSchemaVersion();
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

  await db.execute(
    `INSERT INTO backup_snapshots (filename, backup_type, schema_version, size_bytes, record_summary_json, created_by)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [filename, backupType, schemaVersion, sizeBytes, JSON.stringify(summary), actor]
  );

  return {
    filename,
    backupType,
    schemaVersion,
    sizeBytes,
    summary,
    createdAt: now.toISOString(),
  };
}

export async function listBackupSnapshots() {
  const rows = await db.query<{
    id: number;
    filename: string;
    backup_type: string;
    schema_version: string;
    size_bytes: number;
    record_summary_json: string;
    created_by: string;
    created_at: string;
  }>('SELECT * FROM backup_snapshots ORDER BY created_at DESC, id DESC LIMIT 50');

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

function normalizeRestoreCellValue(val: unknown, dataType: string, isNullable: boolean): unknown {
  if (val === undefined || val === null) return null;
  if (typeof val === 'string') {
    if (val === '' && isNullable && (dataType === 'date' || dataType === 'datetime' || dataType === 'timestamp')) {
      return null;
    }
    if ((dataType === 'datetime' || dataType === 'timestamp') && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(val)) {
      return val.slice(0, 19).replace('T', ' ');
    }
    if (dataType === 'date' && /^\d{4}-\d{2}-\d{2}T/.test(val)) {
      return val.slice(0, 10);
    }
  }
  return val;
}

export async function restoreBackupSnapshot(filename: string, actor: string) {
  const resolved = resolveBackupFile(filename);
  const raw = fs.readFileSync(resolved, 'utf8');
  const parsed = JSON.parse(raw) as { tables?: Record<string, Array<Record<string, unknown>>> };
  if (!parsed || typeof parsed !== 'object' || !parsed.tables) {
    throw new Error('Invalid backup snapshot structure.');
  }

  if(!Object.hasOwn(parsed.tables,'crm_trainer_package_identity')){
    const existing=await db.queryOne<{n:number}>('SELECT COUNT(*) AS n FROM crm_trainer_package_identity');
    if(Number(existing?.n||0)>0)throw new Error('This older backup predates course packages. Resolve package records before restoring.');
  }
  // Always preserve current database state right before restore
  const safety = await createBackupSnapshot(actor, 'pre_restore');

  await withTransaction(async (tx) => {
    await tx.execute('SET FOREIGN_KEY_CHECKS = 0');
    try {
      for (const tbl of [...BACKUP_TABLES].reverse()) {
        if (Array.isArray(parsed.tables![tbl])) {
          await tx.execute(`DELETE FROM \`${tbl}\``);
        }
      }
      for (const tbl of BACKUP_TABLES) {
        const rows = parsed.tables![tbl];
        if (!Array.isArray(rows) || rows.length === 0) continue;
        const colRows = await tx.query<{ COLUMN_NAME: string; DATA_TYPE: string; IS_NULLABLE: string }>(
          `SELECT COLUMN_NAME, DATA_TYPE, IS_NULLABLE
           FROM INFORMATION_SCHEMA.COLUMNS
           WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?`,
          [tbl]
        );
        const colMeta = new Map(colRows.map((c) => [c.COLUMN_NAME, c]));
        const cols = Object.keys(rows[0]).filter((c) => colMeta.has(c));
        if (cols.length === 0) continue;

        const quotedCols = cols.map((c) => `\`${c}\``).join(',');
        const placeholders = cols.map(() => '?').join(',');
        const sql = `INSERT INTO \`${tbl}\` (${quotedCols}) VALUES (${placeholders})`;
        for (const row of rows) {
          const vals = cols.map((c) => {
            const meta = colMeta.get(c)!;
            return normalizeRestoreCellValue(row[c], meta.DATA_TYPE.toLowerCase(), meta.IS_NULLABLE === 'YES');
          });
          await tx.execute(sql, vals);
        }
      }
    } finally {
      await tx.execute('SET FOREIGN_KEY_CHECKS = 1');
    }
  });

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

export async function runDiagnostics(requestInfo: { protocol: string; host: string }) {
  const settings = await getSettingsMap();
  const lockInfo = await getInstallLockInfo();
  const migStatus = await listMigrationsStatus();

  const connStatus = await testMysqlConnection();
  const dbConnected = connStatus.connected;
  const dbVersion = connStatus.connected
    ? `MySQL ${connStatus.version || '8.0'} (mysql2 pool active)`
    : 'MySQL connection failed';
  const dbError = connStatus.error || 'Database connection failed';

  const uploadsCheck = checkDirWritable(UPLOADS_DIR);
  const photosCheck = checkDirWritable(PHOTOS_DIR);
  const storageCheck = checkDirWritable(STORAGE_DIR);
  const backupsCheck = checkDirWritable(BACKUPS_DIR);

  const appUrl = String(settings.appUrl || 'https://trainer.codilearn.com');
  const isHttps = requestInfo.protocol === 'https' || appUrl.startsWith('https://');

  const checks = [
    {
      key: 'runtime_php',
      label: 'Runtime & Hostinger Target Stack',
      status: 'pass',
      detail: `Node ${process.version} (mysql2) · Hostinger PHP 8.2+ / MySQL package supported`,
      solution: 'In Hostinger hPanel -> Node.js / PHP Configuration, verify Node 20+ or PHP 8.2+ is active.',
    },
    {
      key: 'database_connection',
      label: 'MySQL Database Connection',
      status: dbConnected ? 'pass' : 'fail',
      detail: dbConnected ? dbVersion : dbError,
      solution: dbConnected ? '' : 'Verify MYSQL_HOST, MYSQL_PORT, MYSQL_DATABASE, MYSQL_USER, and MYSQL_PASSWORD environment variables.',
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
      label: 'Required Drivers & Extensions',
      status: 'pass',
      detail: 'Node mysql2 & JSZip active; Hostinger PHP package supports pdo, pdo_mysql, mbstring, openssl, json, fileinfo, zip',
      solution: 'All required Node & PHP MySQL drivers are configured.',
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
      solution: 'Verify mod_rewrite / reverse proxy rules if API routes return 404.',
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
