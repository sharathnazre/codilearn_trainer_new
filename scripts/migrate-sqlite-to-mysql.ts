import '../server/env.ts';
import fs from 'fs';
import path from 'path';
import { closePool, db, initializeSchema, testMysqlConnection, withTransaction } from '../server/db.ts';
import { ensureRbacAndSidebarSeeded } from '../server/seed.ts';

const TABLE_IMPORT_ORDER = [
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
  'batch_staff_assignments',
  'class_sessions',
  'session_staff',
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
  'audit_logs',
  'application_settings',
  'learner_documents',
  'learner_remarks',
  'schema_migrations',
  'backup_snapshots',
] as const;

export async function importLegacyExportIfTargetEmpty(exportFilePath = path.resolve(process.cwd(), 'storage', 'legacy-sqlite-export.json')): Promise<{
  imported: boolean;
  counts: Record<string, { source: number; target: number }>;
}> {
  if (!fs.existsSync(exportFilePath)) {
    return { imported: false, counts: {} };
  }

  const existingRoles = await db.queryOne<{ c: number }>('SELECT COUNT(*) AS c FROM user_roles');
  if (Number(existingRoles?.c || 0) > 0) {
    return { imported: false, counts: {} };
  }

  const raw = fs.readFileSync(exportFilePath, 'utf8');
  const parsed = JSON.parse(raw) as { tables?: Record<string, Array<Record<string, unknown>>> };
  if (!parsed || typeof parsed !== 'object' || !parsed.tables) {
    throw new Error(`Invalid legacy export JSON at ${exportFilePath}`);
  }

  const counts: Record<string, { source: number; target: number }> = {};

  await withTransaction(async (tx) => {
    await tx.execute('SET FOREIGN_KEY_CHECKS = 0');
    try {
      for (const table of TABLE_IMPORT_ORDER) {
        const rows = parsed.tables![table];
        if (!Array.isArray(rows) || rows.length === 0) {
          counts[table] = { source: 0, target: 0 };
          continue;
        }

        const colRows = await tx.query<{ COLUMN_NAME: string }>(
          `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
           WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?`,
          [table]
        );
        const validCols = new Set(colRows.map((c) => c.COLUMN_NAME));
        const cols = Object.keys(rows[0]).filter((c) => validCols.has(c));
        if (cols.length === 0) {
          counts[table] = { source: rows.length, target: 0 };
          continue;
        }

        const quotedCols = cols.map((c) => `\`${c}\``).join(', ');
        const placeholders = cols.map(() => '?').join(', ');
        const sql = `INSERT IGNORE INTO \`${table}\` (${quotedCols}) VALUES (${placeholders})`;

        for (const row of rows) {
          const vals = cols.map((c) => {
            const val = row[c];
            if (val === undefined) return null;
            if (val === '' && ['last_login_at', 'removed_at', 'deleted_at', 'attendance_submitted_at', 'reviewed_at', 'cleared_at', 'rolled_back_at'].includes(c)) {
              return null;
            }
            return val;
          });
          await tx.execute(sql, vals);
        }

        const countRow = await tx.queryOne<{ c: number }>(`SELECT COUNT(*) AS c FROM \`${table}\``);
        counts[table] = { source: rows.length, target: Number(countRow?.c || 0) };
      }
    } finally {
      await tx.execute('SET FOREIGN_KEY_CHECKS = 1');
    }
  });

  return { imported: true, counts };
}

// CLI entrypoint when invoked directly: npx tsx scripts/migrate-sqlite-to-mysql.ts [path-to-json]
const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === path.resolve('scripts/migrate-sqlite-to-mysql.ts');
if (isDirectRun) {
  (async () => {
    const connCheck = await testMysqlConnection();
    if (!connCheck.connected) {
      console.error('MySQL connection failed:', connCheck.error);
      process.exit(1);
    }
    await initializeSchema();
    const customPath = process.argv[2] ? path.resolve(process.argv[2]) : undefined;
    const res = await importLegacyExportIfTargetEmpty(customPath);
    await ensureRbacAndSidebarSeeded();
    console.log('Legacy SQLite -> MySQL migration result:', JSON.stringify(res, null, 2));
    await closePool();
  })().catch(async (err) => {
    console.error('Migration failed:', err);
    await closePool();
    process.exit(1);
  });
}
