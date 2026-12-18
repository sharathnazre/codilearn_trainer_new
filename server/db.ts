import crypto from 'crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import mysql, { type Pool, type PoolConnection, type ResultSetHeader, type RowDataPacket } from 'mysql2/promise';

export interface DbExecuteResult {
  insertId: number;
  affectedRows: number;
}

export interface DbClient {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  queryOne<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | undefined>;
  execute(sql: string, params?: unknown[]): Promise<DbExecuteResult>;
}

export type MysqlErrorCode =
  | 'ER_ACCESS_DENIED_ERROR'
  | 'ER_BAD_DB_ERROR'
  | 'ECONNREFUSED'
  | 'ETIMEDOUT'
  | 'ENOTFOUND'
  | 'MISSING_ENV_VARIABLE'
  | 'UNKNOWN_DATABASE_ERROR';

export type EnvVarPresence = 'configured' | 'missing';

export interface MysqlEnvStatus {
  MYSQL_HOST: EnvVarPresence;
  MYSQL_PORT: EnvVarPresence;
  MYSQL_DATABASE: EnvVarPresence;
  MYSQL_USER: EnvVarPresence;
  MYSQL_PASSWORD: EnvVarPresence;
}

export interface MysqlMigrationStatusSummary {
  initialized: boolean;
  latestVersion: string | null;
  appliedCount: number;
  pendingCount: number;
  failedCount: number;
}

export interface MysqlHealthCheckResult {
  connected: boolean;
  connectionTest?: number;
  selectedDatabase?: string | null;
  version?: string;
  migrationStatus?: MysqlMigrationStatusSummary;
  errorCode?: MysqlErrorCode;
  message?: string;
  error?: string;
}

export interface MySqlConfigSummary {
  host: string;
  port: number;
  database: string;
  user: string;
  configured: boolean;
}

export function getMysqlEnvStatus(): MysqlEnvStatus {
  return {
    MYSQL_HOST: process.env.MYSQL_HOST?.trim() ? 'configured' : 'missing',
    MYSQL_PORT: process.env.MYSQL_PORT?.trim() ? 'configured' : 'missing',
    MYSQL_DATABASE: process.env.MYSQL_DATABASE?.trim() ? 'configured' : 'missing',
    MYSQL_USER: process.env.MYSQL_USER?.trim() ? 'configured' : 'missing',
    MYSQL_PASSWORD: process.env.MYSQL_PASSWORD && process.env.MYSQL_PASSWORD.length > 0 ? 'configured' : 'missing',
  };
}

function getUnexpectedLegacyDbEnvNames(): string[] {
  return ['DB_HOST', 'DB_PORT', 'DB_NAME', 'DB_USER', 'DB_PASSWORD'].filter((key) =>
    Boolean(process.env[key]?.trim())
  );
}

function readMysqlConfig() {
  const host = (process.env.MYSQL_HOST || 'localhost').trim();
  const port = Number(process.env.MYSQL_PORT || 3306);
  const database = (process.env.MYSQL_DATABASE || '').trim();
  const user = (process.env.MYSQL_USER || '').trim();
  const password = process.env.MYSQL_PASSWORD ?? '';
  const connectionLimit = Math.max(2, Number(process.env.MYSQL_CONNECTION_LIMIT || 10));
  const connectTimeout = Math.max(1000, Number(process.env.MYSQL_CONNECT_TIMEOUT || 10000));

  return {
    host,
    port: Number.isFinite(port) && port > 0 ? port : 3306,
    database,
    user,
    password,
    connectionLimit,
    connectTimeout,
  };
}

export function getMysqlConfigSummary(): MySqlConfigSummary {
  const cfg = readMysqlConfig();
  const envStatus = getMysqlEnvStatus();
  return {
    host: cfg.host,
    port: cfg.port,
    database: cfg.database,
    user: cfg.user,
    configured: envStatus.MYSQL_DATABASE === 'configured' && envStatus.MYSQL_USER === 'configured',
  };
}

let poolInstance: Pool | null = null;
let dbInitialized = false;
let lastDbError: string | null = null;

export function getPool(): Pool {
  if (!poolInstance) {
    const cfg = readMysqlConfig();
    poolInstance = mysql.createPool({
      host: cfg.host,
      port: cfg.port,
      database: cfg.database || undefined,
      user: cfg.user || undefined,
      password: cfg.password || undefined,
      waitForConnections: true,
      connectionLimit: cfg.connectionLimit,
      maxIdle: cfg.connectionLimit,
      idleTimeout: 60000,
      connectTimeout: cfg.connectTimeout,
      enableKeepAlive: true,
      keepAliveInitialDelay: 0,
      dateStrings: true,
      decimalNumbers: true,
      timezone: '+00:00',
      multipleStatements: false,
    });
  }
  return poolInstance;
}

export function isDatabaseReady(): boolean {
  return dbInitialized;
}

export function getLastDatabaseError(): string | null {
  return lastDbError;
}

export function setDatabaseStatus(ready: boolean, errorMessage: string | null = null): void {
  dbInitialized = ready;
  lastDbError = errorMessage;
}

function sanitizeDbError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || 'Unknown database error');
  const pwd = process.env.MYSQL_PASSWORD;
  if (pwd && pwd.length > 0) {
    return raw.split(pwd).join('***');
  }
  return raw;
}

