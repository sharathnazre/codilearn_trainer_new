import React, { useState } from 'react';
import { ArrowRight, Lock, Mail, ShieldCheck, Users } from 'lucide-react';
import { apiFetch, setAuthToken } from '../lib/api';
import type { AuthUser, RoleKey } from '../types';

interface LoginScreenProps {
  onAuthenticated: (user: AuthUser) => void;
}

const DEMO_ROLES: Array<{
  role: RoleKey;
  title: string;
  person: string;
  email: string;
  scope: string;
}> = [
  {
    role: 'admin',
    title: 'Admin',
    person: 'Ananya Rao',
    email: 'admin@codilearn.com',
    scope: 'Full platform, learners, batches, syllabi, reports, settings',
  },
  {
    role: 'main_trainer',
    title: 'Main Trainer',
    person: 'Karthik Varma',
    email: 'karthik@codilearn.com',
    scope: 'Assigned batches, sessions, attendance, topics, grading',
  },
  {
    role: 'co_trainer',
    title: 'Co-Trainer',
    person: 'Ravi Teja',
    email: 'ravi@codilearn.com',
    scope: 'Assigned sessions, practical labs, co-taught topic attribution',
  },
  {
    role: 'mentor',
    title: 'Mentor',
    person: 'Sanjay Kulkarni',
    email: 'sanjay@codilearn.com',
    scope: 'Assigned learners, missed topics, follow-up notes & alerts',
  },
  {
    role: 'student',
    title: 'Student / Learner',
    person: 'Arjun Reddy',
    email: 'arjun.reddy@student.codilearn.com',
    scope: 'Personal schedule, attendance, topics, assignments & results',
  },
];

export function LoginScreen({ onAuthenticated }: LoginScreenProps) {
  const [email, setEmail] = useState('admin@codilearn.com');
  const [password, setPassword] = useState('CodiLearn@2026');
  const [loading, setLoading] = useState(false);
  const [switchingRole, setSwitchingRole] = useState<RoleKey | null>(null);
  const [error, setError] = useState('');

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to sign in');
    } finally {
      setLoading(false);
    }
  }

  async function handleQuickSwitch(role: RoleKey) {
    setError('');
    setSwitchingRole(role);
    try {
      const res = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/demo-switch', {
        method: 'POST',
        body: JSON.stringify({ role }),
      });
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to switch role');
    } finally {
      setSwitchingRole(null);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center py-10 px-4 sm:px-6 lg:px-8">
      <div className="max-w-5xl w-full mx-auto grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
        {/* Left: Standard Email/Password Sign-In */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-8 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2.5 mb-8">
              <div className="w-9 h-9 rounded-lg bg-orange-600 text-white font-display font-bold flex items-center justify-center text-base">
                cL
              </div>
              <div>
                <div className="font-display font-bold text-slate-900 text-lg leading-tight">codiLearn</div>
                <div className="text-xs text-slate-500">Training Management System</div>
              </div>
            </div>

            <h1 className="font-display text-2xl font-bold text-slate-900 tracking-tight mb-1">
              Sign in to workspace
            </h1>
            <p className="text-sm text-slate-600 mb-6">
              Access cohorts, attendance, syllabus coverage, and learner tracking for trainer.codilearn.com.
            </p>

            {error && (
              <div className="mb-4 px-3.5 py-2.5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700">
                {error}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">Email or Username</label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full pl-9 pr-3 py-2.5 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                    placeholder="you@codilearn.com or username"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">Password</label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full pl-9 pr-3 py-2.5 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 px-4 bg-orange-600 hover:bg-orange-700 disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors flex items-center justify-center gap-2 cursor-pointer"
              >
                {loading ? 'Signing in...' : 'Sign In'}
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>
          </div>

          <div className="mt-8 pt-5 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
            <span className="flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-blue-600" />
              Role-based access enforced
            </span>
            <span className="font-mono">CodiLearn@2026</span>
          </div>
        </div>

        {/* Right: Quick Demo Role Switcher */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-8 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900">Quick Demo Role Switcher</h2>
                <p className="text-sm text-slate-600">
                  Launch directly into any of the five operational portals with realistic pre-loaded data.
                </p>
              </div>
              <Users className="w-5 h-5 text-slate-400 shrink-0" />
            </div>

            <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg overflow-hidden">
              {DEMO_ROLES.map((item) => {
                const isBusy = switchingRole === item.role;
                return (
                  <button
                    key={item.role}
                    type="button"
                    onClick={() => handleQuickSwitch(item.role)}
                    disabled={switchingRole !== null}
                    className="w-full text-left px-4 py-3.5 bg-white hover:bg-slate-50 transition-colors flex items-center justify-between gap-4 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                        <span>{item.title}</span>
                        <span className="text-slate-300" aria-hidden="true">·</span>
                        <span className="font-normal text-slate-700">{item.person}</span>
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5 truncate">
                        {item.email} · {item.scope}
                      </div>
                    </div>
                    <span className="shrink-0 px-3 py-1.5 text-xs font-semibold text-blue-600 bg-blue-50 rounded-md whitespace-nowrap">
                      {isBusy ? 'Opening...' : 'Enter Portal'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mt-6 pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
            <span>Target Hostinger URL: trainer.codilearn.com</span>
            <span>PHP 8.2 + MySQL export included inside Admin Settings</span>
          </div>
        </div>
      </div>
    </div>
  );
}
