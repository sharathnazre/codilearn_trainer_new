import { useEffect, useState } from 'react';
import { Download, FileCode2, Printer } from 'lucide-react';
import { apiFetch, downloadAuthenticatedFile } from '../lib/api';

export function ReportsView({ onToast }: { onToast: (type: 'success' | 'error' | 'info', text: string) => void }) {
  const [reportType, setReportType] = useState<'learners' | 'batches' | 'trainers' | 'sessions'>('learners');
  const [courses, setCourses] = useState<Array<{ id: number; short_label: string }>>([]);
  const [batches, setBatches] = useState<Array<{ id: number; batch_name: string }>>([]);
  const [courseId, setCourseId] = useState('');
  const [batchId, setBatchId] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [rows, setRows] = useState<Array<Record<string, unknown>>>([]);

  useEffect(() => {
    apiFetch<{ courses: typeof courses }>('/api/courses').then((r) => setCourses(r.courses)).catch(() => {});
    apiFetch<{ batches: typeof batches }>('/api/batches').then((r) => setBatches(r.batches)).catch(() => {});
  }, []);

  useEffect(() => {
    const p = new URLSearchParams();
    if (courseId) p.set('courseId', courseId);
    if (batchId) p.set('batchId', batchId);
    if (dateFrom) p.set('dateFrom', dateFrom);
    if (dateTo) p.set('dateTo', dateTo);

    apiFetch<{ rows: Array<Record<string, unknown>> }>(`/api/reports/${reportType}?${p.toString()}`)
      .then((res) => setRows(res.rows))
      .catch((err) => onToast('error', err.message));
  }, [reportType, courseId, batchId, dateFrom, dateTo]);

  function exportCsv() {
    const p = new URLSearchParams();
    if (courseId) p.set('courseId', courseId);
    if (batchId) p.set('batchId', batchId);
    if (dateFrom) p.set('dateFrom', dateFrom);
    if (dateTo) p.set('dateTo', dateTo);
    downloadAuthenticatedFile(`/api/reports/${reportType}/csv?${p.toString()}`, `codilearn-${reportType}-report.csv`)
      .then(() => onToast('success', 'CSV report downloaded.'))
      .catch((err) => onToast('error', err.message));
  }

  const columns = rows.length > 0 ? Object.keys(rows[0]) : [];

  return (
    <div className="space-y-6">
      <div className="no-print flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Reports & Analytics</h1>
          <p className="text-sm text-slate-600 mt-0.5">Generate filterable learner, batch, trainer, and session reports with CSV/Excel and Print/PDF export.</p>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={exportCsv} className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-orange-600 text-white rounded-lg cursor-pointer">
            <Download className="w-3.5 h-3.5" />
            Export CSV / Excel
          </button>
          <button type="button" onClick={() => window.print()} className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-white border border-slate-200 rounded-lg text-slate-700 cursor-pointer">
            <Printer className="w-3.5 h-3.5" />
            Print / PDF
          </button>
        </div>
      </div>

      <div className="no-print bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              ['learners', 'Learner Reports'],
              ['batches', 'Batch Reports'],
              ['trainers', 'Trainer Reports'],
              ['sessions', 'Session Reports'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setReportType(id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg cursor-pointer ${
                reportType === id ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-700'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select value={courseId} onChange={(e) => setCourseId(e.target.value)} className="border border-slate-200 rounded-lg px-2.5 py-1.5 bg-slate-50">
            <option value="">All Courses</option>
            {courses.map((c) => <option key={c.id} value={c.id}>{c.short_label}</option>)}
          </select>
          <select value={batchId} onChange={(e) => setBatchId(e.target.value)} className="border border-slate-200 rounded-lg px-2.5 py-1.5 bg-slate-50">
            <option value="">All Batches</option>
            {batches.map((b) => <option key={b.id} value={b.id}>{b.batch_name}</option>)}
          </select>
          <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="border border-slate-200 rounded-lg px-2 py-1.5 bg-slate-50" />
          <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="border border-slate-200 rounded-lg px-2 py-1.5 bg-slate-50" />
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="max-h-[65vh] overflow-auto">
          <table className="w-full text-xs text-left whitespace-nowrap">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 sticky top-0 z-10">
              <tr>
                {columns.map((c) => (
                  <th key={c} className="px-3 py-2.5 font-semibold capitalize">{c.replace(/_/g, ' ')}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r, i) => (
                <tr key={i}>
                  {columns.map((c) => (
                    <td key={c} className="px-3 py-2.5 text-slate-800 font-mono">{String(r[c] ?? '-')}</td>
                  ))}
                </tr>
              ))}
              {rows.length === 0 && (
                <tr><td colSpan={Math.max(1, columns.length)} className="px-4 py-8 text-center text-slate-500">No rows for selected filters.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export function SettingsHostingerView({ onToast }: { onToast: (type: 'success' | 'error' | 'info', text: string) => void }) {
  const [settings, setSettings] = useState<Record<string, unknown>>({});
  const [hostingerFiles, setHostingerFiles] = useState<Array<{ path: string; description: string; content: string }>>([]);
  const [selectedFilePath, setSelectedFilePath] = useState('database/schema.sql');
  const [auditLogs, setAuditLogs] = useState<Array<Record<string, unknown>>>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    apiFetch<{ settings: Record<string, unknown> }>('/api/settings').then((r) => setSettings(r.settings)).catch(() => {});
    apiFetch<{ files: typeof hostingerFiles }>('/api/hostinger/preview').then((r) => setHostingerFiles(r.files)).catch(() => {});
    apiFetch<{ logs: typeof auditLogs }>('/api/audit-logs').then((r) => setAuditLogs(r.logs)).catch(() => {});
  }, []);

  async function saveSettings() {
    setSaving(true);
    try {
      await apiFetch('/api/settings', { method: 'PUT', body: JSON.stringify({ settings }) });
      onToast('success', 'Application settings updated.');
    } catch (err: unknown) {
      onToast('error', err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  }

  const activeFile = hostingerFiles.find((f) => f.path === selectedFilePath) || hostingerFiles[0];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900">Application Settings & Hostinger Deployment</h1>
        <p className="text-sm text-slate-600 mt-0.5">
          Configure attention thresholds, custom batch languages, audit logs, and export the complete PHP 8.2 + MySQL Hostinger Business package.
        </p>
      </div>

      {/* Hostinger PHP 8.2 + MySQL Export Package */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100">
          <div>
            <div className="flex items-center gap-2 text-xs font-mono text-blue-600 font-semibold">
              <FileCode2 className="w-4 h-4" />
              <span>HOSTINGER BUSINESS DEPLOYMENT PACKAGE · PHP 8.2+ · MYSQL / MARIADB</span>
            </div>
            <h2 className="font-display text-lg font-bold text-slate-900 mt-1">
              Download Deployable PHP & MySQL Source Bundle (https://trainer.codilearn.com)
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Includes the normalized 29-table MySQL schema, initial seed SQL, PDO prepared-statement models, CSRF/RBAC middleware, Apache .htaccess, and deployment guide.
            </p>
          </div>
          <button
            type="button"
            onClick={() =>
              downloadAuthenticatedFile('/api/hostinger/download', 'codilearn-hostinger-php-mysql.zip')
                .then(() => onToast('success', 'Downloaded codilearn-hostinger-php-mysql.zip'))
                .catch((err) => onToast('error', err.message))
            }
            className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold bg-orange-600 hover:bg-orange-700 text-white rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            Download Hostinger ZIP ({hostingerFiles.length} files)
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-4 border border-slate-200 rounded-lg divide-y divide-slate-100 max-h-80 overflow-y-auto">
            {hostingerFiles.map((f) => (
              <button
                key={f.path}
                type="button"
                onClick={() => setSelectedFilePath(f.path)}
                className={`w-full text-left px-3 py-2.5 text-xs cursor-pointer ${
                  activeFile?.path === f.path ? 'bg-blue-50 text-blue-700 font-semibold' : 'hover:bg-slate-50 text-slate-700'
                }`}
              >
                <div className="font-mono truncate">{f.path}</div>
                <div className="text-[11px] text-slate-500 font-normal truncate">{f.description}</div>
              </button>
            ))}
          </div>
          <div className="lg:col-span-8 border border-slate-200 rounded-lg bg-slate-900 text-slate-100 p-4 max-h-80 overflow-auto">
            <div className="text-[11px] font-mono text-slate-400 mb-2">{activeFile?.path}</div>
            <pre className="text-xs font-mono whitespace-pre-wrap">{activeFile?.content || 'Loading...'}</pre>
          </div>
        </div>
      </div>

      {/* System Settings Form */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-base font-bold text-slate-900">Institute & Operations Configuration</h2>
          <button
            type="button"
            disabled={saving}
            onClick={saveSettings}
            className="px-4 py-2 text-xs font-semibold bg-blue-600 text-white rounded-lg cursor-pointer"
          >
            {saving ? 'Saving...' : 'Save Settings'}
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
          <div>
            <label className="block font-medium text-slate-700 mb-1">Institute Name</label>
            <input value={String(settings.instituteName || '')} onChange={(e) => setSettings({ ...settings, instituteName: e.target.value })} className="w-full border border-slate-200 rounded-lg px-3 py-2" />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Application URL</label>
            <input value={String(settings.appUrl || '')} onChange={(e) => setSettings({ ...settings, appUrl: e.target.value })} className="w-full border border-slate-200 rounded-lg px-3 py-2 font-mono" />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Time Zone</label>
            <input value={String(settings.timeZone || '')} onChange={(e) => setSettings({ ...settings, timeZone: e.target.value })} className="w-full border border-slate-200 rounded-lg px-3 py-2 font-mono" />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Low Attendance Threshold (%)</label>
            <input type="number" value={Number(settings.attendanceThreshold ?? 75)} onChange={(e) => setSettings({ ...settings, attendanceThreshold: Number(e.target.value) })} className="w-full border border-slate-200 rounded-lg px-3 py-2 font-mono" />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Low Progress Threshold (%)</label>
            <input type="number" value={Number(settings.lowProgressThreshold ?? 50)} onChange={(e) => setSettings({ ...settings, lowProgressThreshold: Number(e.target.value) })} className="w-full border border-slate-200 rounded-lg px-3 py-2 font-mono" />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Custom Batch Languages (comma-separated)</label>
            <input
              value={Array.isArray(settings.customLanguages) ? (settings.customLanguages as string[]).join(', ') : ''}
              onChange={(e) => setSettings({ ...settings, customLanguages: e.target.value.split(',').map((s) => s.trim()).filter(Boolean) })}
              className="w-full border border-slate-200 rounded-lg px-3 py-2"
            />
          </div>
        </div>
      </div>

      {/* Audit Logs */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
        <h2 className="font-display text-base font-bold text-slate-900">Security & Operations Audit Logs</h2>
        <div className="max-h-64 overflow-auto border border-slate-200 rounded-lg">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 sticky top-0 z-10">
              <tr>
                <th className="px-3 py-2">Timestamp</th>
                <th className="px-3 py-2">Actor</th>
                <th className="px-3 py-2">Action</th>
                <th className="px-3 py-2">Entity</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {auditLogs.map((log) => (
                <tr key={String(log.id)}>
                  <td className="px-3 py-2 font-mono text-slate-500">{String(log.created_at)}</td>
                  <td className="px-3 py-2 font-medium text-slate-900">{String(log.actor_name || 'System')}</td>
                  <td className="px-3 py-2 font-mono text-blue-700">{String(log.action)}</td>
                  <td className="px-3 py-2 text-slate-600">{String(log.entity_type)} #{String(log.entity_id || '-')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
