import { db, hashPassword, verifyPassword, withTransaction } from './db.ts';
import { isNewPasswordAllowed } from './passwordPolicy.ts';

// Operator-only recovery through hosting environment. Never prints credentials,
// only rotates the exact owner account with an explicit operator flag.
export async function bootstrapOwnerFromEnvironment(): Promise<void> {
  const email = String(process.env.TRAINER_BOOTSTRAP_ADMIN_EMAIL || '').trim().toLowerCase();
  const username = String(process.env.TRAINER_BOOTSTRAP_ADMIN_USERNAME || '').trim().toLowerCase();
  const name = String(process.env.TRAINER_BOOTSTRAP_ADMIN_NAME || '').trim();
  const password = String(process.env.TRAINER_BOOTSTRAP_ADMIN_PASSWORD || '');
  const allowReset = process.env.TRAINER_BOOTSTRAP_ADMIN_RESET === '1';
  if (!email && !username && !name && !password && !allowReset) {
    console.info('[codiLearn owner] Bootstrap configuration absent.');
    return;
  }
  console.info('[codiLearn owner] Bootstrap configuration present; validating protected fields.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !/^[a-z0-9._-]{3,64}$/.test(username) ||
      !name || name.length > 150 || !isNewPasswordAllowed(password)) {
    throw new Error('Trainer owner bootstrap configuration is incomplete or invalid.');
  }
  await withTransaction(async tx => {
    const matched = await tx.query<{id:number;email:string;username:string;role_key:string;is_active:number;password_hash:string}>(
      'SELECT u.id,u.email,u.username,u.is_active,u.password_hash,r.role_key FROM users u JOIN user_roles r ON r.id=u.role_id WHERE LOWER(u.email)=? OR LOWER(u.username)=? FOR UPDATE',
      [email, username]
    );
    if (matched.length) {
      const user=matched[0];
      if (matched.length !== 1 || user.email.toLowerCase() !== email || user.username.toLowerCase() !== username ||
          user.role_key !== 'admin' || Number(user.is_active) !== 1) {
        throw new Error('Owner bootstrap identity conflicts with existing account. No account changed.');
      }
      if (!verifyPassword(password,user.password_hash)) {
        if (!allowReset) throw new Error('Owner bootstrap verification failed; no account changed.');
        await tx.execute('UPDATE users SET password_hash=?, updated_at=NOW() WHERE id=?', [hashPassword(password), user.id]);
        console.info('[codiLearn owner] Exact owner credential recovered.');
      } else {
        console.info('[codiLearn owner] Exact owner account verified.');
      }
      return;
    }
    const role=await tx.queryOne<{id:number}>('SELECT id FROM user_roles WHERE role_key=?', ['admin']);
    if (!role) throw new Error('Trainer administrator role missing.');
    await tx.execute('INSERT INTO users (email, username, password_hash, full_name, role_id, is_active) VALUES (?,?,?,?,?,1)', [email,username,hashPassword(password),name,role.id]);
    console.info('[codiLearn owner] Owner account created.');
  });
}
