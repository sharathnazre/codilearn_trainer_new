import React, { useEffect, useState } from 'react';
import { ArrowLeft, Camera, Edit3, Save, Upload, X } from 'lucide-react';
import { apiFetch, downloadAuthenticatedFile } from '../lib/api';
import { LmsProgressSnapshot } from './LmsProgressSnapshot';
import { AuthAvatar } from './AuthAvatar';
import { hasClientPermission, type AppView, type AuthUser } from '../types';

interface LearnerProfileViewProps {
  user: AuthUser;
  learnerId: number;
  initialTab?: string;
  onNavigate: (view: AppView, entityId?: number) => void;
  onToast: (type: 'success' | 'error' | 'info', text: string) => void;
}

const TABS = [
  ['overview', 'Overview'],
  ['personal', 'Personal Info'],
  ['sessions', 'Session History'],
  ['topics', 'Topics Covered & Pending'],
  ['missed', 'Missed Topics'],
  ['remarks', 'Remarks & Documents'],
] as const;

export function LearnerProfileView({ user, learnerId, initialTab, onNavigate, onToast }: LearnerProfileViewProps) {
  const [tab, setTab] = useState(initialTab || 'overview');
  const [data, setData] = useState<Record<string, unknown> | null>(null);
  const [loading, setLoading] = useState(true);
  const [remarkText, setRemarkText] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);

  const [editingInfo, setEditingInfo] = useState(false);
  const [infoForm, setInfoForm] = useState({
    fullName: '',
    phone: '',
    altPhone: '',
    dob: '',
    address: '',
    preferredLanguage: 'English',
    trainingMode: 'Online',
  });

  function loadProfile() {
    setLoading(true);
    apiFetch<Record<string, unknown>>(`/api/learners/${learnerId}`)
      .then((res) => {
        setData(res);
        const l = res.learner as Record<string, unknown>;
        setInfoForm({
          fullName: String(l.full_name || ''),
          phone: String(l.phone || ''),
          altPhone: String(l.alt_phone || ''),
          dob: String(l.dob || ''),
          address: String(l.address || ''),
          preferredLanguage: String(l.preferred_language || 'English'),
          trainingMode: String(l.training_mode || 'Online'),
        });
      })
      .catch((err) => onToast('error', err.message))
      .finally(() => setLoading(false));
  }

  useEffect(() => {
    loadProfile();
  }, [learnerId]);

  useEffect(() => {
    if (!initialTab) return;
    if (initialTab === 'attendance') setTab('sessions');
    else if (initialTab === 'progress') setTab('topics');
    else setTab(initialTab);
  }, [initialTab]);

  if (loading && !data) {
    return <div className="p-8 bg-white border border-slate-200 rounded-xl animate-pulse h-64" />;
  }
  if (!data) return null;

  const l = data.learner as Record<string, unknown>;
  const m = data.metrics as Record<string, unknown>;
  const sessionHistory = (data.sessionHistory || []) as Array<Record<string, unknown>>;
  const topicHistory = (data.topicHistory || []) as Array<Record<string, unknown>>;
  const topicsCovered = (data.topicsCovered || []) as Array<Record<string, unknown>>;
  const topicsPending = (data.topicsPending || []) as Array<Record<string, unknown>>;
  const missedTopics = (data.missedTopics || []) as Array<Record<string, unknown>>;
  const remarks = (data.remarks || []) as Array<Record<string, unknown>>;
  const documents = (data.documents || []) as Array<Record<string, unknown>>;
  const batchHistory = (data.batchHistory || []) as Array<Record<string, unknown>>;
  const activityHistory = (data.activityHistory || []) as Array<Record<string, unknown>>;

  const canEvaluate = hasClientPermission(user, 'sessions', 'edit') || ['admin', 'main_trainer', 'co_trainer'].includes(user.role);
  const canEditLearner = hasClientPermission(user, 'learners', 'edit');

  async function savePersonalInfo(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch(`/api/learners/${learnerId}`, {
        method: 'PATCH',
        body: JSON.stringify(infoForm),
      });
      setEditingInfo(false);
      loadProfile();
      onToast('success', 'Learner details updated.');
    } catch (err: unknown) {
      onToast('error', err instanceof Error ? err.message : 'Update failed');
    }
  }

  async function updateTopicProgress(topicId: number, status: string, practicalStatus: string) {
    try {
      await apiFetch('/api/progress', {
        method: 'PATCH',
        body: JSON.stringify({
          learnerId,
          batchId: l.current_batch_id,
          topicId,
          status,
          practicalStatus,
        }),
      });
      onToast('success', 'Topic progress updated.');
      loadProfile();
    } catch (err: unknown) {
      onToast('error', err instanceof Error ? err.message : 'Update failed');
    }
  }

  async function addRemark() {
    if (!remarkText.trim()) return;
    try {
      await apiFetch(`/api/learners/${learnerId}/remarks`, {
        method: 'POST',
        body: JSON.stringify({ remarkText }),
      });
      setRemarkText('');
      loadProfile();
      onToast('success', 'Remark added.');
    } catch (err: unknown) {
      onToast('error', err instanceof Error ? err.message : 'Failed to add remark');
    }
  }

  async function handleDocUpload(file: File | undefined) {
    if (!file) return;
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('docType', 'Learner Document');
      await apiFetch(`/api/learners/${learnerId}/documents`, { method: 'POST', body: fd });
      onToast('success', 'Document uploaded.');
      loadProfile();
    } catch (err: unknown) {
      onToast('error', err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploading(false);
    }
  }

  async function handlePhotoUpload(file: File | undefined) {
    if (!file) return;
    setUploadingPhoto(true);
    try {
      const fd = new FormData();
      fd.append('photo', file);
      await apiFetch(`/api/learners/${learnerId}/photo`, { method: 'POST', body: fd });
      onToast('success', 'Profile photo updated.');
      loadProfile();
    } catch (err: unknown) {
      onToast('error', err instanceof Error ? err.message : 'Photo upload failed');
    } finally {
      setUploadingPhoto(false);
    }
  }

  return (
    <div className="space-y-5">
      {user.role !== 'student' && (
        <button
          type="button"
          onClick={() => onNavigate('learners')}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to Learners
        </button>
      )}

      {/* Profile Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-start sm:items-center gap-4">
          <div className="relative shrink-0">
            <AuthAvatar photo={String(l.profile_photo || '')} name={String(l.full_name)} size="lg" shape="rounded" />
            {canEditLearner && (
              <label
                title="Upload profile photo"
                className="absolute -bottom-1.5 -right-1.5 w-6 h-6 rounded-full bg-white border border-slate-200 shadow-sm flex items-center justify-center text-slate-600 hover:text-orange-600 cursor-pointer"
              >
                <Camera className="w-3.5 h-3.5" />
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  disabled={uploadingPhoto}
                  onChange={(e) => handlePhotoUpload(e.target.files?.[0])}
                />
              </label>
            )}
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-display text-xl font-bold text-slate-900">{String(l.full_name)}</h1>
              <span className="font-mono text-xs text-slate-500">{String(l.student_id)}</span>
            </div>
            <div className="text-sm text-slate-600 mt-0.5">
              {String(l.course_name)} · {String(l.batch_name || 'Unassigned')} · {String(l.training_mode || 'Online')}
            </div>
            <div className="text-xs text-slate-500 mt-1">
              Trainer: <span className="font-medium text-slate-700">{String(l.main_trainer_name || 'Unassigned')}</span>
              {l.co_trainer_name ? ` · Co-Trainer: ${String(l.co_trainer_name)}` : ''}
              {' · Status: '}
              <span className={`font-semibold ${l.enrollment_status === 'Inactive' ? 'text-red-600' : 'text-emerald-700'}`}>
                {String(l.enrollment_status)}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-6 text-right">
          <div>
            <div className="text-xs text-slate-500">Attendance</div>
            <div className={`font-display text-xl font-bold tabular-nums ${Number(m.attendancePct) < 75 ? 'text-red-600' : 'text-slate-900'}`}>
              {String(m.attendancePct)}%
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500">Learning Progress</div>
            <div className="font-display text-xl font-bold text-blue-600 tabular-nums">{String(m.courseProgressPct)}%</div>
          </div>
        </div>
      </div>

      {/* Focused Tabs */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="flex overflow-x-auto border-b border-slate-200 px-3 gap-1">
          {TABS.map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`px-3 py-3 text-xs font-medium whitespace-nowrap border-b-2 transition-colors cursor-pointer ${
                tab === id
                  ? 'border-orange-600 text-orange-600 font-semibold'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="p-6">
          {tab === 'overview' && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <MiniStat label="Total Sessions" value={String(m.totalSessions)} />
                <MiniStat label="Attended" value={String(m.attendedSessions)} />
                <MiniStat label="Absent" value={String(m.absentSessions)} />
                <MiniStat label="Attendance %" value={`${m.attendancePct}%`} />
                <MiniStat label="Topics Covered" value={String(topicsCovered.length)} />
                <MiniStat label="Topics Pending" value={String(topicsPending.length)} />
                <MiniStat label="Missed Topics" value={String(missedTopics.length)} />
                <MiniStat label="Course Progress" value={`${m.courseProgressPct}%`} />
              </div>

              <LmsProgressSnapshot key={learnerId} learnerId={learnerId} />
              <div className="pt-4 border-t border-slate-100">
                <div className="flex items-center justify-between text-xs font-medium text-slate-700 mb-2">
                  <span>Syllabus Completion</span>
                  <span className="font-mono tabular-nums">
                    {String(m.topicsCompleted)} / {String(m.topicsTotal)} topics completed ({String(m.courseProgressPct)}%)
                  </span>
                </div>
                <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
                  <div className="h-full bg-blue-600 rounded-full transition-all" style={{ width: `${Number(m.courseProgressPct || 0)}%` }} />
                </div>
              </div>

              <div className="pt-4 border-t border-slate-100 grid grid-cols-1 md:grid-cols-2 gap-6">
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-3">Batch & Trainer Allocation</h3>
                  <dl className="grid grid-cols-2 gap-3 text-xs">
                    <InfoPair label="Current Course" value={String(l.course_name)} />
                    <InfoPair label="Current Batch" value={String(l.batch_name || 'Unassigned')} />
                    <InfoPair label="Schedule" value={`${l.class_days || '—'} · ${l.start_time || ''}-${l.end_time || ''}`} />
                    <InfoPair label="Main Trainer" value={String(l.main_trainer_name || '—')} />
                    <InfoPair label="Co-Trainer" value={String(l.co_trainer_name || '—')} />
                    <InfoPair label="Mentor" value={String(l.mentor_name || '—')} />
                  </dl>
                </div>
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-3">Batch History</h3>
                  <div className="divide-y divide-slate-100 text-xs">
                    {batchHistory.length === 0 ? (
                      <p className="text-slate-500">No batch allocations yet.</p>
                    ) : (
                      batchHistory.map((bh) => (
                        <div key={String(bh.id)} className="py-2 flex items-center justify-between gap-2">
                          <div>
                            <div className="font-medium text-slate-900">{String(bh.batch_name)}</div>
                            <div className="text-slate-500">{String(bh.status_in_batch)} · {String(bh.transfer_reason || 'Active allocation')}</div>
                          </div>
                          <span className="font-mono text-slate-500">{String(bh.assigned_at).slice(0, 10)}</span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {tab === 'personal' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">Personal & Training Details</h3>
                {canEditLearner && !editingInfo && (
                  <button
                    type="button"
                    onClick={() => setEditingInfo(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    Edit Info
                  </button>
                )}
              </div>

              {editingInfo ? (
                <form onSubmit={savePersonalInfo} className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Full Name</label>
                    <input value={infoForm.fullName} onChange={(e) => setInfoForm({ ...infoForm, fullName: e.target.value })} className="w-full border border-slate-200 rounded-lg px-3 py-2" />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Phone</label>
                    <input value={infoForm.phone} onChange={(e) => setInfoForm({ ...infoForm, phone: e.target.value })} className="w-full border border-slate-200 rounded-lg px-3 py-2" />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Alternative Phone</label>
                    <input value={infoForm.altPhone} onChange={(e) => setInfoForm({ ...infoForm, altPhone: e.target.value })} className="w-full border border-slate-200 rounded-lg px-3 py-2" />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Date of Birth</label>
                    <input type="date" value={infoForm.dob} onChange={(e) => setInfoForm({ ...infoForm, dob: e.target.value })} className="w-full border border-slate-200 rounded-lg px-3 py-2" />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Preferred Language</label>
                    <select value={infoForm.preferredLanguage} onChange={(e) => setInfoForm({ ...infoForm, preferredLanguage: e.target.value })} className="w-full border border-slate-200 rounded-lg px-3 py-2 bg-white">
                      {['English', 'Telugu', 'Hindi', 'Tamil'].map((lang) => <option key={lang} value={lang}>{lang}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Mode</label>
                    <select value={infoForm.trainingMode} onChange={(e) => setInfoForm({ ...infoForm, trainingMode: e.target.value })} className="w-full border border-slate-200 rounded-lg px-3 py-2 bg-white">
                      {['Online', 'Offline', 'Hybrid'].map((mode) => <option key={mode} value={mode}>{mode}</option>)}
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block font-medium text-slate-700 mb-1">Address</label>
                    <input value={infoForm.address} onChange={(e) => setInfoForm({ ...infoForm, address: e.target.value })} className="w-full border border-slate-200 rounded-lg px-3 py-2" />
                  </div>
                  <div className="sm:col-span-2 flex justify-end gap-2">
                    <button type="button" onClick={() => setEditingInfo(false)} className="inline-flex items-center gap-1 px-3 py-1.5 border border-slate-200 rounded-lg cursor-pointer">
                      <X className="w-3.5 h-3.5" /> Cancel
                    </button>
                    <button type="submit" className="inline-flex items-center gap-1 px-3.5 py-1.5 bg-orange-600 text-white font-semibold rounded-lg cursor-pointer">
                      <Save className="w-3.5 h-3.5" /> Save Changes
                    </button>
                  </div>
                </form>
              ) : (
                <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5 text-sm">
                  <InfoPair label="Full Name" value={String(l.full_name)} />
                  <InfoPair label="Learner ID" value={String(l.student_id)} mono />
                  <InfoPair label="Email" value={String(l.email)} />
                  <InfoPair label="Phone" value={String(l.phone)} mono />
                  <InfoPair label="Alternative Phone" value={String(l.alt_phone || '—')} mono />
                  <InfoPair label="Date of Birth" value={String(l.dob || '—')} />
                  <InfoPair label="Training Mode" value={String(l.training_mode || 'Online')} />
                  <InfoPair label="Preferred Language" value={String(l.preferred_language)} />
                  <InfoPair label="Address" value={String(l.address || '—')} />
                </dl>
              )}
            </div>
          )}

          {tab === 'sessions' && (
            <>
              <div className="hidden md:block max-h-[60vh] overflow-auto border border-slate-200 rounded-lg">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 sticky top-0 z-10">
                    <tr>
                      <th className="px-3 py-2.5 font-semibold">Date</th>
                      <th className="px-3 py-2.5 font-semibold">Session</th>
                      <th className="px-3 py-2.5 font-semibold">Batch</th>
                      <th className="px-3 py-2.5 font-semibold">Topics Covered</th>
                      <th className="px-3 py-2.5 font-semibold">Trainer</th>
                      <th className="px-3 py-2.5 font-semibold">Attendance Status</th>
                      <th className="px-3 py-2.5 font-semibold">Remarks</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {sessionHistory.map((sh) => (
                      <tr key={String(sh.id)} className="hover:bg-slate-50">
                        <td className="px-3 py-2.5 font-mono tabular-nums whitespace-nowrap">{String(sh.session_date)}</td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => onNavigate('session-detail', Number(sh.id))}
                            className="font-mono text-blue-600 hover:underline cursor-pointer"
                          >
                            {String(sh.session_code)}
                          </button>
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">{String(sh.batch_name)}</td>
                        <td className="px-3 py-2.5 max-w-xs truncate">{String(sh.topics_list || sh.session_title)}</td>
                        <td className="px-3 py-2.5 whitespace-nowrap">{String(sh.main_trainer_name)}</td>
                        <td className={`px-3 py-2.5 font-semibold whitespace-nowrap ${sh.attendance_status === 'Absent' ? 'text-red-600' : sh.attendance_status === 'Late' ? 'text-amber-700' : sh.attendance_status === 'Excused' ? 'text-blue-600' : 'text-emerald-700'}`}>
                          {String(sh.attendance_status)}
                        </td>
                        <td className="px-3 py-2.5 text-slate-600">{String(sh.attendance_remarks || '—')}</td>
                      </tr>
                    ))}
                    {sessionHistory.length === 0 && (
                      <tr><td colSpan={7} className="px-3 py-8 text-center text-slate-500">No session history recorded yet.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>

              <div className="md:hidden divide-y divide-slate-100 border border-slate-200 rounded-lg bg-white">
                {sessionHistory.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500">No session history recorded yet.</div>
                ) : (
                  sessionHistory.map((sh) => (
                    <div key={String(sh.id)} className="p-3.5 space-y-1.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => onNavigate('session-detail', Number(sh.id))}
                          className="font-mono font-semibold text-blue-600 hover:underline cursor-pointer"
                        >
                          {String(sh.session_code)} · {String(sh.session_date)}
                        </button>
                        <span className={`font-semibold ${sh.attendance_status === 'Absent' ? 'text-red-600' : sh.attendance_status === 'Late' ? 'text-amber-700' : sh.attendance_status === 'Excused' ? 'text-blue-600' : 'text-emerald-700'}`}>
                          {String(sh.attendance_status)}
                        </span>
                      </div>
                      <div className="text-slate-700 font-medium">{String(sh.topics_list || sh.session_title)}</div>
                      <div className="text-slate-500">{String(sh.batch_name)} · Trainer: {String(sh.main_trainer_name)}</div>
                      {Boolean(sh.attendance_remarks) && <div className="text-slate-600 italic">{String(sh.attendance_remarks)}</div>}
                    </div>
                  ))
                )}
              </div>
            </>
          )}

          {tab === 'topics' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600">
                <span>Covered in class / completed: <strong className="text-slate-900 tabular-nums">{topicsCovered.length}</strong></span>
                <span>Pending: <strong className="text-slate-900 tabular-nums">{topicsPending.length}</strong></span>
              </div>
              <div className="hidden md:block max-h-[60vh] overflow-auto border border-slate-200 rounded-lg">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 sticky top-0 z-10">
                    <tr>
                      <th className="px-3 py-2.5 font-semibold">Topic</th>
                      <th className="px-3 py-2.5 font-semibold">Module</th>
                      <th className="px-3 py-2.5 font-semibold">First Taught</th>
                      <th className="px-3 py-2.5 font-semibold text-right">Sessions</th>
                      <th className="px-3 py-2.5 font-semibold">Progress Status</th>
                      <th className="px-3 py-2.5 font-semibold">Practical Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {topicHistory.map((th) => (
                      <tr key={String(th.topic_id)} className="hover:bg-slate-50">
                        <td className="px-3 py-2.5 font-medium text-slate-900">{String(th.topic_name)}</td>
                        <td className="px-3 py-2.5 text-slate-600">{String(th.module_name)}</td>
                        <td className="px-3 py-2.5 font-mono tabular-nums">{String(th.first_taught_date || 'Pending')}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums">{String(th.sessions_taught_count || 0)}</td>
                        <td className="px-3 py-2.5">
                          {canEvaluate ? (
                            <select
                              value={String(th.progress_status || 'Pending')}
                              onChange={(e) => updateTopicProgress(Number(th.topic_id), e.target.value, String(th.practical_status || 'Pending'))}
                              className="border border-slate-200 rounded px-2 py-1 bg-white"
                            >
                              {['Pending', 'Not Started', 'Attended / Not Evaluated', 'In Progress', 'Completed', 'Revision Required', 'Practical Pending', 'Missed Session'].map((st) => (
                                <option key={st} value={st}>{st}</option>
                              ))}
                            </select>
                          ) : (
                            <span>{String(th.progress_status || 'Pending')}</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5">
                          {canEvaluate ? (
                            <select
                              value={String(th.practical_status || 'Pending')}
                              onChange={(e) => updateTopicProgress(Number(th.topic_id), String(th.progress_status || 'In Progress'), e.target.value)}
                              className="border border-slate-200 rounded px-2 py-1 bg-white"
                            >
                              {['Pending', 'In Progress', 'Completed', 'N/A'].map((st) => (
                                <option key={st} value={st}>{st}</option>
                              ))}
                            </select>
                          ) : (
                            <span>{String(th.practical_status || 'Pending')}</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="md:hidden divide-y divide-slate-100 border border-slate-200 rounded-lg bg-white">
                {topicHistory.map((th) => (
                  <div key={String(th.topic_id)} className="p-3.5 space-y-2 text-xs">
                    <div className="font-semibold text-slate-900">{String(th.topic_name)}</div>
                    <div className="text-slate-500">{String(th.module_name)} · Taught: {String(th.first_taught_date || 'Pending')}</div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <span className="block text-[11px] text-slate-500 mb-1">Progress</span>
                        {canEvaluate ? (
                          <select
                            value={String(th.progress_status || 'Pending')}
                            onChange={(e) => updateTopicProgress(Number(th.topic_id), e.target.value, String(th.practical_status || 'Pending'))}
                            className="w-full border border-slate-200 rounded px-2 py-1.5 bg-white"
                          >
                            {['Pending', 'Not Started', 'Attended / Not Evaluated', 'In Progress', 'Completed', 'Revision Required', 'Practical Pending', 'Missed Session'].map((st) => (
                              <option key={st} value={st}>{st}</option>
                            ))}
                          </select>
                        ) : (
                          <span className="font-medium text-slate-800">{String(th.progress_status || 'Pending')}</span>
                        )}
                      </div>
                      <div>
                        <span className="block text-[11px] text-slate-500 mb-1">Practical</span>
                        {canEvaluate ? (
                          <select
                            value={String(th.practical_status || 'Pending')}
                            onChange={(e) => updateTopicProgress(Number(th.topic_id), String(th.progress_status || 'In Progress'), e.target.value)}
                            className="w-full border border-slate-200 rounded px-2 py-1.5 bg-white"
                          >
                            {['Pending', 'In Progress', 'Completed', 'N/A'].map((st) => (
                              <option key={st} value={st}>{st}</option>
                            ))}
                          </select>
                        ) : (
                          <span className="font-medium text-slate-800">{String(th.practical_status || 'Pending')}</span>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === 'missed' && (
            <div className="space-y-3">
              {missedTopics.length === 0 ? (
                <p className="text-sm text-slate-500">No missed topics logged for this learner.</p>
              ) : (
                missedTopics.map((mt) => (
                  <div key={String(mt.id)} className="border border-slate-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div>
                      <div className="font-semibold text-slate-900">{String(mt.topic_name)} ({String(mt.topic_code)})</div>
                      <div className="text-slate-500 mt-0.5">
                        Missed on {String(mt.session_date)} ({String(mt.missed_reason)}) · Trainer: {String(mt.trainer_name)}
                      </div>
                      {Boolean(mt.remarks) && <div className="text-slate-600 mt-1">{String(mt.remarks)}</div>}
                    </div>
                    <div className="font-semibold text-amber-700">{String(mt.revision_status)}</div>
                  </div>
                ))
              )}
            </div>
          )}

          {tab === 'remarks' && (
            <div className="space-y-6">
              {canEditLearner && (
                <div className="flex gap-2">
                  <input
                    value={remarkText}
                    onChange={(e) => setRemarkText(e.target.value)}
                    placeholder="Add a training note or follow-up remark..."
                    className="flex-1 text-sm border border-slate-200 rounded-lg px-3 py-2"
                  />
                  <button type="button" onClick={addRemark} className="px-4 py-2 text-xs font-semibold bg-orange-600 text-white rounded-lg cursor-pointer">
                    Add Remark
                  </button>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-3">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">Trainer Remarks</h3>
                  {remarks.length === 0 ? (
                    <p className="text-xs text-slate-500">No remarks recorded yet.</p>
                  ) : (
                    remarks.map((rk) => (
                      <div key={String(rk.id)} className="border border-slate-200 rounded-lg p-3 text-xs">
                        <div className="font-semibold text-slate-900">{String(rk.author_name)} ({String(rk.author_role)}) · {String(rk.created_at).slice(0, 10)}</div>
                        <div className="text-slate-700 mt-1">{String(rk.remark_text)}</div>
                      </div>
                    ))
                  )}
                </div>

                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">Documents</h3>
                    {canEditLearner && (
                      <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-lg cursor-pointer hover:bg-slate-50">
                        <Upload className="w-3.5 h-3.5" />
                        <span>{uploading ? 'Uploading...' : 'Upload'}</span>
                        <input type="file" className="hidden" onChange={(e) => handleDocUpload(e.target.files?.[0])} />
                      </label>
                    )}
                  </div>
                  {documents.length === 0 ? (
                    <p className="text-xs text-slate-500">No documents uploaded yet.</p>
                  ) : (
                    <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg px-3 text-xs">
                      {documents.map((doc) => (
                        <div key={String(doc.id)} className="py-2.5 flex items-center justify-between">
                          <span className="font-medium text-slate-900">{String(doc.file_name)}</span>
                          <button
                            type="button"
                            onClick={() =>
                              downloadAuthenticatedFile(
                                `/api/learners/${learnerId}/documents/${String(doc.id)}/download`,
                                String(doc.file_name)
                              ).catch((err) => onToast('error', err instanceof Error ? err.message : 'Download failed'))
                            }
                            className="text-blue-600 hover:underline cursor-pointer"
                          >
                            Download
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {activityHistory.length > 0 && (
                <div className="pt-4 border-t border-slate-100">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">Recent Activity</h3>
                  <div className="divide-y divide-slate-100 text-xs">
                    {activityHistory.slice(0, 8).map((al) => (
                      <div key={String(al.id)} className="py-2 flex items-center justify-between">
                        <span className="text-slate-800">{String(al.action)} · {String(al.actor_name || 'System')}</span>
                        <span className="font-mono text-slate-500">{String(al.created_at)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="border border-slate-200 rounded-lg p-3">
      <div className="text-xs text-slate-500">{label}</div>
      <div className="font-display text-lg font-bold text-slate-900 tabular-nums mt-0.5">{value}</div>
    </div>
  );
}

function InfoPair({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div>
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className={`mt-0.5 font-medium text-slate-900 ${mono ? 'font-mono' : ''}`}>{value}</dd>
    </div>
  );
}
