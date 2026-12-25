import { db, withTransaction } from './db.ts';

export async function ensureBaseRoles(): Promise<void> {
  const roles = [
    ['admin', 'Admin'], ['main_trainer', 'Main Trainer'],
    ['co_trainer', 'Co-Trainer'], ['mentor', 'Mentor'], ['student', 'Student / Learner'],
  ];
  await withTransaction(async (tx) => {
    for (const [key, name] of roles) {
      await tx.execute('INSERT IGNORE INTO user_roles (role_key, display_name, permissions_json) VALUES (?, ?, ?)', [key, name, JSON.stringify(key === 'admin' ? ['*'] : [])]);
    }
  });
}

export const DEFAULT_MODULES = [
  'dashboard',
  'trainers',
  'batches',
  'learners',
  'courses',
  'syllabus',
  'sessions',
  'attendance',
  'progress',
  'reports',
  'settings',
] as const;

export const DEFAULT_SIDEBAR_ITEMS = [
  { item_key: 'dashboard', label: 'Dashboard', group_name: 'MAIN', view_key: 'dashboard', module_key: 'dashboard', icon_name: 'LayoutDashboard', sort_order: 1, is_enabled: 1, roles: ['admin', 'main_trainer', 'co_trainer', 'mentor', 'student'] },
  { item_key: 'trainers', label: 'Trainers', group_name: 'MAIN', view_key: 'trainers', module_key: 'trainers', icon_name: 'UserCheck', sort_order: 2, is_enabled: 1, roles: ['admin', 'main_trainer', 'co_trainer', 'mentor'] },
  { item_key: 'batches', label: 'Batches', group_name: 'MAIN', view_key: 'batches', module_key: 'batches', icon_name: 'Layers', sort_order: 3, is_enabled: 1, roles: ['admin', 'main_trainer', 'co_trainer', 'mentor', 'student'] },
  { item_key: 'learners', label: 'Learners', group_name: 'MAIN', view_key: 'learners', module_key: 'learners', icon_name: 'GraduationCap', sort_order: 4, is_enabled: 1, roles: ['admin', 'main_trainer', 'co_trainer', 'mentor', 'student'] },
  { item_key: 'courses', label: 'Courses', group_name: 'MAIN', view_key: 'courses', module_key: 'courses', icon_name: 'BookOpen', sort_order: 5, is_enabled: 1, roles: ['admin', 'main_trainer', 'co_trainer', 'mentor', 'student'] },
  { item_key: 'syllabus', label: 'Syllabus', group_name: 'MAIN', view_key: 'syllabus', module_key: 'syllabus', icon_name: 'ListChecks', sort_order: 6, is_enabled: 1, roles: ['admin', 'main_trainer', 'co_trainer', 'mentor', 'student'] },
  { item_key: 'sessions', label: 'Sessions', group_name: 'MAIN', view_key: 'sessions', module_key: 'sessions', icon_name: 'CalendarDays', sort_order: 7, is_enabled: 1, roles: ['admin', 'main_trainer', 'co_trainer', 'mentor', 'student'] },
  { item_key: 'attendance', label: 'Attendance', group_name: 'MAIN', view_key: 'attendance', module_key: 'attendance', icon_name: 'CheckSquare', sort_order: 8, is_enabled: 1, roles: ['admin', 'main_trainer', 'co_trainer', 'mentor', 'student'] },
  { item_key: 'reports', label: 'Reports', group_name: 'MAIN', view_key: 'reports', module_key: 'reports', icon_name: 'BarChart3', sort_order: 9, is_enabled: 1, roles: ['admin', 'main_trainer', 'co_trainer', 'mentor'] },
  { item_key: 'settings-users', label: 'User Management', group_name: 'SETTINGS', view_key: 'settings-users', module_key: 'settings', icon_name: 'Users', sort_order: 10, is_enabled: 1, roles: ['admin'] },
  { item_key: 'settings-access', label: 'Access Control', group_name: 'SETTINGS', view_key: 'settings-access', module_key: 'settings', icon_name: 'ShieldCheck', sort_order: 11, is_enabled: 1, roles: ['admin'] },
  { item_key: 'settings-sidebar', label: 'Sidebar Configuration', group_name: 'SETTINGS', view_key: 'settings-sidebar', module_key: 'settings', icon_name: 'PanelLeft', sort_order: 12, is_enabled: 1, roles: ['admin'] },
  { item_key: 'settings-app', label: 'Application Settings', group_name: 'SETTINGS', view_key: 'settings-app', module_key: 'settings', icon_name: 'Settings', sort_order: 13, is_enabled: 1, roles: ['admin'] },
  { item_key: 'settings-system', label: 'Installer & Migrations', group_name: 'SETTINGS', view_key: 'settings-system', module_key: 'settings', icon_name: 'Database', sort_order: 14, is_enabled: 1, roles: ['admin'] },
];

