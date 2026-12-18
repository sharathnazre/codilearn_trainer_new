import { Router } from 'express';
import fs from 'fs';
import multer from 'multer';
import path from 'path';
import { db, hashPassword } from '../db.ts';
import {
  type AuthedRequest,
  canAccessLearner,
  getModuleScope,
  logAudit,
  requireAuth,
  requirePermission,
} from '../auth.ts';
import { computeLearnerMetrics, getReferenceDate } from '../domainHelpers.ts';

const router = Router();

const UPLOAD_DIR = path.resolve(process.cwd(), 'storage', 'uploads');
if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

const PHOTO_DIR = path.resolve(process.cwd(), 'storage', 'photos');
if (!fs.existsSync(PHOTO_DIR)) {
  fs.mkdirSync(PHOTO_DIR, { recursive: true });
}

const allowedMime = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'text/plain', 'text/csv']);
const upload = multer({
  dest: UPLOAD_DIR,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (allowedMime.has(file.mimetype)) cb(null, true);
    else cb(new Error('Unsupported file type. Allowed: JPG, PNG, WEBP, PDF, TXT, CSV.'));
  },
});

const photoUpload = multer({
  dest: PHOTO_DIR,
  limits: { fileSize: 3 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)) cb(null, true);
    else cb(new Error('Only JPG, PNG, and WEBP images are allowed.'));
  },
});

