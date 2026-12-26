import { Router } from 'express';
import { asyncHandler, db, withTransaction } from '../db.ts';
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
import { newEnrollmentWindow, trainingCalendarDay, validateEnrollmentWindow } from '../batchEnrollmentWindow.ts';

const router = Router();

router.get(
  '/',
  requireAuth,
  requirePermission('batches', 'view'),
  asyncHandler(async (req: AuthedRequest, res) => {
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

    const rows = await db.query<Record<string, unknown>>(sql + ' ORDER BY b.id DESC', params);
    const filteredRows = rows.filter((b) => {
      if (!q) return true;
      const hay = [b.batch_name, b.batch_code, b.course_name, b.main_trainer_name, b.co_trainer_name, b.mentor_name]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });

    const enriched: Array<Record<string, unknown>> = await Promise.all(
      filteredRows.map(async (b) => {
        const batchId = Number(b.id);
        const batchLearnersRaw = await db.query<Record<string, unknown>>(
          `SELECT l.id, l.student_id, l.full_name, l.email, l.phone, l.enrollment_status, bs.status_in_batch
           FROM batch_students bs
           JOIN learners l ON l.id = bs.learner_id
           WHERE bs.batch_id = ? AND bs.is_current = 1 AND l.deleted_at IS NULL
           ORDER BY l.full_name`,
          [batchId]
        );

        const learners = await Promise.all(
          batchLearnersRaw.map(async (l) => {
            const m = await computeLearnerMetrics(Number(l.id));
            return {
              ...l,
              attendancePct: m.attendancePct,
              courseProgressPct: m.courseProgressPct,
            };
          })
        );

        const [totSesRow, compSesRow, totTopRow, covTopRow, attStats] = await Promise.all([
          db.queryOne<{ c: number }>(
            "SELECT COUNT(*) as c FROM class_sessions WHERE batch_id = ? AND session_status != 'Cancelled'",
            [batchId]
          ),
          db.queryOne<{ c: number }>(
            "SELECT COUNT(*) as c FROM class_sessions WHERE batch_id = ? AND session_status = 'Completed'",
            [batchId]
          ),
          db.queryOne<{ c: number }>(
            `SELECT COUNT(*) as c FROM course_topics ct
             JOIN course_modules cm ON cm.id = ct.module_id
             WHERE cm.course_version_id = ? AND ct.is_active = 1 AND cm.is_active = 1`,
            [Number(b.course_version_id)]
          ),
          db.queryOne<{ c: number }>(
            `SELECT COUNT(DISTINCT st.topic_id) as c
             FROM session_topics st
             JOIN class_sessions cs ON cs.id = st.session_id
             WHERE cs.batch_id = ? AND cs.session_status = 'Completed'`,
            [batchId]
          ),
          db.queryOne<{ total: number; attended: number | null }>(
            `SELECT COUNT(*) as total,
                    SUM(CASE WHEN a.status IN ('Present', 'Late', 'Excused') THEN 1 ELSE 0 END) as attended
             FROM attendance a
             JOIN class_sessions cs ON cs.id = a.session_id
             WHERE cs.batch_id = ?`,
            [batchId]
          ),
        ]);

        const totalSessions = Number(totSesRow?.c || 0);
        const completedSessions = Number(compSesRow?.c || 0);
        const totalTopics = Number(totTopRow?.c || 0);
        const coveredTopics = Number(covTopRow?.c || 0);
        const syllabusCoveragePct = totalTopics > 0 ? Math.round((coveredTopics / totalTopics) * 100) : 0;
        const attTotal = Number(attStats?.total || 0);
        const attAttended = Number(attStats?.attended || 0);
        const avgAttendancePct = attTotal > 0 ? Math.round((attAttended / attTotal) * 100) : 100;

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
      })
    );

    if (req.query.page !== undefined) {
      const page = Math.max(1, Number(req.query.page || 1));
      const pageSize = Math.min(100, Math.max(5, Number(req.query.pageSize || 20)));
      const total = enriched.length;
      const paged = enriched.slice((page - 1) * pageSize, page * pageSize);
      res.json({ batches: paged, total, page, pageSize });
      return;
    }

    res.json({ batches: enriched, total: enriched.length });
  })
);

router.get(
  '/export',
  requireAuth,
  requirePermission('batches', 'export'),
  asyncHandler(async (req: AuthedRequest, res) => {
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
    const rows = await db.query<Record<string, unknown>>(sql + ' ORDER BY b.id DESC', params);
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
  })
);

