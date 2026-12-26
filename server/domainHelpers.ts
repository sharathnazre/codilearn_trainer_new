import { db, type DbClient, withTransaction } from './db.ts';
import { trainingCalendarDay } from './batchEnrollmentWindow.ts';

export function getReferenceDate(): string {
  return trainingCalendarDay();
}

export function diffDays(fromYmd: string, toYmd: string): number {
  const a = new Date(`${fromYmd}T00:00:00Z`).getTime();
  const b = new Date(`${toYmd}T00:00:00Z`).getTime();
  return Math.round((b - a) / (1000 * 60 * 60 * 24));
}

export async function getSettingsMap(): Promise<Record<string, unknown>> {
  const rows = await db.query<{ setting_key: string; setting_value_json: string }>(
    'SELECT setting_key, setting_value_json FROM application_settings'
  );
  const map: Record<string, unknown> = {};
  for (const row of rows) {
    try {
      map[row.setting_key] = JSON.parse(row.setting_value_json);
    } catch {
      map[row.setting_key] = row.setting_value_json;
    }
  }
  return map;
}

export function computeBatchEnrollmentStatus(
  batch: {
    id: number;
    max_capacity: number;
    enrollment_start_date: string;
    enrollment_closing_date: string;
    enrollment_status_override: string | null;
    batch_status: string;
  },
  enrolledCount: number,
  today = getReferenceDate()
): {
  enrollmentStatus: string;
  daysUntilClosing: number;
  availableSeats: number;
} {
  const availableSeats = Math.max(0, batch.max_capacity - enrolledCount);
  const daysUntilClosing = diffDays(today, batch.enrollment_closing_date);

  if (batch.enrollment_status_override) {
    return {
      enrollmentStatus: batch.enrollment_status_override,
      daysUntilClosing,
      availableSeats,
    };
  }

  if (batch.batch_status === 'Completed' || batch.batch_status === 'Cancelled' || batch.batch_status === 'Paused') {
    return { enrollmentStatus: 'Closed', daysUntilClosing, availableSeats };
  }

  if (enrolledCount >= batch.max_capacity) {
    return { enrollmentStatus: 'Full', daysUntilClosing, availableSeats: 0 };
  }

  if (daysUntilClosing < 0) {
    return { enrollmentStatus: 'Closed', daysUntilClosing, availableSeats };
  }

  if (daysUntilClosing <= 14) {
    return { enrollmentStatus: 'Closing Soon', daysUntilClosing, availableSeats };
  }

  if (diffDays(today, batch.enrollment_start_date) > 0) {
    return { enrollmentStatus: 'Draft', daysUntilClosing, availableSeats };
  }

  return { enrollmentStatus: 'Open', daysUntilClosing, availableSeats };
}

