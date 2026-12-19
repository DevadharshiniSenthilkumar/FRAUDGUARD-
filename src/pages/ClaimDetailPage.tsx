import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ShieldAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { InvestigationStatusLabel, RiskBandCue } from '../components/RiskCue.tsx';
import ReceiptForensicsPanel from '../components/ReceiptForensicsPanel.tsx';
import WorkspaceLayout from '../components/WorkspaceLayout.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { apiFetch } from '../lib/api.ts';
import type { ReceiptAnalysisResult } from '../lib/receiptTypes.ts';
import { formatCurrency, formatDateShort } from '../lib/utils.ts';

interface ClaimDetailResponse {
  claim: {
    id: string;
    claim_number: string;
    category: string;
    amount: number;
    submitted_at: string;
    description: string;
    receiptAttached: boolean;
    employee_id: string;
    employee_name: string;
    employee_department: string;
    employee_role: string;
    employee_bank_masked: string;
    vendor_id: string;
    vendor_name: string;
    vendor_verified: boolean;
    vendor_bank_masked: string;
    sharedBankMatched: boolean;
    approver_name: string;
    policy_max_amount: number;
    policy_auto_limit: number;
    model_version: string;
    risk_score: number;
    risk_band: string;
    uncalibrated_prob: number;
    expected_loss: number;
    priority_score: number;
    rule_score: number;
    duplicate_score: number;
    vendor_score: number;
    anomaly_score: number;
    supervised_score: number;
    graph_boost_score: number;
    duplicate_match_id: string | null;
    topReasons: Array<{ rank: number; signal: string; summary: string; featureValue: string; contribution: number }>;
    attributions: Array<{ feature: string; label: string; value: number; contribution: number }>;
    signals: string[];
  };
  investigation: {
    id: string;
    status: string;
    notes: string;
    updated_at: string;
    updated_by_name?: string;
  } | null;
  feedbackHistory: Array<{
    id: string;
    verified_label: number;
    decision_status: string;
    rationale: string;
    auditor_name: string;
    created_at: string;
  }>;
  recentEmployeeClaims: Array<{
    id: string;
    claim_number: string;
    amount: number;
    category: string;
    submitted_at: string;
    risk_score: number;
    risk_band: string;
  }>;
  receiptAnalysis?: ReceiptAnalysisResult | null;
}

const CASE_ACTIONS: Array<{ status: string; label: string; auditorOnly?: boolean }> = [
  { status: 'open', label: 'Open Case' },
  { status: 'in_review', label: 'Mark In Review' },
  { status: 'info_requested', label: 'Request Info' },
  { status: 'pending', label: 'Mark Pending' },
  { status: 'confirmed_fraud', label: 'Confirm Fraud', auditorOnly: true },
  { status: 'false_positive', label: 'Mark False Positive', auditorOnly: true },
  { status: 'closed', label: 'Close Case' },
];

