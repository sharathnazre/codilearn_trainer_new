import { Router } from 'express';
import fs from 'fs';
import multer from 'multer';
import path from 'path';
import { asyncHandler, db, hashPassword, withTransaction } from '../db.ts';
import {
  type AuthedRequest,
  getModuleScope,
  hasPermission,
  logAudit,
  requireAuth,
  requirePermission,
} from '../auth.ts';
import { isNewPasswordAllowed, inaccessiblePassword } from '../passwordPolicy.ts';
import { computeLearnerMetrics, getReferenceDate } from '../domainHelpers.ts';

const router = Router();

const PHOTO_DIR = path.resolve(process.cwd(), 'storage', 'photos');
if (!fs.existsSync(PHOTO_DIR)) {
  fs.mkdirSync(PHOTO_DIR, { recursive: true });
}
const photoUpload = multer({
  dest: PHOTO_DIR,
  limits: { fileSize: 3 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)) cb(null, true);
    else cb(new Error('Only JPG, PNG, and WEBP images are allowed.'));
  },
});

function modulesWithSyllabusSafe<T>(mods: T[]): T[] {
  return mods;
}

// ==================== COURSES & SYLLABUS ====================
router.get(
  '/courses',
  requireAuth,
  requirePermission('courses', 'view'),
  asyncHandler(async (req, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    const statusFilter = String(req.query.status || '').trim().toLowerCase();
    const courses = await db.query<Record<string, unknown>>(
      'SELECT * FROM courses WHERE deleted_at IS NULL ORDER BY id ASC'
    );

    const enriched = await Promise.all(
      courses.map(async (c) => {
        const cid = Number(c.id);
        const versions = await db.query<Record<string, unknown>>(
          'SELECT * FROM course_versions WHERE course_id = ? ORDER BY is_default DESC, id DESC',
          [cid]
        );

        const versionsWithSyllabus = await Promise.all(
          versions.map(async (v) => {
            const vid = Number(v.id);
            const modules = await db.query<Record<string, unknown>>(
              'SELECT * FROM course_modules WHERE course_version_id = ? AND is_active = 1 ORDER BY sequence_no ASC, id ASC',
              [vid]
            );

            const modulesWithTopics = await Promise.all(
              modules.map(async (m) => {
                const topics = await db.query(
                  'SELECT * FROM course_topics WHERE module_id = ? AND is_active = 1 ORDER BY sequence_no ASC, id ASC',
                  [Number(m.id)]
                );
                return { ...m, topics };
              })
            );
            return { ...v, modules: modulesWithSyllabusSafe(modulesWithTopics) };
          })
        );

        const defaultVersion = versionsWithSyllabus[0] as { modules?: Array<{ topics?: unknown[] }> } | undefined;
        const moduleCount = defaultVersion?.modules?.length ?? 0;
        const topicCount = (defaultVersion?.modules || []).reduce((acc, m) => acc + (m.topics?.length ?? 0), 0);

        const [associatedBatches, learnerCountRow] = await Promise.all([
          db.query(
            `SELECT id, batch_code, batch_name, batch_status, class_start_date
             FROM batches
             WHERE course_id = ? AND deleted_at IS NULL
             ORDER BY id DESC`,
            [cid]
          ),
          db.queryOne<{ cnt: number }>(
            'SELECT COUNT(*) as cnt FROM learners WHERE course_id = ? AND is_active = 1 AND deleted_at IS NULL',
            [cid]
          ),
        ]);

        const batchCount = associatedBatches.length;
        const learnerCount = Number(learnerCountRow?.cnt || 0);

        return {
          ...c,
          versions: versionsWithSyllabus,
          moduleCount,
          topicCount,
          associatedBatches,
          batchCount,
          learnerCount,
        };
      })
    );

    const full = enriched.filter((c: Record<string, any>) => {
      if (statusFilter === 'active' && Number(c.is_active) !== 1) return false;
      if (statusFilter === 'inactive' && Number(c.is_active) !== 0) return false;
      if (q) {
        const hay = [c.name, c.short_label, c.course_code, c.description].filter(Boolean).join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (req.query.page !== undefined) {
      const page = Math.max(1, Number(req.query.page || 1));
      const pageSize = Math.min(100, Math.max(5, Number(req.query.pageSize || 20)));
      const total = full.length;
      const paged = full.slice((page - 1) * pageSize, page * pageSize);
      res.json({ courses: paged, total, page, pageSize });
      return;
    }

    res.json({ courses: full, total: full.length });
  })
);

router.post(
  '/courses',
  requireAuth,
  requirePermission('courses', 'create'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const { name, shortLabel, courseCode, description, durationLabel, durationMonths, courseType } = req.body || {};
    if (!name || !courseCode) {
      res.status(400).json({ error: 'Course Name and Code are required.' });
      return;
    }

    try {
      const id = await withTransaction(async (tx) => {
        const ins = await tx.execute(
          'INSERT INTO courses (course_code, name, short_label, description, duration_label, duration_months, course_type, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, 1)',
          [
            String(courseCode).trim().toUpperCase(),
            String(name).trim(),
            String(shortLabel || name).trim(),
            String(description || ''),
            String(durationLabel || `${durationMonths || 6} Months`),
            Number(durationMonths || 6),
            String(courseType || 'Bootcamp'),
          ]
        );
        const cid = ins.insertId;

        await tx.execute(
          "INSERT INTO course_versions (course_id, version_label, effective_date, changelog, is_default, is_active) VALUES (?, 'v1.0', ?, 'Initial curriculum release', 1, 1)",
          [cid, getReferenceDate()]
        );

        return cid;
      });

      await logAudit(req.user!.id, 'CREATE_COURSE', 'courses', id, null, { name, courseCode }, req.ip || '');
      res.status(201).json({ id });
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to create course' });
    }
  })
);

router.patch(
  '/courses/:id',
  requireAuth,
  requirePermission('courses', 'edit'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const cid = Number(req.params.id);
    const existing = await db.queryOne<Record<string, unknown>>(
      'SELECT * FROM courses WHERE id = ? AND deleted_at IS NULL',
      [cid]
    );
    if (!existing) {
      res.status(404).json({ error: 'Course not found' });
      return;
    }
    const b = req.body || {};
    try {
      await db.execute(
        `UPDATE courses
         SET name = COALESCE(?, name),
             short_label = COALESCE(?, short_label),
             course_code = COALESCE(?, course_code),
             description = COALESCE(?, description),
             duration_label = COALESCE(?, duration_label),
             duration_months = COALESCE(?, duration_months),
             course_type = COALESCE(?, course_type),
             is_active = COALESCE(?, is_active),
             updated_at = NOW()
         WHERE id = ?`,
        [
          b.name ? String(b.name).trim() : null,
          b.shortLabel ? String(b.shortLabel).trim() : null,
          b.courseCode ? String(b.courseCode).trim().toUpperCase() : null,
          b.description !== undefined ? String(b.description) : null,
          b.durationLabel ? String(b.durationLabel).trim() : null,
          b.durationMonths !== undefined ? Number(b.durationMonths) : null,
          b.courseType !== undefined ? String(b.courseType) : null,
          b.isActive !== undefined ? (b.isActive ? 1 : 0) : null,
          cid,
        ]
      );
      await logAudit(req.user!.id, 'UPDATE_COURSE', 'courses', cid, { name: existing.name }, b, req.ip || '');
      res.json({ ok: true });
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to update course' });
    }
  })
);

router.get(
  '/courses/:id/delete-check',
  requireAuth,
  requirePermission('courses', 'delete'),
  asyncHandler(async (req, res) => {
    const cid = Number(req.params.id);
    const [activeRow, totalRow, learnersRow] = await Promise.all([
      db.queryOne<{ c: number }>(
        "SELECT COUNT(*) as c FROM batches WHERE course_id = ? AND deleted_at IS NULL AND batch_status IN ('Active', 'Upcoming')",
        [cid]
      ),
      db.queryOne<{ c: number }>('SELECT COUNT(*) as c FROM batches WHERE course_id = ? AND deleted_at IS NULL', [cid]),
      db.queryOne<{ c: number }>('SELECT COUNT(*) as c FROM learners WHERE course_id = ? AND deleted_at IS NULL', [cid]),
    ]);
    res.json({
      activeBatchesCount: Number(activeRow?.c || 0),
      totalBatchesCount: Number(totalRow?.c || 0),
      learnersCount: Number(learnersRow?.c || 0),
    });
  })
);

router.delete(
  '/courses/:id',
  requireAuth,
  requirePermission('courses', 'delete'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const cid = Number(req.params.id);
    const activeRow = await db.queryOne<{ c: number }>(
      "SELECT COUNT(*) as c FROM batches WHERE course_id = ? AND deleted_at IS NULL AND batch_status IN ('Active', 'Upcoming')",
      [cid]
    );
    const activeBatches = Number(activeRow?.c || 0);
    if (activeBatches > 0 && req.query.force !== '1') {
      res.status(409).json({
        error: `Course has ${activeBatches} active/upcoming batch(es). Deactivate instead or confirm archive.`,
      });
      return;
    }
    await db.execute('UPDATE courses SET is_active = 0, deleted_at = NOW(), updated_at = NOW() WHERE id = ?', [cid]);
    await logAudit(req.user!.id, 'ARCHIVE_COURSE', 'courses', cid, null, { is_active: 0 }, req.ip || '');
    res.json({ ok: true });
  })
);

