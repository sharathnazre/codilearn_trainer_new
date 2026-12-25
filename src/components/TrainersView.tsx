import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Camera,
  Download,
  Edit2,
  Eye,
  Plus,
  Search,
  Trash2,
  Upload,
  UserCheck,
} from 'lucide-react';
import { apiFetch, downloadAuthenticatedFile, getAuthToken } from '../lib/api';
import { AuthAvatar } from './AuthAvatar';
import { BulkImportModal, type ImportTemplateSpec } from './BulkImportModal';
import { PaginationBar } from './PaginationBar';
import type { AppView, AuthUser } from '../types';
import { hasClientPermission } from '../types';

interface TrainersViewProps {
  user: AuthUser;
  selectedTrainerId: number | null;
  onNavigate: (view: AppView, entityId?: number) => void;
  onToast: (type: 'success' | 'error' | 'info', text: string) => void;
}

interface TrainerRecord {
  id: number;
  user_id: number | null;
  trainer_code: string;
  trainer_type: 'main_trainer' | 'co_trainer';
  full_name: string;
  email: string;
  phone: string;
  specialization: string;
  qualifications: string;
  experience_years: number;
  skills: string;
  joining_date: string;
  bio: string;
  address: string;
  profile_photo: string;
  status: string;
  username?: string;
  batchesCount: number;
  learnersCount: number;
  sessionsConducted: number;
  topicsTaught: number;
}

interface MentorRecord {
  id: number;
  mentor_code: string;
  full_name: string;
  email: string;
  phone: string;
  specialization: string;
  experience_years: number;
  status: string;
  batchesCount: number;
  assignedLearners: number;
}

interface TrainerProfilePayload {
  trainer: TrainerRecord & { role_display_name?: string };
  overview: {
    totalAssignedBatches: number;
    totalAssignedLearners: number;
    totalSessionsConducted: number;
    totalTopicsCovered: number;
    upcomingSessionsCount: number;
    upcomingSessions: Array<Record<string, unknown>>;
    recentActivities: Array<Record<string, unknown>>;
  };
  assignedBatches: Array<Record<string, unknown>>;
  assignedLearners: Array<Record<string, unknown>>;
  sessions: Array<Record<string, unknown>>;
  topicsCovered: Array<Record<string, unknown>>;
  attendanceUpdated: Array<Record<string, unknown>>;
  pendingAttendanceSessions?: Array<Record<string, unknown>>;
  attendanceSummary?: {
    sessionsConducted: number;
    attendanceSubmittedCount: number;
    pendingAttendanceCount: number;
  };
  activityHistory: Array<Record<string, unknown>>;
}

const TRAINER_IMPORT_SPEC: ImportTemplateSpec = {
  title: 'Bulk Import Trainers',
  subtitle: 'Upload an Excel (.xlsx) or CSV (.csv) file to add trainers and login accounts.',
  templateFilename: 'codilearn-trainers-template.csv',
  headers: ['Full Name', 'Email', 'Phone', 'Role', 'Specialization', 'Qualifications', 'Experience', 'Skills', 'Status'],
  requiredColumns: ['Full Name', 'Email', 'Phone'],
  uniqueKeyColumn: 'Email',
  sampleRows: [
    ['Arjun Menon', 'arjun.menon@codilearn.com', '+91 9845011223', 'Main Trainer', 'DevOps & Kubernetes', 'B.Tech CS, CKA', '6', 'Linux, Docker, Kubernetes, Terraform', 'Active'],
    ['Meera Nair', 'meera.nair@codilearn.com', '+91 9845044556', 'Co-Trainer', 'Cloud Labs', 'MCA', '4', 'AWS, Bash, Git', 'Active'],
  ],
};

const PROFILE_TABS = [
  { key: 'overview', label: 'Overview' },
  { key: 'personal', label: 'Personal Information' },
  { key: 'professional', label: 'Professional Details' },
  { key: 'batches', label: 'Assigned Batches' },
  { key: 'learners', label: 'Assigned Learners' },
  { key: 'sessions', label: 'Sessions Conducted' },
  { key: 'topics', label: 'Topics Covered' },
  { key: 'attendance', label: 'Attendance Updated' },
  { key: 'activity', label: 'Activity History' },
] as const;

type ProfileTabKey = (typeof PROFILE_TABS)[number]['key'];