router.get(
  '/:id/delete-check',
  requireAuth,
  requirePermission('batches', 'delete'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const batchId = Number(req.params.id);
    const existing = await db.queryOne<{ id: number; batch_name: string }>(
      'SELECT id, batch_name FROM batches WHERE id = ? AND deleted_at IS NULL',
      [batchId]
    );
    if (!existing) {
      res.status(404).json({ error: 'Batch not found' });
      return;
    }
    const [activeLearnersRow, sessionsRow, attendanceRow] = await Promise.all([
      db.queryOne<{ c: number }>(
        'SELECT COUNT(*) as c FROM batch_students bs JOIN learners l ON l.id = bs.learner_id WHERE bs.batch_id = ? AND bs.is_current = 1 AND l.deleted_at IS NULL',
        [batchId]
      ),
      db.queryOne<{ c: number }>('SELECT COUNT(*) as c FROM class_sessions WHERE batch_id = ?', [batchId]),
      db.queryOne<{ c: number }>(
        'SELECT COUNT(*) as c FROM attendance a JOIN class_sessions cs ON cs.id = a.session_id WHERE cs.batch_id = ?',
        [batchId]
      ),
    ]);
    res.json({
      activeLearnersCount: Number(activeLearnersRow?.c || 0),
      sessionsCount: Number(sessionsRow?.c || 0),
      attendanceCount: Number(attendanceRow?.c || 0),
    });
  })
);

router.post(
  '/:id/today-session',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const batchId = Number(req.params.id);
    const user = req.user!;
    if (!hasPermission(user, 'sessions', 'create') && !hasPermission(user, 'attendance', 'edit')) {
      res.status(403).json({ error: 'Permission denied' });
      return;
    }
    if (!(await canAccessBatch(user, batchId))) {
      res.status(403).json({ error: 'Access denied to this batch.' });
      return;
    }

    const batch = await db.queryOne<{
      id: number;
      batch_code: string;
      batch_name: string;
      course_id: number;
      main_trainer_id: number;
      co_trainer_id: number | null;
      mentor_id: number | null;
      start_time: string;
      end_time: string;
    }>(
      `SELECT id, batch_code, batch_name, course_id, main_trainer_id, co_trainer_id, mentor_id, start_time, end_time
       FROM batches
       WHERE id = ? AND deleted_at IS NULL`,
      [batchId]
    );

    if (!batch) {
      res.status(404).json({ error: 'Batch not found' });
      return;
    }

    const today = getReferenceDate();
    const existing = await db.queryOne<{ id: number; session_code: string }>(
      `SELECT id, session_code
       FROM class_sessions
       WHERE batch_id = ? AND session_date = ? AND session_status != 'Cancelled'
       ORDER BY id DESC LIMIT 1`,
      [batchId, today]
    );

    if (existing) {
      res.json({ sessionId: existing.id, sessionCode: existing.session_code, created: false });
      return;
    }

    const cntRow = await db.queryOne<{ c: number }>('SELECT COUNT(*) as c FROM class_sessions WHERE batch_id = ?', [batchId]);
    const cnt = Number(cntRow?.c || 0);
    const sessionCode = `SES-${String(batch.batch_code).replace('CL-', '')}-${String(cnt + 1).padStart(2, '0')}`;
    const sessionTitle = `Session - ${today}`;

    const ins = await db.execute(
      `INSERT INTO class_sessions (
        session_code, batch_id, course_id, session_date, start_time, end_time,
        main_trainer_id, co_trainer_id, mentor_id, session_title, session_status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'In Progress')`,
      [
        sessionCode,
        batchId,
        batch.course_id,
        today,
        batch.start_time || '19:00',
        batch.end_time || '21:00',
        batch.main_trainer_id,
        batch.co_trainer_id,
        batch.mentor_id,
        sessionTitle,
      ]
    );
    const sid = ins.insertId;

    await logAudit(user.id, 'CREATE_TODAY_SESSION', 'class_sessions', sid, null, { batchId, sessionCode, today }, req.ip || '');
    res.status(201).json({ sessionId: sid, sessionCode, created: true });
  })
);