router.post(
  '/courses/import',
  requireAuth,
  requirePermission('courses', 'create'),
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
        const name = String(r.name || r['Course Name'] || r.course_name || '').trim();
        const code = String(r.courseCode || r['Course Code'] || r.course_code || '').trim().toUpperCase();
        const shortLabel = String(r.shortLabel || r['Short Label'] || name).trim();
        const durationLabel = String(r.durationLabel || r.Duration || r.duration || '6 Months').trim();
        const description = String(r.description || r.Description || '').trim();
        const statusStr = String(r.status || r.Status || 'Active').trim().toLowerCase();

        if (!name || !code) {
          errors.push({ row: i + 1, reason: 'Course Name and Course Code are required.' });
          continue;
        }
        const dup = await tx.queryOne<{ id: number }>('SELECT id FROM courses WHERE UPPER(course_code) = ?', [code]);
        if (dup) {
          errors.push({ row: i + 1, reason: `Duplicate Course Code (${code}).` });
          continue;
        }

        const durationMatch = durationLabel.match(/^(\d+)\s*(weeks?|months?)?\b/i);
        const count = durationMatch ? Number(durationMatch[1]) : 6;
        const months = durationMatch?.[2]?.toLowerCase().startsWith('week') ? Math.max(1,Math.ceil(count/4.345)) : count;
        if(!Number.isInteger(months)||months<1||months>60){
          errors.push({row:i+1,reason:'Valid duration (weeks or months, up to 60 months) required.'});
          continue;
        }

        const ins = await tx.execute(
          'INSERT INTO courses (course_code, name, short_label, description, duration_label, duration_months, course_type, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          [code, name, shortLabel, description, durationLabel, months, 'Track', statusStr === 'inactive' ? 0 : 1]
        );
        const cid = ins.insertId;
        await tx.execute(
          "INSERT INTO course_versions (course_id, version_label, effective_date, changelog, is_default, is_active) VALUES (?, 'v1.0', ?, 'Imported curriculum', 1, 1)",
          [cid, getReferenceDate()]
        );
        imported++;
      }
    });

    await logAudit(req.user!.id, 'IMPORT_COURSES', 'courses', null, null, { imported, errorCount: errors.length }, req.ip || '');
    res.json({ imported, errors });
  })
);

router.get(
  '/courses/export',
  requireAuth,
  requirePermission('courses', 'export'),
  asyncHandler(async (_req, res) => {
    const rows = await db.query<Record<string, unknown>>(
      'SELECT course_code, name, short_label, description, duration_label, is_active FROM courses WHERE deleted_at IS NULL ORDER BY id'
    );
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [
      ['Course Code', 'Course Name', 'Short Label', 'Description', 'Duration', 'Status'].map(esc).join(','),
      ...rows.map((r) =>
        [r.course_code, r.name, r.short_label, r.description, r.duration_label, Number(r.is_active) === 1 ? 'Active' : 'Inactive']
          .map(esc)
          .join(',')
      ),
    ];
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="codilearn-courses.csv"');
    res.send(lines.join('\r\n'));
  })
);

router.post(
  '/courses/:id/versions',
  requireAuth,
  requirePermission('syllabus', 'create'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const courseId = Number(req.params.id);
    const { versionLabel, changelog, cloneFromVersionId } = req.body || {};
    if (!versionLabel) {
      res.status(400).json({ error: 'Version label is required (e.g., v2.0)' });
      return;
    }

    try {
      const id = await withTransaction(async (tx) => {
        const insV = await tx.execute(
          'INSERT INTO course_versions (course_id, version_label, effective_date, changelog, is_default, is_active) VALUES (?, ?, ?, ?, 0, 1)',
          [courseId, String(versionLabel).trim(), getReferenceDate(), String(changelog || '')]
        );
        const newVid = insV.insertId;

        if (cloneFromVersionId) {
          const mods = await tx.query<Record<string, unknown>>(
            'SELECT * FROM course_modules WHERE course_version_id = ? AND is_active = 1 ORDER BY sequence_no',
            [Number(cloneFromVersionId)]
          );
          for (const m of mods) {
            const insM = await tx.execute(
              'INSERT INTO course_modules (course_version_id, sequence_no, title, description, is_active) VALUES (?, ?, ?, ?, 1)',
              [newVid, m.sequence_no, m.title, m.description]
            );
            const newMid = insM.insertId;
            const topics = await tx.query<Record<string, unknown>>(
              'SELECT * FROM course_topics WHERE module_id = ? ORDER BY sequence_no',
              [Number(m.id)]
            );
            for (const t of topics) {
              await tx.execute(
                'INSERT INTO course_topics (module_id, topic_code, sequence_no, title, description, delivery_type, estimated_minutes, learning_objectives, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
                [
                  newMid,
                  t.topic_code,
                  t.sequence_no,
                  t.title,
                  t.description,
                  t.delivery_type,
                  t.estimated_minutes,
                  t.learning_objectives,
                  t.is_active,
                ]
              );
            }
          }
        }

        return newVid;
      });

      await logAudit(req.user!.id, 'CREATE_SYLLABUS_VERSION', 'course_versions', id, null, { courseId, versionLabel }, req.ip || '');
      res.status(201).json({ id });
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Could not create version' });
    }
  })
);

router.post(
  '/versions/:versionId/modules',
  requireAuth,
  requirePermission('syllabus', 'create'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const versionId = Number(req.params.versionId);
    const { title, description } = req.body || {};
    if (!title) {
      res.status(400).json({ error: 'Module title is required' });
      return;
    }
    const maxSeqRow = await db.queryOne<{ m: number }>(
      'SELECT COALESCE(MAX(sequence_no), 0) as m FROM course_modules WHERE course_version_id = ?',
      [versionId]
    );
    const ins = await db.execute(
      'INSERT INTO course_modules (course_version_id, sequence_no, title, description, is_active) VALUES (?, ?, ?, ?, 1)',
      [versionId, Number(maxSeqRow?.m || 0) + 1, String(title).trim(), String(description || '')]
    );
    res.status(201).json({ id: ins.insertId });
  })
);

router.patch(
  '/modules/:moduleId',
  requireAuth,
  requirePermission('syllabus', 'edit'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const moduleId = Number(req.params.moduleId);
    const { title, description, sequenceNo } = req.body || {};
    await db.execute(
      'UPDATE course_modules SET title = COALESCE(?, title), description = COALESCE(?, description), sequence_no = COALESCE(?, sequence_no) WHERE id = ?',
      [title ? String(title).trim() : null, description ?? null, sequenceNo !== undefined ? Number(sequenceNo) : null, moduleId]
    );
    res.json({ ok: true });
  })
);

router.get(
  '/modules/:moduleId/delete-check',
  requireAuth,
  requirePermission('syllabus', 'delete'),
  asyncHandler(async (req, res) => {
    const moduleId = Number(req.params.moduleId);
    const [topicRow, sessionRow, progressRow] = await Promise.all([
      db.queryOne<{ c: number }>('SELECT COUNT(*) as c FROM course_topics WHERE module_id = ? AND is_active = 1', [moduleId]),
      db.queryOne<{ c: number }>(
        `SELECT COUNT(*) as c
         FROM session_topics st
         JOIN course_topics ct ON ct.id = st.topic_id
         WHERE ct.module_id = ?`,
        [moduleId]
      ),
      db.queryOne<{ c: number }>(
        `SELECT COUNT(*) as c
         FROM student_topic_progress stp
         JOIN course_topics ct ON ct.id = stp.topic_id
         WHERE ct.module_id = ?`,
        [moduleId]
      ),
    ]);
    res.json({
      topicCount: Number(topicRow?.c || 0),
      sessionUsageCount: Number(sessionRow?.c || 0),
      progressCount: Number(progressRow?.c || 0),
    });
  })
);

