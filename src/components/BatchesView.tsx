import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CalendarCheck2,
  Download,
  Edit2,
  Eye,
  Plus,
  Search,
  Trash2,
  Upload,
  UserPlus,
  Users,
} from 'lucide-react';
import { apiFetch, downloadAuthenticatedFile } from '../lib/api';
import { BulkImportModal, type ImportTemplateSpec } from './BulkImportModal';
import { PaginationBar } from './PaginationBar';
import type { AppView, AuthUser } from '../types';
import { hasClientPermission } from '../types';

interface BatchesViewProps {
  user: AuthUser;
  selectedBatchId?: number | null;
  onNavigate: (view: AppView, entityId?: number) => void;
  onToast: (type: 'success' | 'error' | 'info', text: string) => void;
}

interface BatchLearnerItem {
  id: number;
  student_id: string;
  full_name: string;
  email: string;
  phone: string;
  enrollment_status: string;
  attendancePct: number;
  courseProgressPct: number;
}

interface BatchItem {
  id: number;
  batch_code: string;
  batch_name: string;
  course_id: number;
  course_name: string;
  course_short: string;
  syllabus_version: string;
  description: string;
  training_mode: string;
  max_capacity: number;
  enrollment_start_date: string;
  enrollment_closing_date: string;
  class_start_date: string;
  expected_completion_date: string;
  class_days: string;
  start_time: string;
  end_time: string;
  main_trainer_id: number;
  main_trainer_name: string;
  co_trainer_id: number | null;
  co_trainer_name: string | null;
  mentor_id: number | null;
  mentor_name: string | null;
  batch_status: string;
  enrolledCount: number;
  learners: BatchLearnerItem[];
  totalSessions: number;
  completedSessions: number;
  totalTopics: number;
  coveredTopics: number;
  syllabusCoveragePct: number;
  avgAttendancePct: number;
}

const BATCH_IMPORT_SPEC: ImportTemplateSpec = {
  title: 'Bulk Import Batches',
  subtitle: 'Upload an Excel (.xlsx) or CSV (.csv) file to create batches with trainer assignments.',
  templateFilename: 'codilearn-batches-template.csv',
  headers: ['Batch Name', 'Batch Code', 'Course', 'Main Trainer', 'Co-Trainer', 'Start Date', 'Expected End Date', 'Enrollment Opens', 'Enrollment Closes', 'Class Days', 'Start Time', 'End Time', 'Capacity', 'Mode', 'Status'],
  requiredColumns: ['Batch Name', 'Course', 'Main Trainer'],
  uniqueKeyColumn: 'Batch Code',
  sampleRows: [
    ['Linux Cohort 05', 'CL-LNX-05', 'LNX-ADM', 'Karthik Varma', 'Sneha Reddy', '2026-12-20', '2027-04-20', '2026-12-01', '2026-12-31', 'Mon, Wed, Fri', '19:00', '21:00', '25', 'Online', 'Active'],
  ],
};