export async function computeLearnerMetrics(learnerId: number) {
  const settings = await getSettingsMap();
  const attendanceThreshold = Number(settings.attendanceThreshold ?? 75);
  const lowProgressThreshold = Number(settings.lowProgressThreshold ?? 50);
  const maxMissedBeforeAlert = Number(settings.maxMissedTopicsBeforeAlert ?? 2);

  const learner = await db.queryOne<{
    id: number;
    current_batch_id: number | null;
    course_id: number;
    enrollment_status: string;
    enrollment_date: string;
  }>('SELECT id, current_batch_id, course_id, enrollment_status, enrollment_date FROM learners WHERE id = ?', [learnerId]);

  if (!learner) {
    return {
      totalSessions: 0,
      attendedSessions: 0,
      lateSessions: 0,
      absentSessions: 0,
      excusedSessions: 0,
      attendancePct: 100,
      topicsTotal: 0,
      topicsCompleted: 0,
      topicsPending: 0,
      topicsRevisionRequired: 0,
      courseProgressPct: 0,
      pendingMissedTopics: 0,
      pendingAssignments: 0,
      assessmentAvg: 0,
      needsAttention: false,
      attentionReasons: [] as string[],
    };
  }

  const attRows = await db.query<{ status: string }>(
    `SELECT a.status
     FROM attendance a
     JOIN class_sessions cs ON cs.id = a.session_id
     WHERE a.learner_id = ? AND cs.session_status != 'Cancelled'`,
    [learnerId]
  );

  const totalSessions = attRows.length;
  const attendedSessions = attRows.filter((r) => r.status === 'Present').length;
  const lateSessions = attRows.filter((r) => r.status === 'Late').length;
  const absentSessions = attRows.filter((r) => r.status === 'Absent').length;
  const excusedSessions = attRows.filter((r) => r.status === 'Excused').length;

  const attendancePct =
    totalSessions > 0
      ? Math.round(((attendedSessions + lateSessions * 0.75 + excusedSessions) / totalSessions) * 100)
      : 100;

  let topicsTotal = 0;
  if (learner.current_batch_id) {
    const batch = await db.queryOne<{ course_version_id: number }>(
      'SELECT course_version_id FROM batches WHERE id = ?',
      [learner.current_batch_id]
    );
    if (batch) {
      const cntRow = await db.queryOne<{ c: number }>(
        `SELECT COUNT(*) as c
         FROM course_topics ct
         JOIN course_modules cm ON cm.id = ct.module_id
         WHERE cm.course_version_id = ? AND ct.is_active = 1 AND cm.is_active = 1`,
        [batch.course_version_id]
      );
      topicsTotal = Number(cntRow?.c || 0);
    }
  }

  const progRows = await db.query<{ status: string }>(
    'SELECT status FROM student_topic_progress WHERE learner_id = ?',
    [learnerId]
  );

  const topicsCompleted = progRows.filter((p) => p.status === 'Completed').length;
  const topicsRevisionRequired = progRows.filter((p) => p.status === 'Revision Required' || p.status === 'Practical Pending').length;
  const topicsPending = Math.max(0, topicsTotal - topicsCompleted);
  const courseProgressPct = topicsTotal > 0 ? Math.round((topicsCompleted / topicsTotal) * 100) : 0;

  const missedRow = await db.queryOne<{ c: number }>(
    `SELECT COUNT(*) as c FROM student_missed_topics
     WHERE learner_id = ? AND revision_status IN ('Pending', 'Revision Scheduled')`,
    [learnerId]
  );
  const pendingMissedTopics = Number(missedRow?.c || 0);

  let pendingAssignments = 0;
  if (learner.current_batch_id) {
    const totalAsgRow = await db.queryOne<{ c: number }>(
      'SELECT COUNT(*) as c FROM assignments WHERE batch_id = ? AND (learner_id IS NULL OR learner_id = ?)',
      [learner.current_batch_id, learnerId]
    );
    const submittedAsgRow = await db.queryOne<{ c: number }>(
      `SELECT COUNT(*) as c FROM assignment_submissions s
       JOIN assignments a ON a.id = s.assignment_id
       WHERE s.learner_id = ? AND a.batch_id = ?`,
      [learnerId, learner.current_batch_id]
    );
    pendingAssignments = Math.max(0, Number(totalAsgRow?.c || 0) - Number(submittedAsgRow?.c || 0));
  }

  const assessAvgRow = await db.queryOne<{ avg_pct: number | null }>(
    `SELECT AVG((ar.marks_obtained * 100.0) / am.max_marks) as avg_pct
     FROM assessment_results ar
     JOIN assessments am ON am.id = ar.assessment_id
     WHERE ar.learner_id = ? AND am.max_marks > 0`,
    [learnerId]
  );
  const assessmentAvg = assessAvgRow?.avg_pct != null ? Math.round(Number(assessAvgRow.avg_pct)) : 0;

  const attentionReasons: string[] = [];
  if (learner.enrollment_status !== 'Cancelled' && learner.enrollment_status !== 'Completed') {
    if (totalSessions > 0 && attendancePct < attendanceThreshold) {
      attentionReasons.push(`Low attendance (${attendancePct}% < ${attendanceThreshold}%)`);
    }
    if (absentSessions >= 2) {
      attentionReasons.push(`${absentSessions} absent sessions`);
    }
    if (pendingMissedTopics >= maxMissedBeforeAlert) {
      attentionReasons.push(`${pendingMissedTopics} pending missed topics`);
    }
    if (topicsRevisionRequired > 0) {
      attentionReasons.push(`${topicsRevisionRequired} topic(s) need revision/practical`);
    }
    if (learner.enrollment_status === 'Pending Onboarding') {
      attentionReasons.push('Incomplete onboarding');
    }
    if (totalSessions >= 3 && courseProgressPct < lowProgressThreshold && topicsTotal > 0) {
      attentionReasons.push(`Progress behind schedule (${courseProgressPct}%)`);
    }
  }

  return {
    totalSessions,
    attendedSessions,
    lateSessions,
    absentSessions,
    excusedSessions,
    attendancePct,
    topicsTotal,
    topicsCompleted,
    topicsPending,
    topicsRevisionRequired,
    courseProgressPct,
    pendingMissedTopics,
    pendingAssignments,
    assessmentAvg,
    needsAttention: attentionReasons.length > 0,
    attentionReasons,
  };
}

export type AttendanceMarkStatus = 'Present' | 'Absent' | 'Late' | 'Excused' | 'Unmarked';

