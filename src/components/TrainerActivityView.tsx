import { useEffect, useState } from 'react';
import { Filter, RotateCcw } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { PaginationBar } from './PaginationBar';
import type { AppView } from '../types';

interface TrainerActivityViewProps {
  onNavigate: (view: AppView, entityId?: number) => void;
}

interface ActivityRow {
  id: number;
  session_code: string;
  session_date: string;
  start_time: string;
  end_time: string;
  session_title: string;
  session_status: string;
  attendance_submitted: number;
  batch_id: number;
  batch_name: string;
  course_short: string;
  trainer_id: number;
  trainer_name: string;
  co_trainer_name: string | null;
  topics_list: string | null;
  topics_covered_count: number;
  present_count: number;
  absent_count: number;
  late_count: number;
}

export function TrainerActivityView({ onNavigate }: TrainerActivityViewProps) {
  const [activities, setActivities] = useState<ActivityRow[]>([]);
  const [summary, setSummary] = useState({ totalSessions: 0, topicsCovered: 0, totalPresent: 0, totalAbsent: 0 });
  const [trainers, setTrainers] = useState<Array<{ id: number; full_name: string }>>([]);
  const [batches, setBatches] = useState<Array<{ id: number; batch_name: string }>>([]);
  const [courses, setCourses] = useState<Array<{ id: number; short_label: string }>>([]);

  const [trainerId, setTrainerId] = useState('');
  const [batchId, setBatchId] = useState('');
  const [courseId, setCourseId] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const pageSize = 15;
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiFetch<{ trainers: Array<{ id: number; full_name: string }> }>('/api/staff').then((r) => setTrainers(r.trainers)).catch(() => {});
    apiFetch<{ batches: Array<{ id: number; batch_name: string }> }>('/api/batches').then((r) => setBatches(r.batches)).catch(() => {});
    apiFetch<{ courses: Array<{ id: number; short_label: string }> }>('/api/courses').then((r) => setCourses(r.courses)).catch(() => {});
  }, []);

  useEffect(() => {
    setLoading(true);
    const params = new URLSearchParams();
    if (trainerId) params.set('trainerId', trainerId);
    if (batchId) params.set('batchId', batchId);
    if (courseId) params.set('courseId', courseId);
    if (dateFrom) params.set('dateFrom', dateFrom);
    if (dateTo) params.set('dateTo', dateTo);
    params.set('page', String(page));
    params.set('pageSize', String(pageSize));

    apiFetch<{ activities: ActivityRow[]; summary: typeof summary; total?: number }>(`/api/trainer-activity?${params.toString()}`)
      .then((res) => {
        setActivities(res.activities);
        setSummary(res.summary);
        setTotal(res.total ?? res.activities.length);
      })
      .finally(() => setLoading(false));
  }, [trainerId, batchId, courseId, dateFrom, dateTo, page]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Trainer Activity Monitoring</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Track daily classes conducted, syllabus topics covered, and attendance submissions by trainer.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 bg-white border border-slate-200 rounded-lg p-2">
          <Filter className="w-4 h-4 text-slate-400 ml-1" />
          <select
            value={trainerId}
            onChange={(e) => { setTrainerId(e.target.value); setPage(1); }}
            className="text-xs border border-slate-200 rounded px-2.5 py-1.5 bg-slate-50 text-slate-700"
          >
            <option value="">All Trainers</option>
            {trainers.map((t) => (
              <option key={t.id} value={t.id}>
                {t.full_name}
              </option>
            ))}
          </select>
          <select
            value={batchId}
            onChange={(e) => { setBatchId(e.target.value); setPage(1); }}
            className="text-xs border border-slate-200 rounded px-2.5 py-1.5 bg-slate-50 text-slate-700"
          >
            <option value="">All Batches</option>
            {batches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.batch_name}
              </option>
            ))}
          </select>
          <select
            value={courseId}
            onChange={(e) => { setCourseId(e.target.value); setPage(1); }}
            className="text-xs border border-slate-200 rounded px-2.5 py-1.5 bg-slate-50 text-slate-700"
          >
            <option value="">All Courses</option>
            {courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.short_label}
              </option>
            ))}
          </select>
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => { setDateFrom(e.target.value); setPage(1); }}
            className="text-xs border border-slate-200 rounded px-2 py-1.5 bg-slate-50 text-slate-700"
          />
          <input
            type="date"
            value={dateTo}
            onChange={(e) => { setDateTo(e.target.value); setPage(1); }}
            className="text-xs border border-slate-200 rounded px-2 py-1.5 bg-slate-50 text-slate-700"
          />
          {(trainerId || batchId || courseId || dateFrom || dateTo) && (
            <button
              type="button"
              onClick={() => {
                setTrainerId('');
                setBatchId('');
                setCourseId('');
                setDateFrom('');
                setDateTo('');
                setPage(1);
              }}
              className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 px-2 py-1 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset
            </button>
          )}
        </div>
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Sessions Listed</div>
          <div className="font-display text-2xl font-bold text-slate-900 tabular-nums mt-1">{summary.totalSessions}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Topics Covered</div>
          <div className="font-display text-2xl font-bold text-blue-600 tabular-nums mt-1">{summary.topicsCovered}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Total Present Marks</div>
          <div className="font-display text-2xl font-bold text-emerald-700 tabular-nums mt-1">{summary.totalPresent}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Total Absent Marks</div>
          <div className="font-display text-2xl font-bold text-amber-700 tabular-nums mt-1">{summary.totalAbsent}</div>
        </div>
      </div>

      {/* Activity Table + Mobile Cards */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
        <div className="hidden md:block max-h-[65vh] overflow-auto border border-slate-200 rounded-lg">
          <table className="w-full text-sm">
            <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200 text-left text-xs font-semibold text-slate-500">
              <tr>
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3">Trainer</th>
                <th className="px-4 py-3">Batch</th>
                <th className="px-4 py-3">Topics Covered</th>
                <th className="px-3 py-3 text-right">Present</th>
                <th className="px-3 py-3 text-right">Absent</th>
                <th className="px-4 py-3 text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-xs text-slate-400">
                    Loading trainer activity...
                  </td>
                </tr>
              ) : activities.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-xs text-slate-400">
                    No activity records match the selected filters.
                  </td>
                </tr>
              ) : (
                activities.map((a) => (
                  <tr
                    key={a.id}
                    onClick={() => onNavigate('session-detail', a.id)}
                    className="hover:bg-slate-50 cursor-pointer"
                  >
                    <td className="px-4 py-3 font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                      {a.session_date}
                      <div className="text-[11px] text-slate-400">{a.start_time}–{a.end_time}</div>
                    </td>
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onNavigate('trainer-profile', a.trainer_id);
                        }}
                        className="font-semibold text-slate-900 hover:text-blue-600 text-left cursor-pointer"
                      >
                        {a.trainer_name}
                      </button>
                      {a.co_trainer_name && <div className="text-xs text-slate-500">Co: {a.co_trainer_name}</div>}
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-800">{a.batch_name}</div>
                      <div className="text-xs text-slate-500">{a.course_short}</div>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-700 max-w-md">
                      {a.topics_list ? (
                        <span>{a.topics_list}</span>
                      ) : (
                        <span className="text-slate-400">No topics logged yet</span>
                      )}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums font-semibold text-emerald-700">
                      {a.present_count}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums font-semibold text-amber-700">
                      {a.absent_count}
                    </td>
                    <td className="px-4 py-3 text-right text-xs">
                      <span
                        className={`inline-block px-2 py-0.5 rounded font-medium ${
                          a.attendance_submitted === 1
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-amber-50 text-amber-700'
                        }`}
                      >
                        {a.attendance_submitted === 1 ? 'Updated' : 'Pending'}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="md:hidden divide-y divide-slate-100 border border-slate-200 rounded-lg bg-white">
          {loading ? (
            <div className="p-4 text-xs text-slate-500">Loading trainer activity...</div>
          ) : activities.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">No activity records match the selected filters.</div>
          ) : (
            activities.map((a) => (
              <div
                key={a.id}
                onClick={() => onNavigate('session-detail', a.id)}
                className="p-4 space-y-1.5 text-xs cursor-pointer hover:bg-slate-50"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-slate-700 tabular-nums">{a.session_date} · {a.start_time}–{a.end_time}</span>
                  <span className={`font-semibold ${a.attendance_submitted === 1 ? 'text-emerald-700' : 'text-amber-700'}`}>
                    {a.attendance_submitted === 1 ? 'Updated' : 'Pending'}
                  </span>
                </div>
                <div className="font-semibold text-slate-900">{a.trainer_name} · {a.batch_name}</div>
                <div className="text-slate-600 truncate">{a.topics_list || 'No topics logged yet'}</div>
                <div className="font-mono text-[11px] text-slate-600 tabular-nums">
                  Present: <strong className="text-emerald-700">{a.present_count}</strong> · Absent: <strong className="text-amber-700">{a.absent_count}</strong>
                </div>
              </div>
            ))
          )}
        </div>

        <PaginationBar
          page={page}
          pageSize={pageSize}
          total={total}
          currentCount={activities.length}
          label="sessions"
          onPageChange={setPage}
        />
      </div>
    </div>
  );
}
