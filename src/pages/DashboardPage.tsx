import { useQuery } from '@tanstack/react-query';
import { ArrowRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { InvestigationStatusLabel, RiskBandCue } from '../components/RiskCue.tsx';
import WorkspaceLayout from '../components/WorkspaceLayout.tsx';
import { apiFetch } from '../lib/api.ts';
import { formatCurrency, formatDateShort } from '../lib/utils.ts';

interface DashboardSummary {
  totals: {
    totalClaims: number;
    highRiskCount: number;
    mediumRiskCount: number;
    lowRiskCount: number;
    totalVolume: number;
    expectedLossAtRisk: number;
    avgRiskScore: number;
  };
  investigations: {
    activeCases: number;
    confirmedFraud: number;
    falsePositives: number;
    closedCases: number;
  };
  byCategory: Array<{ category: string; claimCount: number; highRiskCount: number; expectedLoss: number }>;
  priorityQueue: Array<{
    id: string;
    claim_number: string;
    category: string;
    amount: number;
    submitted_at: string;
    description: string;
    employee_name: string;
    employee_department: string;
    vendor_name: string;
    risk_score: number;
    risk_band: string;
    expected_loss: number;
    priority_score: number;
    investigation_status: string;
    topReasons: Array<{ summary: string }>;
  }>;
  datasetTotalClaims: number;
  modelVersion: string;
}

export default function DashboardPage() {
  const { data: summary, isLoading, error } = useQuery({
    queryKey: ['dashboard-summary'],
    queryFn: () => apiFetch<DashboardSummary>('/dashboard/summary'),
  });

  const { data: trendsData } = useQuery({
    queryKey: ['dashboard-trends'],
    queryFn: () =>
      apiFetch<{
        trends: Array<{
          day: string;
          totalClaims: number;
          highRiskCount: number;
          flaggedExposure: number;
        }>;
      }>('/dashboard/trends'),
  });

  const trends = trendsData?.trends ?? [];

  return (
    <WorkspaceLayout
      title="Risk Triage Dashboard"
      subtitle={
        summary
          ? `Model ${summary.modelVersion} · ${summary.datasetTotalClaims.toLocaleString()} synthetic dataset claims · ${summary.totals.totalClaims.toLocaleString()} live test-split queue`
          : 'Loading triage telemetry...'
      }
    >
      {error && (
        <div role="alert" className="mb-6 p-4 rounded-lg border border-amber-500/40 bg-amber-500/10 text-sm text-amber-700 dark:text-amber-300">
          Failed to load dashboard summary: {error instanceof Error ? error.message : 'Unknown error'}
        </div>
      )}

      {isLoading || !summary ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 mb-6">
          {[0, 1, 2, 3].map((k) => (
            <div key={k} className="h-28 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1326] animate-pulse" />
          ))}
        </div>
      ) : (
        <>
          {/* 4-Column KPI Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 mb-6">
            <div className="p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1326]">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Hold-Out Queue Volume</p>
              <p className="text-2xl font-semibold font-mono-tabular mt-1">
                {summary.totals.totalClaims.toLocaleString()}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 font-mono-tabular">
                {formatCurrency(summary.totals.totalVolume)} total claim value
              </p>
            </div>

            <div className="p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1326]">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Needs Human Review</p>
              <p className="text-2xl font-semibold font-mono-tabular text-amber-600 dark:text-amber-400 mt-1">
                {summary.totals.highRiskCount.toLocaleString()} High
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 font-mono-tabular">
                {summary.totals.mediumRiskCount.toLocaleString()} Medium · {summary.totals.lowRiskCount.toLocaleString()} Normal
              </p>
            </div>

            <div className="p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1326]">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Expected Loss Exposure</p>
              <p className="text-2xl font-semibold font-mono-tabular mt-1">
                {formatCurrency(summary.totals.expectedLossAtRisk)}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Uncalibrated probability × claim amount
              </p>
            </div>

            <div className="p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1326]">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Auditor Case Resolutions</p>
              <p className="text-2xl font-semibold font-mono-tabular mt-1">
                {(summary.investigations.activeCases || 0).toLocaleString()} Open
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 font-mono-tabular">
                {summary.investigations.confirmedFraud || 0} Confirmed · {summary.investigations.falsePositives || 0} Normal
              </p>
            </div>
          </div>

          {/* Charts Row */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-6">
            <section className="p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1326]">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h2 className="text-sm font-semibold">Daily High-Risk Exposure Trend</h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Expected loss (USD) across untouched test window</p>
                </div>
              </div>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={trends}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.18)" />
                    <XAxis dataKey="day" tick={{ fontSize: 11 }} minTickGap={24} />
                    <YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => `$${Math.round(v / 1000)}k`} />
                    <Tooltip
                      contentStyle={{ backgroundColor: '#0B1326', borderColor: '#1E293B', color: '#F8FAFC', fontSize: 12 }}
                      formatter={(val) => [formatCurrency(Number(val ?? 0)), 'Flagged Exposure']}
                    />
                    <Area type="monotone" dataKey="flaggedExposure" stroke="#F59E0B" fill="#F59E0B" fillOpacity={0.18} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </section>

            <section className="p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1326]">
              <div className="mb-4">
                <h2 className="text-sm font-semibold">Expected Loss by Category</h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">Aggregated exposure prioritizing category audit focus</p>
              </div>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={summary.byCategory}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.18)" />
                    <XAxis dataKey="category" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => `$${Math.round(v / 1000)}k`} />
                    <Tooltip
                      contentStyle={{ backgroundColor: '#0B1326', borderColor: '#1E293B', color: '#F8FAFC', fontSize: 12 }}
                      formatter={(val) => [formatCurrency(Number(val ?? 0)), 'Expected Loss']}
                    />
                    <Bar dataKey="expectedLoss" fill="#38BDF8" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>
          </div>

          {/* Priority Investigation Queue */}
          <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1326] overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
              <div>
                <h2 className="text-sm font-semibold">Highest-Priority Investigation Queue</h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Ranked by expected loss × evidence strength ÷ review effort
                </p>
              </div>
              <Link
                to="/claims"
                className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-600 dark:text-sky-400 hover:underline whitespace-nowrap"
              >
                <span>View all claims</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </Link>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-4 font-medium">Claim</th>
                    <th className="py-3 px-4 font-medium">Employee · Vendor</th>
                    <th className="py-3 px-4 font-medium">Category</th>
                    <th className="py-3 px-4 font-medium text-right">Amount</th>
                    <th className="py-3 px-4 font-medium text-right">Exp. Loss</th>
                    <th className="py-3 px-4 font-medium">Risk Assessment</th>
                    <th className="py-3 px-4 font-medium">Primary Evidence</th>
                    <th className="py-3 px-4 font-medium">Case Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
                  {summary.priorityQueue.map((row) => (
                    <tr key={row.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
                      <td className="py-3 px-4 font-mono-tabular whitespace-nowrap">
                        <Link to={`/claims/${row.id}`} className="font-semibold text-sky-600 dark:text-sky-400 hover:underline">
                          {row.claim_number}
                        </Link>
                        <div className="text-[11px] text-slate-500">{formatDateShort(row.submitted_at)}</div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-900 dark:text-slate-100">{row.employee_name}</div>
                        <div className="text-slate-500 dark:text-slate-400">{row.vendor_name}</div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">{row.category}</td>
                      <td className="py-3 px-4 text-right font-mono-tabular whitespace-nowrap">{formatCurrency(row.amount)}</td>
                      <td className="py-3 px-4 text-right font-mono-tabular whitespace-nowrap text-amber-600 dark:text-amber-400">
                        {formatCurrency(row.expected_loss)}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <RiskBandCue band={row.risk_band} score={row.risk_score} />
                      </td>
                      <td className="py-3 px-4 max-w-xs truncate text-slate-600 dark:text-slate-300">
                        {row.topReasons[0]?.summary || row.description}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <InvestigationStatusLabel status={row.investigation_status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </WorkspaceLayout>
  );
}
