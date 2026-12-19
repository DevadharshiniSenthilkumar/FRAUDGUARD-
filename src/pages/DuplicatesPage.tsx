import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { RiskBandCue } from '../components/RiskCue.tsx';
import WorkspaceLayout from '../components/WorkspaceLayout.tsx';
import { apiFetch } from '../lib/api.ts';
import { formatCurrency, formatDateShort } from '../lib/utils.ts';

interface DuplicateRow {
  id: string;
  claim_number: string;
  amount: number;
  category: string;
  submitted_at: string;
  description: string;
  exact_hash: string;
  employee_name: string;
  vendor_name: string;
  risk_score: number;
  risk_band: string;
  duplicate_score: number;
  duplicate_match_id: string | null;
  duplicate_similarity: number;
}

export default function DuplicatesPage() {
  const { data, isLoading } = useQuery({
    queryKey: ['duplicates'],
    queryFn: () => apiFetch<{ duplicates: DuplicateRow[] }>('/duplicates'),
  });

  return (
    <WorkspaceLayout
      title="Exact & Fuzzy Duplicate Groups"
      subtitle="Cryptographic invoice hash matches, fuzzy description pairs, and 48h split-billing bursts"
    >
      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1326] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <th className="py-3 px-4">Claim #</th>
                <th className="py-3 px-4">Employee · Vendor</th>
                <th className="py-3 px-4 text-right">Amount</th>
                <th className="py-3 px-4 text-right">Dup. Score</th>
                <th className="py-3 px-4 text-right">Fuzzy Sim.</th>
                <th className="py-3 px-4">Matched Prior Claim</th>
                <th className="py-3 px-4">Risk Cue</th>
                <th className="py-3 px-4">Description</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
              {isLoading ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-slate-500">
                    Scanning duplicate clusters...
                  </td>
                </tr>
              ) : !data?.duplicates.length ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-slate-500">
                    No duplicate or split-billing flags recorded.
                  </td>
                </tr>
              ) : (
                data.duplicates.map((d) => (
                  <tr key={d.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-3 px-4 font-mono-tabular whitespace-nowrap">
                      <Link to={`/claims/${d.id}`} className="font-semibold text-sky-600 dark:text-sky-400 hover:underline">
                        {d.claim_number}
                      </Link>
                      <div className="text-[11px] text-slate-500">{formatDateShort(d.submitted_at)}</div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-medium">{d.employee_name}</div>
                      <div className="text-slate-500">{d.vendor_name}</div>
                    </td>
                    <td className="py-3 px-4 text-right font-mono-tabular">{formatCurrency(d.amount)}</td>
                    <td className="py-3 px-4 text-right font-mono-tabular text-amber-600 dark:text-amber-400">
                      {(d.duplicate_score * 100).toFixed(0)}%
                    </td>
                    <td className="py-3 px-4 text-right font-mono-tabular">
                      {(d.duplicate_similarity * 100).toFixed(0)}%
                    </td>
                    <td className="py-3 px-4 font-mono-tabular">
                      {d.duplicate_match_id ? (
                        <Link to={`/claims/${d.duplicate_match_id}`} className="text-sky-600 dark:text-sky-400 hover:underline">
                          {d.duplicate_match_id}
                        </Link>
                      ) : (
                        'Split window burst'
                      )}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <RiskBandCue band={d.risk_band} score={d.risk_score} />
                    </td>
                    <td className="py-3 px-4 max-w-xs truncate text-slate-600 dark:text-slate-300">{d.description}</td>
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
