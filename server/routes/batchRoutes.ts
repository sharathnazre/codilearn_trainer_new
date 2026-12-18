import { Router } from 'express';
import { db } from '../db.ts';
import {
  type AuthedRequest,
  canAccessBatch,
  getModuleScope,
  hasPermission,
  logAudit,
  requireAuth,
  requirePermission,
} from '../auth.ts';
import { computeLearnerMetrics, getReferenceDate } from '../domainHelpers.ts';

const router = Router();

router.get('/', requireAuth, requirePermission('batches', 'view'), (req: AuthedRequest, res) => {
  const user = req.user!;
  const scope = getModuleScope(user, 'batches');
  const courseId = req.query.courseId ? Number(req.query.courseId) : null;
  const trainerId = req.query.trainerId ? Number(req.query.trainerId) : null;
  const status = String(req.query.status || '').trim();
  const q = String(req.query.q || '').trim().toLowerCase();

  let sql = `
    SELECT b.*,
           c.name AS course_name, c.short_label AS course_short, c.course_code,
           cv.version_label AS syllabus_version,
           mt.full_name AS main_trainer_name, mt.trainer_code AS main_trainer_code,
           ct.full_name AS co_trainer_name,
           mn.full_name AS mentor_name
    FROM batches b
    JOIN courses c ON c.id = b.course_id
    JOIN course_versions cv ON cv.id = b.course_version_id
    JOIN trainers mt ON mt.id = b.main_trainer_id
    LEFT JOIN trainers ct ON ct.id = b.co_trainer_id
    LEFT JOIN mentors mn ON mn.id = b.mentor_id
    WHERE b.deleted_at IS NULL
  `;
  const params: unknown[] = [];

  if (scope === 'none') {
    res.json({ batches: [] });
    return;
  }
  if (scope === 'assigned' || scope === 'own') {
    if (user.trainerId) {
      sql += ' AND (b.main_trainer_id = ? OR b.co_trainer_id = ?)';
      params.push(user.trainerId, user.trainerId);
    } else if (user.mentorId) {
      sql += ' AND b.mentor_id = ?';
      params.push(user.mentorId);
    } else if (user.learnerId) {
      sql += ' AND b.id = (SELECT current_batch_id FROM learners WHERE id = ? AND deleted_at IS NULL)';
      params.push(user.learnerId);
    } else {
      res.json({ batches: [] });
      return;
    }
  }

  if (courseId) {
    sql += ' AND b.course_id = ?';
    params.push(courseId);
  }
  if (trainerId) {
    sql += ' AND (b.main_trainer_id = ? OR b.co_trainer_id = ?)';
    params.push(trainerId, trainerId);
  }
  if (status) {
    sql += ' AND b.batch_status = ?';
    params.push(status);
  }

  const rows = db.prepare(sql + ' ORDER BY b.id DESC').all(...params) as Array<Record<string, unknown>>;

  const enriched: Array<Record<string, any>> = rows
    .filter((b) => {
      if (!q) return true;
      const hay = [b.batch_name, b.batch_code, b.course_name, b.main_trainer_name, b.co_trainer_name, b.mentor_name]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    })
    .map((b) => {
      const batchId = Number(b.id);
      const batchLearnersRaw = db
        .prepare(
          `SELECT l.id, l.student_id, l.full_name, l.email, l.phone, l.enrollment_status, bs.status_in_batch
           FROM batch_students bs
           JOIN learners l ON l.id = bs.learner_id
           WHERE bs.batch_id = ? AND bs.is_current = 1 AND l.deleted_at IS NULL
           ORDER BY l.full_name`
        )
        .all(batchId) as Array<Record<string, unknown>>;

      const learners = batchLearnersRaw.map((l) => {
        const m = computeLearnerMetrics(Number(l.id));
        return {
          ...l,
          attendancePct: m.attendancePct,
          courseProgressPct: m.courseProgressPct,
        };
      });

      const totalSessions = (
        db.prepare("SELECT COUNT(*) as c FROM class_sessions WHERE batch_id = ? AND session_status != 'Cancelled'").get(batchId) as {
          c: number;
        }
      ).c;
      const completedSessions = (
        db.prepare("SELECT COUNT(*) as c FROM class_sessions WHERE batch_id = ? AND session_status = 'Completed'").get(batchId) as {
          c: number;
        }
      ).c;

      const totalTopics = (
        db
          .prepare(
            `SELECT COUNT(*) as c FROM course_topics ct
             JOIN course_modules cm ON cm.id = ct.module_id
             WHERE cm.course_version_id = ? AND ct.is_active = 1 AND cm.is_active = 1`
          )
          .get(Number(b.course_version_id)) as { c: number }
      ).c;

      const coveredTopics = (
        db
          .prepare(
            `SELECT COUNT(DISTINCT st.topic_id) as c
             FROM session_topics st
             JOIN class_sessions cs ON cs.id = st.session_id
             WHERE cs.batch_id = ? AND cs.session_status = 'Completed'`
          )
          .get(batchId) as { c: number }
      ).c;

      const syllabusCoveragePct = totalTopics > 0 ? Math.round((coveredTopics / totalTopics) * 100) : 0;

      const attStats = db
        .prepare(
          `SELECT COUNT(*) as total,
                  SUM(CASE WHEN a.status IN ('Present', 'Late', 'Excused') THEN 1 ELSE 0 END) as attended
           FROM attendance a
           JOIN class_sessions cs ON cs.id = a.session_id
           WHERE cs.batch_id = ?`
        )
        .get(batchId) as { total: number; attended: number | null };

      const avgAttendancePct = attStats.total > 0 ? Math.round(((attStats.attended || 0) / attStats.total) * 100) : 100;

      return {
        ...b,
        enrolledCount: learners.length,
        learners,
        totalSessions,
        completedSessions,
        totalTopics,
        coveredTopics,
        syllabusCoveragePct,
        avgAttendancePct,
      };
    });

  if (req.query.page !== undefined) {
    const page = Math.max(1, Number(req.query.page || 1));
    const pageSize = Math.min(100, Math.max(5, Number(req.query.pageSize || 20)));
    const total = enriched.length;
    const paged = enriched.slice((page - 1) * pageSize, page * pageSize);
    res.json({ batches: paged, total, page, pageSize });
    return;
  }

  res.json({ batches: enriched, total: enriched.length });
});

