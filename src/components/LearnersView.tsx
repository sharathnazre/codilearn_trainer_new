import React, { useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Download,
  Filter,
  Plus,
  Search,
  Upload,
  X,
} from 'lucide-react';
import { apiFetch, downloadAuthenticatedFile } from '../lib/api';
import { AuthAvatar } from './AuthAvatar';
import { BulkImportModal, type ImportTemplateSpec } from './BulkImportModal';
import { PaginationBar } from './PaginationBar';
import { hasClientPermission, type AppView, type AuthUser } from '../types';

interface LearnersViewProps {
  user: AuthUser;
  onNavigate: (view: AppView, entityId?: number, initialTab?: string) => void;
  onToast: (type: 'success' | 'error' | 'info', text: string) => void;
}

interface LearnerRow {
  id: number;
  student_id: string;
  crm_package_id?: string | null;
  full_name: string;
  email: string;
  phone: string;
  profile_photo?: string;
  course_id: number;
  course_name: string;
  course_short: string;
  current_batch_id: number | null;
  batch_name: string | null;
  preferred_language: string;
  training_mode: string;
  main_trainer_name: string | null;
  co_trainer_name: string | null;
  mentor_name: string | null;
  enrollment_date: string;
  attendancePct: number;
  courseProgressPct: number;
  enrollment_status: string;
  internal_remarks?: string;
}

const LEARNER_IMPORT_SPEC: ImportTemplateSpec = {
  title: 'Bulk Import Learners (Excel / CSV)',
  subtitle: 'Upload .xlsx or .csv to register learners and auto-assign batch trainers.',
  templateFilename: 'codilearn-learners-template.csv',
  headers: ['Full Name', 'Email', 'Phone', 'Course', 'Batch', 'Mode'],
  requiredColumns: ['Full Name', 'Email', 'Phone'],
  uniqueKeyColumn: 'Email',
  sampleRows: [
    ['Kiran Kumar', 'kiran.k@student.codilearn.com', '+91 90009 88101', 'Linux Administration', 'Linux Batch 01', 'Online'],
    ['Anusha Devi', 'anusha.d@student.codilearn.com', '+91 90009 88102', 'Cloud & DevOps', 'DevOps Batch 02', 'Hybrid'],
  ],
};

