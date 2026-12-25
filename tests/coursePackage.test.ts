import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createCrmBridgeRouter} from '../server/routes/crmBridgeRoutes.ts';
import type {DbClient} from '../server/db.ts';
const token='t'.repeat(43),email='bundle@example.invalid',phone='+919999999991',name='Package QA Learner';
const hash=createHash('sha256').update(email).digest('hex');
const course=(id:number)=>({id,name:'Course '+id,course_code:'C-'+id,description:'MasterStudy course #'+(2000+id)+'.',is_active:1});
const batch=(id:number)=>({id:100+id,course_id:id,course_version_id:id,main_trainer_id:id+10,co_trainer_id:null,mentor_id:null,preferred_language:'English',training_mode:'Hybrid',max_capacity:10,batch_status:'Active',enrollment_status_override:null,enrollment_start_date:'2020-01-01',enrollment_closing_date:'2099-01-01',batch_code:'B-'+id,batch_name:'Batch '+id});
let groups:any[]=[],learners:any[]=[],members:any[]=[];
let sequence=0;
const c:DbClient={
 async query<T>(sql:string,params:unknown[]=[]):Promise<T[]>{
  if(sql.includes('FROM crm_trainer_package_identity'))return groups.filter(g=>g.crm_package_id===params[0]||g.email===params[1]||g.phone===params[2]) as T[];
  if(sql.includes('FROM learners WHERE LOWER(email)'))return learners.filter(l=>l.email===params[0]||l.phone===params[1]) as T[];
  if(sql.includes('FROM attendance a JOIN class_sessions'))return [{session_id:params[0],status:'Present',session_date:'2026-12-26'}] as T[];
  throw Error('Unexpected query '+sql);
 },
 async queryOne<T>(sql:string,params:unknown[]=[]):Promise<T|undefined>{
  if(sql.includes('FROM courses WHERE'))return course(Number(String(params[0]).split('-')[1])) as T;
  if(sql.includes('FROM learners WHERE student_id'))return learners.find(l=>l.student_id===params[0]) as T;
  if(sql.includes('FROM batches b JOIN course_versions'))return batch(Number(params[0])-100) as T;
  if(sql.includes('FROM batch_students'))return {n:members.filter(m=>m[0]===params[0]).length} as T;
  if(sql.includes('FROM batches b JOIN trainers'))return {...batch(Number(params[0])-100),trainer_name:'Trainer '+(Number(params[0])-100)} as T;
  if(sql.includes('FROM class_sessions'))return undefined;
  if(sql.includes('LOWER(email)'))return learners.find(l=>l.email===params[0]||l.phone===params[1]) as T;
  throw Error('Unexpected queryOne '+sql);
 },
 async execute(sql:string,p:unknown[]=[]){
  if(sql.includes('INSERT INTO crm_trainer_package_identity'))groups.push({crm_package_id:p[0],email:p[1],phone:p[2],full_name:p[3]});
  if(sql.includes('INSERT INTO learners')){let id=++sequence;learners.push({id,student_id:p[0],full_name:p[1],email:p[2],phone:p[3],course_id:p[4],current_batch_id:p[5],crm_package_id:p[12],is_active:1,deleted_at:null,enrollment_status:'Active'});return {insertId:id,affectedRows:1};}
  if(sql.includes('INSERT INTO batch_students'))members.push(p);
  return {insertId:sequence,affectedRows:1};
 }
};
const router=createCrmBridgeRouter(c,async fn=>{let b=structuredClone([groups,learners,members,sequence]);try{return await fn(c);}catch(e){[groups,learners,members,sequence]=b as any;throw e;}});
function req(path:string,body:any){return new Promise<{status:number;body:any}>((resolve,reject)=>{let status=200;const request={url:'/'+path,originalUrl:'/'+path,method:'POST',headers:{authorization:'Bearer '+token},body,secure:true};const response={setHeader:()=>{},status:(n:number)=>{status=n;return response},json:(data:any)=>{resolve({status,body:data});return response}};(router as any)(request,response,(e:unknown)=>reject(e||new Error('No route response')));});}
const input=(id:number)=>({crm_enrolment_id:String(300+id),crm_package_id:'301',course_code:'C-'+id,wp_course_id:2000+id,email_sha256:hash,eligible:true,trainer_batch_id:100+id,full_name:name,email,phone,admission_date:'2026-12-26',training_mode:'Hybrid'});
try{
 process.env.TRAINER_CRM_BRIDGE_TOKEN=token;process.env.TRAINER_CRM_BRIDGE_MODE='read_only';
 assert.equal((await req('enrol',input(1))).status,403);
 process.env.TRAINER_CRM_BRIDGE_MODE='manual';
 for(let i=1;i<=5;i++){let r=await req('enrol',input(i));assert.equal(r.status,200,JSON.stringify(r.body));assert.equal(r.body.created,true);assert.equal(r.body.crm_package_id,'301');}
 assert.equal(groups.length,1);assert.equal(learners.length,5);assert.equal(members.length,5);
 assert.equal(new Set(learners.map(l=>l.email)).size,1);assert.equal(new Set(learners.map(l=>l.current_batch_id)).size,5);
 for(let i=1;i<=5;i++){let r=await req('status',input(i));assert.equal(r.status,200);assert.equal(r.body.batch.trainer_name,'Trainer '+i);assert.equal(r.body.attendance.rate,100);assert.equal(r.body.crm_package_id,'301');}
 assert.equal((await req('enrol',input(3))).body.created,false);
 assert.equal((await req('enrol',{...input(3),crm_enrolment_id:'999'})).status,409);
 assert.equal((await req('enrol',{...input(1),crm_enrolment_id:'800',crm_package_id:'800'})).status,409);
 assert.equal((await req('enrol',{...input(1),crm_enrolment_id:'900',crm_package_id:undefined})).status,409);
 assert.equal((await req('status',{...input(1),crm_package_id:'800'})).status,409);
 assert.equal(learners.length,5);
 console.log('Five-course package: one shared CRM identity, five course/batch/trainer/attendance records, duplicate and collision guards passed.');
}finally{delete process.env.TRAINER_CRM_BRIDGE_TOKEN;delete process.env.TRAINER_CRM_BRIDGE_MODE;}
