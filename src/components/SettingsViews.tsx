import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Download,
  Edit3,
  FileCode2,
  GripVertical,
  KeyRound,
  Plus,
  RotateCcw,
  Save,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch, downloadAuthenticatedFile } from '../lib/api';

// ==================== 1. USER MANAGEMENT ====================
export function UserManagementView({
  onToast,
}: {
  onToast: (type: 'success' | 'error' | 'info', text: string) => void;
}) {
  const [users, setUsers] = useState<Array<Record<string, unknown>>>([]);
  const [showArchived, setShowArchived] = useState(false);
  const userLoad = useRef(0);
  const [roles, setRoles] = useState<Array<{ id: number; role_key: string; display_name: string }>>([]);
  const [unlinkedTrainers, setUnlinkedTrainers] = useState<Array<{ id: number; trainer_code: string; full_name: string }>>([]);
  const [unlinkedMentors, setUnlinkedMentors] = useState<Array<{ id: number; mentor_code: string; full_name: string }>>([]);
  const [unlinkedLearners, setUnlinkedLearners] = useState<Array<{ id: number; student_id: string; full_name: string }>>([]);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<Record<string, unknown> | null>(null);
  const [form, setForm] = useState({
    fullName: '',
    email: '',
    username: '',
    password: '',
    roleId: '',
    isActive: true,
    linkProfileType: 'none',
    linkProfileId: '',
  });
  const [resetUser, setResetUser] = useState<Record<string, unknown> | null>(null);
  const [newPassword, setNewPassword] = useState('');

  function load() {
    const loadId = ++userLoad.current;
    apiFetch<{
      users: typeof users;
      unlinkedTrainers: typeof unlinkedTrainers;
      unlinkedMentors: typeof unlinkedMentors;
      unlinkedLearners: typeof unlinkedLearners;
    }>(showArchived ? '/api/users?archived=1' : '/api/users')
      .then((res) => {
        if (loadId !== userLoad.current) return;
        setUsers(res.users);
        setUnlinkedTrainers(res.unlinkedTrainers || []);
        setUnlinkedMentors(res.unlinkedMentors || []);
        setUnlinkedLearners(res.unlinkedLearners || []);
      })
      .catch((err) => onToast('error', err.message));

    apiFetch<{ roles: typeof roles }>('/api/roles')
      .then((res) => setRoles(res.roles))
      .catch(() => {});
  }

  useEffect(() => {
    load();
  }, [showArchived]);

  function openCreate() {
    setEditingUser(null);
    setForm({
      fullName: '',
      email: '',
      username: '',
      password: '',
      roleId: String(roles[0]?.id || ''),
      isActive: true,
      linkProfileType: 'none',
      linkProfileId: '',
    });
    setModalOpen(true);
  }

  function openEdit(u: Record<string, unknown>) {
    setEditingUser(u);
    setForm({
      fullName: String(u.full_name || ''),
      email: String(u.email || ''),
      username: String(u.username || ''),
      password: '',
      roleId: String(u.role_id || ''),
      isActive: Number(u.is_active) === 1,
      linkProfileType: u.trainer_id ? 'trainer' : u.mentor_id ? 'mentor' : u.learner_id ? 'learner' : 'none',
      linkProfileId: String(u.trainer_id || u.mentor_id || u.learner_id || ''),
    });
    setModalOpen(true);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    try {
      if (editingUser) {
        await apiFetch(`/api/users/${editingUser.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            fullName: form.fullName,
            email: form.email,
            username: form.username,
            roleId: Number(form.roleId),
            isActive: form.isActive,
            linkProfileType: form.linkProfileType !== 'none' && form.linkProfileId ? form.linkProfileType : undefined,
            linkProfileId: form.linkProfileId ? Number(form.linkProfileId) : undefined,
          }),
        });
        onToast('success', 'User updated.');
      } else {
        await apiFetch('/api/users', {
          method: 'POST',
          body: JSON.stringify({
            fullName: form.fullName,
            email: form.email,
            username: form.username,
            password: form.password,
            roleId: Number(form.roleId),
            isActive: form.isActive,
            linkProfileType: form.linkProfileType,
            linkProfileId: form.linkProfileId ? Number(form.linkProfileId) : null,
          }),
        });
        onToast('success', 'User account created.');
      }
      setModalOpen(false);
      load();
    } catch (err: unknown) {
      onToast('error', err instanceof Error ? err.message : 'Unable to save user');
    }
  }

  async function handleToggleActive(u: Record<string, unknown>) {
    try {
      await apiFetch(`/api/users/${u.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: Number(u.is_active) !== 1 }),
      });
      load();
      onToast('success', `Account ${Number(u.is_active) === 1 ? 'deactivated' : 'activated'}.`);
    } catch (err: unknown) {
      onToast('error', err instanceof Error ? err.message : 'Update failed');
    }
  }

  async function handleDeleteUser(u: Record<string, unknown>) {
    if (!window.confirm('Move this login account to Archives? Access will be disabled and its profile links removed.')) return;
    try {
      await apiFetch(`/api/users/${u.id}`, { method: 'DELETE' });
      load();
      onToast('success', 'User moved to Archives. Access disabled; audit retained.');
    } catch (err: unknown) {
      onToast('error', err instanceof Error ? err.message : 'Unable to delete user');
    }
  }

  async function handleRestoreUser(u: Record<string, unknown>) {
    try {
      await apiFetch(`/api/users/${u.id}/restore`, { method: 'POST' });
      load();
      onToast('success', 'User restored as inactive. Review and activate separately.');
    } catch (err: unknown) {
      onToast('error', err instanceof Error ? err.message : 'Unable to restore user');
    }
  }

  async function handleResetPassword(e: React.FormEvent) {
    e.preventDefault();
    if (!resetUser || newPassword.length < 12) {
      onToast('error', 'Password must be at least 12 characters.');
      return;
    }
    try {
      await apiFetch(`/api/users/${resetUser.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ newPassword }),
      });
      setResetUser(null);
      setNewPassword('');
      onToast('success', 'Password reset successfully.');
    } catch (err: unknown) {
      onToast('error', err instanceof Error ? err.message : 'Password reset failed');
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">User Management</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Manage login accounts, assign roles, link trainer or learner profiles, and control active access.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-orange-600 hover:bg-orange-700 text-white rounded-lg whitespace-nowrap cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Add User
        </button>
      </div>

      <div className="flex items-center gap-2 text-xs">
        <button type="button" onClick={() => setShowArchived(false)} className={`px-3 py-2 rounded-lg border ${!showArchived ? 'bg-slate-900 text-white' : 'bg-white text-slate-600'}`}>Users</button>
        <button type="button" onClick={() => setShowArchived(true)} className={`px-3 py-2 rounded-lg border ${showArchived ? 'bg-slate-900 text-white' : 'bg-white text-slate-600'}`}>Archives / Trash</button>
      </div>
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="max-h-[65vh] overflow-auto">
          <table className="w-full text-xs text-left whitespace-nowrap">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 sticky top-0 z-10">
              <tr>
                <th className="px-4 py-3 font-semibold">User</th>
                <th className="px-4 py-3 font-semibold">Username</th>
                <th className="px-4 py-3 font-semibold">Role</th>
                <th className="px-4 py-3 font-semibold">Linked Profile</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {users.filter(u => Boolean(u.archived_at) === showArchived).map((u) => {
                const linked = u.trainer_code
                  ? `Trainer (${String(u.trainer_code)})`
                  : u.mentor_code
                  ? `Mentor (${String(u.mentor_code)})`
                  : u.student_id
                  ? `Learner (${String(u.student_id)})`
                  : 'Unlinked';
                return (
                  <tr key={String(u.id)} className="hover:bg-slate-50/80">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900">{String(u.full_name)}</div>
                      <div className="text-[11px] text-slate-500">{String(u.email)}</div>
                    </td>
                    <td className="px-4 py-3 font-mono text-slate-600">{String(u.username || '—')}</td>
                    <td className="px-4 py-3 font-medium text-blue-700">{String(u.role_display_name)}</td>
                    <td className="px-4 py-3 text-slate-600">{linked}</td>
                    <td className={`px-4 py-3 font-medium ${Number(u.is_active) === 1 ? 'text-emerald-700' : 'text-red-600'}`}>
                      {showArchived ? 'Archived' : Number(u.is_active) === 1 ? 'Active' : 'Inactive'}
                      {showArchived && <div className="text-[10px] text-slate-500">{String(u.archived_at || '')}</div>}
                    </td>
                    <td className="px-4 py-3 text-right space-x-3">
                      {showArchived ? (
                        <button type="button" onClick={() => handleRestoreUser(u)} className="text-blue-600 hover:underline font-medium cursor-pointer">Restore</button>
                      ) : (<>
                      <button type="button" onClick={() => openEdit(u)} className="text-blue-600 hover:underline font-medium cursor-pointer">
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setResetUser(u);
                          setNewPassword('');
                        }}
                        className="text-slate-700 hover:underline font-medium cursor-pointer"
                      >
                        Reset Password
                      </button>
                      <button type="button" onClick={() => handleToggleActive(u)} className="text-amber-700 hover:underline font-medium cursor-pointer">
                        {Number(u.is_active) === 1 ? 'Deactivate' : 'Activate'}
                      </button>
                      {u.role_key !== 'admin' && <button type="button" onClick={() => handleDeleteUser(u)} className="text-red-600 hover:underline font-medium cursor-pointer">
                        Delete
                      </button>}
                      </>)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add / Edit User Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-slate-900">{editingUser ? 'Edit User' : 'Create User'}</h2>
              <button type="button" onClick={() => setModalOpen(false)} className="text-slate-400 hover:text-slate-700 cursor-pointer"><X className="w-5 h-5" /></button>
            </div>
            <form onSubmit={handleSubmit} className="space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Full Name *</label>
                <input required value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} className="w-full border border-slate-200 rounded-lg px-3 py-2" />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Email *</label>
                  <input type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="w-full border border-slate-200 rounded-lg px-3 py-2" />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Username</label>
                  <input value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} placeholder="auto from email" className="w-full border border-slate-200 rounded-lg px-3 py-2 font-mono" />
                </div>
              </div>
              {!editingUser && (
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Initial Password</label>
                  <input type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required minLength={12} placeholder="Unique password (at least 12 characters)" className="w-full border border-slate-200 rounded-lg px-3 py-2" />
                </div>
              )}
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Role *</label>
                  <select required value={form.roleId} onChange={(e) => setForm({ ...form, roleId: e.target.value })} className="w-full border border-slate-200 rounded-lg px-2.5 py-2 bg-white">
                    {roles.map((r) => <option key={r.id} value={r.id}>{r.display_name}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Status</label>
                  <select value={form.isActive ? '1' : '0'} onChange={(e) => setForm({ ...form, isActive: e.target.value === '1' })} className="w-full border border-slate-200 rounded-lg px-2.5 py-2 bg-white">
                    <option value="1">Active</option>
                    <option value="0">Inactive</option>
                  </select>
                </div>
              </div>

              <div className="pt-2 border-t border-slate-100 space-y-2">
                <label className="block font-medium text-slate-700">Link Existing Profile (Optional)</label>
                <div className="grid grid-cols-2 gap-2">
                  <select value={form.linkProfileType} onChange={(e) => setForm({ ...form, linkProfileType: e.target.value, linkProfileId: '' })} className="border border-slate-200 rounded-lg px-2.5 py-2 bg-white">
                    <option value="none">No Link</option>
                    <option value="trainer">Trainer</option>
                    <option value="mentor">Mentor</option>
                    <option value="learner">Learner</option>
                  </select>
                  {form.linkProfileType !== 'none' && (
                    <select value={form.linkProfileId} onChange={(e) => setForm({ ...form, linkProfileId: e.target.value })} className="border border-slate-200 rounded-lg px-2.5 py-2 bg-white">
                      <option value="">Select profile...</option>
                      {form.linkProfileType === 'trainer' &&
                        unlinkedTrainers.map((t) => <option key={t.id} value={t.id}>{t.full_name} ({t.trainer_code})</option>)}
                      {form.linkProfileType === 'mentor' &&
                        unlinkedMentors.map((m) => <option key={m.id} value={m.id}>{m.full_name} ({m.mentor_code})</option>)}
                      {form.linkProfileType === 'learner' &&
                        unlinkedLearners.map((l) => <option key={l.id} value={l.id}>{l.full_name} ({l.student_id})</option>)}
                    </select>
                  )}
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setModalOpen(false)} className="px-3.5 py-2 border border-slate-200 rounded-lg cursor-pointer">Cancel</button>
                <button type="submit" className="px-4 py-2 font-semibold bg-orange-600 text-white rounded-lg cursor-pointer">Save User</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Reset Password Modal */}
      {resetUser && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-sm p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 font-display font-bold text-slate-900">
                <KeyRound className="w-4 h-4 text-orange-600" />
                Reset Password
              </div>
              <button type="button" onClick={() => setResetUser(null)} className="text-slate-400 hover:text-slate-700 cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <form onSubmit={handleResetPassword} className="space-y-3 text-xs">
              <p className="text-slate-600">Set a new password for <strong>{String(resetUser.full_name)}</strong> ({String(resetUser.email)}).</p>
              <input
                type="password"
                required
                minLength={12}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Minimum 12 characters"
                className="w-full border border-slate-200 rounded-lg px-3 py-2"
              />
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setResetUser(null)} className="px-3 py-1.5 border border-slate-200 rounded-lg cursor-pointer">Cancel</button>
                <button type="submit" className="px-4 py-1.5 font-semibold bg-orange-600 text-white rounded-lg cursor-pointer">Update Password</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

// ==================== 2. ACCESS CONTROL & ROLE PERMISSIONS ====================
interface RolePermEntry {
  module_key: string;
  can_view: number;
  can_create: number;
  can_edit: number;
  can_delete: number;
  can_export: number;
  can_manage_assignments: number;
  data_scope: string;
}

interface RoleWithPerms {
  id: number;
  role_key: string;
  display_name: string;
  description?: string;
  is_system: number;
  userCount: number;
  modulePermissions: RolePermEntry[];
}

export function AccessControlView({
  onToast,
  onPermissionsChanged,
}: {
  onToast: (type: 'success' | 'error' | 'info', text: string) => void;
  onPermissionsChanged: () => void;
}) {
  const [roles, setRoles] = useState<RoleWithPerms[]>([]);
  const [modules, setModules] = useState<string[]>([]);
  const [selectedRoleId, setSelectedRoleId] = useState<number | null>(null);
  const [matrix, setMatrix] = useState<RolePermEntry[]>([]);
  const [saving, setSaving] = useState(false);

  const [newRoleOpen, setNewRoleOpen] = useState(false);
  const [newRoleForm, setNewRoleForm] = useState({ displayName: '', description: '' });

  // Per-user overrides
  const [users, setUsers] = useState<Array<{ id: number; full_name: string; email: string; role_display_name: string }>>([]);
  const [overrideUserId, setOverrideUserId] = useState('');
  const [userOverrides, setUserOverrides] = useState<RolePermEntry[]>([]);

  function load() {
    apiFetch<{ roles: RoleWithPerms[]; modules: string[] }>('/api/roles')
      .then((res) => {
        setRoles(res.roles);
        setModules(res.modules);
        const current = res.roles.find((r) => r.id === selectedRoleId) || res.roles.find((r) => r.role_key !== 'admin') || res.roles[0];
        if (current) {
          setSelectedRoleId(current.id);
          setMatrix(
            res.modules.map((m) => {
              const found = current.modulePermissions.find((p) => p.module_key === m);
              return (
                found || {
                  module_key: m,
                  can_view: 0,
                  can_create: 0,
                  can_edit: 0,
                  can_delete: 0,
                  can_export: 0,
                  can_manage_assignments: 0,
                  data_scope: 'none',
                }
              );
            })
          );
        }
      })
      .catch((err) => onToast('error', err.message));

    apiFetch<{ users: typeof users }>('/api/users').then((r) => setUsers(r.users)).catch(() => {});
  }

  useEffect(() => {
    load();
  }, []);

  function selectRole(role: RoleWithPerms) {
    setSelectedRoleId(role.id);
    setMatrix(
      modules.map((m) => {
        const found = role.modulePermissions.find((p) => p.module_key === m);
        return (
          found || {
            module_key: m,
            can_view: 0,
            can_create: 0,
            can_edit: 0,
            can_delete: 0,
            can_export: 0,
            can_manage_assignments: 0,
            data_scope: 'none',
          }
        );
      })
    );
  }

  const activeRole = roles.find((r) => r.id === selectedRoleId);

  async function saveRolePermissions() {
    if (!activeRole) return;
    setSaving(true);
    try {
      await apiFetch(`/api/roles/${activeRole.id}/permissions`, {
        method: 'PUT',
        body: JSON.stringify({ modulePermissions: matrix }),
      });
      onToast('success', `Saved permission matrix for ${activeRole.display_name}.`);
      load();
      onPermissionsChanged();
    } catch (err: unknown) {
      onToast('error', err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  }

  async function handleCreateRole(e: React.FormEvent) {
    e.preventDefault();
    try {
      const res = await apiFetch<{ id: number }>('/api/roles', {
        method: 'POST',
        body: JSON.stringify({
          displayName: newRoleForm.displayName,
          description: newRoleForm.description,
          modulePermissions: modules.map((m) => ({
            module_key: m,
            can_view: m === 'dashboard' ? 1 : 0,
            data_scope: m === 'dashboard' ? 'assigned' : 'none',
          })),
        }),
      });
      setNewRoleOpen(false);
      setNewRoleForm({ displayName: '', description: '' });
      setSelectedRoleId(res.id);
      load();
      onToast('success', 'Custom role created.');
    } catch (err: unknown) {
      onToast('error', err instanceof Error ? err.message : 'Unable to create role');
    }
  }

  async function handleDeleteRole(role: RoleWithPerms) {
    try {
      await apiFetch(`/api/roles/${role.id}`, { method: 'DELETE' });
      setSelectedRoleId(null);
      load();
      onToast('success', `Deleted custom role ${role.display_name}.`);
    } catch (err: unknown) {
      onToast('error', err instanceof Error ? err.message : 'Unable to delete role');
    }
  }

  async function loadUserOverride(uid: string) {
    setOverrideUserId(uid);
    if (!uid) {
      setUserOverrides([]);
      return;
    }
    try {
      const res = await apiFetch<{ permissions: RolePermEntry[] }>(`/api/users/${uid}/permissions`);
      setUserOverrides(
        modules.map((m) => {
          const found = res.permissions.find((p) => p.module_key === m);
          return (
            found || {
              module_key: m,
              can_view: 0,
              can_create: 0,
              can_edit: 0,
              can_delete: 0,
              can_export: 0,
              can_manage_assignments: 0,
              data_scope: 'assigned',
            }
          );
        })
      );
    } catch (err: unknown) {
      onToast('error', err instanceof Error ? err.message : 'Unable to load overrides');
    }
  }

  async function saveUserOverrides() {
    if (!overrideUserId) return;
    try {
      const activeOnly = userOverrides.filter((p) => p.can_view || p.can_create || p.can_edit || p.can_delete || p.can_export || p.can_manage_assignments);
      await apiFetch(`/api/users/${overrideUserId}/permissions`, {
        method: 'PUT',
        body: JSON.stringify({ permissions: activeOnly }),
      });
      onToast('success', 'User-specific permission overrides saved.');
      onPermissionsChanged();
    } catch (err: unknown) {
      onToast('error', err instanceof Error ? err.message : 'Save failed');
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Access Control</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Configure module permissions, data scopes (Full, Assigned, Own, None), custom roles, and user overrides.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setNewRoleOpen(true)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-orange-600 hover:bg-orange-700 text-white rounded-lg whitespace-nowrap cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Create Custom Role
        </button>
      </div>

      {/* Role Selector Strip */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100">
          <div className="flex flex-wrap items-center gap-2">
            {roles.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => selectRole(r)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg cursor-pointer transition-colors ${
                  selectedRoleId === r.id ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200/70'
                }`}
              >
                {r.display_name} <span className="opacity-75 font-mono">({r.userCount})</span>
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            {activeRole && activeRole.is_system === 0 && (
              <button
                type="button"
                onClick={() => handleDeleteRole(activeRole)}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-red-600 border border-red-200 rounded-lg hover:bg-red-50 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Delete Role
              </button>
            )}
            {activeRole && activeRole.role_key !== 'admin' && (
              <button
                type="button"
                disabled={saving}
                onClick={saveRolePermissions}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold bg-orange-600 hover:bg-orange-700 text-white rounded-lg cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                {saving ? 'Saving...' : 'Save Permissions'}
              </button>
            )}
          </div>
        </div>

        {activeRole?.role_key === 'admin' && (
          <div className="p-3 rounded-lg bg-blue-50 border border-blue-200 text-xs text-blue-800 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 shrink-0" />
            <span>The Admin role always retains full system permissions across all modules.</span>
          </div>
        )}

        <div className="max-h-[65vh] overflow-auto border border-slate-200 rounded-lg">
          <table className="w-full text-xs text-left whitespace-nowrap">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 sticky top-0 z-10">
              <tr>
                <th className="px-4 py-2.5 font-semibold capitalize">Module</th>
                <th className="px-3 py-2.5 font-semibold text-center">View</th>
                <th className="px-3 py-2.5 font-semibold text-center">Create</th>
                <th className="px-3 py-2.5 font-semibold text-center">Edit</th>
                <th className="px-3 py-2.5 font-semibold text-center">Delete</th>
                <th className="px-3 py-2.5 font-semibold text-center">Export</th>
                <th className="px-3 py-2.5 font-semibold text-center">Assignments</th>
                <th className="px-3 py-2.5 font-semibold">Data Scope</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {matrix.map((row, idx) => {
                const disabled = activeRole?.role_key === 'admin';
                const toggle = (field: keyof RolePermEntry) => {
                  if (disabled) return;
                  setMatrix((prev) =>
                    prev.map((m, i) => (i === idx ? { ...m, [field]: Number(m[field]) === 1 ? 0 : 1 } : m))
                  );
                };
                return (
                  <tr key={row.module_key} className="hover:bg-slate-50/70">
                    <td className="px-4 py-2.5 font-semibold text-slate-900 capitalize">{row.module_key}</td>
                    {(['can_view', 'can_create', 'can_edit', 'can_delete', 'can_export', 'can_manage_assignments'] as const).map((field) => (
                      <td key={field} className="px-3 py-2.5 text-center">
                        <input
                          type="checkbox"
                          disabled={disabled}
                          checked={Number(row[field]) === 1}
                          onChange={() => toggle(field)}
                        />
                      </td>
                    ))}
                    <td className="px-3 py-2.5">
                      <select
                        disabled={disabled}
                        value={row.data_scope}
                        onChange={(e) =>
                          setMatrix((prev) =>
                            prev.map((m, i) => (i === idx ? { ...m, data_scope: e.target.value } : m))
                          )
                        }
                        className="border border-slate-200 rounded px-2 py-1 bg-white"
                      >
                        <option value="full">Full Access</option>
                        <option value="assigned">Assigned Only</option>
                        <option value="own">Own Only</option>
                        <option value="none">No Access</option>
                      </select>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Per-User Overrides */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-bold text-slate-900">User-Specific Permission Overrides</h2>
            <p className="text-xs text-slate-500">Grant or restrict specific modules for an individual user beyond their base role.</p>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <select
              value={overrideUserId}
              onChange={(e) => loadUserOverride(e.target.value)}
              className="border border-slate-200 rounded-lg px-3 py-2 bg-slate-50"
            >
              <option value="">Select a user...</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>{u.full_name} ({u.role_display_name})</option>
              ))}
            </select>
            {overrideUserId && (
              <button
                type="button"
                onClick={saveUserOverrides}
                className="px-3.5 py-2 font-semibold bg-blue-600 text-white rounded-lg cursor-pointer"
              >
                Save User Overrides
              </button>
            )}
          </div>
        </div>

        {overrideUserId && userOverrides.length > 0 && (
          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-full text-xs text-left whitespace-nowrap">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-2 font-semibold capitalize">Module</th>
                  <th className="px-3 py-2 font-semibold text-center">View</th>
                  <th className="px-3 py-2 font-semibold text-center">Create</th>
                  <th className="px-3 py-2 font-semibold text-center">Edit</th>
                  <th className="px-3 py-2 font-semibold text-center">Delete</th>
                  <th className="px-3 py-2 font-semibold">Scope Override</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {userOverrides.map((row, idx) => (
                  <tr key={row.module_key}>
                    <td className="px-4 py-2 font-medium text-slate-900 capitalize">{row.module_key}</td>
                    {(['can_view', 'can_create', 'can_edit', 'can_delete'] as const).map((field) => (
                      <td key={field} className="px-3 py-2 text-center">
                        <input
                          type="checkbox"
                          checked={Number(row[field]) === 1}
                          onChange={() =>
                            setUserOverrides((prev) =>
                              prev.map((m, i) => (i === idx ? { ...m, [field]: Number(m[field]) === 1 ? 0 : 1 } : m))
                            )
                          }
                        />
                      </td>
                    ))}
                    <td className="px-3 py-2">
                      <select
                        value={row.data_scope}
                        onChange={(e) =>
                          setUserOverrides((prev) =>
                            prev.map((m, i) => (i === idx ? { ...m, data_scope: e.target.value } : m))
                          )
                        }
                        className="border border-slate-200 rounded px-2 py-1 bg-white"
                      >
                        <option value="full">Full Access</option>
                        <option value="assigned">Assigned Only</option>
                        <option value="own">Own Only</option>
                        <option value="none">No Access</option>
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Create Custom Role Modal */}
      {newRoleOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-slate-900">Create Custom Role</h2>
              <button type="button" onClick={() => setNewRoleOpen(false)} className="text-slate-400 hover:text-slate-700 cursor-pointer"><X className="w-5 h-5" /></button>
            </div>
            <form onSubmit={handleCreateRole} className="space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Role Display Name *</label>
                <input required value={newRoleForm.displayName} onChange={(e) => setNewRoleForm({ ...newRoleForm, displayName: e.target.value })} placeholder="e.g. Academic Coordinator" className="w-full border border-slate-200 rounded-lg px-3 py-2" />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Description</label>
                <textarea rows={2} value={newRoleForm.description} onChange={(e) => setNewRoleForm({ ...newRoleForm, description: e.target.value })} placeholder="Scope of responsibilities..." className="w-full border border-slate-200 rounded-lg p-2.5" />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setNewRoleOpen(false)} className="px-3.5 py-2 border border-slate-200 rounded-lg cursor-pointer">Cancel</button>
                <button type="submit" className="px-4 py-2 font-semibold bg-orange-600 text-white rounded-lg cursor-pointer">Create Role</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

// ==================== 3. SIDEBAR CONFIGURATION ====================
interface EditableSidebarRow {
  id: number;
  item_key: string;
  label: string;
  group_name: string;
  view_key: string;
  module_key: string;
  sort_order: number;
  is_enabled: number;
  visible_roles: string[];
}

export function SidebarConfigView({
  onToast,
  onSidebarSaved,
}: {
  onToast: (type: 'success' | 'error' | 'info', text: string) => void;
  onSidebarSaved: () => void;
}) {
  const [items, setItems] = useState<EditableSidebarRow[]>([]);
  const [roles, setRoles] = useState<Array<{ id: number; role_key: string; display_name: string }>>([]);
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);

  function load() {
    apiFetch<{ items: EditableSidebarRow[]; roles: typeof roles }>('/api/sidebar/config')
      .then((res) => {
        setItems(res.items);
        setRoles(res.roles);
      })
      .catch((err) => onToast('error', err.message));
  }

  useEffect(() => {
    load();
  }, []);

  function moveRow(from: number, to: number) {
    if (to < 0 || to >= items.length || from === to) return;
    const next = [...items];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    setItems(next.map((it, idx) => ({ ...it, sort_order: idx + 1 })));
  }

  async function saveConfig() {
    setSaving(true);
    try {
      await apiFetch('/api/sidebar/config', {
        method: 'PUT',
        body: JSON.stringify({ items }),
      });
      onToast('success', 'Sidebar configuration updated.');
      onSidebarSaved();
    } catch (err: unknown) {
      onToast('error', err instanceof Error ? err.message : 'Unable to save sidebar');
    } finally {
      setSaving(false);
    }
  }

  async function resetDefaults() {
    try {
      await apiFetch('/api/sidebar/reset', { method: 'POST' });
      load();
      onSidebarSaved();
      onToast('success', 'Sidebar configuration restored to defaults.');
    } catch (err: unknown) {
      onToast('error', err instanceof Error ? err.message : 'Reset failed');
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Sidebar Configuration</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Drag and drop or use arrows to reorder menu items, rename labels, toggle visibility, and assign visible roles.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={resetDefaults}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-lg cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Restore Defaults
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={saveConfig}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-orange-600 hover:bg-orange-700 text-white rounded-lg cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            {saving ? 'Saving...' : 'Save Sidebar'}
          </button>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="max-h-[65vh] overflow-auto">
          <table className="w-full text-xs text-left whitespace-nowrap">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 sticky top-0 z-10">
              <tr>
                <th className="px-3 py-3 font-semibold">Order</th>
                <th className="px-3 py-3 font-semibold">Menu Label</th>
                <th className="px-3 py-3 font-semibold">Section</th>
                <th className="px-3 py-3 font-semibold text-center">Enabled</th>
                <th className="px-3 py-3 font-semibold">Visible Roles</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.map((item, idx) => (
                <tr
                  key={item.id}
                  draggable
                  onDragStart={() => setDragIdx(idx)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => {
                    if (dragIdx !== null) moveRow(dragIdx, idx);
                    setDragIdx(null);
                  }}
                  className={`hover:bg-slate-50/70 ${dragIdx === idx ? 'opacity-50' : ''}`}
                >
                  <td className="px-3 py-2.5">
                    <div className="inline-flex items-center gap-1.5">
                      <GripVertical className="w-4 h-4 text-slate-400 cursor-grab" />
                      <button type="button" disabled={idx === 0} onClick={() => moveRow(idx, idx - 1)} className="p-1 hover:bg-slate-100 rounded disabled:opacity-30 cursor-pointer">
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button type="button" disabled={idx === items.length - 1} onClick={() => moveRow(idx, idx + 1)} className="p-1 hover:bg-slate-100 rounded disabled:opacity-30 cursor-pointer">
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="flex items-center gap-1.5">
                      <Edit3 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <input
                        value={item.label}
                        onChange={(e) =>
                          setItems((prev) => prev.map((r, i) => (i === idx ? { ...r, label: e.target.value } : r)))
                        }
                        className="border border-slate-200 rounded px-2.5 py-1.5 font-medium text-slate-900 w-44"
                      />
                    </div>
                  </td>
                  <td className="px-3 py-2.5">
                    <select
                      value={item.group_name}
                      onChange={(e) =>
                        setItems((prev) => prev.map((r, i) => (i === idx ? { ...r, group_name: e.target.value } : r)))
                      }
                      className="border border-slate-200 rounded px-2 py-1.5 bg-white"
                    >
                      <option value="MAIN">MAIN</option>
                      <option value="SETTINGS">SETTINGS</option>
                    </select>
                  </td>
                  <td className="px-3 py-2.5 text-center">
                    <input
                      type="checkbox"
                      checked={Number(item.is_enabled) === 1}
                      onChange={() =>
                        setItems((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, is_enabled: Number(r.is_enabled) === 1 ? 0 : 1 } : r))
                        )
                      }
                    />
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="flex flex-wrap items-center gap-3">
                      {roles.map((r) => {
                        const checked = item.visible_roles.includes(r.role_key);
                        return (
                          <label key={r.id} className="inline-flex items-center gap-1 text-slate-700 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={r.role_key === 'admin'}
                              onChange={() =>
                                setItems((prev) =>
                                  prev.map((row, i) => {
                                    if (i !== idx) return row;
                                    const nextRoles = checked
                                      ? row.visible_roles.filter((k) => k !== r.role_key)
                                      : [...row.visible_roles, r.role_key];
                                    return { ...row, visible_roles: nextRoles };
                                  })
                                )
                              }
                            />
                            <span>{r.display_name}</span>
                          </label>
                        );
                      })}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

// ==================== 4. APPLICATION SETTINGS & HOSTINGER DEPLOYMENT ====================
export function AppSettingsView({ onToast }: { onToast: (type: 'success' | 'error' | 'info', text: string) => void }) {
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
        <h1 className="font-display text-2xl font-bold text-slate-900">Application Settings</h1>
        <p className="text-sm text-slate-600 mt-0.5">
          Configure training thresholds, platform URL, audit history, and download the Hostinger PHP 8.2 + MySQL package.
        </p>
      </div>

      {/* System Settings Form */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-base font-bold text-slate-900">Training Operations Configuration</h2>
          <button
            type="button"
            disabled={saving}
            onClick={saveSettings}
            className="px-4 py-2 text-xs font-semibold bg-orange-600 hover:bg-orange-700 text-white rounded-lg cursor-pointer"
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
            <label className="block font-medium text-slate-700 mb-1">Batch Languages (comma-separated)</label>
            <input
              value={Array.isArray(settings.customLanguages) ? (settings.customLanguages as string[]).join(', ') : ''}
              onChange={(e) => setSettings({ ...settings, customLanguages: e.target.value.split(',').map((s) => s.trim()).filter(Boolean) })}
              className="w-full border border-slate-200 rounded-lg px-3 py-2"
            />
          </div>
        </div>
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
              Download PHP & MySQL Package (https://trainer.codilearn.com)
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Includes the updated MySQL schema with RBAC and sidebar configuration tables, seed SQL, PDO models, and Apache .htaccess.
            </p>
          </div>
          <button
            type="button"
            onClick={() =>
              downloadAuthenticatedFile('/api/hostinger/download', 'codilearn-hostinger-php-mysql.zip')
                .then(() => onToast('success', 'Downloaded codilearn-hostinger-php-mysql.zip'))
                .catch((err) => onToast('error', err.message))
            }
            className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            Download Hostinger ZIP ({hostingerFiles.length} files)
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-4 border border-slate-200 rounded-lg divide-y divide-slate-100 max-h-72 overflow-y-auto">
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
          <div className="lg:col-span-8 border border-slate-200 rounded-lg bg-slate-900 text-slate-100 p-4 max-h-72 overflow-auto">
            <div className="text-[11px] font-mono text-slate-400 mb-2">{activeFile?.path}</div>
            <pre className="text-xs font-mono whitespace-pre-wrap">{activeFile?.content || 'Loading...'}</pre>
          </div>
        </div>
      </div>

      {/* Audit Logs */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
        <h2 className="font-display text-base font-bold text-slate-900">Recent Audit Logs</h2>
        <div className="max-h-60 overflow-auto border border-slate-200 rounded-lg">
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
                  <td className="px-3 py-2 text-slate-600">{String(log.entity_type)} #{String(log.entity_id || '—')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
