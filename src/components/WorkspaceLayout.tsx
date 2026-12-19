import {
  Activity,
  BarChart3,
  Building2,
  ClipboardCheck,
  CopyCheck,
  FileSpreadsheet,
  GitFork,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquarePlus,
  Moon,
  Settings,
  Shield,
  Sparkles,
  Sun,
  X,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.tsx';
import { useTheme } from '../context/ThemeContext.tsx';
import { cn } from '../lib/utils.ts';
import type { RoleName } from '../../ml/types.ts';

interface NavItem {
  to: string;
  label: string;
  icon: typeof LayoutDashboard;
  roles?: RoleName[];
}

const NAV_ITEMS: NavItem[] = [
  { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/claims', label: 'Claims & Upload', icon: FileSpreadsheet },
  { to: '/investigations', label: 'Investigations', icon: ClipboardCheck },
  { to: '/duplicates', label: 'Duplicate Groups', icon: CopyCheck },
  { to: '/vendors', label: 'Vendor Risk', icon: Building2 },
  { to: '/graph', label: '3D Network Graph', icon: GitFork },
  { to: '/explanations', label: 'Explanations', icon: Sparkles },
  { to: '/models', label: 'Model Performance', icon: Activity },
  { to: '/feedback', label: 'Feedback & Retrain', icon: MessageSquarePlus },
  { to: '/reports', label: 'Reports & Export', icon: BarChart3 },
  { to: '/admin', label: 'Administration', icon: Settings, roles: ['Admin', 'Finance Manager'] },
];

export default function WorkspaceLayout({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
}) {
  const { user, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const visibleNav = NAV_ITEMS.filter((item) => !item.roles || (user && item.roles.includes(user.role)));

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#050914] text-slate-900 dark:text-slate-100 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col border-r border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#0B1326] shrink-0">
        <div className="h-16 px-6 flex items-center border-b border-slate-200 dark:border-slate-800/80">
          <Link to="/dashboard" className="inline-flex items-center gap-2">
            <Shield className="w-5 h-5 text-sky-500" aria-hidden="true" />
            <span className="font-display text-2xl font-bold tracking-wider uppercase">FRAUDGUARD</span>
          </Link>
        </div>

        <nav aria-label="Workspace Navigation" className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
          {visibleNav.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  cn(
                    'flex items-center gap-3 px-3 py-2.5 rounded-md text-sm font-medium transition-colors whitespace-nowrap',
                    isActive
                      ? 'bg-sky-500/10 text-sky-700 dark:text-sky-300'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-950 dark:hover:text-slate-100'
                  )
                }
              >
                <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{item.label}</span>
              </NavLink>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 dark:border-slate-800/80 space-y-3">
          {user && (
            <div className="text-xs">
              <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">{user.fullName}</div>
              <div className="text-slate-500 dark:text-slate-400 truncate">
                {user.role} · {user.email}
              </div>
            </div>
          )}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleTheme}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 hover:border-sky-500 transition-colors"
            >
              {theme === 'dark' ? <Sun className="w-3.5 h-3.5" aria-hidden="true" /> : <Moon className="w-3.5 h-3.5" aria-hidden="true" />}
              <span>{theme === 'dark' ? 'Light' : 'Dark'}</span>
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 hover:border-amber-500 text-slate-700 dark:text-slate-300 transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-72 bg-white dark:bg-[#0B1326] border-r border-slate-200 dark:border-slate-800 flex flex-col">
            <div className="h-16 px-5 flex items-center justify-between border-b border-slate-200 dark:border-slate-800">
              <span className="font-display text-xl font-bold tracking-wider uppercase">FRAUDGUARD</span>
              <button
                type="button"
                aria-label="Close navigation"
                onClick={() => setMobileNavOpen(false)}
                className="p-2 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
              {visibleNav.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    onClick={() => setMobileNavOpen(false)}
                    className={({ isActive }) =>
                      cn(
                        'flex items-center gap-3 px-3 py-2.5 rounded-md text-sm font-medium',
                        isActive
                          ? 'bg-sky-500/10 text-sky-700 dark:text-sky-300'
                          : 'text-slate-600 dark:text-slate-400'
                      )
                    }
                  >
                    <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>{item.label}</span>
                  </NavLink>
                );
              })}
            </nav>
          </div>
          <div className="flex-1 bg-black/50" onClick={() => setMobileNavOpen(false)} />
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-16 px-6 border-b border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#0B1326] flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label="Open navigation menu"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-2 rounded-md border border-slate-200 dark:border-slate-700"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-semibold truncate">{title}</h1>
              {subtitle && <p className="text-xs text-slate-500 dark:text-slate-400 truncate">{subtitle}</p>}
            </div>
          </div>

          <div className="flex items-center gap-4 shrink-0 text-xs text-slate-500 dark:text-slate-400">
            <span className="hidden sm:inline">Advisory Risk System · Human Review Required</span>
            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle color theme"
              className="lg:hidden p-2 rounded-md border border-slate-200 dark:border-slate-700"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </header>

        <main className="flex-1 p-6 max-w-[1440px] w-full mx-auto">{children}</main>
      </div>
    </div>
  );
}
