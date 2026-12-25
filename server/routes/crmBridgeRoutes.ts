import { Router } from 'express';
import { createHash, timingSafeEqual } from 'node:crypto';
import { asyncHandler, db, withTransaction, type DbClient } from '../db.ts';
import { computeBatchEnrollmentStatus } from '../domainHelpers.ts';

type Mode = 'disabled'|'read_only'|'manual';
class BridgeError extends Error { constructor(public status:number,message:string){super(message)} }
export function bridgeMode(env:NodeJS.ProcessEnv=process.env):Mode {
  const configured=env.TRAINER_CRM_BRIDGE_TOKEN || '';
  return /^[A-Za-z0-9_-]{43,128}$/.test(configured) && ['read_only','manual'].includes(env.TRAINER_CRM_BRIDGE_MODE || '') ? env.TRAINER_CRM_BRIDGE_MODE as Mode : 'disabled';
}
export function tokenMatches(token:string,header:string):boolean{
  if (!/^Bearer [A-Za-z0-9_-]{43,128}$/.test(header) || !/^[A-Za-z0-9_-]{43,128}$/.test(token)) return false;
  return timingSafeEqual(createHash('sha256').update(token).digest(),createHash('sha256').update(header.slice(7)).digest());
}
export function parseIdentity(raw:unknown){
  const p=raw as Record<string,unknown>;
  if(!p||typeof p!=='object'||Array.isArray(p))throw new BridgeError(422,'Invalid request.');
  const id=String(p.crm_enrolment_id??'');
  const code=String(p.course_code??'').trim().toUpperCase();
  const emailHash=String(p.email_sha256??'').toLowerCase();
  const wpCourse=Number(p.wp_course_id);
  if(!/^[1-9][0-9]{0,17}$/.test(id)||!/^[A-Z0-9][A-Z0-9_-]{0,39}$/.test(code)||!/^[a-f0-9]{64}$/.test(emailHash)||!Number.isSafeInteger(wpCourse)||wpCourse<1)throw new BridgeError(422,'Valid enrollment, course mapping and identity required.');
  const packageId=p.crm_package_id===undefined?null:String(p.crm_package_id);
  if(packageId!==null&&!/^[1-9][0-9]{0,17}$/.test(packageId))throw new BridgeError(422,'Invalid package identity.');
  return {id,code,emailHash,wpCourse,key:'CRM-'+id,packageId};
}
type Identity=ReturnType<typeof parseIdentity>;
function responseIdentity(i:Identity){return {crm_enrolment_id:i.id,course_code:i.code,wp_course_id:i.wpCourse,...(i.packageId?{crm_package_id:i.packageId}:{})};}
export function summarizeAttendance(rows:{status:string}[]){
  const counts={Present:0,Late:0,Absent:0,Excused:0};
  for(const row of rows) {if(!Object.hasOwn(counts,row.status)) throw new BridgeError(409,'An unsupported attendance status requires review.');counts[row.status as keyof typeof counts]++;}
  const denominator=counts.Present+counts.Late+counts.Absent+counts.Excused;
  return {counts,denominator,rate:denominator?Math.round((counts.Present+counts.Late*0.75+counts.Excused)*100/denominator):null};
}
function sourceCourseId(description:string):number|null{
  const matches=[...String(description||'').matchAll(/MasterStudy course #(\d+)\./g)];
  return matches.length===1&&Number.isSafeInteger(Number(matches[0][1]))?Number(matches[0][1]):null;
}
const emailHash=(email:string)=>createHash('sha256').update(email.trim().toLowerCase()).digest('hex');
async function mappedCourse(client:DbClient,i:Pick<Identity,'code'|'wpCourse'>,lock=false){
  const c=await client.queryOne<{id:number;name:string;description:string;is_active:number}>('SELECT id,name,description,is_active FROM courses WHERE course_code=? AND deleted_at IS NULL'+(lock?' FOR UPDATE':''),[i.code]);
  if(!c||sourceCourseId(c.description)!==i.wpCourse)throw new BridgeError(409,'Trainer course and LMS IDs need reconciliation. No changes made.');
  return c;
}
type Learner={id:number;email:string;phone:string;course_id:number;current_batch_id:number|null;is_active:number;deleted_at:string|null;enrollment_status:string;crm_package_id?:string|null};
async function linkedLearner(client:DbClient,i:Identity,courseId:number,lock=false){
  const l=await client.queryOne<Learner>('SELECT id,email,phone,course_id,current_batch_id,is_active,deleted_at,enrollment_status,crm_package_id FROM learners WHERE student_id=?'+(lock?' FOR UPDATE':''),[i.key]);
  if(l&&(emailHash(l.email)!==i.emailHash||l.course_id!==courseId||l.deleted_at||(l.crm_package_id??null)!==i.packageId))throw new BridgeError(409,'Existing learner identity or course changed. Manual reconciliation required.');
  return l;
}
type BatchRecord={id:number;course_id:number;course_version_id:number;main_trainer_id:number;co_trainer_id:number|null;mentor_id:number|null;preferred_language:string;training_mode:string;max_capacity:number;batch_status:string;enrollment_status_override:string|null;enrollment_start_date:string;enrollment_closing_date:string;learner_count?:number};
export function isOpenBatch(batch:BatchRecord,count:number,today?:string):boolean {
 if(!['Upcoming','Active','Ongoing','Running'].includes(batch.batch_status)||!/^\d{4}-\d{2}-\d{2}$/.test(batch.enrollment_start_date)||!/^\d{4}-\d{2}-\d{2}$/.test(batch.enrollment_closing_date)||count>=batch.max_capacity)return false;
 const now=today||new Date(Date.now()+330*60000).toISOString().slice(0,10);
 if(batch.enrollment_start_date>now)return false;
 const state=computeBatchEnrollmentStatus(batch,count,now);
 return ['Open','Closing Soon'].includes(state.enrollmentStatus);
}
export function createCrmBridgeRouter(client:DbClient=db,transaction=withTransaction){
const router=Router();
router.use((req,res,next)=>{
  res.setHeader('Cache-Control','no-store');
  const mode=bridgeMode();
  if(mode==='disabled')return res.status(503).json({error:'CRM Trainer manual bridge is disabled.'});
  if((process.env.NODE_ENV==='production'&&!req.secure)||!tokenMatches(process.env.TRAINER_CRM_BRIDGE_TOKEN||'',String(req.headers.authorization||'')))return res.status(403).json({error:'Authorized HTTPS service credential required.'});
  next();
});
function handler(fn:(req:any,res:any)=>Promise<void>){return asyncHandler(async(req,res)=>{try{await fn(req,res)}catch(e){if(e instanceof BridgeError){res.status(e.status).json({error:e.message});return;}res.status(500).json({error:'Trainer bridge operation failed safely.'});}})}
// Service catalog deliberately returns no learner or private staff contact information.
router.get('/catalog',handler(async(_req,res)=>{
  const rows=await client.query<{id:number;course_code:string;name:string;description:string;duration_label:string;is_active:number;version_id:number|null;version_label:string|null;modules:number;topics:number}>(`SELECT c.id,c.course_code,c.name,c.description,c.duration_label,c.is_active,v.id AS version_id,v.version_label,
   (SELECT COUNT(*) FROM course_modules m WHERE m.course_version_id=v.id AND m.is_active=1) AS modules,
   (SELECT COUNT(*) FROM course_topics t JOIN course_modules m ON m.id=t.module_id WHERE m.course_version_id=v.id AND m.is_active=1 AND t.is_active=1) AS topics
   FROM courses c LEFT JOIN course_versions v ON v.course_id=c.id AND v.is_default=1 AND v.is_active=1 WHERE c.deleted_at IS NULL ORDER BY c.course_code`);
  res.json({version:1,mode:bridgeMode(),courses:rows.map(({description,...r})=>({...r,wp_course_id:sourceCourseId(description)}))});
}));
router.post('/curriculum',handler(async(req,res)=>{
  const code=String(req.body?.course_code||'').trim().toUpperCase(),wpCourse=Number(req.body?.wp_course_id);
  if(!/^[A-Z0-9][A-Z0-9_-]{0,39}$/.test(code)||!Number.isSafeInteger(wpCourse)||wpCourse<1)throw new BridgeError(422,'Valid course and LMS ID required.');
  const course=await mappedCourse(client,{code,wpCourse});
  const versions=await client.query<{id:number;version_label:string}>('SELECT id,version_label FROM course_versions WHERE course_id=? AND is_default=1 AND is_active=1',[course.id]);
  if(versions.length!==1)throw new BridgeError(409,'Exact current syllabus version required.');
  const rows=await client.query<{module_id:number;module_title:string;module_order:number;topic_id:number|null;topic_title:string|null;topic_order:number|null;description:string|null}>(`SELECT m.id AS module_id,m.title AS module_title,m.sequence_no AS module_order,t.id AS topic_id,t.title AS topic_title,t.sequence_no AS topic_order,t.description FROM course_modules m
    LEFT JOIN course_topics t ON t.module_id=m.id AND t.is_active=1 WHERE m.course_version_id=? AND m.is_active=1 ORDER BY m.sequence_no,m.id,t.sequence_no,t.id`,[versions[0].id]);
  const modules=new Map<number,{id:number;title:string;order:number;wp_section_id:number|null;items:{topic_id:number;title:string;order:number;wp_material_id:number|null;wp_post_id:number|null;type:string|null}[]}>();
  const seen=new Set<number>();let unmatched=0;
  for(const r of rows){
    let m=modules.get(r.module_id);if(!m){m={id:r.module_id,title:r.module_title,order:r.module_order,wp_section_id:null,items:[]};modules.set(r.module_id,m);}
    if(!r.topic_id)continue;
    const source=String(r.description||'').match(/^MasterStudy (Lesson|Quiz|Assignment): course #(\d+); section #(\d+); material #(\d+); post #(\d+)\./);
    let wpMaterial:number|null=null,wpPost:number|null=null,kind:string|null=null;
    if(source&&Number(source[2])===wpCourse&&Number(source[3])>0&&Number(source[4])>0&&Number(source[5])>0&&!seen.has(Number(source[4]))&&(m.wp_section_id===null||m.wp_section_id===Number(source[3]))){
      m.wp_section_id=Number(source[3]);wpMaterial=Number(source[4]);wpPost=Number(source[5]);kind=({Lesson:'stm-lessons',Quiz:'stm-quizzes',Assignment:'stm-assignments'} as Record<string,string>)[source[1]];seen.add(wpMaterial);
    }else{unmatched++;}
    m.items.push({topic_id:r.topic_id,title:String(r.topic_title||''),order:Number(r.topic_order||0),wp_material_id:wpMaterial,wp_post_id:wpPost,type:kind});
  }
  res.json({course_code:code,wp_course_id:wpCourse,trainer_course_id:course.id,version:versions[0],modules:[...modules.values()],unmatched});
}));
router.post('/batches',handler(async(req,res)=>{
  // Course-only lookup before an admission exists; no student information is required.
  const i=req.body?.scope==='course'
    ? {code:String(req.body.course_code||'').trim().toUpperCase(),wpCourse:Number(req.body.wp_course_id)}
    : parseIdentity(req.body);
  if(!/^[A-Z0-9][A-Z0-9_-]{0,39}$/.test(i.code)||!Number.isSafeInteger(i.wpCourse)||i.wpCourse<1)throw new BridgeError(422,'Valid course and LMS ID required.');
  const c=await mappedCourse(client,i);
  if(!c.is_active){res.json({batches:[],reason:'Trainer course is inactive; confirm duration first.'});return;}
  const rows=await client.query<BatchRecord & {batch_code:string;batch_name:string;class_start_date:string;trainer_name:string}>(`SELECT b.id,b.batch_code,b.batch_name,b.batch_status,b.class_start_date,t.full_name AS trainer_name,b.training_mode,b.max_capacity,b.enrollment_start_date,b.enrollment_closing_date,b.enrollment_status_override,
    (SELECT COUNT(*) FROM batch_students bs WHERE bs.batch_id=b.id AND bs.is_current=1) AS learner_count
    FROM batches b JOIN course_versions v ON v.id=b.course_version_id AND v.course_id=b.course_id AND v.is_active=1
    JOIN trainers t ON t.id=b.main_trainer_id AND t.deleted_at IS NULL AND t.status='Active'
    WHERE b.course_id=? AND b.deleted_at IS NULL AND b.batch_status IN ('Upcoming','Active','Ongoing','Running') AND COALESCE(b.enrollment_status_override,'')<>'Closed' ORDER BY b.class_start_date,b.id`,[c.id]);
  res.json({batches:rows.filter(b=>isOpenBatch(b,Number(b.learner_count||0))).map(({id,batch_code,batch_name,batch_status,class_start_date,trainer_name,training_mode,max_capacity,learner_count})=>({id,batch_code,batch_name,batch_status,class_start_date,trainer_name,training_mode,max_capacity,learner_count}))});
}));
// Explicitly scoped status, only attendance submitted by Trainer.
router.post('/status',handler(async(req,res)=>{
  const i=parseIdentity(req.body);const c=await mappedCourse(client,i);const l=await linkedLearner(client,i,c.id);
  if(!l){res.json({state:'not_linked',...responseIdentity(i),trainer_course_id:c.id});return;}
  const batch= l.current_batch_id?await client.queryOne<{id:number;batch_code:string;batch_name:string;batch_status:string;course_id:number;trainer_name:string}>(`SELECT b.id,b.batch_code,b.batch_name,b.batch_status,b.course_id,t.full_name AS trainer_name FROM batches b JOIN trainers t ON t.id=b.main_trainer_id WHERE b.id=? AND b.deleted_at IS NULL`,[l.current_batch_id]):null;
  if(l.current_batch_id&&(!batch||batch.course_id!==c.id))throw new BridgeError(409,'Learner batch no longer matches course. Review required.');
  // Include finalized marks from current cohort only; historic cohort transfers require separate review.
  const marks=batch?await client.query<{session_id:number;session_code:string;session_date:string;session_title:string;status:string;attendance_submitted_at:string}>(`SELECT s.id AS session_id,s.session_code,s.session_date,s.session_title,a.status,s.attendance_submitted_at
    FROM attendance a JOIN class_sessions s ON s.id=a.session_id WHERE a.learner_id=? AND s.batch_id=? AND s.course_id=? AND s.attendance_submitted=1 AND s.session_status<>'Cancelled' ORDER BY s.session_date DESC,s.id DESC`,[l.id,batch.id,c.id]):[];
  const next=batch?await client.queryOne<{session_code:string;session_date:string;start_time:string;end_time:string;session_title:string}>(`SELECT session_code,session_date,start_time,end_time,session_title FROM class_sessions WHERE batch_id=? AND session_date>=DATE_FORMAT(CONVERT_TZ(UTC_TIMESTAMP(),'+00:00','+05:30'),'%Y-%m-%d') AND session_status='Scheduled' ORDER BY session_date,start_time LIMIT 1`,[batch.id]):null;
  res.json({state:'linked',...responseIdentity(i),trainer_course_id:c.id,trainer_learner_id:l.id,enrollment_status:l.enrollment_status,batch:batch||null,next_session:next||null,attendance:{...summarizeAttendance(marks),recent:marks.slice(0,20)},observed_at:new Date().toISOString()});
}));
// Never runs on a timer and never moves an existing learner into a different course/batch.
// CRM is responsible for checking verified positive payment and admission eligibility.
router.post('/enrol',handler(async(req,res)=>{
  if(bridgeMode()!=='manual')throw new BridgeError(403,'Trainer writes are disabled.');
  const i=parseIdentity(req.body);const p=req.body as Record<string,unknown>;
  const name=String(p.full_name||'').trim(),email=String(p.email||'').trim().toLowerCase(),phone=String(p.phone||'').replace(/[\s()-]/g,'');
  const batchId=Number(p.trainer_batch_id), admissionDate=String(p.admission_date||''),mode=String(p.training_mode||'');
  if(p.eligible!==true||!name||name.length>150||!/^\S+@\S+\.\S+$/.test(email)||email.length>191||emailHash(email)!==i.emailHash||!/^\+?[0-9]{7,15}$/.test(phone)||!Number.isSafeInteger(batchId)||batchId<1||!/^\d{4}-\d{2}-\d{2}$/.test(admissionDate)||!['Online','Offline','Hybrid'].includes(mode))throw new BridgeError(422,'Eligible admission and valid contact, course and batch required.');
  const result=await transaction(async tx=>{
    const c=await mappedCourse(tx,i,true);if(!c.is_active)throw new BridgeError(409,'Trainer course is inactive. Confirm curriculum and duration first.');
    const b=await tx.queryOne<BatchRecord>(`SELECT b.* FROM batches b JOIN course_versions v ON v.id=b.course_version_id AND v.course_id=b.course_id AND v.is_active=1
      JOIN trainers t ON t.id=b.main_trainer_id AND t.deleted_at IS NULL AND t.status='Active' WHERE b.id=? AND b.deleted_at IS NULL FOR UPDATE`,[batchId]);
    if(!b||b.course_id!==c.id||!['Upcoming','Active','Ongoing','Running'].includes(b.batch_status)||b.training_mode!==mode||b.enrollment_status_override==='Closed')throw new BridgeError(409,'Choose a compatible open batch with an active trainer.');
    const existing=await linkedLearner(tx,i,c.id,true);
    if(existing){if(existing.current_batch_id!==batchId||!existing.is_active||existing.phone.replace(/[\s()-]/g,'')!==phone)throw new BridgeError(409,'Existing learner requires reconciliation; not changed.');return {id:existing.id,created:false};}
    // Only a verified explicit package can repeat a contact across different course rows.
    if(i.packageId){
      const groups=await tx.query<{crm_package_id:string;email:string;phone:string;full_name:string}>(
        'SELECT crm_package_id,email,phone,full_name FROM crm_trainer_package_identity WHERE crm_package_id=? OR LOWER(email)=? OR phone=? FOR UPDATE',[i.packageId,email,phone]);
      if(groups.length>1 || (groups.length===1&&(groups[0].crm_package_id!==i.packageId || groups[0].email.toLowerCase()!==email || groups[0].phone!==phone || groups[0].full_name!==name)))
        throw new BridgeError(409,'Package identity conflicts with another student. No records changed.');
      const contacts=await tx.query<{id:number;crm_package_id:string|null;email:string;phone:string;course_id:number;deleted_at:string|null}>(
        'SELECT id,crm_package_id,email,phone,course_id,deleted_at FROM learners WHERE LOWER(email)=? OR phone=? FOR UPDATE',[email,phone]);
      if(contacts.some(l=>l.crm_package_id!==i.packageId||l.email.toLowerCase()!==email||l.phone!==phone||Number(l.course_id)===Number(c.id)||!!l.deleted_at))
        throw new BridgeError(409,'A learner or course conflicts with this package. Review needed.');
      if(!groups.length)await tx.execute('INSERT INTO crm_trainer_package_identity(crm_package_id,email,phone,full_name) VALUES (?,?,?,?)',[i.packageId,email,phone,name]);
    }else{
      const conflicting=await tx.queryOne<{id:number}>('SELECT id FROM learners WHERE LOWER(email)=? OR phone=? LIMIT 1 FOR UPDATE',[email,phone]);
      if(conflicting)throw new BridgeError(409,'Contact already exists under another learner or admission. Review needed.');
    }
    const count=await tx.queryOne<{n:number}>('SELECT COUNT(*) AS n FROM batch_students WHERE batch_id=? AND is_current=1',[batchId]);
    if(!isOpenBatch(b,Number(count?.n||0)))throw new BridgeError(409,'Batch is full or enrollment is closed.');
    const ins=await tx.execute(`INSERT INTO learners(student_id,full_name,email,phone,course_id,current_batch_id,enrollment_date,enrollment_status,preferred_language,training_mode,main_trainer_id,co_trainer_id,mentor_id,internal_remarks,is_active,crm_package_id,crm_contact_slot)
      VALUES (?,?,?,?,?,?,?,'Active',?,?,?,?,?,'Imported from verified CRM admission; no Trainer login created.',1,?,?)`,[i.key,name,email,phone,c.id,batchId,admissionDate,b.preferred_language,mode,b.main_trainer_id,b.co_trainer_id,b.mentor_id,i.packageId,i.packageId?'package:'+i.packageId+':'+c.id:'standalone']);
    await tx.execute("INSERT INTO batch_students(batch_id,learner_id,assigned_at,is_current,status_in_batch) VALUES (?,?,?,1,'Enrolled')",[batchId,ins.insertId,new Date().toISOString()]);
    await tx.execute("INSERT INTO audit_logs(action,entity_type,entity_id,new_value_json) VALUES ('CRM_BRIDGE_ENROL','learners',?,?)",[ins.insertId,JSON.stringify({crm_enrolment_id:i.id,course_code:i.code,batch_id:batchId,crm_package_id:i.packageId})]);
    return {id:ins.insertId,created:true};
  });
  res.json({state:'linked',...responseIdentity(i),trainer_learner_id:result.id,created:result.created});
}));
return router;
}
export default createCrmBridgeRouter();
