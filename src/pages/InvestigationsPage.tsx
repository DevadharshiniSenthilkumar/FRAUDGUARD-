import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { InvestigationStatusLabel, RiskBandCue } from '../components/RiskCue.tsx';
import WorkspaceLayout from '../components/WorkspaceLayout.tsx';
import { apiFetch } from '../lib/api.ts';
import { formatCurrency, formatDateShort } from '../lib/utils.ts';

interface InvestigationRow {
  id: string;
  claim_id: string;
  claim_number: string;
  amount: number;
  category: string;
  submitted_at: string;
  employee_name: string;
  vendor_name: string;
  risk_score: number;
  risk_band: string;
  expected_loss: number;
  priority_score: number;
  status: string;
  notes: string;
  updated_at: string;
  topReasons: Array<{ summary: string }>;
}

const STATUS_TABS = [
  { key: 'ALL', label: 'All Cases' },
  { key: 'open', label: 'Open' },
  { key: 'in_review', label: 'In Review' },
  { key: 'info_requested', label: 'Info Requested' },
  { key: 'pending', label: 'Pending' },
  { key: 'confirmed_fraud', label: 'Confirmed Fraud' },
  { key: 'false_positive', label: 'Verified Normal' },
  { key: 'closed', label: 'Closed' },
];

export default function InvestigationsPage() {
  const [status, setStatus] = useState('ALL');

  const { data, isLoading } = useQuery({
    queryKey: ['investigations', status],
    queryFn: () =>
      apiFetch<{ investigations: InvestigationRow[] }>(`/investigations?status=${encodeURIComponent(status)}`),
  });

  return (
    <WorkspaceLayout
      title="Audit Investigations"
      subtitle="Human-in-the-loop case workflow ordered by expected loss and evidence strength"
    >
      <div className="flex flex-wrap gap-1.5 mb-5">
        {STATUS_TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setStatus(t.key)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
              status === t.key
                ? 'border-sky-500 bg-sky-500 text-slate-950'
                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1326] text-slate-600 dark:text-slate-300'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1326] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <th className="py-3 px-4 font-medium">Claim #</th>
                <th className="py-3 px-4 font-medium">Employee · Vendor</th>
                <th className="py-3 px-4 font-medium text-right">Amount</th>
                <th className="py-3 px-4 font-medium text-right">Exp. Loss</th>
                <th className="py-3 px-4 font-medium">Risk Assessment</th>
                <th className="py-3 px-4 font-medium">Status</th>
                <th className="py-3 px-4 font-medium">Primary Evidence</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
              {isLoading ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-500">
                    Loading investigation cases...
                  </td>
                </tr>
              ) : !data?.investigations.length ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-500">
                    No cases in this status bucket.
                  </td>
                </tr>
              ) : (
                data.investigations.map((inv) => (
                  <tr key={inv.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
                    <td className="py-3 px-4 font-mono-tabular whitespace-nowrap">
                      <Link to={`/claims/${inv.claim_id}`} className="font-semibold text-sky-600 dark:text-sky-400 hover:underline">
                        {inv.claim_number}
                      </Link>
                      <div className="text-[11px] text-slate-500">{formatDateShort(inv.submitted_at)}</div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-medium">{inv.employee_name}</div>
                      <div className="text-slate-500">{inv.vendor_name}</div>
                    </td>
                    <td className="py-3 px-4 text-right font-mono-tabular">{formatCurrency(inv.amount)}</td>
                    <td className="py-3 px-4 text-right font-mono-tabular text-amber-600 dark:text-amber-400">
                      {formatCurrency(inv.expected_loss)}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <RiskBandCue band={inv.risk_band} score={inv.risk_score} />
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <InvestigationStatusLabel status={inv.status} />
                    </td>
                    <td className="py-3 px-4 max-w-xs truncate text-slate-600 dark:text-slate-300">
                      {inv.topReasons[0]?.summary || inv.notes || 'Queued for review'}
                    </td>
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