router.delete(
  '/modules/:moduleId',
  requireAuth,
  requirePermission('syllabus', 'delete'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const moduleId = Number(req.params.moduleId);
    const mod = await db.queryOne<{ id: number; title: string }>('SELECT id, title FROM course_modules WHERE id = ?', [
      moduleId,
    ]);
    if (!mod) {
      res.status(404).json({ error: 'Module not found' });
      return;
    }

    const usedRow = await db.queryOne<{ c: number }>(
      `SELECT COUNT(DISTINCT ct.id) as c
       FROM course_topics ct
       WHERE ct.module_id = ?
         AND (
           EXISTS (SELECT 1 FROM session_topics st WHERE st.topic_id = ct.id)
           OR EXISTS (SELECT 1 FROM student_topic_progress stp WHERE stp.topic_id = ct.id)
           OR EXISTS (SELECT 1 FROM student_missed_topics smt WHERE smt.topic_id = ct.id)
         )`,
      [moduleId]
    );
    const usedTopicsCount = Number(usedRow?.c || 0);

    if (usedTopicsCount > 0) {
      await withTransaction(async (tx) => {
        await tx.execute('UPDATE course_modules SET is_active = 0 WHERE id = ?', [moduleId]);
        await tx.execute('UPDATE course_topics SET is_active = 0 WHERE module_id = ?', [moduleId]);
      });
      await logAudit(req.user!.id, 'ARCHIVE_MODULE', 'course_modules', moduleId, { title: mod.title }, { usedTopicsCount }, req.ip || '');
      res.json({ ok: true, softDeleted: true, usedTopicsCount });
      return;
    }

    await withTransaction(async (tx) => {
      await tx.execute('DELETE FROM course_topics WHERE module_id = ?', [moduleId]);
      await tx.execute('DELETE FROM course_modules WHERE id = ?', [moduleId]);
    });
    await logAudit(req.user!.id, 'DELETE_MODULE', 'course_modules', moduleId, { title: mod.title }, null, req.ip || '');
    res.json({ ok: true, softDeleted: false, usedTopicsCount: 0 });
  })
);

router.post(
  '/modules/:moduleId/topics',
  requireAuth,
  requirePermission('syllabus', 'create'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const moduleId = Number(req.params.moduleId);
    const { title, topicCode, description, deliveryType, estimatedMinutes, learningObjectives } = req.body || {};
    if (!title) {
      res.status(400).json({ error: 'Topic title is required' });
      return;
    }
    const maxSeqRow = await db.queryOne<{ m: number }>(
      'SELECT COALESCE(MAX(sequence_no), 0) as m FROM course_topics WHERE module_id = ?',
      [moduleId]
    );
    const maxSeq = Number(maxSeqRow?.m || 0);
    const code = String(topicCode || `TOP-${moduleId}-${maxSeq + 1}`).trim().toUpperCase();
    const ins = await db.execute(
      `INSERT INTO course_topics (module_id, topic_code, sequence_no, title, description, delivery_type, estimated_minutes, learning_objectives, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`,
      [
        moduleId,
        code,
        maxSeq + 1,
        String(title).trim(),
        String(description || ''),
        String(deliveryType || 'Theory & Practical'),
        Number(estimatedMinutes || 90),
        String(learningObjectives || ''),
      ]
    );
    res.status(201).json({ id: ins.insertId });
  })
);

router.post(
  '/modules/:moduleId/topics/reorder',
  requireAuth,
  requirePermission('syllabus', 'edit'),
  asyncHandler(async (req, res) => {
    const moduleId = Number(req.params.moduleId);
    const topicIds = Array.isArray(req.body?.topicIds) ? req.body.topicIds : [];
    await withTransaction(async (tx) => {
      for (let idx = 0; idx < topicIds.length; idx++) {
        await tx.execute('UPDATE course_topics SET sequence_no = ? WHERE id = ? AND module_id = ?', [
          idx + 1,
          Number(topicIds[idx]),
          moduleId,
        ]);
      }
    });
    res.json({ ok: true });
  })
);

router.patch(
  '/topics/:id',
  requireAuth,
  requirePermission('syllabus', 'edit'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const topicId = Number(req.params.id);
    const b = req.body || {};
    await db.execute(
      `UPDATE course_topics
       SET title = COALESCE(?, title),
           topic_code = COALESCE(?, topic_code),
           description = COALESCE(?, description),
           delivery_type = COALESCE(?, delivery_type),
           estimated_minutes = COALESCE(?, estimated_minutes),
           learning_objectives = COALESCE(?, learning_objectives),
           sequence_no = COALESCE(?, sequence_no),
           is_active = COALESCE(?, is_active)
       WHERE id = ?`,
      [
        b.title ?? null,
        b.topicCode ? String(b.topicCode).trim().toUpperCase() : null,
        b.description ?? null,
        b.deliveryType ?? null,
        b.estimatedMinutes !== undefined ? Number(b.estimatedMinutes) : null,
        b.learningObjectives ?? null,
        b.sequenceNo !== undefined ? Number(b.sequenceNo) : null,
        b.isActive !== undefined ? (b.isActive ? 1 : 0) : null,
        topicId,
      ]
    );
    res.json({ ok: true });
  })
);

router.get(
  '/topics/:id/delete-check',
  requireAuth,
  requirePermission('syllabus', 'delete'),
  asyncHandler(async (req, res) => {
    const topicId = Number(req.params.id);
    const [sesRow, progRow] = await Promise.all([
      db.queryOne<{ c: number }>('SELECT COUNT(*) as c FROM session_topics WHERE topic_id = ?', [topicId]),
      db.queryOne<{ c: number }>('SELECT COUNT(*) as c FROM student_topic_progress WHERE topic_id = ?', [topicId]),
    ]);
    res.json({
      sessionUsageCount: Number(sesRow?.c || 0),
      progressCount: Number(progRow?.c || 0),
    });
  })
);

router.delete(
  '/topics/:id',
  requireAuth,
  requirePermission('syllabus', 'delete'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const topicId = Number(req.params.id);
    const usedRow = await db.queryOne<{ c: number }>(
      `SELECT (
        (SELECT COUNT(*) FROM session_topics WHERE topic_id = ?) +
        (SELECT COUNT(*) FROM student_topic_progress WHERE topic_id = ?) +
        (SELECT COUNT(*) FROM student_missed_topics WHERE topic_id = ?)
      ) as c`,
      [topicId, topicId, topicId]
    );
    if (Number(usedRow?.c || 0) > 0) {
      await db.execute('UPDATE course_topics SET is_active = 0 WHERE id = ?', [topicId]);
      await logAudit(req.user!.id, 'ARCHIVE_TOPIC', 'course_topics', topicId, null, { softDeleted: true }, req.ip || '');
      res.json({ ok: true, softDeleted: true });
      return;
    }
    await db.execute('DELETE FROM course_topics WHERE id = ?', [topicId]);
    await logAudit(req.user!.id, 'DELETE_TOPIC', 'course_topics', topicId, null, { softDeleted: false }, req.ip || '');
    res.json({ ok: true, softDeleted: false });
  })
);

