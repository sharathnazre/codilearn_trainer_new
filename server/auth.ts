import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { db } from './db.ts';

export type RoleKey = 'admin' | 'main_trainer' | 'co_trainer' | 'mentor' | 'student' | string;
export type PermissionAction = 'view' | 'create' | 'edit' | 'delete' | 'export' | 'manage_assignments';
export type DataScope = 'full' | 'assigned' | 'own' | 'none';

export interface ModulePermission {
  view: boolean;
  create: boolean;
  edit: boolean;
  delete: boolean;
  export: boolean;
  manage_assignments: boolean;
  scope: DataScope;
}

export interface AuthUser {
  id: number;
  email: string;
  username: string;
  fullName: string;
  roleId: number;
  role: RoleKey;
  roleDisplayName: string;
  trainerId: number | null;
  mentorId: number | null;
  learnerId: number | null;
  permissions: Record<string, ModulePermission>;
}

export interface AuthedRequest extends Request {
  user?: AuthUser;
}

interface SessionEntry {
  userId: number;
  expiresAt: number;
}

const SESSION_TTL_MS = 1000 * 60 * 60 * 8; // 8 hours
const activeSessions = new Map<string, SessionEntry>();
const loginAttempts = new Map<string, { count: number; lockedUntil: number }>();

export function createSessionToken(userId: number): string {
  const token = crypto.randomBytes(32).toString('hex');
  activeSessions.set(token, {
    userId,
    expiresAt: Date.now() + SESSION_TTL_MS,
  });
  return token;
}

export function revokeSessionToken(token: string): void {
  activeSessions.delete(token);
}

export function checkLoginRateLimit(key: string): { allowed: boolean; retryAfterSec?: number } {
  const now = Date.now();
  const entry = loginAttempts.get(key);
  if (entry && entry.lockedUntil > now) {
    return { allowed: false, retryAfterSec: Math.ceil((entry.lockedUntil - now) / 1000) };
  }
  return { allowed: true };
}

export function recordLoginFailure(key: string): void {
  const now = Date.now();
  const entry = loginAttempts.get(key) || { count: 0, lockedUntil: 0 };
  const nextCount = entry.count + 1;
  loginAttempts.set(key, {
    count: nextCount,
    lockedUntil: nextCount >= 5 ? now + 60 * 1000 : 0,
  });
}

export function clearLoginFailures(key: string): void {
  loginAttempts.delete(key);
}

export function resolveEffectivePermissions(userId: number, roleId: number, roleKey: string): Record<string, ModulePermission> {
  const map: Record<string, ModulePermission> = {};
  const roleRows = db
    .prepare(
      `SELECT module_key, can_view, can_create, can_edit, can_delete, can_export, can_manage_assignments, data_scope
       FROM role_permissions WHERE role_id = ?`
    )
    .all(roleId) as Array<{
      module_key: string;
      can_view: number;
      can_create: number;
      can_edit: number;
      can_delete: number;
      can_export: number;
      can_manage_assignments: number;
      data_scope: DataScope;
    }>;

  for (const r of roleRows) {
    map[r.module_key] = {
      view: r.can_view === 1,
      create: r.can_create === 1,
      edit: r.can_edit === 1,
      delete: r.can_delete === 1,
      export: r.can_export === 1,
      manage_assignments: r.can_manage_assignments === 1,
      scope: r.data_scope,
    };
  }

  // Apply explicit per-user overrides
  const userRows = db
    .prepare(
      `SELECT module_key, can_view, can_create, can_edit, can_delete, can_export, can_manage_assignments, data_scope
       FROM user_permissions WHERE user_id = ?`
    )
    .all(userId) as Array<{
      module_key: string;
      can_view: number;
      can_create: number;
      can_edit: number;
      can_delete: number;
      can_export: number;
      can_manage_assignments: number;
      data_scope: DataScope;
    }>;

  for (const u of userRows) {
    map[u.module_key] = {
      view: u.can_view === 1,
      create: u.can_create === 1,
      edit: u.can_edit === 1,
      delete: u.can_delete === 1,
      export: u.can_export === 1,
      manage_assignments: u.can_manage_assignments === 1,
      scope: u.data_scope,
    };
  }

  if (roleKey === 'admin') {
    for (const k of Object.keys(map)) {
      map[k] = { view: true, create: true, edit: true, delete: true, export: true, manage_assignments: true, scope: 'full' };
    }
  }

  return map;
}

