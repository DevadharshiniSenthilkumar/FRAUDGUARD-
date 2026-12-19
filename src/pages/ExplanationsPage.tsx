import { useQuery } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import WorkspaceLayout from '../components/WorkspaceLayout.tsx';
import { apiFetch } from '../lib/api.ts';
import type { EvaluationSummary } from '../../ml/types.ts';

export default function ExplanationsPage() {
  const { data: evalData, isLoading } = useQuery({
    queryKey: ['model-metrics'],
    queryFn: () => apiFetch<EvaluationSummary>('/models/metrics'),
  });

  return (
    <WorkspaceLayout
      title="Global Explanations, Fairness & Limitations"
      subtitle="Mean absolute feature contributions on the untouched hold-out test split plus governance notes"
    >
      {isLoading || !evalData ? (
        <div className="h-80 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1326] animate-pulse" />
      ) : (
        <div className="space-y-6">
          <section className="p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1326]">
            <h2 className="text-sm font-semibold mb-1">Global Feature Importance (Mean |Log-Odds Contribution|)</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
              Computed across all {evalData.testCount.toLocaleString()} claims in the chronological test split
            </p>
            <div className="h-96">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={evalData.globalImportance} layout="vertical" margin={{ left: 30, right: 20 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.16)" />
                  <XAxis type="number" tick={{ fontSize: 11 }} />
                  <YAxis type="category" dataKey="label" width={205} tick={{ fontSize: 11 }} />
                  <Tooltip
                    contentStyle={{ backgroundColor: '#0B1326', borderColor: '#1E293B', color: '#F8FAFC', fontSize: 12 }}
                  />
                  <Bar dataKey="meanAbsContribution" fill="#38BDF8" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </section>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <section className="p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1326] space-y-2 text-xs leading-relaxed">
              <h2 className="text-sm font-semibold">Fairness & Bias Safeguards</h2>
              <p className="text-slate-600 dark:text-slate-300">
                FRAUDGUARD excludes protected demographic attributes (age, gender, ethnicity, nationality) from all model features.
                Department-level travel patterns can create higher baseline amounts for Field Sales and Engineering; therefore,
                amount normalization is benchmarked relative to category medians rather than employee job titles.
              </p>
            </section>

            <section className="p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1326] space-y-2 text-xs leading-relaxed">
              <h2 className="text-sm font-semibold">Privacy & Bank Account Protection</h2>
              <p className="text-slate-600 dark:text-slate-300">
                Raw employee and vendor payout account numbers are encrypted at rest with AES-256-GCM and never transmitted to the browser.
                Shared-account collusion checks compare keyed HMAC-SHA256 hashes server-side and display masked digits (•••• 1234) only.
              </p>
            </section>

            <section className="p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1326] space-y-2 text-xs leading-relaxed">
              <h2 className="text-sm font-semibold">Model Limitations & Synthetic Caveat</h2>
              <p className="text-slate-600 dark:text-slate-300">
                {evalData.syntheticCaveat} Probabilities are treated as uncalibrated ranking scores until verified against reliability
                curves. No score alone establishes wrongdoing; human auditors remain the sole decision authority.
              </p>
            </section>
          </div>
        </div>
      )}
    </WorkspaceLayout>
  );
}