function queryFilteredLearners(req: AuthedRequest) {
  const user = req.user!;
  const scope = getModuleScope(user, 'learners');
  const q = String(req.query.q || '').trim().toLowerCase();
  const courseId = req.query.courseId ? Number(req.query.courseId) : null;
  const batchId = req.query.batchId ? Number(req.query.batchId) : null;
  const trainerId = req.query.trainerId ? Number(req.query.trainerId) : null;
  const status = String(req.query.status || '').trim();
  const attendanceFilter = String(req.query.attendanceFilter || '').trim();

  if (scope === 'none') {
    return { items: [], counts: { all: 0, active: 0, lowAttendance: 0, inactive: 0 } };
  }

  let baseSql = `
    SELECT l.*,
           c.name AS course_name, c.short_label AS course_short,
           b.batch_name, b.batch_code,
           COALESCE(bmt.full_name, mt.full_name) AS main_trainer_name,
           COALESCE(bct.full_name, ct.full_name) AS co_trainer_name,
           COALESCE(bmn.full_name, mn.full_name) AS mentor_name
    FROM learners l
    JOIN courses c ON c.id = l.course_id
    LEFT JOIN batches b ON b.id = l.current_batch_id
    LEFT JOIN trainers bmt ON bmt.id = b.main_trainer_id
    LEFT JOIN trainers bct ON bct.id = b.co_trainer_id
    LEFT JOIN mentors bmn ON bmn.id = b.mentor_id
    LEFT JOIN trainers mt ON mt.id = l.main_trainer_id
    LEFT JOIN trainers ct ON ct.id = l.co_trainer_id
    LEFT JOIN mentors mn ON mn.id = l.mentor_id
    WHERE l.deleted_at IS NULL
  `;
  const params: unknown[] = [];

  if (scope === 'own') {
    baseSql += ' AND l.id = ?';
    params.push(user.learnerId ?? -1);
  } else if (scope === 'assigned') {
    if (user.trainerId) {
      baseSql += ' AND (b.main_trainer_id = ? OR b.co_trainer_id = ? OR l.main_trainer_id = ? OR l.co_trainer_id = ?)';
      params.push(user.trainerId, user.trainerId, user.trainerId, user.trainerId);
    } else if (user.mentorId) {
      baseSql += ' AND (b.mentor_id = ? OR l.mentor_id = ?)';
      params.push(user.mentorId, user.mentorId);
    } else if (user.learnerId) {
      baseSql += ' AND l.id = ?';
      params.push(user.learnerId);
    } else {
      return { items: [], counts: { all: 0, active: 0, lowAttendance: 0, inactive: 0 } };
    }
  }

  if (courseId) {
    baseSql += ' AND l.course_id = ?';
    params.push(courseId);
  }
  if (batchId) {
    baseSql += ' AND l.current_batch_id = ?';
    params.push(batchId);
  }
  if (trainerId) {
    baseSql += ' AND (b.main_trainer_id = ? OR b.co_trainer_id = ? OR l.main_trainer_id = ? OR l.co_trainer_id = ?)';
    params.push(trainerId, trainerId, trainerId, trainerId);
  }
  if (status) {
    baseSql += ' AND l.enrollment_status = ?';
    params.push(status);
  }

  const rows = db.prepare(baseSql + ' ORDER BY l.id DESC').all(...params) as Array<Record<string, unknown>>;

  const enriched: Array<Record<string, any>> = rows
    .map((r): Record<string, any> => ({
      ...r,
      ...computeLearnerMetrics(Number(r.id)),
    }))
    .filter((r) => {
      if (q) {
        const hay = [
          r.full_name,
          r.email,
          r.student_id,
          r.batch_name,
          r.phone,
          r.course_name,
          r.course_short,
          r.main_trainer_name,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (attendanceFilter === 'low' && !(r.totalSessions > 0 && r.attendancePct < 75)) return false;
      if (attendanceFilter === 'good' && r.attendancePct < 75) return false;
      return true;
    });

  const counts = {
    all: enriched.length,
    active: enriched.filter((r) => r.enrollment_status === 'Active').length,
    lowAttendance: enriched.filter((r) => r.totalSessions > 0 && r.attendancePct < 75).length,
    inactive: enriched.filter((r) => r.enrollment_status === 'Inactive' || r.enrollment_status === 'Cancelled').length,
  };

  return { items: enriched, counts };
}

router.get('/', requireAuth, requirePermission('learners', 'view'), (req: AuthedRequest, res) => {
  const { items: filtered, counts } = queryFilteredLearners(req);
  const sortBy = String(req.query.sortBy || 'id');
  const sortDir = String(req.query.sortDir || 'desc') === 'asc' ? 1 : -1;
  const page = Math.max(1, Number(req.query.page || 1));
  const pageSize = Math.min(100, Math.max(5, Number(req.query.pageSize || 20)));

  const sorted = [...filtered].sort((a: Record<string, unknown>, b: Record<string, unknown>) => {
    const va = a[sortBy];
    const vb = b[sortBy];
    if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * sortDir;
    return String(va ?? '').localeCompare(String(vb ?? '')) * sortDir;
  });

  const total = sorted.length;
  const items = sorted.slice((page - 1) * pageSize, page * pageSize);

  res.json({
    learners: items,
    total,
    page,
    pageSize,
    counts,
  });
});

router.get('/export', requireAuth, requirePermission('learners', 'export'), (req: AuthedRequest, res) => {
  const { items } = queryFilteredLearners(req);
  const headers = [
    'Learner ID',
    'Full Name',
    'Email',
    'Phone',
    'Course',
    'Batch',
    'Trainer',
    'Attendance %',
    'Progress %',
    'Status',
  ];
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [
    headers.map(esc).join(','),
    ...items.map((r: Record<string, unknown>) =>
      [
        r.student_id,
        r.full_name,
        r.email,
        r.phone,
        r.course_name,
        r.batch_name || 'Unassigned',
        r.main_trainer_name || '-',
        `${r.attendancePct}%`,
        `${r.courseProgressPct}%`,
        r.enrollment_status,
      ]
        .map(esc)
        .join(',')
    ),
  ];

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="codilearn-learners-export.csv"');
  res.send(lines.join('\r\n'));
});

router.post('/', requireAuth, requirePermission('learners', 'create'), (req: AuthedRequest, res) => {
  const body = req.body || {};
  const fullName = String(body.fullName || '').trim();
  const email = String(body.email || '').trim().toLowerCase();
  const phone = String(body.phone || '').trim();
  const courseId = Number(body.courseId);
  const batchId = body.batchId ? Number(body.batchId) : null;

  if (!fullName || !email || !phone || !courseId) {
    res.status(400).json({ error: 'Full Name, Email, Phone, and Course are required.' });
    return;
  }

  const dupEmail = db.prepare('SELECT id FROM learners WHERE LOWER(email) = ? AND deleted_at IS NULL').get(email);
  if (dupEmail) {
    res.status(409).json({ error: 'A learner with this email already exists.' });
    return;
  }
  const dupPhone = db.prepare('SELECT id FROM learners WHERE phone = ? AND deleted_at IS NULL').get(phone);
  if (dupPhone) {
    res.status(409).json({ error: 'A learner with this phone number already exists.' });
    return;
  }

  const tx = db.transaction(() => {
    const countRow = db.prepare('SELECT COUNT(*) as c FROM learners').get() as { c: number };
    let studentId = String(body.studentId || '').trim();
    if (!studentId) {
      studentId = `CL-2026-${String(countRow.c + 101).padStart(4, '0')}`;
    } else {
      const dupSid = db.prepare('SELECT id FROM learners WHERE student_id = ?').get(studentId);
      if (dupSid) throw new Error('Student ID already exists.');
    }

    const studentRole = db.prepare("SELECT id FROM user_roles WHERE role_key = 'student'").get() as { id: number };
    const existingUser = db.prepare('SELECT id FROM users WHERE LOWER(email) = ?').get(email) as { id: number } | undefined;
    let userId = existingUser?.id;
    if (!userId) {
      userId = Number(
        db
          .prepare('INSERT INTO users (email, username, password_hash, full_name, role_id, is_active) VALUES (?, ?, ?, ?, ?, 1)')
          .run(email, email.split('@')[0], hashPassword('CodiLearn@2026'), fullName, studentRole.id).lastInsertRowid
      );
    }

    // Automatically derive trainer & mentor from batch
    let mainTrainerId: number | null = null;
    let coTrainerId: number | null = null;
    let mentorId: number | null = null;
    let resolvedCourseId = courseId;

    if (batchId) {
      const b = db
        .prepare('SELECT course_id, main_trainer_id, co_trainer_id, mentor_id FROM batches WHERE id = ? AND deleted_at IS NULL')
        .get(batchId) as
        | { course_id: number; main_trainer_id: number; co_trainer_id: number | null; mentor_id: number | null }
        | undefined;
      if (b) {
        resolvedCourseId = b.course_id;
        mainTrainerId = b.main_trainer_id;
        coTrainerId = b.co_trainer_id;
        mentorId = b.mentor_id;
      }
    }

    const idCard = `IDC-2026-${String(countRow.c + 101)}`;
    const today = getReferenceDate();
    const status = String(body.enrollmentStatus || 'Active');

    const learnerId = Number(
      db
        .prepare(
          `INSERT INTO learners (
            user_id, student_id, id_card_number, full_name, email, phone, alt_phone, dob, address,
            course_id, current_batch_id, enrollment_date, enrollment_status, preferred_language, training_mode,
            main_trainer_id, co_trainer_id, mentor_id, welcome_kit_status, internal_remarks, is_active
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Delivered', ?, ?)`
        )
        .run(
          userId,
          studentId,
          idCard,
          fullName,
          email,
          phone,
          String(body.altPhone || ''),
          String(body.dob || ''),
          String(body.address || ''),
          resolvedCourseId,
          batchId,
          today,
          status,
          String(body.preferredLanguage || 'English'),
          String(body.trainingMode || 'Online'),
          mainTrainerId,
          coTrainerId,
          mentorId,
          String(body.internalRemarks || ''),
          status === 'Inactive' ? 0 : 1
        ).lastInsertRowid
    );

    if (batchId) {
      db.prepare(
        'INSERT INTO batch_students (batch_id, learner_id, assigned_at, is_current, status_in_batch) VALUES (?, ?, ?, 1, ?)'
      ).run(batchId, learnerId, today, status === 'Inactive' ? 'Inactive' : 'Enrolled');
    }

    logAudit(req.user!.id, 'CREATE_LEARNER', 'learners', learnerId, null, { studentId, fullName, batchId }, req.ip || '');
    return { id: learnerId, studentId };
  });

  try {
    const created = tx();
    res.status(201).json(created);
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to add learner' });
  }
});

router.post('/import', requireAuth, requirePermission('learners', 'create'), (req: AuthedRequest, res) => {
  const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
  if (rows.length === 0) {
    res.status(400).json({ error: 'No rows provided.' });
    return;
  }

  let imported = 0;
  const errors: Array<{ row: number; reason: string }> = [];
  const studentRole = db.prepare("SELECT id FROM user_roles WHERE role_key = 'student'").get() as { id: number };

  const tx = db.transaction(() => {
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i] || {};
      const rowNum = i + 1;
      const fullName = String(r.fullName || r.full_name || r['Full Name'] || '').trim();
      const email = String(r.email || r.Email || '').trim().toLowerCase();
      const phone = String(r.phone || r.Phone || '').trim();
      const courseRef = String(r.courseCode || r.course || r.Course || r.courseId || '').trim();
      const batchRef = String(r.batchCode || r.batch || r.Batch || r.batchId || '').trim();

      if (!fullName || !email || !phone) {
        errors.push({ row: rowNum, reason: 'Full Name, Email, and Phone are required.' });
        continue;
      }

      const dup = db
        .prepare('SELECT id FROM learners WHERE (LOWER(email) = ? OR phone = ?) AND deleted_at IS NULL')
        .get(email, phone);
      if (dup) {
        errors.push({ row: rowNum, reason: `Duplicate email or phone (${email})` });
        continue;
      }

      let resolvedBatch:
        | { id: number; course_id: number; main_trainer_id: number; co_trainer_id: number | null; mentor_id: number | null }
        | undefined;
      if (batchRef) {
        resolvedBatch = db
          .prepare(
            `SELECT id, course_id, main_trainer_id, co_trainer_id, mentor_id
             FROM batches
             WHERE deleted_at IS NULL AND (id = ? OR LOWER(batch_code) = LOWER(?) OR LOWER(batch_name) = LOWER(?))`
          )
          .get(Number(batchRef) || -1, batchRef, batchRef) as typeof resolvedBatch;
        if (!resolvedBatch) {
          errors.push({ row: rowNum, reason: `Batch not found: ${batchRef}` });
          continue;
        }
      }

      let courseId = resolvedBatch?.course_id ?? null;
      if (!courseId && courseRef) {
        const c = db
          .prepare(
            `SELECT id FROM courses
             WHERE deleted_at IS NULL AND (id = ? OR LOWER(course_code) = LOWER(?) OR LOWER(name) = LOWER(?) OR LOWER(short_label) = LOWER(?))`
          )
          .get(Number(courseRef) || -1, courseRef, courseRef, courseRef) as { id: number } | undefined;
        courseId = c?.id ?? null;
      }
      if (!courseId) {
        const fallbackCourse = db.prepare('SELECT id FROM courses WHERE deleted_at IS NULL ORDER BY id ASC LIMIT 1').get() as
          | { id: number }
          | undefined;
        courseId = fallbackCourse?.id ?? 1;
      }

      const countRow = db.prepare('SELECT COUNT(*) as c FROM learners').get() as { c: number };
      const studentId =
        String(r.studentId || r.student_id || r['Student ID'] || '').trim() ||
        `CL-2026-${String(countRow.c + 101).padStart(4, '0')}`;
      const existingUser = db.prepare('SELECT id FROM users WHERE LOWER(email) = ?').get(email) as { id: number } | undefined;
      const uid = existingUser
        ? existingUser.id
        : Number(
            db
              .prepare('INSERT INTO users (email, username, password_hash, full_name, role_id, is_active) VALUES (?, ?, ?, ?, ?, 1)')
              .run(email, email.split('@')[0], hashPassword('CodiLearn@2026'), fullName, studentRole.id).lastInsertRowid
          );

      const lid = Number(
        db
          .prepare(
            `INSERT INTO learners (
              user_id, student_id, id_card_number, full_name, email, phone, course_id, current_batch_id,
              enrollment_date, enrollment_status, preferred_language, training_mode,
              main_trainer_id, co_trainer_id, mentor_id, welcome_kit_status, is_active
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Active', ?, ?, ?, ?, ?, 'Delivered', 1)`
          )
          .run(
            uid,
            studentId,
            `IDC-2026-${countRow.c + 101}`,
            fullName,
            email,
            phone,
            courseId,
            resolvedBatch?.id ?? null,
            getReferenceDate(),
            String(r.preferredLanguage || 'English'),
            String(r.trainingMode || r.Mode || 'Online'),
            resolvedBatch?.main_trainer_id ?? null,
            resolvedBatch?.co_trainer_id ?? null,
            resolvedBatch?.mentor_id ?? null
          ).lastInsertRowid
      );

      if (resolvedBatch) {
        db.prepare(
          'INSERT INTO batch_students (batch_id, learner_id, assigned_at, is_current, status_in_batch) VALUES (?, ?, ?, 1, ?)'
        ).run(resolvedBatch.id, lid, getReferenceDate(), 'Enrolled');
      }
      imported++;
    }
  });

  tx();
  logAudit(req.user!.id, 'CSV_IMPORT_LEARNERS', 'learners', null, null, { imported, errorCount: errors.length }, req.ip || '');
  res.json({ imported, errors });
});