export interface AttendanceInputItem {
  learnerId: number;
  status: AttendanceMarkStatus;
  checkInTime?: string;
  checkOutTime?: string;
  remarks?: string;
  missedTopicIds?: number[];
}

const VALID_ATTENDANCE_STATUSES = new Set(['Present', 'Absent', 'Late', 'Excused']);

export async function saveSessionAttendanceWithClient(
  client: DbClient,
  sessionId: number,
  items: AttendanceInputItem[],
  submitFinal: boolean,
  actorUserId: number,
  ipAddress = ''
): Promise<{ saved: number; missedIdentified: number }> {
  const session = await client.queryOne<{
    id: number;
    batch_id: number;
    session_date: string;
    attendance_submitted: number;
  }>('SELECT id, batch_id, session_date, attendance_submitted FROM class_sessions WHERE id = ?', [sessionId]);

  if (!session) {
    throw new Error('Session not found');
  }

  const activeRosterRow = await client.queryOne<{ c: number }>(
    `SELECT COUNT(*) as c
     FROM batch_students bs
     JOIN learners l ON l.id = bs.learner_id
     WHERE bs.batch_id = ? AND bs.is_current = 1 AND l.deleted_at IS NULL AND l.enrollment_status != 'Inactive'`,
    [session.batch_id]
  );
  const activeRosterCount = Number(activeRosterRow?.c || 0);

  if (submitFinal) {
    if (activeRosterCount > 0 && items.length === 0) {
      throw new Error('Please mark attendance for all learners before final submission.');
    }
    const unmarked = items.filter((item) => !VALID_ATTENDANCE_STATUSES.has(item.status));
    if (unmarked.length > 0) {
      throw new Error(`Please mark attendance for all learners (${unmarked.length} still unmarked) before saving.`);
    }
    if (activeRosterCount > 0 && items.length < activeRosterCount) {
      const providedIds = new Set(items.map((i) => Number(i.learnerId)));
      const rosterIds = await client.query<{ id: number }>(
        `SELECT l.id FROM batch_students bs JOIN learners l ON l.id = bs.learner_id
         WHERE bs.batch_id = ? AND bs.is_current = 1 AND l.deleted_at IS NULL AND l.enrollment_status != 'Inactive'`,
        [session.batch_id]
      );
      const missingCount = rosterIds.filter((r) => !providedIds.has(Number(r.id))).length;
      if (missingCount > 0) {
        throw new Error(`Please mark attendance for all learners (${missingCount} still unmarked) before saving.`);
      }
    }
  }

  const sessionTopicRows = await client.query<{ topic_id: number }>(
    'SELECT topic_id FROM session_topics WHERE session_id = ?',
    [sessionId]
  );
  const allSessionTopicIds = sessionTopicRows.map((r) => Number(r.topic_id));

  let saved = 0;
  let missedIdentified = 0;

  for (const item of items) {
    if (!VALID_ATTENDANCE_STATUSES.has(item.status)) {
      if (!submitFinal && Number(session.attendance_submitted) === 0) {
        await client.execute('DELETE FROM attendance WHERE session_id = ? AND learner_id = ?', [sessionId, item.learnerId]);
      }
      continue;
    }

    const existing = await client.queryOne<{ id: number; status: string; remarks: string }>(
      'SELECT id, status, remarks FROM attendance WHERE session_id = ? AND learner_id = ?',
      [sessionId, item.learnerId]
    );

    await client.execute(
      `INSERT INTO attendance (session_id, learner_id, status, check_in_time, check_out_time, remarks, marked_by_user_id, updated_by_user_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         status = VALUES(status),
         check_in_time = VALUES(check_in_time),
         check_out_time = VALUES(check_out_time),
         remarks = VALUES(remarks),
         updated_by_user_id = VALUES(updated_by_user_id),
         updated_at = NOW()`,
      [
        sessionId,
        item.learnerId,
        item.status,
        item.checkInTime || '',
        item.checkOutTime || '',
        item.remarks || '',
        actorUserId,
        actorUserId,
      ]
    );
    saved++;

    if (
      Number(session.attendance_submitted) === 1 &&
      existing &&
      (existing.status !== item.status || (existing.remarks || '') !== (item.remarks || ''))
    ) {
      await client.execute(
        `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, old_value_json, new_value_json, ip_address)
         VALUES (?, 'ATTENDANCE_CORRECTION', 'attendance', ?, ?, ?, ?)`,
        [
          actorUserId,
          existing.id,
          JSON.stringify({ sessionId, learnerId: item.learnerId, status: existing.status, remarks: existing.remarks || '' }),
          JSON.stringify({ sessionId, learnerId: item.learnerId, status: item.status, remarks: item.remarks || '' }),
          ipAddress,
        ]
      );
    }

    const upsertProgressSql = `
      INSERT INTO student_topic_progress (learner_id, batch_id, topic_id, status, practical_status, trainer_remarks, last_session_id, updated_by_user_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE
        status = IF(student_topic_progress.status = 'Completed', 'Completed', VALUES(status)),
        last_session_id = VALUES(last_session_id),
        updated_by_user_id = VALUES(updated_by_user_id),
        updated_at = NOW()
    `;

    if (item.status === 'Present' || item.status === 'Excused') {
      for (const topicId of allSessionTopicIds) {
        await client.execute(upsertProgressSql, [
          item.learnerId,
          session.batch_id,
          topicId,
          'Attended / Not Evaluated',
          'Pending',
          '',
          sessionId,
          actorUserId,
        ]);
      }
    } else if (item.status === 'Absent') {
      for (const topicId of allSessionTopicIds) {
        await client.execute(upsertProgressSql, [
          item.learnerId,
          session.batch_id,
          topicId,
          'Missed Session',
          'Pending',
          'Absent in session',
          sessionId,
          actorUserId,
        ]);
        const dup = await client.queryOne<{ id: number }>(
          `SELECT id FROM student_missed_topics
           WHERE learner_id = ? AND topic_id = ? AND revision_status IN ('Pending', 'Revision Scheduled')`,
          [item.learnerId, topicId]
        );
        if (!dup) {
          await client.execute(
            `INSERT INTO student_missed_topics (learner_id, batch_id, session_id, topic_id, missed_reason, revision_status, follow_up_date, remarks)
             VALUES (?, ?, ?, ?, 'Absent', 'Pending', DATE_FORMAT(DATE_ADD(?, INTERVAL 3 DAY), '%Y-%m-%d'), ?)`,
            [
              item.learnerId,
              session.batch_id,
              sessionId,
              topicId,
              session.session_date,
              'Automatically identified from session absence',
            ]
          );
          missedIdentified++;
        }
      }
    } else if (item.status === 'Late') {
      const missedSet = new Set(item.missedTopicIds ?? []);
      for (const topicId of allSessionTopicIds) {
        if (missedSet.has(topicId)) {
          await client.execute(upsertProgressSql, [
            item.learnerId,
            session.batch_id,
            topicId,
            'Revision Required',
            'Pending',
            'Missed before late arrival',
            sessionId,
            actorUserId,
          ]);
          const dup = await client.queryOne<{ id: number }>(
            `SELECT id FROM student_missed_topics
             WHERE learner_id = ? AND topic_id = ? AND revision_status IN ('Pending', 'Revision Scheduled')`,
            [item.learnerId, topicId]
          );
          if (!dup) {
            await client.execute(
              `INSERT INTO student_missed_topics (learner_id, batch_id, session_id, topic_id, missed_reason, revision_status, follow_up_date, remarks)
               VALUES (?, ?, ?, ?, 'Late Arrival', 'Pending', DATE_FORMAT(DATE_ADD(?, INTERVAL 3 DAY), '%Y-%m-%d'), ?)`,
              [
                item.learnerId,
                session.batch_id,
                sessionId,
                topicId,
                session.session_date,
                'Missed topic segment due to late arrival',
              ]
            );
            missedIdentified++;
          }
        } else {
          await client.execute(upsertProgressSql, [
            item.learnerId,
            session.batch_id,
            topicId,
            'Attended / Not Evaluated',
            'Pending',
            'Joined late; attended topic',
            sessionId,
            actorUserId,
          ]);
        }
      }
    }
  }

  if (submitFinal) {
    await client.execute(
      `UPDATE class_sessions
       SET attendance_submitted = 1,
           attendance_submitted_at = COALESCE(attendance_submitted_at, DATE_FORMAT(NOW(), '%Y-%m-%d %H:%i:%s')),
           updated_at = NOW()
       WHERE id = ?`,
      [sessionId]
    );
    await client.execute(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, old_value_json, new_value_json, ip_address)
       VALUES (?, 'SUBMIT_ATTENDANCE', 'class_sessions', ?, NULL, ?, ?)`,
      [actorUserId, sessionId, JSON.stringify({ count: saved, missedIdentified }), ipAddress]
    );
  }

  return { saved, missedIdentified };
}

export async function saveSessionAttendanceTx(
  sessionId: number,
  items: AttendanceInputItem[],
  submitFinal: boolean,
  actorUserId: number,
  ipAddress = ''
): Promise<{ saved: number; missedIdentified: number }> {
  return withTransaction((tx) => saveSessionAttendanceWithClient(tx, sessionId, items, submitFinal, actorUserId, ipAddress));
}
