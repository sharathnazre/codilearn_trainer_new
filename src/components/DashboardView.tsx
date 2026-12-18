import { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  GraduationCap,
  Layers,
  Users,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { AppView, AuthUser } from '../types';
import { hasClientPermission } from '../types';

interface DashboardViewProps {
  user: AuthUser;
  onNavigate: (view: AppView, entityId?: number, initialTab?: string) => void;
  onToast?: (type: 'success' | 'error' | 'info', text: string) => void;
}

interface BatchOverviewRow {
  id: number;
  batch_code: string;
  batch_name: string;
  course_name: string;
  course_short: string;
  main_trainer_id: number;
  main_trainer_name: string;
  co_trainer_name: string | null;
  learnersCount: number;
  progressPct: number;
  avgAttendancePct: number | null;
  attendanceSessions: number;
  todaySessionId: number | null;
  todayAttendanceSubmitted: boolean;
  batch_status: string;
  class_days: string;
  start_time: string;
  end_time: string;
}

interface DashboardPayload {
  stats: {
    totalTrainers: number;
    activeBatches: number;
    totalActiveLearners: number;
    totalCourses: number;
    sessionsConducted: number;
    upcomingSessions: number;
  };
  trainersWorkload: Array<{
    id: number;
    trainer_code: string;
    full_name: string;
    trainer_type: string;
    specialization: string;
    batchesCount: number;
    learnersCount: number;
    sessionsConducted: number;
    topicsCovered: number;
    pendingReports: number;
    lastActivity?: string | null;
  }>;
  batchOverview: BatchOverviewRow[];
  myBatches: BatchOverviewRow[];
  lowAttendanceLearners: Array<{
    id: number;
    student_id: string;
    full_name: string;
    batch_name: string | null;
    attendancePct: number;
    totalSessions: number;
  }>;
  pendingSessionReports: Array<{
    id: number;
    session_code: string;
    session_title: string;
    session_date: string;
    batch_name: string;
    main_trainer_name: string;
  }>;
  upcomingSessionsList: Array<{
    id: number;
    session_title: string;
    session_date: string;
    start_time: string;
    end_time: string;
    batch_name: string;
    main_trainer_name: string;
  }>;
  recentActivity: Array<{
    type: string;
    title: string;
    subtitle: string;
    date: string;
    targetView?: AppView;
    targetId?: number;
  }>;
}

function formatShortDate(raw?: string | null): string {
  if (!raw) return '—';
  const s = String(raw).trim();
  return s.length >= 10 ? s.slice(0, 10) : s;
}

export function DashboardView({ user, onNavigate, onToast }: DashboardViewProps) {
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [launchingBatchId, setLaunchingBatchId] = useState<number | null>(null);

  useEffect(() => {
    setLoading(true);
    apiFetch<DashboardPayload>('/api/dashboard')
      .then((res) => setData(res))
      .finally(() => setLoading(false));
  }, [user.id]);

  async function handleLaunchTodayAttendance(batchId: number) {
    setLaunchingBatchId(batchId);
    try {
      const res = await apiFetch<{ sessionId: number }>(`/api/batches/${batchId}/today-session`, {
        method: 'POST',
      });
      onNavigate('session-detail', res.sessionId);
    } catch (err) {
      onToast?.('error', err instanceof Error ? err.message : 'Unable to open today session');
    } finally {
      setLaunchingBatchId(null);
    }
  }

  if (loading && !data) {
    return (
      <div className="space-y-6">
        <div className="h-8 w-64 bg-slate-200 rounded animate-pulse" />
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <div key={i} className="h-24 bg-white border border-slate-200 rounded-xl animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  if (!data) return null;

  const s = data.stats;
  const canSeeActivity = hasClientPermission(user, 'sessions', 'view') && user.role !== 'student';
  const canTakeTodayAttendance =
    user.role !== 'student' &&
    (hasClientPermission(user, 'attendance', 'edit') || hasClientPermission(user, 'sessions', 'create'));

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 tracking-tight">
            {user.role === 'student' ? 'My Training Progress' : 'Training Operations Dashboard'}
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Active cohorts, trainer workload, class delivery, and learner attendance at a glance.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canSeeActivity && (
            <button
              type="button"
              onClick={() => onNavigate('trainer-activity')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
            >
              <Activity className="w-3.5 h-3.5 text-blue-600" />
              Trainer Activity Monitor
            </button>
          )}
          {hasClientPermission(user, 'sessions', 'create') && (
            <button
              type="button"
              onClick={() => onNavigate('sessions')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-orange-600 hover:bg-orange-700 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <ClipboardCheck className="w-3.5 h-3.5" />
              Take Attendance
            </button>
          )}
        </div>
      </div>

      {/* 6 Summary Cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
        <SummaryCard
          label="Total Trainers"
          value={s.totalTrainers}
          icon={<Users className="w-4 h-4 text-blue-600" />}
          onClick={hasClientPermission(user, 'trainers', 'view') ? () => onNavigate('trainers') : undefined}
        />
        <SummaryCard
          label="Active Batches"
          value={s.activeBatches}
          icon={<Layers className="w-4 h-4 text-orange-600" />}
          onClick={hasClientPermission(user, 'batches', 'view') ? () => onNavigate('batches') : undefined}
        />
        <SummaryCard
          label="Active Learners"
          value={s.totalActiveLearners}
          icon={<GraduationCap className="w-4 h-4 text-blue-600" />}
          onClick={hasClientPermission(user, 'learners', 'view') ? () => onNavigate('learners') : undefined}
        />
        <SummaryCard
          label="Total Courses"
          value={s.totalCourses}
          icon={<BookOpen className="w-4 h-4 text-slate-600" />}
          onClick={hasClientPermission(user, 'courses', 'view') ? () => onNavigate('courses') : undefined}
        />
        <SummaryCard
          label="Sessions Conducted"
          value={s.sessionsConducted}
          icon={<CheckCircle2 className="w-4 h-4 text-emerald-600" />}
          onClick={hasClientPermission(user, 'sessions', 'view') ? () => onNavigate('sessions') : undefined}
        />
        <SummaryCard
          label="Upcoming Sessions"
          value={s.upcomingSessions}
          icon={<CalendarClock className="w-4 h-4 text-orange-600" />}
          onClick={hasClientPermission(user, 'sessions', 'view') ? () => onNavigate('sessions') : undefined}
        />
      </div>

      {/* 1-Click My Batches · Today's Attendance Launcher */}
      {canTakeTodayAttendance && data.myBatches && data.myBatches.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div>
              <h2 className="font-display text-base font-bold text-slate-900">
                {user.role === 'admin' ? "Active Batches · Today's Attendance" : "My Batches · Today's Attendance"}
              </h2>
              <p className="text-xs text-slate-500">
                Launch or update today&apos;s session and mark learner attendance in one click.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('batches')}
              className="text-xs font-semibold text-blue-600 hover:underline cursor-pointer"
            >
              Manage Batches
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {data.myBatches.slice(0, 6).map((b) => (
              <div
                key={b.id}
                className="p-3.5 rounded-lg border border-slate-200 flex items-center justify-between gap-3 hover:border-slate-300 transition-colors"
              >
                <div className="min-w-0">
                  <button
                    type="button"
                    onClick={() => onNavigate('batch-detail', b.id)}
                    className="text-sm font-semibold text-slate-900 hover:text-blue-600 truncate block text-left cursor-pointer"
                  >
                    {b.batch_name}
                  </button>
                  <div className="text-xs text-slate-500 truncate mt-0.5">
                    {b.course_short} · <span className="tabular-nums">{b.learnersCount}</span> learners
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 mt-0.5 tabular-nums">
                    {b.class_days} · {b.start_time}–{b.end_time}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={launchingBatchId === b.id}
                  onClick={() => handleLaunchTodayAttendance(b.id)}
                  className={`shrink-0 px-3 py-2 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap transition-colors ${
                    b.todayAttendanceSubmitted
                      ? 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
                      : 'bg-orange-600 hover:bg-orange-700 text-white'
                  } disabled:opacity-60`}
                >
                  {launchingBatchId === b.id
                    ? 'Opening...'
                    : b.todayAttendanceSubmitted
                      ? 'Edit Attendance'
                      : b.todaySessionId
                        ? 'Take Attendance'
                        : 'Start Session'}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Core Operational Tables: Trainer Workload Overview + Batch Overview */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {/* Trainer Workload Overview */}
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-bold text-slate-900">Trainer Activity &amp; Workload</h2>
              <p className="text-xs text-slate-500">Click any trainer to view profile, pending attendance &amp; history</p>
            </div>
            {hasClientPermission(user, 'trainers', 'view') && (
              <button
                type="button"
                onClick={() => onNavigate('trainers')}
                className="text-xs font-semibold text-blue-600 hover:underline cursor-pointer shrink-0"
              >
                All Trainers
              </button>
            )}
          </div>

          <div className="hidden md:block max-h-[400px] overflow-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200 text-left text-xs font-semibold text-slate-500">
                <tr>
                  <th className="px-4 py-2.5">Trainer</th>
                  <th className="px-3 py-2.5 text-right">Batches</th>
                  <th className="px-3 py-2.5 text-right">Learners</th>
                  <th className="px-3 py-2.5 text-right">Sessions</th>
                  <th className="px-4 py-2.5 text-right">Last Activity</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.trainersWorkload.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-xs text-slate-400">
                      No trainer workload records available.
                    </td>
                  </tr>
                ) : (
                  data.trainersWorkload.map((tw) => (
                    <tr
                      key={tw.id}
                      onClick={() => onNavigate('trainer-profile', tw.id)}
                      className="hover:bg-slate-50 cursor-pointer transition-colors"
                    >
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-900 hover:text-blue-600">{tw.full_name}</div>
                        <div className="text-xs text-slate-500">
                          {tw.trainer_type === 'co_trainer' ? 'Co-Trainer' : 'Main Trainer'} ·{' '}
                          <span className="tabular-nums">{tw.topicsCovered}</span> topics
                          {tw.pendingReports > 0 && (
                            <span className="text-amber-700 font-medium"> · {tw.pendingReports} pending</span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums font-medium text-slate-800">{tw.batchesCount}</td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums font-medium text-slate-800">{tw.learnersCount}</td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums font-medium text-slate-800">{tw.sessionsConducted}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-xs text-slate-600">
                        {formatShortDate(tw.lastActivity)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="md:hidden divide-y divide-slate-100">
            {data.trainersWorkload.length === 0 ? (
              <div className="px-4 py-6 text-center text-xs text-slate-400">No trainer workload records available.</div>
            ) : (
              data.trainersWorkload.map((tw) => (
                <button
                  key={tw.id}
                  type="button"
                  onClick={() => onNavigate('trainer-profile', tw.id)}
                  className="w-full text-left p-4 hover:bg-slate-50 transition-colors cursor-pointer"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-sm font-semibold text-slate-900">{tw.full_name}</div>
                      <div className="text-xs text-slate-500">
                        {tw.trainer_type === 'co_trainer' ? 'Co-Trainer' : 'Main Trainer'}
                      </div>
                    </div>
                    <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                      {formatShortDate(tw.lastActivity)}
                    </span>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600 tabular-nums">
                    <span>Batches: <strong className="text-slate-900">{tw.batchesCount}</strong></span>
                    <span>Learners: <strong className="text-slate-900">{tw.learnersCount}</strong></span>
                    <span>Sessions: <strong className="text-slate-900">{tw.sessionsConducted}</strong></span>
                    {tw.pendingReports > 0 && (
                      <span className="text-amber-700 font-medium">{tw.pendingReports} pending</span>
                    )}
                  </div>
                </button>
              ))
            )}
          </div>
        </div>

        {/* Batch Overview */}
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-bold text-slate-900">Batch Overview</h2>
              <p className="text-xs text-slate-500">Attendance rates, active learners, and syllabus completion</p>
            </div>
            {hasClientPermission(user, 'batches', 'view') && (
              <button
                type="button"
                onClick={() => onNavigate('batches')}
                className="text-xs font-semibold text-blue-600 hover:underline cursor-pointer shrink-0"
              >
                All Batches
              </button>
            )}
          </div>

          <div className="hidden md:block max-h-[400px] overflow-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200 text-left text-xs font-semibold text-slate-500">
                <tr>
                  <th className="px-4 py-2.5">Batch</th>
                  <th className="px-3 py-2.5">Course</th>
                  <th className="px-3 py-2.5">Trainer</th>
                  <th className="px-3 py-2.5 text-right">Learners</th>
                  <th className="px-3 py-2.5 text-right">Attendance</th>
                  <th className="px-4 py-2.5 text-right">Progress</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.batchOverview.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-xs text-slate-400">
                      No batches found.
                    </td>
                  </tr>
                ) : (
                  data.batchOverview.map((b) => (
                    <tr
                      key={b.id}
                      onClick={() => onNavigate('batch-detail', b.id)}
                      className="hover:bg-slate-50 cursor-pointer transition-colors"
                    >
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-900 hover:text-blue-600">{b.batch_name}</div>
                        <div className="text-xs text-slate-500 font-mono">{b.batch_code}</div>
                      </td>
                      <td className="px-3 py-3 text-xs text-slate-700">{b.course_short}</td>
                      <td className="px-3 py-3 text-xs">
                        <div className="font-medium text-slate-800">{b.main_trainer_name}</div>
                        {b.co_trainer_name && <div className="text-slate-500">Co: {b.co_trainer_name}</div>}
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-800">{b.learnersCount}</td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-xs font-semibold">
                        {b.avgAttendancePct === null ? (
                          <span className="text-slate-400">—</span>
                        ) : (
                          <span className={b.avgAttendancePct < 75 ? 'text-amber-700' : 'text-emerald-700'}>
                            {b.avgAttendancePct}%
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-2">
                          <div className="w-14 h-1.5 bg-slate-100 rounded-full overflow-hidden hidden sm:block">
                            <div className="h-full bg-orange-600 rounded-full" style={{ width: `${b.progressPct}%` }} />
                          </div>
                          <span className="font-mono tabular-nums text-xs font-semibold text-slate-800">{b.progressPct}%</span>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="md:hidden divide-y divide-slate-100">
            {data.batchOverview.length === 0 ? (
              <div className="px-4 py-6 text-center text-xs text-slate-400">No batches found.</div>
            ) : (
              data.batchOverview.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => onNavigate('batch-detail', b.id)}
                  className="w-full text-left p-4 hover:bg-slate-50 transition-colors cursor-pointer"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-sm font-semibold text-slate-900">{b.batch_name}</div>
                      <div className="text-xs text-slate-500">
                        {b.course_short} · {b.main_trainer_name}
                      </div>
                    </div>
                    <span className="text-xs font-mono text-slate-500">{b.batch_code}</span>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600 tabular-nums">
                    <span>Learners: <strong className="text-slate-900">{b.learnersCount}</strong></span>
                    <span>
                      Attendance:{' '}
                      <strong className={b.avgAttendancePct !== null && b.avgAttendancePct < 75 ? 'text-amber-700' : 'text-emerald-700'}>
                        {b.avgAttendancePct === null ? '—' : `${b.avgAttendancePct}%`}
                      </strong>
                    </span>
                    <span>Progress: <strong className="text-slate-900">{b.progressPct}%</strong></span>
                  </div>
                </button>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Operational Alerts & Recent Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Pending Session Updates */}
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-display text-sm font-bold text-slate-900">Pending Session Reports</h2>
            <span className="text-xs font-mono font-semibold text-amber-700 tabular-nums">
              {data.pendingSessionReports.length}
            </span>
          </div>
          {data.pendingSessionReports.length === 0 ? (
            <p className="text-xs text-slate-500 py-4">All conducted sessions have updated attendance reports.</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {data.pendingSessionReports.map((ps) => (
                <div key={ps.id} className="py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 truncate">{ps.batch_name}</div>
                    <div className="text-xs text-slate-500 truncate">
                      {ps.main_trainer_name} · <span className="font-mono">{ps.session_date}</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate('session-detail', ps.id)}
                    className="text-xs font-semibold text-orange-600 hover:underline shrink-0 cursor-pointer"
                  >
                    Update
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Low Attendance Learners */}
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-display text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 text-amber-600" />
              Low Attendance Learners
            </h2>
            <span className="text-xs font-mono font-semibold text-amber-700 tabular-nums">
              {data.lowAttendanceLearners.length}
            </span>
          </div>
          {data.lowAttendanceLearners.length === 0 ? (
            <p className="text-xs text-slate-500 py-4">All active learners meet the attendance threshold.</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {data.lowAttendanceLearners.map((l) => (
                <div key={l.id} className="py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() => onNavigate('learner-profile', l.id)}
                      className="text-xs font-semibold text-slate-900 hover:text-blue-600 truncate block text-left cursor-pointer"
                    >
                      {l.full_name}
                    </button>
                    <div className="text-xs text-slate-500 truncate">
                      {l.student_id} · {l.batch_name || 'Unassigned'}
                    </div>
                  </div>
                  <span className="text-xs font-mono font-bold text-amber-700 tabular-nums shrink-0">
                    {l.attendancePct}%
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Recent Activity */}
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-display text-sm font-bold text-slate-900">Recent Activity</h2>
            <span className="text-xs text-slate-400">Latest updates</span>
          </div>
          {data.recentActivity.length === 0 ? (
            <p className="text-xs text-slate-500 py-4">No recent training activity recorded.</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {data.recentActivity.map((act, idx) => (
                <div key={idx} className="py-2.5 flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() => act.targetView && onNavigate(act.targetView, act.targetId)}
                      className="text-xs font-semibold text-slate-900 hover:text-blue-600 text-left truncate block cursor-pointer"
                    >
                      {act.title}
                    </button>
                    <div className="text-xs text-slate-500 truncate">{act.subtitle}</div>
                  </div>
                  <span className="text-[11px] font-mono text-slate-400 tabular-nums shrink-0">{act.date}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Upcoming Classes Strip */}
      {data.upcomingSessionsList.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-display text-sm font-bold text-slate-900">Upcoming Scheduled Classes</h2>
            <button
              type="button"
              onClick={() => onNavigate('sessions')}
              className="text-xs font-semibold text-blue-600 hover:underline cursor-pointer"
            >
              View All Sessions
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {data.upcomingSessionsList.map((ses) => (
              <button
                key={ses.id}
                type="button"
                onClick={() => onNavigate('session-detail', ses.id)}
                className="p-3.5 rounded-lg border border-slate-200 hover:border-blue-300 hover:bg-slate-50/70 text-left transition-colors cursor-pointer"
              >
                <div className="text-xs font-semibold text-slate-900 truncate">{ses.session_title}</div>
                <div className="text-xs text-slate-500 mt-1 truncate">
                  {ses.batch_name} · {ses.main_trainer_name}
                </div>
                <div className="text-[11px] font-mono text-blue-600 mt-1.5 tabular-nums">
                  {ses.session_date} · {ses.start_time}–{ses.end_time}
                </div>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function SummaryCard({
  label,
  value,
  icon,
  onClick,
}: {
  label: string;
  value: number | string;
  icon: React.ReactNode;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!onClick}
      className={`bg-white border border-slate-200 rounded-xl p-4 text-left transition-colors ${
        onClick ? 'hover:border-slate-300 hover:bg-slate-50/40 cursor-pointer group' : 'cursor-default'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-slate-500">{label}</span>
        {icon}
      </div>
      <div className="mt-2.5 flex items-baseline justify-between">
        <span className="font-display text-2xl font-bold text-slate-900 tabular-nums">{value}</span>
        {onClick && <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 opacity-0 group-hover:opacity-100 transition-opacity" />}
      </div>
    </button>
  );
}