export async function ensureRbacAndSidebarSeeded(): Promise<void> {
  await withTransaction(async (tx) => {
    const actions = [
      ['view', 'View'],
      ['create', 'Create'],
      ['edit', 'Edit'],
      ['delete', 'Delete'],
      ['export', 'Export'],
      ['manage_assignments', 'Manage Assignments'],
    ];
    for (const mod of DEFAULT_MODULES) {
      for (const [act, lbl] of actions) {
        await tx.execute('INSERT IGNORE INTO permissions (module_key, action_key, label) VALUES (?, ?, ?)', [
          mod,
          act,
          `${lbl} ${mod}`,
        ]);
      }
    }

    await tx.execute(
      `UPDATE users
       SET username = SUBSTRING_INDEX(email, '@', 1)
       WHERE (username IS NULL OR username = '') AND LOCATE('@', email) > 1`
    );

    const rpRow = await tx.queryOne<{ c: number }>('SELECT COUNT(*) as c FROM role_permissions');
    if (Number(rpRow?.c || 0) === 0) {
      const roles = await tx.query<{ id: number; role_key: string }>('SELECT id, role_key FROM user_roles');
      const insSql = `INSERT IGNORE INTO role_permissions
        (role_id, module_key, can_view, can_create, can_edit, can_delete, can_export, can_manage_assignments, data_scope)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`;

      for (const r of roles) {
        for (const mod of DEFAULT_MODULES) {
          if (r.role_key === 'admin') {
            await tx.execute(insSql, [r.id, mod, 1, 1, 1, 1, 1, 1, 'full']);
          } else if (r.role_key === 'main_trainer') {
            const map: Record<string, [number, number, number, number, number, number, string]> = {
              dashboard: [1, 0, 0, 0, 0, 0, 'assigned'],
              trainers: [1, 0, 1, 0, 0, 0, 'own'],
              batches: [1, 0, 0, 0, 0, 0, 'assigned'],
              learners: [1, 0, 1, 0, 1, 0, 'assigned'],
              courses: [1, 0, 0, 0, 0, 0, 'full'],
              syllabus: [1, 0, 1, 0, 1, 0, 'assigned'],
              sessions: [1, 1, 1, 0, 1, 0, 'assigned'],
              attendance: [1, 1, 1, 0, 1, 0, 'assigned'],
              progress: [1, 1, 1, 0, 1, 0, 'assigned'],
              reports: [1, 0, 0, 0, 1, 0, 'assigned'],
              settings: [0, 0, 0, 0, 0, 0, 'none'],
            };
            const p = map[mod] || [0, 0, 0, 0, 0, 0, 'none'];
            await tx.execute(insSql, [r.id, mod, ...p]);
          } else if (r.role_key === 'co_trainer') {
            const map: Record<string, [number, number, number, number, number, number, string]> = {
              dashboard: [1, 0, 0, 0, 0, 0, 'assigned'],
              trainers: [1, 0, 1, 0, 0, 0, 'own'],
              batches: [1, 0, 0, 0, 0, 0, 'assigned'],
              learners: [1, 0, 0, 0, 0, 0, 'assigned'],
              courses: [1, 0, 0, 0, 0, 0, 'full'],
              syllabus: [1, 0, 1, 0, 0, 0, 'assigned'],
              sessions: [1, 0, 1, 0, 0, 0, 'assigned'],
              attendance: [1, 0, 0, 0, 0, 0, 'assigned'],
              progress: [1, 0, 1, 0, 0, 0, 'assigned'],
              reports: [1, 0, 0, 0, 0, 0, 'assigned'],
              settings: [0, 0, 0, 0, 0, 0, 'none'],
            };
            const p = map[mod] || [0, 0, 0, 0, 0, 0, 'none'];
            await tx.execute(insSql, [r.id, mod, ...p]);
          } else if (r.role_key === 'mentor') {
            const map: Record<string, [number, number, number, number, number, number, string]> = {
              dashboard: [1, 0, 0, 0, 0, 0, 'assigned'],
              trainers: [1, 0, 1, 0, 0, 0, 'own'],
              batches: [1, 0, 0, 0, 0, 0, 'assigned'],
              learners: [1, 0, 0, 0, 0, 0, 'assigned'],
              courses: [1, 0, 0, 0, 0, 0, 'full'],
              syllabus: [1, 0, 0, 0, 0, 0, 'full'],
              sessions: [1, 0, 0, 0, 0, 0, 'assigned'],
              attendance: [1, 0, 0, 0, 0, 0, 'assigned'],
              progress: [1, 0, 1, 0, 0, 0, 'assigned'],
              reports: [1, 0, 0, 0, 1, 0, 'assigned'],
              settings: [0, 0, 0, 0, 0, 0, 'none'],
            };
            const p = map[mod] || [0, 0, 0, 0, 0, 0, 'none'];
            await tx.execute(insSql, [r.id, mod, ...p]);
          } else {
            const map: Record<string, [number, number, number, number, number, number, string]> = {
              dashboard: [1, 0, 0, 0, 0, 0, 'own'],
              trainers: [0, 0, 0, 0, 0, 0, 'none'],
              batches: [1, 0, 0, 0, 0, 0, 'own'],
              learners: [1, 0, 0, 0, 0, 0, 'own'],
              courses: [1, 0, 0, 0, 0, 0, 'full'],
              syllabus: [1, 0, 0, 0, 0, 0, 'full'],
              sessions: [1, 0, 0, 0, 0, 0, 'own'],
              attendance: [1, 0, 0, 0, 0, 0, 'own'],
              progress: [1, 0, 0, 0, 0, 0, 'own'],
              reports: [1, 0, 0, 0, 0, 0, 'own'],
              settings: [0, 0, 0, 0, 0, 0, 'none'],
            };
            const p = map[mod] || [0, 0, 0, 0, 0, 0, 'none'];
            await tx.execute(insSql, [r.id, mod, ...p]);
          }
        }
      }
    }

    const sbRow = await tx.queryOne<{ c: number }>('SELECT COUNT(*) as c FROM sidebar_items');
    if (Number(sbRow?.c || 0) === 0) {
      for (const item of DEFAULT_SIDEBAR_ITEMS) {
        await tx.execute(
          `INSERT INTO sidebar_items (item_key, label, group_name, view_key, module_key, icon_name, sort_order, is_enabled, visible_roles_json, is_default)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
          [
            item.item_key,
            item.label,
            item.group_name,
            item.view_key,
            item.module_key,
            item.icon_name,
            item.sort_order,
            item.is_enabled,
            JSON.stringify(item.roles),
          ]
        );
      }
    } else {
      const hasSystemItem = await tx.queryOne<{ id: number }>("SELECT id FROM sidebar_items WHERE item_key = 'settings-system'");
      if (!hasSystemItem) {
        await tx.execute(
          `INSERT INTO sidebar_items (item_key, label, group_name, view_key, module_key, icon_name, sort_order, is_enabled, visible_roles_json, is_default)
           VALUES ('settings-system', 'Installer & Migrations', 'SETTINGS', 'settings-system', 'settings', 'Database', 14, 1, '["admin"]', 1)`
        );
      }
    }

    const migRow = await tx.queryOne<{ c: number }>('SELECT COUNT(*) as c FROM schema_migrations');
    if (Number(migRow?.c || 0) === 0) {
      const insMigSql = `INSERT IGNORE INTO schema_migrations (version, description, checksum, batch_no, is_destructive, reversible, status, applied_by)
        VALUES (?, ?, ?, 1, 0, 0, 'applied', 'installer')`;
      await tx.execute(insMigSql, ['2026_12_01_001', 'Initial 29-table core training operations schema', 'sha256:init-001']);
      await tx.execute(insMigSql, ['2026_12_15_002', 'RBAC module permissions and dynamic sidebar catalog', 'sha256:rbac-002']);
      await tx.execute(insMigSql, ['2026_12_17_003', 'Non-destructive soft delete columns and trainer/session indexes', 'sha256:idx-003']);
      await tx.execute(insMigSql, ['2026_12_18_004', 'Migration versioning and backup snapshot tracking tables', 'sha256:mig-004']);
    }
  });
}