router.get('/photos/:filename', requireAuth, (req, res) => {
  const safeName = path.basename(String(req.params.filename || ''));
  const resolved = path.resolve(PHOTO_DIR, safeName);
  if (!resolved.startsWith(PHOTO_DIR + path.sep) || !fs.existsSync(resolved)) {
    res.status(404).json({ error: 'Photo not found' });
    return;
  }
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.sendFile(resolved);
});

router.post('/:id/photo', requireAuth, requirePermission('learners', 'edit'), photoUpload.single('file'), (req: AuthedRequest, res) => {
  const learnerId = Number(req.params.id);
  if (!canAccessLearner(req.user!, learnerId)) {
    res.status(403).json({ error: 'Access denied' });
    return;
  }
  if (!req.file) {
    res.status(400).json({ error: 'Photo file is required.' });
    return;
  }
  const photoUrl = `/api/learners/photos/${req.file.filename}`;
  db.prepare("UPDATE learners SET profile_photo = ?, updated_at = datetime('now') WHERE id = ?").run(photoUrl, learnerId);
  logAudit(req.user!.id, 'UPDATE_LEARNER_PHOTO', 'learners', learnerId, null, { profilePhoto: photoUrl }, req.ip || '');
  res.json({ profilePhoto: photoUrl });
});

