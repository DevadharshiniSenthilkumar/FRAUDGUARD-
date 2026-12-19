import { useQuery } from '@tanstack/react-query';
import { jsPDF } from 'jspdf';
import { Download, FileText } from 'lucide-react';
import { useState } from 'react';
import WorkspaceLayout from '../components/WorkspaceLayout.tsx';
import { apiFetch, getMemoryAuthToken } from '../lib/api.ts';
import { formatCurrency } from '../lib/utils.ts';
import type { EvaluationSummary } from '../../ml/types.ts';

export default function ReportsPage() {
  const [band, setBand] = useState<'High' | 'Medium' | 'ALL'>('High');
  const [statusMsg, setStatusMsg] = useState('');

  const { data: summary } = useQuery({
    queryKey: ['dashboard-summary'],
    queryFn: () =>
      apiFetch<{
        totals: { totalClaims: number; highRiskCount: number; expectedLossAtRisk: number; totalVolume: number };
        priorityQueue: Array<{ claim_number: string; employee_name: string; vendor_name: string; amount: number; risk_score: number; expected_loss: number; topReasons: Array<{ summary: string }> }>;
        modelVersion: string;
      }>('/dashboard/summary'),
  });

  const { data: evalData } = useQuery({
    queryKey: ['model-metrics'],
    queryFn: () => apiFetch<EvaluationSummary>('/models/metrics'),
  });

  const downloadCsv = async () => {
    setStatusMsg('');
    try {
      const headers: Record<string, string> = { 'X-Requested-With': 'FraudGuardSPA' };
      const tok = getMemoryAuthToken();
      if (tok) headers.Authorization = `Bearer ${tok}`;
      const res = await fetch(`/api/v1/reports/export?band=${encodeURIComponent(band)}`, {
        headers,
        credentials: 'include',
      });
      if (!res.ok) throw new Error('Export failed');
      const csv = await res.text();
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `fraudguard-${band.toLowerCase()}-report.csv`;
      a.click();
      URL.revokeObjectURL(url);
      setStatusMsg(`Downloaded formula-safe CSV export (${band}).`);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Export failed');
    }
  };

  const downloadPdf = () => {
    if (!summary || !evalData) return;
    const doc = new jsPDF();
    doc.setFontSize(16);
    doc.text('FRAUDGUARD — Executive Audit & Model Summary', 14, 18);
    doc.setFontSize(10);
    doc.text(`Generated: ${new Date().toISOString()} | Model: ${summary.modelVersion}`, 14, 26);
    doc.text('Advisory Notice: Scores guide human auditor prioritization and never establish guilt.', 14, 32);

    doc.setFontSize(12);
    doc.text('Queue Overview (Untouched Test Split)', 14, 44);
    doc.setFontSize(10);
    doc.text(`Evaluated Claims: ${summary.totals.totalClaims.toLocaleString()}`, 14, 52);
    doc.text(`High-Risk Flagged: ${summary.totals.highRiskCount.toLocaleString()}`, 14, 58);
    doc.text(`Expected Loss at Risk: ${formatCurrency(summary.totals.expectedLossAtRisk)}`, 14, 64);

    const hybrid = evalData.benchmarks[evalData.benchmarks.length - 1];
    doc.text(
      `Hybrid+Graph Recall@10%: ${(hybrid.recallAtTop10 * 100).toFixed(1)}% | ROC-AUC: ${hybrid.rocAuc} | FPR: ${(hybrid.falsePositiveRate * 100).toFixed(1)}%`,
      14,
      72
    );

    doc.setFontSize(12);
    doc.text('Top Priority Claims', 14, 84);
    doc.setFontSize(9);
    let y = 92;
    for (const row of summary.priorityQueue.slice(0, 8)) {
      doc.text(
        `${row.claim_number} | ${row.employee_name} -> ${row.vendor_name} | ${formatCurrency(row.amount)} | Risk ${row.risk_score.toFixed(1)}`,
        14,
        y
      );
      y += 6;
      const reason = (row.topReasons[0]?.summary || '').slice(0, 95);
      doc.text(`  Evidence: ${reason}`, 14, y);
      y += 8;
    }

    doc.save('fraudguard-executive-report.pdf');
    setStatusMsg('Generated PDF executive investigation report.');
  };

  return (
    <WorkspaceLayout
      title="Audit Reports & Safe Exports"
      subtitle="Formula-injection-protected CSV exports and PDF executive audit summaries"
    >
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <section className="p-6 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1326] space-y-4">
          <h2 className="text-sm font-semibold">CSV Investigation Export (Spreadsheet-Safe)</h2>
          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            Exports up to 500 prioritized claims with expected loss, investigation status, and top evidence reasons.
            Cells beginning with <code className="font-mono-tabular">= + - @</code> are automatically escaped to block spreadsheet formula injection.
          </p>
          <div className="flex items-center gap-3">
            <select
              aria-label="Export risk band filter"
              value={band}
              onChange={(e) => setBand(e.target.value as 'High' | 'Medium' | 'ALL')}
              className="px-3 py-2 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#050914]"
            >
              <option value="High">High Risk Only</option>
              <option value="Medium">Medium Risk Only</option>
              <option value="ALL">All Claims (Top 500 Priority)</option>
            </select>
            <button
              type="button"
              onClick={downloadCsv}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md bg-sky-500 text-slate-950 hover:bg-sky-400 transition-colors"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Download CSV</span>
            </button>
          </div>
        </section>

        <section className="p-6 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1326] space-y-4">
          <h2 className="text-sm font-semibold">Executive PDF Investigation Brief</h2>
          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            Generates a formatted PDF briefing containing live hold-out queue totals, model Recall@10% benchmarks,
            and the top 8 priority cases with real triggered evidence reasons.
          </p>
          <button
            type="button"
            disabled={!summary || !evalData}
            onClick={downloadPdf}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md bg-amber-500 text-slate-950 hover:bg-amber-400 disabled:opacity-50 transition-colors"
          >
            <FileText className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Download PDF Report</span>
          </button>
        </section>
      </div>

      {statusMsg && (
        <p className="mt-4 text-xs text-sky-600 dark:text-sky-400">{statusMsg}</p>
      )}
    </WorkspaceLayout>
  );
}