export function TrainersView({ user, selectedTrainerId, onNavigate, onToast }: TrainersViewProps) {
  const [trainers, setTrainers] = useState<TrainerRecord[]>([]);
  const [mentors, setMentors] = useState<MentorRecord[]>([]);
  const [q, setQ] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [loading, setLoading] = useState(true);

  // Directory pagination & filters
  const [page, setPage] = useState(1);
  const pageSize = 15;
  const [trainersTotal, setTrainersTotal] = useState(0);

  // Add/Edit Trainer Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingTrainer, setEditingTrainer] = useState<TrainerRecord | null>(null);
  const [showImport, setShowImport] = useState(false);

  // Safe Delete Modal
  const [deleteTarget, setDeleteTarget] = useState<TrainerRecord | null>(null);
  const [deleteCheck, setDeleteCheck] = useState<{
    activeBatches: Array<{ id: number; batch_code: string; batch_name: string; assigned_role: string }>;
    historicalSessions: number;
  } | null>(null);
  const [reassignTrainerId, setReassignTrainerId] = useState('');

  // Add / Edit / Delete Mentor Modals
  const [mentorModalOpen, setMentorModalOpen] = useState(false);
  const [editingMentor, setEditingMentor] = useState<MentorRecord | null>(null);
  const [mentorForm, setMentorForm] = useState({ fullName: '', email: '', phone: '', specialization: '', status: 'Active' });
  const [deleteMentorTarget, setDeleteMentorTarget] = useState<MentorRecord | null>(null);

  // 9-Tab Profile State
  const [profile, setProfile] = useState<TrainerProfilePayload | null>(null);
  const [activeTab, setActiveTab] = useState<ProfileTabKey>('overview');
  const [profileLoading, setProfileLoading] = useState(false);

  const canCreate = hasClientPermission(user, 'trainers', 'create');
  const canEditAny = hasClientPermission(user, 'trainers', 'edit');
  const canDelete = hasClientPermission(user, 'trainers', 'delete');
  const canExport = hasClientPermission(user, 'trainers', 'export');

  async function loadDirectory(targetPage = page) {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (q) params.set('q', q);
      if (roleFilter) params.set('role', roleFilter);
      if (statusFilter) params.set('status', statusFilter);
      params.set('page', String(targetPage));
      params.set('pageSize', String(pageSize));
      const res = await apiFetch<{
        trainers: TrainerRecord[];
        mentors: MentorRecord[];
        trainersTotal?: number;
      }>(`/api/staff?${params.toString()}`);
      setTrainers(res.trainers);
      setMentors(res.mentors);
      setTrainersTotal(res.trainersTotal ?? res.trainers.length);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to load trainers');
    } finally {
      setLoading(false);
    }
  }

  async function loadProfile(id: number) {
    setProfileLoading(true);
    try {
      const res = await apiFetch<TrainerProfilePayload>(`/api/staff/trainers/${id}`);
      setProfile(res);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to load trainer profile');
    } finally {
      setProfileLoading(false);
    }
  }

  useEffect(() => {
    const timer = setTimeout(() => loadDirectory(page), 100);
    return () => clearTimeout(timer);
  }, [q, roleFilter, statusFilter, page]);

  useEffect(() => {
    if (selectedTrainerId) {
      setActiveTab('overview');
      loadProfile(selectedTrainerId);
    } else {
      setProfile(null);
    }
  }, [selectedTrainerId]);

  async function openDeleteDialog(t: TrainerRecord) {
    setDeleteTarget(t);
    setReassignTrainerId('');
    setDeleteCheck(null);
    try {
      const check = await apiFetch<{
        activeBatches: Array<{ id: number; batch_code: string; batch_name: string; assigned_role: string }>;
        historicalSessions: number;
      }>(`/api/staff/trainers/${t.id}/delete-check`);
      setDeleteCheck(check);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to verify active assignments');
      setDeleteTarget(null);
    }
  }

  async function confirmSafeDelete() {
    if (!deleteTarget) return;
    if ((deleteCheck?.activeBatches.length ?? 0) > 0 && !reassignTrainerId) {
      onToast('error', 'Select a replacement trainer for active batches before deleting.');
      return;
    }
    try {
      await apiFetch(`/api/staff/trainers/${deleteTarget.id}`, {
        method: 'DELETE',
        body: JSON.stringify({ reassignToTrainerId: reassignTrainerId ? Number(reassignTrainerId) : null }),
      });
      onToast('success', `${deleteTarget.full_name} deactivated safely. Historical sessions and records preserved.`);
      setDeleteTarget(null);
      if (selectedTrainerId === deleteTarget.id) {
        onNavigate('trainers');
      }
      loadDirectory();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to delete trainer');
    }
  }

  async function handleSaveMentor(e: React.FormEvent) {
    e.preventDefault();
    try {
      if (editingMentor) {
        await apiFetch(`/api/staff/mentors/${editingMentor.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            fullName: mentorForm.fullName,
            phone: mentorForm.phone,
            specialization: mentorForm.specialization,
            status: mentorForm.status,
          }),
        });
        onToast('success', 'Mentor updated');
      } else {
        await apiFetch('/api/staff/mentors', {
          method: 'POST',
          body: JSON.stringify(mentorForm),
        });
        onToast('success', 'Mentor added');
      }
      setMentorModalOpen(false);
      setEditingMentor(null);
      setMentorForm({ fullName: '', email: '', phone: '', specialization: '', status: 'Active' });
      loadDirectory();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to save mentor');
    }
  }

  async function handleConfirmDeleteMentor() {
    if (!deleteMentorTarget) return;
    try {
      await apiFetch(`/api/staff/mentors/${deleteMentorTarget.id}`, { method: 'DELETE' });
      onToast('success', `Mentor ${deleteMentorTarget.full_name} deactivated safely.`);
      setDeleteMentorTarget(null);
      loadDirectory();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to remove mentor');
    }
  }

  // ==================== 9-TAB TRAINER PROFILE VIEW ====================
  if (selectedTrainerId) {
    if (profileLoading && !profile) {
      return (
        <div className="space-y-4">
          <div className="h-8 w-48 bg-slate-200 rounded animate-pulse" />
          <div className="h-44 bg-white border border-slate-200 rounded-xl animate-pulse" />
        </div>
      );
    }

    if (!profile) {
      return (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center">
          <p className="text-sm text-slate-600 mb-3">Trainer profile could not be loaded.</p>
          <button
            type="button"
            onClick={() => onNavigate('trainers')}
            className="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold cursor-pointer"
          >
            Back to Trainers
          </button>
        </div>
      );
    }

    const t = profile.trainer;
    const isSelf = user.trainerId === t.id;
    const canEditThisProfile = (user.role === 'admin' || canEditAny) && (user.role === 'admin' || isSelf);

    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => onNavigate('trainers')}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Trainers Directory
          </button>
          <div className="flex items-center gap-2">
            {canEditThisProfile && (
              <button
                type="button"
                onClick={() => {
                  setEditingTrainer(t);
                  setModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <Edit2 className="w-3.5 h-3.5" />
                Edit Profile
              </button>
            )}
            {canDelete && (
              <button
                type="button"
                onClick={() => openDeleteDialog(t)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-200 bg-red-50 text-xs font-semibold text-red-700 hover:bg-red-100 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Deactivate
              </button>
            )}
          </div>
        </div>

        {/* Profile Header Card */}
        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <AuthAvatar photo={t.profile_photo} name={t.full_name} size="lg" />
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="font-display text-xl font-bold text-slate-900">{t.full_name}</h1>
                  <span className="font-mono text-xs px-2 py-0.5 rounded bg-slate-100 text-slate-700">{t.trainer_code}</span>
                  <span
                    className={`text-xs font-semibold px-2 py-0.5 rounded ${
                      t.status === 'Active' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'
                    }`}
                  >
                    {t.status}
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-1">
                  {t.trainer_type === 'co_trainer' ? 'Co-Trainer' : 'Main Trainer'} · {t.specialization} · {t.email} · {t.phone}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-4 gap-4 sm:gap-6 border-t sm:border-t-0 pt-3 sm:pt-0 border-slate-100">
              <div>
                <div className="text-[11px] text-slate-500">Batches</div>
                <div className="font-display text-lg font-bold text-slate-900 tabular-nums">
                  {profile.overview.totalAssignedBatches}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">Learners</div>
                <div className="font-display text-lg font-bold text-slate-900 tabular-nums">
                  {profile.overview.totalAssignedLearners}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">Sessions</div>
                <div className="font-display text-lg font-bold text-slate-900 tabular-nums">
                  {profile.overview.totalSessionsConducted}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">Topics</div>
                <div className="font-display text-lg font-bold text-blue-600 tabular-nums">
                  {profile.overview.totalTopicsCovered}
                </div>
              </div>
            </div>
          </div>

          {/* 9 Tabs */}
          <div className="mt-6 -mb-6 flex items-center gap-1 overflow-x-auto border-t border-slate-100 pt-2">
            {PROFILE_TABS.map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setActiveTab(tab.key)}
                className={`px-3 py-2.5 text-xs font-semibold border-b-2 whitespace-nowrap cursor-pointer transition-colors ${
                  activeTab === tab.key
                    ? 'border-orange-600 text-orange-600'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Tab Content */}
        {activeTab === 'overview' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <h3 className="font-display text-sm font-bold text-slate-900 mb-3">
                Upcoming Scheduled Sessions ({profile.overview.upcomingSessionsCount})
              </h3>
              {profile.overview.upcomingSessions.length === 0 ? (
                <p className="text-xs text-slate-500 py-4">No upcoming sessions scheduled.</p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {profile.overview.upcomingSessions.map((ses) => (
                    <div key={String(ses.id)} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                      <div>
                        <div className="font-semibold text-slate-900">{String(ses.session_title)}</div>
                        <div className="text-slate-500">
                          {String(ses.batch_name)} · <span className="font-mono">{String(ses.session_date)}</span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onNavigate('session-detail', Number(ses.id))}
                        className="font-semibold text-blue-600 hover:underline cursor-pointer"
                      >
                        Open
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <h3 className="font-display text-sm font-bold text-slate-900 mb-3">Recent Activity</h3>
              {profile.overview.recentActivities.length === 0 ? (
                <p className="text-xs text-slate-500 py-4">No recent activity logged.</p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {profile.overview.recentActivities.map((act) => (
                    <div key={String(act.id)} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                      <div>
                        <div className="font-semibold text-slate-800">{String(act.action)}</div>
                        <div className="text-slate-500">{String(act.entity_type)}</div>
                      </div>
                      <span className="font-mono text-slate-400 tabular-nums">{String(act.created_at).slice(0, 16)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {activeTab === 'personal' && (
          <TrainerSelfOrAdminEditCard
            trainer={t}
            mode="personal"
            canEdit={canEditThisProfile}
            isAdmin={user.role === 'admin'}
            onSaved={() => {
              onToast('success', 'Personal details updated');
              loadProfile(t.id);
              loadDirectory();
            }}
            onError={(msg) => onToast('error', msg)}
          />
        )}

        {activeTab === 'professional' && (
          <TrainerSelfOrAdminEditCard
            trainer={t}
            mode="professional"
            canEdit={canEditThisProfile}
            isAdmin={user.role === 'admin'}
            onSaved={() => {
              onToast('success', 'Professional details updated');
              loadProfile(t.id);
              loadDirectory();
            }}
            onError={(msg) => onToast('error', msg)}
          />
        )}

        {activeTab === 'batches' && (
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="max-h-[60vh] overflow-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200">
                  <tr className="text-left text-xs font-semibold text-slate-500">
                    <th className="px-4 py-3">Batch</th>
                    <th className="px-4 py-3">Course</th>
                    <th className="px-4 py-3">Role</th>
                    <th className="px-4 py-3">Schedule</th>
                    <th className="px-3 py-3 text-right">Learners</th>
                    <th className="px-4 py-3 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {profile.assignedBatches.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-xs text-slate-400">
                        No batches assigned.
                      </td>
                    </tr>
                  ) : (
                    profile.assignedBatches.map((b) => (
                      <tr key={String(b.id)} onClick={() => onNavigate('batch-detail', Number(b.id))} className="hover:bg-slate-50 cursor-pointer">
                        <td className="px-4 py-3 font-semibold text-slate-900 hover:text-blue-600">
                          {String(b.batch_name)}
                          <div className="text-xs font-mono text-slate-400">{String(b.batch_code)}</div>
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-700">{String(b.course_short)}</td>
                        <td className="px-4 py-3 text-xs text-slate-600">
                          {Number(b.main_trainer_id) === t.id ? 'Main Trainer' : 'Co-Trainer'}
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-600">
                          {String(b.class_days)} · {String(b.start_time)}–{String(b.end_time)}
                        </td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums">{String(b.learners_count)}</td>
                        <td className="px-4 py-3 text-right text-xs font-medium text-slate-700">{String(b.batch_status)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {activeTab === 'learners' && (
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="max-h-[60vh] overflow-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200">
                  <tr className="text-left text-xs font-semibold text-slate-500">
                    <th className="px-4 py-3">Learner ID</th>
                    <th className="px-4 py-3">Name</th>
                    <th className="px-4 py-3">Batch</th>
                    <th className="px-4 py-3">Course</th>
                    <th className="px-3 py-3 text-right">Attendance</th>
                    <th className="px-4 py-3 text-right">Progress</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {profile.assignedLearners.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-xs text-slate-400">
                        No learners assigned.
                      </td>
                    </tr>
                  ) : (
                    profile.assignedLearners.map((l) => (
                      <tr
                        key={`${l.id}-${l.batch_id}`}
                        onClick={() => onNavigate('learner-profile', Number(l.id))}
                        className="hover:bg-slate-50 cursor-pointer"
                      >
                        <td className="px-4 py-3 font-mono text-xs text-slate-500">{String(l.student_id)}</td>
                        <td className="px-4 py-3 font-semibold text-slate-900 hover:text-blue-600">{String(l.full_name)}</td>
                        <td className="px-4 py-3 text-xs text-slate-700">{String(l.batch_name)}</td>
                        <td className="px-4 py-3 text-xs text-slate-600">{String(l.course_short)}</td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums">{String(l.attendancePct)}%</td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-blue-600">{String(l.courseProgressPct)}%</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {activeTab === 'sessions' && (
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="max-h-[60vh] overflow-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200">
                  <tr className="text-left text-xs font-semibold text-slate-500">
                    <th className="px-4 py-3">Date</th>
                    <th className="px-4 py-3">Session</th>
                    <th className="px-4 py-3">Batch</th>
                    <th className="px-3 py-3 text-right">Topics</th>
                    <th className="px-3 py-3 text-right">Present / Absent</th>
                    <th className="px-4 py-3 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {profile.sessions.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-xs text-slate-400">
                        No sessions recorded.
                      </td>
                    </tr>
                  ) : (
                    profile.sessions.map((s) => (
                      <tr
                        key={String(s.id)}
                        onClick={() => onNavigate('session-detail', Number(s.id))}
                        className="hover:bg-slate-50 cursor-pointer"
                      >
                        <td className="px-4 py-3 font-mono text-xs text-slate-600 tabular-nums">{String(s.session_date)}</td>
                        <td className="px-4 py-3 font-semibold text-slate-900">{String(s.session_title)}</td>
                        <td className="px-4 py-3 text-xs text-slate-700">{String(s.batch_name)}</td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums">{String(s.topics_count)}</td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums text-xs">
                          <span className="text-emerald-700">{String(s.present_count)}</span> /{' '}
                          <span className="text-amber-700">{String(s.absent_count)}</span>
                        </td>
                        <td className="px-4 py-3 text-right text-xs font-medium text-slate-700">{String(s.session_status)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {activeTab === 'topics' && (
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="max-h-[60vh] overflow-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200">
                  <tr className="text-left text-xs font-semibold text-slate-500">
                    <th className="px-4 py-3">Date</th>
                    <th className="px-4 py-3">Batch</th>
                    <th className="px-4 py-3">Module</th>
                    <th className="px-4 py-3">Topic Covered</th>
                    <th className="px-4 py-3 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {profile.topicsCovered.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-8 text-center text-xs text-slate-400">
                        No topics logged under this trainer yet.
                      </td>
                    </tr>
                  ) : (
                    profile.topicsCovered.map((tc) => (
                      <tr key={String(tc.id)} className="hover:bg-slate-50">
                        <td className="px-4 py-3 font-mono text-xs text-slate-600 tabular-nums">{String(tc.session_date)}</td>
                        <td className="px-4 py-3 text-xs font-medium text-slate-800">{String(tc.batch_name)}</td>
                        <td className="px-4 py-3 text-xs text-slate-500">{String(tc.module_name)}</td>
                        <td className="px-4 py-3 font-medium text-slate-900">{String(tc.topic_title)}</td>
                        <td className="px-4 py-3 text-right text-xs font-semibold text-emerald-700">{String(tc.coverage_status)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {activeTab === 'attendance' && (
          <div className="space-y-5">
            {/* Summary Strip */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <div className="text-xs text-slate-500">Sessions Conducted</div>
                <div className="font-display text-2xl font-bold text-slate-900 tabular-nums mt-1">
                  {profile.attendanceSummary?.sessionsConducted ?? profile.overview.totalSessionsConducted}
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <div className="text-xs text-slate-500">Attendance Submitted</div>
                <div className="font-display text-2xl font-bold text-emerald-700 tabular-nums mt-1">
                  {profile.attendanceSummary?.attendanceSubmittedCount ?? profile.attendanceUpdated.length}
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <div className="text-xs text-slate-500">Pending Attendance</div>
                <div className={`font-display text-2xl font-bold tabular-nums mt-1 ${(profile.attendanceSummary?.pendingAttendanceCount ?? 0) > 0 ? 'text-orange-600' : 'text-slate-900'}`}>
                  {profile.attendanceSummary?.pendingAttendanceCount ?? (profile.pendingAttendanceSessions?.length || 0)}
                </div>
              </div>
            </div>

            {/* Pending Attendance Submissions */}
            {(profile.pendingAttendanceSessions?.length ?? 0) > 0 && (
              <div className="bg-white border border-amber-200 rounded-xl overflow-hidden">
                <div className="px-4 py-3 bg-amber-50/70 border-b border-amber-200 flex items-center justify-between">
                  <h3 className="font-display text-sm font-bold text-amber-900">
                    Pending Attendance Submissions ({profile.pendingAttendanceSessions!.length})
                  </h3>
                </div>
                <div className="divide-y divide-slate-100">
                  {profile.pendingAttendanceSessions!.map((ps) => (
                    <div key={String(ps.id)} className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                      <div>
                        <div className="font-semibold text-slate-900">
                          {String(ps.session_title)} · <span className="text-slate-600 font-normal">{String(ps.batch_name)}</span>
                        </div>
                        <div className="text-slate-500 font-mono mt-0.5 tabular-nums">
                          {String(ps.session_date)} · {String(ps.start_time)}–{String(ps.end_time)} · {String(ps.learners_count)} learner(s)
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onNavigate('session-detail', Number(ps.id))}
                        className="px-3 py-1.5 rounded-lg bg-orange-600 hover:bg-orange-700 text-white font-semibold cursor-pointer"
                      >
                        Mark Attendance
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Submitted Attendance History */}
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-100">
                <h3 className="font-display text-sm font-bold text-slate-900">Submitted Attendance Logs</h3>
              </div>
              <div className="max-h-[55vh] overflow-auto">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200">
                    <tr className="text-left text-xs font-semibold text-slate-500">
                      <th className="px-4 py-3">Session Date</th>
                      <th className="px-4 py-3">Batch</th>
                      <th className="px-4 py-3">Session</th>
                      <th className="px-3 py-3 text-right">Present</th>
                      <th className="px-3 py-3 text-right">Absent</th>
                      <th className="px-4 py-3 text-right">Last Updated</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {profile.attendanceUpdated.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-4 py-8 text-center text-xs text-slate-400">
                          No attendance logs marked by this trainer yet.
                        </td>
                      </tr>
                    ) : (
                      profile.attendanceUpdated.map((au) => (
                        <tr
                          key={String(au.session_id)}
                          onClick={() => onNavigate('session-detail', Number(au.session_id))}
                          className="hover:bg-slate-50 cursor-pointer"
                        >
                          <td className="px-4 py-3 font-mono text-xs text-slate-600 tabular-nums">{String(au.session_date)}</td>
                          <td className="px-4 py-3 text-xs font-medium text-slate-800">{String(au.batch_name)}</td>
                          <td className="px-4 py-3 text-xs text-slate-700">{String(au.session_title)}</td>
                          <td className="px-3 py-3 text-right font-mono tabular-nums text-emerald-700">{String(au.present_count)}</td>
                          <td className="px-3 py-3 text-right font-mono tabular-nums text-amber-700">{String(au.absent_count)}</td>
                          <td className="px-4 py-3 text-right font-mono text-xs text-slate-500 tabular-nums">
                            {String(au.last_updated_at || '').slice(0, 16)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'activity' && (
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="max-h-[60vh] overflow-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200">
                  <tr className="text-left text-xs font-semibold text-slate-500">
                    <th className="px-4 py-3">Timestamp</th>
                    <th className="px-4 py-3">Action</th>
                    <th className="px-4 py-3">Entity</th>
                    <th className="px-4 py-3">Actor</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {profile.activityHistory.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-4 py-8 text-center text-xs text-slate-400">
                        No audit activity recorded.
                      </td>
                    </tr>
                  ) : (
                    profile.activityHistory.map((ah) => (
                      <tr key={String(ah.id)}>
                        <td className="px-4 py-2.5 font-mono text-xs text-slate-500 tabular-nums">{String(ah.created_at)}</td>
                        <td className="px-4 py-2.5 text-xs font-semibold text-slate-800">{String(ah.action)}</td>
                        <td className="px-4 py-2.5 text-xs text-slate-600">
                          {String(ah.entity_type)} {ah.entity_id ? `#${String(ah.entity_id)}` : ''}
                        </td>
                        <td className="px-4 py-2.5 text-xs text-slate-600">{String(ah.actor_name || t.full_name)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Reuse Edit & Delete modals inside profile view */}
        {modalOpen && (
          <TrainerFormModal
            trainer={editingTrainer}
            onClose={() => {
              setModalOpen(false);
              setEditingTrainer(null);
            }}
            onSaved={() => {
              setModalOpen(false);
              setEditingTrainer(null);
              loadProfile(t.id);
              loadDirectory();
              onToast('success', 'Trainer profile updated');
            }}
            onError={(m) => onToast('error', m)}
          />
        )}

        {deleteTarget && (
          <SafeDeleteTrainerModal
            target={deleteTarget}
            allTrainers={trainers}
            deleteCheck={deleteCheck}
            reassignTrainerId={reassignTrainerId}
            onChangeReassign={setReassignTrainerId}
            onCancel={() => setDeleteTarget(null)}
            onConfirm={confirmSafeDelete}
          />
        )}
      </div>
    );
  }

  // ==================== TRAINERS DIRECTORY VIEW ====================
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Trainers</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Manage Main Trainers, Co-Trainers, and Mentors with workload tracking and 9-tab profiles.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canExport && (
            <button
              type="button"
              onClick={() =>
                downloadAuthenticatedFile('/api/staff/trainers/export', 'codilearn-trainers.csv').catch((err) =>
                  onToast('error', err.message)
                )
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
                  setEditingMentor(null);
                  setMentorForm({ fullName: '', email: '', phone: '', specialization: '', status: 'Active' });
                  setMentorModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
              >
                <UserCheck className="w-3.5 h-3.5" />
                Add Mentor
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditingTrainer(null);
                  setModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-orange-600 hover:bg-orange-700 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Trainer
              </button>
            </>
          )}
        </div>
      </div>

      {/* Search & Filters */}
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
            placeholder="Search by name, code, email, specialization or skills..."
            className="w-full pl-9 pr-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-blue-500"
          />
        </div>
        <select
          value={roleFilter}
          onChange={(e) => {
            setRoleFilter(e.target.value);
            setPage(1);
          }}
          className="text-xs border border-slate-200 rounded-lg px-3 py-2 bg-slate-50 text-slate-700"
        >
          <option value="">All Roles</option>
          <option value="main_trainer">Main Trainer</option>
          <option value="co_trainer">Co-Trainer</option>
          <option value="mentor">Mentor</option>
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
          <option value="On Leave">On Leave</option>
          <option value="Inactive">Inactive</option>
        </select>
      </div>

      {/* Trainers Table */}
      {roleFilter !== 'mentor' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="hidden md:block max-h-[65vh] overflow-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200">
                <tr className="text-left text-xs font-semibold text-slate-500">
                  <th className="px-4 py-3">Trainer</th>
                  <th className="px-3 py-3">Role</th>
                  <th className="px-3 py-3 text-right">Batches</th>
                  <th className="px-3 py-3 text-right">Learners</th>
                  <th className="px-3 py-3 text-right">Sessions</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-xs text-slate-400">
                      Loading trainers...
                    </td>
                  </tr>
                ) : trainers.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-xs text-slate-400">
                      No trainers found.
                    </td>
                  </tr>
                ) : (
                  trainers.map((t) => (
                    <tr key={t.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() => onNavigate('trainer-profile', t.id)}
                          className="flex items-center gap-3 text-left cursor-pointer group"
                        >
                          <AuthAvatar photo={t.profile_photo} name={t.full_name} size="sm" />
                          <div>
                            <div className="font-semibold text-slate-900 group-hover:text-blue-600">{t.full_name}</div>
                            <div className="text-xs text-slate-500">
                              <span className="font-mono">{t.trainer_code}</span> · {t.specialization}
                            </div>
                          </div>
                        </button>
                      </td>
                      <td className="px-3 py-3 text-xs font-medium text-slate-700">
                        {t.trainer_type === 'co_trainer' ? 'Co-Trainer' : 'Main Trainer'}
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-800">{t.batchesCount}</td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-800">{t.learnersCount}</td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-800">{t.sessionsConducted}</td>
                      <td className="px-3 py-3 text-xs">
                        <span
                          className={`inline-block px-2 py-0.5 rounded font-medium ${
                            t.status === 'Active'
                              ? 'bg-emerald-50 text-emerald-700'
                              : t.status === 'On Leave'
                                ? 'bg-amber-50 text-amber-700'
                                : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {t.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => onNavigate('trainer-profile', t.id)}
                            title="View 9-tab profile"
                            className="p-1.5 rounded hover:bg-slate-100 text-slate-600 hover:text-blue-600 cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          {(canEditAny && (user.role === 'admin' || user.trainerId === t.id)) && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingTrainer(t);
                                setModalOpen(true);
                              }}
                              title="Edit trainer"
                              className="p-1.5 rounded hover:bg-slate-100 text-slate-600 hover:text-slate-900 cursor-pointer"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => openDeleteDialog(t)}
                              title="Deactivate trainer"
                              className="p-1.5 rounded hover:bg-red-50 text-slate-500 hover:text-red-600 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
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

          {/* Mobile Card Fallback */}
          <div className="md:hidden divide-y divide-slate-100">
            {loading ? (
              <div className="p-6 text-center text-xs text-slate-400">Loading trainers...</div>
            ) : trainers.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-400">No trainers found.</div>
            ) : (
              trainers.map((t) => (
                <div key={t.id} className="p-4 space-y-2.5 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onNavigate('trainer-profile', t.id)}
                      className="flex items-center gap-3 text-left cursor-pointer"
                    >
                      <AuthAvatar photo={t.profile_photo} name={t.full_name} size="sm" />
                      <div>
                        <div className="font-semibold text-sm text-slate-900">{t.full_name}</div>
                        <div className="text-slate-500">
                          <span className="font-mono">{t.trainer_code}</span> · {t.trainer_type === 'co_trainer' ? 'Co-Trainer' : 'Main Trainer'}
                        </div>
                      </div>
                    </button>
                    <span
                      className={`px-2 py-0.5 rounded font-medium ${
                        t.status === 'Active' ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {t.status}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 pt-1 text-center bg-slate-50 rounded-lg p-2 tabular-nums">
                    <div>
                      <div className="text-[11px] text-slate-500">Batches</div>
                      <div className="font-bold text-slate-900">{t.batchesCount}</div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">Learners</div>
                      <div className="font-bold text-slate-900">{t.learnersCount}</div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">Sessions</div>
                      <div className="font-bold text-slate-900">{t.sessionsConducted}</div>
                    </div>
                  </div>
                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => onNavigate('trainer-profile', t.id)}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 font-semibold text-blue-600 cursor-pointer"
                    >
                      View
                    </button>
                    {(canEditAny && (user.role === 'admin' || user.trainerId === t.id)) && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingTrainer(t);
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
                        onClick={() => openDeleteDialog(t)}
                        className="px-3 py-1.5 rounded-lg border border-red-200 font-semibold text-red-600 cursor-pointer"
                      >
                        Deactivate
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="px-4 py-3 border-t border-slate-100">
            <PaginationBar
              page={page}
              pageSize={pageSize}
              total={trainersTotal}
              currentCount={trainers.length}
              label="trainers"
              onPageChange={setPage}
            />
          </div>
        </div>
      )}

      {/* Mentors Section */}
      {mentors.length > 0 && (roleFilter === '' || roleFilter === 'mentor') && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
            <h2 className="font-display text-sm font-bold text-slate-900">Mentors (Optional Support Role)</h2>
            <span className="text-xs text-slate-500 tabular-nums">{mentors.length} mentor(s)</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-left text-xs font-semibold text-slate-500">
                  <th className="px-4 py-2.5">Mentor</th>
                  <th className="px-3 py-2.5">Specialization</th>
                  <th className="px-3 py-2.5 text-right">Batches</th>
                  <th className="px-3 py-2.5 text-right">Learners</th>
                  <th className="px-3 py-2.5">Status</th>
                  {(canEditAny || canDelete) && <th className="px-4 py-2.5 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {mentors.map((m) => (
                  <tr key={m.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900">{m.full_name}</div>
                      <div className="text-xs text-slate-500">
                        <span className="font-mono">{m.mentor_code}</span> · {m.email}
                      </div>
                    </td>
                    <td className="px-3 py-3 text-xs text-slate-600">{m.specialization}</td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums">{m.batchesCount}</td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums">{m.assignedLearners}</td>
                    <td className={`px-3 py-3 text-xs font-medium ${m.status === 'Active' ? 'text-emerald-700' : 'text-slate-500'}`}>
                      {m.status}
                    </td>
                    {(canEditAny || canDelete) && (
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {canEditAny && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingMentor(m);
                                setMentorForm({
                                  fullName: m.full_name,
                                  email: m.email,
                                  phone: m.phone,
                                  specialization: m.specialization || '',
                                  status: m.status || 'Active',
                                });
                                setMentorModalOpen(true);
                              }}
                              title="Edit mentor"
                              className="p-1.5 rounded hover:bg-slate-100 text-slate-600 hover:text-slate-900 cursor-pointer"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => setDeleteMentorTarget(m)}
                              title="Deactivate mentor"
                              className="p-1.5 rounded hover:bg-red-50 text-slate-500 hover:text-red-600 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Add/Edit Trainer Modal */}
      {modalOpen && (
        <TrainerFormModal
          trainer={editingTrainer}
          onClose={() => {
            setModalOpen(false);
            setEditingTrainer(null);
          }}
          onSaved={() => {
            setModalOpen(false);
            setEditingTrainer(null);
            loadDirectory();
            onToast('success', editingTrainer ? 'Trainer updated' : 'Trainer added');
          }}
          onError={(m) => onToast('error', m)}
        />
      )}

      {/* Safe Delete Modal */}
      {deleteTarget && (
        <SafeDeleteTrainerModal
          target={deleteTarget}
          allTrainers={trainers}
          deleteCheck={deleteCheck}
          reassignTrainerId={reassignTrainerId}
          onChangeReassign={setReassignTrainerId}
          onCancel={() => setDeleteTarget(null)}
          onConfirm={confirmSafeDelete}
        />
      )}

      {/* Add/Edit Mentor Modal */}
      {mentorModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <form onSubmit={handleSaveMentor} className="bg-white border border-slate-200 rounded-xl shadow-xl w-full max-w-md p-6 space-y-4">
            <h3 className="font-display text-base font-bold text-slate-900">
              {editingMentor ? `Edit Mentor · ${editingMentor.mentor_code}` : 'Add Mentor'}
            </h3>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Full Name *</label>
                <input
                  required
                  value={mentorForm.fullName}
                  onChange={(e) => setMentorForm({ ...mentorForm, fullName: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Email *</label>
                <input
                  required
                  type="email"
                  disabled={Boolean(editingMentor)}
                  value={mentorForm.email}
                  onChange={(e) => setMentorForm({ ...mentorForm, email: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg disabled:bg-slate-50"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Phone *</label>
                <input
                  required
                  value={mentorForm.phone}
                  onChange={(e) => setMentorForm({ ...mentorForm, phone: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Specialization</label>
                <input
                  value={mentorForm.specialization}
                  onChange={(e) => setMentorForm({ ...mentorForm, specialization: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                />
              </div>
              {editingMentor && (
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Status</label>
                  <select
                    value={mentorForm.status}
                    onChange={(e) => setMentorForm({ ...mentorForm, status: e.target.value })}
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="Active">Active</option>
                    <option value="On Leave">On Leave</option>
                    <option value="Inactive">Inactive</option>
                  </select>
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setMentorModalOpen(false);
                  setEditingMentor(null);
                }}
                className="px-4 py-2 text-xs font-semibold text-slate-600 border border-slate-200 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 text-xs font-semibold bg-orange-600 text-white rounded-lg cursor-pointer">
                Save Mentor
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Confirm Delete Mentor Modal */}
      {deleteMentorTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl shadow-xl w-full max-w-md p-6 space-y-4 text-xs">
            <h3 className="font-display text-base font-bold text-slate-900">
              Deactivate Mentor: {deleteMentorTarget.full_name}
            </h3>
            <p className="text-slate-600 leading-relaxed">
              This will deactivate the mentor account and unassign them from {deleteMentorTarget.batchesCount} active batch(es) while preserving historical follow-up logs.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeleteMentorTarget(null)}
                className="px-4 py-2 font-semibold border border-slate-200 rounded-lg text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteMentor}
                className="px-4 py-2 font-semibold bg-red-600 hover:bg-red-700 text-white rounded-lg cursor-pointer"
              >
                Confirm Deactivate
              </button>
            </div>
          </div>
        </div>
      )}

      {showImport && (
        <BulkImportModal
          spec={TRAINER_IMPORT_SPEC}
          onClose={() => {
            setShowImport(false);
            loadDirectory();
          }}
          onConfirmImport={async (rows) =>
            apiFetch<{ imported: number; errors: Array<{ row: number; reason: string }> }>('/api/staff/trainers/import', {
              method: 'POST',
              body: JSON.stringify({ rows }),
            })
          }
        />
      )}
    </div>
  );
}



function TrainerSelfOrAdminEditCard({
  trainer,
  mode,
  canEdit,
  isAdmin,
  onSaved,
  onError,
}: {
  trainer: TrainerRecord;
  mode: 'personal' | 'professional';
  canEdit: boolean;
  isAdmin: boolean;
  onSaved: () => void;
  onError: (msg: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({
    fullName: trainer.full_name,
    phone: trainer.phone,
    address: trainer.address || '',
    specialization: trainer.specialization || '',
    qualifications: trainer.qualifications || '',
    experienceYears: trainer.experience_years || 0,
    skills: trainer.skills || '',
    joiningDate: trainer.joining_date || '',
    bio: trainer.bio || '',
    status: trainer.status || 'Active',
    trainerType: trainer.trainer_type || 'main_trainer',
  });
  const [saving, setSaving] = useState(false);

  async function handlePhotoUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append('file', file);
    try {
      const res = await fetch(`/api/staff/trainers/${trainer.id}/photo`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${getAuthToken() || ''}` },
        body: fd,
      });
      if (!res.ok) throw new Error('Photo upload failed');
      onSaved();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to upload photo');
    }
  }

  async function saveChanges(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch(`/api/staff/trainers/${trainer.id}`, {
        method: 'PATCH',
        body: JSON.stringify(form),
      });
      setEditing(false);
      onSaved();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to save changes');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-6">
      <div className="flex items-center justify-between mb-4">
        <h3 className="font-display text-base font-bold text-slate-900">
          {mode === 'personal' ? 'Personal Information' : 'Professional Details'}
        </h3>
        {canEdit && !editing && (
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <Edit2 className="w-3.5 h-3.5" />
            Edit
          </button>
        )}
      </div>

      {!editing ? (
        mode === 'personal' ? (
          <div className="space-y-4">
            <div className="flex items-center gap-4">
              <AuthAvatar photo={trainer.profile_photo} name={trainer.full_name} size="lg" />
              {canEdit && (
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer">
                  <Camera className="w-3.5 h-3.5" />
                  Upload Photo
                  <input type="file" accept="image/jpeg,image/png,image/webp" onChange={handlePhotoUpload} className="hidden" />
                </label>
              )}
            </div>
            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
              <div>
                <dt className="text-xs text-slate-500">Full Name</dt>
                <dd className="font-medium text-slate-900 mt-0.5">{trainer.full_name}</dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Email</dt>
                <dd className="font-medium text-slate-900 mt-0.5">{trainer.email}</dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Phone</dt>
                <dd className="font-medium text-slate-900 mt-0.5">{trainer.phone}</dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Address</dt>
                <dd className="font-medium text-slate-900 mt-0.5">{trainer.address || 'Not provided'}</dd>
              </div>
            </dl>
          </div>
        ) : (
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
            <div>
              <dt className="text-xs text-slate-500">Trainer ID</dt>
              <dd className="font-mono font-semibold text-slate-900 mt-0.5">{trainer.trainer_code}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Role</dt>
              <dd className="font-medium text-slate-900 mt-0.5">
                {trainer.trainer_type === 'co_trainer' ? 'Co-Trainer' : 'Main Trainer'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Specialization</dt>
              <dd className="font-medium text-slate-900 mt-0.5">{trainer.specialization}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Qualifications</dt>
              <dd className="font-medium text-slate-900 mt-0.5">{trainer.qualifications || '—'}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Experience</dt>
              <dd className="font-medium text-slate-900 mt-0.5">{trainer.experience_years} year(s)</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Joining Date</dt>
              <dd className="font-mono text-slate-900 mt-0.5">{trainer.joining_date || '—'}</dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-xs text-slate-500">Skills</dt>
              <dd className="font-medium text-slate-900 mt-0.5">{trainer.skills || '—'}</dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-xs text-slate-500">Bio</dt>
              <dd className="text-slate-700 mt-0.5">{trainer.bio || 'No bio added.'}</dd>
            </div>
          </dl>
        )
      ) : (
        <form onSubmit={saveChanges} className="space-y-4">
          {mode === 'personal' ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Full Name</label>
                <input
                  required
                  value={form.fullName}
                  onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Phone</label>
                <input
                  required
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-600 mb-1">Address</label>
                <input
                  value={form.address}
                  onChange={(e) => setForm({ ...form, address: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                />
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {isAdmin && (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">Role</label>
                    <select
                      value={form.trainerType}
                      onChange={(e) => setForm({ ...form, trainerType: e.target.value as 'main_trainer' | 'co_trainer' })}
                      className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                    >
                      <option value="main_trainer">Main Trainer</option>
                      <option value="co_trainer">Co-Trainer</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">Specialization</label>
                    <input
                      value={form.specialization}
                      onChange={(e) => setForm({ ...form, specialization: e.target.value })}
                      className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">Experience (Years)</label>
                    <input
                      type="number"
                      min={0}
                      value={form.experienceYears}
                      onChange={(e) => setForm({ ...form, experienceYears: Number(e.target.value) })}
                      className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">Joining Date</label>
                    <input
                      type="date"
                      value={form.joiningDate}
                      onChange={(e) => setForm({ ...form, joiningDate: e.target.value })}
                      className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                    />
                  </div>
                </>
              )}
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Qualifications</label>
                <input
                  value={form.qualifications}
                  onChange={(e) => setForm({ ...form, qualifications: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Skills</label>
                <input
                  value={form.skills}
                  onChange={(e) => setForm({ ...form, skills: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-600 mb-1">Bio</label>
                <textarea
                  rows={3}
                  value={form.bio}
                  onChange={(e) => setForm({ ...form, bio: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                />
              </div>
            </div>
          )}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="px-4 py-2 text-xs font-semibold border border-slate-200 rounded-lg text-slate-600 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-semibold bg-orange-600 text-white rounded-lg cursor-pointer"
            >
              {saving ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

function TrainerFormModal({
  trainer,
  onClose,
  onSaved,
  onError,
}: {
  trainer: TrainerRecord | null;
  onClose: () => void;
  onSaved: () => void;
  onError: (m: string) => void;
}) {
  const [form, setForm] = useState({
    fullName: trainer?.full_name || '',
    email: trainer?.email || '',
    phone: trainer?.phone || '',
    address: trainer?.address || '',
    profilePhoto: trainer?.profile_photo || '',
    trainerType: trainer?.trainer_type || 'main_trainer',
    specialization: trainer?.specialization || 'Linux & DevOps',
    qualifications: trainer?.qualifications || '',
    experienceYears: trainer?.experience_years ?? 2,
    skills: trainer?.skills || '',
    joiningDate: trainer?.joining_date || new Date().toISOString().slice(0, 10),
    bio: trainer?.bio || '',
    username: trainer?.username || '',
    password: '',
    status: trainer?.status || 'Active',
  });
  const [saving, setSaving] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      if (trainer) {
        await apiFetch(`/api/staff/trainers/${trainer.id}`, {
          method: 'PATCH',
          body: JSON.stringify(form),
        });
      } else {
        await apiFetch('/api/staff/trainers', {
          method: 'POST',
          body: JSON.stringify(form),
        });
      }
      onSaved();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to save trainer');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <form
        onSubmit={handleSubmit}
        className="bg-white border border-slate-200 rounded-xl shadow-xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden"
      >
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <h3 className="font-display text-base font-bold text-slate-900">
            {trainer ? `Edit Trainer · ${trainer.trainer_code}` : 'Add New Trainer'}
          </h3>
          <button type="button" onClick={onClose} className="text-xs text-slate-500 hover:text-slate-800 cursor-pointer">
            Close
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-6">
          {/* Personal Details */}
          <div>
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-3">Personal Details</h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Full Name *</label>
                <input
                  required
                  value={form.fullName}
                  onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Email *</label>
                <input
                  required
                  type="email"
                  disabled={Boolean(trainer)}
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg disabled:bg-slate-50"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Phone *</label>
                <input
                  required
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Address</label>
                <input
                  value={form.address}
                  onChange={(e) => setForm({ ...form, address: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                />
              </div>
            </div>
          </div>

          {/* Professional Details */}
          <div>
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-3">Professional Details</h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Role *</label>
                <select
                  value={form.trainerType}
                  onChange={(e) => setForm({ ...form, trainerType: e.target.value as 'main_trainer' | 'co_trainer' })}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                >
                  <option value="main_trainer">Main Trainer</option>
                  <option value="co_trainer">Co-Trainer</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Specialization</label>
                <input
                  value={form.specialization}
                  onChange={(e) => setForm({ ...form, specialization: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Qualifications</label>
                <input
                  value={form.qualifications}
                  onChange={(e) => setForm({ ...form, qualifications: e.target.value })}
                  placeholder="e.g., B.Tech CS, RHCE"
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Experience (Years)</label>
                <input
                  type="number"
                  min={0}
                  value={form.experienceYears}
                  onChange={(e) => setForm({ ...form, experienceYears: Number(e.target.value) })}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Skills</label>
                <input
                  value={form.skills}
                  onChange={(e) => setForm({ ...form, skills: e.target.value })}
                  placeholder="Linux, Docker, Networking"
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Joining Date</label>
                <input
                  type="date"
                  value={form.joiningDate}
                  onChange={(e) => setForm({ ...form, joiningDate: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-600 mb-1">Bio</label>
                <textarea
                  rows={2}
                  value={form.bio}
                  onChange={(e) => setForm({ ...form, bio: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                />
              </div>
            </div>
          </div>

          {/* Account Details */}
          <div>
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-3">Account Details</h4>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
              {!trainer && (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">Username</label>
                    <input
                      value={form.username}
                      onChange={(e) => setForm({ ...form, username: e.target.value })}
                      placeholder="Auto from email"
                      className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">Initial Password</label>
                    <input
                      type="password"
                      value={form.password}
                      onChange={(e) => setForm({ ...form, password: e.target.value })}
                      placeholder="Unique password or leave inactive" minLength={12}
                      className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                    />
                  </div>
                </>
              )}
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Status</label>
                <select
                  value={form.status}
                  onChange={(e) => setForm({ ...form, status: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                >
                  <option value="Active">Active</option>
                  <option value="On Leave">On Leave</option>
                  <option value="Inactive">Inactive</option>
                </select>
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
            {saving ? 'Saving...' : trainer ? 'Save Changes' : 'Create Trainer'}
          </button>
        </div>
      </form>
    </div>
  );
}

function SafeDeleteTrainerModal({
  target,
  allTrainers,
  deleteCheck,
  reassignTrainerId,
  onChangeReassign,
  onCancel,
  onConfirm,
}: {
  target: TrainerRecord;
  allTrainers: TrainerRecord[];
  deleteCheck: {
    activeBatches: Array<{ id: number; batch_code: string; batch_name: string; assigned_role: string }>;
    historicalSessions: number;
  } | null;
  reassignTrainerId: string;
  onChangeReassign: (id: string) => void;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const candidates = allTrainers.filter((t) => t.id !== target.id && t.status === 'Active');
  const hasActive = (deleteCheck?.activeBatches.length ?? 0) > 0;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl shadow-xl w-full max-w-lg p-6 space-y-4">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-lg bg-red-50 border border-red-200 text-red-600 flex items-center justify-center shrink-0">
            <AlertTriangle className="w-4 h-4" />
          </div>
          <div>
            <h3 className="font-display text-base font-bold text-slate-900">Deactivate Trainer: {target.full_name}</h3>
            <p className="text-xs text-slate-600 mt-0.5">
              Historical sessions ({deleteCheck?.historicalSessions ?? 0}), attendance records, and covered topics will remain
              safely preserved.
            </p>
          </div>
        </div>

        {!deleteCheck ? (
          <div className="text-xs text-slate-500 py-3">Checking active batch assignments...</div>
        ) : hasActive ? (
          <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 space-y-3">
            <div className="text-xs font-bold text-amber-900">
              Active Batch Reassignment Required ({deleteCheck.activeBatches.length})
            </div>
            <ul className="text-xs text-amber-800 space-y-1">
              {deleteCheck.activeBatches.map((b) => (
                <li key={b.id}>
                  · <span className="font-semibold">{b.batch_name}</span> ({b.batch_code}) —{' '}
                  {b.assigned_role === 'main_trainer' ? 'Main Trainer' : 'Co-Trainer'}
                </li>
              ))}
            </ul>
            <div>
              <label className="block text-xs font-semibold text-amber-900 mb-1">Reassign Active Batches To *</label>
              <select
                value={reassignTrainerId}
                onChange={(e) => onChangeReassign(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-amber-300 rounded-lg bg-white text-slate-800"
              >
                <option value="">Select replacement trainer...</option>
                {candidates.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.full_name} ({c.trainer_type === 'co_trainer' ? 'Co-Trainer' : 'Main Trainer'})
                  </option>
                ))}
              </select>
            </div>
          </div>
        ) : (
          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600">
            No active or upcoming batches are assigned to this trainer. Safe to deactivate immediately.
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2 text-xs font-semibold border border-slate-200 rounded-lg text-slate-700 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!deleteCheck || (hasActive && !reassignTrainerId)}
            onClick={onConfirm}
            className="px-4 py-2 text-xs font-semibold bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white rounded-lg cursor-pointer"
          >
            Confirm Deactivation
          </button>
        </div>
      </div>
    </div>
  );
}