export function classifyMysqlError(err: unknown): { errorCode: MysqlErrorCode; message: string } {
  const rawCode =
    typeof err === 'object' && err !== null && 'code' in err ? String((err as { code?: unknown }).code || '') : '';
  const rawErrno =
    typeof err === 'object' && err !== null && 'errno' in err ? Number((err as { errno?: unknown }).errno) : NaN;
  const envStatus = getMysqlEnvStatus();

  if (rawCode === 'ER_ACCESS_DENIED_ERROR' || rawCode === 'ER_DBACCESS_DENIED_ERROR' || rawErrno === 1045 || rawErrno === 1044) {
    const pwdHint = envStatus.MYSQL_PASSWORD === 'missing' ? ' (MYSQL_PASSWORD is missing)' : '';
    return {
      errorCode: 'ER_ACCESS_DENIED_ERROR',
      message: `MySQL authentication failed${pwdHint}`,
    };
  }

  if (rawCode === 'ER_BAD_DB_ERROR' || rawErrno === 1049) {
    return {
      errorCode: 'ER_BAD_DB_ERROR',
      message: 'MySQL database does not exist or cannot be selected (check MYSQL_DATABASE)',
    };
  }

  if (rawCode === 'ECONNREFUSED') {
    return {
      errorCode: 'ECONNREFUSED',
      message: 'MySQL server refused connection (check MYSQL_HOST, MYSQL_PORT, or use 127.0.0.1 instead of localhost)',
    };
  }

  if (rawCode === 'ETIMEDOUT' || rawCode === 'ECONNRESET' || rawCode === 'PROTOCOL_CONNECTION_LOST') {
    return {
      errorCode: 'ETIMEDOUT',
      message: 'MySQL connection timed out (check MYSQL_HOST, MYSQL_PORT, and network access)',
    };
  }

  if (rawCode === 'ENOTFOUND' || rawCode === 'EAI_AGAIN') {
    return {
      errorCode: 'ENOTFOUND',
      message: 'MySQL hostname could not be resolved (check MYSQL_HOST)',
    };
  }

  return {
    errorCode: 'UNKNOWN_DATABASE_ERROR',
    message: rawCode
      ? `MySQL connection error (${rawCode})`
      : 'Unexpected MySQL connection error',
  };
}

type SqlParam = string | number | bigint | boolean | Date | Buffer | null;

function normalizeParams(params: unknown[]): SqlParam[] {
  return params.map((p) => (p === undefined ? null : p)) as SqlParam[];
}

export const db: DbClient = {
  async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
    const [rows] = await getPool().execute<RowDataPacket[]>(sql, normalizeParams(params));
    return rows as unknown as T[];
  },

  async queryOne<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T | undefined> {
    const [rows] = await getPool().execute<RowDataPacket[]>(sql, normalizeParams(params));
    return (rows as unknown as T[])[0];
  },

  async execute(sql: string, params: unknown[] = []): Promise<DbExecuteResult> {
    const [res] = await getPool().execute<ResultSetHeader>(sql, normalizeParams(params));
    return {
      insertId: Number(res.insertId || 0),
      affectedRows: Number(res.affectedRows || 0),
    };
  },
};

export async function withTransaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
  const conn: PoolConnection = await getPool().getConnection();
  const txClient: DbClient = {
    async query<R = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<R[]> {
      const [rows] = await conn.execute<RowDataPacket[]>(sql, normalizeParams(params));
      return rows as unknown as R[];
    },
    async queryOne<R = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<R | undefined> {
      const [rows] = await conn.execute<RowDataPacket[]>(sql, normalizeParams(params));
      return (rows as unknown as R[])[0];
    },
    async execute(sql: string, params: unknown[] = []): Promise<DbExecuteResult> {
      const [res] = await conn.execute<ResultSetHeader>(sql, normalizeParams(params));
      return {
        insertId: Number(res.insertId || 0),
        affectedRows: Number(res.affectedRows || 0),
      };
    },
  };

  try {
    await conn.beginTransaction();
    const result = await fn(txClient);
    await conn.commit();
    return result;
  } catch (err) {
    try {
      await conn.rollback();
    } catch {
      // ignore rollback failure
    }
    throw err;
  } finally {
    conn.release();
  }
}

