import { useQuery } from '@tanstack/react-query';
import { Lock, Shield, UserCheck, Sun, Moon, ArrowLeft } from 'lucide-react';
import { lazy, Suspense, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.tsx';
import { useTheme } from '../context/ThemeContext.tsx';
import { apiFetch } from '../lib/api.ts';

const ParticleHeroCanvas = lazy(() => import('../three/ParticleHeroCanvas.tsx'));

const ROLE_EMAILS = [
  { role: 'Admin', email: 'admin@fraudguard.local' },
  { role: 'Finance Manager', email: 'finance@fraudguard.local' },
  { role: 'Auditor', email: 'auditor@fraudguard.local' },
  { role: 'ML Engineer', email: 'ml@fraudguard.local' },
];

export default function LoginPage() {
  const { login, bootstrap } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();

  const { data: status, isLoading, isError: statusError, error: statusErrObj } = useQuery({
    queryKey: ['bootstrap-status'],
    queryFn: () => apiFetch<{ needsBootstrap: boolean; hasEnvBootstrap: boolean }>('/auth/bootstrap-status'),
    retry: 1,
  });

  // Login form state
  const [email, setEmail] = useState('auditor@fraudguard.local');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // First-run bootstrap state (only shown when DB has 0 users & no env bootstrap password)
  const [adminEmail, setAdminEmail] = useState('admin@fraudguard.local');
  const [adminName, setAdminName] = useState('A. Vance (Admin)');
  const [adminPassword, setAdminPassword] = useState('');
  const [includeDemoRoles, setIncludeDemoRoles] = useState(true);

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await login(email, password);
      navigate('/dashboard');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleBootstrap = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await bootstrap({ adminEmail, adminName, adminPassword, includeDemoRoles });
      navigate('/dashboard');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Workspace setup failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen relative bg-slate-50 dark:bg-[#050914] text-slate-900 dark:text-slate-100 flex flex-col justify-between">
      {/* Faint static particle shield backdrop */}
      <div className="fixed inset-0 opacity-30 pointer-events-none" aria-hidden="true">
        <Suspense fallback={null}>
          <ParticleHeroCanvas progress={4} paused staticMode theme={theme} />
        </Suspense>
      </div>

      <header className="relative z-10 max-w-6xl w-full mx-auto px-6 py-5 flex items-center justify-between">
        <Link
          to="/"
          className="inline-flex items-center gap-2 text-sm font-medium text-slate-600 dark:text-slate-300 hover:text-sky-500 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          <span>Back to Overview</span>
        </Link>
        <button
          type="button"
          onClick={toggleTheme}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 bg-white/90 dark:bg-[#0B1326]/90"
        >
          {theme === 'dark' ? <Sun className="w-3.5 h-3.5" aria-hidden="true" /> : <Moon className="w-3.5 h-3.5" aria-hidden="true" />}
          <span>{theme === 'dark' ? 'Light Theme' : 'Dark Theme'}</span>
        </button>
      </header>

      <main className="relative z-10 flex-1 flex items-center justify-center px-6 py-8">
        <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#0B1326]/95 p-8">
          <div className="flex items-center gap-2.5 mb-2">
            <Shield className="w-5 h-5 text-sky-500" aria-hidden="true" />
            <span className="font-display text-2xl font-bold tracking-wider uppercase">FRAUDGUARD</span>
          </div>

          {isLoading ? (
            <div className="py-12 text-sm text-slate-500 dark:text-slate-400">Checking workspace security state...</div>
          ) : statusError ? (
            <div className="mt-4 space-y-3">
              <div role="alert" className="p-3.5 rounded-md border border-amber-500/40 bg-amber-500/10 text-xs text-amber-700 dark:text-amber-300 space-y-1">
                <p className="font-semibold">Backend API is unreachable ({statusErrObj instanceof Error ? statusErrObj.message : 'Request failed'})</p>
                <p>
                  This frontend could not reach <span className="font-mono-tabular">/api/v1/auth/bootstrap-status</span>. Make sure the serverless API function (<span className="font-mono-tabular">api/index.ts</span> + <span className="font-mono-tabular">vercel.json</span>) is deployed alongside the frontend, or point <span className="font-mono-tabular">/api/*</span> to your running Node server.
                </p>
              </div>
            </div>
          ) : status?.needsBootstrap ? (
            <>
              <h1 className="text-xl font-semibold mt-3 mb-1">Initial Workspace Setup</h1>
              <p className="text-sm text-slate-600 dark:text-slate-400 mb-6">
                No credentials are hardcoded in this repository. Claim your administrator account to unlock the investigation workspace.
              </p>

              {error && (
                <div role="alert" className="mb-4 p-3 rounded-md border border-amber-500/40 bg-amber-500/10 text-xs text-amber-700 dark:text-amber-300">
                  {error}
                </div>
              )}

              <form onSubmit={handleBootstrap} className="space-y-4">
                <div>
                  <label htmlFor="admin-name" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                    Administrator Name
                  </label>
                  <input
                    id="admin-name"
                    type="text"
                    required
                    value={adminName}
                    onChange={(e) => setAdminName(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#050914] focus-visible:outline-2 focus-visible:outline-sky-500"
                  />
                </div>
                <div>
                  <label htmlFor="admin-email" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                    Administrator Email
                  </label>
                  <input
                    id="admin-email"
                    type="email"
                    required
                    value={adminEmail}
                    onChange={(e) => setAdminEmail(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#050914] focus-visible:outline-2 focus-visible:outline-sky-500"
                  />
                </div>
                <div>
                  <label htmlFor="admin-pw" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                    Choose Password (min. 8 characters)
                  </label>
                  <input
                    id="admin-pw"
                    type="password"
                    required
                    minLength={8}
                    value={adminPassword}
                    onChange={(e) => setAdminPassword(e.target.value)}
                    placeholder="Enter a strong workspace password"
                    className="w-full px-3 py-2 text-sm rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#050914] focus-visible:outline-2 focus-visible:outline-sky-500"
                  />
                </div>
                <label className="flex items-start gap-2.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={includeDemoRoles}
                    onChange={(e) => setIncludeDemoRoles(e.target.checked)}
                    className="mt-0.5 rounded border-slate-400"
                  />
                  <span>
                    Also initialize Finance Manager, Auditor, and ML Engineer demo accounts with this password so all 4 RBAC roles can be tested.
                  </span>
                </label>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-md bg-sky-500 text-slate-950 hover:bg-sky-400 disabled:opacity-60 transition-colors"
                >
                  <UserCheck className="w-4 h-4" aria-hidden="true" />
                  <span>{submitting ? 'Initializing Workspace...' : 'Initialize & Enter Workspace'}</span>
                </button>
              </form>
            </>
          ) : (
            <>
              <h1 className="text-xl font-semibold mt-3 mb-1">Workspace Sign In</h1>
              <p className="text-sm text-slate-600 dark:text-slate-400 mb-5">
                Access is role-enforced on the server. FraudGuard surfaces evidence for human review.
              </p>

              <div className="mb-5">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-2">
                  Select a workspace role email
                </p>
                <div className="grid grid-cols-2 gap-1.5">
                  {ROLE_EMAILS.map((r) => (
                    <button
                      key={r.email}
                      type="button"
                      onClick={() => setEmail(r.email)}
                      className={`px-2.5 py-1.5 text-xs font-medium rounded-md border text-left transition-colors ${
                        email === r.email
                          ? 'border-sky-500 bg-sky-500/10 text-sky-700 dark:text-sky-300'
                          : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:border-slate-400'
                      }`}
                    >
                      {r.role}
                    </button>
                  ))}
                </div>
              </div>

              {error && (
                <div role="alert" className="mb-4 p-3 rounded-md border border-amber-500/40 bg-amber-500/10 text-xs text-amber-700 dark:text-amber-300">
                  {error}
                </div>
              )}

              <form onSubmit={handleLogin} className="space-y-4">
                <div>
                  <label htmlFor="login-email" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                    Work Email
                  </label>
                  <input
                    id="login-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#050914] focus-visible:outline-2 focus-visible:outline-sky-500"
                  />
                </div>
                <div>
                  <label htmlFor="login-password" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                    Password
                  </label>
                  <input
                    id="login-password"
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#050914] focus-visible:outline-2 focus-visible:outline-sky-500"
                  />
                </div>
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-md bg-sky-500 text-slate-950 hover:bg-sky-400 disabled:opacity-60 transition-colors"
                >
                  <Lock className="w-4 h-4" aria-hidden="true" />
                  <span>{submitting ? 'Verifying...' : 'Sign In'}</span>
                </button>
              </form>
            </>
          )}
        </div>
      </main>

      <footer className="relative z-10 py-4 text-center text-xs text-slate-500 dark:text-slate-400">
        Session protected by HttpOnly cookie + CSRF validation · Passwords hashed via scrypt
      </footer>
    </div>
  );
}
