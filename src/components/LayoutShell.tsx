import React, { useEffect, useState } from 'react';
import {
  BarChart3,
  Bell,
  BookOpen,
  CalendarDays,
  CheckSquare,
  Database,
  GraduationCap,
  Layers,
  LayoutDashboard,
  ListChecks,
  LogOut,
  Menu,
  PanelLeft,
  Search,
  Settings,
  ShieldCheck,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { apiFetch, setAuthToken } from '../lib/api';
import type { AppView, AuthUser, RoleKey } from '../types';

interface DynamicSidebarItem {
  id: number;
  itemKey: string;
  label: string;
  groupName: 'MAIN' | 'SETTINGS' | string;
  viewKey: AppView;
  moduleKey: string;
  iconName: string;
  sortOrder: number;
}

const ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = {
  LayoutDashboard,
  UserCheck,
  Layers,
  GraduationCap,
  BookOpen,
  ListChecks,
  CalendarDays,
  CheckSquare,
  BarChart3,
  Users,
  ShieldCheck,
  PanelLeft,
  Settings,
  Database,
};

interface LayoutShellProps {
  user: AuthUser;
  activeView: AppView;
  sidebarRefreshKey: number;
  onNavigate: (view: AppView, entityId?: number) => void;
  onUserChanged: (user: AuthUser | null) => void;
  children: React.ReactNode;
}

export function LayoutShell({
  user,
  activeView,
  sidebarRefreshKey,
  onNavigate,
  onUserChanged,
  children,
}: LayoutShellProps) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarItems, setSidebarItems] = useState<DynamicSidebarItem[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [searchResults, setSearchResults] = useState<{
    learners: Array<{ id: number; student_id: string; full_name: string; batch_name: string }>;
    batches: Array<{ id: number; batch_code: string; batch_name: string; preferred_language: string }>;
    courses: Array<{ id: number; course_code: string; name: string }>;
    trainers: Array<{ id: number; trainer_code: string; full_name: string; trainer_type: string }>;
  } | null>(null);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState<
    Array<{ id: number; category: string; title: string; message: string; link_view: string; is_read: number; created_at: string }>
  >([]);
  const [roleSwitching, setRoleSwitching] = useState(false);

  useEffect(() => {
    apiFetch<{ items: DynamicSidebarItem[] }>('/api/sidebar')
      .then((res) => setSidebarItems(res.items || []))
      .catch(() => setSidebarItems([]));
  }, [user.id, user.role, sidebarRefreshKey]);

  useEffect(() => {
    apiFetch<{ notifications: typeof notifications }>('/api/notifications')
      .then((res) => setNotifications(res.notifications))
      .catch(() => {});
  }, [user.id, activeView]);

  useEffect(() => {
    const q = searchTerm.trim();
    if (!q) {
      setSearchResults(null);
      return;
    }
    const timer = setTimeout(() => {
      apiFetch<typeof searchResults>(`/api/search?q=${encodeURIComponent(q)}`)
        .then((res) => setSearchResults(res))
        .catch(() => {});
    }, 200);
    return () => clearTimeout(timer);
  }, [searchTerm]);

  async function handleRoleSwitch(nextRole: RoleKey) {
    if (nextRole === user.role) return;
    setRoleSwitching(true);
    try {
      const res = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/demo-switch', {
        method: 'POST',
        body: JSON.stringify({ role: nextRole }),
      });
      setAuthToken(res.token);
      onUserChanged(res.user);
      onNavigate('dashboard');
    } finally {
      setRoleSwitching(false);
    }
  }

  async function handleLogout() {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setAuthToken(null);
    onUserChanged(null);
  }

  async function handleMarkRead(id: number, linkView: string) {
    await apiFetch(`/api/notifications/${id}/read`, { method: 'POST' }).catch(() => {});
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, is_read: 1 } : n)));
    setNotifOpen(false);
    if (linkView) {
      onNavigate(linkView as AppView);
    }
  }

  const unreadCount = notifications.filter((n) => n.is_read === 0).length;
  const mainItems = sidebarItems.filter((i) => i.groupName === 'MAIN');
  const settingsItems = sidebarItems.filter((i) => i.groupName === 'SETTINGS');

  function isNavItemActive(item: DynamicSidebarItem): boolean {
    if (activeView === item.viewKey) return true;
    if (item.viewKey === 'trainers' && activeView === 'trainer-profile') return true;
    if (item.viewKey === 'batches' && activeView === 'batch-detail') return true;
    if (item.viewKey === 'learners' && activeView === 'learner-profile') return true;
    if (item.viewKey === 'sessions' && (activeView === 'session-detail' || activeView === 'trainer-activity')) return true;
    return false;
  }

  function handleNavClick(item: DynamicSidebarItem) {
    if (item.viewKey === 'learners' && user.role === 'student' && user.learnerId) {
      onNavigate('learner-profile', user.learnerId);
    } else {
      onNavigate(item.viewKey);
    }
    setSidebarOpen(false);
  }

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Mobile Sidebar Backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/40 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Compact Left Sidebar */}
      <aside
        className={`no-print fixed lg:sticky lg:top-0 lg:h-screen shrink-0 inset-y-0 left-0 z-50 w-60 bg-white border-r border-slate-200 flex flex-col transition-transform duration-200 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="h-16 px-4 border-b border-slate-200 flex items-center justify-between shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('dashboard')}
            className="flex items-center gap-2.5 text-left cursor-pointer"
          >
            <div className="w-8 h-8 rounded-lg bg-orange-600 text-white font-display font-bold flex items-center justify-center text-sm shrink-0">
              cL
            </div>
            <div className="leading-tight">
              <div className="font-display font-bold text-slate-900 text-base">codiLearn</div>
              <div className="text-[11px] text-slate-500">Training Tracker</div>
            </div>
          </button>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="lg:hidden p-1.5 text-slate-500 hover:text-slate-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
          {mainItems.length > 0 && (
            <div className="space-y-0.5">
              <div className="px-3 pb-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                MAIN
              </div>
              {mainItems.map((item) => {
                const Icon = ICON_MAP[item.iconName] || LayoutDashboard;
                const active = isNavItemActive(item);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleNavClick(item)}
                    className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'bg-blue-50 text-blue-700 font-semibold'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-blue-600' : 'text-slate-400'}`} />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          )}

          {settingsItems.length > 0 && (
            <div className="space-y-0.5 pt-2 border-t border-slate-100">
              <div className="px-3 pb-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                SETTINGS
              </div>
              {settingsItems.map((item) => {
                const Icon = ICON_MAP[item.iconName] || Settings;
                const active = isNavItemActive(item);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleNavClick(item)}
                    className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'bg-blue-50 text-blue-700 font-semibold'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-blue-600' : 'text-slate-400'}`} />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          )}
        </nav>

        <div className="p-4 border-t border-slate-200 text-xs text-slate-500 space-y-2.5">
          <div className="sm:hidden">
            <label htmlFor="mobile-demo-role-select" className="block text-[11px] font-medium text-slate-500 mb-1">
              Switch Role
            </label>
            <select
              id="mobile-demo-role-select"
              value={user.role}
              disabled={roleSwitching}
              onChange={(e) => {
                handleRoleSwitch(e.target.value as RoleKey);
                setSidebarOpen(false);
              }}
              className="w-full text-xs font-medium bg-slate-50 border border-slate-200 rounded-md px-2.5 py-1.5 text-slate-800 focus:outline-none focus:border-blue-600"
            >
              <option value="admin">Admin</option>
              <option value="main_trainer">Main Trainer</option>
              <option value="co_trainer">Co-Trainer</option>
              <option value="mentor">Mentor</option>
              <option value="student">Student / Learner</option>
            </select>
          </div>
          <div>
            <div className="font-medium text-slate-800 truncate">{user.fullName}</div>
            <div className="mt-0.5 flex items-center justify-between">
              <span>{user.roleDisplayName}</span>
              <Users className="w-3.5 h-3.5 text-slate-400" />
            </div>
          </div>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar */}
        <header className="no-print h-14 sm:h-16 bg-white border-b border-slate-200 px-3 sm:px-4 lg:px-6 flex items-center justify-between gap-2 sm:gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-2 sm:gap-3 flex-1 min-w-0 max-w-xl relative">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-2 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 shrink-0"
              aria-label="Open menu"
            >
              <Menu className="w-4 h-4" />
            </button>

            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search trainers, batches, learners, or courses..."
                className="w-full pl-9 pr-8 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              />
              {searchTerm && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchTerm('');
                    setSearchResults(null);
                  }}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}

              {searchResults && (
                <div className="absolute left-0 top-full mt-1.5 w-[calc(100vw-4.5rem)] sm:w-full bg-white border border-slate-200 rounded-lg shadow-lg z-50 max-h-80 overflow-y-auto divide-y divide-slate-100">
                  {searchResults.learners.length === 0 &&
                  searchResults.batches.length === 0 &&
                  searchResults.trainers.length === 0 &&
                  searchResults.courses.length === 0 ? (
                    <div className="p-4 text-sm text-slate-500">No matching records found.</div>
                  ) : (
                    <>
                      {searchResults.trainers.length > 0 && (
                        <div className="p-2">
                          <div className="px-2 py-1 text-xs font-semibold text-slate-400">Trainers</div>
                          {searchResults.trainers.map((t) => (
                            <button
                              key={t.id}
                              type="button"
                              onClick={() => {
                                setSearchTerm('');
                                setSearchResults(null);
                                onNavigate('trainer-profile', t.id);
                              }}
                              className="w-full text-left px-2.5 py-1.5 rounded hover:bg-slate-50 text-sm flex items-center justify-between cursor-pointer"
                            >
                              <span className="font-medium text-slate-800">{t.full_name}</span>
                              <span className="text-xs font-mono text-slate-500">{t.trainer_code}</span>
                            </button>
                          ))}
                        </div>
                      )}
                      {searchResults.batches.length > 0 && (
                        <div className="p-2">
                          <div className="px-2 py-1 text-xs font-semibold text-slate-400">Batches</div>
                          {searchResults.batches.map((b) => (
                            <button
                              key={b.id}
                              type="button"
                              onClick={() => {
                                setSearchTerm('');
                                setSearchResults(null);
                                onNavigate('batch-detail', b.id);
                              }}
                              className="w-full text-left px-2.5 py-1.5 rounded hover:bg-slate-50 text-sm flex items-center justify-between cursor-pointer"
                            >
                              <span className="font-medium text-slate-800">{b.batch_name}</span>
                              <span className="text-xs text-slate-500">
                                {b.batch_code} · {b.preferred_language}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                      {searchResults.learners.length > 0 && (
                        <div className="p-2">
                          <div className="px-2 py-1 text-xs font-semibold text-slate-400">Learners</div>
                          {searchResults.learners.map((l) => (
                            <button
                              key={l.id}
                              type="button"
                              onClick={() => {
                                setSearchTerm('');
                                setSearchResults(null);
                                onNavigate('learner-profile', l.id);
                              }}
                              className="w-full text-left px-2.5 py-1.5 rounded hover:bg-slate-50 text-sm flex items-center justify-between cursor-pointer"
                            >
                              <span className="font-medium text-slate-800">{l.full_name}</span>
                              <span className="text-xs font-mono text-slate-500">
                                {l.student_id} · {l.batch_name || 'Unassigned'}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                      {searchResults.courses.length > 0 && (
                        <div className="p-2">
                          <div className="px-2 py-1 text-xs font-semibold text-slate-400">Courses</div>
                          {searchResults.courses.map((c) => (
                            <button
                              key={c.id}
                              type="button"
                              onClick={() => {
                                setSearchTerm('');
                                setSearchResults(null);
                                onNavigate('courses');
                              }}
                              className="w-full text-left px-2.5 py-1.5 rounded hover:bg-slate-50 text-sm flex items-center justify-between cursor-pointer"
                            >
                              <span className="font-medium text-slate-800">{c.name}</span>
                              <span className="text-xs font-mono text-slate-500">{c.course_code}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="hidden sm:flex items-center gap-1.5">
              <label htmlFor="demo-role-select" className="text-xs text-slate-500 whitespace-nowrap">
                Role:
              </label>
              <select
                id="demo-role-select"
                value={user.role}
                disabled={roleSwitching}
                onChange={(e) => handleRoleSwitch(e.target.value as RoleKey)}
                className="text-xs font-medium bg-slate-50 border border-slate-200 rounded-md px-2.5 py-1.5 text-slate-800 focus:outline-none focus:border-blue-600 cursor-pointer"
              >
                <option value="admin">Admin</option>
                <option value="main_trainer">Main Trainer</option>
                <option value="co_trainer">Co-Trainer</option>
                <option value="mentor">Mentor</option>
                <option value="student">Student / Learner</option>
              </select>
            </div>

            <div className="relative">
              <button
                type="button"
                onClick={() => setNotifOpen((o) => !o)}
                className="relative p-2 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 cursor-pointer"
                aria-label="Notifications"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-orange-600 text-white text-[10px] font-mono font-semibold flex items-center justify-center">
                    {unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 top-full mt-2 w-[calc(100vw-1.5rem)] sm:w-96 bg-white border border-slate-200 rounded-lg shadow-lg z-50">
                  <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
                    <span className="text-sm font-semibold text-slate-900">Notifications</span>
                    <span className="text-xs text-slate-500 tabular-nums">{unreadCount} unread</span>
                  </div>
                  <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
                    {notifications.length === 0 ? (
                      <div className="p-4 text-sm text-slate-500">No notifications.</div>
                    ) : (
                      notifications.map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => handleMarkRead(n.id, n.link_view)}
                          className={`w-full text-left px-4 py-3 hover:bg-slate-50 transition-colors cursor-pointer ${
                            n.is_read === 0 ? 'bg-blue-50/40' : ''
                          }`}
                        >
                          <div className="flex items-center justify-between text-xs text-slate-500 mb-0.5">
                            <span className="font-medium text-blue-600">{n.category}</span>
                            <span>{n.is_read === 0 ? 'Unread' : 'Read'}</span>
                          </div>
                          <div className="text-sm font-medium text-slate-900">{n.title}</div>
                          <div className="text-xs text-slate-600 mt-0.5">{n.message}</div>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="hidden md:block text-right leading-tight">
              <div className="text-xs font-semibold text-slate-900 whitespace-nowrap">{user.fullName}</div>
              <div className="text-[11px] text-slate-500 whitespace-nowrap">{user.roleDisplayName}</div>
            </div>

            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
              aria-label="Logout"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Logout</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
