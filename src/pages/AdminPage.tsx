import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import WorkspaceLayout from '../components/WorkspaceLayout.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { apiFetch } from '../lib/api.ts';
import type { RoleName } from '../../ml/types.ts';

interface UserRow {
  id: string;
  email: string;
  full_name: string;
  role_name: RoleName;
  is_active: number;
  created_at: string;
}

interface AuditLogRow {
  id: number;
  actor_email: string | null;
  actor_role: string | null;
  action: string;
  target_type: string;
  target_id: string;
  details_json: string;
  created_at: string;
}

export default function AdminPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [role, setRole] = useState<RoleName>('Auditor');
  const [password, setPassword] = useState('');
  const [msg, setMsg] = useState('');

  const isAdmin = user?.role === 'Admin';

  const { data: usersData } = useQuery({
    queryKey: ['admin-users'],
    queryFn: () => apiFetch<{ users: UserRow[] }>('/admin/users'),
    enabled: isAdmin,
  });

  const { data: logsData } = useQuery({
    queryKey: ['audit-logs'],
    queryFn: () => apiFetch<{ logs: AuditLogRow[] }>('/audit-logs'),
  });

  const createUserMutation = useMutation({
    mutationFn: () =>
      apiFetch('/admin/users', {
        method: 'POST',
        body: JSON.stringify({ email, fullName, role, password }),
      }),
    onSuccess: () => {
      setMsg('User created.');
      setEmail('');
      setFullName('');
      setPassword('');
      void queryClient.invalidateQueries({ queryKey: ['admin-users'] });
      void queryClient.invalidateQueries({ queryKey: ['audit-logs'] });
    },
    onError: (err) => setMsg(err instanceof Error ? err.message : 'Failed to create user'),
  });

  const toggleUserMutation = useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) =>
      apiFetch(`/admin/users/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin-users'] });
      void queryClient.invalidateQueries({ queryKey: ['audit-logs'] });
    },
  });

  const handleCreate = (e: FormEvent) => {
    e.preventDefault();
    createUserMutation.mutate();
  };

  return (
    <WorkspaceLayout
      title="Administration & Immutable Audit Log"
      subtitle="Role-based user provisioning and security event tracking"
    >
      <div className="space-y-6">
        {isAdmin && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <form onSubmit={handleCreate} className="p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1326] space-y-3 text-xs">
              <h2 className="text-sm font-semibold">Provision Role Account</h2>
              <input
                type="text"
                required
                placeholder="Full Name"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="w-full px-3 py-2 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#050914]"
              />
              <input
                type="email"
                required
                placeholder="Work Email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3 py-2 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#050914]"
              />
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as RoleName)}
                className="w-full px-3 py-2 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#050914]"
              >
                <option value="Auditor">Auditor</option>
                <option value="Finance Manager">Finance Manager</option>
                <option value="ML Engineer">ML Engineer</option>
                <option value="Admin">Admin</option>
              </select>
              <input
                type="password"
                required
                minLength={8}
                placeholder="Initial Password (>= 8 chars)"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full px-3 py-2 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#050914]"
              />
              <button
                type="submit"
                className="w-full py-2 rounded bg-sky-500 text-slate-950 font-semibold hover:bg-sky-400 transition-colors"
              >
                Create User
              </button>
              {msg && <p className="text-sky-600 dark:text-sky-400">{msg}</p>}
            </form>

            <div className="lg:col-span-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1326] overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
                <h2 className="text-sm font-semibold">Workspace Users</h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                      <th className="py-2.5 px-4">Name</th>
                      <th className="py-2.5 px-4">Email</th>
                      <th className="py-2.5 px-4">Role</th>
                      <th className="py-2.5 px-4">Status</th>
                      <th className="py-2.5 px-4">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
                    {usersData?.users.map((u) => (
                      <tr key={u.id}>
                        <td className="py-2.5 px-4 font-medium">{u.full_name}</td>
                        <td className="py-2.5 px-4 font-mono-tabular">{u.email}</td>
                        <td className="py-2.5 px-4">{u.role_name}</td>
                        <td className="py-2.5 px-4">{u.is_active ? 'Active' : 'Suspended'}</td>
                        <td className="py-2.5 px-4">
                          {u.id !== user?.id && (
                            <button
                              type="button"
                              onClick={() => toggleUserMutation.mutate({ id: u.id, isActive: !u.is_active })}
                              className="text-sky-600 dark:text-sky-400 hover:underline"
                            >
                              {u.is_active ? 'Suspend' : 'Reactivate'}
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1326] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
            <h2 className="text-sm font-semibold">Security & Investigation Audit Log</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2.5 px-4">Timestamp</th>
                  <th className="py-2.5 px-4">Actor</th>
                  <th className="py-2.5 px-4">Role</th>
                  <th className="py-2.5 px-4">Action</th>
                  <th className="py-2.5 px-4">Target</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
                {logsData?.logs.map((l) => (
                  <tr key={l.id}>
                    <td className="py-2.5 px-4 font-mono-tabular whitespace-nowrap">{l.created_at}</td>
                    <td className="py-2.5 px-4">{l.actor_email || 'anonymous'}</td>
                    <td className="py-2.5 px-4">{l.actor_role || '—'}</td>
                    <td className="py-2.5 px-4 font-mono-tabular">{l.action}</td>
                    <td className="py-2.5 px-4 font-mono-tabular text-slate-500">
                      {l.target_type}:{l.target_id}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </WorkspaceLayout>
  );
}