router.get(
  '/:id',
  requireAuth,
  requirePermission('batches', 'view'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const batchId = Number(req.params.id);
    if (!(await canAccessBatch(req.user!, batchId))) {
      res.status(403).json({ error: 'Access denied to this batch.' });
      return;
    }

    const batch = await db.queryOne<Record<string, unknown>>(
      `SELECT b.*, c.name as course_name, c.short_label as course_short, c.course_code, cv.version_label as syllabus_version,
              mt.full_name as main_trainer_name, ct.full_name as co_trainer_name, mn.full_name as mentor_name
       FROM batches b
       JOIN courses c ON c.id = b.course_id
       JOIN course_versions cv ON cv.id = b.course_version_id
       JOIN trainers mt ON mt.id = b.main_trainer_id
       LEFT JOIN trainers ct ON ct.id = b.co_trainer_id
       LEFT JOIN mentors mn ON mn.id = b.mentor_id
       WHERE b.id = ? AND b.deleted_at IS NULL`,
      [batchId]
    );

    if (!batch) {
      res.status(404).json({ error: 'Batch not found' });
      return;
    }

    const [learnersRaw, sessions, staffHistory, syllabusTopics, attAgg] = await Promise.all([
      db.query<Record<string, unknown>>(
        `SELECT l.id, l.student_id, l.full_name, l.email, l.phone, l.enrollment_status,
                bs.assigned_at, bs.status_in_batch
         FROM batch_students bs
         JOIN learners l ON l.id = bs.learner_id
         WHERE bs.batch_id = ? AND bs.is_current = 1 AND l.deleted_at IS NULL
         ORDER BY l.full_name`,
        [batchId]
      ),
      db.query<Record<string, unknown>>(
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
         ORDER BY cs.session_date DESC, cs.id DESC`,
        [batchId]
      ),
      db.query(
        `SELECT bsa.*, t.full_name as trainer_name, m.full_name as mentor_name
         FROM batch_staff_assignments bsa
         LEFT JOIN trainers t ON t.id = bsa.trainer_id
         LEFT JOIN mentors m ON m.id = bsa.mentor_id
         WHERE bsa.batch_id = ?
         ORDER BY bsa.created_at DESC`,
        [batchId]
      ),
      db.query(
        `SELECT ct.*, cm.title as module_name, cm.sequence_no as module_seq,
                EXISTS(
                  SELECT 1 FROM session_topics st
                  JOIN class_sessions cs ON cs.id = st.session_id
                  WHERE st.topic_id = ct.id AND cs.batch_id = ? AND cs.session_status = 'Completed'
                ) as is_covered
         FROM course_topics ct
         JOIN course_modules cm ON cm.id = ct.module_id
         WHERE cm.course_version_id = ? AND ct.is_active = 1 AND cm.is_active = 1
         ORDER BY cm.sequence_no, ct.sequence_no`,
        [batchId, Number(batch.course_version_id)]
      ),
      db.queryOne<{
        total: number;
        present_cnt: number | null;
        absent_cnt: number | null;
        late_cnt: number | null;
        excused_cnt: number | null;
      }>(
        `SELECT COUNT(*) as total,
                SUM(CASE WHEN a.status = 'Present' THEN 1 ELSE 0 END) as present_cnt,
                SUM(CASE WHEN a.status = 'Absent' THEN 1 ELSE 0 END) as absent_cnt,
                SUM(CASE WHEN a.status = 'Late' THEN 1 ELSE 0 END) as late_cnt,
                SUM(CASE WHEN a.status = 'Excused' THEN 1 ELSE 0 END) as excused_cnt
         FROM attendance a
         JOIN class_sessions cs ON cs.id = a.session_id
         WHERE cs.batch_id = ? AND cs.session_status != 'Cancelled'`,
        [batchId]
      ),
    ]);

    const learners = await Promise.all(
      learnersRaw.map(async (l) => {
        const m = await computeLearnerMetrics(Number(l.id));
        return {
          ...l,
          attendancePct: m.attendancePct,
          courseProgressPct: m.courseProgressPct,
        };
      })
    );

    const totalPresent = Number(attAgg?.present_cnt || 0);
    const totalAbsent = Number(attAgg?.absent_cnt || 0);
    const totalLate = Number(attAgg?.late_cnt || 0);
    const totalExcused = Number(attAgg?.excused_cnt || 0);
    const totalAtt = Number(attAgg?.total || 0);
    const avgAttendancePct =
      totalAtt > 0 ? Math.round(((totalPresent + totalLate * 0.75 + totalExcused) / totalAtt) * 100) : null;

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
  })
);

router.post(
  '/',
  requireAuth,
  requirePermission('batches', 'create'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const b = req.body || {};
    const batchName = String(b.batchName || '').trim();
    const courseId = Number(b.courseId);
    const mainTrainerId = Number(b.mainTrainerId);

    if (!batchName || !courseId || !mainTrainerId) {
      res.status(400).json({ error: 'Batch Name, Course, and Main Trainer are required.' });
      return;
    }

    const course = await db.queryOne<{ course_code: string }>(
      'SELECT course_code FROM courses WHERE id = ? AND deleted_at IS NULL',
      [courseId]
    );
    if (!course) {
      res.status(400).json({ error: 'Course not found' });
      return;
    }

    let versionId = b.courseVersionId ? Number(b.courseVersionId) : null;
    if (!versionId) {
      const defV = await db.queryOne<{ id: number }>(
        'SELECT id FROM course_versions WHERE course_id = ? ORDER BY is_default DESC, id DESC LIMIT 1',
        [courseId]
      );
      if (!defV) {
        res.status(400).json({ error: 'Course has no active syllabus version.' });
        return;
      }
      versionId = defV.id;
    }

    const countRow = await db.queryOne<{ c: number }>('SELECT COUNT(*) as c FROM batches');
    const batchCode =
      String(b.batchCode || '').trim() ||
      `CL-${course.course_code.slice(0, 4)}-${String(Number(countRow?.c || 0) + 10).padStart(2, '0')}`;
    const startDate = String(b.classStartDate || trainingCalendarDay());
    const endDate = String(b.expectedCompletionDate || startDate);

    try {
      const window = newEnrollmentWindow(startDate,b.enrollmentStartDate,b.enrollmentClosingDate);
      const id = await withTransaction(async (tx) => {
        const ins = await tx.execute(
          `INSERT INTO batches (
            batch_code, batch_name, course_id, course_version_id, description, batch_type, preferred_language, training_mode,
            enrollment_start_date, enrollment_closing_date, max_capacity, enrollment_status_override, enrollment_instructions,
            orientation_date, orientation_time, class_start_date, expected_completion_date,
            class_days, start_time, end_time, session_duration_minutes, time_zone,
            main_trainer_id, co_trainer_id, mentor_id, batch_status
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, '', ?, '10:00', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            batchCode,
            batchName,
            courseId,
            versionId,
            String(b.description || ''),
            String(b.batchType || 'Weekday'),
            String(b.preferredLanguage || 'English'),
            String(b.trainingMode || 'Online'),
            window.open,
            window.close,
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
            String(b.batchStatus || 'Active'),
          ]
        );
        const batchId = ins.insertId;

        await tx.execute(
          'INSERT INTO batch_staff_assignments (batch_id, staff_role, trainer_id, assigned_from, is_current, notes) VALUES (?, ?, ?, ?, 1, ?)',
          [batchId, 'main_trainer', mainTrainerId, getReferenceDate(), 'Assigned on batch creation']
        );
        if (b.coTrainerId) {
          await tx.execute(
            'INSERT INTO batch_staff_assignments (batch_id, staff_role, trainer_id, assigned_from, is_current, notes) VALUES (?, ?, ?, ?, 1, ?)',
            [batchId, 'co_trainer', Number(b.coTrainerId), getReferenceDate(), 'Assigned on batch creation']
          );
        }
        if (b.mentorId) {
          await tx.execute(
            'INSERT INTO batch_staff_assignments (batch_id, staff_role, mentor_id, assigned_from, is_current, notes) VALUES (?, ?, ?, ?, 1, ?)',
            [batchId, 'mentor', Number(b.mentorId), getReferenceDate(), 'Assigned on batch creation']
          );
        }

        return batchId;
      });

      await logAudit(req.user!.id, 'CREATE_BATCH', 'batches', id, null, { batchCode, batchName }, req.ip || '');
      res.status(201).json({ id, batchCode });
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to create batch' });
    }
  })
);