export function loadAuthUser(userId: number): AuthUser | null {
  const row = db
    .prepare(
      `SELECT u.id, u.email, u.username, u.full_name, u.is_active, u.role_id, r.role_key, r.display_name
       FROM users u
       JOIN user_roles r ON r.id = u.role_id
       WHERE u.id = ?`
    )
    .get(userId) as
    | {
        id: number;
        email: string;
        username: string;
        full_name: string;
        is_active: number;
        role_id: number;
        role_key: RoleKey;
        display_name: string;
      }
    | undefined;

  if (!row || row.is_active !== 1) return null;

  const trainer = db
    .prepare('SELECT id FROM trainers WHERE user_id = ? AND deleted_at IS NULL')
    .get(row.id) as { id: number } | undefined;
  const mentor = db
    .prepare('SELECT id FROM mentors WHERE user_id = ? AND deleted_at IS NULL')
    .get(row.id) as { id: number } | undefined;
  const learner = db
    .prepare('SELECT id FROM learners WHERE user_id = ? AND deleted_at IS NULL')
    .get(row.id) as { id: number } | undefined;

  const permissions = resolveEffectivePermissions(row.id, row.role_id, row.role_key);

  return {
    id: row.id,
    email: row.email,
    username: row.username || row.email.split('@')[0],
    fullName: row.full_name,
    roleId: row.role_id,
    role: row.role_key,
    roleDisplayName: row.display_name,
    trainerId: trainer?.id ?? null,
    mentorId: mentor?.id ?? null,
    learnerId: learner?.id ?? null,
    permissions,
  };
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  const entry = activeSessions.get(token);
  if (!entry || entry.expiresAt < Date.now()) {
    if (entry) activeSessions.delete(token);
    res.status(401).json({ error: 'Session expired. Please sign in again.' });
    return;
  }

  const user = loadAuthUser(entry.userId);
  if (!user) {
    activeSessions.delete(token);
    res.status(401).json({ error: 'Account inactive or unavailable' });
    return;
  }

  entry.expiresAt = Date.now() + SESSION_TTL_MS;
  req.user = user;
  next();
}

export function hasPermission(user: AuthUser, moduleKey: string, action: PermissionAction): boolean {
  if (user.role === 'admin') return true;
  const perm = user.permissions[moduleKey];
  if (!perm || perm.scope === 'none') return false;
  return Boolean(perm[action]);
}

export function getModuleScope(user: AuthUser, moduleKey: string): DataScope {
  if (user.role === 'admin') return 'full';
  return user.permissions[moduleKey]?.scope ?? 'none';
}

export function requirePermission(moduleKey: string, action: PermissionAction) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (!hasPermission(req.user, moduleKey, action)) {
      res.status(403).json({ error: `Permission denied (${moduleKey}:${action}).` });
      return;
    }
    next();
  };
}

export function requireRoles(...roles: RoleKey[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (!roles.includes(req.user.role)) {
      res.status(403).json({ error: 'You do not have permission for this action.' });
      return;
    }
    next();
  };
}

export function canAccessBatch(user: AuthUser, batchId: number): boolean {
  if (user.role === 'admin') return true;
  const scope = getModuleScope(user, 'batches');
  if (scope === 'full') return true;
  if (scope === 'none') return false;

  if (user.trainerId) {
    const b = db
      .prepare('SELECT id FROM batches WHERE id = ? AND deleted_at IS NULL AND (main_trainer_id = ? OR co_trainer_id = ?)')
      .get(batchId, user.trainerId, user.trainerId);
    if (b) return true;
  }
  if (user.mentorId) {
    const b = db
      .prepare('SELECT id FROM batches WHERE id = ? AND deleted_at IS NULL AND mentor_id = ?')
      .get(batchId, user.mentorId);
    if (b) return true;
  }
  if (user.learnerId) {
    const l = db
      .prepare('SELECT id FROM learners WHERE id = ? AND deleted_at IS NULL AND current_batch_id = ?')
      .get(user.learnerId, batchId);
    if (l) return true;
  }
  return false;
}

export function canAccessLearner(user: AuthUser, learnerId: number): boolean {
  if (user.role === 'admin') return true;
  const scope = getModuleScope(user, 'learners');
  if (scope === 'full') return true;
  if (scope === 'none') return false;
  if (scope === 'own') return user.learnerId === learnerId;

  if (user.learnerId && user.learnerId === learnerId) return true;
  if (user.trainerId) {
    const row = db
      .prepare(
        `SELECT l.id FROM learners l
         LEFT JOIN batches b ON b.id = l.current_batch_id
         WHERE l.id = ? AND l.deleted_at IS NULL AND (
           b.main_trainer_id = ? OR b.co_trainer_id = ? OR l.main_trainer_id = ? OR l.co_trainer_id = ?
         )`
      )
      .get(learnerId, user.trainerId, user.trainerId, user.trainerId, user.trainerId);
    if (row) return true;
  }
  if (user.mentorId) {
    const row = db
      .prepare(
        `SELECT l.id FROM learners l
         LEFT JOIN batches b ON b.id = l.current_batch_id
         WHERE l.id = ? AND l.deleted_at IS NULL AND (b.mentor_id = ? OR l.mentor_id = ?)`
      )
      .get(learnerId, user.mentorId, user.mentorId);
    if (row) return true;
  }
  return false;
}

export function logAudit(
  userId: number | null,
  action: string,
  entityType: string,
  entityId: number | null,
  oldVal: unknown,
  newVal: unknown,
  ip = ''
): void {
  db.prepare(
    `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, old_value_json, new_value_json, ip_address)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    userId,
    action,
    entityType,
    entityId,
    oldVal !== undefined && oldVal !== null ? JSON.stringify(oldVal) : null,
    newVal !== undefined && newVal !== null ? JSON.stringify(newVal) : null,
    ip
  );
}
