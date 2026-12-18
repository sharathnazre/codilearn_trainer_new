import { useState } from 'react';
import { apiFetch } from './lib/api';
import { LoginScreen } from './components/LoginScreen';
import { LayoutShell } from './components/LayoutShell';
import { DashboardView } from './components/DashboardView';
import { TrainersView } from './components/TrainersView';
import { TrainerActivityView } from './components/TrainerActivityView';
import { BatchesView } from './components/BatchesView';
import { LearnersView } from './components/LearnersView';
import { LearnerProfileView } from './components/LearnerProfileView';
import { CoursesSyllabusView } from './components/CurriculumStaffView';
import { SessionsAttendanceView } from './components/SessionsAttendanceView';
import { MissedTopicsView, ProgressTrackerView } from './components/ProgressMissedView';
import { ReportsView } from './components/ReportsSettingsView';
import {
  AccessControlView,
  AppSettingsView,
  SidebarConfigView,
  UserManagementView,
} from './components/SettingsViews';
import { SystemOpsView } from './components/SystemOpsView';
import type { AppView, AuthUser, ToastMessage } from './types';

export default function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [activeView, setActiveView] = useState<AppView>('dashboard');
  const [selectedTrainerId, setSelectedTrainerId] = useState<number | null>(null);
  const [selectedLearnerId, setSelectedLearnerId] = useState<number | null>(null);
  const [learnerProfileTab, setLearnerProfileTab] = useState<string | undefined>(undefined);
  const [selectedBatchId, setSelectedBatchId] = useState<number | null>(null);
  const [selectedSessionId, setSelectedSessionId] = useState<number | null>(null);
  const [sidebarRefreshKey, setSidebarRefreshKey] = useState(0);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  function pushToast(type: 'success' | 'error' | 'info', text: string) {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev, { id, type, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }

  function refreshCurrentUser() {
    apiFetch<{ user: AuthUser }>('/api/auth/me')
      .then((res) => setUser(res.user))
      .catch(() => {});
  }

  function handleNavigate(view: AppView, entityId?: number, initialTab?: string) {
    if (view === 'trainer-profile') {
      setSelectedTrainerId(entityId ?? user?.trainerId ?? null);
    } else if (view === 'trainers') {
      setSelectedTrainerId(null);
    } else if (view === 'learner-profile') {
      setSelectedLearnerId(entityId ?? user?.learnerId ?? null);
      setLearnerProfileTab(initialTab);
    } else if (view === 'batch-detail') {
      setSelectedBatchId(entityId ?? null);
    } else if (view === 'batches') {
      setSelectedBatchId(null);
    } else if (view === 'session-detail') {
      setSelectedSessionId(entityId ?? null);
    } else if (view === 'sessions' || view === 'attendance') {
      setSelectedSessionId(null);
    }
    setActiveView(view);
  }

  if (!user) {
    return (
      <LoginScreen
        onAuthenticated={(authUser) => {
          setUser(authUser);
          setActiveView('dashboard');
          setSelectedTrainerId(authUser.trainerId);
          setSelectedLearnerId(authUser.learnerId);
          setSelectedBatchId(null);
          setSelectedSessionId(null);
        }}
      />
    );
  }

  return (
    <>
      <LayoutShell
        user={user}
        activeView={activeView}
        sidebarRefreshKey={sidebarRefreshKey}
        onNavigate={(v, id) => handleNavigate(v, id)}
        onUserChanged={(nextUser) => {
          setUser(nextUser);
          setSelectedTrainerId(nextUser?.trainerId ?? null);
          setSelectedBatchId(null);
          setSelectedSessionId(null);
          setSelectedLearnerId(nextUser?.learnerId ?? null);
        }}
      >
        {activeView === 'dashboard' && <DashboardView user={user} onNavigate={handleNavigate} onToast={pushToast} />}

        {(activeView === 'trainers' || activeView === 'trainer-profile') && (
          <TrainersView
            user={user}
            selectedTrainerId={activeView === 'trainer-profile' ? selectedTrainerId : null}
            onNavigate={handleNavigate}
            onToast={pushToast}
          />
        )}

        {(activeView === 'batches' || activeView === 'batch-detail') && (
          <BatchesView
            user={user}
            selectedBatchId={activeView === 'batch-detail' ? selectedBatchId : null}
            onNavigate={handleNavigate}
            onToast={pushToast}
          />
        )}

        {activeView === 'learners' && (
          <LearnersView user={user} onNavigate={handleNavigate} onToast={pushToast} />
        )}

        {activeView === 'learner-profile' && selectedLearnerId && (
          <LearnerProfileView
            user={user}
            learnerId={selectedLearnerId}
            initialTab={learnerProfileTab}
            onNavigate={handleNavigate}
            onToast={pushToast}
          />
        )}

        {(activeView === 'courses' || activeView === 'syllabus') && (
          <CoursesSyllabusView mode={activeView} user={user} onToast={pushToast} />
        )}

        {(activeView === 'sessions' || activeView === 'attendance' || activeView === 'session-detail') && (
          <SessionsAttendanceView
            user={user}
            mode={activeView === 'attendance' ? 'attendance' : 'sessions'}
            selectedSessionId={activeView === 'session-detail' ? selectedSessionId : null}
            onNavigate={handleNavigate}
            onToast={pushToast}
          />
        )}

        {activeView === 'trainer-activity' && (
          <TrainerActivityView onNavigate={handleNavigate} />
        )}

        {activeView === 'progress' && (
          <ProgressTrackerView user={user} onNavigate={handleNavigate} onToast={pushToast} />
        )}

        {activeView === 'missed-topics' && (
          <MissedTopicsView user={user} onNavigate={handleNavigate} onToast={pushToast} />
        )}

        {activeView === 'reports' && <ReportsView onToast={pushToast} />}

        {activeView === 'settings-users' && <UserManagementView onToast={pushToast} />}

        {activeView === 'settings-access' && (
          <AccessControlView
            onToast={pushToast}
            onPermissionsChanged={() => {
              refreshCurrentUser();
              setSidebarRefreshKey((k) => k + 1);
            }}
          />
        )}

        {activeView === 'settings-sidebar' && (
          <SidebarConfigView
            onToast={pushToast}
            onSidebarSaved={() => setSidebarRefreshKey((k) => k + 1)}
          />
        )}

        {(activeView === 'settings-app' || activeView === 'settings') && (
          <AppSettingsView onToast={pushToast} />
        )}

        {activeView === 'settings-system' && (
          <SystemOpsView onToast={pushToast} />
        )}
      </LayoutShell>

      {toasts.length > 0 && (
        <div className="no-print fixed bottom-5 right-5 z-50 space-y-2 max-w-sm">
          {toasts.map((t) => (
            <div
              key={t.id}
              className={`px-4 py-3 rounded-lg border shadow-md text-xs font-medium ${
                t.type === 'error'
                  ? 'bg-red-50 border-red-200 text-red-800'
                  : t.type === 'success'
                  ? 'bg-white border-emerald-200 text-emerald-800'
                  : 'bg-white border-slate-200 text-slate-800'
              }`}
            >
              {t.text}
            </div>
          ))}
        </div>
      )}
    </>
  );
}