router.get('/export', requireAuth, requirePermission('batches', 'export'), (req: AuthedRequest, res) => {
  const user = req.user!;
  const scope = getModuleScope(user, 'batches');
  if (scope === 'none') {
    res.status(403).json({ error: 'Permission denied' });
    return;
  }

  let sql = `
    SELECT b.batch_code, b.batch_name, c.name AS course_name,
           mt.full_name AS main_trainer, COALESCE(ct.full_name, '-') AS co_trainer,
           COALESCE(mn.full_name, '-') AS mentor,
           b.class_days, b.start_time, b.end_time, b.class_start_date, b.expected_completion_date,
           b.training_mode, b.max_capacity, b.batch_status,
           (SELECT COUNT(*) FROM batch_students bs JOIN learners l ON l.id = bs.learner_id WHERE bs.batch_id = b.id AND bs.is_current = 1 AND l.deleted_at IS NULL) AS learners_count
    FROM batches b
    JOIN courses c ON c.id = b.course_id
    JOIN trainers mt ON mt.id = b.main_trainer_id
    LEFT JOIN trainers ct ON ct.id = b.co_trainer_id
    LEFT JOIN mentors mn ON mn.id = b.mentor_id
    WHERE b.deleted_at IS NULL
  `;
  const params: unknown[] = [];
  if (scope === 'assigned' && user.trainerId) {
    sql += ' AND (b.main_trainer_id = ? OR b.co_trainer_id = ?)';
    params.push(user.trainerId, user.trainerId);
  }
  const rows = db.prepare(sql + ' ORDER BY b.id DESC').all(...params) as Array<Record<string, unknown>>;
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [
    [
      'Batch Code',
      'Batch Name',
      'Course',
      'Main Trainer',
      'Co-Trainer',
      'Mentor',
      'Class Days',
      'Start Time',
      'End Time',
      'Start Date',
      'Expected End Date',
      'Mode',
      'Capacity',
      'Learners',
      'Status',
    ]
      .map(esc)
      .join(','),
    ...rows.map((r) =>
      [
        r.batch_code,
        r.batch_name,
        r.course_name,
        r.main_trainer,
        r.co_trainer,
        r.mentor,
        r.class_days,
        r.start_time,
        r.end_time,
        r.class_start_date,
        r.expected_completion_date,
        r.training_mode,
        r.max_capacity,
        r.learners_count,
        r.batch_status,
      ]
        .map(esc)
        .join(',')
    ),
  ];

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="codilearn-batches.csv"');
  res.send(lines.join('\r\n'));
});

router.get('/:id/delete-check', requireAuth, requirePermission('batches', 'delete'), (req: AuthedRequest, res) => {
  const batchId = Number(req.params.id);
  const existing = db.prepare('SELECT id, batch_name FROM batches WHERE id = ? AND deleted_at IS NULL').get(batchId) as
    | { id: number; batch_name: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Batch not found' });
    return;
  }
  const activeLearnersCount = (
    db
      .prepare("SELECT COUNT(*) as c FROM batch_students bs JOIN learners l ON l.id = bs.learner_id WHERE bs.batch_id = ? AND bs.is_current = 1 AND l.deleted_at IS NULL")
      .get(batchId) as { c: number }
  ).c;
  const sessionsCount = (db.prepare('SELECT COUNT(*) as c FROM class_sessions WHERE batch_id = ?').get(batchId) as { c: number }).c;
  const attendanceCount = (
    db
      .prepare('SELECT COUNT(*) as c FROM attendance a JOIN class_sessions cs ON cs.id = a.session_id WHERE cs.batch_id = ?')
      .get(batchId) as { c: number }
  ).c;
  res.json({ activeLearnersCount, sessionsCount, attendanceCount });
});