router.get('/:id', requireAuth, requirePermission('learners', 'view'), (req: AuthedRequest, res) => {
  const learnerId = Number(req.params.id);
  if (!canAccessLearner(req.user!, learnerId)) {
    res.status(403).json({ error: 'Access denied to this learner profile.' });
    return;
  }

  const learner = db
    .prepare(
      `SELECT l.*, c.name as course_name, c.short_label as course_short, c.duration_label,
              b.batch_name, b.batch_code, b.course_version_id, b.class_days, b.start_time, b.end_time,
              COALESCE(bmt.full_name, mt.full_name) as main_trainer_name, COALESCE(bmt.email, mt.email) as main_trainer_email,
              COALESCE(bct.full_name, ct.full_name) as co_trainer_name, COALESCE(bct.email, ct.email) as co_trainer_email,
              COALESCE(bmn.full_name, mn.full_name) as mentor_name, COALESCE(bmn.email, mn.email) as mentor_email
       FROM learners l
       JOIN courses c ON c.id = l.course_id
       LEFT JOIN batches b ON b.id = l.current_batch_id
       LEFT JOIN trainers bmt ON bmt.id = b.main_trainer_id
       LEFT JOIN trainers bct ON bct.id = b.co_trainer_id
       LEFT JOIN mentors bmn ON bmn.id = b.mentor_id
       LEFT JOIN trainers mt ON mt.id = l.main_trainer_id
       LEFT JOIN trainers ct ON ct.id = l.co_trainer_id
       LEFT JOIN mentors mn ON mn.id = l.mentor_id
       WHERE l.id = ? AND l.deleted_at IS NULL`
    )
    .get(learnerId) as Record<string, unknown> | undefined;

  if (!learner) {
    res.status(404).json({ error: 'Learner not found' });
    return;
  }

  const metrics = computeLearnerMetrics(learnerId);

  const batchHistory = db
    .prepare(
      `SELECT bs.*, b.batch_name, b.batch_code, c.name as course_name
       FROM batch_students bs
       JOIN batches b ON b.id = bs.batch_id
       JOIN courses c ON c.id = b.course_id
       WHERE bs.learner_id = ?
       ORDER BY bs.assigned_at DESC`
    )
    .all(learnerId);

  const sessionHistory = db
    .prepare(
      `SELECT cs.id, cs.session_code, cs.session_date, cs.start_time, cs.end_time, cs.session_title, cs.session_status,
              b.batch_name, mt.full_name as main_trainer_name, ct.full_name as co_trainer_name,
              a.status as attendance_status, a.check_in_time, a.check_out_time, a.remarks as attendance_remarks,
              GROUP_CONCAT(t.title, ' · ') as topics_list
       FROM attendance a
       JOIN class_sessions cs ON cs.id = a.session_id
       JOIN batches b ON b.id = cs.batch_id
       JOIN trainers mt ON mt.id = cs.main_trainer_id
       LEFT JOIN trainers ct ON ct.id = cs.co_trainer_id
       LEFT JOIN session_topics st ON st.session_id = cs.id
       LEFT JOIN course_topics t ON t.id = st.topic_id
       WHERE a.learner_id = ?
       GROUP BY cs.id
       ORDER BY cs.session_date DESC`
    )
    .all(learnerId);

  const topicHistory = db
    .prepare(
      `SELECT ct.id as topic_id, ct.topic_code, ct.title as topic_name, ct.delivery_type,
              cm.title as module_name, cm.sequence_no as module_seq, ct.sequence_no as topic_seq,
              COALESCE(stp.status, 'Pending') as progress_status, stp.practical_status, stp.trainer_remarks, stp.updated_at,
              (SELECT MIN(cs2.session_date) FROM session_topics st2 JOIN class_sessions cs2 ON cs2.id = st2.session_id WHERE st2.topic_id = ct.id AND cs2.batch_id = l.current_batch_id) as first_taught_date,
              (SELECT COUNT(*) FROM session_topics st3 JOIN class_sessions cs3 ON cs3.id = st3.session_id WHERE st3.topic_id = ct.id AND cs3.batch_id = l.current_batch_id) as sessions_taught_count
       FROM learners l
       JOIN batches b ON b.id = l.current_batch_id
       JOIN course_modules cm ON cm.course_version_id = b.course_version_id
       JOIN course_topics ct ON ct.module_id = cm.id
       LEFT JOIN student_topic_progress stp ON stp.learner_id = l.id AND stp.topic_id = ct.id AND stp.batch_id = b.id
       WHERE l.id = ? AND ct.is_active = 1 AND cm.is_active = 1
       ORDER BY cm.sequence_no, ct.sequence_no`
    )
    .all(learnerId) as Array<Record<string, unknown>>;

  const topicsCovered = topicHistory.filter((t) => t.progress_status === 'Completed' || t.first_taught_date !== null);
  const topicsPending = topicHistory.filter((t) => t.progress_status !== 'Completed' && !t.first_taught_date);

  const missedTopics = db
    .prepare(
      `SELECT smt.*, ct.title as topic_name, ct.topic_code, cm.title as module_name,
              cs.session_code, cs.session_date, cs.session_title, b.batch_name,
              mt.full_name as trainer_name
       FROM student_missed_topics smt
       JOIN course_topics ct ON ct.id = smt.topic_id
       JOIN course_modules cm ON cm.id = ct.module_id
       JOIN class_sessions cs ON cs.id = smt.session_id
       JOIN batches b ON b.id = smt.batch_id
       JOIN trainers mt ON mt.id = cs.main_trainer_id
       WHERE smt.learner_id = ?
       ORDER BY smt.identified_at DESC`
    )
    .all(learnerId);

  const remarks = db
    .prepare(
      `SELECT lr.*, u.full_name as author_name
       FROM learner_remarks lr
       LEFT JOIN users u ON u.id = lr.author_user_id
       WHERE lr.learner_id = ?
       ORDER BY lr.created_at DESC`
    )
    .all(learnerId);

  const documents = db
    .prepare('SELECT * FROM learner_documents WHERE learner_id = ? ORDER BY created_at DESC')
    .all(learnerId);

  const activityHistory = db
    .prepare(
      `SELECT al.*, u.full_name as actor_name
       FROM audit_logs al
       LEFT JOIN users u ON u.id = al.user_id
       WHERE (al.entity_type = 'learners' AND al.entity_id = ?)
       ORDER BY al.created_at DESC LIMIT 30`
    )
    .all(learnerId);

  res.json({
    learner,
    metrics,
    batchHistory,
    sessionHistory,
    topicHistory,
    topicsCovered,
    topicsPending,
    missedTopics,
    remarks,
    documents,
    activityHistory,
  });
});

