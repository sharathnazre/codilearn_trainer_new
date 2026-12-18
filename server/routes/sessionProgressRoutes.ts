import { Router } from 'express';
import { db } from '../db.ts';
import {
  type AuthedRequest,
  canAccessBatch,
  canAccessLearner,
  getModuleScope,
  logAudit,
  requireAuth,
  requirePermission,
} from '../auth.ts';
import {
  computeLearnerMetrics,
  getReferenceDate,
  getSettingsMap,
  saveSessionAttendanceTx,
} from '../domainHelpers.ts';

const router = Router();

// ==================== DASHBOARD ====================
router.get('/dashboard', requireAuth, requirePermission('dashboard', 'view'), (req: AuthedRequest, res) => {
  const user = req.user!;
  const today = getReferenceDate();
  const settings = getSettingsMap();
  const attendanceThreshold = Number(settings.attendanceThreshold ?? 75);

  const learnerScope = getModuleScope(user, 'learners');
  const batchScope = getModuleScope(user, 'batches');
  const sessionScope = getModuleScope(user, 'sessions');

  // Learners scoped query
  let learnerSql = `
    SELECT l.*, c.name as course_name, c.short_label as course_short, b.batch_name,
           COALESCE(bmt.full_name, mt.full_name) as main_trainer_name
    FROM learners l
    JOIN courses c ON c.id = l.course_id
    LEFT JOIN batches b ON b.id = l.current_batch_id
    LEFT JOIN trainers bmt ON bmt.id = b.main_trainer_id
    LEFT JOIN trainers mt ON mt.id = l.main_trainer_id
    WHERE l.deleted_at IS NULL
  `;
  const lParams: unknown[] = [];
  if (learnerScope === 'none') {
    learnerSql += ' AND 1=0';
  } else if (learnerScope === 'own') {
    learnerSql += ' AND l.id = ?';
    lParams.push(user.learnerId ?? -1);
  } else if (learnerScope === 'assigned') {
    if (user.trainerId) {
      learnerSql += ' AND (b.main_trainer_id = ? OR b.co_trainer_id = ? OR l.main_trainer_id = ? OR l.co_trainer_id = ?)';
      lParams.push(user.trainerId, user.trainerId, user.trainerId, user.trainerId);
    } else if (user.mentorId) {
      learnerSql += ' AND (b.mentor_id = ? OR l.mentor_id = ?)';
      lParams.push(user.mentorId, user.mentorId);
    } else if (user.learnerId) {
      learnerSql += ' AND l.id = ?';
      lParams.push(user.learnerId);
    } else {
      learnerSql += ' AND 1=0';
    }
  }
  const learnersRaw = db.prepare(learnerSql + ' ORDER BY l.id DESC').all(...lParams) as Array<Record<string, unknown>>;
  const learnersEnriched: Array<Record<string, any>> = learnersRaw.map((l) => ({
    ...l,
    ...computeLearnerMetrics(Number(l.id)),
  }));

  // Batches scoped query
  let batchSql = `
    SELECT b.*, c.name as course_name, c.short_label as course_short,
           mt.full_name as main_trainer_name, ct.full_name as co_trainer_name, mn.full_name as mentor_name
    FROM batches b
    JOIN courses c ON c.id = b.course_id
    JOIN trainers mt ON mt.id = b.main_trainer_id
    LEFT JOIN trainers ct ON ct.id = b.co_trainer_id
    LEFT JOIN mentors mn ON mn.id = b.mentor_id
    WHERE b.deleted_at IS NULL
  `;
  const bParams: unknown[] = [];
  if (batchScope === 'none') {
    batchSql += ' AND 1=0';
  } else if (batchScope === 'assigned' || batchScope === 'own') {
    if (user.trainerId) {
      batchSql += ' AND (b.main_trainer_id = ? OR b.co_trainer_id = ?)';
      bParams.push(user.trainerId, user.trainerId);
    } else if (user.mentorId) {
      batchSql += ' AND b.mentor_id = ?';
      bParams.push(user.mentorId);
    } else if (user.learnerId) {
      batchSql += ' AND b.id = (SELECT current_batch_id FROM learners WHERE id = ? AND deleted_at IS NULL)';
      bParams.push(user.learnerId);
    } else {
      batchSql += ' AND 1=0';
    }
  }
  const batchesRaw = db.prepare(batchSql + ' ORDER BY b.id DESC').all(...bParams) as Array<Record<string, unknown>>;

  const batchOverview: Array<Record<string, any>> = batchesRaw.map((b) => {
    const bid = Number(b.id);
    const learnersCount = (
      db
        .prepare(
          "SELECT COUNT(*) as c FROM batch_students bs JOIN learners l ON l.id = bs.learner_id WHERE bs.batch_id = ? AND bs.is_current = 1 AND l.deleted_at IS NULL"
        )
        .get(bid) as { c: number }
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
        .get(bid) as { c: number }
    ).c;
    const progressPct = totalTopics > 0 ? Math.round((coveredTopics / totalTopics) * 100) : 0;

    const attStats = db
      .prepare(
        `SELECT COUNT(*) as total,
                SUM(CASE WHEN a.status = 'Present' THEN 1 WHEN a.status = 'Late' THEN 0.75 WHEN a.status = 'Excused' THEN 1 ELSE 0 END) as weighted
         FROM attendance a
         JOIN class_sessions cs ON cs.id = a.session_id
         WHERE cs.batch_id = ? AND cs.session_status != 'Cancelled'`
      )
      .get(bid) as { total: number; weighted: number | null };
    const avgAttendancePct = attStats.total > 0 ? Math.round(((attStats.weighted || 0) / attStats.total) * 100) : null;

    const todaySession = db
      .prepare(
        `SELECT id, session_status, attendance_submitted
         FROM class_sessions
         WHERE batch_id = ? AND session_date = ? AND session_status != 'Cancelled'
         ORDER BY id DESC LIMIT 1`
      )
      .get(bid, today) as { id: number; session_status: string; attendance_submitted: number } | undefined;

    return {
      id: bid,
      batch_code: b.batch_code,
      batch_name: b.batch_name,
      course_id: b.course_id,
      course_name: b.course_name,
      course_short: b.course_short,
      main_trainer_id: b.main_trainer_id,
      main_trainer_name: b.main_trainer_name,
      co_trainer_id: b.co_trainer_id,
      co_trainer_name: b.co_trainer_name || null,
      learnersCount,
      progressPct,
      avgAttendancePct,
      attendanceSessions: attStats.total,
      todaySessionId: todaySession?.id ?? null,
      todayAttendanceSubmitted: todaySession ? Number(todaySession.attendance_submitted) === 1 : false,
      batch_status: b.batch_status,
      class_days: b.class_days,
      start_time: b.start_time,
      end_time: b.end_time,
    };
  });

  // Sessions scoped query
  let sessionSql = `
    SELECT cs.*, b.batch_name, c.short_label as course_short,
           mt.full_name as main_trainer_name, ct.full_name as co_trainer_name
    FROM class_sessions cs
    JOIN batches b ON b.id = cs.batch_id
    JOIN courses c ON c.id = cs.course_id
    JOIN trainers mt ON mt.id = cs.main_trainer_id
    LEFT JOIN trainers ct ON ct.id = cs.co_trainer_id
    WHERE b.deleted_at IS NULL
  `;
  const sParams: unknown[] = [];
  if (sessionScope === 'none') {
    sessionSql += ' AND 1=0';
  } else if (sessionScope === 'assigned' || sessionScope === 'own') {
    if (user.trainerId) {
      sessionSql += ' AND (cs.main_trainer_id = ? OR cs.co_trainer_id = ? OR b.main_trainer_id = ? OR b.co_trainer_id = ?)';
      sParams.push(user.trainerId, user.trainerId, user.trainerId, user.trainerId);
    } else if (user.mentorId) {
      sessionSql += ' AND b.mentor_id = ?';
      sParams.push(user.mentorId);
    } else if (user.learnerId) {
      sessionSql += ' AND cs.batch_id = (SELECT current_batch_id FROM learners WHERE id = ? AND deleted_at IS NULL)';
      sParams.push(user.learnerId);
    } else {
      sessionSql += ' AND 1=0';
    }
  }
  const sessions = db.prepare(sessionSql + ' ORDER BY cs.session_date DESC, cs.start_time DESC').all(...sParams) as Array<
    Record<string, unknown>
  >;

  const totalTrainers = (
    db.prepare("SELECT COUNT(*) as c FROM trainers WHERE deleted_at IS NULL AND status = 'Active'").get() as { c: number }
  ).c;
  const totalCourses = (
    db.prepare('SELECT COUNT(*) as c FROM courses WHERE deleted_at IS NULL AND is_active = 1').get() as { c: number }
  ).c;

  const stats = {
    totalTrainers,
    activeBatches: batchOverview.filter((b) => b.batch_status === 'Active').length,
    totalActiveLearners: learnersEnriched.filter((l) => l.enrollment_status === 'Active').length,
    totalCourses,
    sessionsConducted: sessions.filter((s) => s.session_status === 'Completed').length,
    upcomingSessions: sessions.filter((s) => s.session_status === 'Scheduled' && String(s.session_date) >= today).length,
  };

  // Trainer Workload Overview (scoped if trainer, full if admin/staff)
  let trainerSql = `
    SELECT t.id, t.trainer_code, t.full_name, t.trainer_type, t.specialization,
      (SELECT COUNT(DISTINCT b.id) FROM batches b WHERE b.deleted_at IS NULL AND b.batch_status IN ('Active', 'Upcoming') AND (b.main_trainer_id = t.id OR b.co_trainer_id = t.id)) as batchesCount,
      (SELECT COUNT(DISTINCT bs.learner_id) FROM batch_students bs JOIN batches b ON b.id = bs.batch_id JOIN learners l ON l.id = bs.learner_id WHERE bs.is_current = 1 AND l.deleted_at IS NULL AND b.deleted_at IS NULL AND (b.main_trainer_id = t.id OR b.co_trainer_id = t.id)) as learnersCount,
      (SELECT COUNT(*) FROM class_sessions cs WHERE (cs.main_trainer_id = t.id OR cs.co_trainer_id = t.id) AND cs.session_status = 'Completed') as sessionsConducted,
      (SELECT COUNT(DISTINCT st.topic_id || '-' || st.session_id) FROM session_topics st WHERE st.taught_by_trainer_id = t.id) as topicsCovered,
      (SELECT COUNT(*) FROM class_sessions cs WHERE (cs.main_trainer_id = t.id OR cs.co_trainer_id = t.id) AND cs.session_status != 'Cancelled' AND cs.attendance_submitted = 0 AND cs.session_date <= ?) as pendingReports,
      (SELECT MAX(COALESCE(cs.attendance_submitted_at, cs.updated_at, cs.session_date)) FROM class_sessions cs WHERE cs.main_trainer_id = t.id OR cs.co_trainer_id = t.id) as lastActivity
    FROM trainers t
    WHERE t.deleted_at IS NULL AND t.status = 'Active'
  `;
  const tParams: unknown[] = [today];
  if ((batchScope === 'assigned' || batchScope === 'own') && user.trainerId) {
    trainerSql += ' AND t.id = ?';
    tParams.push(user.trainerId);
  }
  const trainersWorkload = db.prepare(trainerSql + ' ORDER BY batchesCount DESC, sessionsConducted DESC, t.full_name ASC').all(...tParams);

  const lowAttendanceLearners = learnersEnriched
    .filter((l) => l.enrollment_status === 'Active' && l.totalSessions > 0 && l.attendancePct < attendanceThreshold)
    .sort((a, b) => a.attendancePct - b.attendancePct)
    .slice(0, 8);

  const pendingSessionReports = sessions
    .filter((s) => s.session_status !== 'Cancelled' && Number(s.attendance_submitted) === 0 && String(s.session_date) <= today)
    .slice(0, 8);

  const upcomingSessionsList = sessions
    .filter((s) => s.session_status === 'Scheduled' && String(s.session_date) >= today)
    .sort((a, b) => String(a.session_date).localeCompare(String(b.session_date)))
    .slice(0, 6);

  // Recent Activity feed (sessions, attendance, topics, batches, learners)
  const recentActivity: Array<{
    type: string;
    title: string;
    subtitle: string;
    date: string;
    targetView?: string;
    targetId?: number;
  }> = [];

  for (const s of sessions.filter((x) => x.session_status === 'Completed').slice(0, 4)) {
    recentActivity.push({
      type: 'Session',
      title: `${s.batch_name}: ${s.session_title}`,
      subtitle: `Conducted by ${s.main_trainer_name}${Number(s.attendance_submitted) === 1 ? ' · Attendance updated' : ' · Attendance pending'}`,
      date: String(s.session_date),
      targetView: 'session-detail',
      targetId: Number(s.id),
    });
  }

  for (const b of batchOverview.slice(0, 2)) {
    recentActivity.push({
      type: 'Batch',
      title: `Batch ${b.batch_name} (${b.course_short})`,
      subtitle: `Trainer: ${b.main_trainer_name} · ${b.learnersCount} learners`,
      date: String(batchesRaw.find((x) => Number(x.id) === b.id)?.created_at || today).slice(0, 10),
      targetView: 'batch-detail',
      targetId: Number(b.id),
    });
  }

  for (const l of learnersEnriched.slice(0, 3)) {
    recentActivity.push({
      type: 'Learner',
      title: `${l.full_name} (${l.student_id})`,
      subtitle: `${l.course_short}${l.batch_name ? ` · ${l.batch_name}` : ''}`,
      date: String(l.enrollment_date || today),
      targetView: 'learner-profile',
      targetId: Number(l.id),
    });
  }

  recentActivity.sort((a, b) => b.date.localeCompare(a.date));

  const myBatches = batchOverview.filter((b) => b.batch_status === 'Active' || b.batch_status === 'Upcoming');

  res.json({
    stats,
    trainersWorkload,
    batchOverview,
    myBatches,
    lowAttendanceLearners,
    pendingSessionReports,
    upcomingSessionsList,
    recentActivity: recentActivity.slice(0, 8),
  });
});