router.post(
  '/syllabus/import',
  requireAuth,
  requirePermission('syllabus', 'create'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    const defaultCourseId = req.body?.courseId ? Number(req.body.courseId) : null;
    const defaultVersionId = req.body?.versionId ? Number(req.body.versionId) : null;

    if (rows.length === 0) {
      res.status(400).json({ error: 'No syllabus rows provided.' });
      return;
    }

    let imported = 0;
    let skippedDuplicates = 0;
    const errors: Array<{ row: number; reason: string }> = [];

    await withTransaction(async (tx) => {
      const allCourses = await tx.query<{
        id: number;
        course_code: string;
        name: string;
        short_label: string;
      }>('SELECT id, course_code, name, short_label FROM courses WHERE deleted_at IS NULL');

      for (let i = 0; i < rows.length; i++) {
        const r = rows[i] || {};
        const courseName = String(r.Course || r.course || '').trim();
        const moduleTitle = String(r.Module || r.module || '').trim();
        const topicTitle = String(r.Topic || r.topic || '').trim();
        const description = String(r.Description || r.description || '').trim();
        const rawType = String(r.Type || r.type || 'Theory & Practical').trim();
        const orderVal = Number(r.Order || r.order || 0);

        if (!moduleTitle || !topicTitle) {
          errors.push({ row: i + 1, reason: 'Module and Topic are required.' });
          continue;
        }

        let targetCourseId = defaultCourseId;
        if (courseName) {
          const match = allCourses.find(
            (c) =>
              c.name.toLowerCase() === courseName.toLowerCase() ||
              c.short_label.toLowerCase() === courseName.toLowerCase() ||
              c.course_code.toLowerCase() === courseName.toLowerCase()
          );
          if (!match) {
            errors.push({ row: i + 1, reason: `Course "${courseName}" not found.` });
            continue;
          }
          targetCourseId = match.id;
        }

        if (!targetCourseId) {
          errors.push({ row: i + 1, reason: 'Course could not be resolved.' });
          continue;
        }

        let versionId = defaultVersionId;
        if (!versionId || (courseName && targetCourseId !== defaultCourseId)) {
          const vRow = await tx.queryOne<{ id: number }>(
            'SELECT id FROM course_versions WHERE course_id = ? ORDER BY is_default DESC, id DESC LIMIT 1',
            [targetCourseId]
          );
          if (!vRow) {
            errors.push({ row: i + 1, reason: 'No active syllabus version found for course.' });
            continue;
          }
          versionId = vRow.id;
        }

        let modRow = await tx.queryOne<{ id: number }>(
          'SELECT id FROM course_modules WHERE course_version_id = ? AND LOWER(title) = LOWER(?)',
          [versionId, moduleTitle]
        );
        if (!modRow) {
          const maxMRow = await tx.queryOne<{ m: number }>(
            'SELECT COALESCE(MAX(sequence_no), 0) as m FROM course_modules WHERE course_version_id = ?',
            [versionId]
          );
          const insM = await tx.execute(
            'INSERT INTO course_modules (course_version_id, sequence_no, title, description, is_active) VALUES (?, ?, ?, ?, 1)',
            [versionId, Number(maxMRow?.m || 0) + 1, moduleTitle, '']
          );
          modRow = { id: insM.insertId };
        }

        const dupTopic = await tx.queryOne<{ id: number }>(
          'SELECT id FROM course_topics WHERE module_id = ? AND LOWER(title) = LOWER(?)',
          [modRow.id, topicTitle]
        );
        if (dupTopic) {
          skippedDuplicates++;
          errors.push({ row: i + 1, reason: `Duplicate topic "${topicTitle}" in module "${moduleTitle}".` });
          continue;
        }

        const deliveryType = ['Theory', 'Practical', 'Theory & Practical'].includes(rawType) ? rawType : 'Theory & Practical';
        const maxTRow = await tx.queryOne<{ m: number }>(
          'SELECT COALESCE(MAX(sequence_no), 0) as m FROM course_topics WHERE module_id = ?',
          [modRow.id]
        );
        const seq = orderVal > 0 ? orderVal : Number(maxTRow?.m || 0) + 1;
        const code = `TOP-${modRow.id}-${seq}`;

        await tx.execute(
          `INSERT INTO course_topics (module_id, topic_code, sequence_no, title, description, delivery_type, estimated_minutes, learning_objectives, is_active)
           VALUES (?, ?, ?, ?, ?, ?, 90, '', 1)`,
          [modRow.id, code, seq, topicTitle, description, deliveryType]
        );
        imported++;
      }
    });

    await logAudit(
      req.user!.id,
      'IMPORT_SYLLABUS',
      'course_topics',
      null,
      null,
      { imported, skippedDuplicates, errors: errors.length },
      req.ip || ''
    );
    res.json({ imported, skippedDuplicates, errors });
  })
);

router.get(
  '/syllabus/export',
  requireAuth,
  requirePermission('syllabus', 'export'),
  asyncHandler(async (req, res) => {
    const courseId = req.query.courseId ? Number(req.query.courseId) : null;
    let sql = `
      SELECT c.name as course_name, cm.title as module_title, ct.title as topic_title,
             ct.description, ct.delivery_type, ct.sequence_no
      FROM course_topics ct
      JOIN course_modules cm ON cm.id = ct.module_id
      JOIN course_versions cv ON cv.id = cm.course_version_id
      JOIN courses c ON c.id = cv.course_id
      WHERE c.deleted_at IS NULL AND ct.is_active = 1
    `;
    const params: unknown[] = [];
    if (courseId) {
      sql += ' AND c.id = ?';
      params.push(courseId);
    }
    const rows = await db.query<Record<string, unknown>>(sql + ' ORDER BY c.id, cm.sequence_no, ct.sequence_no', params);
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [
      ['Course', 'Module', 'Topic', 'Description', 'Type', 'Order'].map(esc).join(','),
      ...rows.map((r) => [r.course_name, r.module_title, r.topic_title, r.description, r.delivery_type, r.sequence_no].map(esc).join(',')),
    ];
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="codilearn-syllabus.csv"');
    res.send(lines.join('\r\n'));
  })
);