router.post('/:id/today-session', requireAuth, (req: AuthedRequest, res) => {
  const batchId = Number(req.params.id);
  const user = req.user!;
  if (!hasPermission(user, 'sessions', 'create') && !hasPermission(user, 'attendance', 'edit')) {
    res.status(403).json({ error: 'Permission denied' });
    return;
  }
  if (!canAccessBatch(user, batchId)) {
    res.status(403).json({ error: 'Access denied to this batch.' });
    return;
  }

  const batch = db
    .prepare(
      `SELECT id, batch_code, batch_name, course_id, main_trainer_id, co_trainer_id, mentor_id, start_time, end_time
       FROM batches
       WHERE id = ? AND deleted_at IS NULL`
    )
    .get(batchId) as
    | {
        id: number;
        batch_code: string;
        batch_name: string;
        course_id: number;
        main_trainer_id: number;
        co_trainer_id: number | null;
        mentor_id: number | null;
        start_time: string;
        end_time: string;
      }
    | undefined;

  if (!batch) {
    res.status(404).json({ error: 'Batch not found' });
    return;
  }

  const today = getReferenceDate();
  const existing = db
    .prepare(
      `SELECT id, session_code
       FROM class_sessions
       WHERE batch_id = ? AND session_date = ? AND session_status != 'Cancelled'
       ORDER BY id DESC LIMIT 1`
    )
    .get(batchId, today) as { id: number; session_code: string } | undefined;

  if (existing) {
    res.json({ sessionId: existing.id, sessionCode: existing.session_code, created: false });
    return;
  }

  const cnt = (db.prepare('SELECT COUNT(*) as c FROM class_sessions WHERE batch_id = ?').get(batchId) as { c: number }).c;
  const sessionCode = `SES-${String(batch.batch_code).replace('CL-', '')}-${String(cnt + 1).padStart(2, '0')}`;
  const sessionTitle = `Session - ${today}`;

  const sid = Number(
    db
      .prepare(
        `INSERT INTO class_sessions (
          session_code, batch_id, course_id, session_date, start_time, end_time,
          main_trainer_id, co_trainer_id, mentor_id, session_title, session_status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'In Progress')`
      )
      .run(
        sessionCode,
        batchId,
        batch.course_id,
        today,
        batch.start_time || '19:00',
        batch.end_time || '21:00',
        batch.main_trainer_id,
        batch.co_trainer_id,
        batch.mentor_id,
        sessionTitle
      ).lastInsertRowid
  );

  logAudit(user.id, 'CREATE_TODAY_SESSION', 'class_sessions', sid, null, { batchId, sessionCode, today }, req.ip || '');
  res.status(201).json({ sessionId: sid, sessionCode, created: true });
});