export function BatchesView({ user, selectedBatchId, onNavigate, onToast }: BatchesViewProps) {
  const [batches, setBatches] = useState<BatchItem[]>([]);
  const [courses, setCourses] = useState<Array<{ id: number; name: string; short_label: string; is_active?: number }>>([]);
  const [trainers, setTrainers] = useState<Array<{ id: number; full_name: string; trainer_type: string }>>([]);
  const [mentors, setMentors] = useState<Array<{ id: number; full_name: string }>>([]);

  const [viewMode, setViewMode] = useState<'trainer-view' | 'learner-view'>('trainer-view');
  const [q, setQ] = useState('');
  const [courseFilter, setCourseFilter] = useState('');
  const [trainerFilter, setTrainerFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 15;
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [openingTodayId, setOpeningTodayId] = useState<number | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingBatch, setEditingBatch] = useState<BatchItem | null>(null);
  const [showImport, setShowImport] = useState(false);
  const [assignModalBatch, setAssignModalBatch] = useState<BatchItem | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<BatchItem | null>(null);
  const [deleteCheck, setDeleteCheck] = useState<{
    activeLearnersCount: number;
    sessionsCount: number;
    attendanceCount: number;
  } | null>(null);

  const canCreate = hasClientPermission(user, 'batches', 'create');
  const canEdit = hasClientPermission(user, 'batches', 'edit');
  const canDelete = hasClientPermission(user, 'batches', 'delete');
  const canExport = hasClientPermission(user, 'batches', 'export');
  const canAssign = hasClientPermission(user, 'batches', 'manage_assignments');
  const canMarkAttendance = hasClientPermission(user, 'attendance', 'edit');

  useEffect(() => {
    apiFetch<{ courses: typeof courses }>('/api/courses').then((r) => setCourses(r.courses)).catch(() => {});
    apiFetch<{ trainers: typeof trainers; mentors: typeof mentors }>('/api/staff')
      .then((r) => {
        setTrainers(r.trainers);
        setMentors(r.mentors);
      })
      .catch(() => {});
  }, []);

  function loadBatches(targetPage = page) {
    setLoading(true);
    const p = new URLSearchParams();
    if (q) p.set('q', q);
    if (courseFilter) p.set('courseId', courseFilter);
    if (trainerFilter) p.set('trainerId', trainerFilter);
    if (statusFilter) p.set('status', statusFilter);
    p.set('page', String(targetPage));
    p.set('pageSize', String(pageSize));

    apiFetch<{ batches: BatchItem[]; total?: number }>(`/api/batches?${p.toString()}`)
      .then((res) => {
        setBatches(res.batches);
        setTotal(res.total ?? res.batches.length);
      })
      .catch((err) => onToast('error', err.message))
      .finally(() => setLoading(false));
  }

  useEffect(() => {
    const timer = setTimeout(() => loadBatches(page), 100);
    return () => clearTimeout(timer);
  }, [q, courseFilter, trainerFilter, statusFilter, page]);

  if (selectedBatchId) {
    return (
      <BatchDetailPanel
        user={user}
        batchId={selectedBatchId}
        trainers={trainers}
        mentors={mentors}
        allBatches={batches}
        onBack={() => onNavigate('batches')}
        onNavigate={onNavigate}
        onToast={onToast}
        onUpdated={() => loadBatches(page)}
      />
    );
  }

  async function handleOpenTodayAttendance(batchId: number) {
    setOpeningTodayId(batchId);
    try {
      const res = await apiFetch<{ sessionId: number }>(`/api/batches/${batchId}/today-session`, { method: 'POST' });
      onNavigate('session-detail', res.sessionId);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : "Unable to open today's attendance session");
    } finally {
      setOpeningTodayId(null);
    }
  }

  async function handleRemoveLearnerFromBatch(batchId: number, learnerId: number, learnerName: string) {
    try {
      await apiFetch(`/api/batches/${batchId}/learners/${learnerId}`, { method: 'DELETE' });
      onToast('success', `${learnerName} removed from batch (historical attendance preserved).`);
      loadBatches(page);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to remove learner');
    }
  }

  async function openDeleteBatchDialog(batch: BatchItem) {
    setDeleteTarget(batch);
    setDeleteCheck(null);
    try {
      const check = await apiFetch<{
        activeLearnersCount: number;
        sessionsCount: number;
        attendanceCount: number;
      }>(`/api/batches/${batch.id}/delete-check`);
      setDeleteCheck(check);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to check batch dependencies');
      setDeleteTarget(null);
    }
  }

  async function confirmDeleteBatch() {
    if (!deleteTarget) return;
    try {
      await apiFetch(`/api/batches/${deleteTarget.id}`, { method: 'DELETE' });
      onToast('success', `Batch ${deleteTarget.batch_name} archived safely. Historical records preserved.`);
      setDeleteTarget(null);
      loadBatches(page);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to delete batch');
    }
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Batches</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Switch between Batch-wise Trainer assignments and Batch-wise Learner rosters.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Dual View Segmented Switcher */}
          <div className="inline-flex items-center p-1 bg-slate-100 border border-slate-200 rounded-lg">
            <button
              type="button"
              onClick={() => setViewMode('trainer-view')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap cursor-pointer ${
                viewMode === 'trainer-view' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Batch-wise Trainer View
            </button>
            <button
              type="button"
              onClick={() => setViewMode('learner-view')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap cursor-pointer ${
                viewMode === 'learner-view' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Batch-wise Learner View
            </button>
          </div>

          {canExport && (
            <button
              type="button"
              onClick={() =>
                downloadAuthenticatedFile('/api/batches/export', 'codilearn-batches.csv').catch((e) => onToast('error', e.message))
              }
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Export
            </button>
          )}
          {canCreate && (
            <>
              <button
                type="button"
                onClick={() => setShowImport(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5 text-blue-600" />
                Import Excel/CSV
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditingBatch(null);
                  setModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-orange-600 hover:bg-orange-700 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Batch
              </button>
            </>
          )}
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(1);
            }}
            placeholder="Search batch name, code, course, or trainer..."
            className="w-full pl-9 pr-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-blue-500"
          />
        </div>
        <select
          value={courseFilter}
          onChange={(e) => {
            setCourseFilter(e.target.value);
            setPage(1);
          }}
          className="text-xs border border-slate-200 rounded-lg px-3 py-2 bg-slate-50 text-slate-700"
        >
          <option value="">All Courses</option>
          {courses.map((c) => (
            <option key={c.id} value={c.id}>
              {c.short_label}
            </option>
          ))}
        </select>
        <select
          value={trainerFilter}
          onChange={(e) => {
            setTrainerFilter(e.target.value);
            setPage(1);
          }}
          className="text-xs border border-slate-200 rounded-lg px-3 py-2 bg-slate-50 text-slate-700"
        >
          <option value="">All Trainers</option>
          {trainers.map((t) => (
            <option key={t.id} value={t.id}>
              {t.full_name}
            </option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setPage(1);
          }}
          className="text-xs border border-slate-200 rounded-lg px-3 py-2 bg-slate-50 text-slate-700"
        >
          <option value="">All Statuses</option>
          <option value="Active">Active</option>
          <option value="Upcoming">Upcoming</option>
          <option value="Completed">Completed</option>
          <option value="Paused">Paused</option>
        </select>
      </div>

      {/* Content */}
      {loading ? (
        <div className="h-56 bg-white border border-slate-200 rounded-xl animate-pulse" />
      ) : batches.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-xs text-slate-500">
          No batches found matching your filters.
        </div>
      ) : viewMode === 'trainer-view' ? (
        /* ==================== VIEW 1: BATCH-WISE TRAINER VIEW ==================== */
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="hidden md:block max-h-[65vh] overflow-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200">
                <tr className="text-left text-xs font-semibold text-slate-500">
                  <th className="px-4 py-3">Batch</th>
                  <th className="px-3 py-3">Course</th>
                  <th className="px-3 py-3">Main Trainer</th>
                  <th className="px-3 py-3">Co-Trainer</th>
                  <th className="px-3 py-3">Mentor</th>
                  <th className="px-3 py-3 text-right">Learners</th>
                  <th className="px-3 py-3 text-right">Progress</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {batches.map((b) => (
                  <tr key={b.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => onNavigate('batch-detail', b.id)}
                        className="font-semibold text-slate-900 hover:text-blue-600 text-left cursor-pointer"
                      >
                        {b.batch_name}
                      </button>
                      <div className="text-xs text-slate-500 font-mono">
                        {b.batch_code} · {b.class_days} {b.start_time}–{b.end_time}
                      </div>
                    </td>
                    <td className="px-3 py-3 text-xs text-slate-700">{b.course_short}</td>
                    <td className="px-3 py-3">
                      <button
                        type="button"
                        onClick={() => onNavigate('trainer-profile', b.main_trainer_id)}
                        className="text-xs font-medium text-slate-800 hover:text-blue-600 cursor-pointer"
                      >
                        {b.main_trainer_name}
                      </button>
                    </td>
                    <td className="px-3 py-3 text-xs text-slate-600">
                      {b.co_trainer_id && b.co_trainer_name ? (
                        <button
                          type="button"
                          onClick={() => onNavigate('trainer-profile', b.co_trainer_id!)}
                          className="hover:text-blue-600 cursor-pointer"
                        >
                          {b.co_trainer_name}
                        </button>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="px-3 py-3 text-xs text-slate-600">{b.mentor_name || '—'}</td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums font-medium text-slate-800">
                      {b.enrolledCount}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums text-xs font-semibold text-blue-600">
                      {b.syllabusCoveragePct}%
                    </td>
                    <td className="px-3 py-3 text-xs">
                      <span
                        className={`inline-block px-2 py-0.5 rounded font-medium ${
                          b.batch_status === 'Active'
                            ? 'bg-emerald-50 text-emerald-700'
                            : b.batch_status === 'Upcoming'
                              ? 'bg-blue-50 text-blue-700'
                              : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {b.batch_status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        {canMarkAttendance && (
                          <button
                            type="button"
                            disabled={openingTodayId === b.id}
                            onClick={() => handleOpenTodayAttendance(b.id)}
                            title="Take Today's Attendance"
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-orange-50 hover:bg-orange-100 text-orange-700 border border-orange-200 text-[11px] font-semibold cursor-pointer mr-1"
                          >
                            <CalendarCheck2 className="w-3 h-3" />
                            {openingTodayId === b.id ? 'Opening...' : "Today's Attendance"}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onNavigate('batch-detail', b.id)}
                          title="Open batch"
                          className="p-1.5 rounded hover:bg-slate-100 text-slate-600 hover:text-blue-600 cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingBatch(b);
                              setModalOpen(true);
                            }}
                            title="Edit batch"
                            className="p-1.5 rounded hover:bg-slate-100 text-slate-600 hover:text-slate-900 cursor-pointer"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {canDelete && (
                          <button
                            type="button"
                            onClick={() => openDeleteBatchDialog(b)}
                            title="Archive batch"
                            className="p-1.5 rounded hover:bg-red-50 text-slate-500 hover:text-red-600 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile Card Fallback */}
          <div className="md:hidden divide-y divide-slate-100">
            {batches.map((b) => (
              <div key={b.id} className="p-4 space-y-2.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <button
                      type="button"
                      onClick={() => onNavigate('batch-detail', b.id)}
                      className="font-semibold text-sm text-slate-900 text-left cursor-pointer"
                    >
                      {b.batch_name}
                    </button>
                    <div className="text-slate-500 font-mono">
                      {b.batch_code} · {b.course_short}
                    </div>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded font-medium ${
                      b.batch_status === 'Active' ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {b.batch_status}
                  </span>
                </div>
                <div className="text-slate-600">
                  Trainer: <span className="font-medium text-slate-800">{b.main_trainer_name}</span>
                  {b.co_trainer_name ? ` · Co: ${b.co_trainer_name}` : ''}
                </div>
                <div className="grid grid-cols-3 gap-2 text-center bg-slate-50 rounded-lg p-2 tabular-nums">
                  <div>
                    <div className="text-[11px] text-slate-500">Learners</div>
                    <div className="font-bold text-slate-900">{b.enrolledCount}</div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">Progress</div>
                    <div className="font-bold text-blue-600">{b.syllabusCoveragePct}%</div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">Attendance</div>
                    <div className="font-bold text-slate-900">{b.avgAttendancePct}%</div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                  {canMarkAttendance && (
                    <button
                      type="button"
                      disabled={openingTodayId === b.id}
                      onClick={() => handleOpenTodayAttendance(b.id)}
                      className="px-3 py-1.5 rounded-lg bg-orange-600 text-white font-semibold cursor-pointer"
                    >
                      {openingTodayId === b.id ? 'Opening...' : "Today's Attendance"}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onNavigate('batch-detail', b.id)}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 font-semibold text-blue-600 cursor-pointer"
                  >
                    Open
                  </button>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingBatch(b);
                        setModalOpen(true);
                      }}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 font-semibold text-slate-700 cursor-pointer"
                    >
                      Edit
                    </button>
                  )}
                  {canDelete && (
                    <button
                      type="button"
                      onClick={() => openDeleteBatchDialog(b)}
                      className="px-3 py-1.5 rounded-lg border border-red-200 font-semibold text-red-600 cursor-pointer"
                    >
                      Archive
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          <div className="px-4 py-3 border-t border-slate-100">
            <PaginationBar
              page={page}
              pageSize={pageSize}
              total={total}
              currentCount={batches.length}
              label="batches"
              onPageChange={setPage}
            />
          </div>
        </div>
      ) : (
        /* ==================== VIEW 2: BATCH-WISE LEARNER VIEW ==================== */
        <div className="space-y-5">
          {batches.map((b) => (
            <div key={b.id} className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              {/* Batch Header */}
              <div className="px-5 py-4 bg-slate-50/70 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onNavigate('batch-detail', b.id)}
                      className="font-display text-base font-bold text-slate-900 hover:text-blue-600 cursor-pointer"
                    >
                      {b.batch_name}
                    </button>
                    <span className="font-mono text-xs text-slate-500">{b.batch_code}</span>
                    <span className="text-xs font-medium text-slate-600">· {b.course_short}</span>
                  </div>
                  <div className="text-xs text-slate-500 mt-1">
                    Main Trainer: <span className="font-medium text-slate-700">{b.main_trainer_name}</span>
                    {b.co_trainer_name && (
                      <>
                        {' '}
                        · Co-Trainer: <span className="font-medium text-slate-700">{b.co_trainer_name}</span>
                      </>
                    )}
                    {' '}· Total Learners: <span className="font-mono font-semibold text-slate-800">{b.enrolledCount}</span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {canMarkAttendance && (
                    <button
                      type="button"
                      disabled={openingTodayId === b.id}
                      onClick={() => handleOpenTodayAttendance(b.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-orange-600 hover:bg-orange-700 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                    >
                      <CalendarCheck2 className="w-3.5 h-3.5" />
                      {openingTodayId === b.id ? 'Opening...' : "Today's Attendance"}
                    </button>
                  )}
                  {canAssign && (
                    <button
                      type="button"
                      onClick={() => setAssignModalBatch(b)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                    >
                      <UserPlus className="w-3.5 h-3.5 text-orange-600" />
                      Add Learner to Batch
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onNavigate('batch-detail', b.id)}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-blue-600 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                  >
                    Open Batch
                  </button>
                </div>
              </div>

              {/* Learner Table */}
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-100 text-left text-xs font-semibold text-slate-500">
                      <th className="px-4 py-2.5">Learner ID</th>
                      <th className="px-4 py-2.5">Learner Name</th>
                      <th className="px-3 py-2.5 text-right">Attendance</th>
                      <th className="px-3 py-2.5 text-right">Progress</th>
                      <th className="px-3 py-2.5">Status</th>
                      <th className="px-4 py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {b.learners.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-4 py-6 text-center text-xs text-slate-400">
                          No learners currently assigned to this batch.
                        </td>
                      </tr>
                    ) : (
                      b.learners.map((l) => (
                        <tr key={l.id} className="hover:bg-slate-50/60">
                          <td className="px-4 py-2.5 font-mono text-xs text-slate-500">{l.student_id}</td>
                          <td className="px-4 py-2.5">
                            <button
                              type="button"
                              onClick={() => onNavigate('learner-profile', l.id)}
                              className="font-semibold text-slate-900 hover:text-blue-600 cursor-pointer text-left"
                            >
                              {l.full_name}
                            </button>
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-xs">
                            <span className={l.attendancePct < 75 ? 'text-amber-700 font-bold' : 'text-slate-800'}>
                              {l.attendancePct}%
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-xs font-semibold text-blue-600">
                            {l.courseProgressPct}%
                          </td>
                          <td className="px-3 py-2.5 text-xs text-slate-700">{l.enrollment_status}</td>
                          <td className="px-4 py-2.5 text-right whitespace-nowrap space-x-2">
                            <button
                              type="button"
                              onClick={() => onNavigate('learner-profile', l.id)}
                              className="text-xs font-semibold text-blue-600 hover:underline cursor-pointer"
                            >
                              View
                            </button>
                            {canAssign && (
                              <button
                                type="button"
                                onClick={() => handleRemoveLearnerFromBatch(b.id, l.id, l.full_name)}
                                className="text-xs font-semibold text-red-600 hover:underline cursor-pointer"
                              >
                                Remove
                              </button>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
          <PaginationBar
            page={page}
            pageSize={pageSize}
            total={total}
            currentCount={batches.length}
            label="batches"
            onPageChange={setPage}
          />
        </div>
      )}

      {/* Simplified Add/Edit Batch Modal */}
      {modalOpen && (
        <BatchFormModal
          batch={editingBatch}
          courses={courses}
          trainers={trainers}
          mentors={mentors}
          onClose={() => {
            setModalOpen(false);
            setEditingBatch(null);
          }}
          onSaved={() => {
            setModalOpen(false);
            setEditingBatch(null);
            loadBatches(page);
            onToast('success', editingBatch ? 'Batch updated' : 'Batch created');
          }}
          onError={(m) => onToast('error', m)}
        />
      )}

      {/* Assign Learners to Batch Modal */}
      {assignModalBatch && (
        <AssignLearnersToBatchModal
          batch={assignModalBatch}
          onClose={() => setAssignModalBatch(null)}
          onAssigned={() => {
            setAssignModalBatch(null);
            loadBatches(page);
            onToast('success', 'Learner(s) assigned to batch');
          }}
          onError={(m) => onToast('error', m)}
        />
      )}

      {/* Safe Archive Batch Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl shadow-xl w-full max-w-md p-6 space-y-4 text-xs">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-red-50 border border-red-200 text-red-600 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-4 h-4" />
              </div>
              <div>
                <h3 className="font-display text-base font-bold text-slate-900">Archive Batch: {deleteTarget.batch_name}</h3>
                <p className="text-slate-600 mt-0.5">
                  Archiving preserves all historical sessions, attendance marks, and topic coverage records.
                </p>
              </div>
            </div>
            {!deleteCheck ? (
              <div className="text-slate-500 py-2">Checking linked records...</div>
            ) : (
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1 text-slate-700">
                <div>Active learners currently in batch: <strong className="font-mono">{deleteCheck.activeLearnersCount}</strong></div>
                <div>Recorded sessions: <strong className="font-mono">{deleteCheck.sessionsCount}</strong></div>
                <div>Attendance records preserved: <strong className="font-mono">{deleteCheck.attendanceCount}</strong></div>
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setDeleteTarget(null)} className="px-4 py-2 font-semibold border border-slate-200 rounded-lg text-slate-700 cursor-pointer">
                Cancel
              </button>
              <button
                type="button"
                disabled={!deleteCheck}
                onClick={confirmDeleteBatch}
                className="px-4 py-2 font-semibold bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white rounded-lg cursor-pointer"
              >
                Confirm Archive
              </button>
            </div>
          </div>
        </div>
      )}

      {showImport && (
        <BulkImportModal
          spec={BATCH_IMPORT_SPEC}
          onClose={() => {
            setShowImport(false);
            loadBatches(page);
          }}
          onConfirmImport={async (rows) =>
            apiFetch<{ imported: number; errors: Array<{ row: number; reason: string }> }>('/api/batches/import', {
              method: 'POST',
              body: JSON.stringify({ rows }),
            })
          }
        />
      )}
    </div>
  );
}

function BatchFormModal({
  batch,
  courses,
  trainers,
  mentors,
  onClose,
  onSaved,
  onError,
}: {
  batch: BatchItem | null;
  courses: Array<{ id: number; name: string; short_label: string; is_active?: number }>;
  trainers: Array<{ id: number; full_name: string; trainer_type: string }>;
  mentors: Array<{ id: number; full_name: string }>;
  onClose: () => void;
  onSaved: () => void;
  onError: (m: string) => void;
}) {
  const mainTrainers = trainers.filter((t) => t.trainer_type === 'main_trainer');
  const coTrainers = trainers.filter((t) => t.trainer_type === 'co_trainer');

  const today = new Date(Date.now()+330*60_000).toISOString().slice(0,10);
  const [form, setForm] = useState({
    batchName: batch?.batch_name || '',
    batchCode: batch?.batch_code || '',
    courseId: String(batch?.course_id || courses[0]?.id || ''),
    mainTrainerId: String(batch?.main_trainer_id || mainTrainers[0]?.id || ''),
    coTrainerId: batch?.co_trainer_id ? String(batch.co_trainer_id) : '',
    mentorId: batch?.mentor_id ? String(batch.mentor_id) : '',
    classStartDate: batch?.class_start_date || today,
    enrollmentStartDate: batch?.enrollment_start_date || today,
    enrollmentClosingDate: batch?.enrollment_closing_date || today,
    expectedCompletionDate: batch?.expected_completion_date || '2027-06-30',
    classDays: batch?.class_days || 'Mon, Wed, Fri',
    startTime: batch?.start_time || '19:00',
    endTime: batch?.end_time || '21:00',
    batchStatus: batch?.batch_status || 'Active',
    maxCapacity: String(batch?.max_capacity || 25),
    trainingMode: batch?.training_mode || 'Online',
    description: batch?.description || '',
  });
  const [saving, setSaving] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      if (batch) {
        await apiFetch(`/api/batches/${batch.id}`, { method: 'PATCH', body: JSON.stringify(form) });
      } else {
        await apiFetch('/api/batches', { method: 'POST', body: JSON.stringify(form) });
      }
      onSaved();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to save batch');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <form
        onSubmit={submit}
        className="bg-white border border-slate-200 rounded-xl shadow-xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden"
      >
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h3 className="font-display text-base font-bold text-slate-900">
              {batch ? `Edit Batch · ${batch.batch_code}` : 'Create New Batch'}
            </h3>
            <p className="text-xs text-slate-500">Training cohort configuration and trainer assignment</p>
          </div>
          <button type="button" onClick={onClose} className="text-xs text-slate-500 hover:text-slate-800 cursor-pointer">
            Close
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-5">
          {/* Required Fields */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Batch Name *</label>
              <input
                required
                value={form.batchName}
                onChange={(e) => setForm({ ...form, batchName: e.target.value })}
                placeholder="e.g. Linux Batch 04"
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Batch Code (Auto if blank)</label>
              <input
                disabled={Boolean(batch)}
                value={form.batchCode}
                onChange={(e) => setForm({ ...form, batchCode: e.target.value })}
                placeholder="Auto-generated"
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg font-mono disabled:bg-slate-50"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Course *</label>
              <select
                required
                value={form.courseId}
                onChange={(e) => setForm({ ...form, courseId: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
              >
                {courses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}{Number(c.is_active)===0?' (inactive: activate to enroll in CRM)':''}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Main Trainer *</label>
              <select
                required
                value={form.mainTrainerId}
                onChange={(e) => setForm({ ...form, mainTrainerId: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
              >
                {mainTrainers.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.full_name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Start Date *</label>
              <input
                required
                type="date"
                value={form.classStartDate}
                onChange={(e) => setForm({ ...form, classStartDate: e.target.value, enrollmentClosingDate: !batch && form.enrollmentClosingDate === form.classStartDate ? (e.target.value>today?e.target.value:today) : form.enrollmentClosingDate })}
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Expected End Date *</label>
              <input
                required
                type="date"
                value={form.expectedCompletionDate}
                onChange={(e) => setForm({ ...form, expectedCompletionDate: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Enrollment Opens *</label>
              <input required type="date" value={form.enrollmentStartDate}
                onChange={(e)=>setForm({...form,enrollmentStartDate:e.target.value})}
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Enrollment Closes *</label>
              <input required type="date" min={form.enrollmentStartDate} value={form.enrollmentClosingDate}
                onChange={(e)=>setForm({...form,enrollmentClosingDate:e.target.value})}
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg" />
            </div>
            <p className="sm:col-span-2 text-xs text-slate-500">CRM can select this batch only while enrollments are open, the mapped course and trainer are active, and seats are available. Edit the closing date to allow late admissions.</p>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Class Days *</label>
              <input
                required
                value={form.classDays}
                onChange={(e) => setForm({ ...form, classDays: e.target.value })}
                placeholder="Mon, Wed, Fri"
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Start Time *</label>
                <input
                  required
                  type="time"
                  value={form.startTime}
                  onChange={(e) => setForm({ ...form, startTime: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">End Time *</label>
                <input
                  required
                  type="time"
                  value={form.endTime}
                  onChange={(e) => setForm({ ...form, endTime: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                />
              </div>
            </div>
          </div>

          {/* Optional Fields */}
          <div className="pt-4 border-t border-slate-100">
            <div className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-3">Optional Details</div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Co-Trainer</label>
                <select
                  value={form.coTrainerId}
                  onChange={(e) => setForm({ ...form, coTrainerId: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                >
                  <option value="">None</option>
                  {coTrainers.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.full_name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Mentor</label>
                <select
                  value={form.mentorId}
                  onChange={(e) => setForm({ ...form, mentorId: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                >
                  <option value="">None</option>
                  {mentors.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.full_name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Status</label>
                <select
                  value={form.batchStatus}
                  onChange={(e) => setForm({ ...form, batchStatus: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                >
                  <option value="Active">Active</option>
                  <option value="Upcoming">Upcoming</option>
                  <option value="Paused">Paused</option>
                  <option value="Completed">Completed</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Max Capacity</label>
                <input
                  type="number"
                  min={1}
                  value={form.maxCapacity}
                  onChange={(e) => setForm({ ...form, maxCapacity: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Training Mode</label>
                <select
                  value={form.trainingMode}
                  onChange={(e) => setForm({ ...form, trainingMode: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                >
                  <option value="Online">Online</option>
                  <option value="Offline">Offline</option>
                  <option value="Hybrid">Hybrid</option>
                </select>
              </div>
              <div className="sm:col-span-3">
                <label className="block text-xs font-semibold text-slate-600 mb-1">Description</label>
                <textarea
                  rows={2}
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                />
              </div>
            </div>
          </div>
        </div>

        <div className="px-6 py-3.5 border-t border-slate-200 bg-slate-50 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold border border-slate-200 bg-white rounded-lg text-slate-700 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 text-xs font-semibold bg-orange-600 hover:bg-orange-700 text-white rounded-lg cursor-pointer"
          >
            {saving ? 'Saving...' : batch ? 'Save Batch' : 'Create Batch'}
          </button>
        </div>
      </form>
    </div>
  );
}

function AssignLearnersToBatchModal({
  batch,
  onClose,
  onAssigned,
  onError,
}: {
  batch: { id: number; batch_name: string };
  onClose: () => void;
  onAssigned: () => void;
  onError: (m: string) => void;
}) {
  const [learners, setLearners] = useState<Array<{ id: number; student_id: string; full_name: string; batch_name: string | null }>>([]);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    apiFetch<{ learners: typeof learners }>('/api/learners?pageSize=100')
      .then((res) => setLearners(res.learners))
      .catch(() => {});
  }, []);

  const filtered = learners.filter(
    (l) =>
      !search ||
      l.full_name.toLowerCase().includes(search.toLowerCase()) ||
      l.student_id.toLowerCase().includes(search.toLowerCase())
  );

  async function submit() {
    if (selectedIds.length === 0) return;
    setSaving(true);
    try {
      await apiFetch(`/api/batches/${batch.id}/learners`, {
        method: 'POST',
        body: JSON.stringify({ learnerIds: selectedIds }),
      });
      onAssigned();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to assign learners');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl shadow-xl w-full max-w-lg max-h-[85vh] flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h3 className="font-display text-base font-bold text-slate-900">Assign Learners to {batch.batch_name}</h3>
            <p className="text-xs text-slate-500">Transferring a learner updates their active batch while preserving history.</p>
          </div>
          <button type="button" onClick={onClose} className="text-xs text-slate-500 cursor-pointer">
            Close
          </button>
        </div>
        <div className="p-4 border-b border-slate-100">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search learners..."
            className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
          />
        </div>
        <div className="p-4 overflow-y-auto flex-1 divide-y divide-slate-100">
          {filtered.map((l) => {
            const checked = selectedIds.includes(l.id);
            return (
              <label key={l.id} className="py-2.5 flex items-center justify-between gap-3 cursor-pointer text-xs">
                <div className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() =>
                      setSelectedIds((prev) => (checked ? prev.filter((x) => x !== l.id) : [...prev, l.id]))
                    }
                  />
                  <div>
                    <div className="font-semibold text-slate-900">{l.full_name}</div>
                    <div className="text-slate-500 font-mono">{l.student_id}</div>
                  </div>
                </div>
                <span className="text-slate-500">{l.batch_name || 'Unassigned'}</span>
              </label>
            );
          })}
        </div>
        <div className="px-6 py-3.5 border-t border-slate-200 bg-slate-50 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="px-4 py-2 text-xs font-semibold border border-slate-200 bg-white rounded-lg cursor-pointer">
            Cancel
          </button>
          <button
            type="button"
            disabled={selectedIds.length === 0 || saving}
            onClick={submit}
            className="px-4 py-2 text-xs font-semibold bg-orange-600 disabled:opacity-50 text-white rounded-lg cursor-pointer"
          >
            {saving ? 'Assigning...' : `Assign Selected (${selectedIds.length})`}
          </button>
        </div>
      </div>
    </div>
  );
}

function BatchDetailPanel({
  user,
  batchId,
  trainers,
  mentors,
  allBatches,
  onBack,
  onNavigate,
  onToast,
  onUpdated,
}: {
  user: AuthUser;
  batchId: number;
  trainers: Array<{ id: number; full_name: string; trainer_type: string }>;
  mentors: Array<{ id: number; full_name: string }>;
  allBatches: BatchItem[];
  onBack: () => void;
  onNavigate: (view: AppView, entityId?: number) => void;
  onToast: (type: 'success' | 'error' | 'info', text: string) => void;
  onUpdated: () => void;
}) {
  const [detail, setDetail] = useState<Record<string, unknown> | null>(null);
  const [showAssign, setShowAssign] = useState(false);
  const [openingToday, setOpeningToday] = useState(false);

  const canEdit = hasClientPermission(user, 'batches', 'edit');
  const canAssign = hasClientPermission(user, 'batches', 'manage_assignments');
  const canMarkAttendance = hasClientPermission(user, 'attendance', 'edit');

  function load() {
    apiFetch<Record<string, unknown>>(`/api/batches/${batchId}`)
      .then((res) => setDetail(res))
      .catch((err) => onToast('error', err.message));
  }

  useEffect(() => {
    load();
  }, [batchId]);

  if (!detail) return <div className="p-8 bg-white border border-slate-200 rounded-xl animate-pulse h-64" />;

  const b = detail.batch as Record<string, unknown>;
  const learners = (detail.learners || []) as Array<BatchLearnerItem>;
  const sessions = (detail.sessions || []) as Array<Record<string, unknown>>;
  const staffHistory = (detail.staffHistory || []) as Array<Record<string, unknown>>;
  const syllabusTopics = (detail.syllabusTopics || []) as Array<Record<string, unknown>>;
  const attendanceStats = (detail.attendanceStats || {
    totalSessions: sessions.length,
    completedSessions: 0,
    totalPresent: 0,
    totalAbsent: 0,
    totalLate: 0,
    totalExcused: 0,
    avgAttendancePct: 0,
  }) as {
    totalSessions: number;
    completedSessions: number;
    totalPresent: number;
    totalAbsent: number;
    totalLate: number;
    totalExcused: number;
    avgAttendancePct: number;
  };

  const coveredCount = syllabusTopics.filter((t) => Number(t.is_covered) === 1).length;
  const progressPct = syllabusTopics.length > 0 ? Math.round((coveredCount / syllabusTopics.length) * 100) : 0;

  async function openTodaysAttendance() {
    setOpeningToday(true);
    try {
      const res = await apiFetch<{ sessionId: number }>(`/api/batches/${batchId}/today-session`, { method: 'POST' });
      onNavigate('session-detail', res.sessionId);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : "Unable to open today's session");
    } finally {
      setOpeningToday(false);
    }
  }

  async function updateBatch(payload: Record<string, unknown>) {
    try {
      await apiFetch(`/api/batches/${batchId}`, { method: 'PATCH', body: JSON.stringify(payload) });
      onToast('success', 'Batch updated.');
      load();
      onUpdated();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Update failed');
    }
  }

  async function removeLearner(learnerId: number) {
    try {
      await apiFetch(`/api/batches/${batchId}/learners/${learnerId}`, { method: 'DELETE' });
      onToast('success', 'Learner removed from batch.');
      load();
      onUpdated();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to remove learner');
    }
  }

  async function transferLearner(learnerId: number, targetBatchId: number) {
    if (!targetBatchId) return;
    try {
      await apiFetch(`/api/batches/${targetBatchId}/learners`, {
        method: 'POST',
        body: JSON.stringify({ learnerId }),
      });
      onToast('success', 'Learner transferred.');
      load();
      onUpdated();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Transfer failed');
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to Batches
        </button>

        <div className="flex flex-wrap items-center gap-2">
          {canMarkAttendance && (
            <button
              type="button"
              disabled={openingToday}
              onClick={openTodaysAttendance}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white rounded-lg cursor-pointer"
            >
              <CalendarCheck2 className="w-3.5 h-3.5" />
              {openingToday ? 'Opening...' : "Take Today's Attendance"}
            </button>
          )}
          <button
            type="button"
            onClick={() => downloadAuthenticatedFile(`/api/batches/${batchId}/report`, `${b.batch_code}-report.csv`)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border border-slate-200 rounded-lg bg-white hover:bg-slate-50 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export Batch Report
          </button>
          {canAssign && (
            <button
              type="button"
              onClick={() => setShowAssign(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-orange-600 hover:bg-orange-700 text-white rounded-lg cursor-pointer"
            >
              <Users className="w-3.5 h-3.5" />
              Add Learners
            </button>
          )}
        </div>
      </div>

      {/* Header Card */}
      <div className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="text-xs font-mono text-slate-500">
              {String(b.batch_code)} · {String(b.course_name)} ({String(b.syllabus_version)})
            </div>
            <h1 className="font-display text-2xl font-bold text-slate-900 mt-0.5">{String(b.batch_name)}</h1>
            <div className="text-xs text-slate-600 mt-1">
              {String(b.class_days)} · {String(b.start_time)}–{String(b.end_time)} · {String(b.training_mode)} · Start{' '}
              <span className="font-mono">{String(b.class_start_date)}</span>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 sm:gap-6">
            <div>
              <div className="text-[11px] text-slate-500">Learners</div>
              <div className="font-display text-xl font-bold text-slate-900 tabular-nums">{learners.length}</div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500">Sessions</div>
              <div className="font-display text-xl font-bold text-slate-900 tabular-nums">{attendanceStats.completedSessions}/{sessions.length}</div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500">Topics Covered</div>
              <div className="font-display text-xl font-bold text-slate-900 tabular-nums">
                {coveredCount}/{syllabusTopics.length}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500">Progress</div>
              <div className="font-display text-xl font-bold text-blue-600 tabular-nums">{progressPct}%</div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500">Avg Attendance</div>
              <div className={`font-display text-xl font-bold tabular-nums ${attendanceStats.avgAttendancePct < 75 && attendanceStats.totalPresent + attendanceStats.totalAbsent > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
                {attendanceStats.avgAttendancePct}%
              </div>
            </div>
          </div>
        </div>

        <div className="mt-4 pt-3 border-t border-slate-100 flex flex-wrap items-center gap-4 text-xs text-slate-600 tabular-nums">
          <span>Present Marks: <strong className="text-emerald-700">{attendanceStats.totalPresent}</strong></span>
          <span>Absent Marks: <strong className="text-red-600">{attendanceStats.totalAbsent}</strong></span>
          <span>Late Marks: <strong className="text-amber-700">{attendanceStats.totalLate}</strong></span>
          <span>Excused Marks: <strong className="text-slate-700">{attendanceStats.totalExcused}</strong></span>
        </div>

        {/* Trainer Assignment Bar */}
        {canEdit && (
          <div className="mt-5 pt-5 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Status</label>
              <select
                value={String(b.batch_status)}
                onChange={(e) => updateBatch({ batchStatus: e.target.value })}
                className="w-full border border-slate-200 rounded-lg px-2.5 py-2 bg-white"
              >
                {['Active', 'Upcoming', 'Paused', 'Completed', 'Cancelled'].map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Main Trainer</label>
              <select
                value={String(b.main_trainer_id || '')}
                onChange={(e) => updateBatch({ mainTrainerId: Number(e.target.value) })}
                className="w-full border border-slate-200 rounded-lg px-2.5 py-2 bg-white"
              >
                {trainers
                  .filter((t) => t.trainer_type === 'main_trainer')
                  .map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.full_name}
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Co-Trainer</label>
              <select
                value={String(b.co_trainer_id || '')}
                onChange={(e) => updateBatch({ coTrainerId: e.target.value ? Number(e.target.value) : null })}
                className="w-full border border-slate-200 rounded-lg px-2.5 py-2 bg-white"
              >
                <option value="">None</option>
                {trainers
                  .filter((t) => t.trainer_type === 'co_trainer')
                  .map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.full_name}
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Mentor</label>
              <select
                value={String(b.mentor_id || '')}
                onChange={(e) => updateBatch({ mentorId: e.target.value ? Number(e.target.value) : null })}
                className="w-full border border-slate-200 rounded-lg px-2.5 py-2 bg-white"
              >
                <option value="">None</option>
                {mentors.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.full_name}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}
      </div>

      {/* Learners + Sessions */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <h2 className="font-display text-base font-bold text-slate-900 mb-3">Batch Learners ({learners.length})</h2>
          <div className="max-h-80 overflow-y-auto divide-y divide-slate-100 text-xs">
            {learners.length === 0 ? (
              <p className="text-slate-500 py-4">No learners assigned yet.</p>
            ) : (
              learners.map((l) => (
                <div key={l.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <button
                      type="button"
                      onClick={() => onNavigate('learner-profile', l.id)}
                      className="font-semibold text-slate-900 hover:text-blue-600 cursor-pointer"
                    >
                      {l.full_name}
                    </button>
                    <div className="text-slate-500 font-mono">
                      {l.student_id} · Att {l.attendancePct}% · Prog {l.courseProgressPct}%
                    </div>
                  </div>
                  {canAssign && (
                    <div className="flex items-center gap-2">
                      <select
                        defaultValue=""
                        onChange={(e) => transferLearner(l.id, Number(e.target.value))}
                        className="border border-slate-200 rounded px-1.5 py-1 text-[11px] bg-slate-50"
                      >
                        <option value="">Transfer...</option>
                        {allBatches
                          .filter((x) => x.id !== batchId)
                          .map((x) => (
                            <option key={x.id} value={x.id}>
                              {x.batch_name}
                            </option>
                          ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => removeLearner(l.id)}
                        className="text-red-600 font-semibold hover:underline cursor-pointer"
                      >
                        Remove
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <h2 className="font-display text-base font-bold text-slate-900 mb-3">Session History &amp; Attendance ({sessions.length})</h2>
          <div className="max-h-80 overflow-y-auto divide-y divide-slate-100 text-xs">
            {sessions.length === 0 ? (
              <p className="text-slate-500 py-4">No sessions conducted yet.</p>
            ) : (
              sessions.map((s) => (
                <div key={String(s.id)} className="py-2.5 flex items-center justify-between gap-2">
                  <div>
                    <button
                      type="button"
                      onClick={() => onNavigate('session-detail', Number(s.id))}
                      className="font-semibold text-slate-900 hover:text-blue-600 cursor-pointer text-left"
                    >
                      {String(s.session_title)}
                    </button>
                    <div className="text-slate-500 font-mono">
                      {String(s.session_date)} · {String(s.main_trainer_name)} · {String(s.topics_count)} topic(s)
                    </div>
                    <div className="text-[11px] font-mono tabular-nums mt-0.5">
                      {Number(s.attendance_submitted) === 1 ? (
                        <span className="text-slate-600">
                          <span className="text-emerald-700 font-semibold">{String(s.present_count || 0)}P</span> /{' '}
                          <span className="text-amber-700 font-semibold">{String(s.late_count || 0)}L</span> /{' '}
                          <span className="text-red-600 font-semibold">{String(s.absent_count || 0)}A</span>
                          {Number(s.excused_count || 0) > 0 ? ` / ${String(s.excused_count)}E` : ''}
                        </span>
                      ) : (
                        <span className="text-amber-700">Attendance pending</span>
                      )}
                    </div>
                  </div>
                  <span className="font-medium text-slate-700 shrink-0">{String(s.session_status)}</span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Syllabus Coverage & Trainer Assignment History */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <h2 className="font-display text-base font-bold text-slate-900 mb-3">
            Topics Covered ({coveredCount}/{syllabusTopics.length})
          </h2>
          <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 text-xs">
            {syllabusTopics.map((t) => (
              <div key={String(t.id)} className="py-2 flex items-center justify-between gap-2">
                <div>
                  <div className="font-medium text-slate-800">{String(t.title)}</div>
                  <div className="text-slate-400">{String(t.module_name)}</div>
                </div>
                <span className={`font-semibold ${Number(t.is_covered) === 1 ? 'text-emerald-700' : 'text-slate-400'}`}>
                  {Number(t.is_covered) === 1 ? 'Covered' : 'Pending'}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <h2 className="font-display text-base font-bold text-slate-900 mb-3">Trainer Assignment History</h2>
          <div className="divide-y divide-slate-100 text-xs">
            {staffHistory.map((h) => (
              <div key={String(h.id)} className="py-2.5 flex items-center justify-between gap-2">
                <div>
                  <div className="font-semibold text-slate-800">
                    {String(h.trainer_name || h.mentor_name || 'Staff')} · {String(h.staff_role)}
                  </div>
                  <div className="text-slate-500">{String(h.notes || '')}</div>
                </div>
                <div className="text-right font-mono text-slate-500">
                  {String(h.assigned_from)}
                  <div>{Number(h.is_current) === 1 ? 'Current' : `Ended ${String(h.assigned_to || '')}`}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {showAssign && (
        <AssignLearnersToBatchModal
          batch={{ id: batchId, batch_name: String(b.batch_name) }}
          onClose={() => setShowAssign(false)}
          onAssigned={() => {
            setShowAssign(false);
            load();
            onUpdated();
            onToast('success', 'Learner(s) added to batch');
          }}
          onError={(m) => onToast('error', m)}
        />
      )}
    </div>
  );
}