// ==================== TRAINERS & MENTORS (COMPLETE CRUD + 9-TAB PROFILE) ====================
router.get(
  '/staff',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const user = req.user!;
    const scope = getModuleScope(user, 'trainers');
    const q = String(req.query.q || '').trim().toLowerCase();
    const roleFilter = String(req.query.role || '').trim();
    const statusFilter = String(req.query.status || '').trim();

    let trainerSql = `
      SELECT t.*, u.username, u.is_active as user_active
      FROM trainers t
      LEFT JOIN users u ON u.id = t.user_id
      WHERE t.deleted_at IS NULL
    `;
    const tParams: unknown[] = [];
    if (scope === 'own' && user.trainerId) {
      trainerSql += ' AND t.id = ?';
      tParams.push(user.trainerId);
    }

    const [trainers, mentors, assignmentHistory] = await Promise.all([
      db.query<Record<string, any>>(trainerSql + ' ORDER BY t.trainer_type ASC, t.full_name ASC', tParams),
      db.query<Record<string, any>>(
        `SELECT m.*, u.username
         FROM mentors m
         LEFT JOIN users u ON u.id = m.user_id
         WHERE m.deleted_at IS NULL
         ORDER BY m.full_name ASC`
      ),
      db.query(
        `SELECT bsa.*, b.batch_name, b.batch_code, t.full_name as trainer_name, m.full_name as mentor_name
         FROM batch_staff_assignments bsa
         JOIN batches b ON b.id = bsa.batch_id
         LEFT JOIN trainers t ON t.id = bsa.trainer_id
         LEFT JOIN mentors m ON m.id = bsa.mentor_id
         ORDER BY bsa.created_at DESC LIMIT 50`
      ),
    ]);

    const enrichedTrainersAll = await Promise.all(
      trainers.map(async (t): Promise<Record<string, any>> => {
        const tid = Number(t.id);
        const [activeBatches, allBatchesRow, learnersRow, sessionsRow, topicsRow] = await Promise.all([
          db.query(
            `SELECT b.id, b.batch_code, b.batch_name, b.class_days, b.start_time, b.end_time, b.batch_status
             FROM batches b
             WHERE b.deleted_at IS NULL AND (b.main_trainer_id = ? OR b.co_trainer_id = ?) AND b.batch_status IN ('Active', 'Upcoming')`,
            [tid, tid]
          ),
          db.queryOne<{ c: number }>(
            'SELECT COUNT(*) as c FROM batches WHERE deleted_at IS NULL AND (main_trainer_id = ? OR co_trainer_id = ?)',
            [tid, tid]
          ),
          db.queryOne<{ c: number }>(
            `SELECT COUNT(DISTINCT bs.learner_id) as c
             FROM batch_students bs
             JOIN batches b ON b.id = bs.batch_id
             JOIN learners l ON l.id = bs.learner_id
             WHERE bs.is_current = 1 AND l.deleted_at IS NULL AND l.is_active = 1
               AND (b.main_trainer_id = ? OR b.co_trainer_id = ?)`,
            [tid, tid]
          ),
          db.queryOne<{ c: number }>(
            "SELECT COUNT(*) as c FROM class_sessions WHERE (main_trainer_id = ? OR co_trainer_id = ?) AND session_status = 'Completed'",
            [tid, tid]
          ),
          db.queryOne<{ c: number }>('SELECT COUNT(*) as c FROM session_topics WHERE taught_by_trainer_id = ?', [tid]),
        ]);

        return {
          ...t,
          activeBatches,
          batchesCount: activeBatches.length,
          allBatchesCount: Number(allBatchesRow?.c || 0),
          learnersCount: Number(learnersRow?.c || 0),
          sessionsConducted: Number(sessionsRow?.c || 0),
          topicsTaught: Number(topicsRow?.c || 0),
        };
      })
    );

    const enrichedTrainers = enrichedTrainersAll.filter((t) => {
      if (roleFilter && roleFilter !== 'mentor' && t.trainer_type !== roleFilter) return false;
      if (roleFilter === 'mentor') return false;
      if (statusFilter && t.status !== statusFilter) return false;
      if (q) {
        const hay = [t.full_name, t.trainer_code, t.email, t.specialization, t.skills].filter(Boolean).join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const enrichedMentorsAll = await Promise.all(
      mentors.map(async (m): Promise<Record<string, any>> => {
        const mid = Number(m.id);
        const [activeBatches, learnersRow, followupsRow] = await Promise.all([
          db.query(
            "SELECT id, batch_code, batch_name, batch_status FROM batches WHERE deleted_at IS NULL AND mentor_id = ? AND batch_status IN ('Active', 'Upcoming')",
            [mid]
          ),
          db.queryOne<{ c: number }>(
            `SELECT COUNT(DISTINCT bs.learner_id) as c
             FROM batch_students bs
             JOIN batches b ON b.id = bs.batch_id
             WHERE bs.is_current = 1 AND b.mentor_id = ?`,
            [mid]
          ),
          db.queryOne<{ c: number }>('SELECT COUNT(*) as c FROM mentor_followups WHERE mentor_id = ?', [mid]),
        ]);
        return {
          ...m,
          assignedLearners: Number(learnersRow?.c || 0),
          followupsCount: Number(followupsRow?.c || 0),
          activeBatches,
          batchesCount: activeBatches.length,
        };
      })
    );

    const enrichedMentors = enrichedMentorsAll.filter((m) => {
      if (roleFilter && roleFilter !== 'mentor') return false;
      if (statusFilter && m.status !== statusFilter) return false;
      if (q) {
        const hay = [m.full_name, m.mentor_code, m.email, m.specialization].filter(Boolean).join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (req.query.page !== undefined) {
      const page = Math.max(1, Number(req.query.page || 1));
      const pageSize = Math.min(100, Math.max(5, Number(req.query.pageSize || 20)));
      const trainersTotal = enrichedTrainers.length;
      const mentorsTotal = enrichedMentors.length;
      const pagedTrainers = enrichedTrainers.slice((page - 1) * pageSize, page * pageSize);
      res.json({
        trainers: pagedTrainers,
        mentors: enrichedMentors,
        assignmentHistory,
        trainersTotal,
        mentorsTotal,
        page,
        pageSize,
      });
      return;
    }

    res.json({
      trainers: enrichedTrainers,
      mentors: enrichedMentors,
      assignmentHistory,
      trainersTotal: enrichedTrainers.length,
      mentorsTotal: enrichedMentors.length,
    });
  })
);

router.get(
  '/staff/trainers/:id',
  requireAuth,
  requirePermission('trainers', 'view'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const trainerId = Number(req.params.id);
    const user = req.user!;
    const scope = getModuleScope(user, 'trainers');
    if (scope === 'own' && user.trainerId !== trainerId) {
      res.status(403).json({ error: 'You can only view your own trainer profile.' });
      return;
    }

    const trainer = await db.queryOne<Record<string, unknown>>(
      `SELECT t.*, u.username, u.is_active as user_active, r.display_name as role_display_name
       FROM trainers t
       LEFT JOIN users u ON u.id = t.user_id
       LEFT JOIN user_roles r ON r.id = u.role_id
       WHERE t.id = ? AND t.deleted_at IS NULL`,
      [trainerId]
    );

    if (!trainer) {
      res.status(404).json({ error: 'Trainer not found' });
      return;
    }

    const [
      assignedBatches,
      learnersRaw,
      sessions,
      topicsCovered,
      attendanceUpdated,
      activityHistory,
      pendingAttendanceSessions,
    ] = await Promise.all([
      db.query(
        `SELECT b.*, c.name as course_name, c.short_label as course_short,
                mt.full_name as main_trainer_name, ct.full_name as co_trainer_name,
                (SELECT COUNT(*) FROM batch_students bs WHERE bs.batch_id = b.id AND bs.is_current = 1) as learners_count,
                (SELECT COUNT(*) FROM class_sessions cs WHERE cs.batch_id = b.id AND cs.session_status = 'Completed') as completed_sessions
         FROM batches b
         JOIN courses c ON c.id = b.course_id
         JOIN trainers mt ON mt.id = b.main_trainer_id
         LEFT JOIN trainers ct ON ct.id = b.co_trainer_id
         WHERE b.deleted_at IS NULL AND (b.main_trainer_id = ? OR b.co_trainer_id = ?)
         ORDER BY b.batch_status ASC, b.class_start_date DESC`,
        [trainerId, trainerId]
      ),
      db.query<Record<string, unknown>>(
        `SELECT DISTINCT l.id, l.student_id, l.full_name, l.email, l.phone, l.enrollment_status,
                b.id as batch_id, b.batch_name, c.short_label as course_short
         FROM batch_students bs
         JOIN batches b ON b.id = bs.batch_id
         JOIN learners l ON l.id = bs.learner_id
         JOIN courses c ON c.id = b.course_id
         WHERE bs.is_current = 1 AND l.deleted_at IS NULL AND (b.main_trainer_id = ? OR b.co_trainer_id = ?)
         ORDER BY l.full_name ASC`,
        [trainerId, trainerId]
      ),
      db.query<Record<string, unknown>>(
        `SELECT cs.*, b.batch_name, c.short_label as course_short,
                (SELECT COUNT(*) FROM session_topics st WHERE st.session_id = cs.id) as topics_count,
                (SELECT COUNT(*) FROM attendance a WHERE a.session_id = cs.id AND a.status = 'Present') as present_count,
                (SELECT COUNT(*) FROM attendance a WHERE a.session_id = cs.id AND a.status = 'Absent') as absent_count
         FROM class_sessions cs
         JOIN batches b ON b.id = cs.batch_id
         JOIN courses c ON c.id = cs.course_id
         WHERE cs.main_trainer_id = ? OR cs.co_trainer_id = ?
         ORDER BY cs.session_date DESC, cs.start_time DESC`,
        [trainerId, trainerId]
      ),
      db.query(
        `SELECT st.*, ct.title as topic_title, ct.topic_code, cm.title as module_name,
                cs.session_date, cs.session_code, b.batch_name, c.short_label as course_short
         FROM session_topics st
         JOIN course_topics ct ON ct.id = st.topic_id
         JOIN course_modules cm ON cm.id = ct.module_id
         JOIN class_sessions cs ON cs.id = st.session_id
         JOIN batches b ON b.id = cs.batch_id
         JOIN courses c ON c.id = cs.course_id
         WHERE st.taught_by_trainer_id = ?
         ORDER BY cs.session_date DESC, st.id DESC`,
        [trainerId]
      ),
      trainer.user_id
        ? db.query(
            `SELECT cs.id as session_id, cs.session_code, cs.session_date, cs.session_title, b.batch_name,
                    COUNT(a.id) as total_marked,
                    SUM(CASE WHEN a.status = 'Present' THEN 1 ELSE 0 END) as present_count,
                    SUM(CASE WHEN a.status = 'Absent' THEN 1 ELSE 0 END) as absent_count,
                    MAX(a.updated_at) as last_updated_at
             FROM attendance a
             JOIN class_sessions cs ON cs.id = a.session_id
             JOIN batches b ON b.id = cs.batch_id
             WHERE a.marked_by_user_id = ? OR a.updated_by_user_id = ?
             GROUP BY cs.id, cs.session_code, cs.session_date, cs.session_title, b.batch_name
             ORDER BY cs.session_date DESC`,
            [Number(trainer.user_id), Number(trainer.user_id)]
          )
        : Promise.resolve([]),
      trainer.user_id
        ? db.query(
            `SELECT al.*, u.full_name as actor_name
             FROM audit_logs al
             LEFT JOIN users u ON u.id = al.user_id
             WHERE al.user_id = ? OR (al.entity_type = 'trainers' AND al.entity_id = ?)
             ORDER BY al.created_at DESC LIMIT 40`,
            [Number(trainer.user_id), trainerId]
          )
        : Promise.resolve([]),
      db.query(
        `SELECT cs.id, cs.session_code, cs.session_date, cs.start_time, cs.end_time, cs.session_title, cs.session_status,
                b.id as batch_id, b.batch_name, c.short_label as course_short,
                (SELECT COUNT(*) FROM batch_students bs JOIN learners l ON l.id = bs.learner_id WHERE bs.batch_id = b.id AND bs.is_current = 1 AND l.deleted_at IS NULL AND l.enrollment_status != 'Inactive') as learners_count
         FROM class_sessions cs
         JOIN batches b ON b.id = cs.batch_id
         JOIN courses c ON c.id = cs.course_id
         WHERE (cs.main_trainer_id = ? OR cs.co_trainer_id = ?)
           AND cs.session_status != 'Cancelled'
           AND cs.attendance_submitted = 0
           AND b.deleted_at IS NULL
         ORDER BY cs.session_date DESC, cs.start_time DESC`,
        [trainerId, trainerId]
      ),
    ]);

    const assignedLearners = await Promise.all(
      learnersRaw.map(async (l) => ({
        ...l,
        ...(await computeLearnerMetrics(Number(l.id))),
      }))
    );

    const today = getReferenceDate();
    const completedSessions = sessions.filter((s) => s.session_status === 'Completed');
    const upcomingSessions = sessions.filter((s) => s.session_status === 'Scheduled' && String(s.session_date) >= today);

    res.json({
      trainer,
      overview: {
        totalAssignedBatches: assignedBatches.length,
        totalAssignedLearners: assignedLearners.length,
        totalSessionsConducted: completedSessions.length,
        totalTopicsCovered: topicsCovered.length,
        upcomingSessionsCount: upcomingSessions.length,
        upcomingSessions: upcomingSessions.slice(0, 5),
        recentActivities: activityHistory.slice(0, 8),
      },
      assignedBatches,
      assignedLearners,
      sessions,
      topicsCovered,
      attendanceUpdated,
      pendingAttendanceSessions,
      attendanceSummary: {
        sessionsConducted: completedSessions.length,
        attendanceSubmittedCount: attendanceUpdated.length,
        pendingAttendanceCount: pendingAttendanceSessions.length,
      },
      activityHistory,
    });
  })
);

router.post(
  '/staff/trainers',
  requireAuth,
  requirePermission('trainers', 'create'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const b = req.body || {};
    const fullName = String(b.fullName || '').trim();
    const email = String(b.email || '').trim().toLowerCase();
    const phone = String(b.phone || '').trim();
    const trainerType = b.trainerType === 'co_trainer' ? 'co_trainer' : 'main_trainer';

    if (!fullName || !email || !phone) {
      res.status(400).json({ error: 'Full Name, Email, and Phone are required.' });
      return;
    }

    try {
      const out = await withTransaction(async (tx) => {
        const roleRow = await tx.queryOne<{ id: number }>('SELECT id FROM user_roles WHERE role_key = ?', [trainerType]);
        if (!roleRow) throw new Error(`Role ${trainerType} missing`);
        const username = String(b.username || email.split('@')[0]).trim().toLowerCase();
        const password = String(b.password || '');
        if (password && !isNewPasswordAllowed(password)) throw new Error('Set a unique password of at least 12 characters or leave blank to create an inactive account.');
        const accountStatus = b.status === 'Inactive' || !password ? 0 : 1;

        const existingUser = await tx.queryOne<{ id: number }>('SELECT id FROM users WHERE LOWER(email) = ?', [email]);
        let userId = existingUser?.id;
        if (!userId) {
          const insU = await tx.execute(
            'INSERT INTO users (email, username, password_hash, full_name, role_id, is_active) VALUES (?, ?, ?, ?, ?, ?)',
            [email, username, hashPassword(password || inaccessiblePassword()), fullName, roleRow.id, accountStatus]
          );
          userId = insU.insertId;
        }

        const countRow = await tx.queryOne<{ c: number }>('SELECT COUNT(*) as c FROM trainers');
        const prefix = trainerType === 'co_trainer' ? 'CTN' : 'TRN';
        const code = `${prefix}-${String(Number(countRow?.c || 0) + 1).padStart(3, '0')}`;

        const insT = await tx.execute(
          `INSERT INTO trainers (
            user_id, trainer_code, trainer_type, full_name, email, phone,
            specialization, qualifications, experience_years, skills, joining_date, bio, address, profile_photo, status
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            userId,
            code,
            trainerType,
            fullName,
            email,
            phone,
            String(b.specialization || 'Technical Training'),
            String(b.qualifications || ''),
            Number(b.experienceYears || 2),
            String(b.skills || ''),
            String(b.joiningDate || getReferenceDate()),
            String(b.bio || ''),
            String(b.address || ''),
            String(b.profilePhoto || ''),
            ['Active', 'Inactive', 'On Leave'].includes(String(b.status)) ? String(b.status) : 'Active',
          ]
        );

        return { id: insT.insertId, trainerCode: code };
      });

      await logAudit(req.user!.id, 'CREATE_TRAINER', 'trainers', out.id, null, { fullName, trainerType, code: out.trainerCode }, req.ip || '');
      res.status(201).json(out);
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to create trainer' });
    }
  })
);

router.patch(
  '/staff/trainers/:id',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const trainerId = Number(req.params.id);
    const user = req.user!;
    const isAdmin = user.role === 'admin' || getModuleScope(user, 'trainers') === 'full';
    const isOwn = user.trainerId === trainerId && hasPermission(user, 'trainers', 'edit');

    if (!isAdmin && !isOwn) {
      res.status(403).json({ error: 'You do not have permission to edit this trainer profile.' });
      return;
    }

    const existing = await db.queryOne<Record<string, unknown>>(
      'SELECT * FROM trainers WHERE id = ? AND deleted_at IS NULL',
      [trainerId]
    );
    if (!existing) {
      res.status(404).json({ error: 'Trainer not found' });
      return;
    }

    const b = req.body || {};

    await withTransaction(async (tx) => {
      if (isAdmin) {
        await tx.execute(
          `UPDATE trainers
           SET full_name = COALESCE(?, full_name),
               phone = COALESCE(?, phone),
               address = COALESCE(?, address),
               profile_photo = COALESCE(?, profile_photo),
               trainer_type = COALESCE(?, trainer_type),
               specialization = COALESCE(?, specialization),
               qualifications = COALESCE(?, qualifications),
               experience_years = COALESCE(?, experience_years),
               skills = COALESCE(?, skills),
               joining_date = COALESCE(?, joining_date),
               bio = COALESCE(?, bio),
               status = COALESCE(?, status),
               updated_at = NOW()
           WHERE id = ?`,
          [
            b.fullName ? String(b.fullName).trim() : null,
            b.phone ? String(b.phone).trim() : null,
            b.address !== undefined ? String(b.address) : null,
            b.profilePhoto !== undefined ? String(b.profilePhoto) : null,
            b.trainerType && ['main_trainer', 'co_trainer'].includes(b.trainerType) ? b.trainerType : null,
            b.specialization !== undefined ? String(b.specialization) : null,
            b.qualifications !== undefined ? String(b.qualifications) : null,
            b.experienceYears !== undefined ? Number(b.experienceYears) : null,
            b.skills !== undefined ? String(b.skills) : null,
            b.joiningDate !== undefined ? String(b.joiningDate) : null,
            b.bio !== undefined ? String(b.bio) : null,
            b.status && ['Active', 'Inactive', 'On Leave'].includes(b.status) ? b.status : null,
            trainerId,
          ]
        );

        if (existing.user_id) {
          if (b.fullName) {
            await tx.execute('UPDATE users SET full_name = ? WHERE id = ?', [String(b.fullName).trim(), Number(existing.user_id)]);
          }
          if (b.status) {
            await tx.execute('UPDATE users SET is_active = ? WHERE id = ?', [b.status === 'Inactive' ? 0 : 1, Number(existing.user_id)]);
          }
          if (b.trainerType && ['main_trainer', 'co_trainer'].includes(b.trainerType)) {
            const roleRow = await tx.queryOne<{ id: number }>('SELECT id FROM user_roles WHERE role_key = ?', [b.trainerType]);
            if (roleRow) {
              await tx.execute('UPDATE users SET role_id = ? WHERE id = ?', [roleRow.id, Number(existing.user_id)]);
            }
          }
        }
      } else {
        await tx.execute(
          `UPDATE trainers
           SET full_name = COALESCE(?, full_name),
               phone = COALESCE(?, phone),
               address = COALESCE(?, address),
               profile_photo = COALESCE(?, profile_photo),
               qualifications = COALESCE(?, qualifications),
               skills = COALESCE(?, skills),
               bio = COALESCE(?, bio),
               updated_at = NOW()
           WHERE id = ?`,
          [
            b.fullName ? String(b.fullName).trim() : null,
            b.phone ? String(b.phone).trim() : null,
            b.address !== undefined ? String(b.address) : null,
            b.profilePhoto !== undefined ? String(b.profilePhoto) : null,
            b.qualifications !== undefined ? String(b.qualifications) : null,
            b.skills !== undefined ? String(b.skills) : null,
            b.bio !== undefined ? String(b.bio) : null,
            trainerId,
          ]
        );
        if (b.fullName && existing.user_id) {
          await tx.execute('UPDATE users SET full_name = ? WHERE id = ?', [String(b.fullName).trim(), Number(existing.user_id)]);
        }
      }
    });

    await logAudit(user.id, 'UPDATE_TRAINER', 'trainers', trainerId, { status: existing.status }, b, req.ip || '');
    res.json({ ok: true });
  })
);

router.get(
  '/staff/trainers/:id/delete-check',
  requireAuth,
  requirePermission('trainers', 'delete'),
  asyncHandler(async (req, res) => {
    const trainerId = Number(req.params.id);
    const [activeBatches, histRow] = await Promise.all([
      db.query(
        `SELECT id, batch_code, batch_name, batch_status,
                CASE WHEN main_trainer_id = ? THEN 'main_trainer' ELSE 'co_trainer' END as assigned_role
         FROM batches
         WHERE deleted_at IS NULL AND batch_status IN ('Active', 'Upcoming')
           AND (main_trainer_id = ? OR co_trainer_id = ?)`,
        [trainerId, trainerId, trainerId]
      ),
      db.queryOne<{ c: number }>('SELECT COUNT(*) as c FROM class_sessions WHERE main_trainer_id = ? OR co_trainer_id = ?', [
        trainerId,
        trainerId,
      ]),
    ]);

    res.json({ activeBatches, historicalSessions: Number(histRow?.c || 0) });
  })
);

router.delete(
  '/staff/trainers/:id',
  requireAuth,
  requirePermission('trainers', 'delete'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const trainerId = Number(req.params.id);
    const reassignTo =
      req.body?.reassignToTrainerId || req.query.reassignToTrainerId
        ? Number(req.body?.reassignToTrainerId || req.query.reassignToTrainerId)
        : null;

    const existing = await db.queryOne<Record<string, unknown>>(
      'SELECT * FROM trainers WHERE id = ? AND deleted_at IS NULL',
      [trainerId]
    );
    if (!existing) {
      res.status(404).json({ error: 'Trainer not found' });
      return;
    }

    const activeBatches = await db.query<{
      id: number;
      batch_name: string;
      main_trainer_id: number;
      co_trainer_id: number | null;
    }>(
      `SELECT id, batch_name, main_trainer_id, co_trainer_id
       FROM batches
       WHERE deleted_at IS NULL AND batch_status IN ('Active', 'Upcoming')
         AND (main_trainer_id = ? OR co_trainer_id = ?)`,
      [trainerId, trainerId]
    );

    if (activeBatches.length > 0 && !reassignTo) {
      res.status(409).json({
        error: 'Trainer is assigned to active/upcoming batches. Select a replacement trainer before deleting.',
        activeBatches,
      });
      return;
    }

    try {
      await withTransaction(async (tx) => {
        if (activeBatches.length > 0 && reassignTo) {
          if (reassignTo === trainerId) throw new Error('Replacement trainer cannot be the same trainer.');
          for (const b of activeBatches) {
            if (Number(b.main_trainer_id) === trainerId) {
              await tx.execute(
                "UPDATE batch_staff_assignments SET is_current = 0, assigned_to = CURDATE() WHERE batch_id = ? AND staff_role = 'main_trainer' AND is_current = 1",
                [b.id]
              );
              await tx.execute(
                "INSERT INTO batch_staff_assignments (batch_id, staff_role, trainer_id, assigned_from, is_current, notes) VALUES (?, 'main_trainer', ?, CURDATE(), 1, 'Reassigned prior to trainer deactivation')",
                [b.id, reassignTo]
              );
              await tx.execute('UPDATE batches SET main_trainer_id = ? WHERE id = ?', [reassignTo, b.id]);
              await tx.execute('UPDATE learners SET main_trainer_id = ? WHERE current_batch_id = ?', [reassignTo, b.id]);
            }
            if (Number(b.co_trainer_id) === trainerId) {
              await tx.execute(
                "UPDATE batch_staff_assignments SET is_current = 0, assigned_to = CURDATE() WHERE batch_id = ? AND staff_role = 'co_trainer' AND is_current = 1",
                [b.id]
              );
              await tx.execute(
                "INSERT INTO batch_staff_assignments (batch_id, staff_role, trainer_id, assigned_from, is_current, notes) VALUES (?, 'co_trainer', ?, CURDATE(), 1, 'Reassigned prior to trainer deactivation')",
                [b.id, reassignTo]
              );
              await tx.execute('UPDATE batches SET co_trainer_id = ? WHERE id = ?', [reassignTo, b.id]);
              await tx.execute('UPDATE learners SET co_trainer_id = ? WHERE current_batch_id = ?', [reassignTo, b.id]);
            }
          }
        }

        await tx.execute("UPDATE trainers SET status = 'Inactive', deleted_at = NOW(), updated_at = NOW() WHERE id = ?", [
          trainerId,
        ]);
        if (existing.user_id) {
          await tx.execute('UPDATE users SET is_active = 0 WHERE id = ?', [Number(existing.user_id)]);
        }
      });

      await logAudit(req.user!.id, 'SOFT_DELETE_TRAINER', 'trainers', trainerId, { name: existing.full_name }, { reassignTo }, req.ip || '');
      res.json({ ok: true });
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to delete trainer' });
    }
  })
);

router.post(
  '/staff/trainers/:id/photo',
  requireAuth,
  photoUpload.single('file'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const trainerId = Number(req.params.id);
    const user = req.user!;
    if (user.role !== 'admin' && user.trainerId !== trainerId) {
      res.status(403).json({ error: 'Access denied' });
      return;
    }
    if (!req.file) {
      res.status(400).json({ error: 'Photo file is required.' });
      return;
    }
    const photoUrl = `/api/staff/photos/${req.file.filename}`;
    await db.execute('UPDATE trainers SET profile_photo = ? WHERE id = ?', [photoUrl, trainerId]);
    res.json({ profilePhoto: photoUrl });
  })
);

router.get('/staff/photos/:filename', requireAuth, (req, res) => {
  const safeName = path.basename(String(req.params.filename || ''));
  const resolved = path.resolve(PHOTO_DIR, safeName);
  if (!resolved.startsWith(PHOTO_DIR + path.sep) || !fs.existsSync(resolved)) {
    res.status(404).json({ error: 'Photo not found' });
    return;
  }
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.sendFile(resolved);
});

router.post(
  '/staff/trainers/import',
  requireAuth,
  requirePermission('trainers', 'create'),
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
        const fullName = String(r.fullName || r['Full Name'] || r.full_name || '').trim();
        const email = String(r.email || r.Email || '').trim().toLowerCase();
        const phone = String(r.phone || r.Phone || '').trim();
        const roleStr = String(r.role || r.Role || r.trainerType || 'Main Trainer').trim().toLowerCase();
        const specialization = String(r.specialization || r.Specialization || 'Technical Training').trim();
        const qualifications = String(r.qualifications || r.Qualifications || '').trim();
        const exp = Number(r.experienceYears || r.Experience || 2);

        if (!fullName || !email || !phone) {
          errors.push({ row: i + 1, reason: 'Full Name, Email, and Phone are required.' });
          continue;
        }
        const dup = await tx.queryOne<{ id: number }>('SELECT id FROM trainers WHERE LOWER(email) = ?', [email]);
        if (dup) {
          errors.push({ row: i + 1, reason: `Duplicate email (${email}).` });
          continue;
        }

        const trainerType = roleStr.includes('co') ? 'co_trainer' : 'main_trainer';
        const roleRow = await tx.queryOne<{ id: number }>('SELECT id FROM user_roles WHERE role_key = ?', [trainerType]);
        if (!roleRow) continue;
        const existingUser = await tx.queryOne<{ id: number }>('SELECT id FROM users WHERE LOWER(email) = ?', [email]);
        let uid = existingUser?.id;
        if (!uid) {
          const insU = await tx.execute(
            'INSERT INTO users (email, username, password_hash, full_name, role_id, is_active) VALUES (?, ?, ?, ?, ?, 0)',
            [email, email.split('@')[0], hashPassword(inaccessiblePassword()), fullName, roleRow.id]
          );
          uid = insU.insertId;
        }
        const countRow = await tx.queryOne<{ c: number }>('SELECT COUNT(*) as c FROM trainers');
        const code = `${trainerType === 'co_trainer' ? 'CTN' : 'TRN'}-${String(Number(countRow?.c || 0) + 1).padStart(3, '0')}`;

        await tx.execute(
          `INSERT INTO trainers (user_id, trainer_code, trainer_type, full_name, email, phone, specialization, qualifications, experience_years, joining_date, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Active')`,
          [uid, code, trainerType, fullName, email, phone, specialization, qualifications, exp, getReferenceDate()]
        );
        imported++;
      }
    });

    await logAudit(req.user!.id, 'IMPORT_TRAINERS', 'trainers', null, null, { imported, errors: errors.length }, req.ip || '');
    res.json({ imported, errors });
  })
);

router.get(
  '/staff/trainers-export',
  requireAuth,
  requirePermission('trainers', 'export'),
  asyncHandler(async (_req, res) => {
    const rows = await db.query<Record<string, unknown>>(
      'SELECT trainer_code, full_name, trainer_type, email, phone, specialization, qualifications, experience_years, status FROM trainers WHERE deleted_at IS NULL ORDER BY id'
    );
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [
      ['Trainer ID', 'Full Name', 'Role', 'Email', 'Phone', 'Specialization', 'Qualifications', 'Experience', 'Status'].map(esc).join(','),
      ...rows.map((r) =>
        [
          r.trainer_code,
          r.full_name,
          r.trainer_type === 'co_trainer' ? 'Co-Trainer' : 'Main Trainer',
          r.email,
          r.phone,
          r.specialization,
          r.qualifications,
          r.experience_years,
          r.status,
        ]
          .map(esc)
          .join(',')
      ),
    ];
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="codilearn-trainers.csv"');
    res.send(lines.join('\r\n'));
  })
);

router.post(
  '/staff/mentors',
  requireAuth,
  requirePermission('trainers', 'create'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const b = req.body || {};
    const fullName = String(b.fullName || '').trim();
    const email = String(b.email || '').trim().toLowerCase();
    const phone = String(b.phone || '').trim();

    if (!fullName || !email || !phone) {
      res.status(400).json({ error: 'Name, email, and phone are required.' });
      return;
    }

    try {
      const id = await withTransaction(async (tx) => {
        const roleRow = await tx.queryOne<{ id: number }>("SELECT id FROM user_roles WHERE role_key = 'mentor'");
        if (!roleRow) throw new Error('Mentor role missing');
        const existingU = await tx.queryOne<{ id: number }>('SELECT id FROM users WHERE LOWER(email) = ?', [email]);
        let userId = existingU?.id;
        if (!userId) {
          const password = String(b.password || '');
          if (password && !isNewPasswordAllowed(password)) throw new Error('Set a unique password of at least 12 characters or leave blank to create an inactive account.');
          const insU = await tx.execute(
            'INSERT INTO users (email, username, password_hash, full_name, role_id, is_active) VALUES (?, ?, ?, ?, ?, ?)',
            [email, String(b.username || email.split('@')[0]), hashPassword(password || inaccessiblePassword()), fullName, roleRow.id, password ? 1 : 0]
          );
          userId = insU.insertId;
        }
        const countRow = await tx.queryOne<{ c: number }>('SELECT COUNT(*) as c FROM mentors');
        const code = `MNT-${String(Number(countRow?.c || 0) + 1).padStart(3, '0')}`;

        const insM = await tx.execute(
          `INSERT INTO mentors (user_id, mentor_code, full_name, email, phone, specialization, qualifications, experience_years, joining_date, bio, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Active')`,
          [
            userId,
            code,
            fullName,
            email,
            phone,
            String(b.specialization || 'Learner Success & Mentoring'),
            String(b.qualifications || ''),
            Number(b.experienceYears || 3),
            String(b.joiningDate || getReferenceDate()),
            String(b.bio || ''),
          ]
        );
        return insM.insertId;
      });

      await logAudit(req.user!.id, 'CREATE_MENTOR', 'mentors', id, null, { fullName }, req.ip || '');
      res.status(201).json({ id });
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to create mentor' });
    }
  })
);

router.patch(
  '/staff/mentors/:id',
  requireAuth,
  requirePermission('trainers', 'edit'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const mentorId = Number(req.params.id);
    const existing = await db.queryOne<Record<string, unknown>>(
      'SELECT * FROM mentors WHERE id = ? AND deleted_at IS NULL',
      [mentorId]
    );
    if (!existing) {
      res.status(404).json({ error: 'Mentor not found' });
      return;
    }
    const b = req.body || {};
    await withTransaction(async (tx) => {
      await tx.execute(
        `UPDATE mentors
         SET full_name = COALESCE(?, full_name),
             phone = COALESCE(?, phone),
             specialization = COALESCE(?, specialization),
             qualifications = COALESCE(?, qualifications),
             experience_years = COALESCE(?, experience_years),
             bio = COALESCE(?, bio),
             status = COALESCE(?, status),
             updated_at = NOW()
         WHERE id = ?`,
        [
          b.fullName ? String(b.fullName).trim() : null,
          b.phone ? String(b.phone).trim() : null,
          b.specialization !== undefined ? String(b.specialization) : null,
          b.qualifications !== undefined ? String(b.qualifications) : null,
          b.experienceYears !== undefined ? Number(b.experienceYears) : null,
          b.bio !== undefined ? String(b.bio) : null,
          b.status && ['Active', 'Inactive', 'On Leave'].includes(String(b.status)) ? String(b.status) : null,
          mentorId,
        ]
      );
      if (existing.user_id) {
        if (b.fullName) {
          await tx.execute('UPDATE users SET full_name = ? WHERE id = ?', [String(b.fullName).trim(), Number(existing.user_id)]);
        }
        if (b.status) {
          await tx.execute('UPDATE users SET is_active = ? WHERE id = ?', [b.status === 'Inactive' ? 0 : 1, Number(existing.user_id)]);
        }
      }
    });
    await logAudit(req.user!.id, 'UPDATE_MENTOR', 'mentors', mentorId, { fullName: existing.full_name, status: existing.status }, b, req.ip || '');
    res.json({ ok: true });
  })
);

router.delete(
  '/staff/mentors/:id',
  requireAuth,
  requirePermission('trainers', 'delete'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const mentorId = Number(req.params.id);
    const existing = await db.queryOne<{ user_id: number | null; full_name: string }>(
      'SELECT user_id, full_name FROM mentors WHERE id = ? AND deleted_at IS NULL',
      [mentorId]
    );
    if (!existing) {
      res.status(404).json({ error: 'Mentor not found' });
      return;
    }
    await withTransaction(async (tx) => {
      await tx.execute('UPDATE batches SET mentor_id = NULL WHERE mentor_id = ?', [mentorId]);
      await tx.execute("UPDATE mentors SET status = 'Inactive', deleted_at = NOW() WHERE id = ?", [mentorId]);
      if (existing.user_id) await tx.execute('UPDATE users SET is_active = 0 WHERE id = ?', [existing.user_id]);
    });
    await logAudit(req.user!.id, 'DELETE_MENTOR', 'mentors', mentorId, { fullName: existing.full_name }, null, req.ip || '');
    res.json({ ok: true });
  })
);

export default router;