router.get('/:id', requireAuth, requirePermission('batches', 'view'), (req: AuthedRequest, res) => {
  const batchId = Number(req.params.id);
  if (!canAccessBatch(req.user!, batchId)) {
    res.status(403).json({ error: 'Access denied to this batch.' });
    return;
  }

  const batch = db
    .prepare(
      `SELECT b.*, c.name as course_name, c.short_label as course_short, c.course_code, cv.version_label as syllabus_version,
              mt.full_name as main_trainer_name, ct.full_name as co_trainer_name, mn.full_name as mentor_name
       FROM batches b
       JOIN courses c ON c.id = b.course_id
       JOIN course_versions cv ON cv.id = b.course_version_id
       JOIN trainers mt ON mt.id = b.main_trainer_id
       LEFT JOIN trainers ct ON ct.id = b.co_trainer_id
       LEFT JOIN mentors mn ON mn.id = b.mentor_id
       WHERE b.id = ? AND b.deleted_at IS NULL`
    )
    .get(batchId) as Record<string, unknown> | undefined;

  if (!batch) {
    res.status(404).json({ error: 'Batch not found' });
    return;
  }

  const learnersRaw = db
    .prepare(
      `SELECT l.id, l.student_id, l.full_name, l.email, l.phone, l.enrollment_status,
              bs.assigned_at, bs.status_in_batch
       FROM batch_students bs
       JOIN learners l ON l.id = bs.learner_id
       WHERE bs.batch_id = ? AND bs.is_current = 1 AND l.deleted_at IS NULL
       ORDER BY l.full_name`
    )
    .all(batchId) as Array<Record<string, unknown>>;

  const learners = learnersRaw.map((l) => {
    const m = computeLearnerMetrics(Number(l.id));
    return {
      ...l,
      attendancePct: m.attendancePct,
      courseProgressPct: m.courseProgressPct,
    };
  });

  const sessions = db
    .prepare(
      `SELECT cs.*, mt.full_name as main_trainer_name, ct.full_name as co_trainer_name,
              (SELECT COUNT(*) FROM session_topics st WHERE st.session_id = cs.id) as topics_count,
              (SELECT COUNT(*) FROM attendance a WHERE a.session_id = cs.id AND a.status = 'Present') as present_count,
              (SELECT COUNT(*) FROM attendance a WHERE a.session_id = cs.id AND a.status = 'Absent') as absent_count,
              (SELECT COUNT(*) FROM attendance a WHERE a.session_id = cs.id AND a.status = 'Late') as late_count,
              (SELECT COUNT(*) FROM attendance a WHERE a.session_id = cs.id AND a.status = 'Excused') as excused_count,
              (SELECT COUNT(*) FROM attendance a WHERE a.session_id = cs.id) as total_marked
       FROM class_sessions cs
       JOIN trainers mt ON mt.id = cs.main_trainer_id
       LEFT JOIN trainers ct ON ct.id = cs.co_trainer_id
       WHERE cs.batch_id = ?
       ORDER BY cs.session_date DESC, cs.id DESC`
    )
    .all(batchId) as Array<Record<string, unknown>>;

  const staffHistory = db
    .prepare(
      `SELECT bsa.*, t.full_name as trainer_name, m.full_name as mentor_name
       FROM batch_staff_assignments bsa
       LEFT JOIN trainers t ON t.id = bsa.trainer_id
       LEFT JOIN mentors m ON m.id = bsa.mentor_id
       WHERE bsa.batch_id = ?
       ORDER BY bsa.created_at DESC`
    )
    .all(batchId);

  const syllabusTopics = db
    .prepare(
      `SELECT ct.*, cm.title as module_name, cm.sequence_no as module_seq,
              EXISTS(
                SELECT 1 FROM session_topics st
                JOIN class_sessions cs ON cs.id = st.session_id
                WHERE st.topic_id = ct.id AND cs.batch_id = ? AND cs.session_status = 'Completed'
              ) as is_covered
       FROM course_topics ct
       JOIN course_modules cm ON cm.id = ct.module_id
       WHERE cm.course_version_id = ? AND ct.is_active = 1 AND cm.is_active = 1
       ORDER BY cm.sequence_no, ct.sequence_no`
    )
    .all(batchId, Number(batch.course_version_id));

  const attAgg = db
    .prepare(
      `SELECT COUNT(*) as total,
              SUM(CASE WHEN a.status = 'Present' THEN 1 ELSE 0 END) as present_cnt,
              SUM(CASE WHEN a.status = 'Absent' THEN 1 ELSE 0 END) as absent_cnt,
              SUM(CASE WHEN a.status = 'Late' THEN 1 ELSE 0 END) as late_cnt,
              SUM(CASE WHEN a.status = 'Excused' THEN 1 ELSE 0 END) as excused_cnt
       FROM attendance a
       JOIN class_sessions cs ON cs.id = a.session_id
       WHERE cs.batch_id = ? AND cs.session_status != 'Cancelled'`
    )
    .get(batchId) as {
    total: number;
    present_cnt: number | null;
    absent_cnt: number | null;
    late_cnt: number | null;
    excused_cnt: number | null;
  };

  const totalPresent = attAgg.present_cnt || 0;
  const totalAbsent = attAgg.absent_cnt || 0;
  const totalLate = attAgg.late_cnt || 0;
  const totalExcused = attAgg.excused_cnt || 0;
  const avgAttendancePct =
    attAgg.total > 0
      ? Math.round(((totalPresent + totalLate * 0.75 + totalExcused) / attAgg.total) * 100)
      : null;

  const attendanceStats = {
    totalSessions: sessions.filter((s) => s.session_status !== 'Cancelled').length,
    completedSessions: sessions.filter((s) => s.session_status === 'Completed').length,
    totalPresent,
    totalAbsent,
    totalLate,
    totalExcused,
    avgAttendancePct,
  };

  res.json({ batch, learners, sessions, staffHistory, syllabusTopics, attendanceStats });
});

