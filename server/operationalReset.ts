import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import { withTransaction, type DbClient } from './db.ts';

type ResetConfig = { mode: 'preview' | 'execute'; nonce: string; expectedDatabase: string; keepAdminEmail: string; keepAdminUsername: string; backupDirectory: string };
type PreviewMarker = { nonce: string; database: string; ownerId: number; sha256: string; file: string; counts: Record<string, number> };

// Explicit whitelist: every row in these tables belongs to the Trainer system.
// Abort on an unexpected database, schema, non-InnoDB table, or owner identity.
const OPERATIONS = [
  'assignment_submissions','assessment_results','student_missed_topics','student_topic_progress',
  'attendance','session_topics','session_staff','mentor_followups','learner_documents','learner_remarks',
  'batch_students','batch_staff_assignments','assignments','assessments','study_materials',
  'class_sessions','learners','crm_trainer_package_identity','batches','course_topics','course_modules','course_versions','courses',
  'trainers','mentors','notifications','audit_logs'
] as const;
const KEEP_TABLES = [
  'application_settings','backup_snapshots','permissions','role_permissions','schema_migrations','sidebar_items','user_roles','users','user_permissions'
] as const;
const ALL_TABLES = [...OPERATIONS,...KEEP_TABLES].sort();
const KEY_PREVIEW = 'trainer_operational_reset_preview_v1';
const KEY_COMPLETE = 'trainer_operational_reset_completed_v1';

function parseConfig(raw: string): ResetConfig {
  let c: ResetConfig;
  try { c=JSON.parse(raw) as ResetConfig; } catch { throw new Error('Invalid Trainer maintenance configuration.'); }
  if (!c || !['preview','execute'].includes(c.mode) ||
      typeof c.nonce!=='string'||!/^[a-zA-Z0-9-]{12,80}$/.test(c.nonce) ||
      typeof c.expectedDatabase!=='string'||!/^[a-zA-Z0-9_]{1,64}$/.test(c.expectedDatabase) ||
      typeof c.keepAdminEmail!=='string'||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.keepAdminEmail) ||
      typeof c.keepAdminUsername!=='string'||!/^[a-z0-9._-]{3,64}$/.test(c.keepAdminUsername) ||
      typeof c.backupDirectory!=='string'||!path.isAbsolute(c.backupDirectory)||
      path.basename(c.backupDirectory)!=='.codilearn-backups' ||
      c.backupDirectory.split(path.sep).includes('public_html') ||
      c.backupDirectory.split(path.sep).includes('dist')) {
    throw new Error('Invalid or incomplete Trainer maintenance safeguards.');
  }
  return {...c, keepAdminEmail:c.keepAdminEmail.trim().toLowerCase(),keepAdminUsername:c.keepAdminUsername.trim().toLowerCase(),backupDirectory:path.resolve(c.backupDirectory)};
}
async function validateTarget(tx:DbClient,c:ResetConfig) {
  const selected=await tx.queryOne<{db:string}>('SELECT DATABASE() AS db');
  if(selected?.db!==c.expectedDatabase)throw new Error('Trainer maintenance database identity mismatch.');
  const tables=await tx.query<{name:string;engine:string}>('SELECT TABLE_NAME AS name, ENGINE AS engine FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_TYPE=? ORDER BY TABLE_NAME',['BASE TABLE']);
  if(tables.length!==ALL_TABLES.length||!tables.every(t=>t.engine?.toLowerCase()==='innodb')||
    !ALL_TABLES.every(n=>tables.some(t=>t.name===n)))throw new Error('Trainer maintenance stopped on unexpected schema or storage engine.');
  const owner=await tx.query<{id:number}>('SELECT u.id FROM users u JOIN user_roles r ON r.id=u.role_id WHERE LOWER(u.email)=? AND LOWER(u.username)=? AND u.is_active=1 AND r.role_key=? FOR UPDATE',[c.keepAdminEmail,c.keepAdminUsername,'admin']);
  if(owner.length!==1 || !Number.isInteger(Number(owner[0].id)) || Number(owner[0].id)<=0)throw new Error('Trainer maintenance owner identity not verified.');
  return {database:selected.db,ownerId:Number(owner[0].id)};
}
async function getMarker(tx:DbClient,key:string) {
  const row=await tx.queryOne<{ setting_value_json: string }>('SELECT setting_value_json FROM application_settings WHERE setting_key=? FOR UPDATE',[key]);
  return row?JSON.parse(row.setting_value_json):null;
}
async function setMarker(tx:DbClient,key:string,data:unknown) {
  await tx.execute('INSERT INTO application_settings (setting_key,setting_value_json) VALUES (?,?) ON DUPLICATE KEY UPDATE setting_value_json=VALUES(setting_value_json)',[key,JSON.stringify(data)]);
}