// ==================== ADMIN TRAINER ACTIVITY MONITORING ====================
router.get('/trainer-activity', requireAuth, requirePermission('sessions', 'view'), (req: AuthedRequest, res) => {
  const user = req.user!;
  const scope = getModuleScope(user, 'sessions');
  if (scope === 'none') {
    res.json({ activities: [], summary: { totalSessions: 0, topicsCovered: 0, totalPresent: 0, totalAbsent: 0 } });
    return;
  }

  const trainerId = req.query.trainerId ? Number(req.query.trainerId) : null;
  const batchId = req.query.batchId ? Number(req.query.batchId) : null;
  const courseId = req.query.courseId ? Number(req.query.courseId) : null;
  const dateFrom = String(req.query.dateFrom || '').trim();
  const dateTo = String(req.query.dateTo || '').trim();

  let sql = `
    SELECT cs.id, cs.session_code, cs.session_date, cs.start_time, cs.end_time, cs.session_title, cs.session_status,
           cs.attendance_submitted,
           b.id as batch_id, b.batch_name, b.batch_code,
           c.id as course_id, c.name as course_name, c.short_label as course_short,
           mt.id as trainer_id, mt.full_name as trainer_name,
           ct.id as co_trainer_id, ct.full_name as co_trainer_name,
           (SELECT GROUP_CONCAT(t.title, ' · ') FROM session_topics st JOIN course_topics t ON t.id = st.topic_id WHERE st.session_id = cs.id) as topics_list,
           (SELECT COUNT(*) FROM session_topics st WHERE st.session_id = cs.id) as topics_covered_count,
           (SELECT COUNT(*) FROM attendance a WHERE a.session_id = cs.id AND a.status = 'Present') as present_count,
           (SELECT COUNT(*) FROM attendance a WHERE a.session_id = cs.id AND a.status = 'Absent') as absent_count,
           (SELECT COUNT(*) FROM attendance a WHERE a.session_id = cs.id AND a.status = 'Late') as late_count,
           (SELECT COUNT(*) FROM attendance a WHERE a.session_id = cs.id AND a.status = 'Excused') as excused_count
    FROM class_sessions cs
    JOIN batches b ON b.id = cs.batch_id
    JOIN courses c ON c.id = cs.course_id
    JOIN trainers mt ON mt.id = cs.main_trainer_id
    LEFT JOIN trainers ct ON ct.id = cs.co_trainer_id
    WHERE b.deleted_at IS NULL
  `;
  const params: unknown[] = [];

  if (scope === 'assigned' || scope === 'own') {
    if (user.trainerId) {
      sql += ' AND (cs.main_trainer_id = ? OR cs.co_trainer_id = ?)';
      params.push(user.trainerId, user.trainerId);
    } else if (user.mentorId) {
      sql += ' AND b.mentor_id = ?';
      params.push(user.mentorId);
    } else {
      res.json({ activities: [], summary: { totalSessions: 0, topicsCovered: 0, totalPresent: 0, totalAbsent: 0 } });
      return;
    }
  }

  if (trainerId) {
    sql += ' AND (cs.main_trainer_id = ? OR cs.co_trainer_id = ?)';
    params.push(trainerId, trainerId);
  }
  if (batchId) {
    sql += ' AND cs.batch_id = ?';
    params.push(batchId);
  }
  if (courseId) {
    sql += ' AND cs.course_id = ?';
    params.push(courseId);
  }
  if (dateFrom) {
    sql += ' AND cs.session_date >= ?';
    params.push(dateFrom);
  }
  if (dateTo) {
    sql += ' AND cs.session_date <= ?';
    params.push(dateTo);
  }

  const activities = db.prepare(sql + ' ORDER BY cs.session_date DESC, cs.id DESC').all(...params) as Array<Record<string, any>>;

  const summary = {
    totalSessions: activities.length,
    topicsCovered: activities.reduce((acc, a) => acc + Number(a.topics_covered_count || 0), 0),
    totalPresent: activities.reduce((acc, a) => acc + Number(a.present_count || 0), 0),
    totalAbsent: activities.reduce((acc, a) => acc + Number(a.absent_count || 0), 0),
  };

  if (req.query.page !== undefined) {
    const page = Math.max(1, Number(req.query.page || 1));
    const pageSize = Math.min(100, Math.max(5, Number(req.query.pageSize || 20)));
    const total = activities.length;
    const paged = activities.slice((page - 1) * pageSize, page * pageSize);
    res.json({ activities: paged, summary, total, page, pageSize });
    return;
  }

  res.json({ activities, summary, total: activities.length });
});

