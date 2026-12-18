import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CalendarCheck,
  CheckCircle2,
  ClipboardCheck,
  History,
  Plus,
  Save,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { PaginationBar } from './PaginationBar';
import { hasClientPermission, type AppView, type AuthUser } from '../types';

interface SessionsAttendanceViewProps {
  user: AuthUser;
  mode: 'sessions' | 'attendance';
  selectedSessionId?: number | null;
  onNavigate: (view: AppView, entityId?: number) => void;
  onToast: (type: 'success' | 'error' | 'info', text: string) => void;
}

type AttendanceMarkStatus = 'Present' | 'Absent' | 'Late' | 'Excused' | 'Unmarked';

export function SessionsAttendanceView({
  user,
  mode,
  selectedSessionId,
  onNavigate,
  onToast,
}: SessionsAttendanceViewProps) {
  const [sessions, setSessions] = useState<Array<Record<string, unknown>>>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const pageSize = 15;
  const [loading, setLoading] = useState(true);

  const [batches, setBatches] = useState<Array<{ id: number; batch_name: string; batch_status?: string }>>([]);
  const [quickBatchId, setQuickBatchId] = useState('');
  const [openingToday, setOpeningToday] = useState(false);

  const [filterBatchId, setFilterBatchId] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [createOpen, setCreateOpen] = useState(false);

  const canCreate = hasClientPermission(user, 'sessions', 'create');
  const canTakeAttendance = hasClientPermission(user, 'attendance', 'edit') || canCreate;

  useEffect(() => {
    apiFetch<{ batches: typeof batches }>('/api/batches')
      .then((r) => {
        setBatches(r.batches);
        const preferred = r.batches.find((b) => b.batch_status === 'Active') || r.batches[0];
        if (preferred) setQuickBatchId(String(preferred.id));
      })
      .catch(() => {});
  }, []);

  function loadSessions() {
    setLoading(true);
    const p = new URLSearchParams();
    if (filterBatchId) p.set('batchId', filterBatchId);
    if (filterStatus) p.set('status', filterStatus);
    p.set('page', String(page));
    p.set('pageSize', String(pageSize));
    apiFetch<{ sessions: Array<Record<string, unknown>>; total?: number }>(`/api/sessions?${p.toString()}`)
      .then((res) => {
        setSessions(res.sessions);
        setTotal(res.total ?? res.sessions.length);
      })
      .catch((err) => onToast('error', err.message))
      .finally(() => setLoading(false));
  }

  useEffect(() => {
    loadSessions();
  }, [filterBatchId, filterStatus, page]);

  async function handleOpenTodaySession() {
    if (!quickBatchId) {
      onToast('error', 'Select a batch first.');
      return;
    }
    setOpeningToday(true);
    try {
      const res = await apiFetch<{ sessionId: number; created: boolean }>(
        `/api/batches/${quickBatchId}/today-session`,
        { method: 'POST', body: JSON.stringify({}) }
      );
      onToast('success', res.created ? "Created today's session. Mark attendance below." : "Opened today's session.");
      loadSessions();
      onNavigate('session-detail', res.sessionId);
    } catch (err: unknown) {
      onToast('error', err instanceof Error ? err.message : "Unable to open today's session");
    } finally {
      setOpeningToday(false);
    }
  }

  if (selectedSessionId) {
    return (
      <SessionDetailWorkspace
        user={user}
        sessionId={selectedSessionId}
        onBack={() => onNavigate(mode)}
        onNavigate={onNavigate}
        onToast={onToast}
        onSaved={loadSessions}
      />
    );
  }

  const displayedSessions =
    mode === 'attendance'
      ? [...sessions].sort((a, b) => Number(a.attendance_submitted) - Number(b.attendance_submitted))
      : sessions;

  const pendingAttendanceCount = sessions.filter(
    (s) => Number(s.attendance_submitted) === 0 && s.session_status !== 'Cancelled'
  ).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            {mode === 'attendance' ? 'Attendance' : 'Sessions & Topic Coverage'}
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            {mode === 'attendance'
              ? `Open a session or launch today's class to mark attendance (${pendingAttendanceCount} pending on this page).`
              : 'Select a batch session, record syllabus topics covered, and mark learner attendance in one screen.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {user.role === 'admin' && (
            <button
              type="button"
              onClick={() => onNavigate('trainer-activity')}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-lg whitespace-nowrap cursor-pointer min-h-[36px]"
            >
              <ClipboardCheck className="w-3.5 h-3.5 text-blue-600" />
              Trainer Activity Log
            </button>
          )}
          {canCreate && (
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-white border border-slate-200 hover:bg-slate-50 text-slate-800 rounded-lg whitespace-nowrap cursor-pointer min-h-[36px]"
            >
              <Plus className="w-4 h-4 text-orange-600" />
              New Session
            </button>
          )}
        </div>
      </div>

      {/* 1-Click Today's Attendance Launcher */}
      {canTakeAttendance && batches.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-orange-50 text-orange-600 flex items-center justify-center shrink-0">
              <CalendarCheck className="w-5 h-5" />
            </div>
            <div>
              <div className="text-sm font-semibold text-slate-900">Quick Take Today&apos;s Attendance</div>
              <div className="text-xs text-slate-500">
                Opens or creates today&apos;s class session directly for the selected batch.
              </div>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <select
              value={quickBatchId}
              onChange={(e) => setQuickBatchId(e.target.value)}
              className="text-xs border border-slate-200 rounded-lg px-3 py-2 bg-slate-50 min-w-[200px] min-h-[38px]"
            >
              {batches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.batch_name}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={openingToday || !quickBatchId}
              onClick={handleOpenTodaySession}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold bg-orange-600 hover:bg-orange-700 text-white rounded-lg whitespace-nowrap cursor-pointer min-h-[38px] disabled:opacity-50"
            >
              <CalendarCheck className="w-4 h-4" />
              {openingToday ? 'Opening...' : "Open Today's Session"}
            </button>
          </div>
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <select
            value={filterBatchId}
            onChange={(e) => {
              setFilterBatchId(e.target.value);
              setPage(1);
            }}
            className="text-xs border border-slate-200 rounded-lg px-3 py-2 bg-slate-50"
          >
            <option value="">All Batches</option>
            {batches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.batch_name}
              </option>
            ))}
          </select>
          <select
            value={filterStatus}
            onChange={(e) => {
              setFilterStatus(e.target.value);
              setPage(1);
            }}
            className="text-xs border border-slate-200 rounded-lg px-3 py-2 bg-slate-50"
          >
            <option value="">All Statuses</option>
            {['Scheduled', 'In Progress', 'Completed', 'Cancelled'].map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>

        {/* Desktop Table */}
        <div className="hidden md:block max-h-[65vh] overflow-auto border border-slate-200 rounded-lg">
          <table className="w-full text-xs text-left whitespace-nowrap">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 sticky top-0 z-10">
              <tr>
                <th className="px-3 py-2.5 font-semibold">Date & Time</th>
                <th className="px-3 py-2.5 font-semibold">Session</th>
                <th className="px-3 py-2.5 font-semibold">Batch</th>
                <th className="px-3 py-2.5 font-semibold">Trainer</th>
                <th className="px-3 py-2.5 font-semibold text-right">Topics</th>
                <th className="px-3 py-2.5 font-semibold text-right">Attendance</th>
                <th className="px-3 py-2.5 font-semibold">Status</th>
                <th className="px-3 py-2.5 font-semibold text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {loading ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-slate-400">
                    Loading sessions...
                  </td>
                </tr>
              ) : displayedSessions.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                    No sessions found.
                  </td>
                </tr>
              ) : (
                displayedSessions.map((s) => (
                  <tr key={String(s.id)} className="hover:bg-slate-50">
                    <td className="px-3 py-2.5 font-mono tabular-nums">
                      {String(s.session_date)} · {String(s.start_time)}-{String(s.end_time)}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="font-semibold text-slate-900">{String(s.session_title)}</div>
                      <div className="text-[11px] font-mono text-slate-500">{String(s.session_code)}</div>
                    </td>
                    <td className="px-3 py-2.5 text-slate-700">{String(s.batch_name)}</td>
                    <td className="px-3 py-2.5 text-slate-700">
                      {String(s.main_trainer_name)}
                      {s.co_trainer_name ? <span className="text-slate-400"> · {String(s.co_trainer_name)}</span> : ''}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">{String(s.topics_count)}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                      {Number(s.attendance_submitted) === 1 ? (
                        <span className="text-emerald-700 font-semibold">
                          {String(s.present_count)}P / {String(s.late_count)}L / {String(s.absent_count)}A / {String(s.excused_count ?? 0)}E
                        </span>
                      ) : (
                        <span className="text-amber-700 font-semibold">Pending</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 font-medium text-slate-700">{String(s.session_status)}</td>
                    <td className="px-3 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => onNavigate('session-detail', Number(s.id))}
                        className="text-blue-600 font-semibold hover:underline cursor-pointer"
                      >
                        {mode === 'attendance' ? 'Mark Attendance' : 'Open Session'}
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Mobile Cards */}
        <div className="md:hidden divide-y divide-slate-100 border border-slate-200 rounded-lg bg-white">
          {loading ? (
            <div className="p-4 text-xs text-slate-500">Loading sessions...</div>
          ) : displayedSessions.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">No sessions found.</div>
          ) : (
            displayedSessions.map((s) => (
              <div key={String(s.id)} className="p-4 space-y-2 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-semibold text-sm text-slate-900">{String(s.session_title)}</div>
                    <div className="font-mono text-[11px] text-slate-500 tabular-nums">
                      {String(s.session_code)} · {String(s.session_date)} ({String(s.start_time)}-{String(s.end_time)})
                    </div>
                  </div>
                  <span className="font-medium text-slate-700 shrink-0">{String(s.session_status)}</span>
                </div>
                <div className="text-slate-600">
                  {String(s.batch_name)} · Trainer: {String(s.main_trainer_name)}
                </div>
                <div className="flex items-center justify-between pt-1">
                  <span className="font-mono text-[11px] tabular-nums">
                    {Number(s.attendance_submitted) === 1 ? (
                      <span className="text-emerald-700 font-semibold">
                        {String(s.present_count)}P / {String(s.late_count)}L / {String(s.absent_count)}A / {String(s.excused_count ?? 0)}E
                      </span>
                    ) : (
                      <span className="text-amber-700 font-semibold">Attendance Pending</span>
                    )}
                  </span>
                  <button
                    type="button"
                    onClick={() => onNavigate('session-detail', Number(s.id))}
                    className="px-3 py-1.5 bg-blue-50 text-blue-700 font-semibold rounded-lg cursor-pointer min-h-[34px]"
                  >
                    {mode === 'attendance' ? 'Mark Attendance' : 'Open Session'}
                  </button>
                </div>
              </div>
            ))
          )}
        </div>

        <PaginationBar
          page={page}
          pageSize={pageSize}
          total={total}
          currentCount={sessions.length}
          label="sessions"
          onPageChange={setPage}
        />
      </div>

      {createOpen && (
        <CreateSessionModal
          batches={batches}
          onClose={() => setCreateOpen(false)}
          onCreated={(newId) => {
            setCreateOpen(false);
            loadSessions();
            onToast('success', 'Session created.');
            onNavigate('session-detail', newId);
          }}
          onError={(msg) => onToast('error', msg)}
        />
      )}
    </div>
  );
}