router.post('/', requireAuth, requirePermission('batches', 'create'), (req: AuthedRequest, res) => {
  const b = req.body || {};
  const batchName = String(b.batchName || '').trim();
  const courseId = Number(b.courseId);
  const mainTrainerId = Number(b.mainTrainerId);

  if (!batchName || !courseId || !mainTrainerId) {
    res.status(400).json({ error: 'Batch Name, Course, and Main Trainer are required.' });
    return;
  }

  const course = db.prepare('SELECT course_code FROM courses WHERE id = ? AND deleted_at IS NULL').get(courseId) as
    | { course_code: string }
    | undefined;
  if (!course) {
    res.status(400).json({ error: 'Course not found' });
    return;
  }

  let versionId = b.courseVersionId ? Number(b.courseVersionId) : null;
  if (!versionId) {
    const defV = db
      .prepare('SELECT id FROM course_versions WHERE course_id = ? ORDER BY is_default DESC, id DESC LIMIT 1')
      .get(courseId) as { id: number } | undefined;
    if (!defV) {
      res.status(400).json({ error: 'Course has no active syllabus version.' });
      return;
    }
    versionId = defV.id;
  }

  const countRow = db.prepare('SELECT COUNT(*) as c FROM batches').get() as { c: number };
  const batchCode = String(b.batchCode || '').trim() || `CL-${course.course_code.slice(0, 4)}-${String(countRow.c + 10).padStart(2, '0')}`;
  const startDate = String(b.classStartDate || getReferenceDate());
  const endDate = String(b.expectedCompletionDate || startDate);

  const tx = db.transaction(() => {
    const batchId = Number(
      db
        .prepare(
          `INSERT INTO batches (
            batch_code, batch_name, course_id, course_version_id, description, batch_type, preferred_language, training_mode,
            enrollment_start_date, enrollment_closing_date, max_capacity, enrollment_status_override, enrollment_instructions,
            orientation_date, orientation_time, class_start_date, expected_completion_date,
            class_days, start_time, end_time, session_duration_minutes, time_zone,
            main_trainer_id, co_trainer_id, mentor_id, batch_status
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, '', ?, '10:00', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          batchCode,
          batchName,
          courseId,
          versionId,
          String(b.description || ''),
          String(b.batchType || 'Weekday'),
          String(b.preferredLanguage || 'English'),
          String(b.trainingMode || 'Online'),
          startDate,
          startDate,
          Number(b.maxCapacity || 25),
          startDate,
          startDate,
          endDate,
          String(b.classDays || 'Mon, Wed, Fri'),
          String(b.startTime || '19:00'),
          String(b.endTime || '21:00'),
          Number(b.sessionDurationMinutes || 120),
          String(b.timeZone || 'Asia/Kolkata'),
          mainTrainerId,
          b.coTrainerId ? Number(b.coTrainerId) : null,
          b.mentorId ? Number(b.mentorId) : null,
          String(b.batchStatus || 'Active')
        ).lastInsertRowid
    );

    db.prepare(
      'INSERT INTO batch_staff_assignments (batch_id, staff_role, trainer_id, assigned_from, is_current, notes) VALUES (?, ?, ?, ?, 1, ?)'
    ).run(batchId, 'main_trainer', mainTrainerId, getReferenceDate(), 'Assigned on batch creation');
    if (b.coTrainerId) {
      db.prepare(
        'INSERT INTO batch_staff_assignments (batch_id, staff_role, trainer_id, assigned_from, is_current, notes) VALUES (?, ?, ?, ?, 1, ?)'
      ).run(batchId, 'co_trainer', Number(b.coTrainerId), getReferenceDate(), 'Assigned on batch creation');
    }
    if (b.mentorId) {
      db.prepare(
        'INSERT INTO batch_staff_assignments (batch_id, staff_role, mentor_id, assigned_from, is_current, notes) VALUES (?, ?, ?, ?, 1, ?)'
      ).run(batchId, 'mentor', Number(b.mentorId), getReferenceDate(), 'Assigned on batch creation');
    }

    logAudit(req.user!.id, 'CREATE_BATCH', 'batches', batchId, null, { batchCode, batchName }, req.ip || '');
    return batchId;
  });

  try {
    const id = tx();
    res.status(201).json({ id, batchCode });
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to create batch' });
  }
});

router.post('/import', requireAuth, requirePermission('batches', 'create'), (req: AuthedRequest, res) => {
  const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
  if (rows.length === 0) {
    res.status(400).json({ error: 'No rows provided.' });
    return;
  }

  let imported = 0;
  const errors: Array<{ row: number; reason: string }> = [];

  const tx = db.transaction(() => {
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i] || {};
      const rowNum = i + 1;
      const batchName = String(r.batchName || r.batch_name || r['Batch Name'] || '').trim();
      const courseRef = String(r.courseCode || r.course || r.Course || '').trim();
      const trainerRef = String(r.mainTrainer || r.main_trainer || r['Main Trainer'] || '').trim();

      if (!batchName || !courseRef || !trainerRef) {
        errors.push({ row: rowNum, reason: 'Batch Name, Course, and Main Trainer are required.' });
        continue;
      }

      const course = db
        .prepare(
          `SELECT c.id, c.course_code,
                  (SELECT id FROM course_versions cv WHERE cv.course_id = c.id ORDER BY is_default DESC, id DESC LIMIT 1) as version_id
           FROM courses c
           WHERE c.deleted_at IS NULL AND (LOWER(c.course_code) = LOWER(?) OR LOWER(c.name) = LOWER(?) OR LOWER(c.short_label) = LOWER(?))`
        )
        .get(courseRef, courseRef, courseRef) as { id: number; course_code: string; version_id: number | null } | undefined;

      if (!course || !course.version_id) {
        errors.push({ row: rowNum, reason: `Course not found: ${courseRef}` });
        continue;
      }

      const trainer = db
        .prepare(
          `SELECT id FROM trainers
           WHERE deleted_at IS NULL AND (LOWER(email) = LOWER(?) OR LOWER(full_name) = LOWER(?) OR LOWER(trainer_code) = LOWER(?))`
        )
        .get(trainerRef, trainerRef, trainerRef) as { id: number } | undefined;
      if (!trainer) {
        errors.push({ row: rowNum, reason: `Main Trainer not found: ${trainerRef}` });
        continue;
      }

      const coRef = String(r.coTrainer || r.co_trainer || r['Co-Trainer'] || '').trim();
      const coTrainer = coRef
        ? (db
            .prepare(
              `SELECT id FROM trainers WHERE deleted_at IS NULL AND (LOWER(email) = LOWER(?) OR LOWER(full_name) = LOWER(?) OR LOWER(trainer_code) = LOWER(?))`
            )
            .get(coRef, coRef, coRef) as { id: number } | undefined)
        : undefined;

      const cnt = (db.prepare('SELECT COUNT(*) as c FROM batches').get() as { c: number }).c;
      const batchCode =
        String(r.batchCode || r.batch_code || r['Batch Code'] || '').trim() ||
        `CL-${course.course_code.slice(0, 4)}-${String(cnt + 10).padStart(2, '0')}`;

      const dupCode = db.prepare('SELECT id FROM batches WHERE batch_code = ?').get(batchCode);
      if (dupCode) {
        errors.push({ row: rowNum, reason: `Duplicate Batch Code: ${batchCode}` });
        continue;
      }

      const startDate = String(r.startDate || r.classStartDate || r['Start Date'] || getReferenceDate()).trim();
      const endDate = String(r.endDate || r.expectedCompletionDate || r['Expected End Date'] || startDate).trim();

      const bid = Number(
        db
          .prepare(
            `INSERT INTO batches (
              batch_code, batch_name, course_id, course_version_id, description, batch_type, preferred_language, training_mode,
              enrollment_start_date, enrollment_closing_date, max_capacity, orientation_date, orientation_time,
              class_start_date, expected_completion_date, class_days, start_time, end_time,
              main_trainer_id, co_trainer_id, batch_status
            ) VALUES (?, ?, ?, ?, ?, 'Weekday', 'English', ?, ?, ?, ?, ?, '10:00', ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            batchCode,
            batchName,
            course.id,
            course.version_id,
            String(r.description || ''),
            String(r.trainingMode || r.Mode || 'Online'),
            startDate,
            startDate,
            Number(r.maxCapacity || r.Capacity || 25),
            startDate,
            startDate,
            endDate,
            String(r.classDays || r['Class Days'] || 'Mon, Wed, Fri'),
            String(r.startTime || '19:00'),
            String(r.endTime || '21:00'),
            trainer.id,
            coTrainer?.id ?? null,
            String(r.status || r.Status || 'Active')
          ).lastInsertRowid
      );

      db.prepare(
        'INSERT INTO batch_staff_assignments (batch_id, staff_role, trainer_id, assigned_from, is_current, notes) VALUES (?, ?, ?, ?, 1, ?)'
      ).run(bid, 'main_trainer', trainer.id, startDate, 'Assigned via bulk import');
      if (coTrainer) {
        db.prepare(
          'INSERT INTO batch_staff_assignments (batch_id, staff_role, trainer_id, assigned_from, is_current, notes) VALUES (?, ?, ?, ?, 1, ?)'
        ).run(bid, 'co_trainer', coTrainer.id, startDate, 'Assigned via bulk import');
      }
      imported++;
    }
  });

  tx();
  logAudit(req.user!.id, 'IMPORT_BATCHES', 'batches', null, null, { imported, errorCount: errors.length }, req.ip || '');
  res.json({ imported, errors });
});

