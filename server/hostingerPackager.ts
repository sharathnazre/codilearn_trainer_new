import JSZip from 'jszip';
import { installerServicePhpTemplate, pathsPhpTemplate } from './hostinger/installerTemplates.ts';
import { diagnosticsAndBackupServicePhpTemplate, migrationServicePhpTemplate } from './hostinger/systemServicesTemplates.ts';
import { gitignoreHostingerTemplate, installWizardPhpTemplate, systemViewsPhpTemplates } from './hostinger/wizardViewTemplates.ts';

export interface HostingerFileEntry {
  path: string;
  description: string;
  content: string;
}

export function buildHostingerPackageFiles(): HostingerFileEntry[] {
  const schemaSql = `-- codiLearn Training Management System - MySQL / MariaDB 8.0+ Schema
-- Target Hostinger Business Hosting (https://trainer.codilearn.com)
SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

CREATE TABLE IF NOT EXISTS user_roles (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  role_key VARCHAR(40) NOT NULL UNIQUE,
  display_name VARCHAR(80) NOT NULL,
  is_system TINYINT(1) NOT NULL DEFAULT 1,
  description VARCHAR(255) NULL,
  permissions_json JSON NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS users (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  email VARCHAR(190) NOT NULL UNIQUE,
  username VARCHAR(80) NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  full_name VARCHAR(150) NOT NULL,
  role_id INT UNSIGNED NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  last_login_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_users_role FOREIGN KEY (role_id) REFERENCES user_roles(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS permissions (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  module_key VARCHAR(60) NOT NULL,
  action_key VARCHAR(60) NOT NULL,
  label VARCHAR(120) NOT NULL,
  UNIQUE KEY uq_perm (module_key, action_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS role_permissions (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  role_id INT UNSIGNED NOT NULL,
  module_key VARCHAR(60) NOT NULL,
  can_view TINYINT(1) NOT NULL DEFAULT 0,
  can_create TINYINT(1) NOT NULL DEFAULT 0,
  can_edit TINYINT(1) NOT NULL DEFAULT 0,
  can_delete TINYINT(1) NOT NULL DEFAULT 0,
  can_export TINYINT(1) NOT NULL DEFAULT 0,
  can_manage_assignments TINYINT(1) NOT NULL DEFAULT 0,
  data_scope ENUM('full','assigned','own','none') NOT NULL DEFAULT 'none',
  UNIQUE KEY uq_role_mod (role_id, module_key),
  CONSTRAINT fk_rp_role FOREIGN KEY (role_id) REFERENCES user_roles(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS user_permissions (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  module_key VARCHAR(60) NOT NULL,
  can_view TINYINT(1) NOT NULL DEFAULT 0,
  can_create TINYINT(1) NOT NULL DEFAULT 0,
  can_edit TINYINT(1) NOT NULL DEFAULT 0,
  can_delete TINYINT(1) NOT NULL DEFAULT 0,
  can_export TINYINT(1) NOT NULL DEFAULT 0,
  can_manage_assignments TINYINT(1) NOT NULL DEFAULT 0,
  data_scope ENUM('full','assigned','own','none') NOT NULL DEFAULT 'assigned',
  UNIQUE KEY uq_user_mod (user_id, module_key),
  CONSTRAINT fk_up_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sidebar_items (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  item_key VARCHAR(60) NOT NULL UNIQUE,
  label VARCHAR(80) NOT NULL,
  group_name ENUM('MAIN','SETTINGS') NOT NULL DEFAULT 'MAIN',
  view_key VARCHAR(60) NOT NULL,
  module_key VARCHAR(60) NOT NULL,
  icon_name VARCHAR(60) NOT NULL,
  sort_order INT NOT NULL DEFAULT 1,
  is_enabled TINYINT(1) NOT NULL DEFAULT 1,
  visible_roles_json JSON NOT NULL,
  is_default TINYINT(1) NOT NULL DEFAULT 1
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS trainers (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NULL,
  trainer_code VARCHAR(40) NOT NULL UNIQUE,
  trainer_type ENUM('main_trainer', 'co_trainer') NOT NULL,
  full_name VARCHAR(150) NOT NULL,
  email VARCHAR(190) NOT NULL UNIQUE,
  phone VARCHAR(40) NOT NULL,
  specialization VARCHAR(255) NOT NULL,
  qualifications VARCHAR(255) NULL,
  experience_years DECIMAL(4,1) NOT NULL DEFAULT 0.0,
  skills TEXT NULL,
  joining_date DATE NOT NULL,
  bio TEXT NULL,
  address TEXT NULL,
  profile_photo VARCHAR(255) NULL,
  status ENUM('Active', 'Inactive', 'On Leave') NOT NULL DEFAULT 'Active',
  deleted_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_trainers_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS mentors (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NULL,
  mentor_code VARCHAR(40) NOT NULL UNIQUE,
  full_name VARCHAR(150) NOT NULL,
  email VARCHAR(190) NOT NULL UNIQUE,
  phone VARCHAR(40) NOT NULL,
  specialization VARCHAR(255) NOT NULL,
  qualifications VARCHAR(255) NULL,
  experience_years DECIMAL(4,1) NOT NULL DEFAULT 0.0,
  skills TEXT NULL,
  joining_date DATE NOT NULL,
  address TEXT NULL,
  profile_photo VARCHAR(255) NULL,
  status ENUM('Active', 'Inactive', 'On Leave') NOT NULL DEFAULT 'Active',
  deleted_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_mentors_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS courses (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  course_code VARCHAR(40) NOT NULL UNIQUE,
  name VARCHAR(190) NOT NULL,
  short_label VARCHAR(60) NOT NULL,
  description TEXT NULL,
  duration_label VARCHAR(60) NOT NULL,
  duration_months INT UNSIGNED NOT NULL DEFAULT 6,
  course_type VARCHAR(80) NOT NULL DEFAULT 'Bootcamp',
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  deleted_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS course_versions (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  course_id INT UNSIGNED NOT NULL,
  version_label VARCHAR(30) NOT NULL,
  effective_date DATE NOT NULL,
  changelog TEXT NULL,
  is_default TINYINT(1) NOT NULL DEFAULT 0,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_course_version (course_id, version_label),
  CONSTRAINT fk_cv_course FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS course_modules (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  course_version_id INT UNSIGNED NOT NULL,
  sequence_no INT UNSIGNED NOT NULL,
  title VARCHAR(190) NOT NULL,
  description TEXT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  CONSTRAINT fk_cm_version FOREIGN KEY (course_version_id) REFERENCES course_versions(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS course_topics (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  module_id INT UNSIGNED NOT NULL,
  topic_code VARCHAR(40) NOT NULL,
  sequence_no INT UNSIGNED NOT NULL,
  title VARCHAR(190) NOT NULL,
  description TEXT NULL,
  delivery_type ENUM('Theory', 'Practical', 'Theory & Practical') NOT NULL DEFAULT 'Theory & Practical',
  estimated_minutes INT UNSIGNED NOT NULL DEFAULT 90,
  learning_objectives TEXT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  CONSTRAINT fk_ct_module FOREIGN KEY (module_id) REFERENCES course_modules(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS batches (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  batch_code VARCHAR(40) NOT NULL UNIQUE,
  batch_name VARCHAR(150) NOT NULL,
  course_id INT UNSIGNED NOT NULL,
  course_version_id INT UNSIGNED NOT NULL,
  description TEXT NULL,
  batch_type VARCHAR(60) NOT NULL DEFAULT 'Weekday',
  preferred_language VARCHAR(60) NOT NULL DEFAULT 'English',
  training_mode ENUM('Online', 'Offline', 'Hybrid') NOT NULL DEFAULT 'Online',
  enrollment_start_date DATE NOT NULL,
  enrollment_closing_date DATE NOT NULL,
  max_capacity INT UNSIGNED NOT NULL DEFAULT 25,
  enrollment_status_override VARCHAR(40) NULL,
  enrollment_instructions TEXT NULL,
  orientation_date DATE NOT NULL,
  orientation_time VARCHAR(20) NOT NULL DEFAULT '10:00',
  class_start_date DATE NOT NULL,
  expected_completion_date DATE NOT NULL,
  actual_completion_date DATE NULL,
  class_days VARCHAR(80) NOT NULL DEFAULT 'Mon, Wed, Fri',
  start_time VARCHAR(20) NOT NULL DEFAULT '19:00',
  end_time VARCHAR(20) NOT NULL DEFAULT '21:00',
  session_duration_minutes INT UNSIGNED NOT NULL DEFAULT 120,
  time_zone VARCHAR(60) NOT NULL DEFAULT 'Asia/Kolkata',
  main_trainer_id INT UNSIGNED NOT NULL,
  co_trainer_id INT UNSIGNED NULL,
  mentor_id INT UNSIGNED NULL,
  batch_status ENUM('Upcoming', 'Active', 'Paused', 'Completed', 'Cancelled') NOT NULL DEFAULT 'Upcoming',
  deleted_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_batches_status (batch_status, preferred_language, course_id),
  INDEX idx_batches_trainers (main_trainer_id, co_trainer_id, mentor_id),
  CONSTRAINT fk_batch_course FOREIGN KEY (course_id) REFERENCES courses(id),
  CONSTRAINT fk_batch_version FOREIGN KEY (course_version_id) REFERENCES course_versions(id),
  CONSTRAINT fk_batch_main_trainer FOREIGN KEY (main_trainer_id) REFERENCES trainers(id),
  CONSTRAINT fk_batch_co_trainer FOREIGN KEY (co_trainer_id) REFERENCES trainers(id),
  CONSTRAINT fk_batch_mentor FOREIGN KEY (mentor_id) REFERENCES mentors(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS learners (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NULL,
  student_id VARCHAR(40) NOT NULL UNIQUE,
  id_card_number VARCHAR(40) NULL UNIQUE,
  full_name VARCHAR(150) NOT NULL,
  email VARCHAR(190) NOT NULL UNIQUE,
  phone VARCHAR(40) NOT NULL UNIQUE,
  alt_phone VARCHAR(40) NULL,
  dob DATE NULL,
  address TEXT NULL,
  profile_photo VARCHAR(255) NULL,
  course_id INT UNSIGNED NOT NULL,
  current_batch_id INT UNSIGNED NULL,
  enrollment_date DATE NOT NULL,
  enrollment_status VARCHAR(60) NOT NULL DEFAULT 'Active',
  preferred_language VARCHAR(60) NOT NULL DEFAULT 'English',
  training_mode VARCHAR(30) NOT NULL DEFAULT 'Online',
  main_trainer_id INT UNSIGNED NULL,
  co_trainer_id INT UNSIGNED NULL,
  mentor_id INT UNSIGNED NULL,
  welcome_kit_status ENUM('Not Required', 'Pending', 'Prepared', 'Sent', 'Delivered') NOT NULL DEFAULT 'Pending',
  welcome_kit_sent_date VARCHAR(30) NULL,
  welcome_kit_remarks TEXT NULL,
  cancellation_date VARCHAR(30) NULL,
  cancellation_reason TEXT NULL,
  internal_remarks TEXT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  deleted_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_learners_search (full_name, email, student_id, phone),
  INDEX idx_learners_batch (current_batch_id),
  CONSTRAINT fk_learner_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_learner_course FOREIGN KEY (course_id) REFERENCES courses(id),
  CONSTRAINT fk_learner_batch FOREIGN KEY (current_batch_id) REFERENCES batches(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS batch_students (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  batch_id INT UNSIGNED NOT NULL,
  learner_id INT UNSIGNED NOT NULL,
  assigned_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  removed_at DATETIME NULL,
  transfer_reason TEXT NULL,
  is_current TINYINT(1) NOT NULL DEFAULT 1,
  status_in_batch ENUM('Enrolled', 'Transferred', 'Completed', 'Cancelled') NOT NULL DEFAULT 'Enrolled',
  CONSTRAINT fk_bs_batch FOREIGN KEY (batch_id) REFERENCES batches(id),
  CONSTRAINT fk_bs_learner FOREIGN KEY (learner_id) REFERENCES learners(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS batch_staff_assignments (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  batch_id INT UNSIGNED NOT NULL,
  staff_role ENUM('main_trainer', 'co_trainer', 'mentor') NOT NULL,
  trainer_id INT UNSIGNED NULL,
  mentor_id INT UNSIGNED NULL,
  assigned_from DATE NOT NULL,
  assigned_to DATE NULL,
  is_current TINYINT(1) NOT NULL DEFAULT 1,
  notes TEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_bsa_batch FOREIGN KEY (batch_id) REFERENCES batches(id),
  CONSTRAINT fk_bsa_trainer FOREIGN KEY (trainer_id) REFERENCES trainers(id),
  CONSTRAINT fk_bsa_mentor FOREIGN KEY (mentor_id) REFERENCES mentors(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS class_sessions (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  session_code VARCHAR(40) NOT NULL UNIQUE,
  batch_id INT UNSIGNED NOT NULL,
  course_id INT UNSIGNED NOT NULL,
  session_date DATE NOT NULL,
  start_time VARCHAR(20) NOT NULL,
  end_time VARCHAR(20) NOT NULL,
  main_trainer_id INT UNSIGNED NOT NULL,
  co_trainer_id INT UNSIGNED NULL,
  mentor_id INT UNSIGNED NULL,
  session_title VARCHAR(190) NOT NULL,
  session_status ENUM('Scheduled', 'In Progress', 'Completed', 'Cancelled', 'Rescheduled', 'Not Conducted') NOT NULL DEFAULT 'Scheduled',
  session_notes TEXT NULL,
  homework TEXT NULL,
  next_session_plan TEXT NULL,
  attendance_submitted TINYINT(1) NOT NULL DEFAULT 0,
  attendance_submitted_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_sessions_batch_date (batch_id, session_date),
  INDEX idx_sessions_status (session_status, attendance_submitted),
  CONSTRAINT fk_cs_batch FOREIGN KEY (batch_id) REFERENCES batches(id),
  CONSTRAINT fk_cs_course FOREIGN KEY (course_id) REFERENCES courses(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS session_staff (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  session_id INT UNSIGNED NOT NULL,
  staff_role ENUM('main_trainer', 'co_trainer', 'mentor') NOT NULL,
  trainer_id INT UNSIGNED NULL,
  mentor_id INT UNSIGNED NULL,
  attended TINYINT(1) NOT NULL DEFAULT 1,
  contribution_notes TEXT NULL,
  CONSTRAINT fk_ss_session FOREIGN KEY (session_id) REFERENCES class_sessions(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS session_topics (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  session_id INT UNSIGNED NOT NULL,
  topic_id INT UNSIGNED NOT NULL,
  coverage_status ENUM('Completed', 'Partially Completed', 'Practical Pending', 'Continued Next Session') NOT NULL DEFAULT 'Completed',
  taught_by_role ENUM('main_trainer', 'co_trainer') NOT NULL DEFAULT 'main_trainer',
  taught_by_trainer_id INT UNSIGNED NOT NULL,
  theory_completed TINYINT(1) NOT NULL DEFAULT 1,
  practical_completed TINYINT(1) NOT NULL DEFAULT 0,
  remarks TEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_session_topic (session_id, topic_id),
  INDEX idx_session_topics_session (session_id),
  CONSTRAINT fk_st_session FOREIGN KEY (session_id) REFERENCES class_sessions(id) ON DELETE CASCADE,
  CONSTRAINT fk_st_topic FOREIGN KEY (topic_id) REFERENCES course_topics(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS attendance (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  session_id INT UNSIGNED NOT NULL,
  learner_id INT UNSIGNED NOT NULL,
  status ENUM('Present', 'Absent', 'Late', 'Excused') NOT NULL,
  check_in_time VARCHAR(20) NULL,
  check_out_time VARCHAR(20) NULL,
  remarks TEXT NULL,
  marked_by_user_id INT UNSIGNED NULL,
  updated_by_user_id INT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_attendance (session_id, learner_id),
  CONSTRAINT fk_att_session FOREIGN KEY (session_id) REFERENCES class_sessions(id) ON DELETE CASCADE,
  CONSTRAINT fk_att_learner FOREIGN KEY (learner_id) REFERENCES learners(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS student_topic_progress (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  learner_id INT UNSIGNED NOT NULL,
  batch_id INT UNSIGNED NOT NULL,
  topic_id INT UNSIGNED NOT NULL,
  status ENUM('Not Started', 'Attended / Not Evaluated', 'In Progress', 'Completed', 'Revision Required', 'Practical Pending', 'Missed Session') NOT NULL DEFAULT 'Not Started',
  practical_status ENUM('Pending', 'In Progress', 'Completed', 'N/A') NOT NULL DEFAULT 'Pending',
  trainer_remarks TEXT NULL,
  last_session_id INT UNSIGNED NULL,
  updated_by_user_id INT UNSIGNED NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_stp (learner_id, batch_id, topic_id),
  CONSTRAINT fk_stp_learner FOREIGN KEY (learner_id) REFERENCES learners(id),
  CONSTRAINT fk_stp_batch FOREIGN KEY (batch_id) REFERENCES batches(id),
  CONSTRAINT fk_stp_topic FOREIGN KEY (topic_id) REFERENCES course_topics(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS student_missed_topics (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  learner_id INT UNSIGNED NOT NULL,
  batch_id INT UNSIGNED NOT NULL,
  session_id INT UNSIGNED NOT NULL,
  topic_id INT UNSIGNED NOT NULL,
  missed_reason ENUM('Absent', 'Late Arrival') NOT NULL DEFAULT 'Absent',
  revision_status ENUM('Pending', 'Revision Scheduled', 'Revision Completed', 'Cleared') NOT NULL DEFAULT 'Pending',
  follow_up_date VARCHAR(30) NULL,
  remarks TEXT NULL,
  identified_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  cleared_at DATETIME NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_smt_learner (learner_id, revision_status),
  CONSTRAINT fk_smt_learner FOREIGN KEY (learner_id) REFERENCES learners(id),
  CONSTRAINT fk_smt_session FOREIGN KEY (session_id) REFERENCES class_sessions(id),
  CONSTRAINT fk_smt_topic FOREIGN KEY (topic_id) REFERENCES course_topics(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS assignments (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  batch_id INT UNSIGNED NOT NULL,
  course_id INT UNSIGNED NOT NULL,
  learner_id INT UNSIGNED NULL,
  title VARCHAR(190) NOT NULL,
  description TEXT NULL,
  due_date DATE NOT NULL,
  max_marks INT UNSIGNED NOT NULL DEFAULT 100,
  attachment_path VARCHAR(255) NULL,
  created_by_user_id INT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_asg_batch FOREIGN KEY (batch_id) REFERENCES batches(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS assignment_submissions (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  assignment_id INT UNSIGNED NOT NULL,
  learner_id INT UNSIGNED NOT NULL,
  submission_text TEXT NULL,
  attachment_path VARCHAR(255) NULL,
  submitted_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  marks_obtained INT NULL,
  feedback TEXT NULL,
  review_status ENUM('Submitted', 'Accepted', 'Resubmit', 'Graded') NOT NULL DEFAULT 'Submitted',
  reviewed_by_user_id INT UNSIGNED NULL,
  reviewed_at DATETIME NULL,
  UNIQUE KEY uq_sub (assignment_id, learner_id),
  CONSTRAINT fk_sub_asg FOREIGN KEY (assignment_id) REFERENCES assignments(id) ON DELETE CASCADE,
  CONSTRAINT fk_sub_learner FOREIGN KEY (learner_id) REFERENCES learners(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS assessments (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  batch_id INT UNSIGNED NOT NULL,
  course_id INT UNSIGNED NOT NULL,
  title VARCHAR(190) NOT NULL,
  assessment_type ENUM('Theory', 'Practical', 'Lab', 'Project') NOT NULL DEFAULT 'Theory',
  assessment_date DATE NOT NULL,
  max_marks INT UNSIGNED NOT NULL DEFAULT 100,
  description TEXT NULL,
  created_by_user_id INT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_asm_batch FOREIGN KEY (batch_id) REFERENCES batches(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS assessment_results (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  assessment_id INT UNSIGNED NOT NULL,
  learner_id INT UNSIGNED NOT NULL,
  marks_obtained DECIMAL(6,2) NOT NULL DEFAULT 0,
  grade_label VARCHAR(20) NULL,
  remarks TEXT NULL,
  evaluated_by_user_id INT UNSIGNED NULL,
  evaluated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_asm_res (assessment_id, learner_id),
  CONSTRAINT fk_res_asm FOREIGN KEY (assessment_id) REFERENCES assessments(id) ON DELETE CASCADE,
  CONSTRAINT fk_res_learner FOREIGN KEY (learner_id) REFERENCES learners(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS mentor_followups (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  learner_id INT UNSIGNED NOT NULL,
  mentor_id INT UNSIGNED NOT NULL,
  followup_date DATE NOT NULL,
  activity_type VARCHAR(60) NOT NULL DEFAULT '1-on-1',
  notes TEXT NOT NULL,
  action_items TEXT NULL,
  attention_resolved TINYINT(1) NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_mf_learner FOREIGN KEY (learner_id) REFERENCES learners(id),
  CONSTRAINT fk_mf_mentor FOREIGN KEY (mentor_id) REFERENCES mentors(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS study_materials (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  course_id INT UNSIGNED NOT NULL,
  batch_id INT UNSIGNED NULL,
  topic_id INT UNSIGNED NULL,
  title VARCHAR(190) NOT NULL,
  description TEXT NULL,
  material_type VARCHAR(40) NOT NULL DEFAULT 'PDF',
  file_path_or_url VARCHAR(255) NOT NULL,
  uploaded_by_user_id INT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS notifications (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NULL,
  target_role VARCHAR(40) NULL,
  category VARCHAR(60) NOT NULL,
  title VARCHAR(190) NOT NULL,
  message TEXT NOT NULL,
  link_view VARCHAR(60) NULL,
  is_read TINYINT(1) NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS audit_logs (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NULL,
  action VARCHAR(80) NOT NULL,
  entity_type VARCHAR(80) NOT NULL,
  entity_id INT UNSIGNED NULL,
  old_value_json JSON NULL,
  new_value_json JSON NULL,
  ip_address VARCHAR(64) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS application_settings (
  setting_key VARCHAR(120) PRIMARY KEY,
  setting_value_json JSON NOT NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS learner_documents (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  learner_id INT UNSIGNED NOT NULL,
  doc_type VARCHAR(80) NOT NULL,
  file_name VARCHAR(255) NOT NULL,
  file_path VARCHAR(255) NOT NULL,
  uploaded_by_user_id INT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_ld_learner FOREIGN KEY (learner_id) REFERENCES learners(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS learner_remarks (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  learner_id INT UNSIGNED NOT NULL,
  author_user_id INT UNSIGNED NULL,
  author_role VARCHAR(60) NOT NULL,
  remark_text TEXT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_lr_learner FOREIGN KEY (learner_id) REFERENCES learners(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS schema_migrations (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  version VARCHAR(60) NOT NULL UNIQUE,
  description VARCHAR(255) NOT NULL,
  checksum VARCHAR(120) NOT NULL,
  batch_no INT UNSIGNED NOT NULL DEFAULT 1,
  is_destructive TINYINT(1) NOT NULL DEFAULT 0,
  reversible TINYINT(1) NOT NULL DEFAULT 0,
  status ENUM('applied','failed','rolled_back') NOT NULL DEFAULT 'applied',
  error_message TEXT NULL,
  applied_by VARCHAR(150) NULL,
  applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  rolled_back_at DATETIME NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS backup_snapshots (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  filename VARCHAR(190) NOT NULL UNIQUE,
  backup_type VARCHAR(40) NOT NULL DEFAULT 'manual',
  schema_version VARCHAR(60) NOT NULL,
  size_bytes INT UNSIGNED NOT NULL DEFAULT 0,
  record_summary_json JSON NOT NULL,
  created_by VARCHAR(150) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET FOREIGN_KEY_CHECKS = 1;
`;

  const seedSql = `-- codiLearn Initial Seed SQL (Super Admin account is created securely during Step 4 of /install/ — zero default passwords)
INSERT INTO user_roles (role_key, display_name, is_system, permissions_json) VALUES
  ('admin', 'Super Admin', 1, '["*"]'),
  ('main_trainer', 'Main Trainer', 1, '["batches:assigned","sessions:manage","attendance:manage","progress:manage"]'),
  ('co_trainer', 'Co-Trainer', 1, '["batches:assigned","sessions:participate","topics:co_teach"]'),
  ('mentor', 'Mentor', 1, '["learners:assigned","followups:manage"]'),
  ('student', 'Student / Learner', 1, '["self:read"]')
ON DUPLICATE KEY UPDATE display_name = VALUES(display_name);

INSERT INTO sidebar_items (item_key, label, group_name, view_key, module_key, icon_name, sort_order, is_enabled, visible_roles_json, is_default) VALUES
  ('dashboard', 'Dashboard', 'MAIN', 'dashboard', 'dashboard', 'LayoutDashboard', 1, 1, '["admin","main_trainer","co_trainer","mentor","student"]', 1),
  ('trainers', 'Trainers', 'MAIN', 'trainers', 'trainers', 'UserCheck', 2, 1, '["admin","main_trainer","co_trainer","mentor"]', 1),
  ('batches', 'Batches', 'MAIN', 'batches', 'batches', 'Layers', 3, 1, '["admin","main_trainer","co_trainer","mentor","student"]', 1),
  ('learners', 'Learners', 'MAIN', 'learners', 'learners', 'GraduationCap', 4, 1, '["admin","main_trainer","co_trainer","mentor","student"]', 1),
  ('courses', 'Courses', 'MAIN', 'courses', 'courses', 'BookOpen', 5, 1, '["admin","main_trainer","co_trainer","mentor","student"]', 1),
  ('syllabus', 'Syllabus', 'MAIN', 'syllabus', 'syllabus', 'ListChecks', 6, 1, '["admin","main_trainer","co_trainer","mentor","student"]', 1),
  ('sessions', 'Sessions', 'MAIN', 'sessions', 'sessions', 'CalendarDays', 7, 1, '["admin","main_trainer","co_trainer","mentor","student"]', 1),
  ('attendance', 'Attendance', 'MAIN', 'attendance', 'attendance', 'CheckSquare', 8, 1, '["admin","main_trainer","co_trainer","mentor","student"]', 1),
  ('reports', 'Reports', 'MAIN', 'reports', 'reports', 'BarChart3', 9, 1, '["admin","main_trainer","co_trainer","mentor"]', 1),
  ('settings-users', 'User Management', 'SETTINGS', 'settings-users', 'settings', 'Users', 10, 1, '["admin"]', 1),
  ('settings-access', 'Access Control', 'SETTINGS', 'settings-access', 'settings', 'ShieldCheck', 11, 1, '["admin"]', 1),
  ('settings-sidebar', 'Sidebar Configuration', 'SETTINGS', 'settings-sidebar', 'settings', 'PanelLeft', 12, 1, '["admin"]', 1),
  ('settings-app', 'Application Settings', 'SETTINGS', 'settings-app', 'settings', 'Settings', 13, 1, '["admin"]', 1),
  ('settings-system', 'Installer & Migrations', 'SETTINGS', 'settings-system', 'settings', 'Database', 14, 1, '["admin"]', 1)
ON DUPLICATE KEY UPDATE label = VALUES(label);

INSERT INTO application_settings (setting_key, setting_value_json) VALUES
  ('instituteName', '"codiLearn Training Management"'),
  ('applicationName', '"codiLearn Training Management"'),
  ('appUrl', '"https://trainer.codilearn.com"'),
  ('timeZone', '"Asia/Kolkata"'),
  ('defaultLanguage', '"English"'),
  ('attendanceThreshold', '75'),
  ('lowProgressThreshold', '50')
ON DUPLICATE KEY UPDATE setting_value_json = VALUES(setting_value_json);
`;

  const configPhp = `<?php
declare(strict_types=1);

require_once __DIR__ . '/paths.php';

// Production error safety for Hostinger Business
ini_set('display_errors', '0');
ini_set('log_errors', '1');
ini_set('error_log', CODILEARN_LOGS_DIR . '/php_errors.log');

$loadedLocalConfig = file_exists(CODILEARN_DB_CONFIG_FILE) ? (require CODILEARN_DB_CONFIG_FILE) : [];
if (!is_array($loadedLocalConfig)) {
    $loadedLocalConfig = [];
}

define('APP_NAME', (string)(getenv('CODILEARN_APP_NAME') ?: ($loadedLocalConfig['app_name'] ?? 'codiLearn Training Management')));
define('APP_URL', rtrim((string)(getenv('CODILEARN_APP_URL') ?: ($loadedLocalConfig['app_url'] ?? 'https://trainer.codilearn.com')), '/'));
define('APP_ENV', (string)(getenv('CODILEARN_ENV') ?: 'production'));
define('APP_TIMEZONE', (string)($loadedLocalConfig['timezone'] ?? 'Asia/Kolkata'));
define('SESSION_TIMEOUT_SECONDS', 28800);

date_default_timezone_set(APP_TIMEZONE ?: 'Asia/Kolkata');

// Configure secure session cookies
if (session_status() === PHP_SESSION_NONE) {
    session_set_cookie_params([
        'lifetime' => SESSION_TIMEOUT_SECONDS,
        'path' => '/',
        'domain' => '',
        'secure' => isset($_SERVER['HTTPS']) && $_SERVER['HTTPS'] === 'on',
        'httponly' => true,
        'samesite' => 'Lax',
    ]);
    session_start();
}

function csrf_token(): string {
    if (empty($_SESSION['_csrf_token'])) {
        $_SESSION['_csrf_token'] = bin2hex(random_bytes(32));
    }
    return $_SESSION['_csrf_token'];
}

function verify_csrf(?string $token): bool {
    return !empty($token) && !empty($_SESSION['_csrf_token']) && hash_equals($_SESSION['_csrf_token'], $token);
}

function e(?string $value): string {
    return htmlspecialchars((string)$value, ENT_QUOTES | ENT_HTML5, 'UTF-8');
}
`;

  const databasePhp = `<?php
declare(strict_types=1);

require_once __DIR__ . '/paths.php';

function get_db(): PDO {
    static $pdo = null;
    if ($pdo instanceof PDO) {
        return $pdo;
    }

    $cfg = file_exists(CODILEARN_DB_CONFIG_FILE) ? (require CODILEARN_DB_CONFIG_FILE) : [];
    if (!is_array($cfg)) {
        $cfg = [];
    }

    $host = (string)(getenv('DB_HOST') ?: ($cfg['db_host'] ?? 'localhost'));
    $dbName = (string)(getenv('DB_NAME') ?: ($cfg['db_name'] ?? ''));
    $user = (string)(getenv('DB_USER') ?: ($cfg['db_user'] ?? ''));
    $pass = (string)(getenv('DB_PASS') ?: ($cfg['db_pass'] ?? ''));

    if ($dbName === '' || $user === '') {
        throw new RuntimeException('Database is not configured. Complete /install/ first.');
    }

    $dsn = "mysql:host={$host};dbname={$dbName};charset=utf8mb4";
    $pdo = new PDO($dsn, $user, $pass, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES => false,
    ]);

    return $pdo;
}
`;

  const authMiddlewarePhp = `<?php
declare(strict_types=1);

require_once dirname(__DIR__) . '/config/config.php';
require_once dirname(__DIR__) . '/config/database.php';

function current_user(): ?array {
    if (empty($_SESSION['user_id'])) {
        return null;
    }
    $lastActive = (int)($_SESSION['last_activity'] ?? 0);
    if (time() - $lastActive > SESSION_TIMEOUT_SECONDS) {
        session_unset();
        session_destroy();
        return null;
    }
    $_SESSION['last_activity'] = time();
    return $_SESSION['user'] ?? null;
}

function require_auth(): array {
    $user = current_user();
    if (!$user) {
        header('Location: ' . APP_URL . '/?route=login');
        exit;
    }
    return $user;
}

function require_roles(array $allowedRoles): array {
    $user = require_auth();
    if (!in_array($user['role_key'], $allowedRoles, true)) {
        http_response_code(403);
        echo '403 Forbidden - Insufficient permissions.';
        exit;
    }
    return $user;
}

function has_permission(PDO $pdo, array $user, string $module, string $action = 'view'): bool {
    if ($user['role_key'] === 'admin') {
        return true;
    }
    $col = match ($action) {
        'create' => 'can_create',
        'edit' => 'can_edit',
        'delete' => 'can_delete',
        'export' => 'can_export',
        'manage_assignments' => 'can_manage_assignments',
        default => 'can_view',
    };
    $uStmt = $pdo->prepare("SELECT {$col} AS allowed, data_scope FROM user_permissions WHERE user_id = ? AND module_key = ?");
    $uStmt->execute([(int)$user['id'], $module]);
    $uRow = $uStmt->fetch();
    if ($uRow) {
        return $uRow['data_scope'] !== 'none' && (int)$uRow['allowed'] === 1;
    }
    $rStmt = $pdo->prepare("SELECT {$col} AS allowed, data_scope FROM role_permissions WHERE role_id = ? AND module_key = ?");
    $rStmt->execute([(int)$user['role_id'], $module]);
    $rRow = $rStmt->fetch();
    return $rRow && $rRow['data_scope'] !== 'none' && (int)$rRow['allowed'] === 1;
}

function require_permission(PDO $pdo, string $module, string $action = 'view'): array {
    $user = require_auth();
    if (!has_permission($pdo, $user, $module, $action)) {
        http_response_code(403);
        echo '403 Forbidden - Insufficient module permissions.';
        exit;
    }
    return $user;
}
`;

  const learnerModelPhp = `<?php
declare(strict_types=1);

class LearnerModel {
    public static function search(PDO $pdo, array $filters): array {
        $sql = "SELECT l.*, c.name AS course_name, b.batch_name,
                       COALESCE(bmt.full_name, mt.full_name) AS main_trainer_name,
                       COALESCE(bct.full_name, ct.full_name) AS co_trainer_name
                FROM learners l
                JOIN courses c ON c.id = l.course_id
                LEFT JOIN batches b ON b.id = l.current_batch_id
                LEFT JOIN trainers bmt ON bmt.id = b.main_trainer_id
                LEFT JOIN trainers bct ON bct.id = b.co_trainer_id
                LEFT JOIN trainers mt ON mt.id = l.main_trainer_id
                LEFT JOIN trainers ct ON ct.id = l.co_trainer_id
                WHERE l.deleted_at IS NULL";
        $params = [];

        if (!empty($filters['q'])) {
            $sql .= " AND (l.full_name LIKE :q OR l.email LIKE :q OR l.student_id LIKE :q OR l.phone LIKE :q OR b.batch_name LIKE :q)";
            $params[':q'] = '%' . $filters['q'] . '%';
        }
        if (!empty($filters['course_id'])) {
            $sql .= " AND l.course_id = :course_id";
            $params[':course_id'] = (int)$filters['course_id'];
        }
        if (!empty($filters['batch_id'])) {
            $sql .= " AND l.current_batch_id = :batch_id";
            $params[':batch_id'] = (int)$filters['batch_id'];
        }
        $sql .= " ORDER BY l.created_at DESC";
        $stmt = $pdo->prepare($sql);
        $stmt->execute($params);
        return $stmt->fetchAll();
    }
}
`;

  const batchModelPhp = `<?php
declare(strict_types=1);

class BatchModel {
    public static function overview(PDO $pdo, ?int $courseId = null, ?string $language = null, ?int $trainerId = null): array {
        $sql = "SELECT b.*, c.name AS course_name, c.short_label,
                       mt.full_name AS main_trainer_name,
                       ct.full_name AS co_trainer_name,
                       mn.full_name AS mentor_name,
                       (SELECT COUNT(*) FROM batch_students bs WHERE bs.batch_id = b.id AND bs.is_current = 1 AND bs.status_in_batch = 'Enrolled') AS enrolled_count
                FROM batches b
                JOIN courses c ON c.id = b.course_id
                JOIN trainers mt ON mt.id = b.main_trainer_id
                LEFT JOIN trainers ct ON ct.id = b.co_trainer_id
                LEFT JOIN mentors mn ON mn.id = b.mentor_id
                WHERE b.deleted_at IS NULL";
        $params = [];
        if ($courseId) {
            $sql .= " AND b.course_id = :cid";
            $params[':cid'] = $courseId;
        }
        if ($language) {
            $sql .= " AND b.preferred_language = :lang";
            $params[':lang'] = $language;
        }
        if ($trainerId) {
            $sql .= " AND (b.main_trainer_id = :tid1 OR b.co_trainer_id = :tid2)";
            $params[':tid1'] = $trainerId;
            $params[':tid2'] = $trainerId;
        }
        $sql .= " ORDER BY b.enrollment_closing_date ASC";
        $stmt = $pdo->prepare($sql);
        $stmt->execute($params);
        return $stmt->fetchAll();
    }

    public static function openOrCreateTodaySession(PDO $pdo, int $batchId, ?string $sessionDate = null): array {
        $date = $sessionDate ?: date('Y-m-d');
        $batchStmt = $pdo->prepare("SELECT * FROM batches WHERE id = ? AND deleted_at IS NULL");
        $batchStmt->execute([$batchId]);
        $batch = $batchStmt->fetch();
        if (!$batch) {
            throw new RuntimeException('Batch not found.');
        }

        $existingStmt = $pdo->prepare("SELECT id FROM class_sessions WHERE batch_id = ? AND session_date = ? AND session_status != 'Cancelled' ORDER BY id DESC LIMIT 1");
        $existingStmt->execute([$batchId, $date]);
        $existing = $existingStmt->fetch();
        if ($existing) {
            return ['session_id' => (int)$existing['id'], 'created' => false];
        }

        $cntStmt = $pdo->prepare("SELECT COUNT(*) FROM class_sessions WHERE batch_id = ?");
        $cntStmt->execute([$batchId]);
        $cnt = (int)$cntStmt->fetchColumn();
        $code = 'SES-' . str_replace('CL-', '', (string)$batch['batch_code']) . '-' . str_pad((string)($cnt + 1), 2, '0', STR_PAD_LEFT);

        $ins = $pdo->prepare(
            "INSERT INTO class_sessions (session_code, batch_id, course_id, session_date, start_time, end_time, main_trainer_id, co_trainer_id, mentor_id, session_title, session_status)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'In Progress')"
        );
        $ins->execute([
            $code,
            $batchId,
            (int)$batch['course_id'],
            $date,
            $batch['start_time'],
            $batch['end_time'],
            (int)$batch['main_trainer_id'],
            $batch['co_trainer_id'] ? (int)$batch['co_trainer_id'] : null,
            $batch['mentor_id'] ? (int)$batch['mentor_id'] : null,
            $batch['batch_name'] . ' — Session ' . $date,
        ]);

        return ['session_id' => (int)$pdo->lastInsertId(), 'created' => true];
    }

    public static function deleteCheck(PDO $pdo, int $batchId): array {
        $s1 = $pdo->prepare("SELECT COUNT(*) FROM batch_students bs JOIN learners l ON l.id = bs.learner_id WHERE bs.batch_id = ? AND bs.is_current = 1 AND l.deleted_at IS NULL");
        $s1->execute([$batchId]);
        $learners = (int)$s1->fetchColumn();
        $s2 = $pdo->prepare("SELECT COUNT(*) FROM class_sessions WHERE batch_id = ?");
        $s2->execute([$batchId]);
        $sessions = (int)$s2->fetchColumn();
        return ['activeLearners' => $learners, 'sessionsCount' => $sessions];
    }
}
`;

  const curriculumModelPhp = `<?php
declare(strict_types=1);

class CurriculumModel {
    public static function safeDeleteModule(PDO $pdo, int $moduleId): array {
        $chk = $pdo->prepare(
            "SELECT COUNT(DISTINCT ct.id) FROM course_topics ct
             WHERE ct.module_id = ? AND (
               EXISTS (SELECT 1 FROM session_topics st WHERE st.topic_id = ct.id)
               OR EXISTS (SELECT 1 FROM student_topic_progress stp WHERE stp.topic_id = ct.id)
               OR EXISTS (SELECT 1 FROM student_missed_topics smt WHERE smt.topic_id = ct.id)
             )"
        );
        $chk->execute([$moduleId]);
        $used = (int)$chk->fetchColumn();

        if ($used > 0) {
            $pdo->beginTransaction();
            $pdo->prepare("UPDATE course_modules SET is_active = 0 WHERE id = ?")->execute([$moduleId]);
            $pdo->prepare("UPDATE course_topics SET is_active = 0 WHERE module_id = ?")->execute([$moduleId]);
            $pdo->commit();
            return ['softDeleted' => true, 'usedTopicsCount' => $used];
        }

        $pdo->beginTransaction();
        $pdo->prepare("DELETE FROM course_topics WHERE module_id = ?")->execute([$moduleId]);
        $pdo->prepare("DELETE FROM course_modules WHERE id = ?")->execute([$moduleId]);
        $pdo->commit();
        return ['softDeleted' => false, 'usedTopicsCount' => 0];
    }
}
`;

  const sessionModelPhp = `<?php
declare(strict_types=1);

class SessionModel {
    private const VALID_STATUSES = ['Present', 'Absent', 'Late', 'Excused'];

    public static function saveCompleteSession(PDO $pdo, int $sessionId, array $payload, int $actorUserId): array {
        $pdo->beginTransaction();
        try {
            $sessionStmt = $pdo->prepare("SELECT * FROM class_sessions WHERE id = ?");
            $sessionStmt->execute([$sessionId]);
            $session = $sessionStmt->fetch();
            if (!$session) {
                throw new RuntimeException('Session not found.');
            }

            $submitFinal = (bool)($payload['submitFinal'] ?? true);
            $rows = is_array($payload['attendanceRows'] ?? null) ? $payload['attendanceRows'] : [];

            $rosterStmt = $pdo->prepare(
                "SELECT l.id FROM batch_students bs JOIN learners l ON l.id = bs.learner_id
                 WHERE bs.batch_id = ? AND bs.is_current = 1 AND l.deleted_at IS NULL AND l.enrollment_status != 'Inactive'"
            );
            $rosterStmt->execute([(int)$session['batch_id']]);
            $rosterIds = array_map('intval', $rosterStmt->fetchAll(PDO::FETCH_COLUMN));

            if ($submitFinal) {
                $statusById = [];
                foreach ($rows as $row) {
                    $statusById[(int)$row['learnerId']] = (string)($row['status'] ?? 'Unmarked');
                }
                $unmarkedCount = 0;
                foreach ($rosterIds as $rid) {
                    if (!in_array($statusById[$rid] ?? 'Unmarked', self::VALID_STATUSES, true)) {
                        $unmarkedCount++;
                    }
                }
                if ($unmarkedCount > 0) {
                    throw new RuntimeException("Please mark attendance for all learners ({$unmarkedCount} still unmarked) before saving.");
                }
            }

            $nextStatus = $submitFinal ? 'Completed' : (string)($payload['sessionStatus'] ?? $session['session_status']);
            $pdo->prepare("UPDATE class_sessions SET session_status = ?, session_notes = COALESCE(?, session_notes), updated_at = NOW() WHERE id = ?")
                ->execute([$nextStatus, $payload['sessionNotes'] ?? null, $sessionId]);

            if (isset($payload['topics']) && is_array($payload['topics'])) {
                $pdo->prepare("DELETE FROM session_topics WHERE session_id = ?")->execute([$sessionId]);
                $insTopic = $pdo->prepare(
                    "INSERT INTO session_topics (session_id, topic_id, coverage_status, taught_by_role, taught_by_trainer_id, theory_completed, practical_completed, remarks)
                     VALUES (?, ?, ?, ?, ?, 1, ?, ?)"
                );
                foreach ($payload['topics'] as $t) {
                    if (empty($t['topicId'])) {
                        continue;
                    }
                    $insTopic->execute([
                        $sessionId,
                        (int)$t['topicId'],
                        (string)($t['coverageStatus'] ?? 'Completed'),
                        (string)($t['taughtByRole'] ?? 'main_trainer'),
                        (int)($t['taughtByTrainerId'] ?? $session['main_trainer_id']),
                        !empty($t['practicalCompleted']) ? 1 : 0,
                        (string)($t['remarks'] ?? ''),
                    ]);
                }
            }

            $topicStmt = $pdo->prepare("SELECT topic_id FROM session_topics WHERE session_id = ?");
            $topicStmt->execute([$sessionId]);
            $topicIds = array_map('intval', $topicStmt->fetchAll(PDO::FETCH_COLUMN));

            $findExisting = $pdo->prepare("SELECT id, status, remarks FROM attendance WHERE session_id = ? AND learner_id = ?");
            $delDraft = $pdo->prepare("DELETE FROM attendance WHERE session_id = ? AND learner_id = ?");
            $attUpsert = $pdo->prepare(
                "INSERT INTO attendance (session_id, learner_id, status, remarks, marked_by_user_id, updated_by_user_id)
                 VALUES (?, ?, ?, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE status = VALUES(status), remarks = VALUES(remarks), updated_by_user_id = VALUES(updated_by_user_id)"
            );
            $missedCheck = $pdo->prepare(
                "SELECT id FROM student_missed_topics WHERE learner_id = ? AND topic_id = ? AND revision_status IN ('Pending', 'Revision Scheduled')"
            );
            $missedInsert = $pdo->prepare(
                "INSERT INTO student_missed_topics (learner_id, batch_id, session_id, topic_id, missed_reason, revision_status, follow_up_date, remarks)
                 VALUES (?, ?, ?, ?, ?, 'Pending', DATE_ADD(?, INTERVAL 3 DAY), 'Auto-detected from session attendance')"
            );
            $auditInsert = $pdo->prepare(
                "INSERT INTO audit_logs (user_id, action, entity_type, entity_id, old_value_json, new_value_json)
                 VALUES (?, ?, ?, ?, ?, ?)"
            );

            $saved = 0;
            foreach ($rows as $row) {
                $learnerId = (int)$row['learnerId'];
                $status = (string)($row['status'] ?? 'Unmarked');
                if (!in_array($status, self::VALID_STATUSES, true)) {
                    if (!$submitFinal && (int)$session['attendance_submitted'] === 0) {
                        $delDraft->execute([$sessionId, $learnerId]);
                    }
                    continue;
                }

                $findExisting->execute([$sessionId, $learnerId]);
                $existing = $findExisting->fetch();

                $attUpsert->execute([$sessionId, $learnerId, $status, (string)($row['remarks'] ?? ''), $actorUserId, $actorUserId]);
                $saved++;

                if ((int)$session['attendance_submitted'] === 1 && $existing && $existing['status'] !== $status) {
                    $auditInsert->execute([
                        $actorUserId,
                        'ATTENDANCE_CORRECTION',
                        'attendance',
                        (int)$existing['id'],
                        json_encode(['sessionId' => $sessionId, 'learnerId' => $learnerId, 'status' => $existing['status']]),
                        json_encode(['sessionId' => $sessionId, 'learnerId' => $learnerId, 'status' => $status]),
                    ]);
                }

                if ($status === 'Absent' || $status === 'Late') {
                    $reason = $status === 'Late' ? 'Late Arrival' : 'Absent';
                    foreach ($topicIds as $topicId) {
                        $missedCheck->execute([$learnerId, $topicId]);
                        if (!$missedCheck->fetch()) {
                            $missedInsert->execute([$learnerId, (int)$session['batch_id'], $sessionId, $topicId, $reason, $session['session_date']]);
                        }
                    }
                }
            }

            if ($submitFinal) {
                $pdo->prepare("UPDATE class_sessions SET attendance_submitted = 1, attendance_submitted_at = NOW() WHERE id = ?")
                    ->execute([$sessionId]);
                $auditInsert->execute([
                    $actorUserId,
                    'SUBMIT_ATTENDANCE',
                    'class_sessions',
                    $sessionId,
                    null,
                    json_encode(['saved' => $saved]),
                ]);
            }

            $pdo->commit();
            return ['saved' => $saved];
        } catch (Throwable $e) {
            $pdo->rollBack();
            throw $e;
        }
    }

    public static function getAttendanceAudit(PDO $pdo, int $sessionId): array {
        $stmt = $pdo->prepare(
            "SELECT al.*, u.full_name AS actor_name
             FROM audit_logs al
             LEFT JOIN users u ON u.id = al.user_id
             WHERE al.action IN ('ATTENDANCE_CORRECTION', 'SUBMIT_ATTENDANCE')
               AND ((al.entity_type = 'class_sessions' AND al.entity_id = ?) OR (al.entity_type = 'attendance' AND al.entity_id IN (SELECT id FROM attendance WHERE session_id = ?)))
             ORDER BY al.created_at DESC LIMIT 25"
        );
        $stmt->execute([$sessionId, $sessionId]);
        return $stmt->fetchAll();
    }
}
`;

  const indexPhp = `<?php
declare(strict_types=1);

require_once dirname(__DIR__) . '/app/config/paths.php';
require_once dirname(__DIR__) . '/app/services/InstallerService.php';

// First-visit automatic installer redirect when not installed yet
if (!InstallerService::isInstalled()) {
    $base = rtrim(dirname((string)($_SERVER['SCRIPT_NAME'] ?? '/index.php')), '/');
    header('Location: ' . ($base === '' ? '' : $base) . '/install/');
    exit;
}

require_once dirname(__DIR__) . '/app/config/config.php';
require_once dirname(__DIR__) . '/app/config/database.php';
require_once dirname(__DIR__) . '/app/middleware/AuthMiddleware.php';
require_once dirname(__DIR__) . '/app/models/LearnerModel.php';
require_once dirname(__DIR__) . '/app/models/BatchModel.php';
require_once dirname(__DIR__) . '/app/models/SessionModel.php';
require_once dirname(__DIR__) . '/app/models/CurriculumModel.php';
require_once dirname(__DIR__) . '/app/services/MigrationService.php';
require_once dirname(__DIR__) . '/app/services/DiagnosticsService.php';
require_once dirname(__DIR__) . '/app/services/BackupService.php';

$route = $_GET['route'] ?? 'dashboard';
if ($route === 'api-health') {
    header('Content-Type: application/json');
    try {
        $pdo = get_db();
        $mig = MigrationService::getStatus($pdo);
        echo json_encode(['status' => 'ok', 'schemaVersion' => $mig['currentSchemaVersion'], 'installed' => true]);
    } catch (Throwable $e) {
        http_response_code(500);
        echo json_encode(['status' => 'error', 'error' => 'Database unavailable']);
    }
    exit;
}

$pdo = get_db();

if ($route === 'login' && $_SERVER['REQUEST_METHOD'] === 'POST') {
    if (!verify_csrf($_POST['_csrf'] ?? null)) {
        http_response_code(400);
        exit('Invalid CSRF token');
    }
    $identifier = trim((string)($_POST['email'] ?? $_POST['username'] ?? ''));
    $pass = (string)($_POST['password'] ?? '');
    $stmt = $pdo->prepare("SELECT u.*, r.role_key, r.display_name FROM users u JOIN user_roles r ON r.id = u.role_id WHERE (u.email = ? OR u.username = ?) AND u.is_active = 1");
    $stmt->execute([$identifier, $identifier]);
    $user = $stmt->fetch();
    if ($user && password_verify($pass, $user['password_hash'])) {
        session_regenerate_id(true);
        $_SESSION['user_id'] = (int)$user['id'];
        $_SESSION['last_activity'] = time();
        $_SESSION['user'] = [
            'id' => (int)$user['id'],
            'role_id' => (int)$user['role_id'],
            'email' => $user['email'],
            'username' => $user['username'] ?? '',
            'full_name' => $user['full_name'],
            'role_key' => $user['role_key'],
            'display_name' => $user['display_name'],
        ];
        header('Location: ' . APP_URL . '/?route=dashboard');
        exit;
    }
    $error = 'Invalid credentials.';
}

if ($route === 'logout') {
    session_unset();
    session_destroy();
    header('Location: ' . APP_URL . '/?route=login');
    exit;
}

if ($route === 'learners') {
    $user = require_permission($pdo, 'learners', 'view');
    $learners = LearnerModel::search($pdo, ['q' => $_GET['q'] ?? '']);
    require dirname(__DIR__) . '/app/views/learners/index.php';
    exit;
}

if ($route === 'batches') {
    $user = require_permission($pdo, 'batches', 'view');
    $batches = BatchModel::overview($pdo);
    require dirname(__DIR__) . '/app/views/batches/overview.php';
    exit;
}

if ($route === 'today-session' && $_SERVER['REQUEST_METHOD'] === 'POST') {
    $user = require_permission($pdo, 'attendance', 'edit');
    if (!verify_csrf($_POST['_csrf'] ?? null)) {
        http_response_code(400);
        exit('Invalid CSRF token');
    }
    $res = BatchModel::openOrCreateTodaySession($pdo, (int)($_POST['batch_id'] ?? 0));
    header('Location: ' . APP_URL . '/?route=attendance&session_id=' . $res['session_id']);
    exit;
}

if ($route === 'attendance') {
    $user = require_permission($pdo, 'attendance', 'view');
    $sessionId = (int)($_GET['session_id'] ?? 0);
    if ($_SERVER['REQUEST_METHOD'] === 'POST' && $sessionId > 0) {
        $user = require_permission($pdo, 'attendance', 'edit');
        if (!verify_csrf($_POST['_csrf'] ?? null)) {
            http_response_code(400);
            exit('Invalid CSRF token');
        }
        $rows = [];
        foreach ((array)($_POST['status'] ?? []) as $lid => $st) {
            $rows[] = [
                'learnerId' => (int)$lid,
                'status' => (string)$st,
                'remarks' => (string)($_POST['remarks'][$lid] ?? ''),
            ];
        }
        try {
            SessionModel::saveCompleteSession($pdo, $sessionId, [
                'submitFinal' => ($_POST['submit_mode'] ?? 'final') === 'final',
                'sessionNotes' => $_POST['session_notes'] ?? null,
                'attendanceRows' => $rows,
            ], (int)$user['id']);
            $success = 'Session & attendance saved successfully.';
        } catch (Throwable $e) {
            $error = $e->getMessage();
        }
    }

    $sStmt = $pdo->prepare("SELECT cs.*, b.batch_name FROM class_sessions cs JOIN batches b ON b.id = cs.batch_id WHERE cs.id = ?");
    $sStmt->execute([$sessionId]);
    $session = $sStmt->fetch();
    $rStmt = $pdo->prepare("SELECT l.id AS learner_id, l.student_id, l.full_name, COALESCE(a.status, 'Unmarked') AS status, COALESCE(a.remarks, '') AS remarks FROM batch_students bs JOIN learners l ON l.id = bs.learner_id LEFT JOIN attendance a ON a.session_id = ? AND a.learner_id = l.id WHERE bs.batch_id = ? AND bs.is_current = 1 AND l.deleted_at IS NULL ORDER BY l.full_name");
    $rStmt->execute([$sessionId, (int)($session['batch_id'] ?? 0)]);
    $roster = $rStmt->fetchAll();
    $audit = SessionModel::getAttendanceAudit($pdo, $sessionId);
    require dirname(__DIR__) . '/app/views/sessions/attendance.php';
    exit;
}

if ($route === 'migrations') {
    $user = require_roles(['admin']);
    if ($_SERVER['REQUEST_METHOD'] === 'POST') {
        if (!verify_csrf($_POST['_csrf'] ?? null)) {
            http_response_code(400);
            exit('Invalid CSRF token');
        }
        try {
            $act = (string)($_POST['action'] ?? '');
            if ($act === 'apply') {
                $res = MigrationService::applyPending($pdo, (string)$user['email'], !empty($_POST['approve_destructive']));
                $success = $res['message'];
            } elseif ($act === 'rollback') {
                MigrationService::rollback($pdo, (string)($_POST['version'] ?? ''), (string)$user['email']);
                $success = 'Migration rolled back safely.';
            }
        } catch (Throwable $e) {
            $error = $e->getMessage();
        }
    }
    $migStatus = MigrationService::getStatus($pdo);
    require dirname(__DIR__) . '/app/views/system/migrations.php';
    exit;
}

if ($route === 'diagnostics') {
    $user = require_roles(['admin']);
    $checks = DiagnosticsService::run($pdo);
    require dirname(__DIR__) . '/app/views/system/diagnostics.php';
    exit;
}

if ($route === 'backups') {
    $user = require_roles(['admin']);
    if (!empty($_GET['download'])) {
        $filePath = BackupService::resolveBackupPath((string)$_GET['download']);
        header('Content-Type: application/json');
        header('Content-Disposition: attachment; filename="' . basename($filePath) . '"');
        readfile($filePath);
        exit;
    }
    if ($_SERVER['REQUEST_METHOD'] === 'POST') {
        if (!verify_csrf($_POST['_csrf'] ?? null)) {
            http_response_code(400);
            exit('Invalid CSRF token');
        }
        try {
            $act = (string)($_POST['action'] ?? '');
            if ($act === 'create') {
                $b = BackupService::createSnapshot($pdo, (string)$user['email']);
                $success = 'Created backup ' . $b['filename'];
            } elseif ($act === 'restore') {
                $res = BackupService::restoreSnapshot($pdo, (string)($_POST['filename'] ?? ''), (string)$user['email']);
                $success = 'Restored ' . $res['restored'] . ' (safety snapshot: ' . $res['safety_backup'] . ').';
            }
        } catch (Throwable $e) {
            $error = $e->getMessage();
        }
    }
    $snapshots = BackupService::listSnapshots($pdo);
    require dirname(__DIR__) . '/app/views/system/backups.php';
    exit;
}

$user = current_user();
if (!$user && $route !== 'login') {
    header('Location: ' . APP_URL . '/?route=login');
    exit;
}
require dirname(__DIR__) . '/app/views/dashboard/index.php';
`;

  const htaccess = `# codiLearn Hostinger Apache Configuration
RewriteEngine On

# Force HTTPS on trainer.codilearn.com
RewriteCond %{HTTPS} !=on
RewriteRule ^ https://%{HTTP_HOST}%{REQUEST_URI} [L,R=301]

# Disable directory browsing
Options -Indexes

# Block direct access to config, app, database, and storage directories if nested
RewriteRule ^(app|database|storage|codilearn_persistent_data)/ - [F,L]

# Allow /install/ direct directory when present, otherwise route clean URLs to index.php
RewriteCond %{REQUEST_URI} !^/install/
RewriteCond %{REQUEST_FILENAME} !-f
RewriteCond %{REQUEST_FILENAME} !-d
RewriteRule ^ index.php [QSA,L]

<FilesMatch "\\.(env|sql|log|ini|lock|bak)$">
  Require all denied
</FilesMatch>
`;

  const denyAllHtaccess = `Require all denied
Options -Indexes
`;

  const dashboardViewPhp = `<?php
/** @var array|null $user */
/** @var string|null $error */
?>
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title><?= e(APP_NAME) ?></title>
  <link href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css" rel="stylesheet" />
</head>
<body class="bg-light">
<nav class="navbar navbar-expand-lg bg-white border-bottom px-4">
  <a class="navbar-brand fw-bold" href="<?= e(APP_URL) ?>">codiLearn</a>
  <?php if ($user): ?>
    <div class="ms-auto d-flex flex-wrap align-items-center gap-3">
      <a class="nav-link" href="?route=learners">Learners</a>
      <a class="nav-link" href="?route=batches">Batch Overview</a>
      <?php if (($user['role_key'] ?? '') === 'admin'): ?>
        <a class="nav-link" href="?route=migrations">Migrations</a>
        <a class="nav-link" href="?route=diagnostics">Diagnostics</a>
        <a class="nav-link" href="?route=backups">Backups</a>
      <?php endif; ?>
      <span class="text-muted small"><?= e($user['full_name']) ?> · <?= e($user['display_name']) ?></span>
      <a class="btn btn-sm btn-outline-secondary" href="?route=logout">Logout</a>
    </div>
  <?php endif; ?>
</nav>
<main class="container py-4">
  <?php if (!$user): ?>
    <div class="row justify-content-center">
      <div class="col-md-5 bg-white border rounded-3 p-4">
        <h1 class="h4 fw-bold mb-3">Sign in to codiLearn</h1>
        <?php if (!empty($error)): ?><div class="alert alert-danger"><?= e($error) ?></div><?php endif; ?>
        <form method="post" action="?route=login">
          <input type="hidden" name="_csrf" value="<?= e(csrf_token()) ?>" />
          <div class="mb-3">
            <label class="form-label">Email</label>
            <input type="email" name="email" class="form-control" required />
          </div>
          <div class="mb-3">
            <label class="form-label">Password</label>
            <input type="password" name="password" class="form-control" required />
          </div>
          <button type="submit" class="btn btn-primary w-100">Sign In</button>
        </form>
      </div>
    </div>
  <?php else: ?>
    <div class="bg-white border rounded-3 p-4">
      <h1 class="h4 fw-bold">Welcome, <?= e($user['full_name']) ?></h1>
      <p class="text-muted mb-0">Connected to MySQL via PHP 8.2 PDO on <?= e(APP_URL) ?>.</p>
    </div>
  <?php endif; ?>
</main>
</body>
</html>
`;

  const learnersViewPhp = `<?php
/** @var array $learners */
/** @var array $user */
?>
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Learners - <?= e(APP_NAME) ?></title>
  <link href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css" rel="stylesheet" />
</head>
<body class="bg-light p-4">
  <div class="container bg-white border rounded-3 p-4">
    <div class="d-flex justify-content-between align-items-center mb-3">
      <div>
        <h1 class="h4 fw-bold mb-0">LEARNERS</h1>
        <p class="text-muted small mb-0">Your learners, by batch.</p>
      </div>
      <div class="d-flex gap-2">
        <a href="?route=batches" class="btn btn-outline-secondary btn-sm">Batches</a>
        <a href="?route=learners" class="btn btn-primary btn-sm">All Learners</a>
      </div>
    </div>
    <table class="table table-sm align-middle">
      <thead>
        <tr>
          <th>Learner ID</th><th>Name</th><th>Email</th><th>Course</th><th>Batch</th><th>Trainer</th><th>Status</th>
        </tr>
      </thead>
      <tbody>
        <?php foreach ($learners as $row): ?>
          <tr>
            <td class="font-monospace"><?= e($row['student_id']) ?></td>
            <td><?= e($row['full_name']) ?></td>
            <td><?= e($row['email']) ?></td>
            <td><?= e($row['course_name']) ?></td>
            <td><?= e($row['batch_name'] ?? 'Unassigned') ?></td>
            <td><?= e($row['main_trainer_name'] ?? '-') ?></td>
            <td><?= e($row['enrollment_status']) ?></td>
          </tr>
        <?php endforeach; ?>
      </tbody>
    </table>
  </div>
</body>
</html>
`;

  const batchesViewPhp = `<?php
/** @var array $batches */
?>
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Batch Overview - <?= e(APP_NAME) ?></title>
  <link href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css" rel="stylesheet" />
</head>
<body class="bg-light p-4">
  <div class="container bg-white border rounded-3 p-4">
    <h1 class="h4 fw-bold">BATCH OVERVIEW</h1>
    <div class="row g-3 mt-2">
      <?php foreach ($batches as $b): ?>
        <div class="col-md-6">
          <div class="border rounded-3 p-3">
            <div class="fw-semibold"><?= e($b['batch_name']) ?> · <?= e($b['short_label']) ?></div>
            <div class="text-muted small"><?= e($b['preferred_language']) ?> · <?= e($b['batch_type']) ?> · Enrolled: <?= (int)$b['enrolled_count'] ?> / <?= (int)$b['max_capacity'] ?></div>
          </div>
        </div>
      <?php endforeach; ?>
    </div>
  </div>
</body>
</html>
`;

  const attendanceViewPhp = `<?php
/** @var array|false $session */
/** @var array $roster */
/** @var array $audit */
/** @var string|null $error */
/** @var string|null $success */
?>
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Attendance - <?= e(APP_NAME) ?></title>
  <link href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css" rel="stylesheet" />
</head>
<body class="bg-light p-3 p-md-4">
  <div class="container bg-white border rounded-3 p-4">
    <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
      <div>
        <h1 class="h4 fw-bold mb-0"><?= $session ? e($session['session_title']) : 'Session Attendance' ?></h1>
        <?php if ($session): ?>
          <div class="text-muted small"><?= e($session['session_code']) ?> · <?= e($session['batch_name']) ?> · <?= e($session['session_date']) ?></div>
        <?php endif; ?>
      </div>
      <div class="d-flex gap-2">
        <a href="?route=batches" class="btn btn-outline-secondary btn-sm">Batches</a>
        <a href="?route=dashboard" class="btn btn-outline-secondary btn-sm">Dashboard</a>
      </div>
    </div>
    <?php if (!empty($error)): ?><div class="alert alert-danger"><?= e($error) ?></div><?php endif; ?>
    <?php if (!empty($success)): ?><div class="alert alert-success"><?= e($success) ?></div><?php endif; ?>

    <?php if ($session): ?>
    <form method="post">
      <input type="hidden" name="_csrf" value="<?= e(csrf_token()) ?>" />
      <div class="d-flex flex-wrap gap-2 mb-3">
        <button type="button" class="btn btn-outline-success btn-sm" onclick="markAll('Present')">Mark All Present</button>
        <button type="button" class="btn btn-outline-danger btn-sm" onclick="markAll('Absent')">Mark All Absent</button>
        <button type="button" class="btn btn-outline-secondary btn-sm" onclick="markAll('Unmarked')">Clear Attendance</button>
        <button type="submit" name="submit_mode" value="final" class="btn btn-warning btn-sm ms-auto fw-semibold text-white">SAVE SESSION &amp; ATTENDANCE</button>
      </div>
      <div class="table-responsive">
        <table class="table table-sm align-middle">
          <thead class="table-light">
            <tr><th>ID</th><th>Learner</th><th>Status</th><th>Remarks</th></tr>
          </thead>
          <tbody>
            <?php foreach ($roster as $r): ?>
              <tr>
                <td class="font-monospace small"><?= e($r['student_id']) ?></td>
                <td class="fw-semibold"><?= e($r['full_name']) ?></td>
                <td>
                  <div class="btn-group btn-group-sm" role="group">
                    <?php foreach (['Present','Absent','Late','Excused'] as $st): ?>
                      <input type="radio" class="btn-check att-radio" name="status[<?= (int)$r['learner_id'] ?>]" id="att_<?= (int)$r['learner_id'] ?>_<?= $st ?>" value="<?= $st ?>" data-status="<?= $st ?>" <?= $r['status'] === $st ? 'checked' : '' ?> />
                      <label class="btn btn-outline-secondary" for="att_<?= (int)$r['learner_id'] ?>_<?= $st ?>"><?= $st ?></label>
                    <?php endforeach; ?>
                  </div>
                </td>
                <td><input type="text" class="form-control form-control-sm" name="remarks[<?= (int)$r['learner_id'] ?>]" value="<?= e($r['remarks']) ?>" /></td>
              </tr>
            <?php endforeach; ?>
          </tbody>
        </table>
      </div>
    </form>
    <?php endif; ?>
  </div>
  <script>
    function markAll(status) {
      document.querySelectorAll('.att-radio').forEach(function (el) {
        if (status === 'Unmarked') { el.checked = false; }
        else if (el.dataset.status === status) { el.checked = true; }
      });
    }
  </script>
</body>
</html>
`;

  const deployDoc = `# Hostinger Business GitHub Auto-Deployment & Installer Guide (https://trainer.codilearn.com)

## 1. Environment Requirements
- Hostinger Business Web Hosting (PHP 8.2 or 8.3, MySQL / MariaDB, Apache)
- Subdomain \`trainer.codilearn.com\` pointing to \`public_html/\` with Let's Encrypt SSL enabled

## 2. Only Manual Preparation Needed
1. Open **hPanel -> Databases -> Management** and create an empty MySQL database and database user.
2. Push this package to GitHub and connect the repository via **hPanel -> Git -> Auto Deployment**.

## 3. Automatic 6-Step Installer (\`https://trainer.codilearn.com/install/\`)
1. Open \`https://trainer.codilearn.com\` in your browser.
2. Because \`installed.lock\` does not exist yet, the app automatically redirects to \`/install/\`.
3. Follow the 6 steps:
   - Step 1: PHP 8.2+, extensions, and persistent directory checks
   - Step 2: Enter MySQL Host (\`localhost\`), Database Name, Username, Password and click **Test Database Connection**
   - Step 3: Automatic creation of all tables, keys, indexes, roles, permissions, sidebar, and migration history (never overwrites existing data)
   - Step 4: Create your Super Admin account via \`password_hash()\` (zero default public passwords)
   - Step 5: Save Application Name, URL (\`https://trainer.codilearn.com\`), Time Zone (\`Asia/Kolkata\`), and Language
   - Step 6: Writes protected credentials outside \`public_html\`, creates \`installed.lock\`, and locks \`/install/\`

## 4. Persistent Data & Safe Git Upgrades
- \`.gitignore\` excludes \`db.local.php\`, \`storage/\`, \`public_html/uploads/\`, backups, and logs so Git deployments never delete runtime data.
- After pushing new code via GitHub, open **?route=migrations** (or **Installer & Migrations** in the dashboard) to inspect and apply pending non-destructive migrations.
`;

  return [
    { path: '.gitignore', description: 'Protects credentials, uploads, logs, backups, and lockfile from Git overwrites', content: gitignoreHostingerTemplate },
    { path: 'database/schema.sql', description: 'Complete 31-table MySQL / MariaDB InnoDB schema incl. migrations & backups', content: schemaSql },
    { path: 'database/seed.sql', description: 'Initial roles, sidebar, and settings SQL (no hardcoded admin password)', content: seedSql },
    { path: 'public_html/index.php', description: 'PHP 8.2 front controller with auto-install redirect and admin system routes', content: indexPhp },
    { path: 'public_html/.htaccess', description: 'Apache HTTPS enforcement, clean routing, and directory protection', content: htaccess },
    { path: 'public_html/install/index.php', description: '6-step CSRF-protected Hostinger automatic installation wizard', content: installWizardPhpTemplate },
    { path: 'app/.htaccess', description: 'Blocks direct public HTTP access to PHP application internals', content: denyAllHtaccess },
    { path: 'storage/.htaccess', description: 'Blocks direct public HTTP access to lockfile, logs, and backups', content: denyAllHtaccess },
    { path: 'app/config/paths.php', description: 'External persistent data directory resolver for uploads, logs, backups, and lockfile', content: pathsPhpTemplate },
    { path: 'app/config/config.php', description: 'Production PHP config, APP_URL, timezone, CSRF, and secure session settings', content: configPhp },
    { path: 'app/config/database.php', description: 'PDO MySQL connection factory reading protected external config or env vars', content: databasePhp },
    { path: 'app/middleware/AuthMiddleware.php', description: 'Session timeout and server-side RBAC enforcement', content: authMiddlewarePhp },
    { path: 'app/services/InstallerService.php', description: 'PHP requirements checker, DB probe, idempotent installer, and lock writer', content: installerServicePhpTemplate },
    { path: 'app/services/MigrationService.php', description: 'Versioned database migration runner with safe rollback & destructive guard', content: migrationServicePhpTemplate },
    { path: 'app/services/DiagnosticsService.php', description: 'PHP 8.2+, DB, permissions, SSL, API, and backup/restore services', content: diagnosticsAndBackupServicePhpTemplate },
    { path: 'app/services/BackupService.php', description: 'Backup & Restore alias loader for clean autoloading', content: "<?php\nrequire_once __DIR__ . '/DiagnosticsService.php';\n" },
    { path: 'app/models/LearnerModel.php', description: 'Parameterized learner search & filter model', content: learnerModelPhp },
    { path: 'app/models/BatchModel.php', description: 'Batch overview, today-session launcher, and dependency checks', content: batchModelPhp },
    { path: 'app/models/CurriculumModel.php', description: 'Non-destructive syllabus module archive & delete model', content: curriculumModelPhp },
    { path: 'app/models/SessionModel.php', description: 'Transactional atomic session/attendance save with Unmarked validation', content: sessionModelPhp },
    { path: 'app/views/dashboard/index.php', description: 'Bootstrap 5 login & authenticated workspace shell', content: dashboardViewPhp },
    { path: 'app/views/learners/index.php', description: 'Bootstrap 5 Learners directory view', content: learnersViewPhp },
    { path: 'app/views/batches/overview.php', description: 'Bootstrap 5 Batch Overview view', content: batchesViewPhp },
    { path: 'app/views/sessions/attendance.php', description: 'Bootstrap 5 1-screen attendance marking view', content: attendanceViewPhp },
    { path: 'app/views/system/migrations.php', description: 'Bootstrap 5 Admin Database Migrations manager', content: systemViewsPhpTemplates.migrationsViewPhp },
    { path: 'app/views/system/diagnostics.php', description: 'Bootstrap 5 Admin Installation Diagnostics view', content: systemViewsPhpTemplates.diagnosticsViewPhp },
    { path: 'app/views/system/backups.php', description: 'Bootstrap 5 Admin Backup & Restore view', content: systemViewsPhpTemplates.backupsViewPhp },
    { path: 'DEPLOYMENT_HOSTINGER.md', description: 'GitHub + Hostinger Business auto-deployment & installer guide', content: deployDoc },
  ];
}

export async function generateHostingerZipBuffer(): Promise<Buffer> {
  const zip = new JSZip();
  const files = buildHostingerPackageFiles();
  for (const f of files) {
    zip.file(f.path, f.content);
  }
  zip.file('storage/logs/.gitkeep', '');
  zip.file('storage/backups/.gitkeep', '');
  zip.file('storage/exports/.gitkeep', '');
  zip.file('public_html/uploads/.gitkeep', '');
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}
