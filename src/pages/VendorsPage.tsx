import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { RiskBandCue } from '../components/RiskCue.tsx';
import WorkspaceLayout from '../components/WorkspaceLayout.tsx';
import { apiFetch } from '../lib/api.ts';
import { formatCurrency, formatDateShort } from '../lib/utils.ts';

interface VendorRow {
  id: string;
  name: string;
  category: string;
  country: string;
  isVerified: boolean;
  bank_account_masked: string;
  claim_count: number;
  unique_employees: number;
  total_volume: number;
  avg_risk_score: number;
  high_risk_claims: number;
  hasSharedBankMatch: boolean;
}

export default function VendorsPage() {
  const [selectedVendorId, setSelectedVendorId] = useState<string | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['vendors'],
    queryFn: () => apiFetch<{ vendors: VendorRow[] }>('/vendors'),
  });

  const { data: detail } = useQuery({
    queryKey: ['vendor-detail', selectedVendorId],
    queryFn: () =>
      apiFetch<{
        vendor: { id: string; name: string; category: string; country: string; isVerified: boolean; bank_account_masked: string };
        sharedBankEmployees: Array<{ id: string; name: string; department: string; bank_account_masked: string }>;
        claims: Array<{ id: string; claim_number: string; amount: number; submitted_at: string; employee_name: string; risk_score: number; risk_band: string }>;
      }>(`/vendors/${encodeURIComponent(selectedVendorId || '')}`),
    enabled: Boolean(selectedVendorId),
  });

  return (
    <WorkspaceLayout
      title="Vendor Risk Intelligence"
      subtitle="Vendor verification status, employee concentration, and keyed bank-account hash match monitoring"
    >
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1326] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-3 px-4">Vendor</th>
                  <th className="py-3 px-4">Verification</th>
                  <th className="py-3 px-4 text-right">Claims</th>
                  <th className="py-3 px-4 text-right">Employees</th>
                  <th className="py-3 px-4 text-right">Volume</th>
                  <th className="py-3 px-4 text-right">Avg Risk</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
                {isLoading ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-slate-500">
                      Loading vendors...
                    </td>
                  </tr>
                ) : (
                  data?.vendors.slice(0, 60).map((v) => (
                    <tr
                      key={v.id}
                      onClick={() => setSelectedVendorId(v.id)}
                      className={`cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40 ${
                        selectedVendorId === v.id ? 'bg-sky-500/10' : ''
                      }`}
                    >
                      <td className="py-3 px-4">
                        <div className="font-medium text-sky-600 dark:text-sky-400">{v.name}</div>
                        <div className="text-[11px] text-slate-500">
                          {v.category} · {v.country} · {v.bank_account_masked}
                        </div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        {v.hasSharedBankMatch ? (
                          <span className="text-amber-600 dark:text-amber-400 font-semibold">Shared Bank Hash</span>
                        ) : v.isVerified ? (
                          <span className="text-sky-600 dark:text-sky-400">Verified</span>
                        ) : (
                          <span className="text-amber-600 dark:text-amber-400">Unverified</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono-tabular">{v.claim_count}</td>
                      <td className="py-3 px-4 text-right font-mono-tabular">{v.unique_employees}</td>
                      <td className="py-3 px-4 text-right font-mono-tabular">{formatCurrency(v.total_volume)}</td>
                      <td className="py-3 px-4 text-right font-mono-tabular font-semibold">{v.avg_risk_score.toFixed(1)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        <aside className="p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1326] space-y-4">
          <h2 className="text-sm font-semibold">Vendor Profile Inspector</h2>
          {!detail ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Select any vendor row to inspect masked banking details, shared employee payout matches, and recent claims.
            </p>
          ) : (
            <div className="space-y-4 text-xs">
              <div>
                <div className="text-base font-semibold">{detail.vendor.name}</div>
                <div className="text-slate-500">
                  {detail.vendor.category} · {detail.vendor.country} · {detail.vendor.isVerified ? 'Verified' : 'Unverified'}
                </div>
                <div className="font-mono-tabular text-slate-500 mt-1">Payout Account: {detail.vendor.bank_account_masked}</div>
              </div>

              {detail.sharedBankEmployees.length > 0 && (
                <div className="p-3 rounded-md border border-amber-500/40 bg-amber-500/10 space-y-1">
                  <div className="font-semibold text-amber-700 dark:text-amber-300">
                    Keyed Bank-Account Hash Match ({detail.sharedBankEmployees.length})
                  </div>
                  {detail.sharedBankEmployees.map((emp) => (
                    <div key={emp.id}>
                      {emp.name} ({emp.department}) · {emp.bank_account_masked}
                    </div>
                  ))}
                </div>
              )}

              <div>
                <h3 className="font-semibold mb-2">Top Flagged Claims ({detail.claims.length})</h3>
                <ul className="space-y-2 max-h-72 overflow-y-auto">
                  {detail.claims.slice(0, 12).map((c) => (
                    <li key={c.id} className="p-2 rounded border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                      <div>
                        <Link to={`/claims/${c.id}`} className="font-mono-tabular font-semibold text-sky-600 dark:text-sky-400 hover:underline">
                          {c.claim_number}
                        </Link>
                        <div className="text-[11px] text-slate-500">
                          {c.employee_name} · {formatDateShort(c.submitted_at)}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="font-mono-tabular">{formatCurrency(c.amount)}</div>
                        <RiskBandCue band={c.risk_band} score={c.risk_score} />
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}
        </aside>
      </div>
    </WorkspaceLayout>
  );
}
