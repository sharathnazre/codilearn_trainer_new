import { Router } from 'express';
import { db, hashPassword, verifyPassword } from '../db.ts';
import {
  type AuthedRequest,
  checkLoginRateLimit,
  clearLoginFailures,
  createSessionToken,
  getModuleScope,
  hasPermission,
  loadAuthUser,
  logAudit,
  recordLoginFailure,
  requireAuth,
  requirePermission,
  requireRoles,
  revokeSessionToken,
} from '../auth.ts';
import { getSettingsMap } from '../domainHelpers.ts';
import { buildHostingerPackageFiles, generateHostingerZipBuffer } from '../hostingerPackager.ts';
import { DEFAULT_MODULES, DEFAULT_SIDEBAR_ITEMS } from '../seed.ts';

const router = Router();

router.post('/login', (req, res) => {
  const identifier = String(req.body?.email || req.body?.username || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const rateKey = `${req.ip}:${identifier}`;

  const limit = checkLoginRateLimit(rateKey);
  if (!limit.allowed) {
    res.status(429).json({ error: `Too many failed attempts. Try again in ${limit.retryAfterSec}s.` });
    return;
  }

  if (!identifier || !password) {
    res.status(400).json({ error: 'Email/Username and password are required.' });
    return;
  }

  const row = db
    .prepare('SELECT id, password_hash, is_active FROM users WHERE LOWER(email) = ? OR LOWER(username) = ?')
    .get(identifier, identifier) as { id: number; password_hash: string; is_active: number } | undefined;

  if (!row || row.is_active !== 1 || !verifyPassword(password, row.password_hash)) {
    recordLoginFailure(rateKey);
    res.status(401).json({ error: 'Invalid credentials or inactive account.' });
    return;
  }

  clearLoginFailures(rateKey);
  db.prepare("UPDATE users SET last_login_at = datetime('now') WHERE id = ?").run(row.id);
  const user = loadAuthUser(row.id);
  if (!user) {
    res.status(403).json({ error: 'Account is disabled.' });
    return;
  }

  const token = createSessionToken(user.id);
  logAudit(user.id, 'LOGIN', 'users', user.id, null, { email: user.email, role: user.role }, req.ip || '');
  res.json({ token, user });
});

router.post('/demo-switch', (req, res) => {
  const roleKey = String(req.body?.role || '');
  const targetEmailMap: Record<string, string> = {
    admin: 'admin@codilearn.com',
    main_trainer: 'karthik@codilearn.com',
    co_trainer: 'ravi@codilearn.com',
    mentor: 'sanjay@codilearn.com',
    student: 'arjun.reddy@student.codilearn.com',
  };

  let row: { id: number } | undefined;
  if (targetEmailMap[roleKey]) {
    row = db.prepare('SELECT id FROM users WHERE email = ? AND is_active = 1').get(targetEmailMap[roleKey]) as
      | { id: number }
      | undefined;
  } else {
    row = db
      .prepare(
        `SELECT u.id FROM users u
         JOIN user_roles r ON r.id = u.role_id
         WHERE r.role_key = ? AND u.is_active = 1 LIMIT 1`
      )
      .get(roleKey) as { id: number } | undefined;
  }

  if (!row) {
    res.status(404).json({ error: 'Demo user for this role was not found.' });
    return;
  }

  const user = loadAuthUser(row.id);
  if (!user) {
    res.status(403).json({ error: 'Demo account unavailable.' });
    return;
  }

  db.prepare("UPDATE users SET last_login_at = datetime('now') WHERE id = ?").run(row.id);
  const token = createSessionToken(user.id);
  logAudit(user.id, 'DEMO_ROLE_SWITCH', 'users', user.id, null, { role: user.role }, req.ip || '');
  res.json({ token, user });
});

router.post('/logout', requireAuth, (req: AuthedRequest, res) => {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (token) revokeSessionToken(token);
  res.json({ ok: true });
});

router.get('/me', requireAuth, (req: AuthedRequest, res) => {
  res.json({ user: req.user });
});

// ==================== DYNAMIC SIDEBAR CONFIGURATION ====================
router.get('/sidebar', requireAuth, (req: AuthedRequest, res) => {
  const user = req.user!;
  const items = db.prepare('SELECT * FROM sidebar_items WHERE is_enabled = 1 ORDER BY sort_order ASC, id ASC').all() as Array<{
    id: number;
    item_key: string;
    label: string;
    group_name: string;
    view_key: string;
    module_key: string;
    icon_name: string;
    sort_order: number;
    is_enabled: number;
    visible_roles_json: string;
  }>;

  // Enforce BOTH role visibility AND real module permission (menu item never grants unauthorized access)
  const visible = items
    .filter((item) => {
      let roles: string[] = [];
      try {
        roles = JSON.parse(item.visible_roles_json);
      } catch {
        roles = ['admin'];
      }
      if (user.role !== 'admin' && !roles.includes(user.role)) return false;
      if (!hasPermission(user, item.module_key, 'view')) return false;
      return true;
    })
    .map((item) => ({
      id: item.id,
      itemKey: item.item_key,
      label: item.label,
      groupName: item.group_name,
      viewKey: item.view_key,
      moduleKey: item.module_key,
      iconName: item.icon_name,
      sortOrder: item.sort_order,
    }));

  res.json({ items: visible });
});

router.get('/sidebar/config', requireAuth, requirePermission('settings', 'view'), (_req, res) => {
  const items = db.prepare('SELECT * FROM sidebar_items ORDER BY sort_order ASC, id ASC').all() as Array<Record<string, unknown>>;
  const roles = db.prepare('SELECT id, role_key, display_name FROM user_roles ORDER BY id ASC').all();
  res.json({
    items: items.map((i) => ({
      ...i,
      visible_roles: (() => {
        try {
          return JSON.parse(String(i.visible_roles_json || '[]'));
        } catch {
          return ['admin'];
        }
      })(),
    })),
    roles,
  });
});

router.put('/sidebar/config', requireAuth, requirePermission('settings', 'edit'), (req: AuthedRequest, res) => {
  const items = Array.isArray(req.body?.items) ? req.body.items : [];
  const updateStmt = db.prepare(
    `UPDATE sidebar_items
     SET label = ?, group_name = ?, sort_order = ?, is_enabled = ?, visible_roles_json = ?
     WHERE id = ?`
  );
  const tx = db.transaction(() => {
    items.forEach((item: Record<string, unknown>, idx: number) => {
      updateStmt.run(
        String(item.label || '').trim() || 'Menu Item',
        String(item.group_name || 'MAIN').trim() || 'MAIN',
        Number(item.sort_order ?? idx + 1),
        item.is_enabled ? 1 : 0,
        JSON.stringify(Array.isArray(item.visible_roles) ? item.visible_roles : ['admin']),
        Number(item.id)
      );
    });
  });
  tx();
  logAudit(req.user!.id, 'UPDATE_SIDEBAR_CONFIG', 'sidebar_items', null, null, { count: items.length }, req.ip || '');
  res.json({ ok: true });
});

router.post('/sidebar/reset', requireAuth, requirePermission('settings', 'edit'), (req: AuthedRequest, res) => {
  const tx = db.transaction(() => {
    db.prepare('DELETE FROM sidebar_items').run();
    const ins = db.prepare(
      `INSERT INTO sidebar_items (item_key, label, group_name, view_key, module_key, icon_name, sort_order, is_enabled, visible_roles_json, is_default)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
    );
    for (const item of DEFAULT_SIDEBAR_ITEMS) {
      ins.run(
        item.item_key,
        item.label,
        item.group_name,
        item.view_key,
        item.module_key,
        item.icon_name,
        item.sort_order,
        item.is_enabled,
        JSON.stringify(item.roles)
      );
    }
  });
  tx();
  logAudit(req.user!.id, 'RESET_SIDEBAR_CONFIG', 'sidebar_items', null, null, null, req.ip || '');
  res.json({ ok: true });
});

// ==================== USER MANAGEMENT & ACCESS CONTROL ====================
router.get('/users', requireAuth, requirePermission('settings', 'view'), (_req, res) => {
  const users = db
    .prepare(
      `SELECT u.id, u.email, u.username, u.full_name, u.role_id, u.is_active, u.last_login_at, u.created_at,
              r.role_key, r.display_name as role_display_name,
              t.id as trainer_id, t.trainer_code, t.trainer_type,
              m.id as mentor_id, m.mentor_code,
              l.id as learner_id, l.student_id
       FROM users u
       JOIN user_roles r ON r.id = u.role_id
       LEFT JOIN trainers t ON t.user_id = u.id AND t.deleted_at IS NULL
       LEFT JOIN mentors m ON m.user_id = u.id AND m.deleted_at IS NULL
       LEFT JOIN learners l ON l.user_id = u.id AND l.deleted_at IS NULL
       ORDER BY u.id ASC`
    )
    .all();

  const unlinkedTrainers = db
    .prepare('SELECT id, trainer_code, full_name, email, trainer_type FROM trainers WHERE user_id IS NULL AND deleted_at IS NULL')
    .all();
  const unlinkedMentors = db
    .prepare('SELECT id, mentor_code, full_name, email FROM mentors WHERE user_id IS NULL AND deleted_at IS NULL')
    .all();
  const unlinkedLearners = db
    .prepare('SELECT id, student_id, full_name, email FROM learners WHERE user_id IS NULL AND deleted_at IS NULL')
    .all();

  res.json({ users, unlinkedTrainers, unlinkedMentors, unlinkedLearners });
});

router.post('/users', requireAuth, requirePermission('settings', 'create'), (req: AuthedRequest, res) => {
  const b = req.body || {};
  const fullName = String(b.fullName || '').trim();
  const email = String(b.email || '').trim().toLowerCase();
  const username = String(b.username || email.split('@')[0] || '').trim().toLowerCase();
  const password = String(b.password || 'CodiLearn@2026');
  const roleId = Number(b.roleId);
  const isActive = b.isActive === false || b.isActive === 0 ? 0 : 1;
  const linkProfileType = String(b.linkProfileType || 'none');
  const linkProfileId = b.linkProfileId ? Number(b.linkProfileId) : null;

  if (!fullName || !email || !roleId) {
    res.status(400).json({ error: 'Full Name, Email, and Role are required.' });
    return;
  }

  const dup = db.prepare('SELECT id FROM users WHERE LOWER(email) = ?').get(email);
  if (dup) {
    res.status(409).json({ error: 'A user account with this email already exists.' });
    return;
  }

  const tx = db.transaction(() => {
    const userId = Number(
      db
        .prepare('INSERT INTO users (email, username, password_hash, full_name, role_id, is_active) VALUES (?, ?, ?, ?, ?, ?)')
        .run(email, username, hashPassword(password), fullName, roleId, isActive).lastInsertRowid
    );

    if (linkProfileType === 'trainer' && linkProfileId) {
      const existingLink = db.prepare('SELECT user_id FROM trainers WHERE id = ?').get(linkProfileId) as { user_id: number | null } | undefined;
      if (!existingLink || existingLink.user_id) throw new Error('Trainer profile is already linked to another account.');
      db.prepare('UPDATE trainers SET user_id = ? WHERE id = ?').run(userId, linkProfileId);
    } else if (linkProfileType === 'mentor' && linkProfileId) {
      const existingLink = db.prepare('SELECT user_id FROM mentors WHERE id = ?').get(linkProfileId) as { user_id: number | null } | undefined;
      if (!existingLink || existingLink.user_id) throw new Error('Mentor profile is already linked to another account.');
      db.prepare('UPDATE mentors SET user_id = ? WHERE id = ?').run(userId, linkProfileId);
    } else if (linkProfileType === 'learner' && linkProfileId) {
      const existingLink = db.prepare('SELECT user_id FROM learners WHERE id = ?').get(linkProfileId) as { user_id: number | null } | undefined;
      if (!existingLink || existingLink.user_id) throw new Error('Learner profile is already linked to another account.');
      db.prepare('UPDATE learners SET user_id = ? WHERE id = ?').run(userId, linkProfileId);
    }

    logAudit(req.user!.id, 'CREATE_USER', 'users', userId, null, { email, roleId, linkProfileType, linkProfileId }, req.ip || '');
    return userId;
  });

  try {
    const id = tx();
    res.status(201).json({ id });
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to create user' });
  }
});

router.patch('/users/:id', requireAuth, requirePermission('settings', 'edit'), (req: AuthedRequest, res) => {
  const userId = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'User not found' });
    return;
  }
  const b = req.body || {};

  const tx = db.transaction(() => {
    db.prepare(
      `UPDATE users
       SET full_name = COALESCE(?, full_name),
           email = COALESCE(?, email),
           username = COALESCE(?, username),
           role_id = COALESCE(?, role_id),
           is_active = COALESCE(?, is_active),
           updated_at = datetime('now')
       WHERE id = ?`
    ).run(
      b.fullName ? String(b.fullName).trim() : null,
      b.email ? String(b.email).trim().toLowerCase() : null,
      b.username ? String(b.username).trim().toLowerCase() : null,
      b.roleId ? Number(b.roleId) : null,
      b.isActive !== undefined ? (b.isActive ? 1 : 0) : null,
      userId
    );

    if (b.newPassword && String(b.newPassword).length >= 6) {
      db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(String(b.newPassword)), userId);
    }

    if (b.linkProfileType && b.linkProfileId) {
      const pid = Number(b.linkProfileId);
      if (b.linkProfileType === 'trainer') {
        const row = db.prepare('SELECT user_id FROM trainers WHERE id = ?').get(pid) as { user_id: number | null } | undefined;
        if (row?.user_id && row.user_id !== userId) throw new Error('Trainer already linked to another user.');
        db.prepare('UPDATE trainers SET user_id = NULL WHERE user_id = ?').run(userId);
        db.prepare('UPDATE trainers SET user_id = ? WHERE id = ?').run(userId, pid);
      } else if (b.linkProfileType === 'mentor') {
        const row = db.prepare('SELECT user_id FROM mentors WHERE id = ?').get(pid) as { user_id: number | null } | undefined;
        if (row?.user_id && row.user_id !== userId) throw new Error('Mentor already linked to another user.');
        db.prepare('UPDATE mentors SET user_id = NULL WHERE user_id = ?').run(userId);
        db.prepare('UPDATE mentors SET user_id = ? WHERE id = ?').run(userId, pid);
      } else if (b.linkProfileType === 'learner') {
        const row = db.prepare('SELECT user_id FROM learners WHERE id = ?').get(pid) as { user_id: number | null } | undefined;
        if (row?.user_id && row.user_id !== userId) throw new Error('Learner already linked to another user.');
        db.prepare('UPDATE learners SET user_id = NULL WHERE user_id = ?').run(userId);
        db.prepare('UPDATE learners SET user_id = ? WHERE id = ?').run(userId, pid);
      }
    }

    logAudit(req.user!.id, 'UPDATE_USER', 'users', userId, { is_active: existing.is_active, role_id: existing.role_id }, b, req.ip || '');
  });

  try {
    tx();
    res.json({ ok: true });
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to update user' });
  }
});

router.delete('/users/:id', requireAuth, requirePermission('settings', 'delete'), (req: AuthedRequest, res) => {
  const userId = Number(req.params.id);
  if (userId === req.user!.id) {
    res.status(400).json({ error: 'You cannot delete your own active admin account.' });
    return;
  }

  const tx = db.transaction(() => {
    // Unlink profiles rather than deleting historical training records
    db.prepare('UPDATE trainers SET user_id = NULL WHERE user_id = ?').run(userId);
    db.prepare('UPDATE mentors SET user_id = NULL WHERE user_id = ?').run(userId);
    db.prepare('UPDATE learners SET user_id = NULL WHERE user_id = ?').run(userId);
    db.prepare('UPDATE users SET is_active = 0 WHERE id = ?').run(userId);
    logAudit(req.user!.id, 'DEACTIVATE_USER', 'users', userId, null, { is_active: 0 }, req.ip || '');
  });
  tx();
  res.json({ ok: true });
});

router.get('/users/:id/permissions', requireAuth, requirePermission('settings', 'view'), (req, res) => {
  const userId = Number(req.params.id);
  const rows = db.prepare('SELECT * FROM user_permissions WHERE user_id = ?').all(userId);
  res.json({ permissions: rows });
});

router.put('/users/:id/permissions', requireAuth, requirePermission('settings', 'edit'), (req: AuthedRequest, res) => {
  const userId = Number(req.params.id);
  const perms = Array.isArray(req.body?.permissions) ? req.body.permissions : [];
  const tx = db.transaction(() => {
    db.prepare('DELETE FROM user_permissions WHERE user_id = ?').run(userId);
    const ins = db.prepare(
      `INSERT INTO user_permissions
       (user_id, module_key, can_view, can_create, can_edit, can_delete, can_export, can_manage_assignments, data_scope)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const p of perms) {
      ins.run(
        userId,
        String(p.module_key),
        p.can_view ? 1 : 0,
        p.can_create ? 1 : 0,
        p.can_edit ? 1 : 0,
        p.can_delete ? 1 : 0,
        p.can_export ? 1 : 0,
        p.can_manage_assignments ? 1 : 0,
        String(p.data_scope || 'assigned')
      );
    }
  });
  tx();
  logAudit(req.user!.id, 'UPDATE_USER_PERMISSIONS', 'users', userId, null, { count: perms.length }, req.ip || '');
  res.json({ ok: true });
});

// ==================== ROLES & PERMISSION MATRIX ====================
router.get('/roles', requireAuth, requirePermission('settings', 'view'), (_req, res) => {
  const roles = db.prepare('SELECT * FROM user_roles ORDER BY id ASC').all() as Array<Record<string, unknown>>;
  const perms = db.prepare('SELECT * FROM role_permissions').all() as Array<Record<string, unknown>>;
  const enriched = roles.map((r) => ({
    ...r,
    userCount: (db.prepare('SELECT COUNT(*) as c FROM users WHERE role_id = ? AND is_active = 1').get(Number(r.id)) as { c: number }).c,
    modulePermissions: perms.filter((p) => Number(p.role_id) === Number(r.id)),
  }));
  res.json({ roles: enriched, modules: DEFAULT_MODULES });
});

router.post('/roles', requireAuth, requirePermission('settings', 'create'), (req: AuthedRequest, res) => {
  const b = req.body || {};
  const displayName = String(b.displayName || '').trim();
  if (!displayName) {
    res.status(400).json({ error: 'Role name is required.' });
    return;
  }
  const roleKey = String(b.roleKey || displayName)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');

  const dup = db.prepare('SELECT id FROM user_roles WHERE role_key = ?').get(roleKey);
  if (dup) {
    res.status(409).json({ error: 'A role with this key already exists.' });
    return;
  }

  const tx = db.transaction(() => {
    const roleId = Number(
      db
        .prepare('INSERT INTO user_roles (role_key, display_name, permissions_json, is_system, description) VALUES (?, ?, ?, 0, ?)')
        .run(roleKey, displayName, '[]', String(b.description || '')).lastInsertRowid
    );

    const insRp = db.prepare(
      `INSERT INTO role_permissions
       (role_id, module_key, can_view, can_create, can_edit, can_delete, can_export, can_manage_assignments, data_scope)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const inputPerms = Array.isArray(b.modulePermissions) ? b.modulePermissions : [];
    for (const mod of DEFAULT_MODULES) {
      const m = inputPerms.find((x: Record<string, unknown>) => x.module_key === mod) || {};
      insRp.run(
        roleId,
        mod,
        m.can_view ? 1 : 0,
        m.can_create ? 1 : 0,
        m.can_edit ? 1 : 0,
        m.can_delete ? 1 : 0,
        m.can_export ? 1 : 0,
        m.can_manage_assignments ? 1 : 0,
        String(m.data_scope || (m.can_view ? 'assigned' : 'none'))
      );
    }

    logAudit(req.user!.id, 'CREATE_CUSTOM_ROLE', 'user_roles', roleId, null, { roleKey, displayName }, req.ip || '');
    return roleId;
  });

  const id = tx();
  res.status(201).json({ id, roleKey });
});

router.put('/roles/:id/permissions', requireAuth, requirePermission('settings', 'edit'), (req: AuthedRequest, res) => {
  const roleId = Number(req.params.id);
  const role = db.prepare('SELECT id, role_key FROM user_roles WHERE id = ?').get(roleId) as { id: number; role_key: string } | undefined;
  if (!role) {
    res.status(404).json({ error: 'Role not found' });
    return;
  }
  if (role.role_key === 'admin') {
    res.status(400).json({ error: 'Admin always retains full system permissions.' });
    return;
  }

  const perms = Array.isArray(req.body?.modulePermissions) ? req.body.modulePermissions : [];
  const upsert = db.prepare(
    `INSERT INTO role_permissions
     (role_id, module_key, can_view, can_create, can_edit, can_delete, can_export, can_manage_assignments, data_scope)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(role_id, module_key) DO UPDATE SET
       can_view = excluded.can_view,
       can_create = excluded.can_create,
       can_edit = excluded.can_edit,
       can_delete = excluded.can_delete,
       can_export = excluded.can_export,
       can_manage_assignments = excluded.can_manage_assignments,
       data_scope = excluded.data_scope`
  );

  const tx = db.transaction(() => {
    for (const p of perms) {
      upsert.run(
        roleId,
        String(p.module_key),
        p.can_view ? 1 : 0,
        p.can_create ? 1 : 0,
        p.can_edit ? 1 : 0,
        p.can_delete ? 1 : 0,
        p.can_export ? 1 : 0,
        p.can_manage_assignments ? 1 : 0,
        String(p.data_scope || 'none')
      );
    }
    logAudit(req.user!.id, 'UPDATE_ROLE_PERMISSIONS', 'user_roles', roleId, null, { roleKey: role.role_key }, req.ip || '');
  });

  tx();
  res.json({ ok: true });
});

router.delete('/roles/:id', requireAuth, requirePermission('settings', 'delete'), (req: AuthedRequest, res) => {
  const roleId = Number(req.params.id);
  const role = db.prepare('SELECT id, is_system FROM user_roles WHERE id = ?').get(roleId) as
    | { id: number; is_system: number }
    | undefined;
  if (!role) {
    res.status(404).json({ error: 'Role not found' });
    return;
  }
  if (role.is_system === 1) {
    res.status(400).json({ error: 'System roles cannot be deleted.' });
    return;
  }
  const activeUsers = (db.prepare('SELECT COUNT(*) as c FROM users WHERE role_id = ? AND is_active = 1').get(roleId) as { c: number }).c;
  if (activeUsers > 0) {
    res.status(409).json({ error: 'Reassign active users from this role before deleting it.' });
    return;
  }
  db.prepare('DELETE FROM user_roles WHERE id = ?').run(roleId);
  res.json({ ok: true });
});

// ==================== GLOBAL SEARCH, NOTIFICATIONS, SETTINGS ====================
router.get('/search', requireAuth, (req: AuthedRequest, res) => {
  const q = String(req.query.q || '').trim();
  if (!q) {
    res.json({ learners: [], batches: [], courses: [], trainers: [] });
    return;
  }
  const like = `%${q}%`;
  const user = req.user!;

  const learnerScope = getModuleScope(user, 'learners');
  let learners: unknown[] = [];
  if (learnerScope === 'full') {
    learners = db
      .prepare(
        `SELECT l.id, l.student_id, l.full_name, l.email, b.batch_name
         FROM learners l LEFT JOIN batches b ON b.id = l.current_batch_id
         WHERE l.deleted_at IS NULL AND (l.full_name LIKE ? OR l.email LIKE ? OR l.student_id LIKE ? OR l.phone LIKE ?)
         LIMIT 6`
      )
      .all(like, like, like, like);
  } else if (learnerScope === 'assigned') {
    if (user.trainerId) {
      learners = db
        .prepare(
          `SELECT l.id, l.student_id, l.full_name, l.email, b.batch_name
           FROM learners l LEFT JOIN batches b ON b.id = l.current_batch_id
           WHERE l.deleted_at IS NULL
             AND (b.main_trainer_id = ? OR b.co_trainer_id = ? OR l.main_trainer_id = ? OR l.co_trainer_id = ?)
             AND (l.full_name LIKE ? OR l.email LIKE ? OR l.student_id LIKE ?)
           LIMIT 6`
        )
        .all(user.trainerId, user.trainerId, user.trainerId, user.trainerId, like, like, like);
    } else if (user.mentorId) {
      learners = db
        .prepare(
          `SELECT l.id, l.student_id, l.full_name, l.email, b.batch_name
           FROM learners l LEFT JOIN batches b ON b.id = l.current_batch_id
           WHERE l.deleted_at IS NULL AND (b.mentor_id = ? OR l.mentor_id = ?)
             AND (l.full_name LIKE ? OR l.email LIKE ? OR l.student_id LIKE ?)
           LIMIT 6`
        )
        .all(user.mentorId, user.mentorId, like, like, like);
    }
  }

  const batchScope = getModuleScope(user, 'batches');
  let batches: unknown[] = [];
  if (batchScope === 'full') {
    batches = db
      .prepare(
        `SELECT id, batch_code, batch_name, preferred_language, batch_status
         FROM batches WHERE deleted_at IS NULL AND (batch_name LIKE ? OR batch_code LIKE ?) LIMIT 6`
      )
      .all(like, like);
  } else if (batchScope === 'assigned' && user.trainerId) {
    batches = db
      .prepare(
        `SELECT id, batch_code, batch_name, preferred_language, batch_status
         FROM batches WHERE deleted_at IS NULL AND (main_trainer_id = ? OR co_trainer_id = ?)
           AND (batch_name LIKE ? OR batch_code LIKE ?) LIMIT 6`
      )
      .all(user.trainerId, user.trainerId, like, like);
  }

  const trainers =
    getModuleScope(user, 'trainers') === 'full'
      ? db
          .prepare(
            `SELECT id, trainer_code, full_name, trainer_type, specialization
             FROM trainers WHERE deleted_at IS NULL AND (full_name LIKE ? OR trainer_code LIKE ? OR email LIKE ?) LIMIT 5`
          )
          .all(like, like, like)
      : [];

  const courses = hasPermission(user, 'courses', 'view')
    ? db
        .prepare('SELECT id, course_code, name, short_label FROM courses WHERE deleted_at IS NULL AND (name LIKE ? OR course_code LIKE ?) LIMIT 5')
        .all(like, like)
    : [];

  res.json({ learners, batches, courses, trainers });
});

router.get('/notifications', requireAuth, (req: AuthedRequest, res) => {
  const user = req.user!;
  const rows = db
    .prepare(
      `SELECT * FROM notifications
       WHERE user_id = ? OR (user_id IS NULL AND (target_role = ? OR target_role IS NULL))
       ORDER BY created_at DESC LIMIT 25`
    )
    .all(user.id, user.role);
  res.json({ notifications: rows });
});

router.post('/notifications/:id/read', requireAuth, (req, res) => {
  db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ?').run(Number(req.params.id));
  res.json({ ok: true });
});

router.get('/settings', requireAuth, (_req, res) => {
  res.json({ settings: getSettingsMap() });
});

router.put('/settings', requireAuth, requirePermission('settings', 'edit'), (req: AuthedRequest, res) => {
  const updates = req.body?.settings;
  if (!updates || typeof updates !== 'object') {
    res.status(400).json({ error: 'Invalid settings payload' });
    return;
  }
  const upsert = db.prepare(
    `INSERT INTO application_settings (setting_key, setting_value_json, updated_at)
     VALUES (?, ?, datetime('now'))
     ON CONFLICT(setting_key) DO UPDATE SET setting_value_json = excluded.setting_value_json, updated_at = datetime('now')`
  );
  const tx = db.transaction(() => {
    for (const [k, v] of Object.entries(updates)) {
      upsert.run(k, JSON.stringify(v));
    }
  });
  tx();
  logAudit(req.user!.id, 'UPDATE_SETTINGS', 'application_settings', null, null, updates, req.ip || '');
  res.json({ settings: getSettingsMap() });
});

router.get('/audit-logs', requireAuth, requireRoles('admin'), (_req, res) => {
  const rows = db
    .prepare(
      `SELECT a.*, u.full_name as actor_name, u.email as actor_email
       FROM audit_logs a
       LEFT JOIN users u ON u.id = a.user_id
       ORDER BY a.created_at DESC, a.id DESC LIMIT 100`
    )
    .all();
  res.json({ logs: rows });
});

router.get('/hostinger/preview', requireAuth, requireRoles('admin'), (_req, res) => {
  const files = buildHostingerPackageFiles();
  res.json({
    targetDomain: 'https://trainer.codilearn.com',
    phpVersion: '8.2+',
    database: 'MySQL 8.0 / MariaDB',
    fileCount: files.length,
    files: files.map((f) => ({ path: f.path, description: f.description, content: f.content })),
  });
});

router.get('/hostinger/download', requireAuth, requireRoles('admin'), async (_req, res) => {
  const buf = await generateHostingerZipBuffer();
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', 'attachment; filename="codilearn-hostinger-php-mysql.zip"');
  res.send(buf);
});

export default router;
