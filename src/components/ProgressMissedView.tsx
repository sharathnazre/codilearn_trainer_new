import { useEffect, useState } from 'react';
import { apiFetch } from '../lib/api';
import type { AppView, AuthUser } from '../types';

export function ProgressTrackerView({
  user,
  onNavigate,
  onToast,
}: {
  user: AuthUser;
  onNavigate: (view: AppView, entityId?: number) => void;
  onToast: (type: 'success' | 'error' | 'info', text: string) => void;
}) {
  const [rows, setRows] = useState<Array<Record<string, unknown>>>([]);
  const [batches, setBatches] = useState<Array<{ id: number; batch_name: string }>>([]);
  const [batchId, setBatchId] = useState('');

  useEffect(() => {
    apiFetch<{ batches: typeof batches }>('/api/batches').then((r) => setBatches(r.batches)).catch(() => {});
  }, []);

  function load() {
    const p = new URLSearchParams();
    if (batchId) p.set('batchId', batchId);
    apiFetch<{ progress: Array<Record<string, unknown>> }>(`/api/progress?${p.toString()}`)
      .then((res) => setRows(res.progress))
      .catch((err) => onToast('error', err.message));
  }

  useEffect(() => {
    load();
  }, [batchId]);

  const canEdit = ['admin', 'main_trainer', 'co_trainer'].includes(user.role);

  async function updateRow(row: Record<string, unknown>, status: string, practicalStatus: string) {
    try {
      await apiFetch('/api/progress', {
        method: 'PATCH',
        body: JSON.stringify({
          learnerId: row.learner_id,
          batchId: row.batch_id,
          topicId: row.topic_id,
          status,
          practicalStatus,
          trainerRemarks: row.trainer_remarks,
        }),
      });
      onToast('success', 'Topic progress updated.');
      load();
    } catch (err: unknown) {
      onToast('error', err instanceof Error ? err.message : 'Update failed');
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Individual Learning Progress Tracker</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Topic mastery is evaluated independently from physical session attendance.
          </p>
        </div>
        <select value={batchId} onChange={(e) => setBatchId(e.target.value)} className="text-xs border border-slate-200 rounded-lg px-3 py-2 bg-white">
          <option value="">All Batches</option>
          {batches.map((b) => <option key={b.id} value={b.id}>{b.batch_name}</option>)}
        </select>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="max-h-[65vh] overflow-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 sticky top-0 z-10">
              <tr>
                <th className="px-3 py-2.5">Learner</th>
                <th className="px-3 py-2.5">Batch</th>
                <th className="px-3 py-2.5">Topic</th>
                <th className="px-3 py-2.5">Individual Topic Status</th>
                <th className="px-3 py-2.5">Practical Status</th>
                <th className="px-3 py-2.5">Trainer Remarks</th>
                <th className="px-3 py-2.5">Updated</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => (
                <tr key={String(r.id)}>
                  <td className="px-3 py-2.5">
                    <button type="button" onClick={() => onNavigate('learner-profile', Number(r.learner_id))} className="font-semibold text-slate-900 hover:text-blue-600 cursor-pointer">
                      {String(r.learner_name)}
                    </button>
                    <div className="font-mono text-[11px] text-slate-500">{String(r.student_id)}</div>
                  </td>
                  <td className="px-3 py-2.5 text-slate-700">{String(r.batch_name)}</td>
                  <td className="px-3 py-2.5">
                    <div className="font-medium text-slate-900">{String(r.topic_title)}</div>
                    <div className="text-[11px] text-slate-500">{String(r.module_name)}</div>
                  </td>
                  <td className="px-3 py-2.5">
                    {canEdit ? (
                      <select
                        value={String(r.status)}
                        onChange={(e) => updateRow(r, e.target.value, String(r.practical_status))}
                        className="border border-slate-200 rounded px-2 py-1 bg-white"
                      >
                        {['Not Started', 'Attended / Not Evaluated', 'In Progress', 'Completed', 'Revision Required', 'Practical Pending', 'Missed Session'].map((s) => (
                          <option key={s} value={s}>{s}</option>
                        ))}
                      </select>
                    ) : (
                      <span className="font-medium">{String(r.status)}</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5">
                    {canEdit ? (
                      <select
                        value={String(r.practical_status)}
                        onChange={(e) => updateRow(r, String(r.status), e.target.value)}
                        className="border border-slate-200 rounded px-2 py-1 bg-white"
                      >
                        {['Pending', 'In Progress', 'Completed', 'N/A'].map((s) => <option key={s} value={s}>{s}</option>)}
                      </select>
                    ) : (
                      <span>{String(r.practical_status)}</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-slate-600">{String(r.trainer_remarks || '-')}</td>
                  <td className="px-3 py-2.5 font-mono text-slate-500">{String(r.updated_at).slice(0, 10)}</td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr><td colSpan={7} className="px-4 py-8 text-center text-slate-500">No topic progress records found.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export function MissedTopicsView({
  user,
  onNavigate,
  onToast,
}: {
  user: AuthUser;
  onNavigate: (view: AppView, entityId?: number) => void;
  onToast: (type: 'success' | 'error' | 'info', text: string) => void;
}) {
  const [rows, setRows] = useState<Array<Record<string, unknown>>>([]);
  const [statusFilter, setStatusFilter] = useState('');

  function load() {
    const p = new URLSearchParams();
    if (statusFilter) p.set('revisionStatus', statusFilter);
    apiFetch<{ missedTopics: Array<Record<string, unknown>> }>(`/api/missed-topics?${p.toString()}`)
      .then((res) => setRows(res.missedTopics))
      .catch((err) => onToast('error', err.message));
  }

  useEffect(() => {
    load();
  }, [statusFilter]);

  const canUpdate = ['admin', 'main_trainer', 'co_trainer', 'mentor'].includes(user.role);

  async function updateMissed(id: number, revisionStatus: string, followUpDate?: string) {
    try {
      await apiFetch(`/api/missed-topics/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ revisionStatus, followUpDate }),
      });
      onToast('success', 'Missed topic recovery status updated.');
      load();
    } catch (err: unknown) {
      onToast('error', err instanceof Error ? err.message : 'Update failed');
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Missed Topic Tracker</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Automatically populated from session absences and late arrivals; prevents duplicate pending entries while preserving full history.
          </p>
        </div>

        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="text-xs border border-slate-200 rounded-lg px-3 py-2 bg-white">
          <option value="">All Revision Statuses</option>
          {['Pending', 'Revision Scheduled', 'Revision Completed', 'Cleared'].map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="max-h-[65vh] overflow-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 sticky top-0 z-10">
              <tr>
                <th className="px-3 py-2.5">Learner</th>
                <th className="px-3 py-2.5">Batch</th>
                <th className="px-3 py-2.5">Missed Session</th>
                <th className="px-3 py-2.5">Session Date</th>
                <th className="px-3 py-2.5">Trainer</th>
                <th className="px-3 py-2.5">Missed Topic</th>
                <th className="px-3 py-2.5">Revision Status</th>
                <th className="px-3 py-2.5">Follow-up Date</th>
                <th className="px-3 py-2.5">Remarks</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => (
                <tr key={String(r.id)}>
                  <td className="px-3 py-2.5">
                    <button type="button" onClick={() => onNavigate('learner-profile', Number(r.learner_id))} className="font-semibold text-slate-900 hover:text-blue-600 cursor-pointer">
                      {String(r.learner_name)}
                    </button>
                    <div className="font-mono text-[11px] text-slate-500">{String(r.student_id)}</div>
                  </td>
                  <td className="px-3 py-2.5 text-slate-700">{String(r.batch_name)}</td>
                  <td className="px-3 py-2.5">
                    <button type="button" onClick={() => onNavigate('session-detail', Number(r.session_id))} className="font-mono text-blue-600 hover:underline cursor-pointer">
                      {String(r.session_code)}
                    </button>
                    <div className="text-[11px] text-slate-500">{String(r.missed_reason)}</div>
                  </td>
                  <td className="px-3 py-2.5 font-mono tabular-nums">{String(r.session_date)}</td>
                  <td className="px-3 py-2.5 text-slate-700">{String(r.trainer_name)}</td>
                  <td className="px-3 py-2.5">
                    <div className="font-medium text-slate-900">{String(r.topic_title)}</div>
                    <div className="text-[11px] text-slate-500">{String(r.topic_code)}</div>
                  </td>
                  <td className="px-3 py-2.5">
                    {canUpdate ? (
                      <select
                        value={String(r.revision_status)}
                        onChange={(e) => updateMissed(Number(r.id), e.target.value)}
                        className={`border border-slate-200 rounded px-2 py-1 font-medium ${
                          r.revision_status === 'Cleared' ? 'text-emerald-700 bg-emerald-50' : 'text-amber-800 bg-amber-50'
                        }`}
                      >
                        {['Pending', 'Revision Scheduled', 'Revision Completed', 'Cleared'].map((s) => (
                          <option key={s} value={s}>{s}</option>
                        ))}
                      </select>
                    ) : (
                      <span className="font-medium">{String(r.revision_status)}</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5">
                    {canUpdate ? (
                      <input
                        type="date"
                        value={String(r.follow_up_date || '')}
                        onChange={(e) => updateMissed(Number(r.id), String(r.revision_status), e.target.value)}
                        className="border border-slate-200 rounded px-2 py-1 font-mono"
                      />
                    ) : (
                      <span className="font-mono">{String(r.follow_up_date || '-')}</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-slate-600">{String(r.remarks || '-')}</td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr><td colSpan={9} className="px-4 py-8 text-center text-slate-500">No missed topics matching filter.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