export async function testMysqlConnection(): Promise<MysqlHealthCheckResult> {
  const envStatus = getMysqlEnvStatus();
  const missingRequired = (['MYSQL_DATABASE', 'MYSQL_USER'] as const).filter(
    (key) => envStatus[key] === 'missing'
  );

  if (missingRequired.length > 0) {
    const allMissing = (
      ['MYSQL_HOST', 'MYSQL_PORT', 'MYSQL_DATABASE', 'MYSQL_USER', 'MYSQL_PASSWORD'] as const
    ).filter((key) => envStatus[key] === 'missing');
    const legacyNames = getUnexpectedLegacyDbEnvNames();
    const legacyNote =
      legacyNames.length > 0
        ? `; found ${legacyNames.join(', ')} which are ignored by Node — configure MYSQL_* variables instead`
        : '';
    const msg = `Missing MySQL environment variable(s): ${allMissing.join(', ')}${legacyNote}`;
    lastDbError = msg;
    return {
      connected: false,
      errorCode: 'MISSING_ENV_VARIABLE',
      message: msg,
      error: msg,
    };
  }

  try {
    const conn = await getPool().getConnection();
    try {
      const [pingRows] = await conn.query<RowDataPacket[]>('SELECT 1 AS connection_test');
      const connectionTest = Number((pingRows[0] as { connection_test?: unknown } | undefined)?.connection_test ?? 1);

      const [metaRows] = await conn.query<RowDataPacket[]>(
        'SELECT DATABASE() AS selected_database, VERSION() AS version'
      );
      const meta = (metaRows[0] as { selected_database?: string | null; version?: string } | undefined) || {};
      const version = String(meta.version || 'MySQL');
      const selectedDatabase = meta.selected_database ? String(meta.selected_database) : null;

      let migrationStatus: MysqlMigrationStatusSummary = {
        initialized: false,
        latestVersion: null,
        appliedCount: 0,
        pendingCount: 0,
        failedCount: 0,
      };

      try {
        const [migTableRows] = await conn.query<RowDataPacket[]>(
          `SELECT COUNT(*) AS cnt
           FROM INFORMATION_SCHEMA.TABLES
           WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'schema_migrations'`
        );
        const hasMigrationsTable = Number((migTableRows[0] as { cnt?: unknown } | undefined)?.cnt || 0) > 0;
        if (hasMigrationsTable) {
          const [migRows] = await conn.query<RowDataPacket[]>(
            'SELECT version, status FROM schema_migrations ORDER BY id ASC'
          );
          const rows = migRows as Array<{ version?: string; status?: string }>;
          const applied = rows.filter((r) => r.status === 'applied');
          const pending = rows.filter((r) => r.status === 'pending');
          const failed = rows.filter((r) => r.status === 'failed');
          migrationStatus = {
            initialized: true,
            latestVersion: applied.length > 0 ? String(applied[applied.length - 1].version) : null,
            appliedCount: applied.length,
            pendingCount: pending.length,
            failedCount: failed.length,
          };
        }
      } catch {
        // Non-fatal: keep health endpoint resilient if schema_migrations is unreadable
      }

      lastDbError = null;
      return {
        connected: true,
        connectionTest,
        selectedDatabase,
        version,
        migrationStatus,
      };
    } finally {
      conn.release();
    }
  } catch (err) {
    const classified = classifyMysqlError(err);
    const sanitized = sanitizeDbError(err);
    lastDbError = `${classified.errorCode}: ${sanitized}`;
    return {
      connected: false,
      errorCode: classified.errorCode,
      message: classified.message,
      error: classified.message,
    };
  }
}

export async function closePool(): Promise<void> {
  if (poolInstance) {
    const current = poolInstance;
    poolInstance = null;
    dbInitialized = false;
    await current.end();
  }
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(':');
  if (!salt || !hash) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const hashBuf = Buffer.from(hash, 'hex');
  if (derived.length !== hashBuf.length) return false;
  return crypto.timingSafeEqual(derived, hashBuf);
}

export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void> | void
): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

export async function columnExists(table: string, col: string): Promise<boolean> {
  const row = await db.queryOne<{ cnt: number }>(
    `SELECT COUNT(*) AS cnt
     FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [table, col]
  );
  return Number(row?.cnt || 0) > 0;
}

export async function indexExists(table: string, indexName: string): Promise<boolean> {
  const row = await db.queryOne<{ cnt: number }>(
    `SELECT COUNT(*) AS cnt
     FROM INFORMATION_SCHEMA.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ?`,
    [table, indexName]
  );
  return Number(row?.cnt || 0) > 0;
}

export async function ensureColumn(table: string, col: string, definition: string): Promise<void> {
  if (!(await columnExists(table, col))) {
    await db.execute(`ALTER TABLE \`${table}\` ADD COLUMN \`${col}\` ${definition}`);
  }
}

export async function ensureIndex(table: string, indexName: string, columnsSql: string): Promise<void> {
  if (!(await indexExists(table, indexName))) {
    await db.execute(`CREATE INDEX \`${indexName}\` ON \`${table}\` (${columnsSql})`);
  }
}

