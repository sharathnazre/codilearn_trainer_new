import type { DbClient } from './db.ts';

export class UserArchiveError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

type UserRow = { id: number; role_key: string; is_active: number; archived_at: string | null };

export async function setUserArchived(tx: DbClient, actorId: number, userId: number, archive: boolean, ip = '') {
  if (!Number.isSafeInteger(userId) || userId < 1) throw new UserArchiveError(400, 'Invalid user.');
  if (actorId === userId) throw new UserArchiveError(400, 'You cannot delete or restore your own account.');
  const row = await tx.queryOne<UserRow>(
    'SELECT u.id, r.role_key, u.is_active, u.archived_at FROM users u JOIN user_roles r ON r.id=u.role_id WHERE u.id=? FOR UPDATE',
    [userId]
  );
  if (!row) throw new UserArchiveError(404, 'User not found.');
  if (row.role_key === 'admin') throw new UserArchiveError(409, 'Administrator accounts are protected from deletion.');
  if (Boolean(row.archived_at) === archive) return false;
  if (archive) {
    for (const table of ['trainers', 'mentors', 'learners']) {
      await tx.execute('UPDATE ' + table + ' SET user_id=NULL WHERE user_id=?', [userId]);
    }
    await tx.execute('UPDATE users SET is_active=0, archived_at=NOW(), updated_at=NOW() WHERE id=?', [userId]);
  } else {
    // Restoring never restores access or profile links automatically.
    await tx.execute('UPDATE users SET is_active=0, archived_at=NULL, updated_at=NOW() WHERE id=?', [userId]);
  }
  await tx.execute(
    'INSERT INTO audit_logs (user_id, action, entity_type, entity_id, old_value_json, new_value_json, ip_address) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [actorId, archive ? 'ARCHIVE_USER' : 'RESTORE_USER', 'users', userId,
      JSON.stringify({ is_active: Number(row.is_active), archived: Boolean(row.archived_at) }),
      JSON.stringify({ is_active: 0, archived: archive }), ip]
  );
  return true;
}