export function LearnersView({ user, onNavigate, onToast }: LearnersViewProps) {
  const [learners, setLearners] = useState<LearnerRow[]>([]);
  const [counts, setCounts] = useState({ all: 0, active: 0, lowAttendance: 0, inactive: 0 });
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const pageSize = 15;

  const [q, setQ] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [sortBy, setSortBy] = useState('id');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [loading, setLoading] = useState(true);

  const [courses, setCourses] = useState<Array<{ id: number; name: string; short_label: string }>>([]);
  const [batches, setBatches] = useState<Array<{ id: number; batch_name: string; course_id: number; main_trainer_name?: string }>>([]);
  const [trainers, setTrainers] = useState<Array<{ id: number; full_name: string; trainer_type: string }>>([]);

  const [courseId, setCourseId] = useState('');
  const [batchId, setBatchId] = useState('');
  const [trainerId, setTrainerId] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [attendanceFilter, setAttendanceFilter] = useState('');

  const [addModalOpen, setAddModalOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [actionModal, setActionModal] = useState<{
    learner: LearnerRow;
    mode: 'edit' | 'batch' | 'deactivate';
  } | null>(null);

  const canCreate = hasClientPermission(user, 'learners', 'create');
  const canEdit = hasClientPermission(user, 'learners', 'edit');
  const canDelete = hasClientPermission(user, 'learners', 'delete');
  const canExport = hasClientPermission(user, 'learners', 'export');

  useEffect(() => {
    apiFetch<{ courses: typeof courses }>('/api/courses').then((r) => setCourses(r.courses)).catch(() => {});
    apiFetch<{ batches: typeof batches }>('/api/batches').then((r) => setBatches(r.batches)).catch(() => {});
    apiFetch<{ trainers: typeof trainers }>('/api/staff').then((r) => setTrainers(r.trainers)).catch(() => {});
  }, []);

  function buildQueryParams(includePaging = true) {
    const p = new URLSearchParams();
    if (q.trim()) p.set('q', q.trim());
    if (courseId) p.set('courseId', courseId);
    if (batchId) p.set('batchId', batchId);
    if (trainerId) p.set('trainerId', trainerId);
    if (statusFilter) p.set('status', statusFilter);
    if (attendanceFilter) p.set('attendanceFilter', attendanceFilter);
    p.set('sortBy', sortBy);
    p.set('sortDir', sortDir);
    if (includePaging) {
      p.set('page', String(page));
      p.set('pageSize', String(pageSize));
    }
    return p;
  }

  function loadLearners() {
    setLoading(true);
    const p = buildQueryParams(true);
    apiFetch<{ learners: LearnerRow[]; total: number; counts: typeof counts }>(`/api/learners?${p.toString()}`)
      .then((res) => {
        setLearners(res.learners);
        setTotal(res.total);
        setCounts(res.counts);
      })
      .catch((err) => onToast('error', err.message))
      .finally(() => setLoading(false));
  }

  useEffect(() => {
    const timer = setTimeout(loadLearners, 120);
    return () => clearTimeout(timer);
  }, [q, courseId, batchId, trainerId, statusFilter, attendanceFilter, sortBy, sortDir, page]);

  function clearFilters() {
    setCourseId('');
    setBatchId('');
    setTrainerId('');
    setStatusFilter('');
    setAttendanceFilter('');
    setQ('');
    setPage(1);
  }

  function toggleSort(col: string) {
    if (sortBy === col) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortBy(col);
      setSortDir('asc');
    }
  }

  async function handleExportCsv() {
    try {
      const p = buildQueryParams(false);
      await downloadAuthenticatedFile(`/api/learners/export?${p.toString()}`, 'codilearn-learners.csv');
      onToast('success', 'Exported learner records to CSV.');
    } catch (err: unknown) {
      onToast('error', err instanceof Error ? err.message : 'Export failed');
    }
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 tracking-tight">Learners</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Track active learners, batch allocations, attendance health, and course progress.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canExport && (
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 rounded-lg whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </button>
          )}
          {canCreate && (
            <>
              <button
                type="button"
                onClick={() => setImportModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 rounded-lg whitespace-nowrap cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                Import Excel / CSV
              </button>
              <button
                type="button"
                onClick={() => setAddModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-orange-600 hover:bg-orange-700 text-white rounded-lg whitespace-nowrap cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Add Learner
              </button>
            </>
          )}
        </div>
      </div>

      {/* Quick Filter Chips + Search */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <FilterTab
              label="All Learners"
              count={counts.all}
              active={!statusFilter && !attendanceFilter}
              onClick={() => {
                setStatusFilter('');
                setAttendanceFilter('');
                setPage(1);
              }}
            />
            <FilterTab
              label="Active"
              count={counts.active}
              active={statusFilter === 'Active' && !attendanceFilter}
              onClick={() => {
                setStatusFilter('Active');
                setAttendanceFilter('');
                setPage(1);
              }}
            />
            <FilterTab
              label="Low Attendance (<75%)"
              count={counts.lowAttendance}
              active={attendanceFilter === 'low'}
              onClick={() => {
                setStatusFilter('');
                setAttendanceFilter('low');
                setPage(1);
              }}
            />
            <FilterTab
              label="Inactive"
              count={counts.inactive}
              active={statusFilter === 'Inactive'}
              onClick={() => {
                setStatusFilter('Inactive');
                setAttendanceFilter('');
                setPage(1);
              }}
            />
          </div>

          <button
            type="button"
            onClick={() => setFiltersOpen((o) => !o)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-lg text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
          >
            <Filter className="w-3.5 h-3.5" />
            Filters
            {filtersOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
        </div>

        {/* Search Input */}
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(1);
            }}
            placeholder="Search by learner name, ID, email, phone, batch, or trainer..."
            className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-blue-600"
          />
        </div>

        {filtersOpen && (
          <div className="pt-3 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
            <select value={batchId} onChange={(e) => { setBatchId(e.target.value); setPage(1); }} className="border border-slate-200 rounded-lg px-2.5 py-2 bg-slate-50">
              <option value="">All Batches</option>
              {batches.map((b) => <option key={b.id} value={b.id}>{b.batch_name}</option>)}
            </select>
            <select value={courseId} onChange={(e) => { setCourseId(e.target.value); setPage(1); }} className="border border-slate-200 rounded-lg px-2.5 py-2 bg-slate-50">
              <option value="">All Courses</option>
              {courses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <select value={trainerId} onChange={(e) => { setTrainerId(e.target.value); setPage(1); }} className="border border-slate-200 rounded-lg px-2.5 py-2 bg-slate-50">
              <option value="">All Trainers</option>
              {trainers.map((t) => <option key={t.id} value={t.id}>{t.full_name}</option>)}
            </select>
            <select value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }} className="border border-slate-200 rounded-lg px-2.5 py-2 bg-slate-50">
              <option value="">All Statuses</option>
              {['Active', 'Completed', 'Paused', 'Inactive'].map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
            <div className="flex items-center justify-between gap-2">
              <select value={attendanceFilter} onChange={(e) => { setAttendanceFilter(e.target.value); setPage(1); }} className="flex-1 border border-slate-200 rounded-lg px-2.5 py-2 bg-slate-50">
                <option value="">Any Attendance</option>
                <option value="low">Low (&lt; 75%)</option>
                <option value="good">Good (&ge; 75%)</option>
              </select>
              <button type="button" onClick={clearFilters} className="text-xs font-medium text-orange-600 hover:underline whitespace-nowrap cursor-pointer">
                Reset
              </button>
            </div>
          </div>
        )}

        {/* Desktop Sticky-Header Learners Table */}
        <div className="hidden md:block max-h-[65vh] overflow-auto border border-slate-200 rounded-lg">
          <table className="w-full text-xs text-left whitespace-nowrap">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 sticky top-0 z-10">
              <tr>
                <SortableTh label="ID" col="student_id" sortBy={sortBy} sortDir={sortDir} onSort={toggleSort} />
                <SortableTh label="Learner Name" col="full_name" sortBy={sortBy} sortDir={sortDir} onSort={toggleSort} />
                <SortableTh label="Batch" col="batch_name" sortBy={sortBy} sortDir={sortDir} onSort={toggleSort} />
                <SortableTh label="Course" col="course_short" sortBy={sortBy} sortDir={sortDir} onSort={toggleSort} />
                <th className="px-3 py-2.5 font-semibold">Trainer</th>
                <SortableTh label="Attendance" col="attendancePct" sortBy={sortBy} sortDir={sortDir} onSort={toggleSort} align="right" />
                <SortableTh label="Progress" col="courseProgressPct" sortBy={sortBy} sortDir={sortDir} onSort={toggleSort} align="right" />
                <th className="px-3 py-2.5 font-semibold">Status</th>
                <th className="px-3 py-2.5 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {loading ? (
                [1, 2, 3, 4].map((i) => (
                  <tr key={i}>
                    <td colSpan={9} className="px-3 py-3.5">
                      <div className="h-4 bg-slate-100 rounded animate-pulse" />
                    </td>
                  </tr>
                ))
              ) : learners.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-10 text-center text-slate-500">
                    No learners match your current filter selection.
                  </td>
                </tr>
              ) : (
                learners.map((l) => (
                  <tr key={l.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="px-3 py-2.5 font-mono text-slate-600 tabular-nums">{l.student_id}{l.crm_package_id&&<div className="text-[10px] text-indigo-600">Package CRM-{l.crm_package_id}</div>}</td>
                    <td className="px-3 py-2.5">
                      <div className="flex items-center gap-2.5">
                        <AuthAvatar photo={l.profile_photo} name={l.full_name} size="sm" />
                        <div className="min-w-0">
                          <button
                            type="button"
                            onClick={() => onNavigate('learner-profile', l.id)}
                            className="font-semibold text-slate-900 hover:text-blue-600 cursor-pointer text-left block"
                          >
                            {l.full_name}
                          </button>
                          <div className="text-[11px] text-slate-500 truncate max-w-[200px]">{l.email}</div>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-slate-700">{l.batch_name || 'Unassigned'}</td>
                    <td className="px-3 py-2.5 text-slate-700">{l.course_short}</td>
                    <td className="px-3 py-2.5 text-slate-700">
                      {l.main_trainer_name || '—'}
                      {l.co_trainer_name && <span className="text-slate-400"> · {l.co_trainer_name}</span>}
                    </td>
                    <td className={`px-3 py-2.5 text-right font-mono font-semibold tabular-nums ${l.attendancePct < 75 ? 'text-red-600' : 'text-slate-900'}`}>
                      {l.attendancePct}%
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono font-semibold text-blue-600 tabular-nums">
                      {l.courseProgressPct}%
                    </td>
                    <td className={`px-3 py-2.5 font-medium ${l.enrollment_status === 'Inactive' || l.enrollment_status === 'Cancelled' ? 'text-red-600' : l.enrollment_status === 'Active' ? 'text-emerald-700' : 'text-slate-700'}`}>
                      {l.enrollment_status}
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <div className="inline-flex items-center gap-2.5">
                        <button
                          type="button"
                          onClick={() => onNavigate('learner-profile', l.id)}
                          className="text-blue-600 hover:underline font-medium cursor-pointer"
                        >
                          View
                        </button>
                        {canEdit && (
                          <>
                            <button
                              type="button"
                              onClick={() => setActionModal({ learner: l, mode: 'edit' })}
                              className="text-slate-700 hover:text-slate-900 hover:underline font-medium cursor-pointer"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => setActionModal({ learner: l, mode: 'batch' })}
                              className="text-slate-700 hover:text-slate-900 hover:underline font-medium cursor-pointer"
                            >
                              Transfer
                            </button>
                          </>
                        )}
                        {canDelete && l.enrollment_status !== 'Inactive' && (
                          <button
                            type="button"
                            onClick={() => setActionModal({ learner: l, mode: 'deactivate' })}
                            className="text-red-600 hover:underline font-medium cursor-pointer"
                          >
                            Deactivate
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Mobile Learners Cards */}
        <div className="md:hidden divide-y divide-slate-100 border border-slate-200 rounded-lg bg-white">
          {loading ? (
            <div className="p-4 text-xs text-slate-500">Loading learners...</div>
          ) : learners.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">No learners match your current filter selection.</div>
          ) : (
            learners.map((l) => (
              <div key={l.id} className="p-4 space-y-2.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <AuthAvatar photo={l.profile_photo} name={l.full_name} size="sm" />
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => onNavigate('learner-profile', l.id)}
                        className="font-semibold text-sm text-slate-900 hover:text-blue-600 text-left truncate block cursor-pointer"
                      >
                        {l.full_name}
                      </button>
                      <div className="text-[11px] font-mono text-slate-500">{l.student_id}{l.crm_package_id&&<span className="ml-2 text-indigo-600">Package CRM-{l.crm_package_id}</span>}</div>
                    </div>
                  </div>
                  <span className={`font-semibold shrink-0 ${l.enrollment_status === 'Inactive' || l.enrollment_status === 'Cancelled' ? 'text-red-600' : 'text-emerald-700'}`}>
                    {l.enrollment_status}
                  </span>
                </div>

                <div className="text-slate-600 space-y-0.5">
                  <div className="truncate">{l.email} · {l.phone}</div>
                  <div>{l.course_short} · {l.batch_name || 'Unassigned'}</div>
                  {l.main_trainer_name && <div>Trainer: {l.main_trainer_name}</div>}
                </div>

                <div className="flex items-center gap-4 text-[11px] tabular-nums">
                  <span className={l.attendancePct < 75 ? 'text-red-600 font-semibold' : 'text-slate-700'}>
                    Attendance: <strong className="font-mono">{l.attendancePct}%</strong>
                  </span>
                  <span className="text-blue-600 font-semibold">
                    Progress: <strong className="font-mono">{l.courseProgressPct}%</strong>
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => onNavigate('learner-profile', l.id)}
                    className="px-2.5 py-1.5 bg-blue-50 text-blue-700 font-medium rounded-lg cursor-pointer min-h-[34px]"
                  >
                    View
                  </button>
                  {canEdit && (
                    <>
                      <button
                        type="button"
                        onClick={() => setActionModal({ learner: l, mode: 'edit' })}
                        className="px-2.5 py-1.5 bg-slate-100 text-slate-700 font-medium rounded-lg cursor-pointer min-h-[34px]"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => setActionModal({ learner: l, mode: 'batch' })}
                        className="px-2.5 py-1.5 bg-slate-100 text-slate-700 font-medium rounded-lg cursor-pointer min-h-[34px]"
                      >
                        Transfer
                      </button>
                    </>
                  )}
                  {canDelete && l.enrollment_status !== 'Inactive' && (
                    <button
                      type="button"
                      onClick={() => setActionModal({ learner: l, mode: 'deactivate' })}
                      className="px-2.5 py-1.5 bg-red-50 text-red-700 font-medium rounded-lg cursor-pointer min-h-[34px]"
                    >
                      Deactivate
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>

        {/* Pagination */}
        <PaginationBar
          page={page}
          pageSize={pageSize}
          total={total}
          currentCount={learners.length}
          label="learners"
          onPageChange={setPage}
        />
      </div>

      {/* Simplified Add Learner Modal */}
      {addModalOpen && (
        <AddLearnerModal
          courses={courses}
          batches={batches}
          onClose={() => setAddModalOpen(false)}
          onSaved={() => {
            setAddModalOpen(false);
            loadLearners();
            onToast('success', 'Learner registered and assigned.');
          }}
          onError={(msg) => onToast('error', msg)}
        />
      )}

      {/* Bulk Excel/CSV Import Modal */}
      {importModalOpen && (
        <BulkImportModal
          spec={LEARNER_IMPORT_SPEC}
          onClose={() => setImportModalOpen(false)}
          onConfirmImport={async (rows) => {
            const res = await apiFetch<{ imported: number; errors: Array<{ row: number; reason: string }> }>('/api/learners/import', {
              method: 'POST',
              body: JSON.stringify({ rows }),
            });
            loadLearners();
            onToast('success', `Imported ${res.imported} learner(s).`);
            return res;
          }}
        />
      )}

      {/* Quick Action Modal (Edit / Change Batch / Deactivate) */}
      {actionModal && (
        <QuickLearnerActionModal
          learner={actionModal.learner}
          mode={actionModal.mode}
          courses={courses}
          batches={batches}
          onClose={() => setActionModal(null)}
          onDone={() => {
            setActionModal(null);
            loadLearners();
            onToast('success', 'Learner record updated.');
          }}
          onError={(msg) => onToast('error', msg)}
        />
      )}
    </div>
  );
}

function FilterTab({ label, count, active, onClick }: { label: string; count: number; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
        active ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200/70'
      }`}
    >
      {label} <span className="ml-1 font-mono tabular-nums opacity-85">{count}</span>
    </button>
  );
}

function SortableTh({
  label,
  col,
  sortBy,
  sortDir,
  onSort,
  align = 'left',
}: {
  label: string;
  col: string;
  sortBy: string;
  sortDir: 'asc' | 'desc';
  onSort: (c: string) => void;
  align?: 'left' | 'right';
}) {
  return (
    <th className={`px-3 py-2.5 font-semibold ${align === 'right' ? 'text-right' : 'text-left'}`}>
      <button type="button" onClick={() => onSort(col)} className="inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer">
        <span>{label}</span>
        {sortBy === col && <span>{sortDir === 'asc' ? '↑' : '↓'}</span>}
      </button>
    </th>
  );
}

function AddLearnerModal({
  courses,
  batches,
  onClose,
  onSaved,
  onError,
}: {
  courses: Array<{ id: number; name: string }>;
  batches: Array<{ id: number; batch_name: string; course_id: number; main_trainer_name?: string }>;
  onClose: () => void;
  onSaved: () => void;
  onError: (msg: string) => void;
}) {
  const [form, setForm] = useState({
    fullName: '',
    email: '',
    phone: '',
    courseId: String(courses[0]?.id || ''),
    batchId: '',
    trainingMode: 'Online',
    preferredLanguage: 'English',
    studentId: '',
    dob: '',
    address: '',
  });
  const [showOptional, setShowOptional] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const selectedBatch = batches.find((b) => String(b.id) === form.batchId);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    try {
      await apiFetch('/api/learners', {
        method: 'POST',
        body: JSON.stringify(form),
      });
      onSaved();
    } catch (err: unknown) {
      onError(err instanceof Error ? err.message : 'Unable to add learner');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-6">
        <div className="flex items-center justify-between pb-4 border-b border-slate-100">
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900">Add Learner</h2>
            <p className="text-xs text-slate-500">Trainer and mentor are inherited automatically from the selected batch.</p>
          </div>
          <button type="button" onClick={onClose} className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4 text-xs">
          <div>
            <label className="block font-medium text-slate-700 mb-1">Full Name *</label>
            <input required value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} className="w-full border border-slate-200 rounded-lg px-3 py-2" placeholder="Learner full name" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Email *</label>
              <input type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="w-full border border-slate-200 rounded-lg px-3 py-2" placeholder="learner@student.codilearn.com" />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Phone *</label>
              <input required value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="w-full border border-slate-200 rounded-lg px-3 py-2" placeholder="+91 90000 00000" />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Course *</label>
              <select
                required
                value={form.courseId}
                onChange={(e) => setForm({ ...form, courseId: e.target.value, batchId: '' })}
                className="w-full border border-slate-200 rounded-lg px-3 py-2 bg-white"
              >
                {courses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Batch</label>
              <select
                value={form.batchId}
                onChange={(e) => {
                  const bid = e.target.value;
                  const b = batches.find((x) => String(x.id) === bid);
                  setForm({ ...form, batchId: bid, courseId: b ? String(b.course_id) : form.courseId });
                }}
                className="w-full border border-slate-200 rounded-lg px-3 py-2 bg-white"
              >
                <option value="">Unassigned</option>
                {batches.map((b) => <option key={b.id} value={b.id}>{b.batch_name}</option>)}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Mode</label>
              <select value={form.trainingMode} onChange={(e) => setForm({ ...form, trainingMode: e.target.value })} className="w-full border border-slate-200 rounded-lg px-3 py-2 bg-white">
                {['Online', 'Offline', 'Hybrid'].map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Language</label>
              <select value={form.preferredLanguage} onChange={(e) => setForm({ ...form, preferredLanguage: e.target.value })} className="w-full border border-slate-200 rounded-lg px-3 py-2 bg-white">
                {['English', 'Telugu', 'Hindi', 'Tamil'].map((l) => <option key={l} value={l}>{l}</option>)}
              </select>
            </div>
          </div>

          <div>
            <button
              type="button"
              onClick={() => setShowOptional((v) => !v)}
              className="inline-flex items-center gap-1 text-blue-600 font-medium hover:underline cursor-pointer"
            >
              {showOptional ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              Optional Details (Student ID, DOB, Address)
            </button>
            {showOptional && (
              <div className="mt-3 pt-3 border-t border-slate-100 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Custom Student ID</label>
                    <input
                      value={form.studentId}
                      onChange={(e) => setForm({ ...form, studentId: e.target.value })}
                      className="w-full border border-slate-200 rounded-lg px-3 py-2 font-mono"
                      placeholder="Auto-generated if blank"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Date of Birth</label>
                    <input
                      type="date"
                      value={form.dob}
                      onChange={(e) => setForm({ ...form, dob: e.target.value })}
                      className="w-full border border-slate-200 rounded-lg px-3 py-2"
                    />
                  </div>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Address</label>
                  <input
                    value={form.address}
                    onChange={(e) => setForm({ ...form, address: e.target.value })}
                    className="w-full border border-slate-200 rounded-lg px-3 py-2"
                    placeholder="City / Address"
                  />
                </div>
              </div>
            )}
          </div>

          {selectedBatch?.main_trainer_name && (
            <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-slate-600">
              Batch Trainer: <span className="font-semibold text-slate-900">{selectedBatch.main_trainer_name}</span>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <button type="button" onClick={onClose} className="px-4 py-2 font-medium border border-slate-200 rounded-lg text-slate-700 cursor-pointer">
              Cancel
            </button>
            <button type="submit" disabled={submitting} className="px-4 py-2 font-semibold bg-orange-600 hover:bg-orange-700 text-white rounded-lg cursor-pointer">
              {submitting ? 'Saving...' : 'Save Learner'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function QuickLearnerActionModal({
  learner,
  mode,
  courses,
  batches,
  onClose,
  onDone,
  onError,
}: {
  learner: LearnerRow;
  mode: 'edit' | 'batch' | 'deactivate';
  courses: Array<{ id: number; name: string }>;
  batches: Array<{ id: number; batch_name: string }>;
  onClose: () => void;
  onDone: () => void;
  onError: (msg: string) => void;
}) {
  const [fullName, setFullName] = useState(learner.full_name);
  const [email, setEmail] = useState(learner.email);
  const [phone, setPhone] = useState(learner.phone);
  const [courseId, setCourseId] = useState(String(learner.course_id));
  const [trainingMode, setTrainingMode] = useState(learner.training_mode || 'Online');
  const [enrollmentStatus, setEnrollmentStatus] = useState(learner.enrollment_status);

  const [transferBatchId, setTransferBatchId] = useState(String(learner.current_batch_id || ''));
  const [transferReason, setTransferReason] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    try {
      if (mode === 'deactivate') {
        await apiFetch(`/api/learners/${learner.id}`, { method: 'DELETE' });
      } else if (mode === 'batch') {
        await apiFetch(`/api/learners/${learner.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            transferBatchId: transferBatchId ? Number(transferBatchId) : null,
            transferReason,
          }),
        });
      } else {
        await apiFetch(`/api/learners/${learner.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            fullName,
            email,
            phone,
            courseId: Number(courseId),
            trainingMode,
            enrollmentStatus,
          }),
        });
      }
      onDone();
    } catch (err: unknown) {
      onError(err instanceof Error ? err.message : 'Update failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4 text-xs">
        <div className="flex items-center justify-between">
          <h3 className="font-display text-base font-bold text-slate-900">
            {mode === 'edit' ? 'Edit Learner' : mode === 'batch' ? 'Change Batch' : 'Deactivate Learner'} · {learner.full_name}
          </h3>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700 cursor-pointer"><X className="w-4 h-4" /></button>
        </div>

        {mode === 'edit' && (
          <div className="space-y-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Full Name</label>
              <input value={fullName} onChange={(e) => setFullName(e.target.value)} className="w-full border border-slate-200 rounded-lg px-3 py-2" />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Email</label>
                <input value={email} onChange={(e) => setEmail(e.target.value)} className="w-full border border-slate-200 rounded-lg px-3 py-2" />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Phone</label>
                <input value={phone} onChange={(e) => setPhone(e.target.value)} className="w-full border border-slate-200 rounded-lg px-3 py-2" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Course</label>
                <select value={courseId} onChange={(e) => setCourseId(e.target.value)} className="w-full border border-slate-200 rounded-lg px-2.5 py-2 bg-white">
                  {courses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Mode</label>
                <select value={trainingMode} onChange={(e) => setTrainingMode(e.target.value)} className="w-full border border-slate-200 rounded-lg px-2.5 py-2 bg-white">
                  {['Online', 'Offline', 'Hybrid'].map((m) => <option key={m} value={m}>{m}</option>)}
                </select>
              </div>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Status</label>
              <select value={enrollmentStatus} onChange={(e) => setEnrollmentStatus(e.target.value)} className="w-full border border-slate-200 rounded-lg px-2.5 py-2 bg-white">
                {['Active', 'Completed', 'Paused', 'Inactive'].map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
          </div>
        )}

        {mode === 'batch' && (
          <div className="space-y-3">
            <p className="text-slate-600">Changing batches updates the assigned trainer automatically while preserving historical session and attendance records.</p>
            <select value={transferBatchId} onChange={(e) => setTransferBatchId(e.target.value)} className="w-full border border-slate-200 rounded-lg px-2.5 py-2 bg-white">
              <option value="">Unassigned</option>
              {batches.map((b) => <option key={b.id} value={b.id}>{b.batch_name}</option>)}
            </select>
            <input value={transferReason} onChange={(e) => setTransferReason(e.target.value)} placeholder="Reason for batch change (optional)" className="w-full border border-slate-200 rounded-lg px-2.5 py-2" />
          </div>
        )}

        {mode === 'deactivate' && (
          <p className="text-slate-600 leading-relaxed">
            Deactivating <strong>{learner.full_name}</strong> removes them from active batch rosters while preserving all historical attendance, topic progress, and session records.
          </p>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="px-3.5 py-2 border border-slate-200 rounded-lg cursor-pointer">Cancel</button>
          <button
            type="button"
            disabled={busy}
            onClick={submit}
            className={`px-4 py-2 font-semibold text-white rounded-lg cursor-pointer ${mode === 'deactivate' ? 'bg-red-600 hover:bg-red-700' : 'bg-orange-600 hover:bg-orange-700'}`}
          >
            {busy ? 'Saving...' : mode === 'deactivate' ? 'Confirm Deactivate' : 'Save Changes'}
          </button>
        </div>
      </div>
    </div>
  );
}
