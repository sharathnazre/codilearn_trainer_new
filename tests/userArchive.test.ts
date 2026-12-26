import assert from 'node:assert/strict';
import { setUserArchived, UserArchiveError } from '../server/userArchive.ts';
import type { DbClient } from '../server/db.ts';

function mock(row?: Record<string, unknown>) {
  const writes: { sql: string; params: unknown[] }[] = [];
  const tx: DbClient = {
    query: async () => [],
    queryOne: async <T>() => row as T | undefined,
    execute: async (sql, params = []) => { writes.push({ sql, params }); return { insertId: 0, affectedRows: 1 }; },
  };
  return { tx, writes };
}
const base = { id: 29, role_key: 'main_trainer', is_active: 0, archived_at: null };
{
  const {tx, writes} = mock(base);
  assert.equal(await setUserArchived(tx, 27, 29, true), true);
  assert.equal(writes.length, 5);
  for (const table of ['trainers', 'mentors', 'learners']) assert.ok(writes.some(w=>w.sql === 'UPDATE '+table+' SET user_id=NULL WHERE user_id=?' && w.params[0]===29));
  assert.ok(writes.some(w=>w.sql.includes('is_active=0, archived_at=NOW()')));
  assert.ok(writes.some(w=>w.params[1]==='ARCHIVE_USER'));
  assert.ok(writes.every(w=>!w.sql.startsWith('DELETE')));
}
{
  const {tx,writes}=mock({...base, archived_at:'2026-12-27'});
  assert.equal(await setUserArchived(tx,27,29,true),false); // idempotent
  assert.equal(writes.length,0);
  assert.equal(await setUserArchived(tx,27,29,false),true);
  assert.equal(writes.length,2);
  assert.ok(writes[0].sql.includes('is_active=0, archived_at=NULL'));
  assert.ok(writes[1].params.includes('RESTORE_USER'));
}
for(const [row,actor,id,expected] of [
  [base,29,29,400], [{...base,role_key:'admin'},27,29,409], [undefined,27,99,404], [base,27,-1,400]
] as const) {
  const {tx,writes}=mock(row);
  await assert.rejects(setUserArchived(tx,actor,id,true), (e:unknown)=>e instanceof UserArchiveError && e.status===expected);
  assert.equal(writes.length,0);
}
console.log('User archive: 6 cases passed (archive, restore, idempotency, self, admin, missing/invalid).');