router.patch('/:id', requireAuth, requirePermission('batches', 'edit'), (req: AuthedRequest, res) => {
  const batchId = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM batches WHERE id = ? AND deleted_at IS NULL').get(batchId) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Batch not found' });
    return;
  }
  if (!canAccessBatch(req.user!, batchId)) {
    res.status(403).json({ error: 'Access denied' });
    return;
  }

  const b = req.body || {};

  const tx = db.transaction(() => {
    if (b.mainTrainerId && Number(b.mainTrainerId) !== Number(existing.main_trainer_id)) {
      db.prepare(
        "UPDATE batch_staff_assignments SET is_current = 0, assigned_to = date('now') WHERE batch_id = ? AND staff_role = 'main_trainer' AND is_current = 1"
      ).run(batchId);
      db.prepare(
        "INSERT INTO batch_staff_assignments (batch_id, staff_role, trainer_id, assigned_from, is_current, notes) VALUES (?, 'main_trainer', ?, date('now'), 1, 'Reassigned main trainer')"
      ).run(batchId, Number(b.mainTrainerId));
      db.prepare('UPDATE learners SET main_trainer_id = ? WHERE current_batch_id = ?').run(Number(b.mainTrainerId), batchId);
    }
    if (b.coTrainerId !== undefined && Number(b.coTrainerId || 0) !== Number(existing.co_trainer_id || 0)) {
      db.prepare(
        "UPDATE batch_staff_assignments SET is_current = 0, assigned_to = date('now') WHERE batch_id = ? AND staff_role = 'co_trainer' AND is_current = 1"
      ).run(batchId);
      if (b.coTrainerId) {
        db.prepare(
          "INSERT INTO batch_staff_assignments (batch_id, staff_role, trainer_id, assigned_from, is_current, notes) VALUES (?, 'co_trainer', ?, date('now'), 1, 'Assigned co-trainer')"
        ).run(batchId, Number(b.coTrainerId));
      }
      db.prepare('UPDATE learners SET co_trainer_id = ? WHERE current_batch_id = ?').run(
        b.coTrainerId ? Number(b.coTrainerId) : null,
        batchId
      );
    }
    if (b.mentorId !== undefined && Number(b.mentorId || 0) !== Number(existing.mentor_id || 0)) {
      db.prepare(
        "UPDATE batch_staff_assignments SET is_current = 0, assigned_to = date('now') WHERE batch_id = ? AND staff_role = 'mentor' AND is_current = 1"
      ).run(batchId);
      if (b.mentorId) {
        db.prepare(
          "INSERT INTO batch_staff_assignments (batch_id, staff_role, mentor_id, assigned_from, is_current, notes) VALUES (?, 'mentor', ?, date('now'), 1, 'Assigned mentor')"
        ).run(batchId, Number(b.mentorId));
      }
      db.prepare('UPDATE learners SET mentor_id = ? WHERE current_batch_id = ?').run(
        b.mentorId ? Number(b.mentorId) : null,
        batchId
      );
    }

    db.prepare(
      `UPDATE batches
       SET batch_name = COALESCE(?, batch_name),
           course_id = COALESCE(?, course_id),
           description = COALESCE(?, description),
           batch_type = COALESCE(?, batch_type),
           preferred_language = COALESCE(?, preferred_language),
           training_mode = COALESCE(?, training_mode),
           max_capacity = COALESCE(?, max_capacity),
           class_start_date = COALESCE(?, class_start_date),
           expected_completion_date = COALESCE(?, expected_completion_date),
           class_days = COALESCE(?, class_days),
           start_time = COALESCE(?, start_time),
           end_time = COALESCE(?, end_time),
           main_trainer_id = COALESCE(?, main_trainer_id),
           co_trainer_id = CASE WHEN ? THEN ? ELSE co_trainer_id END,
           mentor_id = CASE WHEN ? THEN ? ELSE mentor_id END,
           batch_status = COALESCE(?, batch_status),
           actual_completion_date = CASE WHEN ? = 'Completed' THEN COALESCE(actual_completion_date, date('now')) ELSE actual_completion_date END,
           updated_at = datetime('now')
       WHERE id = ?`
    ).run(
      b.batchName ?? null,
      b.courseId ? Number(b.courseId) : null,
      b.description ?? null,
      b.batchType ?? null,
      b.preferredLanguage ?? null,
      b.trainingMode ?? null,
      b.maxCapacity ? Number(b.maxCapacity) : null,
      b.classStartDate ?? null,
      b.expectedCompletionDate ?? null,
      b.classDays ?? null,
      b.startTime ?? null,
      b.endTime ?? null,
      b.mainTrainerId ? Number(b.mainTrainerId) : null,
      b.coTrainerId !== undefined ? 1 : 0,
      b.coTrainerId ? Number(b.coTrainerId) : null,
      b.mentorId !== undefined ? 1 : 0,
      b.mentorId ? Number(b.mentorId) : null,
      b.batchStatus ?? null,
      b.batchStatus ?? '',
      batchId
    );

    if (b.addLearnerId) {
      const lid = Number(b.addLearnerId);
      const already = db
        .prepare('SELECT id FROM batch_students WHERE batch_id = ? AND learner_id = ? AND is_current = 1')
        .get(batchId, lid);
      if (!already) {
        db.prepare(
          "UPDATE batch_students SET is_current = 0, removed_at = datetime('now'), status_in_batch = 'Transferred' WHERE learner_id = ? AND is_current = 1"
        ).run(lid);
        db.prepare(
          "INSERT INTO batch_students (batch_id, learner_id, assigned_at, is_current, status_in_batch) VALUES (?, ?, datetime('now'), 1, 'Enrolled')"
        ).run(batchId, lid);
        db.prepare(
          'UPDATE learners SET current_batch_id = ?, course_id = ?, main_trainer_id = ?, co_trainer_id = ?, mentor_id = ? WHERE id = ?'
        ).run(
          batchId,
          Number(b.courseId || existing.course_id),
          Number(b.mainTrainerId || existing.main_trainer_id),
          b.coTrainerId !== undefined ? (b.coTrainerId ? Number(b.coTrainerId) : null) : existing.co_trainer_id,
          b.mentorId !== undefined ? (b.mentorId ? Number(b.mentorId) : null) : existing.mentor_id,
          lid
        );
      }
    }

    logAudit(req.user!.id, 'UPDATE_BATCH', 'batches', batchId, { status: existing.batch_status }, b, req.ip || '');
  });

  tx();
  res.json({ ok: true });
});

