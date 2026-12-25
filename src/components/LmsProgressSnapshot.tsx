import {useState} from 'react';
import {apiFetch} from '../lib/api';
type Learning={state:string;observed_at:string|null;progress_percent:number|null;lessons_total:number|null;lessons_completed:number|null;final_grade:number|null;completion:string};
type Snapshot={state:'disabled'|'not_linked'|'not_synced'|'snapshot';learning:Learning|null};
export function LmsProgressSnapshot({learnerId}:{learnerId:number}){
  const [data,setData]=useState<Snapshot|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  async function load(){
    setBusy(true);setError('');
    try{setData(await apiFetch<Snapshot>('/api/learners/'+learnerId+'/lms-snapshot'))}
    catch(e){setData(null);setError(e instanceof Error?e.message:'Snapshot unavailable.')}
    finally{setBusy(false)}
  }
  return <div className="p-3 rounded-lg border border-slate-200 space-y-2 text-xs">
    <div className="flex justify-between items-center gap-2"><h3 className="font-semibold">MasterStudy LMS progress</h3><button type="button" disabled={busy} className="px-3 py-2 rounded-lg bg-blue-600 text-white disabled:opacity-50" onClick={()=>void load()}>{busy?'Loading…':'Read LMS snapshot'}</button></div>
    <p className="text-slate-500">Separate from classroom coverage. Reads the last verified CRM snapshot, without enrollment or grade changes.</p>
    {error&&<p role="alert" className="text-red-600">{error}</p>}
    {data&&!data.learning&&<p>{data.state==='disabled'?'Reader disabled.':data.state==='not_linked'?'Link the CRM admission first.':'No verified LMS snapshot yet.'}</p>}
    {data?.learning&&<div className="space-y-1"><p>Status: {data.learning.state.replace(/_/g,' ')} · Last checked {data.learning.observed_at||'Unknown'}</p>{data.learning.state==='enrolled'&&<p>Progress: {data.learning.progress_percent??'—'}% · Lessons: {data.learning.lessons_completed??'—'}/{data.learning.lessons_total??'—'} · Grade: {data.learning.final_grade??'—'}</p>}</div>}
  </div>
}