router.post(
  '/import',
  requireAuth,
  requirePermission('batches', 'create'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    if (rows.length === 0) {
      res.status(400).json({ error: 'No rows provided.' });
      return;
    }

    let imported = 0;
    const errors: Array<{ row: number; reason: string }> = [];

    await withTransaction(async (tx) => {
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

        const course = await tx.queryOne<{ id: number; course_code: string; version_id: number | null }>(
          `SELECT c.id, c.course_code,
                  (SELECT id FROM course_versions cv WHERE cv.course_id = c.id ORDER BY is_default DESC, id DESC LIMIT 1) as version_id
           FROM courses c
           WHERE c.deleted_at IS NULL AND (LOWER(c.course_code) = LOWER(?) OR LOWER(c.name) = LOWER(?) OR LOWER(c.short_label) = LOWER(?))`,
          [courseRef, courseRef, courseRef]
        );

        if (!course || !course.version_id) {
          errors.push({ row: rowNum, reason: `Course not found: ${courseRef}` });
          continue;
        }

        const trainer = await tx.queryOne<{ id: number }>(
          `SELECT id FROM trainers
           WHERE deleted_at IS NULL AND (LOWER(email) = LOWER(?) OR LOWER(full_name) = LOWER(?) OR LOWER(trainer_code) = LOWER(?))`,
          [trainerRef, trainerRef, trainerRef]
        );
        if (!trainer) {
          errors.push({ row: rowNum, reason: `Main Trainer not found: ${trainerRef}` });
          continue;
        }

        const coRef = String(r.coTrainer || r.co_trainer || r['Co-Trainer'] || '').trim();
        const coTrainer = coRef
          ? await tx.queryOne<{ id: number }>(
              `SELECT id FROM trainers WHERE deleted_at IS NULL AND (LOWER(email) = LOWER(?) OR LOWER(full_name) = LOWER(?) OR LOWER(trainer_code) = LOWER(?))`,
              [coRef, coRef, coRef]
            )
          : undefined;

        const cntRow = await tx.queryOne<{ c: number }>('SELECT COUNT(*) as c FROM batches');
        const batchCode =
          String(r.batchCode || r.batch_code || r['Batch Code'] || '').trim() ||
          `CL-${course.course_code.slice(0, 4)}-${String(Number(cntRow?.c || 0) + 10).padStart(2, '0')}`;

        const dupCode = await tx.queryOne<{ id: number }>('SELECT id FROM batches WHERE batch_code = ?', [batchCode]);
        if (dupCode) {
          errors.push({ row: rowNum, reason: `Duplicate Batch Code: ${batchCode}` });
          continue;
        }

        const startDate = String(r.startDate || r.classStartDate || r['Start Date'] || trainingCalendarDay()).trim();
        const endDate = String(r.endDate || r.expectedCompletionDate || r['Expected End Date'] || startDate).trim();
        let importWindow: { open: string; close: string };
        try {
          importWindow = newEnrollmentWindow(startDate,
            String(r.enrollmentStartDate || r['Enrollment Opens'] || '').trim() || undefined,
            String(r.enrollmentClosingDate || r['Enrollment Closes'] || '').trim() || undefined);
        } catch (err) {
          errors.push({row:rowNum,reason:err instanceof Error?err.message:'Invalid enrollment window.'});
          continue;
        }


        const ins = await tx.execute(
          `INSERT INTO batches (
            batch_code, batch_name, course_id, course_version_id, description, batch_type, preferred_language, training_mode,
            enrollment_start_date, enrollment_closing_date, max_capacity, orientation_date, orientation_time,
            class_start_date, expected_completion_date, class_days, start_time, end_time,
            main_trainer_id, co_trainer_id, batch_status
          ) VALUES (?, ?, ?, ?, ?, 'Weekday', 'English', ?, ?, ?, ?, ?, '10:00', ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            batchCode,
            batchName,
            course.id,
            course.version_id,
            String(r.description || ''),
            String(r.trainingMode || r.Mode || 'Online'),
            importWindow.open,
            importWindow.close,
            Number(r.maxCapacity || r.Capacity || 25),
            startDate,
            startDate,
            endDate,
            String(r.classDays || r['Class Days'] || 'Mon, Wed, Fri'),
            String(r.startTime || '19:00'),
            String(r.endTime || '21:00'),
            trainer.id,
            coTrainer?.id ?? null,
            String(r.status || r.Status || 'Active'),
          ]
        );
        const bid = ins.insertId;

        await tx.execute(
          'INSERT INTO batch_staff_assignments (batch_id, staff_role, trainer_id, assigned_from, is_current, notes) VALUES (?, ?, ?, ?, 1, ?)',
          [bid, 'main_trainer', trainer.id, startDate, 'Assigned via bulk import']
        );
        if (coTrainer) {
          await tx.execute(
            'INSERT INTO batch_staff_assignments (batch_id, staff_role, trainer_id, assigned_from, is_current, notes) VALUES (?, ?, ?, ?, 1, ?)',
            [bid, 'co_trainer', coTrainer.id, startDate, 'Assigned via bulk import']
          );
        }
        imported++;
      }
    });

    await logAudit(req.user!.id, 'IMPORT_BATCHES', 'batches', null, null, { imported, errorCount: errors.length }, req.ip || '');
    res.json({ imported, errors });
  })
);

router.patch(
  '/:id',
  requireAuth,
  requirePermission('batches', 'edit'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const batchId = Number(req.params.id);
    const existing = await db.queryOne<Record<string, unknown>>('SELECT * FROM batches WHERE id = ? AND deleted_at IS NULL', [
      batchId,
    ]);
    if (!existing) {
      res.status(404).json({ error: 'Batch not found' });
      return;
    }
    if (!(await canAccessBatch(req.user!, batchId))) {
      res.status(403).json({ error: 'Access denied' });
      return;
    }

    const b = req.body || {};
    let enrollmentWindow: { open: string; close: string } | null = null;
    if (b.enrollmentStartDate !== undefined || b.enrollmentClosingDate !== undefined) {
      try {
        enrollmentWindow = validateEnrollmentWindow(
          b.enrollmentStartDate ?? existing.enrollment_start_date,
          b.enrollmentClosingDate ?? existing.enrollment_closing_date
        );
      } catch (err) {
        res.status(400).json({error:err instanceof Error?err.message:'Invalid enrollment window.'});return;
      }
    }

    await withTransaction(async (tx) => {
      if (b.mainTrainerId && Number(b.mainTrainerId) !== Number(existing.main_trainer_id)) {
        await tx.execute(
          "UPDATE batch_staff_assignments SET is_current = 0, assigned_to = CURDATE() WHERE batch_id = ? AND staff_role = 'main_trainer' AND is_current = 1",
          [batchId]
        );
        await tx.execute(
          "INSERT INTO batch_staff_assignments (batch_id, staff_role, trainer_id, assigned_from, is_current, notes) VALUES (?, 'main_trainer', ?, CURDATE(), 1, 'Reassigned main trainer')",
          [batchId, Number(b.mainTrainerId)]
        );
        await tx.execute('UPDATE learners SET main_trainer_id = ? WHERE current_batch_id = ?', [
          Number(b.mainTrainerId),
          batchId,
        ]);
      }
      if (b.coTrainerId !== undefined && Number(b.coTrainerId || 0) !== Number(existing.co_trainer_id || 0)) {
        await tx.execute(
          "UPDATE batch_staff_assignments SET is_current = 0, assigned_to = CURDATE() WHERE batch_id = ? AND staff_role = 'co_trainer' AND is_current = 1",
          [batchId]
        );
        if (b.coTrainerId) {
          await tx.execute(
            "INSERT INTO batch_staff_assignments (batch_id, staff_role, trainer_id, assigned_from, is_current, notes) VALUES (?, 'co_trainer', ?, CURDATE(), 1, 'Assigned co-trainer')",
            [batchId, Number(b.coTrainerId)]
          );
        }
        await tx.execute('UPDATE learners SET co_trainer_id = ? WHERE current_batch_id = ?', [
          b.coTrainerId ? Number(b.coTrainerId) : null,
          batchId,
        ]);
      }
      if (b.mentorId !== undefined && Number(b.mentorId || 0) !== Number(existing.mentor_id || 0)) {
        await tx.execute(
          "UPDATE batch_staff_assignments SET is_current = 0, assigned_to = CURDATE() WHERE batch_id = ? AND staff_role = 'mentor' AND is_current = 1",
          [batchId]
        );
        if (b.mentorId) {
          await tx.execute(
            "INSERT INTO batch_staff_assignments (batch_id, staff_role, mentor_id, assigned_from, is_current, notes) VALUES (?, 'mentor', ?, CURDATE(), 1, 'Assigned mentor')",
            [batchId, Number(b.mentorId)]
          );
        }
        await tx.execute('UPDATE learners SET mentor_id = ? WHERE current_batch_id = ?', [
          b.mentorId ? Number(b.mentorId) : null,
          batchId,
        ]);
      }

      await tx.execute(
        `UPDATE batches
         SET batch_name = COALESCE(?, batch_name),
             course_id = COALESCE(?, course_id),
             description = COALESCE(?, description),
             batch_type = COALESCE(?, batch_type),
             preferred_language = COALESCE(?, preferred_language),
             training_mode = COALESCE(?, training_mode),
             max_capacity = COALESCE(?, max_capacity),
             enrollment_start_date = COALESCE(?, enrollment_start_date),
             enrollment_closing_date = COALESCE(?, enrollment_closing_date),
             class_start_date = COALESCE(?, class_start_date),
             expected_completion_date = COALESCE(?, expected_completion_date),
             class_days = COALESCE(?, class_days),
             start_time = COALESCE(?, start_time),
             end_time = COALESCE(?, end_time),
             main_trainer_id = COALESCE(?, main_trainer_id),
             co_trainer_id = CASE WHEN ? = 1 THEN ? ELSE co_trainer_id END,
             mentor_id = CASE WHEN ? = 1 THEN ? ELSE mentor_id END,
             batch_status = COALESCE(?, batch_status),
             actual_completion_date = CASE WHEN ? = 'Completed' THEN COALESCE(actual_completion_date, CURDATE()) ELSE actual_completion_date END,
             updated_at = NOW()
         WHERE id = ?`,
        [
          b.batchName ?? null,
          b.courseId ? Number(b.courseId) : null,
          b.description ?? null,
          b.batchType ?? null,
          b.preferredLanguage ?? null,
          b.trainingMode ?? null,
          b.maxCapacity ? Number(b.maxCapacity) : null,
          enrollmentWindow?.open ?? null,
          enrollmentWindow?.close ?? null,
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
          batchId,
        ]
      );

      if (b.addLearnerId) {
        const lid = Number(b.addLearnerId);
        const already = await tx.queryOne<{ id: number }>(
          'SELECT id FROM batch_students WHERE batch_id = ? AND learner_id = ? AND is_current = 1',
          [batchId, lid]
        );
        if (!already) {
          await tx.execute(
            "UPDATE batch_students SET is_current = 0, removed_at = NOW(), status_in_batch = 'Transferred' WHERE learner_id = ? AND is_current = 1",
            [lid]
          );
          await tx.execute(
            "INSERT INTO batch_students (batch_id, learner_id, assigned_at, is_current, status_in_batch) VALUES (?, ?, NOW(), 1, 'Enrolled')",
            [batchId, lid]
          );
          await tx.execute(
            'UPDATE learners SET current_batch_id = ?, course_id = ?, main_trainer_id = ?, co_trainer_id = ?, mentor_id = ? WHERE id = ?',
            [
              batchId,
              Number(b.courseId || existing.course_id),
              Number(b.mainTrainerId || existing.main_trainer_id),
              b.coTrainerId !== undefined ? (b.coTrainerId ? Number(b.coTrainerId) : null) : existing.co_trainer_id,
              b.mentorId !== undefined ? (b.mentorId ? Number(b.mentorId) : null) : existing.mentor_id,
              lid,
            ]
          );
        }
      }
    });

    await logAudit(req.user!.id, 'UPDATE_BATCH', 'batches', batchId, { status: existing.batch_status }, b, req.ip || '');
    res.json({ ok: true });
  })
);

router.post(
  '/:id/learners',
  requireAuth,
  requirePermission('batches', 'manage_assignments'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const batchId = Number(req.params.id);
    const batch = await db.queryOne<{
      id: number;
      course_id: number;
      main_trainer_id: number;
      co_trainer_id: number | null;
      mentor_id: number | null;
    }>('SELECT id, course_id, main_trainer_id, co_trainer_id, mentor_id FROM batches WHERE id = ? AND deleted_at IS NULL', [
      batchId,
    ]);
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

    await withTransaction(async (tx) => {
      for (const lid of ids) {
        const exists = await tx.queryOne<{ id: number }>(
          'SELECT id FROM learners WHERE id = ? AND deleted_at IS NULL',
          [lid]
        );
        if (!exists) continue;
        await tx.execute(
          "UPDATE batch_students SET is_current = 0, removed_at = NOW(), status_in_batch = 'Transferred' WHERE learner_id = ? AND is_current = 1 AND batch_id != ?",
          [lid, batchId]
        );

        const already = await tx.queryOne<{ id: number }>(
          'SELECT id FROM batch_students WHERE batch_id = ? AND learner_id = ? AND is_current = 1',
          [batchId, lid]
        );
        if (!already) {
          await tx.execute(
            "INSERT INTO batch_students (batch_id, learner_id, assigned_at, is_current, status_in_batch) VALUES (?, ?, NOW(), 1, 'Enrolled')",
            [batchId, lid]
          );
        }

        await tx.execute(
          `UPDATE learners
           SET current_batch_id = ?, course_id = ?, main_trainer_id = ?, co_trainer_id = ?, mentor_id = ?, updated_at = NOW()
           WHERE id = ?`,
          [batchId, batch.course_id, batch.main_trainer_id, batch.co_trainer_id, batch.mentor_id, lid]
        );
      }
    });

    await logAudit(req.user!.id, 'ASSIGN_BATCH_LEARNERS', 'batches', batchId, null, { learnerIds: ids }, req.ip || '');
    res.json({ ok: true, assigned: ids.length });
  })
);

router.delete(
  '/:id/learners/:learnerId',
  requireAuth,
  requirePermission('batches', 'manage_assignments'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const batchId = Number(req.params.id);
    const learnerId = Number(req.params.learnerId);

    await withTransaction(async (tx) => {
      await tx.execute(
        "UPDATE batch_students SET is_current = 0, removed_at = NOW(), status_in_batch = 'Removed' WHERE batch_id = ? AND learner_id = ? AND is_current = 1",
        [batchId, learnerId]
      );
      await tx.execute(
        'UPDATE learners SET current_batch_id = NULL, main_trainer_id = NULL, co_trainer_id = NULL, mentor_id = NULL, updated_at = NOW() WHERE id = ? AND current_batch_id = ?',
        [learnerId, batchId]
      );
    });

    await logAudit(req.user!.id, 'REMOVE_BATCH_LEARNER', 'batches', batchId, { learnerId }, null, req.ip || '');
    res.json({ ok: true });
  })
);

router.delete(
  '/:id',
  requireAuth,
  requirePermission('batches', 'delete'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const batchId = Number(req.params.id);
    const existing = await db.queryOne<{ id: number; batch_name: string }>(
      'SELECT id, batch_name FROM batches WHERE id = ? AND deleted_at IS NULL',
      [batchId]
    );
    if (!existing) {
      res.status(404).json({ error: 'Batch not found' });
      return;
    }

    await withTransaction(async (tx) => {
      await tx.execute("UPDATE batches SET deleted_at = NOW(), batch_status = 'Cancelled', updated_at = NOW() WHERE id = ?", [
        batchId,
      ]);
      await tx.execute('UPDATE batch_students SET is_current = 0, removed_at = NOW() WHERE batch_id = ? AND is_current = 1', [
        batchId,
      ]);
      await tx.execute('UPDATE learners SET current_batch_id = NULL WHERE current_batch_id = ?', [batchId]);
    });

    await logAudit(req.user!.id, 'DELETE_BATCH', 'batches', batchId, existing, null, req.ip || '');
    res.json({ ok: true });
  })
);

router.get(
  '/:id/report',
  requireAuth,
  requirePermission('batches', 'export'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const batchId = Number(req.params.id);
    if (!(await canAccessBatch(req.user!, batchId))) {
      res.status(403).json({ error: 'Access denied' });
      return;
    }
    const batch = await db.queryOne<{ batch_code: string; batch_name: string }>(
      'SELECT batch_code, batch_name FROM batches WHERE id = ?',
      [batchId]
    );
    if (!batch) {
      res.status(404).json({ error: 'Batch not found' });
      return;
    }

    const rows = await db.query<Record<string, unknown>>(
      `SELECT l.student_id, l.full_name, l.email, l.phone, l.enrollment_status,
              COUNT(DISTINCT a.id) as sessions_recorded,
              SUM(CASE WHEN a.status = 'Present' THEN 1 ELSE 0 END) as present_count,
              SUM(CASE WHEN a.status = 'Absent' THEN 1 ELSE 0 END) as absent_count
       FROM batch_students bs
       JOIN learners l ON l.id = bs.learner_id
       LEFT JOIN attendance a ON a.learner_id = l.id
       WHERE bs.batch_id = ?
       GROUP BY l.id, l.student_id, l.full_name, l.email, l.phone, l.enrollment_status
       ORDER BY l.full_name`,
      [batchId]
    );

    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [
      ['Batch Code', 'Batch Name', 'Student ID', 'Learner Name', 'Email', 'Phone', 'Status', 'Present', 'Absent']
        .map(esc)
        .join(','),
      ...rows.map((r) =>
        [
          batch.batch_code,
          batch.batch_name,
          r.student_id,
          r.full_name,
          r.email,
          r.phone,
          r.enrollment_status,
          r.present_count,
          r.absent_count,
        ]
          .map(esc)
          .join(',')
      ),
    ];

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${batch.batch_code}-report.csv"`);
    res.send(lines.join('\r\n'));
  })
);

export default router;