// ==================== SESSIONS & ATTENDANCE ====================
router.get('/sessions', requireAuth, requirePermission('sessions', 'view'), (req: AuthedRequest, res) => {
  const user = req.user!;
  const scope = getModuleScope(user, 'sessions');
  if (scope === 'none') {
    res.json({ sessions: [] });
    return;
  }

  const batchId = req.query.batchId ? Number(req.query.batchId) : null;
  const status = String(req.query.status || '').trim();

  let sql = `
    SELECT cs.*, b.batch_name, b.batch_code, b.course_version_id, c.name as course_name, c.short_label as course_short,
           mt.full_name as main_trainer_name, ct.full_name as co_trainer_name, mn.full_name as mentor_name,
           (SELECT COUNT(*) FROM session_topics st WHERE st.session_id = cs.id) as topics_count,
           (SELECT COUNT(*) FROM attendance a WHERE a.session_id = cs.id AND a.status = 'Present') as present_count,
           (SELECT COUNT(*) FROM attendance a WHERE a.session_id = cs.id AND a.status = 'Absent') as absent_count,
           (SELECT COUNT(*) FROM attendance a WHERE a.session_id = cs.id AND a.status = 'Late') as late_count,
           (SELECT COUNT(*) FROM attendance a WHERE a.session_id = cs.id AND a.status = 'Excused') as excused_count
    FROM class_sessions cs
    JOIN batches b ON b.id = cs.batch_id
    JOIN courses c ON c.id = cs.course_id
    JOIN trainers mt ON mt.id = cs.main_trainer_id
    LEFT JOIN trainers ct ON ct.id = cs.co_trainer_id
    LEFT JOIN mentors mn ON mn.id = cs.mentor_id
    WHERE b.deleted_at IS NULL
  `;
  const params: unknown[] = [];

  if (scope === 'own') {
    if (user.learnerId) {
      sql += ' AND cs.batch_id = (SELECT current_batch_id FROM learners WHERE id = ? AND deleted_at IS NULL)';
      params.push(user.learnerId);
    } else if (user.trainerId) {
      sql += ' AND (cs.main_trainer_id = ? OR cs.co_trainer_id = ?)';
      params.push(user.trainerId, user.trainerId);
    } else {
      res.json({ sessions: [] });
      return;
    }
  } else if (scope === 'assigned') {
    if (user.trainerId) {
      sql += ' AND (cs.main_trainer_id = ? OR cs.co_trainer_id = ? OR b.main_trainer_id = ? OR b.co_trainer_id = ?)';
      params.push(user.trainerId, user.trainerId, user.trainerId, user.trainerId);
    } else if (user.mentorId) {
      sql += ' AND b.mentor_id = ?';
      params.push(user.mentorId);
    } else if (user.learnerId) {
      sql += ' AND cs.batch_id = (SELECT current_batch_id FROM learners WHERE id = ? AND deleted_at IS NULL)';
      params.push(user.learnerId);
    } else {
      res.json({ sessions: [] });
      return;
    }
  }

  if (batchId) {
    sql += ' AND cs.batch_id = ?';
    params.push(batchId);
  }
  if (status) {
    sql += ' AND cs.session_status = ?';
    params.push(status);
  }

  const sessions = db.prepare(sql + ' ORDER BY cs.session_date DESC, cs.start_time DESC').all(...params);
  if (req.query.page !== undefined) {
    const page = Math.max(1, Number(req.query.page || 1));
    const pageSize = Math.min(100, Math.max(5, Number(req.query.pageSize || 20)));
    const total = sessions.length;
    const paged = sessions.slice((page - 1) * pageSize, page * pageSize);
    res.json({ sessions: paged, total, page, pageSize });
    return;
  }
  res.json({ sessions, total: sessions.length });
});

router.get('/sessions/:id', requireAuth, requirePermission('sessions', 'view'), (req: AuthedRequest, res) => {
  const sessionId = Number(req.params.id);
  const session = db
    .prepare(
      `SELECT cs.*, b.batch_name, b.batch_code, b.course_version_id, c.name as course_name,
              mt.full_name as main_trainer_name, ct.full_name as co_trainer_name, mn.full_name as mentor_name
       FROM class_sessions cs
       JOIN batches b ON b.id = cs.batch_id
       JOIN courses c ON c.id = cs.course_id
       JOIN trainers mt ON mt.id = cs.main_trainer_id
       LEFT JOIN trainers ct ON ct.id = cs.co_trainer_id
       LEFT JOIN mentors mn ON mn.id = cs.mentor_id
       WHERE cs.id = ?`
    )
    .get(sessionId) as Record<string, unknown> | undefined;

  if (!session) {
    res.status(404).json({ error: 'Session not found' });
    return;
  }
  if (!canAccessBatch(req.user!, Number(session.batch_id))) {
    res.status(403).json({ error: 'Access denied to this session.' });
    return;
  }

  const syllabusTopics = db
    .prepare(
      `SELECT ct.*, cm.title as module_name, cm.sequence_no as module_seq
       FROM course_topics ct
       JOIN course_modules cm ON cm.id = ct.module_id
       WHERE cm.course_version_id = ? AND ct.is_active = 1 AND cm.is_active = 1
       ORDER BY cm.sequence_no, ct.sequence_no`
    )
    .all(Number(session.course_version_id));

  const coveredTopics = db
    .prepare(
      `SELECT st.*, ct.title as topic_title, ct.topic_code, tr.full_name as trainer_name
       FROM session_topics st
       JOIN course_topics ct ON ct.id = st.topic_id
       JOIN trainers tr ON tr.id = st.taught_by_trainer_id
       WHERE st.session_id = ?`
    )
    .all(sessionId);

  let rosterSql = `
    SELECT l.id as learner_id, l.student_id, l.full_name, l.email,
           a.id as attendance_id, a.status, a.check_in_time, a.check_out_time, a.remarks
    FROM batch_students bs
    JOIN learners l ON l.id = bs.learner_id
    LEFT JOIN attendance a ON a.session_id = ? AND a.learner_id = l.id
    WHERE bs.batch_id = ? AND bs.is_current = 1 AND l.deleted_at IS NULL AND l.enrollment_status != 'Inactive'
  `;
  const rParams: unknown[] = [sessionId, Number(session.batch_id)];
  if (req.user!.role === 'student') {
    rosterSql += ' AND l.id = ?';
    rParams.push(req.user!.learnerId ?? -1);
  }
  const roster = db.prepare(rosterSql + ' ORDER BY l.full_name').all(...rParams);

  const attendanceAudit = db
    .prepare(
      `SELECT al.*, u.full_name as actor_name
       FROM audit_logs al
       LEFT JOIN users u ON u.id = al.user_id
       WHERE al.action IN ('ATTENDANCE_CORRECTION', 'SUBMIT_ATTENDANCE')
         AND (
           (al.entity_type = 'class_sessions' AND al.entity_id = ?)
           OR (al.entity_type = 'attendance' AND al.entity_id IN (SELECT id FROM attendance WHERE session_id = ?))
         )
       ORDER BY al.created_at DESC LIMIT 25`
    )
    .all(sessionId, sessionId);

  res.json({ session, syllabusTopics, coveredTopics, roster, attendanceAudit, totalEnrolled: roster.length });
});

