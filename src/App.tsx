import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext.tsx';
import { ThemeProvider } from './context/ThemeContext.tsx';
import AdminPage from './pages/AdminPage.tsx';
import ClaimDetailPage from './pages/ClaimDetailPage.tsx';
import ClaimsPage from './pages/ClaimsPage.tsx';
import DashboardPage from './pages/DashboardPage.tsx';
import DuplicatesPage from './pages/DuplicatesPage.tsx';
import ExplanationsPage from './pages/ExplanationsPage.tsx';
import FeedbackPage from './pages/FeedbackPage.tsx';
import GraphPage from './pages/GraphPage.tsx';
import InvestigationsPage from './pages/InvestigationsPage.tsx';
import LandingPage from './pages/LandingPage.tsx';
import LoginPage from './pages/LoginPage.tsx';
import ModelPerformancePage from './pages/ModelPerformancePage.tsx';
import ReportsPage from './pages/ReportsPage.tsx';
import VendorsPage from './pages/VendorsPage.tsx';
import type { ReactNode } from 'react';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 20_000,
      retry: 1,
    },
  },
});

function RequireAuth({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-[#050914] flex items-center justify-center text-sm text-slate-500">
        Verifying workspace session...
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <AuthProvider>
          <BrowserRouter>
            <Routes>
              <Route path="/" element={<LandingPage />} />
              <Route path="/login" element={<LoginPage />} />

              <Route path="/dashboard" element={<RequireAuth><DashboardPage /></RequireAuth>} />
              <Route path="/claims" element={<RequireAuth><ClaimsPage /></RequireAuth>} />
              <Route path="/claims/:id" element={<RequireAuth><ClaimDetailPage /></RequireAuth>} />
              <Route path="/investigations" element={<RequireAuth><InvestigationsPage /></RequireAuth>} />
              <Route path="/duplicates" element={<RequireAuth><DuplicatesPage /></RequireAuth>} />
              <Route path="/vendors" element={<RequireAuth><VendorsPage /></RequireAuth>} />
              <Route path="/graph" element={<RequireAuth><GraphPage /></RequireAuth>} />
              <Route path="/explanations" element={<RequireAuth><ExplanationsPage /></RequireAuth>} />
              <Route path="/models" element={<RequireAuth><ModelPerformancePage /></RequireAuth>} />
              <Route path="/feedback" element={<RequireAuth><FeedbackPage /></RequireAuth>} />
              <Route path="/reports" element={<RequireAuth><ReportsPage /></RequireAuth>} />
              <Route path="/admin" element={<RequireAuth><AdminPage /></RequireAuth>} />

              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </BrowserRouter>
        </AuthProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}
