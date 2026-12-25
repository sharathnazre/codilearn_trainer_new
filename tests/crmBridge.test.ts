import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createCrmBridgeRouter,bridgeMode,parseIdentity,summarizeAttendance,isOpenBatch} from '../server/routes/crmBridgeRoutes.ts';
import type {DbClient} from '../server/db.ts';
const token='t'.repeat(43);
const identity={crm_enrolment_id:'999',course_code:'PY-101',email_sha256:createHash('sha256').update('qa@example.invalid').digest('hex'),wp_course_id:49915};
const payload={...identity,eligible:true,trainer_batch_id:2,full_name:'Synthetic Test',email:'qa@example.invalid',phone:'+919999999999',admission_date:'2026-12-25',training_mode:'Hybrid'};
const batch={id:2,course_id:1,course_version_id:3,main_trainer_id:4,co_trainer_id:null,mentor_id:null,preferred_language:'English',training_mode:'Hybrid',max_capacity:1,batch_status:'Active',enrollment_status_override:null,enrollment_start_date:'2020-01-01',enrollment_closing_date:'2099-01-01',learner_count:0,batch_code:'TEST',batch_name:'Synthetic Test',trainer_name:'QA Trainer',class_start_date:'2026-12-25'};
assert.equal(bridgeMode({}), 'disabled');
assert.equal(bridgeMode({TRAINER_CRM_BRIDGE_TOKEN:'short',TRAINER_CRM_BRIDGE_MODE:'manual'}),'disabled');
assert.throws(()=>parseIdentity({...identity,wp_course_id:0}));
assert.throws(()=>parseIdentity({...identity,crm_enrolment_id:'-1'}));
assert.deepEqual(summarizeAttendance([{status:'Present'},{status:'Late'},{status:'Absent'},{status:'Excused'}]),{counts:{Present:1,Late:1,Absent:1,Excused:1},denominator:4,rate:69});
assert.equal(summarizeAttendance([]).rate,null);
assert.throws(()=>summarizeAttendance([{status:'constructor'}]));
assert.equal(isOpenBatch(batch,0,'2026-12-25'),true);
assert.equal(isOpenBatch({...batch,batch_status:'Completed'},0,'2026-12-25'),false);
assert.equal(isOpenBatch({...batch,enrollment_start_date:'2027-01-01'},0,'2026-12-25'),false);
assert.equal(isOpenBatch(batch,1,'2026-12-25'),false);
let course={id:1,course_code:'PY-101',name:'Python',description:'MasterStudy course #49915.',is_active:0};
let collision=false, learner:any=null, count=0, writes=0;
const c:DbClient={
 async query<T>(sql:string,params:unknown[]=[]):Promise<T[]> {
  if(sql.includes('FROM courses c LEFT JOIN'))return [course] as T[];
  if(sql.includes('FROM course_versions WHERE'))return [{id:3,version_label:'v1.0'}] as T[];
  if(sql.includes('FROM course_modules m'))return [{module_id:5,module_title:'Intro',module_order:1,topic_id:6,topic_title:'QA topic',topic_order:1,description:'MasterStudy Lesson: course #49915; section #20; material #30; post #40. Reference curriculum only; classroom delivery time to be confirmed.'}] as T[];
  if(sql.includes('FROM batches b JOIN course_versions'))return [batch] as T[];
  if(sql.includes('FROM attendance a JOIN class_sessions')){assert.match(sql,/attendance_submitted=1/);assert.match(sql,/session_status<>'Cancelled'/);return [{session_id:61,session_code:'A',session_title:'QA',session_date:'2026-12-25',status:'Present',attendance_submitted_at:'2026-12-25T12:00:00Z'}] as T[];}
  throw new Error('Unexpected query');
 },
 async queryOne<T>(sql:string,params:unknown[]=[]):Promise<T|undefined>{
  if(sql.includes('FROM courses WHERE'))return course as T;
  if(sql.includes('FROM learners WHERE student_id'))return learner as T;
  if(sql.includes('LOWER(email)'))return (collision?{id:44}:undefined) as T;
  if(sql.includes('FROM batches b JOIN course_versions'))return batch as T;
  if(sql.includes('FROM batch_students'))return {n:count} as T;
  if(sql.includes('FROM batches b JOIN trainers'))return {...batch,trainer_name:'QA Trainer'} as T;
  if(sql.includes('FROM class_sessions'))return undefined;
  throw new Error('Unexpected queryOne');
 },
 async execute(sql:string,params:unknown[]=[]){
  writes++;
  if(sql.includes('INSERT INTO learners')){assert.equal(params[0],'CRM-999');learner={id:77,email:payload.email,phone:payload.phone,course_id:1,current_batch_id:2,is_active:1,deleted_at:null,enrollment_status:'Active'};}
  return {insertId:77,affectedRows:1};
 }
};
const router=createCrmBridgeRouter(c,async fn=>fn(c));
const req=async(path:string,body?:unknown,tok:string=token)=>new Promise<{status:number;body:any}>((resolve,reject)=>{
 let status=200;
 const request={url:'/'+path,originalUrl:'/'+path,method:body?'POST':'GET',headers:{authorization:'Bearer '+tok},body,secure:true};
 const response={setHeader:()=>{},status:(n:number)=>{status=n;return response},json:(data:any)=>{resolve({status,body:data});return response;}};
 (router as any)(request,response,(err:unknown)=>reject(err||new Error('No route response')));
});
try {
 delete process.env.TRAINER_CRM_BRIDGE_TOKEN;delete process.env.TRAINER_CRM_BRIDGE_MODE;
 assert.equal((await req('catalog')).status,503);
 process.env.TRAINER_CRM_BRIDGE_TOKEN=token;process.env.TRAINER_CRM_BRIDGE_MODE='read_only';
 assert.equal((await req('catalog',undefined,'x'.repeat(43))).status,403);
 assert.equal((await req('catalog')).body.courses[0].wp_course_id,49915);
 assert.equal((await req('status',identity)).body.state,'not_linked');
 let outline=await req('curriculum',{course_code:'PY-101',wp_course_id:49915});assert.equal(outline.status,200);assert.equal(outline.body.modules[0].wp_section_id,20);assert.equal(outline.body.modules[0].items[0].wp_material_id,30);assert.equal(outline.body.unmatched,0);
 assert.equal((await req('status',{...identity,wp_course_id:123})).status,409);
 assert.equal((await req('enrol',payload)).status,403);assert.equal(writes,0);
 process.env.TRAINER_CRM_BRIDGE_MODE='manual';
 assert.equal((await req('enrol',payload)).status,409);assert.equal(writes,0);
 const lookup={scope:'course',course_code:'PY-101',wp_course_id:49915};
 assert.equal((await req('batches',lookup)).body.batches.length,0);
 assert.equal((await req('batches',{...lookup,wp_course_id:123})).status,409);
 assert.equal((await req('batches',{...lookup,course_code:'??'})).status,422);
 course.is_active=1;
 process.env.TRAINER_CRM_BRIDGE_MODE='read_only';
 const available=await req('batches',lookup);assert.equal(available.status,200);assert.equal(available.body.batches[0].trainer_name,'QA Trainer');assert.equal(writes,0);
 assert.equal((await req('batches',identity)).body.batches[0].id,2);
 process.env.TRAINER_CRM_BRIDGE_MODE='manual';
 assert.equal((await req('enrol',{...payload,eligible:false})).status,422);assert.equal(writes,0);
 collision=true;assert.equal((await req('enrol',payload)).status,409);collision=false;assert.equal(writes,0);
 count=1;assert.equal((await req('enrol',payload)).status,409);count=0;assert.equal(writes,0);
 let r=await req('enrol',payload);assert.equal(r.status,200);assert.equal(r.body.created,true);assert.equal(writes,3);
 r=await req('enrol',payload);assert.equal(r.body.created,false);assert.equal(writes,3);
 r=await req('status',identity);assert.equal(r.body.attendance.rate,100);assert.equal(r.body.trainer_learner_id,77);
 assert.equal((await req('status',{...identity,email_sha256:'a'.repeat(64)})).status,409);
 console.log('CRM Trainer bridge: 31 checks passed (in-process Express routing and mocked data, no production writes).');
} finally {delete process.env.TRAINER_CRM_BRIDGE_TOKEN;delete process.env.TRAINER_CRM_BRIDGE_MODE;}