router.post('/:id/learners', requireAuth, requirePermission('batches', 'manage_assignments'), (req: AuthedRequest, res) => {
  const batchId = Number(req.params.id);
  const batch = db
    .prepare('SELECT id, course_id, main_trainer_id, co_trainer_id, mentor_id FROM batches WHERE id = ? AND deleted_at IS NULL')
    .get(batchId) as
    | { id: number; course_id: number; main_trainer_id: number; co_trainer_id: number | null; mentor_id: number | null }
    | undefined;
  if (!batch) {
    res.status(404).json({ error: 'Batch not found' });
    return;
  }

  const ids: number[] = Array.isArray(req.body?.learnerIds)
    ? req.body.learnerIds.map((x: unknown) => Number(x)).filter(Boolean)
    : req.body?.learnerId
      ? [Number(req.body.learnerId)]
      : [];

  if (ids.length === 0) {
    res.status(400).json({ error: 'Select at least one learner to assign.' });
    return;
  }

  const tx = db.transaction(() => {
    for (const lid of ids) {
      const exists = db.prepare('SELECT id FROM learners WHERE id = ? AND deleted_at IS NULL').get(lid);
      if (!exists) continue;
      db.prepare(
        "UPDATE batch_students SET is_current = 0, removed_at = datetime('now'), status_in_batch = 'Transferred' WHERE learner_id = ? AND is_current = 1 AND batch_id != ?"
      ).run(lid, batchId);

      const already = db
        .prepare('SELECT id FROM batch_students WHERE batch_id = ? AND learner_id = ? AND is_current = 1')
        .get(batchId, lid);
      if (!already) {
        db.prepare(
          "INSERT INTO batch_students (batch_id, learner_id, assigned_at, is_current, status_in_batch) VALUES (?, ?, datetime('now'), 1, 'Enrolled')"
        ).run(batchId, lid);
      }

      db.prepare(
        `UPDATE learners
         SET current_batch_id = ?, course_id = ?, main_trainer_id = ?, co_trainer_id = ?, mentor_id = ?, updated_at = datetime('now')
         WHERE id = ?`
      ).run(batchId, batch.course_id, batch.main_trainer_id, batch.co_trainer_id, batch.mentor_id, lid);
    }
    logAudit(req.user!.id, 'ASSIGN_BATCH_LEARNERS', 'batches', batchId, null, { learnerIds: ids }, req.ip || '');
  });

  tx();
  res.json({ ok: true, assigned: ids.length });
});