export default function ClaimDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const [notes, setNotes] = useState('');
  const [actionMsg, setActionMsg] = useState('');

  const { data, isLoading, error } = useQuery({
    queryKey: ['claim-detail', id],
    queryFn: () => apiFetch<ClaimDetailResponse>(`/claims/${encodeURIComponent(id || '')}`),
    enabled: Boolean(id),
  });

  useEffect(() => {
    if (data?.investigation?.notes !== undefined) {
      setNotes(data.investigation.notes);
    }
  }, [data?.investigation?.notes]);

  const caseMutation = useMutation({
    mutationFn: (status: string) =>
      apiFetch(`/investigations/${encodeURIComponent(data!.claim.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ status, notes }),
      }),
    onSuccess: (_res, status) => {
      setActionMsg(`Case updated to "${status}" and recorded in audit log.`);
      void queryClient.invalidateQueries({ queryKey: ['claim-detail', id] });
      void queryClient.invalidateQueries({ queryKey: ['investigations'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard-summary'] });
    },
    onError: (err) => {
      setActionMsg(err instanceof Error ? err.message : 'Action failed');
    },
  });

  const canModifyCase = user && ['Admin', 'Auditor', 'Finance Manager'].includes(user.role);
  const canFinalizeLabel = user && ['Admin', 'Auditor'].includes(user.role);

  if (isLoading) {
    return (
      <WorkspaceLayout title="Claim Investigation" subtitle="Loading claim evidence...">
        <div className="h-64 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1326] animate-pulse" />
      </WorkspaceLayout>
    );
  }

  if (error || !data) {
    return (
      <WorkspaceLayout title="Claim Investigation" subtitle="Error loading claim">
        <div className="p-6 rounded-lg border border-amber-500/40 bg-amber-500/10 text-sm">
          {error instanceof Error ? error.message : 'Claim not found.'}
        </div>
      </WorkspaceLayout>
    );
  }

  const c = data.claim;
  const layerBars = [
    { name: 'Rule Layer (0.15)', value: Math.round(c.rule_score * 100) },
    { name: 'Duplicate Layer (0.20)', value: Math.round(c.duplicate_score * 100) },
    { name: 'Vendor Risk (0.15)', value: Math.round(c.vendor_score * 100) },
    { name: 'Isolation Forest (0.20)', value: Math.round(c.anomaly_score * 100) },
    { name: 'Supervised Model (0.30)', value: Math.round(c.supervised_score * 100) },
    { name: 'Point-in-Time Graph', value: Math.round(c.graph_boost_score * 100) },
  ];

  const topContribs = c.attributions.slice(0, 8);

  return (
    <WorkspaceLayout
      title={`Claim ${c.claim_number} · Evidence & Investigation`}
      subtitle={`${c.category} · Submitted ${formatDateShort(c.submitted_at)} · Model ${c.model_version}`}
    >
      <div className="mb-4 flex items-center justify-between gap-4">
        <Link to="/claims" className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-600 dark:text-sky-400 hover:underline">
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Back to Claims Queue</span>
        </Link>
        <div className="text-xs text-slate-500 dark:text-slate-400 inline-flex items-center gap-2">
          <ShieldAlert className="w-3.5 h-3.5 text-amber-500" aria-hidden="true" />
          <span>Advisory evidence only — final determination belongs to the human auditor.</span>
        </div>
      </div>

      {/* Top Evidence Summary Row */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-6">
        <section className="p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1326] space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">Risk & Priority Metrics</h2>
            <RiskBandCue band={c.risk_band} score={c.risk_score} />
          </div>
          <div className="grid grid-cols-2 gap-3 pt-2 text-xs">
            <div>
              <span className="text-slate-500 dark:text-slate-400 block">Claim Amount</span>
              <span className="text-lg font-semibold font-mono-tabular">{formatCurrency(c.amount)}</span>
            </div>
            <div>
              <span className="text-slate-500 dark:text-slate-400 block">Expected Loss</span>
              <span className="text-lg font-semibold font-mono-tabular text-amber-600 dark:text-amber-400">
                {formatCurrency(c.expected_loss)}
              </span>
            </div>
            <div>
              <span className="text-slate-500 dark:text-slate-400 block">Uncalibrated Prob.</span>
              <span className="font-mono-tabular">{(c.uncalibrated_prob * 100).toFixed(1)}%</span>
            </div>
            <div>
              <span className="text-slate-500 dark:text-slate-400 block">Policy Ceiling</span>
              <span className="font-mono-tabular">{formatCurrency(c.policy_max_amount)}</span>
            </div>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-300 pt-2 border-t border-slate-200/70 dark:border-slate-800/70">
            Description: {c.description} · Receipt: {c.receiptAttached ? 'Attached' : 'Missing'}
          </p>
        </section>

        <section className="p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1326] space-y-2.5 text-xs">
          <h2 className="text-sm font-semibold mb-2">Entity & Masked Banking Context</h2>
          <div>
            <span className="text-slate-500 dark:text-slate-400">Employee: </span>
            <span className="font-medium">{c.employee_name}</span> ({c.employee_department} · {c.employee_role})
          </div>
          <div>
            <span className="text-slate-500 dark:text-slate-400">Employee Payout (Masked): </span>
            <span className="font-mono-tabular">{c.employee_bank_masked}</span>
          </div>
          <div>
            <span className="text-slate-500 dark:text-slate-400">Vendor: </span>
            <Link to={`/vendors`} className="font-medium text-sky-600 dark:text-sky-400 hover:underline">
              {c.vendor_name}
            </Link>{' '}
            ({c.vendor_verified ? 'Verified' : 'Unverified'})
          </div>
          <div>
            <span className="text-slate-500 dark:text-slate-400">Vendor Bank (Masked): </span>
            <span className="font-mono-tabular">{c.vendor_bank_masked}</span>
            {c.sharedBankMatched && (
              <span className="ml-2 font-semibold text-amber-600 dark:text-amber-400">· Keyed Hash Match Detected</span>
            )}
          </div>
          <div>
            <span className="text-slate-500 dark:text-slate-400">Approver: </span>
            <span>{c.approver_name}</span>
          </div>
          {c.duplicate_match_id && (
            <div>
              <span className="text-slate-500 dark:text-slate-400">Closest Prior Match: </span>
              <Link to={`/claims/${c.duplicate_match_id}`} className="font-mono-tabular text-amber-600 dark:text-amber-400 hover:underline">
                {c.duplicate_match_id}
              </Link>
            </div>
          )}
        </section>

        {/* Auditor Decision Panel */}
        <section className="p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1326] space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">Investigation Decision</h2>
            <InvestigationStatusLabel status={data.investigation?.status || 'unopened'} />
          </div>
          <textarea
            rows={3}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            disabled={!canModifyCase}
            placeholder="Record evidence review notes, receipt verification, or outreach details..."
            className="w-full p-2.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#050914]"
          />
          <div className="flex flex-wrap gap-1.5">
            {CASE_ACTIONS.map((act) => {
              const disabled = !canModifyCase || (act.auditorOnly && !canFinalizeLabel) || caseMutation.isPending;
              const isFinal = act.status === 'confirmed_fraud' || act.status === 'false_positive';
              return (
                <button
                  key={act.status}
                  type="button"
                  disabled={disabled}
                  onClick={() => caseMutation.mutate(act.status)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded border transition-colors disabled:opacity-40 ${
                    isFinal
                      ? 'border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-300 hover:bg-amber-500/20'
                      : 'border-slate-200 dark:border-slate-700 hover:border-sky-500'
                  }`}
                >
                  {act.label}
                </button>
              );
            })}
          </div>
          {actionMsg && <p className="text-xs text-sky-600 dark:text-sky-400">{actionMsg}</p>}
        </section>
      </div>

      {/* Attached Receipt Photo OCR & AI-Generation Forensics (when submitted via photo) */}
      {data.receiptAnalysis && (
        <section className="mb-6 p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1326]">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div>
              <h2 className="text-sm font-semibold">Receipt Photo OCR & Authenticity Forensics</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                File: {data.receiptAnalysis.fileName} · Analyzed {formatDateShort(c.submitted_at)}
              </p>
            </div>
          </div>
          <ReceiptForensicsPanel analysis={data.receiptAnalysis} claimedAmount={c.amount} />
        </section>
      )}

      {/* Top 3 Reasons + Feature Attributions + Layer Scores */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-6">
        <section className="p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1326]">
          <h2 className="text-sm font-semibold mb-1">Top 3 Evidence-Backed Reasons</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
            Generated strictly from observed feature values and triggered detector signals
          </p>
          <ol className="space-y-3">
            {c.topReasons.map((r) => (
              <li key={r.rank} className="p-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#050914] text-xs">
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span className="font-semibold text-amber-700 dark:text-amber-400">
                    {r.rank}. {r.signal.replaceAll('_', ' ')}
                  </span>
                  <span className="font-mono-tabular text-slate-500">Value: {r.featureValue}</span>
                </div>
                <p className="text-slate-700 dark:text-slate-300">{r.summary}</p>
              </li>
            ))}
          </ol>

          <h3 className="text-xs font-semibold mt-5 mb-2 text-slate-500 dark:text-slate-400">Detector Layer Breakdown (0–100%)</h3>
          <div className="space-y-2">
            {layerBars.map((lb) => (
              <div key={lb.name} className="text-xs">
                <div className="flex justify-between mb-1">
                  <span>{lb.name}</span>
                  <span className="font-mono-tabular">{lb.value}%</span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full rounded-full ${lb.value >= 55 ? 'bg-amber-500' : 'bg-sky-500'}`}
                    style={{ width: `${lb.value}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1326]">
          <h2 className="text-sm font-semibold mb-1">Local Additive Feature Attributions</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
            Amber bars push predicted log-odds higher; blue bars reduce risk
          </p>
          <div className="h-80">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={topContribs} layout="vertical" margin={{ left: 20, right: 16 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.16)" />
                <XAxis type="number" tick={{ fontSize: 11 }} />
                <YAxis type="category" dataKey="label" width={165} tick={{ fontSize: 10 }} />
                <ReferenceLine x={0} stroke="#64748B" />
                <Tooltip
                  contentStyle={{ backgroundColor: '#0B1326', borderColor: '#1E293B', color: '#F8FAFC', fontSize: 12 }}
                />
                <Bar dataKey="contribution" radius={[3, 3, 3, 3]}>
                  {topContribs.map((entry, idx) => (
                    <Cell key={idx} fill={entry.contribution >= 0 ? '#F59E0B' : '#38BDF8'} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      </div>

      {/* Employee Recent Claims Context */}
      <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1326] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-sm font-semibold">Recent Claims by {c.employee_name}</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <th className="py-2.5 px-4">Claim #</th>
                <th className="py-2.5 px-4">Date</th>
                <th className="py-2.5 px-4">Category</th>
                <th className="py-2.5 px-4 text-right">Amount</th>
                <th className="py-2.5 px-4">Risk Cue</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
              {data.recentEmployeeClaims.map((rc) => (
                <tr key={rc.id}>
                  <td className="py-2.5 px-4 font-mono-tabular">
                    <Link to={`/claims/${rc.id}`} className="text-sky-600 dark:text-sky-400 hover:underline">
                      {rc.claim_number}
                    </Link>
                  </td>
                  <td className="py-2.5 px-4">{formatDateShort(rc.submitted_at)}</td>
                  <td className="py-2.5 px-4">{rc.category}</td>
                  <td className="py-2.5 px-4 text-right font-mono-tabular">{formatCurrency(rc.amount)}</td>
                  <td className="py-2.5 px-4">
                    <RiskBandCue band={rc.risk_band} score={rc.risk_score} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </WorkspaceLayout>
  );
}