router.patch('/:id', requireAuth, requirePermission('learners', 'edit'), (req: AuthedRequest, res) => {
  const learnerId = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM learners WHERE id = ? AND deleted_at IS NULL').get(learnerId) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Learner not found' });
    return;
  }
  if (!canAccessLearner(req.user!, learnerId)) {
    res.status(403).json({ error: 'Access denied' });
    return;
  }

  const body = req.body || {};

  const tx = db.transaction(() => {
    const requestedBatchId = body.transferBatchId !== undefined ? body.transferBatchId : body.batchId;
    if (requestedBatchId !== undefined && Number(requestedBatchId || 0) !== Number(existing.current_batch_id || 0)) {
      if (requestedBatchId) {
        const newBatchId = Number(requestedBatchId);
        const newBatch = db
          .prepare('SELECT id, course_id, main_trainer_id, co_trainer_id, mentor_id FROM batches WHERE id = ? AND deleted_at IS NULL')
          .get(newBatchId) as
          | { id: number; course_id: number; main_trainer_id: number; co_trainer_id: number | null; mentor_id: number | null }
          | undefined;
        if (!newBatch) throw new Error('Target batch not found');

        db.prepare(
          `UPDATE batch_students
           SET is_current = 0, removed_at = datetime('now'), status_in_batch = 'Transferred', transfer_reason = ?
           WHERE learner_id = ? AND is_current = 1`
        ).run(String(body.transferReason || 'Batch changed'), learnerId);

        db.prepare(
          `INSERT INTO batch_students (batch_id, learner_id, assigned_at, is_current, status_in_batch, transfer_reason)
           VALUES (?, ?, datetime('now'), 1, 'Enrolled', ?)`
        ).run(newBatchId, learnerId, String(body.transferReason || 'Assigned to batch'));

        db.prepare(
          `UPDATE learners
           SET current_batch_id = ?, course_id = ?, main_trainer_id = ?, co_trainer_id = ?, mentor_id = ?, updated_at = datetime('now')
           WHERE id = ?`
        ).run(newBatchId, newBatch.course_id, newBatch.main_trainer_id, newBatch.co_trainer_id, newBatch.mentor_id, learnerId);

        logAudit(
          req.user!.id,
          'TRANSFER_LEARNER_BATCH',
          'learners',
          learnerId,
          { batchId: existing.current_batch_id },
          { batchId: newBatchId },
          req.ip || ''
        );
      } else {
        db.prepare(
          "UPDATE batch_students SET is_current = 0, removed_at = datetime('now'), status_in_batch = 'Removed' WHERE learner_id = ? AND is_current = 1"
        ).run(learnerId);
        db.prepare(
          "UPDATE learners SET current_batch_id = NULL, main_trainer_id = NULL, co_trainer_id = NULL, mentor_id = NULL, updated_at = datetime('now') WHERE id = ?"
        ).run(learnerId);
      }
    }

    const nextStatus = body.enrollmentStatus !== undefined ? String(body.enrollmentStatus) : String(existing.enrollment_status);
    const isInactive = nextStatus === 'Inactive' || nextStatus === 'Cancelled';

    db.prepare(
      `UPDATE learners
       SET full_name = COALESCE(?, full_name),
           email = COALESCE(?, email),
           phone = COALESCE(?, phone),
           alt_phone = COALESCE(?, alt_phone),
           dob = COALESCE(?, dob),
           address = COALESCE(?, address),
           course_id = COALESCE(?, course_id),
           preferred_language = COALESCE(?, preferred_language),
           training_mode = COALESCE(?, training_mode),
           enrollment_status = ?,
           internal_remarks = COALESCE(?, internal_remarks),
           is_active = ?,
           updated_at = datetime('now')
       WHERE id = ?`
    ).run(
      body.fullName ?? null,
      body.email ? String(body.email).trim().toLowerCase() : null,
      body.phone ?? null,
      body.altPhone ?? null,
      body.dob ?? null,
      body.address ?? null,
      body.courseId && !requestedBatchId ? Number(body.courseId) : null,
      body.preferredLanguage ?? null,
      body.trainingMode ?? null,
      nextStatus,
      body.internalRemarks ?? null,
      isInactive ? 0 : 1,
      learnerId
    );

    if (isInactive) {
      db.prepare(
        `UPDATE batch_students SET is_current = 0, status_in_batch = 'Inactive', removed_at = datetime('now')
         WHERE learner_id = ? AND is_current = 1`
      ).run(learnerId);
    }

    logAudit(req.user!.id, 'UPDATE_LEARNER', 'learners', learnerId, { status: existing.enrollment_status }, body, req.ip || '');
  });

  try {
    tx();
    res.json({ ok: true });
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to update learner' });
  }
});

