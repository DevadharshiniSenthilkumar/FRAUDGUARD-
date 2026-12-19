import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import WorkspaceLayout from '../components/WorkspaceLayout.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { apiFetch } from '../lib/api.ts';
import { formatCurrency, formatDateShort } from '../lib/utils.ts';

interface FeedbackRow {
  id: string;
  claim_id: string;
  claim_number: string;
  amount: number;
  category: string;
  verified_label: number;
  decision_status: string;
  rationale: string;
  auditor_name: string;
  auditor_role: string;
  used_in_retrain_version: string | null;
  created_at: string;
}

export default function FeedbackPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [retrainMsg, setRetrainMsg] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['feedback'],
    queryFn: () => apiFetch<{ feedback: FeedbackRow[] }>('/feedback'),
  });

  const retrainMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ newVersion: string; verifiedFeedbackUsed: number }>('/models/retrain', {
        method: 'POST',
      }),
    onSuccess: (res) => {
      setRetrainMsg(
        `Retrained supervised layer to ${res.newVersion} incorporating ${res.verifiedFeedbackUsed} verified auditor label(s).`
      );
      void queryClient.invalidateQueries({ queryKey: ['feedback'] });
      void queryClient.invalidateQueries({ queryKey: ['model-metrics'] });
      void queryClient.invalidateQueries({ queryKey: ['claims'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard-summary'] });
    },
    onError: (err) => setRetrainMsg(err instanceof Error ? err.message : 'Retrain failed'),
  });

  const canRetrain = user && ['Admin', 'ML Engineer'].includes(user.role);

  return (
    <WorkspaceLayout
      title="Verified Auditor Feedback & Retraining"
      subtitle="Human-confirmed fraud and normal outcomes kept strictly separate from synthetic ground truth"
    >
      <div className="mb-6 p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1326] flex flex-wrap items-center justify-between gap-4">
        <div className="max-w-2xl text-xs text-slate-600 dark:text-slate-300 space-y-1">
          <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Feedback Governance & Authorized Retraining
          </div>
          <p>
            Only claims resolved by an Auditor or Admin as Confirmed Fraud or False Positive enter the verified feedback pool.
            Pending or open claims are never used for supervised retraining.
          </p>
        </div>

        {canRetrain ? (
          <button
            type="button"
            disabled={retrainMutation.isPending}
            onClick={() => retrainMutation.mutate()}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-md bg-sky-500 text-slate-950 hover:bg-sky-400 disabled:opacity-50 transition-colors whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${retrainMutation.isPending ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{retrainMutation.isPending ? 'Retraining Model...' : 'Retrain on Verified Feedback'}</span>
          </button>
        ) : (
          <span className="text-xs text-slate-500">Retraining restricted to ML Engineer or Admin roles.</span>
        )}
      </div>

      {retrainMsg && (
        <div className="mb-5 p-3 rounded-md border border-sky-500/40 bg-sky-500/10 text-xs text-sky-700 dark:text-sky-300">
          {retrainMsg}
        </div>
      )}

      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1326] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <th className="py-3 px-4">Claim #</th>
                <th className="py-3 px-4">Category</th>
                <th className="py-3 px-4 text-right">Amount</th>
                <th className="py-3 px-4">Verified Label</th>
                <th className="py-3 px-4">Auditor</th>
                <th className="py-3 px-4">Rationale</th>
                <th className="py-3 px-4">Model Version</th>
                <th className="py-3 px-4">Recorded</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
              {isLoading ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-slate-500">
                    Loading verified feedback...
                  </td>
                </tr>
              ) : !data?.feedback.length ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-slate-500">
                    No verified auditor feedback yet. Open any claim in Investigations and mark it Confirmed Fraud or False Positive to record feedback.
                  </td>
                </tr>
              ) : (
                data.feedback.map((f) => (
                  <tr key={f.id}>
                    <td className="py-3 px-4 font-mono-tabular">
                      <Link to={`/claims/${f.claim_id}`} className="text-sky-600 dark:text-sky-400 hover:underline font-semibold">
                        {f.claim_number}
                      </Link>
                    </td>
                    <td className="py-3 px-4">{f.category}</td>
                    <td className="py-3 px-4 text-right font-mono-tabular">{formatCurrency(f.amount)}</td>
                    <td className="py-3 px-4 font-semibold">
                      <span className={f.verified_label === 1 ? 'text-amber-600 dark:text-amber-400' : 'text-sky-600 dark:text-sky-400'}>
                        {f.verified_label === 1 ? 'Confirmed Fraud (1)' : 'Verified Normal (0)'}
                      </span>
                    </td>
                    <td className="py-3 px-4">
                      {f.auditor_name} · <span className="text-slate-500">{f.auditor_role}</span>
                    </td>
                    <td className="py-3 px-4 max-w-xs truncate">{f.rationale}</td>
                    <td className="py-3 px-4 font-mono-tabular text-slate-500">
                      {f.used_in_retrain_version || 'Queued next run'}
                    </td>
                    <td className="py-3 px-4">{formatDateShort(f.created_at)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </WorkspaceLayout>
  );
}