function CreateSessionModal({
  batches,
  onClose,
  onCreated,
  onError,
}: {
  batches: Array<{ id: number; batch_name: string }>;
  onClose: () => void;
  onCreated: (id: number) => void;
  onError: (msg: string) => void;
}) {
  const [form, setForm] = useState({
    batchId: String(batches[0]?.id || ''),
    sessionTitle: '',
    sessionDate: new Date().toISOString().slice(0, 10),
    startTime: '19:00',
    endTime: '21:00',
    sessionNotes: '',
  });
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await apiFetch<{ id: number }>('/api/sessions', { method: 'POST', body: JSON.stringify(form) });
      onCreated(res.id);
    } catch (err: unknown) {
      onError(err instanceof Error ? err.message : 'Unable to create session');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="font-display text-lg font-bold text-slate-900">Create Class Session</h3>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>
        <form onSubmit={submit} className="space-y-3 text-xs">
          <div>
            <label className="block font-medium text-slate-700 mb-1">Batch *</label>
            <select
              required
              value={form.batchId}
              onChange={(e) => setForm({ ...form, batchId: e.target.value })}
              className="w-full border border-slate-200 rounded-lg px-3 py-2 bg-white"
            >
              {batches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.batch_name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Session Title *</label>
            <input
              required
              value={form.sessionTitle}
              onChange={(e) => setForm({ ...form, sessionTitle: e.target.value })}
              placeholder="e.g. Linux Permissions & Process Lab"
              className="w-full border border-slate-200 rounded-lg px-3 py-2"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Date</label>
              <input
                type="date"
                value={form.sessionDate}
                onChange={(e) => setForm({ ...form, sessionDate: e.target.value })}
                className="w-full border border-slate-200 rounded-lg px-2.5 py-2"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Start</label>
              <input
                type="time"
                value={form.startTime}
                onChange={(e) => setForm({ ...form, startTime: e.target.value })}
                className="w-full border border-slate-200 rounded-lg px-2.5 py-2"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">End</label>
              <input
                type="time"
                value={form.endTime}
                onChange={(e) => setForm({ ...form, endTime: e.target.value })}
                className="w-full border border-slate-200 rounded-lg px-2.5 py-2"
              />
            </div>
          </div>
          <textarea
            rows={2}
            value={form.sessionNotes}
            onChange={(e) => setForm({ ...form, sessionNotes: e.target.value })}
            placeholder="Session agenda / notes"
            className="w-full border border-slate-200 rounded-lg p-2.5"
          />
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={onClose} className="px-3.5 py-2 border border-slate-200 rounded-lg cursor-pointer">
              Cancel
            </button>
            <button type="submit" disabled={busy} className="px-4 py-2 font-semibold bg-orange-600 text-white rounded-lg cursor-pointer">
              {busy ? 'Creating...' : 'Create & Open Session'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

const STATUS_BUTTONS: Array<{
  value: 'Present' | 'Absent' | 'Late' | 'Excused';
  activeClass: string;
}> = [
  { value: 'Present', activeClass: 'bg-emerald-600 text-white border-emerald-600' },
  { value: 'Absent', activeClass: 'bg-red-600 text-white border-red-600' },
  { value: 'Late', activeClass: 'bg-amber-500 text-white border-amber-500' },
  { value: 'Excused', activeClass: 'bg-blue-600 text-white border-blue-600' },
];

function parseAuditJson(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'string') return {};
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function SessionDetailWorkspace({
  user,
  sessionId,
  onBack,
  onNavigate,
  onToast,
  onSaved,
}: {
  user: AuthUser;
  sessionId: number;
  onBack: () => void;
  onNavigate: (view: AppView, entityId?: number) => void;
  onToast: (type: 'success' | 'error' | 'info', text: string) => void;
  onSaved: () => void;
}) {
  const [data, setData] = useState<Record<string, unknown> | null>(null);
  const [sessionTitle, setSessionTitle] = useState('');
  const [sessionStatus, setSessionStatus] = useState('Scheduled');
  const [sessionNotes, setSessionNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [highlightUnmarked, setHighlightUnmarked] = useState(false);

  const [summaryCard, setSummaryCard] = useState<{
    topicsCovered: number;
    presentCount: number;
    absentCount: number;
    lateCount: number;
    excusedCount: number;
  } | null>(null);

  const [selectedTopics, setSelectedTopics] = useState<
    Record<
      number,
      {
        checked: boolean;
        coverageStatus: string;
        taughtByRole: 'main_trainer' | 'co_trainer';
        remarks: string;
      }
    >
  >({});

  const [attendanceRows, setAttendanceRows] = useState<
    Array<{
      learner_id: number;
      student_id: string;
      full_name: string;
      status: AttendanceMarkStatus;
      remarks: string;
      missedTopicIds: number[];
    }>
  >([]);

  function load() {
    apiFetch<Record<string, unknown>>(`/api/sessions/${sessionId}`)
      .then((res) => {
        setData(res);
        const s = res.session as Record<string, unknown>;
        setSessionTitle(String(s.session_title || ''));
        setSessionStatus(String(s.session_status || 'Scheduled'));
        setSessionNotes(String(s.session_notes || ''));
        setHighlightUnmarked(false);

        const covered = (res.coveredTopics || []) as Array<Record<string, unknown>>;
        const tMap: typeof selectedTopics = {};
        for (const c of covered) {
          tMap[Number(c.topic_id)] = {
            checked: true,
            coverageStatus: String(c.coverage_status),
            taughtByRole: c.taught_by_role === 'co_trainer' ? 'co_trainer' : 'main_trainer',
            remarks: String(c.remarks || ''),
          };
        }
        setSelectedTopics(tMap);

        const roster = (res.roster || []) as Array<Record<string, unknown>>;
        setAttendanceRows(
          roster.map((r) => ({
            learner_id: Number(r.learner_id),
            student_id: String(r.student_id),
            full_name: String(r.full_name),
            status: (r.status as AttendanceMarkStatus) || 'Unmarked',
            remarks: String(r.remarks || ''),
            missedTopicIds: [],
          }))
        );
      })
      .catch((err) => onToast('error', err.message));
  }

  useEffect(() => {
    load();
  }, [sessionId]);

  if (!data) return <div className="p-8 bg-white border border-slate-200 rounded-xl animate-pulse h-64" />;

  const s = data.session as Record<string, unknown>;
  const syllabusTopics = (data.syllabusTopics || []) as Array<Record<string, unknown>>;
  const attendanceAudit = (data.attendanceAudit || []) as Array<Record<string, unknown>>;
  const canEditSession = hasClientPermission(user, 'sessions', 'edit');
  const canEditAttendance = hasClientPermission(user, 'attendance', 'edit');

  const activeCoveredIds = Object.entries(selectedTopics)
    .filter(([, v]) => v.checked)
    .map(([k]) => Number(k));

  const presentCnt = attendanceRows.filter((r) => r.status === 'Present').length;
  const absentCnt = attendanceRows.filter((r) => r.status === 'Absent').length;
  const lateCnt = attendanceRows.filter((r) => r.status === 'Late').length;
  const excusedCnt = attendanceRows.filter((r) => r.status === 'Excused').length;
  const unmarkedRows = attendanceRows.filter((r) => r.status === 'Unmarked');
  const unmarkedCnt = unmarkedRows.length;

  function buildTopicsPayload() {
    return Object.entries(selectedTopics)
      .filter(([, v]) => v.checked)
      .map(([topicId, v]) => ({
        topicId: Number(topicId),
        coverageStatus: v.coverageStatus,
        taughtByRole: user.role === 'co_trainer' ? 'co_trainer' : v.taughtByRole,
        taughtByTrainerId:
          user.role === 'co_trainer' && user.trainerId
            ? user.trainerId
            : v.taughtByRole === 'co_trainer'
              ? s.co_trainer_id || s.main_trainer_id
              : s.main_trainer_id,
        theoryCompleted: true,
        practicalCompleted: v.coverageStatus === 'Completed',
        remarks: v.remarks,
      }));
  }

  async function handleSaveComplete(submitFinal: boolean) {
    if (submitFinal && unmarkedCnt > 0) {
      setHighlightUnmarked(true);
      onToast(
        'error',
        `Please mark attendance for all learners before saving (${unmarkedCnt} unmarked, starting with ${unmarkedRows[0].full_name}).`
      );
      return;
    }

    setSaving(true);
    try {
      const res = await apiFetch<{
        saved: number;
        missedIdentified: number;
        summary?: {
          topicsCovered: number;
          presentCount: number;
          absentCount: number;
          lateCount: number;
          excusedCount: number;
        };
      }>(`/api/sessions/${sessionId}/save-complete`, {
        method: 'POST',
        body: JSON.stringify({
          sessionTitle: canEditSession ? sessionTitle : undefined,
          sessionStatus: canEditSession ? sessionStatus : undefined,
          sessionNotes: canEditSession ? sessionNotes : undefined,
          topics: canEditSession ? buildTopicsPayload() : undefined,
          attendanceRows: attendanceRows.map((r) => ({
            learnerId: r.learner_id,
            status: r.status,
            checkInTime: String(s.start_time || ''),
            checkOutTime: String(s.end_time || ''),
            remarks: r.remarks,
            missedTopicIds: r.missedTopicIds,
          })),
          submitFinal,
        }),
      });

      if (res.summary) setSummaryCard(res.summary);
      onToast(
        'success',
        submitFinal
          ? `Session & attendance saved (${res.saved} learner(s) marked${res.missedIdentified ? `, ${res.missedIdentified} missed topic log(s)` : ''}).`
          : 'Draft saved.'
      );
      load();
      onSaved();
    } catch (err: unknown) {
      onToast('error', err instanceof Error ? err.message : 'Unable to save session and attendance');
    } finally {
      setSaving(false);
    }
  }

  function setLearnerStatus(learnerId: number, status: 'Present' | 'Absent' | 'Late' | 'Excused') {
    setAttendanceRows((prev) => prev.map((row) => (row.learner_id === learnerId ? { ...row, status } : row)));
  }

  return (
    <div className="space-y-5">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
      >
        <ArrowLeft className="w-3.5 h-3.5" />
        Back to Sessions
      </button>

      {/* Session Header + Primary Save Action */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="text-xs font-mono text-slate-500 tabular-nums">
            {String(s.session_code)} · {String(s.batch_name)} · {String(s.session_date)} ({String(s.start_time)}–{String(s.end_time)})
          </div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 mt-0.5">{String(s.session_title)}</h1>
          <div className="text-xs text-slate-600 mt-1">
            Main Trainer: <span className="font-medium text-slate-800">{String(s.main_trainer_name)}</span>
            {s.co_trainer_name ? ` · Co-Trainer: ${String(s.co_trainer_name)}` : ''}
            {' · Status: '}
            <span className="font-semibold text-blue-700">{String(s.session_status)}</span>
            {' · Attendance: '}
            <span className={`font-semibold ${Number(s.attendance_submitted) === 1 ? 'text-emerald-700' : 'text-amber-700'}`}>
              {Number(s.attendance_submitted) === 1 ? 'Submitted' : 'Pending'}
            </span>
          </div>
        </div>

        {(canEditAttendance || canEditSession) && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={saving}
              onClick={() => handleSaveComplete(false)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-white border border-slate-200 hover:bg-slate-50 text-slate-800 rounded-lg cursor-pointer min-h-[38px]"
            >
              <Save className="w-3.5 h-3.5" />
              Save Draft
            </button>
            {canEditAttendance && (
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSaveComplete(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-orange-600 hover:bg-orange-700 text-white rounded-lg cursor-pointer min-h-[38px] disabled:opacity-50"
              >
                <CheckCircle2 className="w-4 h-4" />
                {saving ? 'Saving...' : 'SAVE SESSION & ATTENDANCE'}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Live Attendance Counts Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-3 sm:grid-cols-6 gap-3 text-xs">
        <div>
          <div className="text-slate-500">Total Learners</div>
          <div className="text-lg font-bold text-slate-900 tabular-nums">{attendanceRows.length}</div>
        </div>
        <div>
          <div className="text-slate-500">Present</div>
          <div className="text-lg font-bold text-emerald-700 tabular-nums">{presentCnt}</div>
        </div>
        <div>
          <div className="text-slate-500">Absent</div>
          <div className="text-lg font-bold text-red-600 tabular-nums">{absentCnt}</div>
        </div>
        <div>
          <div className="text-slate-500">Late</div>
          <div className="text-lg font-bold text-amber-600 tabular-nums">{lateCnt}</div>
        </div>
        <div>
          <div className="text-slate-500">Excused</div>
          <div className="text-lg font-bold text-blue-600 tabular-nums">{excusedCnt}</div>
        </div>
        <div>
          <div className="text-slate-500">Unmarked</div>
          <div className={`text-lg font-bold tabular-nums ${unmarkedCnt > 0 ? 'text-amber-700' : 'text-slate-400'}`}>
            {unmarkedCnt}
          </div>
        </div>
      </div>

      {summaryCard && Number(s.attendance_submitted) === 1 && (
        <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl px-4 py-3 text-xs text-emerald-900 flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold">
            Last saved summary: {summaryCard.topicsCovered} topic(s) covered · {summaryCard.presentCount} Present · {summaryCard.absentCount} Absent · {summaryCard.lateCount} Late · {summaryCard.excusedCount} Excused
          </span>
        </div>
      )}

      {/* Session Info & Notes */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 grid grid-cols-1 md:grid-cols-12 gap-4 text-xs">
        <div className="md:col-span-4">
          <label className="block font-medium text-slate-700 mb-1">Session Title</label>
          <input
            disabled={!canEditSession}
            value={sessionTitle}
            onChange={(e) => setSessionTitle(e.target.value)}
            className="w-full border border-slate-200 rounded-lg px-3 py-2"
          />
        </div>
        <div className="md:col-span-2">
          <label className="block font-medium text-slate-700 mb-1">Session Status</label>
          <select
            disabled={!canEditSession}
            value={sessionStatus}
            onChange={(e) => setSessionStatus(e.target.value)}
            className="w-full border border-slate-200 rounded-lg px-2.5 py-2 bg-slate-50"
          >
            {['Scheduled', 'In Progress', 'Completed', 'Cancelled'].map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>
        </div>
        <div className="md:col-span-6">
          <label className="block font-medium text-slate-700 mb-1">Session Summary / Notes</label>
          <input
            disabled={!canEditSession}
            value={sessionNotes}
            onChange={(e) => setSessionNotes(e.target.value)}
            placeholder="Summary of topics covered, lab outcomes, or trainer notes..."
            className="w-full border border-slate-200 rounded-lg px-3 py-2"
          />
        </div>
      </div>

      {/* Step 1: Select Topics from Batch Syllabus */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">1. Topics Covered from Batch Syllabus</h2>
            <p className="text-xs text-slate-500">Check topics covered in this session and attribute the responsible trainer.</p>
          </div>
          <span className="text-xs font-mono text-slate-600 tabular-nums">{activeCoveredIds.length} topic(s) selected</span>
        </div>

        <div className="max-h-64 overflow-auto border border-slate-200 rounded-lg">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 sticky top-0 z-10">
              <tr>
                <th className="px-3 py-2 w-14">Covered</th>
                <th className="px-3 py-2">Topic</th>
                <th className="px-3 py-2">Coverage Status</th>
                <th className="px-3 py-2">Delivered By</th>
                <th className="px-3 py-2">Remarks</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {syllabusTopics.map((t) => {
                const tid = Number(t.id);
                const state = selectedTopics[tid] || {
                  checked: false,
                  coverageStatus: 'Completed',
                  taughtByRole: user.role === 'co_trainer' ? 'co_trainer' : 'main_trainer',
                  remarks: '',
                };
                return (
                  <tr key={tid} className={state.checked ? 'bg-blue-50/40' : ''}>
                    <td className="px-3 py-2.5">
                      <input
                        type="checkbox"
                        disabled={!canEditSession}
                        checked={state.checked}
                        onChange={(e) =>
                          setSelectedTopics((prev) => ({
                            ...prev,
                            [tid]: { ...state, checked: e.target.checked },
                          }))
                        }
                        className="w-4 h-4 accent-orange-600 cursor-pointer"
                      />
                    </td>
                    <td className="px-3 py-2.5 min-w-[200px]">
                      <div className="font-medium text-slate-900">{String(t.title)}</div>
                      <div className="text-[11px] text-slate-500">
                        {String(t.module_name)} · {String(t.topic_code)}
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      <select
                        disabled={!canEditSession || !state.checked}
                        value={state.coverageStatus}
                        onChange={(e) =>
                          setSelectedTopics((prev) => ({ ...prev, [tid]: { ...state, coverageStatus: e.target.value } }))
                        }
                        className="border border-slate-200 rounded px-2 py-1 bg-white"
                      >
                        {['Completed', 'Partially Completed', 'Practical Pending', 'Continued Next Session'].map((cs) => (
                          <option key={cs} value={cs}>
                            {cs}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-3 py-2.5">
                      <select
                        disabled={!canEditSession || !state.checked || user.role === 'co_trainer'}
                        value={state.taughtByRole}
                        onChange={(e) =>
                          setSelectedTopics((prev) => ({
                            ...prev,
                            [tid]: { ...state, taughtByRole: e.target.value as 'main_trainer' | 'co_trainer' },
                          }))
                        }
                        className="border border-slate-200 rounded px-2 py-1 bg-white"
                      >
                        <option value="main_trainer">Main ({String(s.main_trainer_name)})</option>
                        {Boolean(s.co_trainer_name) && <option value="co_trainer">Co-Trainer ({String(s.co_trainer_name)})</option>}
                      </select>
                    </td>
                    <td className="px-3 py-2.5">
                      <input
                        disabled={!canEditSession || !state.checked}
                        value={state.remarks}
                        onChange={(e) =>
                          setSelectedTopics((prev) => ({ ...prev, [tid]: { ...state, remarks: e.target.value } }))
                        }
                        placeholder="Topic remark"
                        className="border border-slate-200 rounded px-2 py-1 w-36"
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Step 2: 1-Screen Learner Attendance Roster */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">2. Learner Attendance</h2>
            <p className="text-xs text-slate-500">
              Unmarked learners remain <strong>Unmarked</strong> until explicitly marked. Mark every learner before final save.
            </p>
          </div>

          {canEditAttendance && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setAttendanceRows((rows) => rows.map((r) => ({ ...r, status: 'Present' })));
                  setHighlightUnmarked(false);
                }}
                className="px-3 py-1.5 text-xs font-medium border border-slate-200 rounded-lg hover:bg-emerald-50 hover:text-emerald-700 hover:border-emerald-200 cursor-pointer min-h-[36px]"
              >
                Mark All Present
              </button>
              <button
                type="button"
                onClick={() => {
                  setAttendanceRows((rows) => rows.map((r) => ({ ...r, status: 'Absent' })));
                  setHighlightUnmarked(false);
                }}
                className="px-3 py-1.5 text-xs font-medium border border-slate-200 rounded-lg hover:bg-red-50 hover:text-red-700 hover:border-red-200 cursor-pointer min-h-[36px]"
              >
                Mark All Absent
              </button>
              <button
                type="button"
                onClick={() => setAttendanceRows((rows) => rows.map((r) => ({ ...r, status: 'Unmarked' })))}
                className="px-3 py-1.5 text-xs font-medium border border-slate-200 rounded-lg hover:bg-slate-100 text-slate-700 cursor-pointer min-h-[36px]"
              >
                Clear Attendance
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSaveComplete(false)}
                className="px-3 py-1.5 text-xs font-medium border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer min-h-[36px]"
              >
                Save Draft
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSaveComplete(true)}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold bg-orange-600 hover:bg-orange-700 text-white rounded-lg cursor-pointer min-h-[36px] disabled:opacity-50"
              >
                <CheckCircle2 className="w-4 h-4" />
                SAVE SESSION &amp; ATTENDANCE
              </button>
            </div>
          )}
        </div>

        {highlightUnmarked && unmarkedCnt > 0 && (
          <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-amber-700 shrink-0" />
            <span>
              <strong>{unmarkedCnt} learner(s)</strong> still need an attendance status marked before submitting.
            </span>
          </div>
        )}

        {/* Desktop Scrollable Roster Table */}
        <div className="hidden md:block max-h-[60vh] overflow-auto border border-slate-200 rounded-lg">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 sticky top-0 z-10">
              <tr>
                <th className="px-3 py-2.5 font-semibold">ID</th>
                <th className="px-3 py-2.5 font-semibold">Learner Name</th>
                <th className="px-3 py-2.5 font-semibold">Attendance Status</th>
                <th className="px-3 py-2.5 font-semibold">Remarks</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {attendanceRows.map((r, idx) => {
                const isUnmarked = r.status === 'Unmarked';
                return (
                  <tr
                    key={r.learner_id}
                    className={highlightUnmarked && isUnmarked ? 'bg-amber-50/70' : 'hover:bg-slate-50/60'}
                  >
                    <td className="px-3 py-2.5 font-mono text-slate-600 tabular-nums whitespace-nowrap">{r.student_id}</td>
                    <td className="px-3 py-2.5">
                      <button
                        type="button"
                        onClick={() => onNavigate('learner-profile', r.learner_id)}
                        className="font-semibold text-slate-900 hover:text-blue-600 cursor-pointer text-left"
                      >
                        {r.full_name}
                      </button>
                      {(r.status === 'Absent' || r.status === 'Late') && activeCoveredIds.length > 0 && (
                        <div className="text-[11px] text-amber-700 mt-0.5">
                          Missed topic recovery logged for {activeCoveredIds.length} covered topic(s)
                        </div>
                      )}
                      {isUnmarked && (
                        <div className="text-[11px] text-slate-500 mt-0.5">Unmarked</div>
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="inline-flex flex-wrap gap-1.5" role="group" aria-label={`Attendance for ${r.full_name}`}>
                        {STATUS_BUTTONS.map((btn) => {
                          const active = r.status === btn.value;
                          return (
                            <button
                              key={btn.value}
                              type="button"
                              disabled={!canEditAttendance}
                              onClick={() => setLearnerStatus(r.learner_id, btn.value)}
                              className={`px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors cursor-pointer min-h-[36px] disabled:opacity-50 ${
                                active
                                  ? btn.activeClass
                                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                              }`}
                            >
                              {btn.value}
                            </button>
                          );
                        })}
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      <input
                        disabled={!canEditAttendance}
                        value={r.remarks}
                        onChange={(e) =>
                          setAttendanceRows((prev) =>
                            prev.map((row, i) => (i === idx ? { ...row, remarks: e.target.value } : row))
                          )
                        }
                        placeholder="Optional remark"
                        className="border border-slate-200 rounded-lg px-2.5 py-1.5 w-full min-h-[36px]"
                      />
                    </td>
                  </tr>
                );
              })}
              {attendanceRows.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-slate-500">
                    No active learners enrolled in this batch.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Mobile Touch-Friendly Attendance Cards */}
        <div className="md:hidden divide-y divide-slate-100 border border-slate-200 rounded-lg bg-white">
          {attendanceRows.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">No active learners enrolled in this batch.</div>
          ) : (
            attendanceRows.map((r, idx) => {
              const isUnmarked = r.status === 'Unmarked';
              return (
                <div
                  key={r.learner_id}
                  className={`p-4 space-y-2.5 text-xs ${highlightUnmarked && isUnmarked ? 'bg-amber-50/70' : ''}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <button
                        type="button"
                        onClick={() => onNavigate('learner-profile', r.learner_id)}
                        className="font-semibold text-sm text-slate-900 hover:text-blue-600 text-left cursor-pointer"
                      >
                        {r.full_name}
                      </button>
                      <div className="font-mono text-[11px] text-slate-500">{r.student_id}</div>
                    </div>
                    <span
                      className={`font-semibold text-[11px] ${
                        r.status === 'Present'
                          ? 'text-emerald-700'
                          : r.status === 'Absent'
                            ? 'text-red-600'
                            : r.status === 'Late'
                              ? 'text-amber-700'
                              : r.status === 'Excused'
                                ? 'text-blue-600'
                                : 'text-slate-500'
                      }`}
                    >
                      {r.status}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    {STATUS_BUTTONS.map((btn) => {
                      const active = r.status === btn.value;
                      return (
                        <button
                          key={btn.value}
                          type="button"
                          disabled={!canEditAttendance}
                          onClick={() => setLearnerStatus(r.learner_id, btn.value)}
                          className={`px-3 py-2 rounded-lg border text-xs font-semibold transition-colors cursor-pointer min-h-[40px] disabled:opacity-50 ${
                            active
                              ? btn.activeClass
                              : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          {btn.value}
                        </button>
                      );
                    })}
                  </div>

                  {(r.status === 'Absent' || r.status === 'Late') && activeCoveredIds.length > 0 && (
                    <div className="text-[11px] text-amber-700">
                      Missed topic recovery logged for {activeCoveredIds.length} covered topic(s)
                    </div>
                  )}

                  <input
                    disabled={!canEditAttendance}
                    value={r.remarks}
                    onChange={(e) =>
                      setAttendanceRows((prev) =>
                        prev.map((row, i) => (i === idx ? { ...row, remarks: e.target.value } : row))
                      )
                    }
                    placeholder="Optional remark"
                    className="border border-slate-200 rounded-lg px-2.5 py-2 w-full min-h-[38px]"
                  />
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Session-Scoped Attendance Audit History */}
      {attendanceAudit.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-slate-500" />
            <h2 className="font-display text-base font-semibold text-slate-900">Attendance Audit History</h2>
          </div>
          <div className="divide-y divide-slate-100 text-xs max-h-60 overflow-auto border border-slate-200 rounded-lg px-3">
            {attendanceAudit.map((al) => {
              const oldVal = parseAuditJson(al.old_value_json);
              const newVal = parseAuditJson(al.new_value_json);
              const learnerName = attendanceRows.find((r) => r.learner_id === Number(newVal.learnerId))?.full_name;
              return (
                <div key={String(al.id)} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-semibold text-slate-900">{String(al.actor_name || 'System')}</span>
                    <span className="mx-1.5 font-mono text-[11px] text-blue-700">{String(al.action)}</span>
                    {al.action === 'ATTENDANCE_CORRECTION' ? (
                      <span className="text-slate-600">
                        {learnerName ? `${learnerName}: ` : ''}
                        <span className="line-through text-slate-400">{String(oldVal.status || '—')}</span> →{' '}
                        <strong className="text-slate-900">{String(newVal.status || '—')}</strong>
                      </span>
                    ) : (
                      <span className="text-slate-600">
                        Submitted {String(newVal.saved ?? '')} learner record(s)
                      </span>
                    )}
                  </div>
                  <span className="font-mono text-[11px] text-slate-500 tabular-nums">{String(al.created_at)}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