export async function initializeSchema(): Promise<void> {
  const statements: string[] = [
    `CREATE TABLE IF NOT EXISTS user_roles (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      role_key VARCHAR(64) NOT NULL UNIQUE,
      display_name VARCHAR(120) NOT NULL,
      permissions_json TEXT NOT NULL,
      is_system TINYINT(1) NOT NULL DEFAULT 1,
      description VARCHAR(255) NOT NULL DEFAULT ''
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS users (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      email VARCHAR(191) NOT NULL UNIQUE,
      username VARCHAR(120) NOT NULL DEFAULT '',
      password_hash VARCHAR(255) NOT NULL,
      full_name VARCHAR(150) NOT NULL,
      role_id INT UNSIGNED NOT NULL,
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      last_login_at VARCHAR(40) NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      CONSTRAINT fk_users_role FOREIGN KEY (role_id) REFERENCES user_roles(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS trainers (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      user_id INT UNSIGNED NULL,
      trainer_code VARCHAR(40) NOT NULL UNIQUE,
      trainer_type VARCHAR(30) NOT NULL,
      full_name VARCHAR(150) NOT NULL,
      email VARCHAR(191) NOT NULL UNIQUE,
      phone VARCHAR(40) NOT NULL,
      specialization VARCHAR(255) NOT NULL,
      qualifications VARCHAR(255) NOT NULL DEFAULT '',
      experience_years DECIMAL(5,1) NOT NULL DEFAULT 0.0,
      skills TEXT NULL,
      joining_date VARCHAR(20) NOT NULL,
      bio TEXT NULL,
      address TEXT NULL,
      profile_photo VARCHAR(255) NOT NULL DEFAULT '',
      status VARCHAR(30) NOT NULL DEFAULT 'Active',
      deleted_at DATETIME NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      CONSTRAINT fk_trainers_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS mentors (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      user_id INT UNSIGNED NULL,
      mentor_code VARCHAR(40) NOT NULL UNIQUE,
      full_name VARCHAR(150) NOT NULL,
      email VARCHAR(191) NOT NULL UNIQUE,
      phone VARCHAR(40) NOT NULL,
      specialization VARCHAR(255) NOT NULL,
      qualifications VARCHAR(255) NOT NULL DEFAULT '',
      experience_years DECIMAL(5,1) NOT NULL DEFAULT 0.0,
      skills TEXT NULL,
      joining_date VARCHAR(20) NOT NULL,
      address TEXT NULL,
      profile_photo VARCHAR(255) NOT NULL DEFAULT '',
      bio TEXT NULL,
      status VARCHAR(30) NOT NULL DEFAULT 'Active',
      deleted_at DATETIME NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      CONSTRAINT fk_mentors_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS courses (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      course_code VARCHAR(40) NOT NULL UNIQUE,
      name VARCHAR(191) NOT NULL,
      short_label VARCHAR(80) NOT NULL,
      description TEXT NULL,
      duration_label VARCHAR(60) NOT NULL,
      duration_months INT UNSIGNED NOT NULL DEFAULT 6,
      course_type VARCHAR(80) NOT NULL DEFAULT 'Bootcamp',
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      deleted_at DATETIME NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS course_versions (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      course_id INT UNSIGNED NOT NULL,
      version_label VARCHAR(40) NOT NULL,
      effective_date VARCHAR(20) NOT NULL,
      changelog TEXT NULL,
      is_default TINYINT(1) NOT NULL DEFAULT 0,
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_course_version (course_id, version_label),
      CONSTRAINT fk_cv_course FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS course_modules (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      course_version_id INT UNSIGNED NOT NULL,
      sequence_no INT UNSIGNED NOT NULL,
      title VARCHAR(191) NOT NULL,
      description TEXT NULL,
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      CONSTRAINT fk_cm_version FOREIGN KEY (course_version_id) REFERENCES course_versions(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS course_topics (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      module_id INT UNSIGNED NOT NULL,
      topic_code VARCHAR(40) NOT NULL,
      sequence_no INT UNSIGNED NOT NULL,
      title VARCHAR(191) NOT NULL,
      description TEXT NULL,
      delivery_type VARCHAR(40) NOT NULL DEFAULT 'Theory & Practical',
      estimated_minutes INT UNSIGNED NOT NULL DEFAULT 90,
      learning_objectives TEXT NULL,
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      CONSTRAINT fk_ct_module FOREIGN KEY (module_id) REFERENCES course_modules(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS batches (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      batch_code VARCHAR(40) NOT NULL UNIQUE,
      batch_name VARCHAR(150) NOT NULL,
      course_id INT UNSIGNED NOT NULL,
      course_version_id INT UNSIGNED NOT NULL,
      description TEXT NULL,
      batch_type VARCHAR(60) NOT NULL DEFAULT 'Weekday',
      preferred_language VARCHAR(60) NOT NULL DEFAULT 'English',
      training_mode VARCHAR(30) NOT NULL DEFAULT 'Online',
      enrollment_start_date VARCHAR(20) NOT NULL,
      enrollment_closing_date VARCHAR(20) NOT NULL,
      max_capacity INT UNSIGNED NOT NULL DEFAULT 25,
      enrollment_status_override VARCHAR(40) NULL,
      enrollment_instructions TEXT NULL,
      orientation_date VARCHAR(20) NOT NULL,
      orientation_time VARCHAR(20) NOT NULL DEFAULT '10:00',
      class_start_date VARCHAR(20) NOT NULL,
      expected_completion_date VARCHAR(20) NOT NULL,
      actual_completion_date VARCHAR(20) NULL,
      class_days VARCHAR(80) NOT NULL DEFAULT 'Mon, Wed, Fri',
      start_time VARCHAR(20) NOT NULL DEFAULT '19:00',
      end_time VARCHAR(20) NOT NULL DEFAULT '21:00',
      session_duration_minutes INT UNSIGNED NOT NULL DEFAULT 120,
      time_zone VARCHAR(60) NOT NULL DEFAULT 'Asia/Kolkata',
      main_trainer_id INT UNSIGNED NOT NULL,
      co_trainer_id INT UNSIGNED NULL,
      mentor_id INT UNSIGNED NULL,
      batch_status VARCHAR(30) NOT NULL DEFAULT 'Upcoming',
      deleted_at DATETIME NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      CONSTRAINT fk_batch_course FOREIGN KEY (course_id) REFERENCES courses(id),
      CONSTRAINT fk_batch_version FOREIGN KEY (course_version_id) REFERENCES course_versions(id),
      CONSTRAINT fk_batch_main_trainer FOREIGN KEY (main_trainer_id) REFERENCES trainers(id),
      CONSTRAINT fk_batch_co_trainer FOREIGN KEY (co_trainer_id) REFERENCES trainers(id),
      CONSTRAINT fk_batch_mentor FOREIGN KEY (mentor_id) REFERENCES mentors(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS learners (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      user_id INT UNSIGNED NULL,
      student_id VARCHAR(40) NOT NULL UNIQUE,
      id_card_number VARCHAR(40) NULL UNIQUE,
      full_name VARCHAR(150) NOT NULL,
      email VARCHAR(191) NOT NULL UNIQUE,
      phone VARCHAR(40) NOT NULL UNIQUE,
      alt_phone VARCHAR(40) NOT NULL DEFAULT '',
      dob VARCHAR(20) NOT NULL DEFAULT '',
      address TEXT NULL,
      profile_photo VARCHAR(255) NOT NULL DEFAULT '',
      course_id INT UNSIGNED NOT NULL,
      current_batch_id INT UNSIGNED NULL,
      enrollment_date VARCHAR(20) NOT NULL,
      enrollment_status VARCHAR(60) NOT NULL DEFAULT 'Active',
      preferred_language VARCHAR(60) NOT NULL DEFAULT 'English',
      training_mode VARCHAR(30) NOT NULL DEFAULT 'Online',
      main_trainer_id INT UNSIGNED NULL,
      co_trainer_id INT UNSIGNED NULL,
      mentor_id INT UNSIGNED NULL,
      welcome_kit_status VARCHAR(30) NOT NULL DEFAULT 'Pending',
      welcome_kit_sent_date VARCHAR(30) NOT NULL DEFAULT '',
      welcome_kit_remarks TEXT NULL,
      cancellation_date VARCHAR(30) NOT NULL DEFAULT '',
      cancellation_reason TEXT NULL,
      internal_remarks TEXT NULL,
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      deleted_at DATETIME NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      CONSTRAINT fk_learner_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
      CONSTRAINT fk_learner_course FOREIGN KEY (course_id) REFERENCES courses(id),
      CONSTRAINT fk_learner_batch FOREIGN KEY (current_batch_id) REFERENCES batches(id) ON DELETE SET NULL,
      CONSTRAINT fk_learner_main_trainer FOREIGN KEY (main_trainer_id) REFERENCES trainers(id) ON DELETE SET NULL,
      CONSTRAINT fk_learner_co_trainer FOREIGN KEY (co_trainer_id) REFERENCES trainers(id) ON DELETE SET NULL,
      CONSTRAINT fk_learner_mentor FOREIGN KEY (mentor_id) REFERENCES mentors(id) ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS batch_students (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      batch_id INT UNSIGNED NOT NULL,
      learner_id INT UNSIGNED NOT NULL,
      assigned_at VARCHAR(40) NOT NULL,
      removed_at DATETIME NULL,
      transfer_reason TEXT NULL,
      is_current TINYINT(1) NOT NULL DEFAULT 1,
      status_in_batch VARCHAR(40) NOT NULL DEFAULT 'Enrolled',
      CONSTRAINT fk_bs_batch FOREIGN KEY (batch_id) REFERENCES batches(id),
      CONSTRAINT fk_bs_learner FOREIGN KEY (learner_id) REFERENCES learners(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS batch_staff_assignments (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      batch_id INT UNSIGNED NOT NULL,
      staff_role VARCHAR(30) NOT NULL,
      trainer_id INT UNSIGNED NULL,
      mentor_id INT UNSIGNED NULL,
      assigned_from VARCHAR(20) NOT NULL,
      assigned_to VARCHAR(20) NULL,
      is_current TINYINT(1) NOT NULL DEFAULT 1,
      notes TEXT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT fk_bsa_batch FOREIGN KEY (batch_id) REFERENCES batches(id),
      CONSTRAINT fk_bsa_trainer FOREIGN KEY (trainer_id) REFERENCES trainers(id),
      CONSTRAINT fk_bsa_mentor FOREIGN KEY (mentor_id) REFERENCES mentors(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS class_sessions (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      session_code VARCHAR(40) NOT NULL UNIQUE,
      batch_id INT UNSIGNED NOT NULL,
      course_id INT UNSIGNED NOT NULL,
      session_date VARCHAR(20) NOT NULL,
      start_time VARCHAR(20) NOT NULL,
      end_time VARCHAR(20) NOT NULL,
      main_trainer_id INT UNSIGNED NOT NULL,
      co_trainer_id INT UNSIGNED NULL,
      mentor_id INT UNSIGNED NULL,
      session_title VARCHAR(191) NOT NULL,
      session_status VARCHAR(30) NOT NULL DEFAULT 'Scheduled',
      session_notes TEXT NULL,
      homework TEXT NULL,
      next_session_plan TEXT NULL,
      attendance_submitted TINYINT(1) NOT NULL DEFAULT 0,
      attendance_submitted_at VARCHAR(40) NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      CONSTRAINT fk_cs_batch FOREIGN KEY (batch_id) REFERENCES batches(id),
      CONSTRAINT fk_cs_course FOREIGN KEY (course_id) REFERENCES courses(id),
      CONSTRAINT fk_cs_main_trainer FOREIGN KEY (main_trainer_id) REFERENCES trainers(id),
      CONSTRAINT fk_cs_co_trainer FOREIGN KEY (co_trainer_id) REFERENCES trainers(id),
      CONSTRAINT fk_cs_mentor FOREIGN KEY (mentor_id) REFERENCES mentors(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS session_staff (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      session_id INT UNSIGNED NOT NULL,
      staff_role VARCHAR(30) NOT NULL,
      trainer_id INT UNSIGNED NULL,
      mentor_id INT UNSIGNED NULL,
      attended TINYINT(1) NOT NULL DEFAULT 1,
      contribution_notes TEXT NULL,
      CONSTRAINT fk_ss_session FOREIGN KEY (session_id) REFERENCES class_sessions(id) ON DELETE CASCADE,
      CONSTRAINT fk_ss_trainer FOREIGN KEY (trainer_id) REFERENCES trainers(id),
      CONSTRAINT fk_ss_mentor FOREIGN KEY (mentor_id) REFERENCES mentors(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS session_topics (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      session_id INT UNSIGNED NOT NULL,
      topic_id INT UNSIGNED NOT NULL,
      coverage_status VARCHAR(40) NOT NULL DEFAULT 'Completed',
      taught_by_role VARCHAR(30) NOT NULL DEFAULT 'main_trainer',
      taught_by_trainer_id INT UNSIGNED NOT NULL,
      theory_completed TINYINT(1) NOT NULL DEFAULT 1,
      practical_completed TINYINT(1) NOT NULL DEFAULT 0,
      remarks TEXT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_session_topic (session_id, topic_id),
      CONSTRAINT fk_st_session FOREIGN KEY (session_id) REFERENCES class_sessions(id) ON DELETE CASCADE,
      CONSTRAINT fk_st_topic FOREIGN KEY (topic_id) REFERENCES course_topics(id),
      CONSTRAINT fk_st_trainer FOREIGN KEY (taught_by_trainer_id) REFERENCES trainers(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS attendance (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      session_id INT UNSIGNED NOT NULL,
      learner_id INT UNSIGNED NOT NULL,
      status VARCHAR(20) NOT NULL,
      check_in_time VARCHAR(20) NOT NULL DEFAULT '',
      check_out_time VARCHAR(20) NOT NULL DEFAULT '',
      remarks TEXT NULL,
      marked_by_user_id INT UNSIGNED NULL,
      updated_by_user_id INT UNSIGNED NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_session_learner (session_id, learner_id),
      CONSTRAINT fk_att_session FOREIGN KEY (session_id) REFERENCES class_sessions(id) ON DELETE CASCADE,
      CONSTRAINT fk_att_learner FOREIGN KEY (learner_id) REFERENCES learners(id),
      CONSTRAINT fk_att_marked FOREIGN KEY (marked_by_user_id) REFERENCES users(id) ON DELETE SET NULL,
      CONSTRAINT fk_att_updated FOREIGN KEY (updated_by_user_id) REFERENCES users(id) ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS student_topic_progress (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      learner_id INT UNSIGNED NOT NULL,
      batch_id INT UNSIGNED NOT NULL,
      topic_id INT UNSIGNED NOT NULL,
      status VARCHAR(40) NOT NULL DEFAULT 'Not Started',
      practical_status VARCHAR(30) NOT NULL DEFAULT 'Pending',
      trainer_remarks TEXT NULL,
      last_session_id INT UNSIGNED NULL,
      updated_by_user_id INT UNSIGNED NULL,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_learner_batch_topic (learner_id, batch_id, topic_id),
      CONSTRAINT fk_stp_learner FOREIGN KEY (learner_id) REFERENCES learners(id),
      CONSTRAINT fk_stp_batch FOREIGN KEY (batch_id) REFERENCES batches(id),
      CONSTRAINT fk_stp_topic FOREIGN KEY (topic_id) REFERENCES course_topics(id),
      CONSTRAINT fk_stp_session FOREIGN KEY (last_session_id) REFERENCES class_sessions(id) ON DELETE SET NULL,
      CONSTRAINT fk_stp_user FOREIGN KEY (updated_by_user_id) REFERENCES users(id) ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS student_missed_topics (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      learner_id INT UNSIGNED NOT NULL,
      batch_id INT UNSIGNED NOT NULL,
      session_id INT UNSIGNED NOT NULL,
      topic_id INT UNSIGNED NOT NULL,
      missed_reason VARCHAR(40) NOT NULL DEFAULT 'Absent',
      revision_status VARCHAR(40) NOT NULL DEFAULT 'Pending',
      follow_up_date VARCHAR(20) NOT NULL DEFAULT '',
      remarks TEXT NULL,
      identified_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      cleared_at DATETIME NULL,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      CONSTRAINT fk_smt_learner FOREIGN KEY (learner_id) REFERENCES learners(id),
      CONSTRAINT fk_smt_batch FOREIGN KEY (batch_id) REFERENCES batches(id),
      CONSTRAINT fk_smt_session FOREIGN KEY (session_id) REFERENCES class_sessions(id),
      CONSTRAINT fk_smt_topic FOREIGN KEY (topic_id) REFERENCES course_topics(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS assignments (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      batch_id INT UNSIGNED NOT NULL,
      course_id INT UNSIGNED NOT NULL,
      learner_id INT UNSIGNED NULL,
      title VARCHAR(191) NOT NULL,
      description TEXT NULL,
      due_date VARCHAR(20) NOT NULL,
      max_marks INT UNSIGNED NOT NULL DEFAULT 100,
      attachment_path VARCHAR(255) NOT NULL DEFAULT '',
      created_by_user_id INT UNSIGNED NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      CONSTRAINT fk_asg_batch FOREIGN KEY (batch_id) REFERENCES batches(id),
      CONSTRAINT fk_asg_course FOREIGN KEY (course_id) REFERENCES courses(id),
      CONSTRAINT fk_asg_learner FOREIGN KEY (learner_id) REFERENCES learners(id) ON DELETE SET NULL,
      CONSTRAINT fk_asg_user FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS assignment_submissions (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      assignment_id INT UNSIGNED NOT NULL,
      learner_id INT UNSIGNED NOT NULL,
      submission_text TEXT NULL,
      attachment_path VARCHAR(255) NOT NULL DEFAULT '',
      submitted_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      marks_obtained INT NULL,
      feedback TEXT NULL,
      review_status VARCHAR(30) NOT NULL DEFAULT 'Submitted',
      reviewed_by_user_id INT UNSIGNED NULL,
      reviewed_at DATETIME NULL,
      UNIQUE KEY uq_asg_learner (assignment_id, learner_id),
      CONSTRAINT fk_sub_asg FOREIGN KEY (assignment_id) REFERENCES assignments(id) ON DELETE CASCADE,
      CONSTRAINT fk_sub_learner FOREIGN KEY (learner_id) REFERENCES learners(id),
      CONSTRAINT fk_sub_user FOREIGN KEY (reviewed_by_user_id) REFERENCES users(id) ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS assessments (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      batch_id INT UNSIGNED NOT NULL,
      course_id INT UNSIGNED NOT NULL,
      title VARCHAR(191) NOT NULL,
      assessment_type VARCHAR(40) NOT NULL DEFAULT 'Theory',
      assessment_date VARCHAR(20) NOT NULL,
      max_marks INT UNSIGNED NOT NULL DEFAULT 100,
      description TEXT NULL,
      created_by_user_id INT UNSIGNED NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT fk_asm_batch FOREIGN KEY (batch_id) REFERENCES batches(id),
      CONSTRAINT fk_asm_course FOREIGN KEY (course_id) REFERENCES courses(id),
      CONSTRAINT fk_asm_user FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS assessment_results (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      assessment_id INT UNSIGNED NOT NULL,
      learner_id INT UNSIGNED NOT NULL,
      marks_obtained DECIMAL(7,2) NOT NULL DEFAULT 0.00,
      grade_label VARCHAR(20) NOT NULL DEFAULT '',
      remarks TEXT NULL,
      evaluated_by_user_id INT UNSIGNED NULL,
      evaluated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_asm_learner (assessment_id, learner_id),
      CONSTRAINT fk_ar_asm FOREIGN KEY (assessment_id) REFERENCES assessments(id) ON DELETE CASCADE,
      CONSTRAINT fk_ar_learner FOREIGN KEY (learner_id) REFERENCES learners(id),
      CONSTRAINT fk_ar_user FOREIGN KEY (evaluated_by_user_id) REFERENCES users(id) ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS mentor_followups (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      learner_id INT UNSIGNED NOT NULL,
      mentor_id INT UNSIGNED NOT NULL,
      followup_date VARCHAR(20) NOT NULL,
      activity_type VARCHAR(50) NOT NULL DEFAULT '1-on-1',
      notes TEXT NOT NULL,
      action_items TEXT NULL,
      attention_resolved TINYINT(1) NOT NULL DEFAULT 0,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT fk_mf_learner FOREIGN KEY (learner_id) REFERENCES learners(id),
      CONSTRAINT fk_mf_mentor FOREIGN KEY (mentor_id) REFERENCES mentors(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS study_materials (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      course_id INT UNSIGNED NOT NULL,
      batch_id INT UNSIGNED NULL,
      topic_id INT UNSIGNED NULL,
      title VARCHAR(191) NOT NULL,
      description TEXT NULL,
      material_type VARCHAR(40) NOT NULL DEFAULT 'PDF',
      file_path_or_url VARCHAR(500) NOT NULL,
      uploaded_by_user_id INT UNSIGNED NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT fk_sm_course FOREIGN KEY (course_id) REFERENCES courses(id),
      CONSTRAINT fk_sm_batch FOREIGN KEY (batch_id) REFERENCES batches(id) ON DELETE SET NULL,
      CONSTRAINT fk_sm_topic FOREIGN KEY (topic_id) REFERENCES course_topics(id) ON DELETE SET NULL,
      CONSTRAINT fk_sm_user FOREIGN KEY (uploaded_by_user_id) REFERENCES users(id) ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS notifications (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      user_id INT UNSIGNED NULL,
      target_role VARCHAR(50) NULL,
      category VARCHAR(60) NOT NULL,
      title VARCHAR(191) NOT NULL,
      message TEXT NOT NULL,
      link_view VARCHAR(80) NOT NULL DEFAULT '',
      is_read TINYINT(1) NOT NULL DEFAULT 0,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT fk_notif_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS audit_logs (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      user_id INT UNSIGNED NULL,
      action VARCHAR(80) NOT NULL,
      entity_type VARCHAR(80) NOT NULL,
      entity_id INT NULL,
      old_value_json LONGTEXT NULL,
      new_value_json LONGTEXT NULL,
      ip_address VARCHAR(64) NOT NULL DEFAULT '',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT fk_audit_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS application_settings (
      setting_key VARCHAR(120) PRIMARY KEY,
      setting_value_json LONGTEXT NOT NULL,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS learner_documents (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      learner_id INT UNSIGNED NOT NULL,
      doc_type VARCHAR(60) NOT NULL,
      file_name VARCHAR(255) NOT NULL,
      file_path VARCHAR(255) NOT NULL,
      uploaded_by_user_id INT UNSIGNED NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT fk_ld_learner FOREIGN KEY (learner_id) REFERENCES learners(id) ON DELETE CASCADE,
      CONSTRAINT fk_ld_user FOREIGN KEY (uploaded_by_user_id) REFERENCES users(id) ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS learner_remarks (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      learner_id INT UNSIGNED NOT NULL,
      author_user_id INT UNSIGNED NULL,
      author_role VARCHAR(80) NOT NULL,
      remark_text TEXT NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT fk_lr_learner FOREIGN KEY (learner_id) REFERENCES learners(id) ON DELETE CASCADE,
      CONSTRAINT fk_lr_user FOREIGN KEY (author_user_id) REFERENCES users(id) ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS permissions (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      module_key VARCHAR(60) NOT NULL,
      action_key VARCHAR(60) NOT NULL,
      label VARCHAR(120) NOT NULL,
      UNIQUE KEY uq_perm_mod_act (module_key, action_key)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS role_permissions (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      role_id INT UNSIGNED NOT NULL,
      module_key VARCHAR(60) NOT NULL,
      can_view TINYINT(1) NOT NULL DEFAULT 0,
      can_create TINYINT(1) NOT NULL DEFAULT 0,
      can_edit TINYINT(1) NOT NULL DEFAULT 0,
      can_delete TINYINT(1) NOT NULL DEFAULT 0,
      can_export TINYINT(1) NOT NULL DEFAULT 0,
      can_manage_assignments TINYINT(1) NOT NULL DEFAULT 0,
      data_scope VARCHAR(20) NOT NULL DEFAULT 'none',
      UNIQUE KEY uq_rp_role_mod (role_id, module_key),
      CONSTRAINT fk_rp_role FOREIGN KEY (role_id) REFERENCES user_roles(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS user_permissions (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      user_id INT UNSIGNED NOT NULL,
      module_key VARCHAR(60) NOT NULL,
      can_view TINYINT(1) NOT NULL DEFAULT 0,
      can_create TINYINT(1) NOT NULL DEFAULT 0,
      can_edit TINYINT(1) NOT NULL DEFAULT 0,
      can_delete TINYINT(1) NOT NULL DEFAULT 0,
      can_export TINYINT(1) NOT NULL DEFAULT 0,
      can_manage_assignments TINYINT(1) NOT NULL DEFAULT 0,
      data_scope VARCHAR(20) NOT NULL DEFAULT 'none',
      UNIQUE KEY uq_up_user_mod (user_id, module_key),
      CONSTRAINT fk_up_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS sidebar_items (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      item_key VARCHAR(60) NOT NULL UNIQUE,
      label VARCHAR(80) NOT NULL,
      group_name VARCHAR(30) NOT NULL DEFAULT 'MAIN',
      view_key VARCHAR(60) NOT NULL,
      module_key VARCHAR(60) NOT NULL,
      icon_name VARCHAR(60) NOT NULL DEFAULT 'LayoutDashboard',
      sort_order INT NOT NULL DEFAULT 1,
      is_enabled TINYINT(1) NOT NULL DEFAULT 1,
      visible_roles_json TEXT NOT NULL,
      is_default TINYINT(1) NOT NULL DEFAULT 1
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS schema_migrations (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      version VARCHAR(60) NOT NULL UNIQUE,
      description VARCHAR(255) NOT NULL,
      checksum VARCHAR(120) NOT NULL,
      batch_no INT NOT NULL DEFAULT 1,
      is_destructive TINYINT(1) NOT NULL DEFAULT 0,
      reversible TINYINT(1) NOT NULL DEFAULT 0,
      status VARCHAR(30) NOT NULL DEFAULT 'applied',
      error_message TEXT NULL,
      applied_by VARCHAR(150) NOT NULL DEFAULT 'system',
      applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      rolled_back_at DATETIME NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS backup_snapshots (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      filename VARCHAR(191) NOT NULL UNIQUE,
      backup_type VARCHAR(40) NOT NULL DEFAULT 'manual',
      schema_version VARCHAR(60) NOT NULL,
      size_bytes BIGINT UNSIGNED NOT NULL DEFAULT 0,
      record_summary_json LONGTEXT NOT NULL,
      created_by VARCHAR(150) NOT NULL DEFAULT 'admin',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  ];

  for (const stmt of statements) {
    await db.execute(stmt);
  }

  // Safe idempotent column additions for upgrades from older schemas
  await ensureColumn('user_roles', 'is_system', 'TINYINT(1) NOT NULL DEFAULT 1');
  await ensureColumn('user_roles', 'description', "VARCHAR(255) NOT NULL DEFAULT ''");
  await ensureColumn('users', 'username', "VARCHAR(120) NOT NULL DEFAULT ''");

  await ensureColumn('trainers', 'qualifications', "VARCHAR(255) NOT NULL DEFAULT ''");
  await ensureColumn('trainers', 'skills', 'TEXT NULL');
  await ensureColumn('trainers', 'address', 'TEXT NULL');
  await ensureColumn('trainers', 'profile_photo', "VARCHAR(255) NOT NULL DEFAULT ''");
  await ensureColumn('trainers', 'deleted_at', 'DATETIME NULL');

  await ensureColumn('mentors', 'qualifications', "VARCHAR(255) NOT NULL DEFAULT ''");
  await ensureColumn('mentors', 'skills', 'TEXT NULL');
  await ensureColumn('mentors', 'address', 'TEXT NULL');
  await ensureColumn('mentors', 'profile_photo', "VARCHAR(255) NOT NULL DEFAULT ''");
  await ensureColumn('mentors', 'bio', 'TEXT NULL');
  await ensureColumn('mentors', 'deleted_at', 'DATETIME NULL');

  await ensureColumn('courses', 'deleted_at', 'DATETIME NULL');
  await ensureColumn('batches', 'deleted_at', 'DATETIME NULL');
  await ensureColumn('learners', 'deleted_at', 'DATETIME NULL');

  // Safe MySQL 8.0 + MariaDB compatible index creation via INFORMATION_SCHEMA checks
  await ensureIndex('learners', 'idx_learners_search', 'full_name, email, student_id, phone');
  await ensureIndex('learners', 'idx_learners_batch', 'current_batch_id');
  await ensureIndex('batches', 'idx_batches_status', 'batch_status, preferred_language, course_id');
  await ensureIndex('batches', 'idx_batches_trainers', 'main_trainer_id, co_trainer_id, deleted_at');
  await ensureIndex('class_sessions', 'idx_sessions_batch_date', 'batch_id, session_date');
  await ensureIndex('class_sessions', 'idx_sessions_status', 'session_status, session_date');
  await ensureIndex('session_topics', 'idx_session_topics_session', 'session_id, topic_id');
  await ensureIndex('attendance', 'idx_attendance_learner', 'learner_id');
  await ensureIndex('student_missed_topics', 'idx_missed_topics_learner', 'learner_id, revision_status');
}
