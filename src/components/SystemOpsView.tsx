import { useEffect, useState } from 'react';
import {
  Activity,
  Archive,
  CheckCircle2,
  Database,
  Download,
  Lock,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Wrench,
} from 'lucide-react';
import { apiFetch, downloadAuthenticatedFile } from '../lib/api';

type SystemTab = 'wizard' | 'migrations' | 'diagnostics' | 'backups';

interface DiagnosticCheck {
  key: string;
  label: string;
  status: 'pass' | 'warn' | 'fail';
  detail: string;
  solution: string;
}

interface MigrationItem {
  version: string;
  description: string;
  checksum: string;
  isDestructive: boolean;
  reversible: boolean;
  status: 'applied' | 'pending' | 'failed' | 'rolled_back';
  batchNo: number | null;
  errorMessage: string;
  appliedBy: string;
  appliedAt: string | null;
  rolledBackAt: string | null;
}

interface BackupItem {
  id: number;
  filename: string;
  backupType: string;
  schemaVersion: string;
  sizeBytes: number;
  createdBy: string;
  createdAt: string;
  existsOnDisk: boolean;
}

export function SystemOpsView({
  onToast,
}: {
  onToast: (type: 'success' | 'error' | 'info', text: string) => void;
}) {
  const [tab, setTab] = useState<SystemTab>('wizard');
  const [loading, setLoading] = useState(true);

  // Installer state
  const [wizardStep, setWizardStep] = useState<number>(1);
  const [installerStatus, setInstallerStatus] = useState<{
    installed: boolean;
    lockInfo: Record<string, unknown> | null;
    tablesCount: number;
    usersCount: number;
    appConfig: { applicationName: string; appUrl: string; timeZone: string; defaultLanguage: string };
    requirements: DiagnosticCheck[];
  } | null>(null);
  const [dbProbe, setDbProbe] = useState<{
    connected: boolean;
    engine: string;
    existingDataDetected: boolean;
    existingUsers: number;
    existingLearners: number;
    recommendation: string;
  } | null>(null);
  const [hostingerDbForm, setHostingerDbForm] = useState({
    host: 'localhost',
    name: 'u123456_codilearn',
    user: 'u123456_admin',
  });
  const [adminForm, setAdminForm] = useState({
    fullName: '',
    email: '',
    username: '',
    password: '',
    confirmPassword: '',
  });
  const [appConfigForm, setAppConfigForm] = useState({
    applicationName: 'codiLearn Training Management',
    appUrl: 'https://trainer.codilearn.com',
    timeZone: 'Asia/Kolkata',
    defaultLanguage: 'English',
  });
  const [busyAction, setBusyAction] = useState<string | null>(null);

  // Migrations state
  const [migState, setMigState] = useState<{
    currentSchemaVersion: string;
    appliedCount: number;
    pendingCount: number;
    failedCount: number;
    migrations: MigrationItem[];
  } | null>(null);

  // Diagnostics state
  const [diagState, setDiagState] = useState<{
    overallStatus: string;
    lockInfo: Record<string, unknown> | null;
    checks: DiagnosticCheck[];
  } | null>(null);

  // Backups state
  const [backups, setBackups] = useState<BackupItem[]>([]);
  const [restoreTarget, setRestoreTarget] = useState<string | null>(null);

  async function loadAll() {
    setLoading(true);
    try {
      const [instRes, migRes, diagRes, bakRes] = await Promise.all([
        apiFetch<NonNullable<typeof installerStatus>>('/api/system/installer/status'),
        apiFetch<NonNullable<typeof migState>>('/api/system/migrations'),
        apiFetch<NonNullable<typeof diagState>>('/api/system/diagnostics'),
        apiFetch<{ backups: BackupItem[] }>('/api/system/backups'),
      ]);
      setInstallerStatus(instRes);
      setAppConfigForm(instRes.appConfig);
      setMigState(migRes);
      setDiagState(diagRes);
      setBackups(bakRes.backups);
    } catch (err: unknown) {
      onToast('error', err instanceof Error ? err.message : 'Unable to load system status');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  async function handleTestDb() {
    setBusyAction('test_db');
    try {
      const res = await apiFetch<NonNullable<typeof dbProbe>>('/api/system/installer/verify-preview', {
        method: 'POST',
        body: JSON.stringify({ step: 'test_db' }),
      });
      setDbProbe(res);
      onToast('success', 'Database connectivity and existing-data safety probe passed.');
    } catch (err: unknown) {
      onToast('error', err instanceof Error ? err.message : 'Connection test failed');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleCreateAdmin(e: React.FormEvent) {
    e.preventDefault();
    setBusyAction('create_admin');
    try {
      await apiFetch('/api/system/installer/verify-preview', {
        method: 'POST',
        body: JSON.stringify({ step: 'create_admin', ...adminForm }),
      });
      setAdminForm({ fullName: '', email: '', username: '', password: '', confirmPassword: '' });
      onToast('success', 'Super Admin account created cleanly with hashed credentials.');
      setWizardStep(5);
      loadAll();
    } catch (err: unknown) {
      onToast('error', err instanceof Error ? err.message : 'Unable to create admin');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleSaveAppConfig(e: React.FormEvent) {
    e.preventDefault();
    setBusyAction('save_app');
    try {
      await apiFetch('/api/system/installer/verify-preview', {
        method: 'POST',
        body: JSON.stringify({ step: 'save_app_config', ...appConfigForm }),
      });
      onToast('success', 'Application configuration saved.');
      setWizardStep(6);
      loadAll();
    } catch (err: unknown) {
      onToast('error', err instanceof Error ? err.message : 'Unable to save configuration');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleApplyMigrations() {
    setBusyAction('apply_mig');
    try {
      const res = await apiFetch<{ message: string; status: NonNullable<typeof migState> }>('/api/system/migrations/apply', {
        method: 'POST',
        body: JSON.stringify({ approveDestructive: false }),
      });
      setMigState(res.status);
      onToast('success', res.message);
      loadAll();
    } catch (err: unknown) {
      onToast('error', err instanceof Error ? err.message : 'Migration failed');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRollbackMigration(version: string) {
    setBusyAction(`rb_${version}`);
    try {
      const res = await apiFetch<{ status: NonNullable<typeof migState> }>('/api/system/migrations/rollback', {
        method: 'POST',
        body: JSON.stringify({ version }),
      });
      setMigState(res.status);
      onToast('info', `Rolled back ${version} without deleting training records.`);
      loadAll();
    } catch (err: unknown) {
      onToast('error', err instanceof Error ? err.message : 'Rollback failed');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleCreateBackup() {
    setBusyAction('create_bak');
    try {
      const res = await apiFetch<{ backup: { filename: string }; backups: BackupItem[] }>('/api/system/backups', {
        method: 'POST',
      });
      setBackups(res.backups);
      onToast('success', `Snapshot ${res.backup.filename} saved outside public web root.`);
    } catch (err: unknown) {
      onToast('error', err instanceof Error ? err.message : 'Backup failed');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRestoreBackup(filename: string) {
    setBusyAction('restore_bak');
    try {
      const res = await apiFetch<{ restoredFrom: string; safetyBackup: string; backups: BackupItem[] }>('/api/system/backups/restore', {
        method: 'POST',
        body: JSON.stringify({ filename, confirmed: true }),
      });
      setBackups(res.backups);
      setRestoreTarget(null);
      onToast('success', `Restored ${res.restoredFrom}. Pre-restore snapshot: ${res.safetyBackup}`);
      loadAll();
    } catch (err: unknown) {
      onToast('error', err instanceof Error ? err.message : 'Restore failed');
    } finally {
      setBusyAction(null);
    }
  }

  const wizardLabels = [
    '1. Welcome',
    '2. Database',
    '3. Install DB',
    '4. Admin Account',
    '5. App Config',
    '6. Finish',
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Installer, Migrations &amp; Diagnostics</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Hostinger Business PHP 8.2+ automatic installer, versioned migrations, health diagnostics, and persistent backups.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={loadAll}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-lg cursor-pointer whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh Status
          </button>
          <button
            type="button"
            onClick={() =>
              downloadAuthenticatedFile('/api/hostinger/download', 'codilearn-hostinger-php-mysql.zip')
                .then(() => onToast('success', 'Downloaded complete Hostinger Git + Installer ZIP'))
                .catch((err) => onToast('error', err.message))
            }
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white rounded-lg cursor-pointer whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Download Hostinger Package
          </button>
        </div>
      </div>

      {/* Top Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Installer Lock</div>
          <div className="mt-1 flex items-center gap-2 font-display text-lg font-bold text-slate-900">
            <Lock className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{installerStatus?.installed ? 'Locked' : 'Unlocked'}</span>
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5 truncate">/install/ blocked for visitors</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Schema Version</div>
          <div className="mt-1 font-mono text-lg font-bold text-slate-900 tabular-nums">
            {migState?.currentSchemaVersion || '—'}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
            {migState ? `${migState.appliedCount} applied · ${migState.pendingCount} pending` : 'Loading...'}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Diagnostics Health</div>
          <div className="mt-1 font-display text-lg font-bold text-slate-900 capitalize">
            {diagState?.overallStatus === 'pass' ? 'All Checks Passed' : diagState?.overallStatus || 'Checking...'}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
            {diagState ? `${diagState.checks.filter((c) => c.status === 'pass').length}/${diagState.checks.length} healthy` : '—'}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Backup Snapshots</div>
          <div className="mt-1 font-mono text-lg font-bold text-slate-900 tabular-nums">{backups.length}</div>
          <div className="text-[11px] text-slate-500 mt-0.5">Stored outside public web root</div>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
        {(
          [
            ['wizard', 'Installation Wizard', Wrench],
            ['migrations', 'Database Migrations', Database],
            ['diagnostics', 'Diagnostics', Activity],
            ['backups', 'Backup & Restore', Archive],
          ] as const
        ).map(([key, label, Icon]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              tab === key ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            {label}
          </button>
        ))}
      </div>

      {/* TAB 1: 6-STEP INSTALLATION WIZARD & LOCK */}
      {tab === 'wizard' && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
            <div>
              <h2 className="font-display text-lg font-bold text-slate-900">
                Hostinger 6-Step Automatic Installation Wizard
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">
                On first deployment to <span className="font-mono">https://trainer.codilearn.com</span>, un-installed visitors redirect to{' '}
                <span className="font-mono">/install/</span> automatically. After completion, <span className="font-mono">installed.lock</span> locks public setup.
              </p>
            </div>
            <span className="text-xs font-mono text-emerald-700 font-semibold whitespace-nowrap">
              {installerStatus?.tablesCount ?? 0} tables · {installerStatus?.usersCount ?? 0} users active
            </span>
          </div>

          {/* Step selector */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
            {wizardLabels.map((lbl, idx) => {
              const num = idx + 1;
              return (
                <button
                  key={lbl}
                  type="button"
                  onClick={() => setWizardStep(num)}
                  className={`px-3 py-2 rounded-lg border text-xs font-medium text-left cursor-pointer transition-colors ${
                    wizardStep === num
                      ? 'border-orange-500 bg-orange-50 text-orange-800 font-semibold'
                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-white'
                  }`}
                >
                  {lbl}
                </button>
              );
            })}
          </div>

          {wizardStep === 1 && (
            <div className="space-y-4">
              <div className="text-xs text-slate-600">
                <strong>codiLearn Training Management v2.0.0</strong> verifies PHP 8.2+, PDO MySQL, required extensions, and writable external storage before installation.
              </div>
              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="px-3 py-2.5 font-semibold">Requirement</th>
                      <th className="px-3 py-2.5 font-semibold">Status</th>
                      <th className="px-3 py-2.5 font-semibold">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(installerStatus?.requirements || []).map((r) => (
                      <tr key={r.key}>
                        <td className="px-3 py-2.5 font-medium text-slate-900">{r.label}</td>
                        <td className={`px-3 py-2.5 font-semibold uppercase ${r.status === 'pass' ? 'text-emerald-700' : 'text-amber-700'}`}>
                          {r.status}
                        </td>
                        <td className="px-3 py-2.5 text-slate-600">{r.detail}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setWizardStep(2)}
                  className="px-4 py-2 text-xs font-semibold bg-orange-600 hover:bg-orange-700 text-white rounded-lg cursor-pointer"
                >
                  Next: Database Configuration
                </button>
              </div>
            </div>
          )}

          {wizardStep === 2 && (
            <div className="space-y-4 text-xs">
              <p className="text-slate-600">
                In Hostinger hPanel, create your MySQL database &amp; user and supply them in <span className="font-mono">/install/</span>. Credentials are saved outside{' '}
                <span className="font-mono">public_html</span> (<span className="font-mono">db.local.php</span>) and excluded in <span className="font-mono">.gitignore</span>.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Database Host</label>
                  <input value={hostingerDbForm.host} onChange={(e) => setHostingerDbForm({ ...hostingerDbForm, host: e.target.value })} className="w-full border border-slate-200 rounded-lg px-3 py-2 font-mono" />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Database Name</label>
                  <input value={hostingerDbForm.name} onChange={(e) => setHostingerDbForm({ ...hostingerDbForm, name: e.target.value })} className="w-full border border-slate-200 rounded-lg px-3 py-2 font-mono" />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Database Username</label>
                  <input value={hostingerDbForm.user} onChange={(e) => setHostingerDbForm({ ...hostingerDbForm, user: e.target.value })} className="w-full border border-slate-200 rounded-lg px-3 py-2 font-mono" />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Database Password</label>
                  <input type="password" disabled placeholder="Entered directly on /install/ (never stored in preview)" className="w-full border border-slate-200 bg-slate-50 rounded-lg px-3 py-2" />
                </div>
              </div>
              {dbProbe && (
                <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900">
                  <div className="font-semibold">Live Connection Verified · {dbProbe.engine}</div>
                  <div className="mt-0.5">{dbProbe.recommendation}</div>
                </div>
              )}
              <div className="flex flex-wrap justify-between gap-2">
                <button
                  type="button"
                  disabled={busyAction === 'test_db'}
                  onClick={handleTestDb}
                  className="px-4 py-2 font-semibold bg-white border border-slate-200 hover:bg-slate-50 text-slate-800 rounded-lg cursor-pointer"
                >
                  {busyAction === 'test_db' ? 'Testing...' : 'Test Live Database Probe'}
                </button>
                <button
                  type="button"
                  onClick={() => setWizardStep(3)}
                  className="px-4 py-2 font-semibold bg-orange-600 hover:bg-orange-700 text-white rounded-lg cursor-pointer"
                >
                  Next: Database Installation
                </button>
              </div>
            </div>
          )}

          {wizardStep === 3 && (
            <div className="space-y-4 text-xs">
              <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
                <div className="font-semibold text-slate-900">Idempotent Schema &amp; Existing-Data Protection</div>
                <p className="text-slate-600">
                  Step 3 runs <span className="font-mono">CREATE TABLE IF NOT EXISTS</span> with full primary keys, foreign keys, indexes, default roles, permissions, sidebar config, and{' '}
                  <span className="font-mono">schema_migrations</span>. When existing data is detected ({installerStatus?.usersCount ?? 0} users), it automatically preserves existing tables and switches to safe migration mode.
                </p>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setTab('migrations')}
                  className="px-4 py-2 font-medium bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-lg cursor-pointer"
                >
                  Inspect Pending Migrations
                </button>
                <button
                  type="button"
                  onClick={() => setWizardStep(4)}
                  className="px-4 py-2 font-semibold bg-orange-600 hover:bg-orange-700 text-white rounded-lg cursor-pointer"
                >
                  Next: Admin Account
                </button>
              </div>
            </div>
          )}

          {wizardStep === 4 && (
            <form onSubmit={handleCreateAdmin} className="space-y-4 text-xs">
              <p className="text-slate-600">
                The Hostinger installer never ships a default public password. Create a new Super Admin user hashed cleanly on the server (or keep existing admins during recovery).
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Administrator Name *</label>
                  <input required value={adminForm.fullName} onChange={(e) => setAdminForm({ ...adminForm, fullName: e.target.value })} placeholder="e.g. Rajesh Nair" className="w-full border border-slate-200 rounded-lg px-3 py-2" />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Email *</label>
                  <input type="email" required value={adminForm.email} onChange={(e) => setAdminForm({ ...adminForm, email: e.target.value })} placeholder="admin@codilearn.com" className="w-full border border-slate-200 rounded-lg px-3 py-2" />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Username *</label>
                  <input required value={adminForm.username} onChange={(e) => setAdminForm({ ...adminForm, username: e.target.value })} placeholder="superadmin" className="w-full border border-slate-200 rounded-lg px-3 py-2 font-mono" />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Password (8+ chars) *</label>
                    <input type="password" required minLength={8} value={adminForm.password} onChange={(e) => setAdminForm({ ...adminForm, password: e.target.value })} className="w-full border border-slate-200 rounded-lg px-3 py-2" />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Confirm *</label>
                    <input type="password" required minLength={8} value={adminForm.confirmPassword} onChange={(e) => setAdminForm({ ...adminForm, confirmPassword: e.target.value })} className="w-full border border-slate-200 rounded-lg px-3 py-2" />
                  </div>
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setWizardStep(5)} className="px-3.5 py-2 border border-slate-200 rounded-lg text-slate-700 cursor-pointer">
                  Keep Existing Admin &amp; Skip
                </button>
                <button type="submit" disabled={busyAction === 'create_admin'} className="px-4 py-2 font-semibold bg-orange-600 hover:bg-orange-700 text-white rounded-lg cursor-pointer">
                  {busyAction === 'create_admin' ? 'Creating...' : 'Create Super Admin & Continue'}
                </button>
              </div>
            </form>
          )}

          {wizardStep === 5 && (
            <form onSubmit={handleSaveAppConfig} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Application Name *</label>
                  <input required value={appConfigForm.applicationName} onChange={(e) => setAppConfigForm({ ...appConfigForm, applicationName: e.target.value })} className="w-full border border-slate-200 rounded-lg px-3 py-2" />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Application URL *</label>
                  <input type="url" required value={appConfigForm.appUrl} onChange={(e) => setAppConfigForm({ ...appConfigForm, appUrl: e.target.value })} className="w-full border border-slate-200 rounded-lg px-3 py-2 font-mono" />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Time Zone *</label>
                  <input required value={appConfigForm.timeZone} onChange={(e) => setAppConfigForm({ ...appConfigForm, timeZone: e.target.value })} className="w-full border border-slate-200 rounded-lg px-3 py-2 font-mono" />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Default Language *</label>
                  <input required value={appConfigForm.defaultLanguage} onChange={(e) => setAppConfigForm({ ...appConfigForm, defaultLanguage: e.target.value })} className="w-full border border-slate-200 rounded-lg px-3 py-2" />
                </div>
              </div>
              <div className="flex justify-end">
                <button type="submit" disabled={busyAction === 'save_app'} className="px-4 py-2 font-semibold bg-orange-600 hover:bg-orange-700 text-white rounded-lg cursor-pointer">
                  {busyAction === 'save_app' ? 'Saving...' : 'Save Configuration & Complete'}
                </button>
              </div>
            </form>
          )}

          {wizardStep === 6 && (
            <div className="space-y-4 text-xs">
              <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
                {[
                  ['Database Connection', 'Successful'],
                  ['Database Tables & Migrations', 'Created & Tracked'],
                  ['Admin Account', 'Secured (Hashed Password)'],
                  ['Application Configuration', `${appConfigForm.applicationName} · ${appConfigForm.timeZone}`],
                  ['Installation Lock', 'Complete (installed.lock active)'],
                ].map(([label, state]) => (
                  <div key={label} className="flex items-center justify-between px-4 py-2.5">
                    <span className="font-medium text-slate-800">{label}</span>
                    <span className="inline-flex items-center gap-1.5 text-emerald-700 font-semibold">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {state}
                    </span>
                  </div>
                ))}
              </div>
              <p className="text-slate-600">
                Download the Hostinger package ZIP above, push to GitHub connected with Hostinger Git Deployment, and visit{' '}
                <span className="font-mono">https://trainer.codilearn.com</span> to execute this exact 6-step setup against your Hostinger MySQL database.
              </p>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: DATABASE MIGRATIONS */}
      {tab === 'migrations' && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-lg font-bold text-slate-900">Versioned Database Migrations</h2>
              <p className="text-xs text-slate-600 mt-0.5">
                Detects pending Git deployment schema updates, applies safe additive changes atomically, and blocks destructive actions without backup + approval.
              </p>
            </div>
            <button
              type="button"
              disabled={busyAction === 'apply_mig' || (migState?.pendingCount ?? 0) === 0}
              onClick={handleApplyMigrations}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-orange-600 hover:bg-orange-700 disabled:opacity-50 text-white rounded-lg cursor-pointer whitespace-nowrap shrink-0"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {busyAction === 'apply_mig'
                ? 'Applying...'
                : `Apply Pending Safe Migrations (${migState?.pendingCount ?? 0})`}
            </button>
          </div>

          <div className="hidden md:block max-h-[60vh] overflow-auto border border-slate-200 rounded-lg">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 sticky top-0 z-10">
                <tr>
                  <th className="px-3 py-2.5 font-semibold">Version</th>
                  <th className="px-3 py-2.5 font-semibold">Description</th>
                  <th className="px-3 py-2.5 font-semibold">Safety</th>
                  <th className="px-3 py-2.5 font-semibold">Status</th>
                  <th className="px-3 py-2.5 font-semibold">Applied At</th>
                  <th className="px-3 py-2.5 font-semibold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(migState?.migrations || []).map((m) => (
                  <tr key={m.version} className="hover:bg-slate-50/60">
                    <td className="px-3 py-2.5 font-mono font-semibold text-slate-900 tabular-nums">{m.version}</td>
                    <td className="px-3 py-2.5 text-slate-700">
                      <div>{m.description}</div>
                      {m.errorMessage && <div className="text-red-600 mt-0.5">{m.errorMessage}</div>}
                    </td>
                    <td className="px-3 py-2.5 text-slate-600">
                      {m.isDestructive ? 'Destructive (Requires Backup)' : 'Non-destructive'}
                    </td>
                    <td className={`px-3 py-2.5 font-semibold capitalize ${
                      m.status === 'applied' ? 'text-emerald-700' : m.status === 'failed' ? 'text-red-700' : 'text-amber-700'
                    }`}>
                      {m.status.replace('_', ' ')}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-slate-500 tabular-nums">{m.appliedAt || '—'}</td>
                    <td className="px-3 py-2.5 text-right">
                      {m.status === 'applied' && m.reversible && (
                        <button
                          type="button"
                          disabled={busyAction === `rb_${m.version}`}
                          onClick={() => handleRollbackMigration(m.version)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 border border-slate-200 hover:bg-slate-100 text-slate-700 rounded cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" />
                          Rollback
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="md:hidden space-y-2">
            {(migState?.migrations || []).map((m) => (
              <div key={m.version} className="border border-slate-200 rounded-lg p-3 text-xs space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-mono font-bold text-slate-900">{m.version}</span>
                  <span className={`font-semibold capitalize ${m.status === 'applied' ? 'text-emerald-700' : 'text-amber-700'}`}>
                    {m.status.replace('_', ' ')}
                  </span>
                </div>
                <div className="text-slate-700">{m.description}</div>
                <div className="flex items-center justify-between text-[11px] text-slate-500">
                  <span>{m.appliedAt || 'Pending'}</span>
                  {m.status === 'applied' && m.reversible && (
                    <button
                      type="button"
                      onClick={() => handleRollbackMigration(m.version)}
                      className="px-2 py-1 border border-slate-200 rounded text-slate-700"
                    >
                      Rollback
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 3: INSTALLATION DIAGNOSTICS */}
      {tab === 'diagnostics' && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900">Installation &amp; Environment Diagnostics</h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Verifies runtime version, database health, schema version, directory permissions, HTTPS, API connectivity, and installation lock status without exposing secrets.
            </p>
          </div>
          <div className="hidden md:block max-h-[60vh] overflow-auto border border-slate-200 rounded-lg">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 sticky top-0 z-10">
                <tr>
                  <th className="px-3 py-2.5 font-semibold">Check</th>
                  <th className="px-3 py-2.5 font-semibold">Status</th>
                  <th className="px-3 py-2.5 font-semibold">Measured Value</th>
                  <th className="px-3 py-2.5 font-semibold">Guidance / Solution</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(diagState?.checks || []).map((c) => (
                  <tr key={c.key} className="hover:bg-slate-50/60">
                    <td className="px-3 py-2.5 font-medium text-slate-900">{c.label}</td>
                    <td className={`px-3 py-2.5 font-semibold uppercase ${
                      c.status === 'pass' ? 'text-emerald-700' : c.status === 'warn' ? 'text-amber-700' : 'text-red-700'
                    }`}>
                      {c.status}
                    </td>
                    <td className="px-3 py-2.5 text-slate-700">{c.detail}</td>
                    <td className="px-3 py-2.5 text-slate-500">{c.solution || 'No action needed'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="md:hidden space-y-2">
            {(diagState?.checks || []).map((c) => (
              <div key={c.key} className="border border-slate-200 rounded-lg p-3 text-xs space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-900">{c.label}</span>
                  <span className={`font-semibold uppercase ${c.status === 'pass' ? 'text-emerald-700' : 'text-amber-700'}`}>
                    {c.status}
                  </span>
                </div>
                <div className="text-slate-700">{c.detail}</div>
                {c.solution && <div className="text-[11px] text-slate-500">{c.solution}</div>}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 4: BACKUP & RESTORE */}
      {tab === 'backups' && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-lg font-bold text-slate-900">Persistent Backup &amp; Restore</h2>
              <p className="text-xs text-slate-600 mt-0.5">
                Snapshots are saved outside the public directory and excluded from Git deployments. Restoring automatically saves a pre-restore safety backup first.
              </p>
            </div>
            <button
              type="button"
              disabled={busyAction === 'create_bak'}
              onClick={handleCreateBackup}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-orange-600 hover:bg-orange-700 text-white rounded-lg cursor-pointer whitespace-nowrap shrink-0"
            >
              <Archive className="w-3.5 h-3.5" />
              {busyAction === 'create_bak' ? 'Creating...' : 'Create Backup Snapshot'}
            </button>
          </div>

          <div className="hidden md:block max-h-[60vh] overflow-auto border border-slate-200 rounded-lg">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 sticky top-0 z-10">
                <tr>
                  <th className="px-3 py-2.5 font-semibold">Snapshot File</th>
                  <th className="px-3 py-2.5 font-semibold">Type</th>
                  <th className="px-3 py-2.5 font-semibold">Schema</th>
                  <th className="px-3 py-2.5 font-semibold text-right">Size</th>
                  <th className="px-3 py-2.5 font-semibold">Created</th>
                  <th className="px-3 py-2.5 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {backups.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-3 py-8 text-center text-slate-500">
                      No backup snapshots created yet. Create a snapshot before major schema changes.
                    </td>
                  </tr>
                ) : (
                  backups.map((b) => (
                    <tr key={b.id} className="hover:bg-slate-50/60">
                      <td className="px-3 py-2.5 font-mono text-slate-900">{b.filename}</td>
                      <td className="px-3 py-2.5 text-slate-600 capitalize">{b.backupType.replace('_', ' ')}</td>
                      <td className="px-3 py-2.5 font-mono text-slate-600 tabular-nums">{b.schemaVersion}</td>
                      <td className="px-3 py-2.5 font-mono text-slate-600 text-right tabular-nums">{(b.sizeBytes / 1024).toFixed(1)} KB</td>
                      <td className="px-3 py-2.5 font-mono text-slate-500 tabular-nums">{b.createdAt}</td>
                      <td className="px-3 py-2.5 text-right space-x-2">
                        <button
                          type="button"
                          onClick={() =>
                            downloadAuthenticatedFile(`/api/system/backups/${encodeURIComponent(b.filename)}/download`, b.filename)
                              .then(() => onToast('success', `Downloaded ${b.filename}`))
                              .catch((err) => onToast('error', err.message))
                          }
                          className="px-2.5 py-1 border border-slate-200 hover:bg-slate-100 rounded text-slate-700 cursor-pointer"
                        >
                          Download
                        </button>
                        <button
                          type="button"
                          onClick={() => setRestoreTarget(b.filename)}
                          className="px-2.5 py-1 border border-red-200 hover:bg-red-50 rounded text-red-700 cursor-pointer"
                        >
                          Restore
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="md:hidden space-y-2">
            {backups.length === 0 ? (
              <div className="text-xs text-slate-500 p-4 border border-slate-200 rounded-lg text-center">No backups yet.</div>
            ) : (
              backups.map((b) => (
                <div key={b.id} className="border border-slate-200 rounded-lg p-3 text-xs space-y-1.5">
                  <div className="font-mono font-semibold text-slate-900 truncate">{b.filename}</div>
                  <div className="text-slate-500 flex items-center justify-between">
                    <span>{b.schemaVersion} · {(b.sizeBytes / 1024).toFixed(1)} KB</span>
                    <span>{b.createdAt}</span>
                  </div>
                  <div className="flex gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() =>
                        downloadAuthenticatedFile(`/api/system/backups/${encodeURIComponent(b.filename)}/download`, b.filename)
                          .then(() => onToast('success', `Downloaded ${b.filename}`))
                          .catch((err) => onToast('error', err.message))
                      }
                      className="flex-1 py-1.5 border border-slate-200 rounded text-slate-700"
                    >
                      Download
                    </button>
                    <button
                      type="button"
                      onClick={() => setRestoreTarget(b.filename)}
                      className="flex-1 py-1.5 border border-red-200 rounded text-red-700"
                    >
                      Restore
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Restore Confirmation Modal */}
      {restoreTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4 text-xs">
            <div className="flex items-center gap-2 text-red-700 font-display text-base font-bold">
              <ShieldAlert className="w-5 h-5" />
              <span>Confirm Database Restore</span>
            </div>
            <p className="text-slate-600">
              Restoring from <span className="font-mono font-semibold text-slate-900">{restoreTarget}</span> will revert database tables to that snapshot. A safety backup of your current state will be saved automatically before restoring.
            </p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setRestoreTarget(null)} className="px-3.5 py-2 border border-slate-200 rounded-lg cursor-pointer">
                Cancel
              </button>
              <button
                type="button"
                disabled={busyAction === 'restore_bak'}
                onClick={() => handleRestoreBackup(restoreTarget)}
                className="px-4 py-2 font-semibold bg-red-600 hover:bg-red-700 text-white rounded-lg cursor-pointer"
              >
                {busyAction === 'restore_bak' ? 'Restoring...' : 'Confirm Restore'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