router.delete('/:id/learners/:learnerId', requireAuth, requirePermission('batches', 'manage_assignments'), (req: AuthedRequest, res) => {
  const batchId = Number(req.params.id);
  const learnerId = Number(req.params.learnerId);

  const tx = db.transaction(() => {
    db.prepare(
      "UPDATE batch_students SET is_current = 0, removed_at = datetime('now'), status_in_batch = 'Removed' WHERE batch_id = ? AND learner_id = ? AND is_current = 1"
    ).run(batchId, learnerId);
    db.prepare(
      "UPDATE learners SET current_batch_id = NULL, main_trainer_id = NULL, co_trainer_id = NULL, mentor_id = NULL, updated_at = datetime('now') WHERE id = ? AND current_batch_id = ?"
    ).run(learnerId, batchId);
    logAudit(req.user!.id, 'REMOVE_BATCH_LEARNER', 'batches', batchId, { learnerId }, null, req.ip || '');
  });

  tx();
  res.json({ ok: true });
});

router.delete('/:id', requireAuth, requirePermission('batches', 'delete'), (req: AuthedRequest, res) => {
  const batchId = Number(req.params.id);
  const existing = db.prepare('SELECT id, batch_name FROM batches WHERE id = ? AND deleted_at IS NULL').get(batchId) as
    | { id: number; batch_name: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Batch not found' });
    return;
  }

  const tx = db.transaction(() => {
    db.prepare("UPDATE batches SET deleted_at = datetime('now'), batch_status = 'Cancelled', updated_at = datetime('now') WHERE id = ?").run(
      batchId
    );
    db.prepare("UPDATE batch_students SET is_current = 0, removed_at = datetime('now') WHERE batch_id = ? AND is_current = 1").run(batchId);
    db.prepare("UPDATE learners SET current_batch_id = NULL WHERE current_batch_id = ?").run(batchId);
    logAudit(req.user!.id, 'DELETE_BATCH', 'batches', batchId, existing, null, req.ip || '');
  });

  tx();
  res.json({ ok: true });
});

router.get('/:id/report', requireAuth, requirePermission('batches', 'export'), (req: AuthedRequest, res) => {
  const batchId = Number(req.params.id);
  if (!canAccessBatch(req.user!, batchId)) {
    res.status(403).json({ error: 'Access denied' });
    return;
  }
  const batch = db.prepare('SELECT batch_code, batch_name FROM batches WHERE id = ?').get(batchId) as
    | { batch_code: string; batch_name: string }
    | undefined;
  if (!batch) {
    res.status(404).json({ error: 'Batch not found' });
    return;
  }

  const rows = db
    .prepare(
      `SELECT l.student_id, l.full_name, l.email, l.phone, l.enrollment_status,
              COUNT(DISTINCT a.id) as sessions_recorded,
              SUM(CASE WHEN a.status = 'Present' THEN 1 ELSE 0 END) as present_count,
              SUM(CASE WHEN a.status = 'Absent' THEN 1 ELSE 0 END) as absent_count
       FROM batch_students bs
       JOIN learners l ON l.id = bs.learner_id
       LEFT JOIN attendance a ON a.learner_id = l.id
       WHERE bs.batch_id = ?
       GROUP BY l.id
       ORDER BY l.full_name`
    )
    .all(batchId) as Array<Record<string, unknown>>;

  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [
    ['Batch Code', 'Batch Name', 'Student ID', 'Learner Name', 'Email', 'Phone', 'Status', 'Present', 'Absent'].map(esc).join(','),
    ...rows.map((r) =>
      [batch.batch_code, batch.batch_name, r.student_id, r.full_name, r.email, r.phone, r.enrollment_status, r.present_count, r.absent_count]
        .map(esc)
        .join(',')
    ),
  ];

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${batch.batch_code}-report.csv"`);
  res.send(lines.join('\r\n'));
});

export default router;