function privateDirectory(dir:string) {
  fs.mkdirSync(dir,{recursive:false,mode:0o700});
  const st=fs.lstatSync(dir);
  if (!st.isDirectory()||st.isSymbolicLink()||fs.realpathSync(dir)!==dir||(st.mode&0o077)!==0)throw new Error('Trainer backup location is not private.');
}
function ensurePrivateDirectory(dir:string) {
  try { privateDirectory(dir); } catch(err) {
    if((err as NodeJS.ErrnoException).code!=='EEXIST')throw err;
    const st=fs.lstatSync(dir);
    if(!st.isDirectory()||st.isSymbolicLink()||fs.realpathSync(dir)!==dir||(st.mode&0o077)!==0)throw new Error('Trainer backup directory is not private.');
  }
}
function sha(b:Buffer){return crypto.createHash('sha256').update(b).digest('hex');}
async function backupLive(tx:DbClient,c:ResetConfig,target:{database:string;ownerId:number},kind:string):Promise<PreviewMarker> {
  ensurePrivateDirectory(c.backupDirectory);
  const counts:Record<string,number>={},tables:Record<string,unknown[]>={},schema:Record<string,unknown>={};
  for(const table of ALL_TABLES){
    const ddl=await tx.query<Record<string,unknown>>('SHOW CREATE TABLE `'+table+'`');
    if(ddl.length!==1)throw new Error('Trainer backup could not read table schema.');
    schema[table]=ddl[0];
    const data=await tx.query<unknown>('SELECT * FROM `'+table+'` FOR UPDATE');
    tables[table]=data;
    counts[table]=data.length;
  }
  if(!tables.users.some(r=>Number((r as {id:number}).id)===target.ownerId))throw new Error('Trainer backup did not contain the verified admin.');
  const payload={application:'codiLearn Trainer',version:1,createdAt:new Date().toISOString(),database:target.database,ownerId:target.ownerId,counts,schema,tables};
  const buffer=gzipSync(Buffer.from(JSON.stringify(payload),'utf8'),{level:9});
  const file='trainer-'+kind+'-'+c.nonce+'-'+crypto.randomBytes(5).toString('hex')+'.json.gz';
  const dest=path.join(c.backupDirectory,file);
  const fd=fs.openSync(dest,'wx',0o600);
  try{fs.writeFileSync(fd,buffer);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  const disk=fs.readFileSync(dest);
  const decoded=JSON.parse(gunzipSync(disk).toString('utf8')) as typeof payload;
  if(sha(disk)!==sha(buffer)||!ALL_TABLES.every(t=>Array.isArray(decoded.tables[t])&&decoded.tables[t].length===counts[t]&&decoded.schema[t])||
     decoded.database!==target.database||decoded.ownerId!==target.ownerId||(fs.statSync(dest).mode&0o077)!==0)throw new Error('Trainer exact backup verification failed.');
  const marker={nonce:c.nonce,database:target.database,ownerId:target.ownerId,sha256:sha(disk),file,counts};
  // Metadata contains no record contents or credentials.
  await tx.execute('INSERT INTO backup_snapshots (filename,backup_type,schema_version,size_bytes,record_summary_json,created_by) VALUES (?,?,?,?,?,?)',[file,'operator_reset_full','2026_12_26_006',disk.length,JSON.stringify(counts),'operator_maintenance']);
  console.info('[codiLearn reset] Verified full private backup: '+JSON.stringify({file,sha256:marker.sha256,tables:ALL_TABLES.length,bytes:disk.length,users:counts.users,learners:counts.learners,batches:counts.batches,trainers:counts.trainers,courses:counts.courses,attendance:counts.attendance,ownerId:target.ownerId}));
  return marker;
}
function verifyPreview(c:ResetConfig,marker:PreviewMarker,target:{database:string;ownerId:number}){
  if(!marker||marker.nonce!==c.nonce||marker.database!==target.database||marker.ownerId!==target.ownerId||
    typeof marker.file!=='string'||path.basename(marker.file)!==marker.file||!marker.file.startsWith('trainer-preview-'+c.nonce+'-')||
    !/^[a-f0-9]{64}$/.test(marker.sha256))throw new Error('Trainer reset requires a matching completed preview.');
  const file=path.join(c.backupDirectory,marker.file);
  const stat=fs.lstatSync(file);
  if(!stat.isFile()||stat.isSymbolicLink()||(stat.mode&0o077)!==0)throw new Error('Trainer preview backup not private.');
  const buf=fs.readFileSync(file);
  if(sha(buf)!==marker.sha256)throw new Error('Trainer preview backup checksum changed.');
  const v=JSON.parse(gunzipSync(buf).toString('utf8'));
  if(v.database!==target.database||v.ownerId!==target.ownerId||!ALL_TABLES.every(n=>Array.isArray(v.tables[n])&&v.schema[n]&&v.tables[n].length===v.counts[n]))throw new Error('Trainer preview backup failed verification.');
}
export async function runTrainerOperationalMaintenance():Promise<void>{
  const raw=process.env.TRAINER_OPERATIONAL_RESET?.trim();
  if(!raw)return; // no maintenance unless separately enabled in hosting configuration
  try{
    const c=parseConfig(raw);
    const outcome=await withTransaction(async tx=>{
      const target=await validateTarget(tx,c);
      const completed=await getMarker(tx,KEY_COMPLETE);
      if(completed)return '[codiLearn reset] Previous reset already completed; no rows changed.';
      if(c.mode==='preview'){
        const previous=await getMarker(tx,KEY_PREVIEW) as PreviewMarker|null;
        if(previous?.nonce===c.nonce){verifyPreview(c,previous,target);return '[codiLearn reset] Matching verified preview already exists. No operational records changed.';}
        const b=await backupLive(tx,c,target,'preview');
        await setMarker(tx,KEY_PREVIEW,b);
        return '[codiLearn reset] Preview complete. No operational records changed.';
      }
      const preview=await getMarker(tx,KEY_PREVIEW) as PreviewMarker;
      verifyPreview(c,preview,target);
      const backup=await backupLive(tx,c,target,'execute');
      const removed:Record<string,number>={};
      for(const n of OPERATIONS){const result=await tx.execute('DELETE FROM `'+n+'`');removed[n]=result.affectedRows;}
      const perm=await tx.execute('DELETE FROM user_permissions WHERE user_id<>?',[target.ownerId]);removed.user_permissions=perm.affectedRows;
      const old=await tx.execute('DELETE FROM users WHERE id<>?',[target.ownerId]);removed.users=old.affectedRows;
      for(const n of OPERATIONS){const v=await tx.queryOne<{n:number}>('SELECT COUNT(*) AS n FROM `'+n+'`');if(Number(v?.n)!==0)throw new Error('Trainer reset row verification failed.');}
      const count=await tx.queryOne<{n:number}>('SELECT COUNT(*) AS n FROM users');
      if(Number(count?.n)!==1)throw new Error('Trainer reset owner-only verification failed.');
      await validateTarget(tx,c);
      const summary={nonce:c.nonce,backupFile:backup.file,sha256:backup.sha256,removed,retainedOwner:target.ownerId,completedAt:new Date().toISOString()};
      await setMarker(tx,KEY_COMPLETE,summary);
      await tx.execute('INSERT INTO audit_logs (user_id,action,entity_type,entity_id,old_value_json,new_value_json,ip_address) VALUES (?,?,?,?,?,?,?)',[target.ownerId,'TRAINER_OPERATIONAL_RESET','system',null,null,JSON.stringify({removed,backupFile:backup.file,sha256:backup.sha256}),'operator_maintenance']);
      return '[codiLearn reset] Transactional reset committed and verified: '+JSON.stringify({removed,retainedUsers:1,retainedOwner:target.ownerId,backup:backup.file,sha256:backup.sha256});
    });
    console.info(outcome);
  }catch(e){
    // No user data, SQL text, configuration values or credentials are emitted.
    const msg=e instanceof Error&&/^Trainer (maintenance|reset|backup|exact|preview)/.test(e.message)?e.message:'Trainer maintenance safely stopped; no committed reset.';
    console.error('[codiLearn reset] '+msg);
    // A maintenance failure should not lock the owner out of the existing application.
  }
}
