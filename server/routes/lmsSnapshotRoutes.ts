import { Router } from 'express';
import { createHash } from 'node:crypto';
import { requireAuth,requirePermission,canAccessLearner,type AuthedRequest } from '../auth.ts';
import { asyncHandler,db } from '../db.ts';
import { bridgeMode } from './crmBridgeRoutes.ts';
const router=Router();
router.get('/learners/:id/lms-snapshot',requireAuth,requirePermission('learners','view'),asyncHandler(async(req:AuthedRequest,res)=>{
  res.setHeader('Cache-Control','no-store');
  const id=Number(req.params.id);
  if(!Number.isSafeInteger(id)||id<1){res.status(422).json({error:'Valid learner required.'});return;}
  if(!(await canAccessLearner(req.user!,id))){res.status(403).json({error:'Access denied.'});return;}
  const token=process.env.TRAINER_LMS_READER_TOKEN||'';
  if(bridgeMode()==='disabled'||!/^[A-Za-z0-9_-]{43,128}$/.test(token)){res.json({state:'disabled',learning:null});return;}
  const l=await db.queryOne<{student_id:string;email:string;course_code:string;description:string}>(`SELECT l.student_id,l.email,c.course_code,c.description FROM learners l JOIN courses c ON c.id=l.course_id WHERE l.id=? AND l.deleted_at IS NULL AND c.deleted_at IS NULL`,[id]);
  if(!l){res.status(404).json({error:'Learner unavailable.'});return;}
  const crm=l.student_id.match(/^CRM-([1-9][0-9]{0,17})$/),wp=String(l.description||'').match(/MasterStudy course #(\d+)\./);
  if(!crm||!wp){res.json({state:'not_linked',learning:null});return;}
  const payload={crm_enrolment_id:crm[1],email_sha256:createHash('sha256').update(l.email.trim().toLowerCase()).digest('hex'),course_code:l.course_code,wp_course_id:Number(wp[1])};
  try{
    const response=await fetch('https://enroll.codilearn.com/backend/api/trainer/learning.php',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify(payload),redirect:'error',signal:AbortSignal.timeout(15000)});
    const raw=await response.text();
    if(!response.ok||raw.length>100000)throw Error('Unverified response');
    const d=JSON.parse(raw)?.data;
    if(String(d?.crm_enrolment_id)!==crm[1]||d?.course_code!==l.course_code||Number(d?.wp_course_id)!==Number(wp[1]))throw Error('Identity mismatch');
    const snap=d.learning;
    if(!snap){res.json({state:'not_synced',learning:null});return;}
    if(Number(snap.wp_course_id)!==Number(wp[1])||!['enrolled','not_found','not_enrolled'].includes(snap.state))throw Error('Snapshot identity mismatch');
    const bounded=(value:unknown,min:number,max:number)=>typeof value==='number'&&Number.isFinite(value)&&value>=min&&value<=max?value:null;
    const total=bounded(snap.lessons_total,0,3000),done=bounded(snap.lessons_completed,0,3000);
    if(total!==null&&done!==null&&done>total)throw Error('Invalid learning count');
    res.json({state:'snapshot',learning:{state:snap.state,observed_at:typeof snap.observed_at==='string'?snap.observed_at.slice(0,30):null,
      progress_percent:bounded(snap.progress_percent,0,100),lessons_total:total,lessons_completed:done,
      final_grade:bounded(snap.final_grade,0,100),completion:['in_progress','completed','unknown'].includes(snap.completion)?snap.completion:'unknown'}});
  }catch{res.status(503).json({error:'LMS snapshot unavailable or identity requires review; nothing was changed.'})}
}));
export default router;