router.delete('/:id', requireAuth, requirePermission('learners', 'delete'), (req: AuthedRequest, res) => {
  const learnerId = Number(req.params.id);
  const existing = db.prepare('SELECT id, full_name, student_id FROM learners WHERE id = ? AND deleted_at IS NULL').get(learnerId) as
    | { id: number; full_name: string; student_id: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Learner not found' });
    return;
  }

  const tx = db.transaction(() => {
    db.prepare(
      "UPDATE learners SET is_active = 0, enrollment_status = 'Inactive', deleted_at = datetime('now'), updated_at = datetime('now') WHERE id = ?"
    ).run(learnerId);
    db.prepare(
      "UPDATE batch_students SET is_current = 0, status_in_batch = 'Inactive', removed_at = datetime('now') WHERE learner_id = ? AND is_current = 1"
    ).run(learnerId);
    logAudit(req.user!.id, 'DEACTIVATE_LEARNER', 'learners', learnerId, existing, null, req.ip || '');
  });

  tx();
  res.json({ ok: true });
});

router.post('/:id/remarks', requireAuth, requirePermission('learners', 'edit'), (req: AuthedRequest, res) => {
  const learnerId = Number(req.params.id);
  if (!canAccessLearner(req.user!, learnerId)) {
    res.status(403).json({ error: 'Access denied' });
    return;
  }
  const text = String(req.body?.remarkText || '').trim();
  if (!text) {
    res.status(400).json({ error: 'Remark text is required' });
    return;
  }
  db.prepare(
    'INSERT INTO learner_remarks (learner_id, author_user_id, author_role, remark_text) VALUES (?, ?, ?, ?)'
  ).run(learnerId, req.user!.id, req.user!.roleDisplayName, text);
  logAudit(req.user!.id, 'ADD_REMARK', 'learners', learnerId, null, { text }, req.ip || '');
  res.status(201).json({ ok: true });
});

