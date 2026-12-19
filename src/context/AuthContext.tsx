import React, { createContext, useContext, useEffect, useState } from 'react';
import { apiFetch, setMemoryAuthToken } from '../lib/api.ts';
import type { RoleName } from '../../ml/types.ts';

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  role: RoleName;
}

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<AuthUser>;
  bootstrap: (payload: { adminEmail: string; adminName: string; adminPassword: string; includeDemoRoles: boolean }) => Promise<AuthUser>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);

  const refreshUser = async () => {
    try {
      const data = await apiFetch<{ user: AuthUser }>('/auth/me');
      setUser(data.user);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refreshUser();
  }, []);

  const login = async (email: string, password: string) => {
    const data = await apiFetch<{ user: AuthUser; token: string }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    setMemoryAuthToken(data.token);
    setUser(data.user);
    return data.user;
  };

  const bootstrap = async (payload: {
    adminEmail: string;
    adminName: string;
    adminPassword: string;
    includeDemoRoles: boolean;
  }) => {
    const data = await apiFetch<{ user: AuthUser; token: string }>('/auth/bootstrap', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    setMemoryAuthToken(data.token);
    setUser(data.user);
    return data.user;
  };

  const logout = async () => {
    try {
      await apiFetch('/auth/logout', { method: 'POST' });
    } finally {
      setMemoryAuthToken(null);
      setUser(null);
    }
  };

  return (
    <AuthContext.Provider value={{ user, loading, login, bootstrap, logout, refreshUser }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
