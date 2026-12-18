export type RoleKey = 'admin' | 'main_trainer' | 'co_trainer' | 'mentor' | 'student' | string;
export type PermissionAction = 'view' | 'create' | 'edit' | 'delete' | 'export' | 'manage_assignments';
export type DataScope = 'full' | 'assigned' | 'own' | 'none';

export interface ModulePermission {
  view: boolean;
  create: boolean;
  edit: boolean;
  delete: boolean;
  export: boolean;
  manage_assignments: boolean;
  scope: DataScope;
}

export interface AuthUser {
  id: number;
  email: string;
  username?: string;
  fullName: string;
  roleId?: number;
  role: RoleKey;
  roleDisplayName: string;
  trainerId: number | null;
  mentorId: number | null;
  learnerId: number | null;
  permissions?: Record<string, ModulePermission>;
}

export interface SidebarItemConfig {
  id: number;
  item_key: string;
  label: string;
  group_name: 'MAIN' | 'SETTINGS';
  icon_name: string;
  module_key: string;
  sort_order: number;
  is_enabled: number;
  visible_roles_json: string;
}

export type AppView =
  | 'dashboard'
  | 'trainers'
  | 'trainer-profile'
  | 'batches'
  | 'batch-detail'
  | 'learners'
  | 'learner-profile'
  | 'courses'
  | 'syllabus'
  | 'sessions'
  | 'session-detail'
  | 'attendance'
  | 'trainer-activity'
  | 'progress'
  | 'missed-topics'
  | 'reports'
  | 'settings-users'
  | 'settings-access'
  | 'settings-sidebar'
  | 'settings-app'
  | 'settings-system'
  | 'settings';

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info';
  text: string;
}

export function hasClientPermission(user: AuthUser | null, moduleKey: string, action: PermissionAction): boolean {
  if (!user) return false;
  if (user.role === 'admin') return true;
  const perm = user.permissions?.[moduleKey];
  if (!perm || perm.scope === 'none') return false;
  return Boolean(perm[action]);
}