router.post('/sessions', requireAuth, requirePermission('sessions', 'create'), (req: AuthedRequest, res) => {
  const b = req.body || {};
  const batchId = Number(b.batchId);
  const sessionTitle = String(b.sessionTitle || '').trim();
  const sessionDate = String(b.sessionDate || getReferenceDate());

  if (!batchId || !sessionTitle) {
    res.status(400).json({ error: 'Batch and Session Title are required.' });
    return;
  }
  if (!canAccessBatch(req.user!, batchId)) {
    res.status(403).json({ error: 'You cannot schedule sessions for an unassigned batch.' });
    return;
  }

  const batch = db
    .prepare('SELECT id, batch_code, course_id, main_trainer_id, co_trainer_id, mentor_id, start_time, end_time FROM batches WHERE id = ? AND deleted_at IS NULL')
    .get(batchId) as Record<string, unknown> | undefined;
  if (!batch) {
    res.status(404).json({ error: 'Batch not found' });
    return;
  }

  const cnt = (db.prepare('SELECT COUNT(*) as c FROM class_sessions WHERE batch_id = ?').get(batchId) as { c: number }).c;
  const sessionCode = `SES-${String(batch.batch_code).replace('CL-', '')}-${String(cnt + 1).padStart(2, '0')}`;

  const sid = Number(
    db
      .prepare(
        `INSERT INTO class_sessions (
          session_code, batch_id, course_id, session_date, start_time, end_time,
          main_trainer_id, co_trainer_id, mentor_id, session_title, session_status,
          session_notes, homework, next_session_plan
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        sessionCode,
        batchId,
        Number(batch.course_id),
        sessionDate,
        String(b.startTime || batch.start_time),
        String(b.endTime || batch.end_time),
        Number(b.mainTrainerId || batch.main_trainer_id),
        b.coTrainerId !== undefined ? (b.coTrainerId ? Number(b.coTrainerId) : null) : batch.co_trainer_id,
        batch.mentor_id,
        sessionTitle,
        String(b.sessionStatus || 'Scheduled'),
        String(b.sessionNotes || ''),
        String(b.homework || ''),
        String(b.nextSessionPlan || '')
      ).lastInsertRowid
  );

  logAudit(req.user!.id, 'CREATE_SESSION', 'class_sessions', sid, null, { sessionCode, sessionTitle }, req.ip || '');
  res.status(201).json({ id: sid, sessionCode });
});

router.patch('/sessions/:id', requireAuth, requirePermission('sessions', 'edit'), (req: AuthedRequest, res) => {
  const sessionId = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM class_sessions WHERE id = ?').get(sessionId) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Session not found' });
    return;
  }
  if (!canAccessBatch(req.user!, Number(existing.batch_id))) {
    res.status(403).json({ error: 'Access denied' });
    return;
  }

  const b = req.body || {};
  db.prepare(
    `UPDATE class_sessions
     SET session_title = COALESCE(?, session_title),
         session_date = COALESCE(?, session_date),
         start_time = COALESCE(?, start_time),
         end_time = COALESCE(?, end_time),
         session_status = COALESCE(?, session_status),
         session_notes = COALESCE(?, session_notes),
         homework = COALESCE(?, homework),
         next_session_plan = COALESCE(?, next_session_plan),
         updated_at = datetime('now')
     WHERE id = ?`
  ).run(
    b.sessionTitle ?? null,
    b.sessionDate ?? null,
    b.startTime ?? null,
    b.endTime ?? null,
    b.sessionStatus ?? null,
    b.sessionNotes ?? null,
    b.homework ?? null,
    b.nextSessionPlan ?? null,
    sessionId
  );

  res.json({ ok: true });
});

router.post('/sessions/:id/topics', requireAuth, requirePermission('sessions', 'edit'), (req: AuthedRequest, res) => {
  const sessionId = Number(req.params.id);
  const session = db.prepare('SELECT batch_id, main_trainer_id, co_trainer_id FROM class_sessions WHERE id = ?').get(sessionId) as
    | { batch_id: number; main_trainer_id: number; co_trainer_id: number | null }
    | undefined;
  if (!session) {
    res.status(404).json({ error: 'Session not found' });
    return;
  }
  if (!canAccessBatch(req.user!, session.batch_id)) {
    res.status(403).json({ error: 'Access denied' });
    return;
  }

  const topics = Array.isArray(req.body?.topics) ? req.body.topics : [];
  const replaceAll = Boolean(req.body?.replaceAll);
  const user = req.user!;

  const tx = db.transaction(() => {
    if (replaceAll) {
      const keepIds = topics.map((t: { topicId: number }) => Number(t.topicId));
      if (keepIds.length === 0) {
        db.prepare('DELETE FROM session_topics WHERE session_id = ?').run(sessionId);
      } else {
        const placeholders = keepIds.map(() => '?').join(',');
        db.prepare(`DELETE FROM session_topics WHERE session_id = ? AND topic_id NOT IN (${placeholders})`).run(sessionId, ...keepIds);
      }
    }

    const upsert = db.prepare(
      `INSERT INTO session_topics (session_id, topic_id, coverage_status, taught_by_role, taught_by_trainer_id, theory_completed, practical_completed, remarks)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(session_id, topic_id) DO UPDATE SET
         coverage_status = excluded.coverage_status,
         taught_by_role = excluded.taught_by_role,
         taught_by_trainer_id = excluded.taught_by_trainer_id,
         theory_completed = excluded.theory_completed,
         practical_completed = excluded.practical_completed,
         remarks = excluded.remarks`
    );

    for (const t of topics) {
      let taughtRole: 'main_trainer' | 'co_trainer' = t.taughtByRole === 'co_trainer' ? 'co_trainer' : 'main_trainer';
      let trainerId = Number(
        t.taughtByTrainerId || (taughtRole === 'co_trainer' ? session.co_trainer_id || session.main_trainer_id : session.main_trainer_id)
      );

      if (user.role === 'co_trainer' && user.trainerId) {
        taughtRole = 'co_trainer';
        trainerId = user.trainerId;
      }

      upsert.run(
        sessionId,
        Number(t.topicId),
        String(t.coverageStatus || 'Completed'),
        taughtRole,
        trainerId,
        t.theoryCompleted !== undefined ? (t.theoryCompleted ? 1 : 0) : 1,
        t.practicalCompleted ? 1 : 0,
        String(t.remarks || '')
      );
    }
  });

  tx();
  logAudit(req.user!.id, 'RECORD_SESSION_TOPICS', 'class_sessions', sessionId, null, { count: topics.length }, req.ip || '');
  res.json({ ok: true });
});

router.post('/sessions/:id/attendance', requireAuth, requirePermission('attendance', 'edit'), (req: AuthedRequest, res) => {
  const sessionId = Number(req.params.id);
  const session = db.prepare('SELECT batch_id FROM class_sessions WHERE id = ?').get(sessionId) as { batch_id: number } | undefined;
  if (!session) {
    res.status(404).json({ error: 'Session not found' });
    return;
  }
  if (!canAccessBatch(req.user!, session.batch_id)) {
    res.status(403).json({ error: 'Access denied' });
    return;
  }

  const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
  const submitFinal = Boolean(req.body?.submitFinal);

  try {
    const result = saveSessionAttendanceTx(sessionId, rows, submitFinal, req.user!.id, req.ip || '');
    if (submitFinal) {
      db.prepare("UPDATE class_sessions SET session_status = 'Completed', updated_at = datetime('now') WHERE id = ?").run(sessionId);
    }
    const summary = db
      .prepare(
        `SELECT
          (SELECT COUNT(*) FROM session_topics WHERE session_id = ?) as topicsCovered,
          (SELECT COUNT(*) FROM attendance WHERE session_id = ? AND status = 'Present') as presentCount,
          (SELECT COUNT(*) FROM attendance WHERE session_id = ? AND status = 'Absent') as absentCount,
          (SELECT COUNT(*) FROM attendance WHERE session_id = ? AND status = 'Late') as lateCount,
          (SELECT COUNT(*) FROM attendance WHERE session_id = ? AND status = 'Excused') as excusedCount`
      )
      .get(sessionId, sessionId, sessionId, sessionId, sessionId);
    res.json({ ...result, summary });
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to save attendance' });
  }
});

router.post('/sessions/:id/save-complete', requireAuth, requirePermission('attendance', 'edit'), (req: AuthedRequest, res) => {
  const sessionId = Number(req.params.id);
  const session = db
    .prepare('SELECT id, batch_id, main_trainer_id, co_trainer_id, session_status FROM class_sessions WHERE id = ?')
    .get(sessionId) as
    | { id: number; batch_id: number; main_trainer_id: number; co_trainer_id: number | null; session_status: string }
    | undefined;

  if (!session) {
    res.status(404).json({ error: 'Session not found' });
    return;
  }
  if (!canAccessBatch(req.user!, session.batch_id)) {
    res.status(403).json({ error: 'Access denied' });
    return;
  }

  const b = req.body || {};
  const topics = Array.isArray(b.topics) ? b.topics : [];
  const attendanceRows = Array.isArray(b.attendanceRows) ? b.attendanceRows : [];
  const submitFinal = b.submitFinal !== undefined ? Boolean(b.submitFinal) : true;
  const user = req.user!;

  try {
    const tx = db.transaction(() => {
      // 1. Update session details
      const nextStatus = submitFinal ? 'Completed' : String(b.sessionStatus || session.session_status || 'In Progress');
      db.prepare(
        `UPDATE class_sessions
         SET session_title = COALESCE(?, session_title),
             session_date = COALESCE(?, session_date),
             start_time = COALESCE(?, start_time),
             end_time = COALESCE(?, end_time),
             session_status = ?,
             session_notes = COALESCE(?, session_notes),
             homework = COALESCE(?, homework),
             next_session_plan = COALESCE(?, next_session_plan),
             updated_at = datetime('now')
         WHERE id = ?`
      ).run(
        b.sessionTitle ?? null,
        b.sessionDate ?? null,
        b.startTime ?? null,
        b.endTime ?? null,
        nextStatus,
        b.sessionNotes ?? null,
        b.homework ?? null,
        b.nextSessionPlan ?? null,
        sessionId
      );

      // 2. Sync topics covered if provided
      if (Array.isArray(b.topics)) {
        const keepIds = topics.map((t: { topicId: number }) => Number(t.topicId)).filter(Boolean);
        if (keepIds.length === 0) {
          db.prepare('DELETE FROM session_topics WHERE session_id = ?').run(sessionId);
        } else {
          const placeholders = keepIds.map(() => '?').join(',');
          db.prepare(`DELETE FROM session_topics WHERE session_id = ? AND topic_id NOT IN (${placeholders})`).run(sessionId, ...keepIds);
        }

        const upsertTopic = db.prepare(
          `INSERT INTO session_topics (session_id, topic_id, coverage_status, taught_by_role, taught_by_trainer_id, theory_completed, practical_completed, remarks)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(session_id, topic_id) DO UPDATE SET
             coverage_status = excluded.coverage_status,
             taught_by_role = excluded.taught_by_role,
             taught_by_trainer_id = excluded.taught_by_trainer_id,
             theory_completed = excluded.theory_completed,
             practical_completed = excluded.practical_completed,
             remarks = excluded.remarks`
        );

        for (const t of topics) {
          if (!t.topicId) continue;
          let taughtRole: 'main_trainer' | 'co_trainer' = t.taughtByRole === 'co_trainer' ? 'co_trainer' : 'main_trainer';
          let trainerId = Number(
            t.taughtByTrainerId || (taughtRole === 'co_trainer' ? session.co_trainer_id || session.main_trainer_id : session.main_trainer_id)
          );
          if (user.role === 'co_trainer' && user.trainerId) {
            taughtRole = 'co_trainer';
            trainerId = user.trainerId;
          }
          upsertTopic.run(
            sessionId,
            Number(t.topicId),
            String(t.coverageStatus || 'Completed'),
            taughtRole,
            trainerId,
            t.theoryCompleted !== undefined ? (t.theoryCompleted ? 1 : 0) : 1,
            t.practicalCompleted ? 1 : 0,
            String(t.remarks || '')
          );
        }
      }

      // 3. Save attendance atomically & update missed topics / learner progress
      const attResult = saveSessionAttendanceTx(sessionId, attendanceRows, submitFinal, user.id, req.ip || '');
      return attResult;
    });

    const result = tx();
    const summary = db
      .prepare(
        `SELECT
          (SELECT COUNT(*) FROM session_topics WHERE session_id = ?) as topicsCovered,
          (SELECT COUNT(*) FROM attendance WHERE session_id = ? AND status = 'Present') as presentCount,
          (SELECT COUNT(*) FROM attendance WHERE session_id = ? AND status = 'Absent') as absentCount,
          (SELECT COUNT(*) FROM attendance WHERE session_id = ? AND status = 'Late') as lateCount,
          (SELECT COUNT(*) FROM attendance WHERE session_id = ? AND status = 'Excused') as excusedCount`
      )
      .get(sessionId, sessionId, sessionId, sessionId, sessionId);

    const attendanceAudit = db
      .prepare(
        `SELECT al.*, u.full_name as actor_name
         FROM audit_logs al
         LEFT JOIN users u ON u.id = al.user_id
         WHERE al.action IN ('ATTENDANCE_CORRECTION', 'SUBMIT_ATTENDANCE')
           AND (
             (al.entity_type = 'class_sessions' AND al.entity_id = ?)
             OR (al.entity_type = 'attendance' AND al.entity_id IN (SELECT id FROM attendance WHERE session_id = ?))
           )
         ORDER BY al.created_at DESC LIMIT 25`
      )
      .all(sessionId, sessionId);

    res.json({ ...result, summary, attendanceAudit });
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to save session and attendance' });
  }
});

// ==================== INDIVIDUAL PROGRESS & MISSED TOPICS ====================
router.get('/progress', requireAuth, requirePermission('sessions', 'view'), (req: AuthedRequest, res) => {
  const user = req.user!;
  const scope = getModuleScope(user, 'sessions');
  if (scope === 'none') {
    res.json({ progress: [] });
    return;
  }

  const batchId = req.query.batchId ? Number(req.query.batchId) : null;
  const learnerId = req.query.learnerId ? Number(req.query.learnerId) : null;

  let sql = `
    SELECT stp.*, l.student_id, l.full_name as learner_name, b.batch_name,
           ct.topic_code, ct.title as topic_title, cm.title as module_name
    FROM student_topic_progress stp
    JOIN learners l ON l.id = stp.learner_id
    JOIN batches b ON b.id = stp.batch_id
    JOIN course_topics ct ON ct.id = stp.topic_id
    JOIN course_modules cm ON cm.id = ct.module_id
    WHERE l.deleted_at IS NULL
  `;
  const params: unknown[] = [];

  if (scope === 'own' && user.learnerId) {
    sql += ' AND stp.learner_id = ?';
    params.push(user.learnerId);
  } else if (scope === 'assigned') {
    if (user.trainerId) {
      sql += ' AND (b.main_trainer_id = ? OR b.co_trainer_id = ?)';
      params.push(user.trainerId, user.trainerId);
    } else if (user.mentorId) {
      sql += ' AND l.mentor_id = ?';
      params.push(user.mentorId);
    } else if (user.learnerId) {
      sql += ' AND stp.learner_id = ?';
      params.push(user.learnerId);
    }
  }

  if (batchId) {
    sql += ' AND stp.batch_id = ?';
    params.push(batchId);
  }
  if (learnerId) {
    sql += ' AND stp.learner_id = ?';
    params.push(learnerId);
  }

  const rows = db.prepare(sql + ' ORDER BY stp.updated_at DESC').all(...params);
  res.json({ progress: rows });
});

router.patch('/progress', requireAuth, requirePermission('sessions', 'edit'), (req: AuthedRequest, res) => {
  const { learnerId, batchId, topicId, status, practicalStatus, trainerRemarks } = req.body || {};
  if (!learnerId || !batchId || !topicId || !status) {
    res.status(400).json({ error: 'learnerId, batchId, topicId, and status are required.' });
    return;
  }
  if (!canAccessBatch(req.user!, Number(batchId))) {
    res.status(403).json({ error: 'Access denied' });
    return;
  }

  db.prepare(
    `INSERT INTO student_topic_progress (learner_id, batch_id, topic_id, status, practical_status, trainer_remarks, updated_by_user_id, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(learner_id, batch_id, topic_id) DO UPDATE SET
       status = excluded.status,
       practical_status = excluded.practical_status,
       trainer_remarks = excluded.trainer_remarks,
       updated_by_user_id = excluded.updated_by_user_id,
       updated_at = datetime('now')`
  ).run(
    Number(learnerId),
    Number(batchId),
    Number(topicId),
    String(status),
    String(practicalStatus || 'Pending'),
    String(trainerRemarks || ''),
    req.user!.id
  );

  if (status === 'Completed') {
    db.prepare(
      `UPDATE student_missed_topics
       SET revision_status = 'Cleared', cleared_at = datetime('now'), updated_at = datetime('now')
       WHERE learner_id = ? AND topic_id = ? AND revision_status IN ('Pending', 'Revision Scheduled', 'Revision Completed')`
    ).run(Number(learnerId), Number(topicId));
  }

  logAudit(req.user!.id, 'UPDATE_TOPIC_PROGRESS', 'student_topic_progress', Number(learnerId), null, { topicId, status }, req.ip || '');
  res.json({ ok: true });
});

router.get('/missed-topics', requireAuth, requirePermission('sessions', 'view'), (req: AuthedRequest, res) => {
  const user = req.user!;
  const scope = getModuleScope(user, 'sessions');
  if (scope === 'none') {
    res.json({ missedTopics: [] });
    return;
  }

  const revisionStatus = String(req.query.revisionStatus || '').trim();
  const batchId = req.query.batchId ? Number(req.query.batchId) : null;

  let sql = `
    SELECT smt.*, l.student_id, l.full_name as learner_name, l.email as learner_email,
           b.batch_name, cs.session_code, cs.session_date, cs.session_title,
           mt.full_name as trainer_name, ct.topic_code, ct.title as topic_title, cm.title as module_name
    FROM student_missed_topics smt
    JOIN learners l ON l.id = smt.learner_id
    JOIN batches b ON b.id = smt.batch_id
    JOIN class_sessions cs ON cs.id = smt.session_id
    JOIN trainers mt ON mt.id = cs.main_trainer_id
    JOIN course_topics ct ON ct.id = smt.topic_id
    JOIN course_modules cm ON cm.id = ct.module_id
    WHERE l.deleted_at IS NULL
  `;
  const params: unknown[] = [];

  if (scope === 'own' && user.learnerId) {
    sql += ' AND smt.learner_id = ?';
    params.push(user.learnerId);
  } else if (scope === 'assigned') {
    if (user.trainerId) {
      sql += ' AND (b.main_trainer_id = ? OR b.co_trainer_id = ?)';
      params.push(user.trainerId, user.trainerId);
    } else if (user.mentorId) {
      sql += ' AND l.mentor_id = ?';
      params.push(user.mentorId);
    } else if (user.learnerId) {
      sql += ' AND smt.learner_id = ?';
      params.push(user.learnerId);
    }
  }

  if (revisionStatus) {
    sql += ' AND smt.revision_status = ?';
    params.push(revisionStatus);
  }
  if (batchId) {
    sql += ' AND smt.batch_id = ?';
    params.push(batchId);
  }

  const rows = db.prepare(sql + ' ORDER BY smt.identified_at DESC').all(...params);
  res.json({ missedTopics: rows });
});

router.patch('/missed-topics/:id', requireAuth, requirePermission('sessions', 'edit'), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM student_missed_topics WHERE id = ?').get(id) as
    | { id: number; learner_id: number; batch_id: number; topic_id: number }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Missed topic record not found' });
    return;
  }
  if (!canAccessLearner(req.user!, existing.learner_id)) {
    res.status(403).json({ error: 'Access denied' });
    return;
  }

  const { revisionStatus, followUpDate, remarks } = req.body || {};
  const nextRev = String(revisionStatus || 'Revision Scheduled');
  const cleared = nextRev === 'Cleared' || nextRev === 'Revision Completed';

  db.prepare(
    `UPDATE student_missed_topics
     SET revision_status = ?,
         follow_up_date = COALESCE(?, follow_up_date),
         remarks = COALESCE(?, remarks),
         cleared_at = CASE WHEN ? THEN COALESCE(cleared_at, datetime('now')) ELSE cleared_at END,
         updated_at = datetime('now')
     WHERE id = ?`
  ).run(nextRev, followUpDate ?? null, remarks ?? null, cleared ? 1 : 0, id);

  if (nextRev === 'Cleared') {
    db.prepare(
      `UPDATE student_topic_progress
       SET status = 'Completed', updated_by_user_id = ?, updated_at = datetime('now')
       WHERE learner_id = ? AND batch_id = ? AND topic_id = ?`
    ).run(req.user!.id, existing.learner_id, existing.batch_id, existing.topic_id);
  }

  res.json({ ok: true });
});

// ==================== ASSIGNMENTS, ASSESSMENTS, MENTOR & MATERIALS ====================
router.get('/assignments', requireAuth, (req: AuthedRequest, res) => {
  const user = req.user!;
  let sql = `
    SELECT a.*, b.batch_name, c.short_label as course_short, u.full_name as created_by_name,
           l.full_name as target_learner_name
    FROM assignments a
    JOIN batches b ON b.id = a.batch_id
    JOIN courses c ON c.id = a.course_id
    LEFT JOIN users u ON u.id = a.created_by_user_id
    LEFT JOIN learners l ON l.id = a.learner_id
    WHERE b.deleted_at IS NULL
  `;
  const params: unknown[] = [];

  if (user.learnerId) {
    sql += ' AND a.batch_id = (SELECT current_batch_id FROM learners WHERE id = ?) AND (a.learner_id IS NULL OR a.learner_id = ?)';
    params.push(user.learnerId, user.learnerId);
  } else if (user.trainerId) {
    sql += ' AND (b.main_trainer_id = ? OR b.co_trainer_id = ?)';
    params.push(user.trainerId, user.trainerId);
  } else if (user.mentorId) {
    sql += ' AND b.mentor_id = ?';
    params.push(user.mentorId);
  }

  const assignments = db.prepare(sql + ' ORDER BY a.due_date DESC').all(...params) as Array<Record<string, unknown>>;

  const full = assignments.map((a) => {
    let subSql = `
      SELECT s.*, l.student_id, l.full_name as learner_name
      FROM assignment_submissions s
      JOIN learners l ON l.id = s.learner_id
      WHERE s.assignment_id = ?
    `;
    const subParams: unknown[] = [Number(a.id)];
    if (user.learnerId) {
      subSql += ' AND s.learner_id = ?';
      subParams.push(user.learnerId);
    }
    const submissions = db.prepare(subSql + ' ORDER BY s.submitted_at DESC').all(...subParams);
    return { ...a, submissions };
  });

  res.json({ assignments: full });
});

router.post('/assignments', requireAuth, requirePermission('sessions', 'edit'), (req: AuthedRequest, res) => {
  const { batchId, learnerId, title, description, dueDate, maxMarks } = req.body || {};
  if (!batchId || !title || !dueDate) {
    res.status(400).json({ error: 'Batch, Title, and Due Date are required.' });
    return;
  }
  const batch = db.prepare('SELECT course_id FROM batches WHERE id = ?').get(Number(batchId)) as { course_id: number } | undefined;
  if (!batch) {
    res.status(404).json({ error: 'Batch not found' });
    return;
  }

  const id = Number(
    db
      .prepare(
        'INSERT INTO assignments (batch_id, course_id, learner_id, title, description, due_date, max_marks, created_by_user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run(
        Number(batchId),
        batch.course_id,
        learnerId ? Number(learnerId) : null,
        String(title).trim(),
        String(description || ''),
        String(dueDate),
        Number(maxMarks || 100),
        req.user!.id
      ).lastInsertRowid
  );
  res.status(201).json({ id });
});

router.post('/assignments/:id/submit', requireAuth, (req: AuthedRequest, res) => {
  const assignmentId = Number(req.params.id);
  const learnerId = req.user!.learnerId;
  if (!learnerId) {
    res.status(403).json({ error: 'Learner profile not linked' });
    return;
  }
  const text = String(req.body?.submissionText || '').trim();
  if (!text) {
    res.status(400).json({ error: 'Submission notes or link are required.' });
    return;
  }

  db.prepare(
    `INSERT INTO assignment_submissions (assignment_id, learner_id, submission_text, submitted_at, review_status)
     VALUES (?, ?, ?, datetime('now'), 'Submitted')
     ON CONFLICT(assignment_id, learner_id) DO UPDATE SET
       submission_text = excluded.submission_text,
       submitted_at = datetime('now'),
       review_status = 'Submitted'`
  ).run(assignmentId, learnerId, text);

  res.status(201).json({ ok: true });
});

router.patch('/submissions/:id/review', requireAuth, requirePermission('sessions', 'edit'), (req: AuthedRequest, res) => {
  const submissionId = Number(req.params.id);
  const { marksObtained, feedback, reviewStatus } = req.body || {};
  db.prepare(
    `UPDATE assignment_submissions
     SET marks_obtained = ?, feedback = ?, review_status = ?, reviewed_by_user_id = ?, reviewed_at = datetime('now')
     WHERE id = ?`
  ).run(
    marksObtained !== undefined && marksObtained !== '' ? Number(marksObtained) : null,
    String(feedback || ''),
    String(reviewStatus || 'Accepted'),
    req.user!.id,
    submissionId
  );
  res.json({ ok: true });
});

router.get('/assessments', requireAuth, (req: AuthedRequest, res) => {
  const user = req.user!;
  let sql = `
    SELECT am.*, b.batch_name, c.short_label as course_short
    FROM assessments am
    JOIN batches b ON b.id = am.batch_id
    JOIN courses c ON c.id = am.course_id
    WHERE b.deleted_at IS NULL
  `;
  const params: unknown[] = [];

  if (user.learnerId) {
    sql += ' AND am.batch_id = (SELECT current_batch_id FROM learners WHERE id = ?)';
    params.push(user.learnerId);
  } else if (user.trainerId) {
    sql += ' AND (b.main_trainer_id = ? OR b.co_trainer_id = ?)';
    params.push(user.trainerId, user.trainerId);
  } else if (user.mentorId) {
    sql += ' AND b.mentor_id = ?';
    params.push(user.mentorId);
  }

  const assessments = db.prepare(sql + ' ORDER BY am.assessment_date DESC').all(...params) as Array<Record<string, unknown>>;
  const full = assessments.map((am) => {
    let rSql = `
      SELECT ar.*, l.student_id, l.full_name as learner_name
      FROM assessment_results ar
      JOIN learners l ON l.id = ar.learner_id
      WHERE ar.assessment_id = ?
    `;
    const rParams: unknown[] = [Number(am.id)];
    if (user.learnerId) {
      rSql += ' AND ar.learner_id = ?';
      rParams.push(user.learnerId);
    }
    const results = db.prepare(rSql + ' ORDER BY l.full_name').all(...rParams);
    return { ...am, results };
  });

  res.json({ assessments: full });
});

router.post('/assessments', requireAuth, requirePermission('sessions', 'edit'), (req: AuthedRequest, res) => {
  const { batchId, title, assessmentType, assessmentDate, maxMarks, description } = req.body || {};
  if (!batchId || !title || !assessmentDate) {
    res.status(400).json({ error: 'Batch, Title, and Date are required.' });
    return;
  }
  const batch = db.prepare('SELECT course_id FROM batches WHERE id = ?').get(Number(batchId)) as { course_id: number } | undefined;
  if (!batch) {
    res.status(404).json({ error: 'Batch not found' });
    return;
  }

  const id = Number(
    db
      .prepare(
        'INSERT INTO assessments (batch_id, course_id, title, assessment_type, assessment_date, max_marks, description, created_by_user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run(
        Number(batchId),
        batch.course_id,
        String(title).trim(),
        String(assessmentType || 'Theory'),
        String(assessmentDate),
        Number(maxMarks || 100),
        String(description || ''),
        req.user!.id
      ).lastInsertRowid
  );
  res.status(201).json({ id });
});

router.post('/assessments/:id/results', requireAuth, requirePermission('sessions', 'edit'), (req: AuthedRequest, res) => {
  const assessmentId = Number(req.params.id);
  const { learnerId, marksObtained, gradeLabel, remarks } = req.body || {};
  if (!learnerId || marksObtained === undefined) {
    res.status(400).json({ error: 'Learner and Marks are required.' });
    return;
  }
  db.prepare(
    `INSERT INTO assessment_results (assessment_id, learner_id, marks_obtained, grade_label, remarks, evaluated_by_user_id)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(assessment_id, learner_id) DO UPDATE SET
       marks_obtained = excluded.marks_obtained,
       grade_label = excluded.grade_label,
       remarks = excluded.remarks,
       evaluated_by_user_id = excluded.evaluated_by_user_id,
       evaluated_at = datetime('now')`
  ).run(assessmentId, Number(learnerId), Number(marksObtained), String(gradeLabel || ''), String(remarks || ''), req.user!.id);
  res.json({ ok: true });
});

router.get('/mentor/followups', requireAuth, requirePermission('learners', 'view'), (req: AuthedRequest, res) => {
  const user = req.user!;
  let sql = `
    SELECT mf.*, l.student_id, l.full_name as learner_name, m.full_name as mentor_name
    FROM mentor_followups mf
    JOIN learners l ON l.id = mf.learner_id
    JOIN mentors m ON m.id = mf.mentor_id
    WHERE l.deleted_at IS NULL
  `;
  const params: unknown[] = [];
  if (user.mentorId) {
    sql += ' AND mf.mentor_id = ?';
    params.push(user.mentorId);
  }
  const followups = db.prepare(sql + ' ORDER BY mf.followup_date DESC, mf.id DESC').all(...params);
  res.json({ followups });
});

router.post('/mentor/followups', requireAuth, requirePermission('learners', 'edit'), (req: AuthedRequest, res) => {
  const { learnerId, activityType, notes, actionItems, followupDate, attentionResolved } = req.body || {};
  if (!learnerId || !notes) {
    res.status(400).json({ error: 'Learner and follow-up notes are required.' });
    return;
  }
  let mentorId = req.user!.mentorId;
  if (!mentorId) {
    const l = db.prepare('SELECT mentor_id FROM learners WHERE id = ?').get(Number(learnerId)) as { mentor_id: number | null } | undefined;
    mentorId = l?.mentor_id ?? 1;
  }
  const id = Number(
    db
      .prepare(
        'INSERT INTO mentor_followups (learner_id, mentor_id, followup_date, activity_type, notes, action_items, attention_resolved) VALUES (?, ?, ?, ?, ?, ?, ?)'
      )
      .run(
        Number(learnerId),
        mentorId,
        String(followupDate || getReferenceDate()),
        String(activityType || '1-on-1'),
        String(notes).trim(),
        String(actionItems || ''),
        attentionResolved ? 1 : 0
      ).lastInsertRowid
  );
  res.status(201).json({ id });
});

router.get('/materials', requireAuth, (req: AuthedRequest, res) => {
  const user = req.user!;
  let sql = `
    SELECT sm.*, c.short_label as course_short, b.batch_name, ct.title as topic_title, u.full_name as uploaded_by_name
    FROM study_materials sm
    JOIN courses c ON c.id = sm.course_id
    LEFT JOIN batches b ON b.id = sm.batch_id
    LEFT JOIN course_topics ct ON ct.id = sm.topic_id
    LEFT JOIN users u ON u.id = sm.uploaded_by_user_id
    WHERE 1=1
  `;
  const params: unknown[] = [];
  if (user.learnerId) {
    sql += ' AND (sm.batch_id IS NULL OR sm.batch_id = (SELECT current_batch_id FROM learners WHERE id = ?))';
    params.push(user.learnerId);
  }
  const materials = db.prepare(sql + ' ORDER BY sm.created_at DESC').all(...params);
  res.json({ materials });
});

router.post('/materials', requireAuth, requirePermission('syllabus', 'edit'), (req: AuthedRequest, res) => {
  const { courseId, batchId, topicId, title, description, materialType, filePathOrUrl } = req.body || {};
  if (!courseId || !title || !filePathOrUrl) {
    res.status(400).json({ error: 'Course, Title, and Resource URL/Path are required.' });
    return;
  }
  const id = Number(
    db
      .prepare(
        'INSERT INTO study_materials (course_id, batch_id, topic_id, title, description, material_type, file_path_or_url, uploaded_by_user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run(
        Number(courseId),
        batchId ? Number(batchId) : null,
        topicId ? Number(topicId) : null,
        String(title).trim(),
        String(description || ''),
        String(materialType || 'PDF'),
        String(filePathOrUrl).trim(),
        req.user!.id
      ).lastInsertRowid
  );
  res.status(201).json({ id });
});

// ==================== REPORTS & ANALYTICS ====================
function generateReportRows(
  reportType: string,
  dateFrom: string,
  dateTo: string,
  courseId: number | null,
  batchId: number | null,
  trainerId: number | null
): Array<Record<string, unknown>> {
  if (reportType === 'learners') {
    let sql = `
      SELECT l.id, l.student_id, l.full_name, l.email, l.phone, c.short_label as course,
             b.batch_name as batch, COALESCE(mt.full_name, '-') as trainer, l.enrollment_date, l.enrollment_status as status
      FROM learners l
      JOIN courses c ON c.id = l.course_id
      LEFT JOIN batches b ON b.id = l.current_batch_id
      LEFT JOIN trainers mt ON mt.id = b.main_trainer_id
      WHERE l.deleted_at IS NULL
    `;
    const params: unknown[] = [];
    if (courseId) {
      sql += ' AND l.course_id = ?';
      params.push(courseId);
    }
    if (batchId) {
      sql += ' AND l.current_batch_id = ?';
      params.push(batchId);
    }
    if (trainerId) {
      sql += ' AND (b.main_trainer_id = ? OR b.co_trainer_id = ?)';
      params.push(trainerId, trainerId);
    }
    if (dateFrom) {
      sql += ' AND l.enrollment_date >= ?';
      params.push(dateFrom);
    }
    if (dateTo) {
      sql += ' AND l.enrollment_date <= ?';
      params.push(dateTo);
    }
    const rows = db.prepare(sql + ' ORDER BY l.id DESC').all(...params) as Array<Record<string, unknown>>;
    return rows.map((r) => {
      const m = computeLearnerMetrics(Number(r.id));
      return {
        student_id: r.student_id,
        full_name: r.full_name,
        email: r.email,
        course: r.course,
        batch: r.batch || 'Unassigned',
        trainer: r.trainer,
        attendance_pct: `${m.attendancePct}%`,
        progress_pct: `${m.courseProgressPct}%`,
        missed_topics: m.pendingMissedTopics,
        status: r.status,
      };
    });
  }

  if (reportType === 'batches') {
    let sql = `
      SELECT b.batch_code, b.batch_name, c.short_label as course, mt.full_name as main_trainer,
             COALESCE(ct.full_name, '-') as co_trainer, b.batch_status as status, b.class_start_date,
             (SELECT COUNT(*) FROM batch_students bs JOIN learners l ON l.id = bs.learner_id WHERE bs.batch_id = b.id AND bs.is_current = 1 AND l.deleted_at IS NULL) as learners,
             (SELECT COUNT(*) FROM class_sessions cs WHERE cs.batch_id = b.id AND cs.session_status = 'Completed') as sessions_completed
      FROM batches b
      JOIN courses c ON c.id = b.course_id
      JOIN trainers mt ON mt.id = b.main_trainer_id
      LEFT JOIN trainers ct ON ct.id = b.co_trainer_id
      WHERE b.deleted_at IS NULL
    `;
    const params: unknown[] = [];
    if (courseId) {
      sql += ' AND b.course_id = ?';
      params.push(courseId);
    }
    if (batchId) {
      sql += ' AND b.id = ?';
      params.push(batchId);
    }
    if (trainerId) {
      sql += ' AND (b.main_trainer_id = ? OR b.co_trainer_id = ?)';
      params.push(trainerId, trainerId);
    }
    return db.prepare(sql + ' ORDER BY b.id DESC').all(...params) as Array<Record<string, unknown>>;
  }

  if (reportType === 'trainers') {
    let sql = `
      SELECT t.trainer_code, t.full_name, t.trainer_type, t.specialization,
             (SELECT COUNT(*) FROM batches b WHERE b.deleted_at IS NULL AND (b.main_trainer_id = t.id OR b.co_trainer_id = t.id) AND b.batch_status = 'Active') as active_batches,
             (SELECT COUNT(DISTINCT bs.learner_id) FROM batch_students bs JOIN batches b ON b.id = bs.batch_id WHERE bs.is_current = 1 AND b.deleted_at IS NULL AND (b.main_trainer_id = t.id OR b.co_trainer_id = t.id)) as learners_handled,
             (SELECT COUNT(*) FROM class_sessions cs WHERE (cs.main_trainer_id = t.id OR cs.co_trainer_id = t.id) AND cs.session_status = 'Completed') as sessions_conducted,
             (SELECT COUNT(*) FROM session_topics st WHERE st.taught_by_trainer_id = t.id) as topics_covered
      FROM trainers t
      WHERE t.deleted_at IS NULL
    `;
    const params: unknown[] = [];
    if (trainerId) {
      sql += ' AND t.id = ?';
      params.push(trainerId);
    }
    return db.prepare(sql + ' ORDER BY t.trainer_type, t.full_name').all(...params) as Array<Record<string, unknown>>;
  }

  // sessions / trainer-activity report
  let sql = `
    SELECT cs.session_date, cs.session_code, b.batch_name, mt.full_name as main_trainer,
           COALESCE(ct.full_name, '-') as co_trainer, cs.session_status,
           (SELECT GROUP_CONCAT(t.title, ' | ') FROM session_topics st JOIN course_topics t ON t.id = st.topic_id WHERE st.session_id = cs.id) as topics_covered,
           (SELECT COUNT(*) FROM attendance a WHERE a.session_id = cs.id AND a.status = 'Present') as present_count,
           (SELECT COUNT(*) FROM attendance a WHERE a.session_id = cs.id AND a.status = 'Absent') as absent_count,
           cs.session_notes
    FROM class_sessions cs
    JOIN batches b ON b.id = cs.batch_id
    JOIN trainers mt ON mt.id = cs.main_trainer_id
    LEFT JOIN trainers ct ON ct.id = cs.co_trainer_id
    WHERE b.deleted_at IS NULL
  `;
  const params: unknown[] = [];
  if (courseId) {
    sql += ' AND cs.course_id = ?';
    params.push(courseId);
  }
  if (batchId) {
    sql += ' AND cs.batch_id = ?';
    params.push(batchId);
  }
  if (trainerId) {
    sql += ' AND (cs.main_trainer_id = ? OR cs.co_trainer_id = ?)';
    params.push(trainerId, trainerId);
  }
  if (dateFrom) {
    sql += ' AND cs.session_date >= ?';
    params.push(dateFrom);
  }
  if (dateTo) {
    sql += ' AND cs.session_date <= ?';
    params.push(dateTo);
  }
  return db.prepare(sql + ' ORDER BY cs.session_date DESC').all(...params) as Array<Record<string, unknown>>;
}

router.get('/reports/:type', requireAuth, requirePermission('reports', 'view'), (req: AuthedRequest, res) => {
  const type = String(req.params.type);
  const dateFrom = String(req.query.dateFrom || '').trim();
  const dateTo = String(req.query.dateTo || '').trim();
  const courseId = req.query.courseId ? Number(req.query.courseId) : null;
  const batchId = req.query.batchId ? Number(req.query.batchId) : null;
  const trainerId =
    getModuleScope(req.user!, 'reports') === 'assigned' && req.user!.trainerId
      ? req.user!.trainerId
      : req.query.trainerId
        ? Number(req.query.trainerId)
        : null;
  const rows = generateReportRows(type, dateFrom, dateTo, courseId, batchId, trainerId);
  res.json({ reportType: type, rows });
});

router.get('/reports/:type/csv', requireAuth, requirePermission('reports', 'export'), (req: AuthedRequest, res) => {
  const type = String(req.params.type);
  const dateFrom = String(req.query.dateFrom || '').trim();
  const dateTo = String(req.query.dateTo || '').trim();
  const courseId = req.query.courseId ? Number(req.query.courseId) : null;
  const batchId = req.query.batchId ? Number(req.query.batchId) : null;
  const trainerId =
    getModuleScope(req.user!, 'reports') === 'assigned' && req.user!.trainerId
      ? req.user!.trainerId
      : req.query.trainerId
        ? Number(req.query.trainerId)
        : null;
  const rows = generateReportRows(type, dateFrom, dateTo, courseId, batchId, trainerId);

  const headers = rows.length > 0 ? Object.keys(rows[0]) : ['Empty'];
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const csv = [
    headers.map(esc).join(','),
    ...rows.map((r) => headers.map((h) => esc(r[h])).join(',')),
  ].join('\r\n');

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="codilearn-${type}-report.csv"`);
  res.send(csv);
});

export default router;