router.post('/:id/documents', requireAuth, requirePermission('learners', 'edit'), upload.single('file'), (req: AuthedRequest, res) => {
  const learnerId = Number(req.params.id);
  if (!canAccessLearner(req.user!, learnerId)) {
    res.status(403).json({ error: 'Access denied' });
    return;
  }
  if (!req.file) {
    res.status(400).json({ error: 'Document file is required' });
    return;
  }
  const docType = String(req.body?.docType || 'Certificate');
  db.prepare(
    'INSERT INTO learner_documents (learner_id, doc_type, file_name, file_path, uploaded_by_user_id) VALUES (?, ?, ?, ?, ?)'
  ).run(learnerId, docType, req.file.originalname, req.file.filename, req.user!.id);
  res.status(201).json({ ok: true });
});

router.get('/:id/documents/:docId/download', requireAuth, requirePermission('learners', 'view'), (req: AuthedRequest, res) => {
  const learnerId = Number(req.params.id);
  const docId = Number(req.params.docId);
  if (!canAccessLearner(req.user!, learnerId)) {
    res.status(403).json({ error: 'Access denied' });
    return;
  }
  const doc = db
    .prepare('SELECT file_name, file_path FROM learner_documents WHERE id = ? AND learner_id = ?')
    .get(docId, learnerId) as { file_name: string; file_path: string } | undefined;
  if (!doc) {
    res.status(404).json({ error: 'Document not found' });
    return;
  }
  const storedName = path.basename(String(doc.file_path));
  const resolved = path.resolve(UPLOAD_DIR, storedName);
  if (!resolved.startsWith(UPLOAD_DIR + path.sep) || !fs.existsSync(resolved)) {
    res.status(404).json({ error: 'Stored file not found' });
    return;
  }
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.download(resolved, String(doc.file_name));
});

export default router;
