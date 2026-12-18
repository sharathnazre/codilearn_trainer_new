import React, { useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Download,
  Edit3,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { apiFetch, downloadAuthenticatedFile } from '../lib/api';
import { BulkImportModal, type ImportTemplateSpec } from './BulkImportModal';
import { PaginationBar } from './PaginationBar';
import { hasClientPermission, type AuthUser } from '../types';

const COURSE_IMPORT_SPEC: ImportTemplateSpec = {
  title: 'Bulk Import Courses (Excel / CSV)',
  subtitle: 'Upload .xlsx or .csv to create course tracks with default v1.0 syllabus.',
  templateFilename: 'codilearn-courses-template.csv',
  headers: ['Course Name', 'Course Code', 'Short Label', 'Duration', 'Description', 'Status'],
  requiredColumns: ['Course Name', 'Course Code'],
  uniqueKeyColumn: 'Course Code',
  sampleRows: [
    ['Kubernetes & Containers', 'K8S-01', 'Kubernetes', '3 Months', 'Container orchestration and production clusters', 'Active'],
    ['System Design & Architecture', 'SYS-01', 'System Design', '4 Months', 'Scalable distributed architectures and caching', 'Active'],
  ],
};

const SYLLABUS_IMPORT_SPEC: ImportTemplateSpec = {
  title: 'Bulk Import Syllabus (Excel / CSV)',
  subtitle: 'Upload .xlsx or .csv with Course, Module, Topic, Description, Type, Order.',
  templateFilename: 'codilearn-syllabus-template.csv',
  headers: ['Course', 'Module', 'Topic', 'Description', 'Type', 'Order'],
  requiredColumns: ['Module', 'Topic'],
  sampleRows: [
    ['Linux Administration', 'Module 1: Shell Basics', 'File Permissions & Ownership', 'chmod, chown, and umask practical lab', 'Theory & Practical', '1'],
    ['Linux Administration', 'Module 1: Shell Basics', 'Process Management', 'ps, top, kill, and systemd services', 'Practical', '2'],
  ],
};

export function CoursesSyllabusView({
  mode,
  user,
  onToast,
}: {
  mode: 'courses' | 'syllabus';
  user: AuthUser;
  onToast: (type: 'success' | 'error' | 'info', text: string) => void;
}) {
  const [courses, setCourses] = useState<Array<Record<string, unknown>>>([]);
  const [courseTotal, setCourseTotal] = useState(0);
  const [courseQuery, setCourseQuery] = useState('');
  const [courseStatus, setCourseStatus] = useState('');
  const [coursePage, setCoursePage] = useState(1);
  const coursePageSize = 15;

  const [selectedCourseId, setSelectedCourseId] = useState<number | null>(null);
  const [selectedVersionId, setSelectedVersionId] = useState<number | null>(null);

  // Course CRUD state
  const [viewCourse, setViewCourse] = useState<Record<string, unknown> | null>(null);
  const [courseModalOpen, setCourseModalOpen] = useState(false);
  const [editingCourse, setEditingCourse] = useState<Record<string, unknown> | null>(null);
  const [courseForm, setCourseForm] = useState({
    name: '',
    shortLabel: '',
    courseCode: '',
    durationMonths: '6',
    courseType: 'Career Track',
    description: '',
    isActive: true,
  });
  const [courseImportOpen, setCourseImportOpen] = useState(false);
  const [archiveCourseTarget, setArchiveCourseTarget] = useState<{
    course: Record<string, unknown>;
    check: { activeBatchesCount: number; totalBatchesCount: number; learnersCount: number } | null;
  } | null>(null);

  // Syllabus state
  const [newVersionLabel, setNewVersionLabel] = useState('');
  const [newModuleTitle, setNewModuleTitle] = useState('');
  const [editingModuleId, setEditingModuleId] = useState<number | null>(null);
  const [editingModuleTitle, setEditingModuleTitle] = useState('');
  const [deleteModuleTarget, setDeleteModuleTarget] = useState<{
    id: number;
    title: string;
    check: { topicCount: number; sessionUsageCount: number; progressCount: number } | null;
  } | null>(null);

  const [newTopic, setNewTopic] = useState({
    moduleId: '',
    title: '',
    topicCode: '',
    deliveryType: 'Theory & Practical',
    estimatedMinutes: '90',
    description: '',
  });
  const [editingTopic, setEditingTopic] = useState<Record<string, unknown> | null>(null);
  const [topicEditForm, setTopicEditForm] = useState({
    title: '',
    topicCode: '',
    deliveryType: 'Theory & Practical',
    estimatedMinutes: '90',
    description: '',
  });
  const [deleteTopicTarget, setDeleteTopicTarget] = useState<{
    id: number;
    title: string;
    check: { sessionUsageCount: number; progressCount: number } | null;
  } | null>(null);
  const [syllabusImportOpen, setSyllabusImportOpen] = useState(false);

  const canManageCourses = hasClientPermission(user, 'courses', 'create') || hasClientPermission(user, 'courses', 'edit');
  const canDeleteCourses = hasClientPermission(user, 'courses', 'delete');
  const canExportCourses = hasClientPermission(user, 'courses', 'export');
  const canManageSyllabus = hasClientPermission(user, 'syllabus', 'create') || hasClientPermission(user, 'syllabus', 'edit');
  const canDeleteSyllabus = hasClientPermission(user, 'syllabus', 'delete');
  const canExportSyllabus = hasClientPermission(user, 'syllabus', 'export');

  function loadCourses() {
    const p = new URLSearchParams();
    if (mode === 'courses') {
      if (courseQuery.trim()) p.set('q', courseQuery.trim());
      if (courseStatus) p.set('status', courseStatus);
      p.set('page', String(coursePage));
      p.set('pageSize', String(coursePageSize));
    }
    const qs = p.toString();
    apiFetch<{ courses: Array<Record<string, unknown>>; total?: number }>(`/api/courses${qs ? `?${qs}` : ''}`)
      .then((res) => {
        setCourses(res.courses);
        setCourseTotal(res.total ?? res.courses.length);
        if (res.courses.length > 0) {
          const first = res.courses.find((c) => Number(c.id) === selectedCourseId) || res.courses[0];
          setSelectedCourseId(Number(first.id));
          const versions = (first.versions || []) as Array<Record<string, unknown>>;
          if (versions.length > 0) {
            const ver = versions.find((v) => Number(v.id) === selectedVersionId) || versions[0];
            setSelectedVersionId(Number(ver.id));
          }
        }
      })
      .catch((err) => onToast('error', err.message));
  }

  useEffect(() => {
    const timer = setTimeout(loadCourses, 100);
    return () => clearTimeout(timer);
  }, [mode, courseQuery, courseStatus, coursePage]);

  const currentCourse = courses.find((c) => Number(c.id) === selectedCourseId);
  const versions = (currentCourse?.versions || []) as Array<Record<string, unknown>>;
  const currentVersion = versions.find((v) => Number(v.id) === selectedVersionId) || versions[0];
  const modules = (currentVersion?.modules || []) as Array<Record<string, unknown>>;

  function openCreateCourse() {
    setEditingCourse(null);
    setCourseForm({
      name: '',
      shortLabel: '',
      courseCode: '',
      durationMonths: '6',
      courseType: 'Career Track',
      description: '',
      isActive: true,
    });
    setCourseModalOpen(true);
  }

  function openEditCourse(c: Record<string, unknown>) {
    setEditingCourse(c);
    setCourseForm({
      name: String(c.name || ''),
      shortLabel: String(c.short_label || ''),
      courseCode: String(c.course_code || ''),
      durationMonths: String(c.duration_months || '6'),
      courseType: String(c.course_type || 'Career Track'),
      description: String(c.description || ''),
      isActive: Number(c.is_active) === 1,
    });
    setCourseModalOpen(true);
  }

  async function handleSaveCourse(e: React.FormEvent) {
    e.preventDefault();
    try {
      if (editingCourse) {
        await apiFetch(`/api/courses/${editingCourse.id}`, {
          method: 'PATCH',
          body: JSON.stringify(courseForm),
        });
        onToast('success', 'Course updated.');
      } else {
        await apiFetch('/api/courses', {
          method: 'POST',
          body: JSON.stringify(courseForm),
        });
        onToast('success', 'Course created with v1.0 syllabus.');
      }
      setCourseModalOpen(false);
      loadCourses();
    } catch (err: unknown) {
      onToast('error', err instanceof Error ? err.message : 'Unable to save course');
    }
  }

  async function openArchiveCourseModal(c: Record<string, unknown>) {
    setArchiveCourseTarget({ course: c, check: null });
    try {
      const check = await apiFetch<{ activeBatchesCount: number; totalBatchesCount: number; learnersCount: number }>(
        `/api/courses/${c.id}/delete-check`
      );
      setArchiveCourseTarget({ course: c, check });
    } catch (err: unknown) {
      setArchiveCourseTarget(null);
      onToast('error', err instanceof Error ? err.message : 'Unable to check course dependencies');
    }
  }

  async function confirmArchiveCourse() {
    if (!archiveCourseTarget) return;
    const c = archiveCourseTarget.course;
    try {
      await apiFetch(`/api/courses/${c.id}?force=1`, { method: 'DELETE' });
      onToast('success', `Archived ${String(c.name)}. Historical batches and sessions preserved.`);
      setArchiveCourseTarget(null);
      loadCourses();
    } catch (err: unknown) {
      onToast('error', err instanceof Error ? err.message : 'Unable to archive course');
    }
  }

  async function handleCreateVersion() {
    if (!currentCourse || !newVersionLabel.trim()) return;
    try {
      await apiFetch(`/api/courses/${currentCourse.id}/versions`, {
        method: 'POST',
        body: JSON.stringify({ versionLabel: newVersionLabel, cloneFromVersionId: currentVersion?.id }),
      });
      setNewVersionLabel('');
      loadCourses();
      onToast('success', 'New syllabus version created.');
    } catch (err: unknown) {
      onToast('error', err instanceof Error ? err.message : 'Failed to create version');
    }
  }

  async function handleCreateModule() {
    if (!currentVersion || !newModuleTitle.trim()) return;
    try {
      await apiFetch(`/api/versions/${currentVersion.id}/modules`, {
        method: 'POST',
        body: JSON.stringify({ title: newModuleTitle }),
      });
      setNewModuleTitle('');
      loadCourses();
      onToast('success', 'Module added.');
    } catch (err: unknown) {
      onToast('error', err instanceof Error ? err.message : 'Failed to add module');
    }
  }

  async function handleSaveModuleTitle(moduleId: number) {
    if (!editingModuleTitle.trim()) return;
    try {
      await apiFetch(`/api/modules/${moduleId}`, {
        method: 'PATCH',
        body: JSON.stringify({ title: editingModuleTitle }),
      });
      setEditingModuleId(null);
      loadCourses();
      onToast('success', 'Module updated.');
    } catch (err: unknown) {
      onToast('error', err instanceof Error ? err.message : 'Failed to update module');
    }
  }

  async function handleCreateTopic(e: React.FormEvent) {
    e.preventDefault();
    const targetMod = newTopic.moduleId || String(modules[0]?.id || '');
    if (!targetMod || !newTopic.title.trim()) return;
    try {
      await apiFetch(`/api/modules/${targetMod}/topics`, {
        method: 'POST',
        body: JSON.stringify(newTopic),
      });
      setNewTopic({
        moduleId: targetMod,
        title: '',
        topicCode: '',
        deliveryType: 'Theory & Practical',
        estimatedMinutes: '90',
        description: '',
      });
      loadCourses();
      onToast('success', 'Topic added to syllabus.');
    } catch (err: unknown) {
      onToast('error', err instanceof Error ? err.message : 'Failed to add topic');
    }
  }

  async function handleUpdateTopic(e: React.FormEvent) {
    e.preventDefault();
    if (!editingTopic) return;
    try {
      await apiFetch(`/api/topics/${editingTopic.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          title: topicEditForm.title,
          topicCode: topicEditForm.topicCode,
          deliveryType: topicEditForm.deliveryType,
          estimatedMinutes: Number(topicEditForm.estimatedMinutes || 90),
          description: topicEditForm.description,
        }),
      });
      setEditingTopic(null);
      loadCourses();
      onToast('success', 'Topic updated.');
    } catch (err: unknown) {
      onToast('error', err instanceof Error ? err.message : 'Update failed');
    }
  }

  async function openDeleteModuleModal(modId: number, title: string) {
    setDeleteModuleTarget({ id: modId, title, check: null });
    try {
      const check = await apiFetch<{ topicCount: number; sessionUsageCount: number; progressCount: number }>(
        `/api/modules/${modId}/delete-check`
      );
      setDeleteModuleTarget({ id: modId, title, check });
    } catch (err: unknown) {
      setDeleteModuleTarget(null);
      onToast('error', err instanceof Error ? err.message : 'Unable to check module usage');
    }
  }

  async function confirmDeleteModule() {
    if (!deleteModuleTarget) return;
    try {
      const res = await apiFetch<{ softDeleted?: boolean }>(`/api/modules/${deleteModuleTarget.id}`, { method: 'DELETE' });
      onToast(
        'success',
        res.softDeleted
          ? 'Module archived to preserve historical topic coverage and progress.'
          : 'Module removed cleanly.'
      );
      setDeleteModuleTarget(null);
      loadCourses();
    } catch (err: unknown) {
      onToast('error', err instanceof Error ? err.message : 'Unable to delete module');
    }
  }

  async function openDeleteTopicModal(topicId: number, title: string) {
    setDeleteTopicTarget({ id: topicId, title, check: null });
    try {
      const check = await apiFetch<{ sessionUsageCount: number; progressCount: number }>(
        `/api/topics/${topicId}/delete-check`
      );
      setDeleteTopicTarget({ id: topicId, title, check });
    } catch (err: unknown) {
      setDeleteTopicTarget(null);
      onToast('error', err instanceof Error ? err.message : 'Unable to check topic usage');
    }
  }

  async function confirmDeleteTopic() {
    if (!deleteTopicTarget) return;
    try {
      const res = await apiFetch<{ softDeleted?: boolean }>(`/api/topics/${deleteTopicTarget.id}`, { method: 'DELETE' });
      setDeleteTopicTarget(null);
      loadCourses();
      onToast(
        'success',
        res.softDeleted
          ? 'Topic archived to preserve historical session coverage.'
          : 'Topic removed from syllabus.'
      );
    } catch (err: unknown) {
      onToast('error', err instanceof Error ? err.message : 'Delete failed');
    }
  }

  async function handleMoveTopic(moduleId: number, topics: Array<Record<string, unknown>>, idx: number, dir: -1 | 1) {
    const swapIdx = idx + dir;
    if (swapIdx < 0 || swapIdx >= topics.length) return;
    const reordered = [...topics];
    const [moved] = reordered.splice(idx, 1);
    reordered.splice(swapIdx, 0, moved);
    const topicIds = reordered.map((t) => Number(t.id));
    try {
      await apiFetch(`/api/modules/${moduleId}/topics/reorder`, {
        method: 'POST',
        body: JSON.stringify({ topicIds }),
      });
      loadCourses();
    } catch (err: unknown) {
      onToast('error', err instanceof Error ? err.message : 'Unable to reorder topics');
    }
  }

  return (
    <div className="space-y-6">
      {mode === 'courses' ? (
        <>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h1 className="font-display text-2xl font-bold text-slate-900">Courses</h1>
              <p className="text-sm text-slate-600 mt-0.5">
                Manage training courses, active batches, and enrolled learner counts.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {canExportCourses && (
                <button
                  type="button"
                  onClick={() =>
                    downloadAuthenticatedFile('/api/courses/export', 'codilearn-courses.csv')
                      .then(() => onToast('success', 'Exported courses CSV.'))
                      .catch((err) => onToast('error', err.message))
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-slate-200 rounded-lg text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export CSV
                </button>
              )}
              {canManageCourses && (
                <>
                  <button
                    type="button"
                    onClick={() => setCourseImportOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-slate-200 rounded-lg text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    Import Excel / CSV
                  </button>
                  <button
                    type="button"
                    onClick={openCreateCourse}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-orange-600 hover:bg-orange-700 text-white rounded-lg whitespace-nowrap cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    Add Course
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
              <div className="relative md:col-span-3">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={courseQuery}
                  onChange={(e) => {
                    setCourseQuery(e.target.value);
                    setCoursePage(1);
                  }}
                  placeholder="Search courses by name, code, or description..."
                  className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-blue-600"
                />
              </div>
              <select
                value={courseStatus}
                onChange={(e) => {
                  setCourseStatus(e.target.value);
                  setCoursePage(1);
                }}
                className="border border-slate-200 rounded-lg px-3 py-2 bg-slate-50"
              >
                <option value="">All Statuses</option>
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
            </div>

            <div className="hidden md:block max-h-[65vh] overflow-auto border border-slate-200 rounded-lg">
              <table className="w-full text-xs text-left whitespace-nowrap">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 sticky top-0 z-10">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Code</th>
                    <th className="px-4 py-3 font-semibold">Course Name</th>
                    <th className="px-4 py-3 font-semibold">Duration</th>
                    <th className="px-4 py-3 font-semibold text-right">Modules</th>
                    <th className="px-4 py-3 font-semibold text-right">Topics</th>
                    <th className="px-4 py-3 font-semibold text-right">Batches</th>
                    <th className="px-4 py-3 font-semibold text-right">Learners</th>
                    <th className="px-4 py-3 font-semibold">Status</th>
                    <th className="px-4 py-3 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {courses.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="px-4 py-10 text-center text-slate-500">No courses match your filters.</td>
                    </tr>
                  ) : (
                    courses.map((c) => (
                      <tr key={String(c.id)} className="hover:bg-slate-50/80">
                        <td className="px-4 py-3 font-mono text-slate-600">{String(c.course_code)}</td>
                        <td className="px-4 py-3">
                          <button
                            type="button"
                            onClick={() => setViewCourse(c)}
                            className="font-semibold text-slate-900 hover:text-blue-600 text-left cursor-pointer"
                          >
                            {String(c.name)}
                          </button>
                          {Boolean(c.description) && <div className="text-[11px] text-slate-500 max-w-md truncate">{String(c.description)}</div>}
                        </td>
                        <td className="px-4 py-3 text-slate-700">{String(c.duration_label)}</td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-800">{String(c.moduleCount ?? 0)}</td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-800">{String(c.topicCount ?? 0)}</td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-800">{String(c.batchCount ?? 0)}</td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-800">{String(c.learnerCount ?? 0)}</td>
                        <td className={`px-4 py-3 font-medium ${Number(c.is_active) === 1 ? 'text-emerald-700' : 'text-slate-500'}`}>
                          {Number(c.is_active) === 1 ? 'Active' : 'Inactive'}
                        </td>
                        <td className="px-4 py-3 text-right space-x-3">
                          <button
                            type="button"
                            onClick={() => setViewCourse(c)}
                            className="text-slate-700 hover:text-slate-900 hover:underline font-medium cursor-pointer"
                          >
                            View
                          </button>
                          {canManageCourses && (
                            <button
                              type="button"
                              onClick={() => openEditCourse(c)}
                              className="text-blue-600 hover:underline font-medium cursor-pointer"
                            >
                              Edit
                            </button>
                          )}
                          {canDeleteCourses && (
                            <button
                              type="button"
                              onClick={() => openArchiveCourseModal(c)}
                              className="text-red-600 hover:underline font-medium cursor-pointer"
                            >
                              Archive
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="md:hidden divide-y divide-slate-100 border border-slate-200 rounded-lg bg-white">
              {courses.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">No courses match your filters.</div>
              ) : (
                courses.map((c) => (
                  <div key={String(c.id)} className="p-4 space-y-2 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-semibold text-sm text-slate-900">{String(c.name)}</div>
                        <div className="font-mono text-[11px] text-slate-500">{String(c.course_code)} · {String(c.duration_label)}</div>
                      </div>
                      <span className={`font-semibold ${Number(c.is_active) === 1 ? 'text-emerald-700' : 'text-slate-500'}`}>
                        {Number(c.is_active) === 1 ? 'Active' : 'Inactive'}
                      </span>
                    </div>
                    <div className="grid grid-cols-4 gap-2 text-[11px] text-slate-600 tabular-nums">
                      <span>Mod: <strong className="text-slate-900">{String(c.moduleCount ?? 0)}</strong></span>
                      <span>Top: <strong className="text-slate-900">{String(c.topicCount ?? 0)}</strong></span>
                      <span>Bat: <strong className="text-slate-900">{String(c.batchCount ?? 0)}</strong></span>
                      <span>Lrn: <strong className="text-slate-900">{String(c.learnerCount ?? 0)}</strong></span>
                    </div>
                    <div className="flex flex-wrap gap-2 pt-1">
                      <button type="button" onClick={() => setViewCourse(c)} className="px-2.5 py-1.5 bg-slate-100 text-slate-700 font-medium rounded-lg cursor-pointer min-h-[34px]">
                        View
                      </button>
                      {canManageCourses && (
                        <button type="button" onClick={() => openEditCourse(c)} className="px-2.5 py-1.5 bg-blue-50 text-blue-700 font-medium rounded-lg cursor-pointer min-h-[34px]">
                          Edit
                        </button>
                      )}
                      {canDeleteCourses && (
                        <button type="button" onClick={() => openArchiveCourseModal(c)} className="px-2.5 py-1.5 bg-red-50 text-red-700 font-medium rounded-lg cursor-pointer min-h-[34px]">
                          Archive
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>

            <PaginationBar
              page={coursePage}
              pageSize={coursePageSize}
              total={courseTotal}
              currentCount={courses.length}
              label="courses"
              onPageChange={setCoursePage}
            />
          </div>
        </>
      ) : (
        <>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h1 className="font-display text-2xl font-bold text-slate-900">Syllabus Management</h1>
              <p className="text-sm text-slate-600 mt-0.5">
                Organize course modules, topic ordering, and theory/practical lessons or bulk import from Excel.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {canExportSyllabus && (
                <button
                  type="button"
                  onClick={() =>
                    downloadAuthenticatedFile(
                      `/api/syllabus/export${selectedCourseId ? `?courseId=${selectedCourseId}` : ''}`,
                      'codilearn-syllabus.csv'
                    )
                      .then(() => onToast('success', 'Syllabus exported to CSV.'))
                      .catch((err) => onToast('error', err.message))
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-slate-200 rounded-lg text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export Syllabus
                </button>
              )}
              {canManageSyllabus && (
                <button
                  type="button"
                  onClick={() => setSyllabusImportOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-orange-600 hover:bg-orange-700 text-white rounded-lg whitespace-nowrap cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Import Excel / CSV
                </button>
              )}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100">
              <div className="flex flex-wrap items-center gap-3">
                <select
                  value={selectedCourseId || ''}
                  onChange={(e) => {
                    const cid = Number(e.target.value);
                    setSelectedCourseId(cid);
                    const c = courses.find((x) => Number(x.id) === cid);
                    const vs = (c?.versions || []) as Array<Record<string, unknown>>;
                    setSelectedVersionId(vs[0] ? Number(vs[0].id) : null);
                  }}
                  className="text-sm font-medium border border-slate-200 rounded-lg px-3 py-2 bg-slate-50"
                >
                  {courses.map((c) => <option key={String(c.id)} value={String(c.id)}>{String(c.name)}</option>)}
                </select>

                <select
                  value={selectedVersionId || ''}
                  onChange={(e) => setSelectedVersionId(Number(e.target.value))}
                  className="text-sm font-mono border border-slate-200 rounded-lg px-3 py-2 bg-slate-50"
                >
                  {versions.map((v) => <option key={String(v.id)} value={String(v.id)}>{String(v.version_label)} ({String(v.effective_date)})</option>)}
                </select>
              </div>

              {canManageSyllabus && (
                <div className="flex items-center gap-2">
                  <input
                    value={newVersionLabel}
                    onChange={(e) => setNewVersionLabel(e.target.value)}
                    placeholder="New version (e.g. v2.0)"
                    className="text-xs border border-slate-200 rounded-lg px-2.5 py-2 w-40"
                  />
                  <button type="button" onClick={handleCreateVersion} className="px-3 py-2 text-xs font-medium bg-blue-600 text-white rounded-lg whitespace-nowrap cursor-pointer">
                    Clone Version
                  </button>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-8 space-y-4">
                {modules.length === 0 ? (
                  <div className="p-8 border border-dashed border-slate-200 rounded-lg text-center text-xs text-slate-500">
                    No modules yet in this syllabus version. Add a module or import topics from Excel/CSV.
                  </div>
                ) : (
                  modules.map((m) => {
                    const topics = (m.topics || []) as Array<Record<string, unknown>>;
                    const modId = Number(m.id);
                    return (
                      <div key={modId} className="border border-slate-200 rounded-lg overflow-hidden">
                        <div className="bg-slate-50 px-4 py-2.5 border-b border-slate-200 flex items-center justify-between gap-2">
                          {editingModuleId === modId ? (
                            <div className="flex items-center gap-2 flex-1">
                              <input
                                value={editingModuleTitle}
                                onChange={(e) => setEditingModuleTitle(e.target.value)}
                                className="flex-1 text-xs border border-slate-300 rounded px-2 py-1 bg-white"
                              />
                              <button type="button" onClick={() => handleSaveModuleTitle(modId)} className="text-xs font-semibold text-blue-600 cursor-pointer">
                                Save
                              </button>
                              <button type="button" onClick={() => setEditingModuleId(null)} className="text-xs text-slate-500 cursor-pointer">
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <div className="flex items-center gap-2">
                              <span className="font-display text-sm font-bold text-slate-900">
                                Module {String(m.sequence_no)}: {String(m.title)}
                              </span>
                              {canManageSyllabus && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingModuleId(modId);
                                    setEditingModuleTitle(String(m.title));
                                  }}
                                  className="text-slate-400 hover:text-slate-700 cursor-pointer"
                                  title="Rename module"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          )}
                          <div className="flex items-center gap-3 shrink-0">
                            <span className="text-xs text-slate-500 tabular-nums">{topics.length} topic(s)</span>
                            {canDeleteSyllabus && (
                              <button
                                type="button"
                                onClick={() => openDeleteModuleModal(modId, String(m.title))}
                                className="p-1.5 rounded hover:bg-red-50 text-red-600 cursor-pointer"
                                title="Delete module"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="divide-y divide-slate-100">
                          {topics.map((t, idx) => (
                            <div key={String(t.id)} className="px-4 py-3 flex items-center justify-between gap-3 text-xs">
                              <div className="min-w-0">
                                <div className={`font-semibold ${t.is_active ? 'text-slate-900' : 'text-slate-400 line-through'}`}>
                                  <span className="font-mono text-slate-500 mr-2">{String(t.topic_code)}</span>
                                  {String(t.title)}
                                </div>
                                <div className="text-slate-500 mt-0.5 truncate">
                                  {String(t.delivery_type)} · {String(t.estimated_minutes)} mins
                                  {t.description ? ` · ${String(t.description)}` : ''}
                                </div>
                              </div>

                              {(canManageSyllabus || canDeleteSyllabus) && (
                                <div className="flex items-center gap-1 shrink-0">
                                  {canManageSyllabus && (
                                    <>
                                      <button
                                        type="button"
                                        disabled={idx === 0}
                                        onClick={() => handleMoveTopic(modId, topics, idx, -1)}
                                        className="p-1.5 rounded hover:bg-slate-100 text-slate-500 disabled:opacity-30 cursor-pointer"
                                        title="Move up"
                                      >
                                        <ArrowUp className="w-3.5 h-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        disabled={idx === topics.length - 1}
                                        onClick={() => handleMoveTopic(modId, topics, idx, 1)}
                                        className="p-1.5 rounded hover:bg-slate-100 text-slate-500 disabled:opacity-30 cursor-pointer"
                                        title="Move down"
                                      >
                                        <ArrowDown className="w-3.5 h-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setEditingTopic(t);
                                          setTopicEditForm({
                                            title: String(t.title || ''),
                                            topicCode: String(t.topic_code || ''),
                                            deliveryType: String(t.delivery_type || 'Theory & Practical'),
                                            estimatedMinutes: String(t.estimated_minutes || '90'),
                                            description: String(t.description || ''),
                                          });
                                        }}
                                        className="p-1.5 rounded hover:bg-slate-100 text-blue-600 cursor-pointer"
                                        title="Edit topic"
                                      >
                                        <Edit3 className="w-3.5 h-3.5" />
                                      </button>
                                    </>
                                  )}
                                  {canDeleteSyllabus && (
                                    <button
                                      type="button"
                                      onClick={() => openDeleteTopicModal(Number(t.id), String(t.title))}
                                      className="p-1.5 rounded hover:bg-red-50 text-red-600 cursor-pointer"
                                      title="Delete topic"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {canManageSyllabus && (
                <div className="lg:col-span-4 space-y-5">
                  <div className="border border-slate-200 rounded-lg p-4 space-y-3">
                    <h3 className="text-xs font-bold text-slate-900">Add Module</h3>
                    <div className="flex gap-2">
                      <input value={newModuleTitle} onChange={(e) => setNewModuleTitle(e.target.value)} placeholder="Module title" className="flex-1 text-xs border border-slate-200 rounded-lg px-2.5 py-2" />
                      <button type="button" onClick={handleCreateModule} className="px-3 py-2 text-xs font-semibold bg-slate-900 text-white rounded-lg cursor-pointer">
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <form onSubmit={handleCreateTopic} className="border border-slate-200 rounded-lg p-4 space-y-3 text-xs">
                    <h3 className="font-bold text-slate-900">Add Topic</h3>
                    <select value={newTopic.moduleId || String(modules[0]?.id || '')} onChange={(e) => setNewTopic({ ...newTopic, moduleId: e.target.value })} className="w-full border border-slate-200 rounded-lg px-2.5 py-2 bg-white">
                      {modules.map((m) => <option key={String(m.id)} value={String(m.id)}>{String(m.title)}</option>)}
                    </select>
                    <input required value={newTopic.title} onChange={(e) => setNewTopic({ ...newTopic, title: e.target.value })} placeholder="Topic Title *" className="w-full border border-slate-200 rounded-lg px-2.5 py-2" />
                    <div className="grid grid-cols-2 gap-2">
                      <input value={newTopic.topicCode} onChange={(e) => setNewTopic({ ...newTopic, topicCode: e.target.value })} placeholder="Code (optional)" className="border border-slate-200 rounded-lg px-2.5 py-2 font-mono" />
                      <input type="number" value={newTopic.estimatedMinutes} onChange={(e) => setNewTopic({ ...newTopic, estimatedMinutes: e.target.value })} placeholder="Minutes" className="border border-slate-200 rounded-lg px-2.5 py-2" />
                    </div>
                    <select value={newTopic.deliveryType} onChange={(e) => setNewTopic({ ...newTopic, deliveryType: e.target.value })} className="w-full border border-slate-200 rounded-lg px-2.5 py-2 bg-white">
                      {['Theory', 'Practical', 'Theory & Practical'].map((d) => <option key={d} value={d}>{d}</option>)}
                    </select>
                    <input value={newTopic.description} onChange={(e) => setNewTopic({ ...newTopic, description: e.target.value })} placeholder="Topic description" className="w-full border border-slate-200 rounded-lg px-2.5 py-2" />
                    <button type="submit" className="w-full py-2 font-semibold bg-orange-600 text-white rounded-lg cursor-pointer">
                      Add Topic
                    </button>
                  </form>
                </div>
              )}
            </div>
          </div>
        </>
      )}

      {/* Add/Edit Course Modal */}
      {courseModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-slate-900">
                {editingCourse ? 'Edit Course' : 'Add Course'}
              </h2>
              <button type="button" onClick={() => setCourseModalOpen(false)} className="text-slate-400 hover:text-slate-700 cursor-pointer"><X className="w-5 h-5" /></button>
            </div>
            <form onSubmit={handleSaveCourse} className="space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Course Name *</label>
                <input required value={courseForm.name} onChange={(e) => setCourseForm({ ...courseForm, name: e.target.value })} className="w-full border border-slate-200 rounded-lg px-3 py-2" />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Short Label *</label>
                  <input required value={courseForm.shortLabel} onChange={(e) => setCourseForm({ ...courseForm, shortLabel: e.target.value })} className="w-full border border-slate-200 rounded-lg px-3 py-2" />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Course Code *</label>
                  <input required value={courseForm.courseCode} onChange={(e) => setCourseForm({ ...courseForm, courseCode: e.target.value })} className="w-full border border-slate-200 rounded-lg px-3 py-2 font-mono" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Duration (Months)</label>
                  <input type="number" value={courseForm.durationMonths} onChange={(e) => setCourseForm({ ...courseForm, durationMonths: e.target.value })} className="w-full border border-slate-200 rounded-lg px-3 py-2" />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Status</label>
                  <select value={courseForm.isActive ? '1' : '0'} onChange={(e) => setCourseForm({ ...courseForm, isActive: e.target.value === '1' })} className="w-full border border-slate-200 rounded-lg px-2.5 py-2 bg-white">
                    <option value="1">Active</option>
                    <option value="0">Inactive</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Description</label>
                <textarea rows={2} value={courseForm.description} onChange={(e) => setCourseForm({ ...courseForm, description: e.target.value })} className="w-full border border-slate-200 rounded-lg p-2.5" />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setCourseModalOpen(false)} className="px-3.5 py-2 border border-slate-200 rounded-lg cursor-pointer">Cancel</button>
                <button type="submit" className="px-4 py-2 font-semibold bg-orange-600 text-white rounded-lg cursor-pointer">Save Course</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Topic Modal */}
      {editingTopic && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-slate-900">Edit Syllabus Topic</h2>
              <button type="button" onClick={() => setEditingTopic(null)} className="text-slate-400 hover:text-slate-700 cursor-pointer"><X className="w-5 h-5" /></button>
            </div>
            <form onSubmit={handleUpdateTopic} className="space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Topic Title *</label>
                <input required value={topicEditForm.title} onChange={(e) => setTopicEditForm({ ...topicEditForm, title: e.target.value })} className="w-full border border-slate-200 rounded-lg px-3 py-2" />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Code</label>
                  <input value={topicEditForm.topicCode} onChange={(e) => setTopicEditForm({ ...topicEditForm, topicCode: e.target.value })} className="w-full border border-slate-200 rounded-lg px-3 py-2 font-mono" />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Estimated Minutes</label>
                  <input type="number" value={topicEditForm.estimatedMinutes} onChange={(e) => setTopicEditForm({ ...topicEditForm, estimatedMinutes: e.target.value })} className="w-full border border-slate-200 rounded-lg px-3 py-2" />
                </div>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Type</label>
                <select value={topicEditForm.deliveryType} onChange={(e) => setTopicEditForm({ ...topicEditForm, deliveryType: e.target.value })} className="w-full border border-slate-200 rounded-lg px-2.5 py-2 bg-white">
                  {['Theory', 'Practical', 'Theory & Practical'].map((d) => <option key={d} value={d}>{d}</option>)}
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Description</label>
                <textarea rows={2} value={topicEditForm.description} onChange={(e) => setTopicEditForm({ ...topicEditForm, description: e.target.value })} className="w-full border border-slate-200 rounded-lg p-2.5" />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setEditingTopic(null)} className="px-3.5 py-2 border border-slate-200 rounded-lg cursor-pointer">Cancel</button>
                <button type="submit" className="px-4 py-2 font-semibold bg-orange-600 text-white rounded-lg cursor-pointer">Save Topic</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Bulk Course Import Modal */}
      {courseImportOpen && (
        <BulkImportModal
          spec={COURSE_IMPORT_SPEC}
          onClose={() => setCourseImportOpen(false)}
          onConfirmImport={async (rows) => {
            const res = await apiFetch<{ imported: number; errors: Array<{ row: number; reason: string }> }>('/api/courses/import', {
              method: 'POST',
              body: JSON.stringify({ rows }),
            });
            loadCourses();
            onToast('success', `Imported ${res.imported} course(s).`);
            return res;
          }}
        />
      )}

      {/* View Course Details Modal */}
      {viewCourse && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-xl max-h-[90vh] overflow-y-auto p-6 space-y-4">
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100">
              <div>
                <div className="font-mono text-xs text-slate-500">{String(viewCourse.course_code)}</div>
                <h2 className="font-display text-lg font-bold text-slate-900">{String(viewCourse.name)}</h2>
              </div>
              <button type="button" onClick={() => setViewCourse(null)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">{String(viewCourse.description || 'No description provided.')}</p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="border border-slate-200 rounded-lg p-3">
                <div className="text-slate-500">Duration</div>
                <div className="font-semibold text-slate-900 mt-0.5">{String(viewCourse.duration_label)}</div>
              </div>
              <div className="border border-slate-200 rounded-lg p-3">
                <div className="text-slate-500">Modules</div>
                <div className="font-mono font-bold text-slate-900 mt-0.5 tabular-nums">{String(viewCourse.moduleCount ?? 0)}</div>
              </div>
              <div className="border border-slate-200 rounded-lg p-3">
                <div className="text-slate-500">Topics</div>
                <div className="font-mono font-bold text-slate-900 mt-0.5 tabular-nums">{String(viewCourse.topicCount ?? 0)}</div>
              </div>
              <div className="border border-slate-200 rounded-lg p-3">
                <div className="text-slate-500">Active Learners</div>
                <div className="font-mono font-bold text-blue-600 mt-0.5 tabular-nums">{String(viewCourse.learnerCount ?? 0)}</div>
              </div>
            </div>
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">Associated Batches</h3>
              {((viewCourse.associatedBatches || []) as Array<Record<string, unknown>>).length === 0 ? (
                <p className="text-xs text-slate-500">No batches assigned to this course yet.</p>
              ) : (
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg text-xs max-h-48 overflow-auto">
                  {((viewCourse.associatedBatches || []) as Array<Record<string, unknown>>).map((b) => (
                    <div key={String(b.id)} className="px-3 py-2 flex items-center justify-between gap-2">
                      <div>
                        <span className="font-semibold text-slate-900">{String(b.batch_name)}</span>
                        <span className="ml-2 font-mono text-slate-500">{String(b.batch_code)}</span>
                      </div>
                      <span className="text-slate-600">{String(b.batch_status)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Safe Archive Course Confirmation Modal */}
      {archiveCourseTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-slate-900">Archive Course</h3>
              <button type="button" onClick={() => setArchiveCourseTarget(null)} className="text-slate-400 hover:text-slate-700 cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            {!archiveCourseTarget.check ? (
              <p className="text-slate-500">Checking course batches and learners...</p>
            ) : (
              <div className="space-y-3">
                <p className="text-slate-600 leading-relaxed">
                  Archive <strong>{String(archiveCourseTarget.course.name)}</strong>? Existing batches, learner enrollments, attendance, and historical topic coverage will be preserved.
                </p>
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-1 tabular-nums">
                  <div>Active / Upcoming Batches: <strong>{archiveCourseTarget.check.activeBatchesCount}</strong></div>
                  <div>Total Associated Batches: <strong>{archiveCourseTarget.check.totalBatchesCount}</strong></div>
                  <div>Enrolled Learners: <strong>{archiveCourseTarget.check.learnersCount}</strong></div>
                </div>
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setArchiveCourseTarget(null)} className="px-3.5 py-2 border border-slate-200 rounded-lg cursor-pointer">Cancel</button>
              <button
                type="button"
                disabled={!archiveCourseTarget.check}
                onClick={confirmArchiveCourse}
                className="px-4 py-2 font-semibold bg-red-600 hover:bg-red-700 text-white rounded-lg cursor-pointer disabled:opacity-40"
              >
                Confirm Archive
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Safe Delete Module Modal */}
      {deleteModuleTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-slate-900">Delete Syllabus Module</h3>
              <button type="button" onClick={() => setDeleteModuleTarget(null)} className="text-slate-400 hover:text-slate-700 cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            {!deleteModuleTarget.check ? (
              <p className="text-slate-500">Checking historical topic coverage...</p>
            ) : (
              <div className="space-y-3">
                <p className="text-slate-600 leading-relaxed">
                  {deleteModuleTarget.check.sessionUsageCount > 0 || deleteModuleTarget.check.progressCount > 0
                    ? `Module "${deleteModuleTarget.title}" has historical session/progress records. It will be safely archived so past topic coverage remains intact.`
                    : `Remove module "${deleteModuleTarget.title}" (${deleteModuleTarget.check.topicCount} topic(s))? No historical sessions reference this module.`}
                </p>
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-1 tabular-nums">
                  <div>Topics in Module: <strong>{deleteModuleTarget.check.topicCount}</strong></div>
                  <div>Historical Session References: <strong>{deleteModuleTarget.check.sessionUsageCount}</strong></div>
                  <div>Learner Progress Records: <strong>{deleteModuleTarget.check.progressCount}</strong></div>
                </div>
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setDeleteModuleTarget(null)} className="px-3.5 py-2 border border-slate-200 rounded-lg cursor-pointer">Cancel</button>
              <button
                type="button"
                disabled={!deleteModuleTarget.check}
                onClick={confirmDeleteModule}
                className="px-4 py-2 font-semibold bg-red-600 hover:bg-red-700 text-white rounded-lg cursor-pointer disabled:opacity-40"
              >
                {deleteModuleTarget.check && (deleteModuleTarget.check.sessionUsageCount > 0 || deleteModuleTarget.check.progressCount > 0)
                  ? 'Safely Archive Module'
                  : 'Delete Module'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Safe Delete Topic Modal */}
      {deleteTopicTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-slate-900">Delete Syllabus Topic</h3>
              <button type="button" onClick={() => setDeleteTopicTarget(null)} className="text-slate-400 hover:text-slate-700 cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            {!deleteTopicTarget.check ? (
              <p className="text-slate-500">Checking historical usage...</p>
            ) : (
              <p className="text-slate-600 leading-relaxed">
                {deleteTopicTarget.check.sessionUsageCount > 0 || deleteTopicTarget.check.progressCount > 0
                  ? `"${deleteTopicTarget.title}" is referenced by ${deleteTopicTarget.check.sessionUsageCount} session(s) and ${deleteTopicTarget.check.progressCount} progress record(s). It will be safely archived without deleting past coverage.`
                  : `Permanently remove unused topic "${deleteTopicTarget.title}"?`}
              </p>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setDeleteTopicTarget(null)} className="px-3.5 py-2 border border-slate-200 rounded-lg cursor-pointer">Cancel</button>
              <button
                type="button"
                disabled={!deleteTopicTarget.check}
                onClick={confirmDeleteTopic}
                className="px-4 py-2 font-semibold bg-red-600 hover:bg-red-700 text-white rounded-lg cursor-pointer disabled:opacity-40"
              >
                Confirm
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bulk Syllabus Import Modal */}
      {syllabusImportOpen && (
        <BulkImportModal
          spec={SYLLABUS_IMPORT_SPEC}
          extraHeaderSlot={
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600 flex flex-wrap items-center justify-between gap-2">
              <span>
                Default target when Course column is blank: <strong className="text-slate-900">{String(currentCourse?.name || 'None')}</strong> ({String(currentVersion?.version_label || 'v1.0')})
              </span>
            </div>
          }
          onClose={() => setSyllabusImportOpen(false)}
          onConfirmImport={async (rows) => {
            const res = await apiFetch<{ imported: number; skippedDuplicates: number; errors: Array<{ row: number; reason: string }> }>('/api/syllabus/import', {
              method: 'POST',
              body: JSON.stringify({
                rows,
                courseId: selectedCourseId,
                versionId: selectedVersionId,
              }),
            });
            loadCourses();
            onToast('success', `Imported ${res.imported} syllabus topic(s).`);
            return res;
          }}
        />
      )}
    </div>
  );
}
