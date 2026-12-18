import Database from 'better-sqlite3';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

const DATA_DIR = path.resolve(process.cwd(), 'storage');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'codilearn.sqlite');
export const db = new Database(DB_PATH);

db.pragma('journal_mode = WAL');
db.pragma('busy_timeout = 5000');
db.pragma('foreign_keys = ON');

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

export function initializeSchema(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS user_roles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      role_key TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      permissions_json TEXT NOT NULL DEFAULT '[]'
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      full_name TEXT NOT NULL,
      role_id INTEGER NOT NULL REFERENCES user_roles(id),
      is_active INTEGER NOT NULL DEFAULT 1,
      last_login_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS trainers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id),
      trainer_code TEXT NOT NULL UNIQUE,
      trainer_type TEXT NOT NULL CHECK (trainer_type IN ('main_trainer', 'co_trainer')),
      full_name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      phone TEXT NOT NULL,
      specialization TEXT NOT NULL,
      experience_years REAL NOT NULL DEFAULT 0,
      joining_date TEXT NOT NULL,
      bio TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Inactive', 'On Leave')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS mentors (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id),
      mentor_code TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      phone TEXT NOT NULL,
      specialization TEXT NOT NULL,
      experience_years REAL NOT NULL DEFAULT 0,
      joining_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Inactive', 'On Leave')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS courses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      course_code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      short_label TEXT NOT NULL,
      description TEXT DEFAULT '',
      duration_label TEXT NOT NULL,
      duration_months INTEGER NOT NULL DEFAULT 6,
      course_type TEXT NOT NULL DEFAULT 'Bootcamp',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS course_versions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      version_label TEXT NOT NULL,
      effective_date TEXT NOT NULL,
      changelog TEXT DEFAULT '',
      is_default INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(course_id, version_label)
    );

    CREATE TABLE IF NOT EXISTS course_modules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      course_version_id INTEGER NOT NULL REFERENCES course_versions(id) ON DELETE CASCADE,
      sequence_no INTEGER NOT NULL,
      title TEXT NOT NULL,
      description TEXT DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS course_topics (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      module_id INTEGER NOT NULL REFERENCES course_modules(id) ON DELETE CASCADE,
      topic_code TEXT NOT NULL,
      sequence_no INTEGER NOT NULL,
      title TEXT NOT NULL,
      description TEXT DEFAULT '',
      delivery_type TEXT NOT NULL DEFAULT 'Theory & Practical' CHECK (delivery_type IN ('Theory', 'Practical', 'Theory & Practical')),
      estimated_minutes INTEGER NOT NULL DEFAULT 90,
      learning_objectives TEXT DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS batches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      batch_code TEXT NOT NULL UNIQUE,
      batch_name TEXT NOT NULL,
      course_id INTEGER NOT NULL REFERENCES courses(id),
      course_version_id INTEGER NOT NULL REFERENCES course_versions(id),
      description TEXT DEFAULT '',
      batch_type TEXT NOT NULL DEFAULT 'Weekday',
      preferred_language TEXT NOT NULL DEFAULT 'English',
      training_mode TEXT NOT NULL DEFAULT 'Online' CHECK (training_mode IN ('Online', 'Offline', 'Hybrid')),
      enrollment_start_date TEXT NOT NULL,
      enrollment_closing_date TEXT NOT NULL,
      max_capacity INTEGER NOT NULL DEFAULT 25,
      enrollment_status_override TEXT,
      enrollment_instructions TEXT DEFAULT '',
      orientation_date TEXT NOT NULL,
      orientation_time TEXT NOT NULL DEFAULT '10:00',
      class_start_date TEXT NOT NULL,
      expected_completion_date TEXT NOT NULL,
      actual_completion_date TEXT,
      class_days TEXT NOT NULL DEFAULT 'Mon, Wed, Fri',
      start_time TEXT NOT NULL DEFAULT '19:00',
      end_time TEXT NOT NULL DEFAULT '21:00',
      session_duration_minutes INTEGER NOT NULL DEFAULT 120,
      time_zone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
      main_trainer_id INTEGER NOT NULL REFERENCES trainers(id),
      co_trainer_id INTEGER REFERENCES trainers(id),
      mentor_id INTEGER REFERENCES mentors(id),
      batch_status TEXT NOT NULL DEFAULT 'Upcoming' CHECK (batch_status IN ('Upcoming', 'Active', 'Paused', 'Completed', 'Cancelled')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS learners (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id),
      student_id TEXT NOT NULL UNIQUE,
      id_card_number TEXT UNIQUE,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      phone TEXT NOT NULL UNIQUE,
      alt_phone TEXT DEFAULT '',
      dob TEXT DEFAULT '',
      address TEXT DEFAULT '',
      profile_photo TEXT DEFAULT '',
      course_id INTEGER NOT NULL REFERENCES courses(id),
      current_batch_id INTEGER REFERENCES batches(id),
      enrollment_date TEXT NOT NULL,
      enrollment_status TEXT NOT NULL DEFAULT 'Active',
      preferred_language TEXT NOT NULL DEFAULT 'English',
      training_mode TEXT NOT NULL DEFAULT 'Online',
      main_trainer_id INTEGER REFERENCES trainers(id),
      co_trainer_id INTEGER REFERENCES trainers(id),
      mentor_id INTEGER REFERENCES mentors(id),
      welcome_kit_status TEXT NOT NULL DEFAULT 'Pending' CHECK (welcome_kit_status IN ('Not Required', 'Pending', 'Prepared', 'Sent', 'Delivered')),
      welcome_kit_sent_date TEXT DEFAULT '',
      welcome_kit_remarks TEXT DEFAULT '',
      cancellation_date TEXT DEFAULT '',
      cancellation_reason TEXT DEFAULT '',
      internal_remarks TEXT DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS batch_students (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      batch_id INTEGER NOT NULL REFERENCES batches(id),
      learner_id INTEGER NOT NULL REFERENCES learners(id),
      assigned_at TEXT NOT NULL DEFAULT (datetime('now')),
      removed_at TEXT,
      transfer_reason TEXT DEFAULT '',
      is_current INTEGER NOT NULL DEFAULT 1,
      status_in_batch TEXT NOT NULL DEFAULT 'Enrolled' CHECK (status_in_batch IN ('Enrolled', 'Transferred', 'Completed', 'Cancelled'))
    );

    CREATE TABLE IF NOT EXISTS batch_staff_assignments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      batch_id INTEGER NOT NULL REFERENCES batches(id),
      staff_role TEXT NOT NULL CHECK (staff_role IN ('main_trainer', 'co_trainer', 'mentor')),
      trainer_id INTEGER REFERENCES trainers(id),
      mentor_id INTEGER REFERENCES mentors(id),
      assigned_from TEXT NOT NULL DEFAULT (date('now')),
      assigned_to TEXT,
      is_current INTEGER NOT NULL DEFAULT 1,
      notes TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS class_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_code TEXT NOT NULL UNIQUE,
      batch_id INTEGER NOT NULL REFERENCES batches(id),
      course_id INTEGER NOT NULL REFERENCES courses(id),
      session_date TEXT NOT NULL,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      main_trainer_id INTEGER NOT NULL REFERENCES trainers(id),
      co_trainer_id INTEGER REFERENCES trainers(id),
      mentor_id INTEGER REFERENCES mentors(id),
      session_title TEXT NOT NULL,
      session_status TEXT NOT NULL DEFAULT 'Scheduled' CHECK (session_status IN ('Scheduled', 'In Progress', 'Completed', 'Cancelled', 'Rescheduled', 'Not Conducted')),
      session_notes TEXT DEFAULT '',
      homework TEXT DEFAULT '',
      next_session_plan TEXT DEFAULT '',
      attendance_submitted INTEGER NOT NULL DEFAULT 0,
      attendance_submitted_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS session_staff (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id INTEGER NOT NULL REFERENCES class_sessions(id) ON DELETE CASCADE,
      staff_role TEXT NOT NULL CHECK (staff_role IN ('main_trainer', 'co_trainer', 'mentor')),
      trainer_id INTEGER REFERENCES trainers(id),
      mentor_id INTEGER REFERENCES mentors(id),
      attended INTEGER NOT NULL DEFAULT 1,
      contribution_notes TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS session_topics (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id INTEGER NOT NULL REFERENCES class_sessions(id) ON DELETE CASCADE,
      topic_id INTEGER NOT NULL REFERENCES course_topics(id),
      coverage_status TEXT NOT NULL DEFAULT 'Completed' CHECK (coverage_status IN ('Completed', 'Partially Completed', 'Practical Pending', 'Continued Next Session')),
      taught_by_role TEXT NOT NULL DEFAULT 'main_trainer' CHECK (taught_by_role IN ('main_trainer', 'co_trainer')),
      taught_by_trainer_id INTEGER NOT NULL REFERENCES trainers(id),
      theory_completed INTEGER NOT NULL DEFAULT 1,
      practical_completed INTEGER NOT NULL DEFAULT 0,
      remarks TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(session_id, topic_id)
    );

    CREATE TABLE IF NOT EXISTS attendance (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id INTEGER NOT NULL REFERENCES class_sessions(id) ON DELETE CASCADE,
      learner_id INTEGER NOT NULL REFERENCES learners(id),
      status TEXT NOT NULL CHECK (status IN ('Present', 'Absent', 'Late', 'Excused')),
      check_in_time TEXT DEFAULT '',
      check_out_time TEXT DEFAULT '',
      remarks TEXT DEFAULT '',
      marked_by_user_id INTEGER REFERENCES users(id),
      updated_by_user_id INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(session_id, learner_id)
    );

    CREATE TABLE IF NOT EXISTS student_topic_progress (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      learner_id INTEGER NOT NULL REFERENCES learners(id),
      batch_id INTEGER NOT NULL REFERENCES batches(id),
      topic_id INTEGER NOT NULL REFERENCES course_topics(id),
      status TEXT NOT NULL DEFAULT 'Not Started' CHECK (status IN ('Not Started', 'Attended / Not Evaluated', 'In Progress', 'Completed', 'Revision Required', 'Practical Pending', 'Missed Session')),
      practical_status TEXT NOT NULL DEFAULT 'Pending' CHECK (practical_status IN ('Pending', 'In Progress', 'Completed', 'N/A')),
      trainer_remarks TEXT DEFAULT '',
      last_session_id INTEGER REFERENCES class_sessions(id),
      updated_by_user_id INTEGER REFERENCES users(id),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(learner_id, batch_id, topic_id)
    );

    CREATE TABLE IF NOT EXISTS student_missed_topics (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      learner_id INTEGER NOT NULL REFERENCES learners(id),
      batch_id INTEGER NOT NULL REFERENCES batches(id),
      session_id INTEGER NOT NULL REFERENCES class_sessions(id),
      topic_id INTEGER NOT NULL REFERENCES course_topics(id),
      missed_reason TEXT NOT NULL DEFAULT 'Absent' CHECK (missed_reason IN ('Absent', 'Late Arrival')),
      revision_status TEXT NOT NULL DEFAULT 'Pending' CHECK (revision_status IN ('Pending', 'Revision Scheduled', 'Revision Completed', 'Cleared')),
      follow_up_date TEXT DEFAULT '',
      remarks TEXT DEFAULT '',
      identified_at TEXT NOT NULL DEFAULT (datetime('now')),
      cleared_at TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_pending_missed_topic
      ON student_missed_topics(learner_id, topic_id)
      WHERE revision_status IN ('Pending', 'Revision Scheduled');

    CREATE TABLE IF NOT EXISTS assignments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      batch_id INTEGER NOT NULL REFERENCES batches(id),
      course_id INTEGER NOT NULL REFERENCES courses(id),
      learner_id INTEGER REFERENCES learners(id),
      title TEXT NOT NULL,
      description TEXT DEFAULT '',
      due_date TEXT NOT NULL,
      max_marks INTEGER NOT NULL DEFAULT 100,
      attachment_path TEXT DEFAULT '',
      created_by_user_id INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS assignment_submissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      assignment_id INTEGER NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
      learner_id INTEGER NOT NULL REFERENCES learners(id),
      submission_text TEXT DEFAULT '',
      attachment_path TEXT DEFAULT '',
      submitted_at TEXT NOT NULL DEFAULT (datetime('now')),
      marks_obtained INTEGER,
      feedback TEXT DEFAULT '',
      review_status TEXT NOT NULL DEFAULT 'Submitted' CHECK (review_status IN ('Submitted', 'Accepted', 'Resubmit', 'Graded')),
      reviewed_by_user_id INTEGER REFERENCES users(id),
      reviewed_at TEXT,
      UNIQUE(assignment_id, learner_id)
    );

    CREATE TABLE IF NOT EXISTS assessments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      batch_id INTEGER NOT NULL REFERENCES batches(id),
      course_id INTEGER NOT NULL REFERENCES courses(id),
      title TEXT NOT NULL,
      assessment_type TEXT NOT NULL DEFAULT 'Theory' CHECK (assessment_type IN ('Theory', 'Practical', 'Lab', 'Project')),
      assessment_date TEXT NOT NULL,
      max_marks INTEGER NOT NULL DEFAULT 100,
      description TEXT DEFAULT '',
      created_by_user_id INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS assessment_results (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      assessment_id INTEGER NOT NULL REFERENCES assessments(id) ON DELETE CASCADE,
      learner_id INTEGER NOT NULL REFERENCES learners(id),
      marks_obtained REAL NOT NULL DEFAULT 0,
      grade_label TEXT DEFAULT '',
      remarks TEXT DEFAULT '',
      evaluated_by_user_id INTEGER REFERENCES users(id),
      evaluated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(assessment_id, learner_id)
    );

    CREATE TABLE IF NOT EXISTS mentor_followups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      learner_id INTEGER NOT NULL REFERENCES learners(id),
      mentor_id INTEGER NOT NULL REFERENCES mentors(id),
      followup_date TEXT NOT NULL,
      activity_type TEXT NOT NULL DEFAULT '1-on-1',
      notes TEXT NOT NULL,
      action_items TEXT DEFAULT '',
      attention_resolved INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS study_materials (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      course_id INTEGER NOT NULL REFERENCES courses(id),
      batch_id INTEGER REFERENCES batches(id),
      topic_id INTEGER REFERENCES course_topics(id),
      title TEXT NOT NULL,
      description TEXT DEFAULT '',
      material_type TEXT NOT NULL DEFAULT 'PDF',
      file_path_or_url TEXT NOT NULL,
      uploaded_by_user_id INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id),
      target_role TEXT,
      category TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      link_view TEXT DEFAULT '',
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id),
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id INTEGER,
      old_value_json TEXT,
      new_value_json TEXT,
      ip_address TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS application_settings (
      setting_key TEXT PRIMARY KEY,
      setting_value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS learner_documents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      learner_id INTEGER NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
      doc_type TEXT NOT NULL,
      file_name TEXT NOT NULL,
      file_path TEXT NOT NULL,
      uploaded_by_user_id INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS learner_remarks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      learner_id INTEGER NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
      author_user_id INTEGER REFERENCES users(id),
      author_role TEXT NOT NULL,
      remark_text TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_learners_search ON learners(full_name, email, student_id, phone);
    CREATE INDEX IF NOT EXISTS idx_learners_batch ON learners(current_batch_id);
    CREATE INDEX IF NOT EXISTS idx_batches_status ON batches(batch_status, preferred_language, course_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_batch_date ON class_sessions(batch_id, session_date);
    CREATE INDEX IF NOT EXISTS idx_sessions_status ON class_sessions(session_status, session_date);
    CREATE INDEX IF NOT EXISTS idx_session_topics_session ON session_topics(session_id, topic_id);
    CREATE INDEX IF NOT EXISTS idx_batches_trainers ON batches(main_trainer_id, co_trainer_id, deleted_at);
    CREATE INDEX IF NOT EXISTS idx_attendance_learner ON attendance(learner_id);
    CREATE INDEX IF NOT EXISTS idx_missed_topics_learner ON student_missed_topics(learner_id, revision_status);

    CREATE TABLE IF NOT EXISTS permissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      module_key TEXT NOT NULL,
      action_key TEXT NOT NULL,
      label TEXT NOT NULL,
      UNIQUE(module_key, action_key)
    );

    CREATE TABLE IF NOT EXISTS role_permissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      role_id INTEGER NOT NULL REFERENCES user_roles(id) ON DELETE CASCADE,
      module_key TEXT NOT NULL,
      can_view INTEGER NOT NULL DEFAULT 0,
      can_create INTEGER NOT NULL DEFAULT 0,
      can_edit INTEGER NOT NULL DEFAULT 0,
      can_delete INTEGER NOT NULL DEFAULT 0,
      can_export INTEGER NOT NULL DEFAULT 0,
      can_manage_assignments INTEGER NOT NULL DEFAULT 0,
      data_scope TEXT NOT NULL DEFAULT 'none' CHECK (data_scope IN ('full', 'assigned', 'own', 'none')),
      UNIQUE(role_id, module_key)
    );

    CREATE TABLE IF NOT EXISTS user_permissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      module_key TEXT NOT NULL,
      can_view INTEGER NOT NULL DEFAULT 0,
      can_create INTEGER NOT NULL DEFAULT 0,
      can_edit INTEGER NOT NULL DEFAULT 0,
      can_delete INTEGER NOT NULL DEFAULT 0,
      can_export INTEGER NOT NULL DEFAULT 0,
      can_manage_assignments INTEGER NOT NULL DEFAULT 0,
      data_scope TEXT NOT NULL DEFAULT 'none' CHECK (data_scope IN ('full', 'assigned', 'own', 'none')),
      UNIQUE(user_id, module_key)
    );

    CREATE TABLE IF NOT EXISTS sidebar_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      item_key TEXT NOT NULL UNIQUE,
      label TEXT NOT NULL,
      group_name TEXT NOT NULL DEFAULT 'MAIN',
      view_key TEXT NOT NULL,
      module_key TEXT NOT NULL,
      icon_name TEXT NOT NULL DEFAULT 'LayoutDashboard',
      sort_order INTEGER NOT NULL DEFAULT 1,
      is_enabled INTEGER NOT NULL DEFAULT 1,
      visible_roles_json TEXT NOT NULL DEFAULT '["admin"]',
      is_default INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS schema_migrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      version TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL,
      checksum TEXT NOT NULL,
      batch_no INTEGER NOT NULL DEFAULT 1,
      is_destructive INTEGER NOT NULL DEFAULT 0,
      reversible INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'applied' CHECK (status IN ('applied', 'failed', 'rolled_back')),
      error_message TEXT DEFAULT '',
      applied_by TEXT DEFAULT 'system',
      applied_at TEXT NOT NULL DEFAULT (datetime('now')),
      rolled_back_at TEXT
    );

    CREATE TABLE IF NOT EXISTS backup_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      filename TEXT NOT NULL UNIQUE,
      backup_type TEXT NOT NULL DEFAULT 'manual',
      schema_version TEXT NOT NULL,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      record_summary_json TEXT NOT NULL DEFAULT '{}',
      created_by TEXT DEFAULT 'admin',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  const ensureColumn = (table: string, col: string, def: string) => {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === col)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
    }
  };

  ensureColumn('user_roles', 'is_system', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('user_roles', 'description', "TEXT DEFAULT ''");
  ensureColumn('users', 'username', "TEXT DEFAULT ''");

  ensureColumn('trainers', 'qualifications', "TEXT DEFAULT ''");
  ensureColumn('trainers', 'skills', "TEXT DEFAULT ''");
  ensureColumn('trainers', 'address', "TEXT DEFAULT ''");
  ensureColumn('trainers', 'profile_photo', "TEXT DEFAULT ''");
  ensureColumn('trainers', 'deleted_at', 'TEXT');

  ensureColumn('mentors', 'qualifications', "TEXT DEFAULT ''");
  ensureColumn('mentors', 'skills', "TEXT DEFAULT ''");
  ensureColumn('mentors', 'address', "TEXT DEFAULT ''");
  ensureColumn('mentors', 'profile_photo', "TEXT DEFAULT ''");
  ensureColumn('mentors', 'bio', "TEXT DEFAULT ''");
  ensureColumn('mentors', 'deleted_at', 'TEXT');

  ensureColumn('courses', 'deleted_at', 'TEXT');
  ensureColumn('batches', 'deleted_at', 'TEXT');
  ensureColumn('learners', 'deleted_at', 'TEXT');
}

