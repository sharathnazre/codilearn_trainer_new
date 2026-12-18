import { db } from './db.ts';
import { logAudit } from './auth.ts';

export function getReferenceDate(): string {
  // Use current UTC date formatted YYYY-MM-DD (or 2026-12-17 baseline)
  return new Date().toISOString().slice(0, 10);
}

export function diffDays(fromYmd: string, toYmd: string): number {
  const a = new Date(`${fromYmd}T00:00:00Z`).getTime();
  const b = new Date(`${toYmd}T00:00:00Z`).getTime();
  return Math.round((b - a) / (1000 * 60 * 60 * 24));
}

export function getSettingsMap(): Record<string, unknown> {
  const rows = db.prepare('SELECT setting_key, setting_value_json FROM application_settings').all() as Array<{
    setting_key: string;
    setting_value_json: string;
  }>;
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

export function computeLearnerMetrics(learnerId: number) {
  const settings = getSettingsMap();
  const attendanceThreshold = Number(settings.attendanceThreshold ?? 75);
  const lowProgressThreshold = Number(settings.lowProgressThreshold ?? 50);
  const maxMissedBeforeAlert = Number(settings.maxMissedTopicsBeforeAlert ?? 2);

  const learner = db
    .prepare('SELECT id, current_batch_id, course_id, enrollment_status, enrollment_date FROM learners WHERE id = ?')
    .get(learnerId) as
    | { id: number; current_batch_id: number | null; course_id: number; enrollment_status: string; enrollment_date: string }
    | undefined;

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

  const attRows = db
    .prepare(
      `SELECT a.status
       FROM attendance a
       JOIN class_sessions cs ON cs.id = a.session_id
       WHERE a.learner_id = ? AND cs.session_status != 'Cancelled'`
    )
    .all(learnerId) as Array<{ status: string }>;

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
    const batch = db
      .prepare('SELECT course_version_id FROM batches WHERE id = ?')
      .get(learner.current_batch_id) as { course_version_id: number } | undefined;
    if (batch) {
      topicsTotal = (
        db
          .prepare(
            `SELECT COUNT(*) as c
             FROM course_topics ct
             JOIN course_modules cm ON cm.id = ct.module_id
             WHERE cm.course_version_id = ? AND ct.is_active = 1 AND cm.is_active = 1`
          )
          .get(batch.course_version_id) as { c: number }
      ).c;
    }
  }

  const progRows = db
    .prepare('SELECT status FROM student_topic_progress WHERE learner_id = ?')
    .all(learnerId) as Array<{ status: string }>;

  const topicsCompleted = progRows.filter((p) => p.status === 'Completed').length;
  const topicsRevisionRequired = progRows.filter((p) => p.status === 'Revision Required' || p.status === 'Practical Pending').length;
  const topicsPending = Math.max(0, topicsTotal - topicsCompleted);
  const courseProgressPct = topicsTotal > 0 ? Math.round((topicsCompleted / topicsTotal) * 100) : 0;

  const pendingMissedTopics = (
    db
      .prepare(
        `SELECT COUNT(*) as c FROM student_missed_topics
         WHERE learner_id = ? AND revision_status IN ('Pending', 'Revision Scheduled')`
      )
      .get(learnerId) as { c: number }
  ).c;

  let pendingAssignments = 0;
  if (learner.current_batch_id) {
    const totalAsg = (
      db
        .prepare('SELECT COUNT(*) as c FROM assignments WHERE batch_id = ? AND (learner_id IS NULL OR learner_id = ?)')
        .get(learner.current_batch_id, learnerId) as { c: number }
    ).c;
    const submittedAsg = (
      db
        .prepare(
          `SELECT COUNT(*) as c FROM assignment_submissions s
           JOIN assignments a ON a.id = s.assignment_id
           WHERE s.learner_id = ? AND a.batch_id = ?`
        )
        .get(learnerId, learner.current_batch_id) as { c: number }
    ).c;
    pendingAssignments = Math.max(0, totalAsg - submittedAsg);
  }

  const assessAvgRow = db
    .prepare(
      `SELECT AVG((ar.marks_obtained * 100.0) / am.max_marks) as avg_pct
       FROM assessment_results ar
       JOIN assessments am ON am.id = ar.assessment_id
       WHERE ar.learner_id = ? AND am.max_marks > 0`
    )
    .get(learnerId) as { avg_pct: number | null };
  const assessmentAvg = assessAvgRow?.avg_pct != null ? Math.round(assessAvgRow.avg_pct) : 0;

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

export function saveSessionAttendanceTx(
  sessionId: number,
  items: AttendanceInputItem[],
  submitFinal: boolean,
  actorUserId: number,
  ipAddress = ''
): { saved: number; missedIdentified: number } {
  const session = db
    .prepare('SELECT id, batch_id, session_date, attendance_submitted FROM class_sessions WHERE id = ?')
    .get(sessionId) as
    | { id: number; batch_id: number; session_date: string; attendance_submitted: number }
    | undefined;

  if (!session) {
    throw new Error('Session not found');
  }

  const activeRosterCount = (
    db
      .prepare(
        `SELECT COUNT(*) as c
         FROM batch_students bs
         JOIN learners l ON l.id = bs.learner_id
         WHERE bs.batch_id = ? AND bs.is_current = 1 AND l.deleted_at IS NULL AND l.enrollment_status != 'Inactive'`
      )
      .get(session.batch_id) as { c: number }
  ).c;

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
      const rosterIds = db
        .prepare(
          `SELECT l.id FROM batch_students bs JOIN learners l ON l.id = bs.learner_id
           WHERE bs.batch_id = ? AND bs.is_current = 1 AND l.deleted_at IS NULL AND l.enrollment_status != 'Inactive'`
        )
        .all(session.batch_id) as Array<{ id: number }>;
      const missingCount = rosterIds.filter((r) => !providedIds.has(r.id)).length;
      if (missingCount > 0) {
        throw new Error(`Please mark attendance for all learners (${missingCount} still unmarked) before saving.`);
      }
    }
  }

  const sessionTopicRows = db
    .prepare('SELECT topic_id FROM session_topics WHERE session_id = ?')
    .all(sessionId) as Array<{ topic_id: number }>;
  const allSessionTopicIds = sessionTopicRows.map((r) => r.topic_id);

  let saved = 0;
  let missedIdentified = 0;

  const tx = db.transaction(() => {
    const findExistingAtt = db.prepare('SELECT id, status, remarks FROM attendance WHERE session_id = ? AND learner_id = ?');
    const deleteDraftAtt = db.prepare('DELETE FROM attendance WHERE session_id = ? AND learner_id = ?');
    const upsertAtt = db.prepare(
      `INSERT INTO attendance (session_id, learner_id, status, check_in_time, check_out_time, remarks, marked_by_user_id, updated_by_user_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(session_id, learner_id) DO UPDATE SET
         status = excluded.status,
         check_in_time = excluded.check_in_time,
         check_out_time = excluded.check_out_time,
         remarks = excluded.remarks,
         updated_by_user_id = excluded.updated_by_user_id,
         updated_at = datetime('now')`
    );

    const findPendingMissed = db.prepare(
      `SELECT id FROM student_missed_topics
       WHERE learner_id = ? AND topic_id = ? AND revision_status IN ('Pending', 'Revision Scheduled')`
    );
    const insertMissed = db.prepare(
      `INSERT INTO student_missed_topics (learner_id, batch_id, session_id, topic_id, missed_reason, revision_status, follow_up_date, remarks)
       VALUES (?, ?, ?, ?, ?, 'Pending', date(?, '+3 days'), ?)`
    );
    const upsertProgress = db.prepare(
      `INSERT INTO student_topic_progress (learner_id, batch_id, topic_id, status, practical_status, trainer_remarks, last_session_id, updated_by_user_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(learner_id, batch_id, topic_id) DO UPDATE SET
         status = CASE
           WHEN student_topic_progress.status = 'Completed' THEN 'Completed'
           ELSE excluded.status
         END,
         last_session_id = excluded.last_session_id,
         updated_by_user_id = excluded.updated_by_user_id,
         updated_at = datetime('now')`
    );

    for (const item of items) {
      if (!VALID_ATTENDANCE_STATUSES.has(item.status)) {
        if (!submitFinal && session.attendance_submitted === 0) {
          deleteDraftAtt.run(sessionId, item.learnerId);
        }
        continue;
      }

      const existing = findExistingAtt.get(sessionId, item.learnerId) as
        | { id: number; status: string; remarks: string }
        | undefined;

      upsertAtt.run(
        sessionId,
        item.learnerId,
        item.status,
        item.checkInTime || '',
        item.checkOutTime || '',
        item.remarks || '',
        actorUserId,
        actorUserId
      );
      saved++;

      if (session.attendance_submitted === 1 && existing && (existing.status !== item.status || existing.remarks !== (item.remarks || ''))) {
        logAudit(
          actorUserId,
          'ATTENDANCE_CORRECTION',
          'attendance',
          existing.id,
          { sessionId, learnerId: item.learnerId, status: existing.status, remarks: existing.remarks },
          { sessionId, learnerId: item.learnerId, status: item.status, remarks: item.remarks || '' },
          ipAddress
        );
      }

      // Attendance never marks topics Completed automatically!
      // Present -> Attended / Not Evaluated (if not already Completed)
      // Absent -> Missed Session + create deduplicated pending missed topic
      // Late -> missedTopicIds marked as Missed Session / Revision Required
      if (item.status === 'Present' || item.status === 'Excused') {
        for (const topicId of allSessionTopicIds) {
          upsertProgress.run(
            item.learnerId,
            session.batch_id,
            topicId,
            'Attended / Not Evaluated',
            'Pending',
            '',
            sessionId,
            actorUserId
          );
        }
      } else if (item.status === 'Absent') {
        for (const topicId of allSessionTopicIds) {
          upsertProgress.run(
            item.learnerId,
            session.batch_id,
            topicId,
            'Missed Session',
            'Pending',
            'Absent in session',
            sessionId,
            actorUserId
          );
          const dup = findPendingMissed.get(item.learnerId, topicId);
          if (!dup) {
            insertMissed.run(
              item.learnerId,
              session.batch_id,
              sessionId,
              topicId,
              'Absent',
              session.session_date,
              'Automatically identified from session absence'
            );
            missedIdentified++;
          }
        }
      } else if (item.status === 'Late') {
        const missedSet = new Set(item.missedTopicIds ?? []);
        for (const topicId of allSessionTopicIds) {
          if (missedSet.has(topicId)) {
            upsertProgress.run(
              item.learnerId,
              session.batch_id,
              topicId,
              'Revision Required',
              'Pending',
              'Missed before late arrival',
              sessionId,
              actorUserId
            );
            const dup = findPendingMissed.get(item.learnerId, topicId);
            if (!dup) {
              insertMissed.run(
                item.learnerId,
                session.batch_id,
                sessionId,
                topicId,
                'Late Arrival',
                session.session_date,
                'Missed topic segment due to late arrival'
              );
              missedIdentified++;
            }
          } else {
            upsertProgress.run(
              item.learnerId,
              session.batch_id,
              topicId,
              'Attended / Not Evaluated',
              'Pending',
              'Joined late; attended topic',
              sessionId,
              actorUserId
            );
          }
        }
      }
    }

    if (submitFinal) {
      db.prepare(
        `UPDATE class_sessions
         SET attendance_submitted = 1,
             attendance_submitted_at = COALESCE(attendance_submitted_at, datetime('now')),
             updated_at = datetime('now')
         WHERE id = ?`
      ).run(sessionId);
      logAudit(actorUserId, 'SUBMIT_ATTENDANCE', 'class_sessions', sessionId, null, { count: saved, missedIdentified }, ipAddress);
    }
  });

  tx();
  return { saved, missedIdentified };
}
