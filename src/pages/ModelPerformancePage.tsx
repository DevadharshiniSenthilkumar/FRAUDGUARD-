import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import WorkspaceLayout from '../components/WorkspaceLayout.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { apiFetch } from '../lib/api.ts';
import { formatCurrency, formatPct } from '../lib/utils.ts';
import type { EvaluationSummary, FusionWeights, ModelThresholds } from '../../ml/types.ts';

export default function ModelPerformancePage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const { data: evalData, isLoading } = useQuery({
    queryKey: ['model-metrics'],
    queryFn: () => apiFetch<EvaluationSummary>('/models/metrics'),
  });

  const [weights, setWeights] = useState<FusionWeights>({
    rule: 0.15,
    duplicate: 0.2,
    vendor: 0.15,
    anomaly: 0.2,
    supervised: 0.3,
  });
  const [thresholds, setThresholds] = useState<ModelThresholds>({ mediumMin: 40, highMin: 70 });
  const [saveNote, setSaveNote] = useState('');

  useEffect(() => {
    if (evalData) {
      setWeights(evalData.weights);
      setThresholds(evalData.thresholds);
    }
  }, [evalData]);

  const configMutation = useMutation({
    mutationFn: () =>
      apiFetch('/models/config', {
        method: 'PATCH',
        body: JSON.stringify({ weights, thresholds }),
      }),
    onSuccess: () => {
      setSaveNote('Fusion weights and band thresholds saved.');
      void queryClient.invalidateQueries({ queryKey: ['model-metrics'] });
    },
    onError: (err) => setSaveNote(err instanceof Error ? err.message : 'Save failed'),
  });

  const canTune = user && ['Admin', 'ML Engineer'].includes(user.role);
  const weightSum = weights.rule + weights.duplicate + weights.vendor + weights.anomaly + weights.supervised;
  const hybrid = evalData?.benchmarks[evalData.benchmarks.length - 1];

  return (
    <WorkspaceLayout
      title="Model Performance & Chronological Evaluation"
      subtitle="Untouched 15% test split benchmark comparing naive baseline against hybrid + point-in-time graph"
    >
      {isLoading || !evalData ? (
        <div className="h-72 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1326] animate-pulse" />
      ) : (
        <div className="space-y-6">
          {/* Honest Caveat + Target Status */}
          <div className="p-4 rounded-lg border border-amber-500/40 bg-amber-500/10 text-xs text-slate-800 dark:text-slate-200 space-y-1">
            <div className="font-semibold">
              Main KPI (Recall @ Top 10% Review Capacity): {formatPct(hybrid?.recallAtTop10 || 0)} · Target ≥ 80.0% (
              {hybrid?.meetsRecallTarget ? 'Target Met' : 'Target Missed due to look-alikes & label noise'})
            </div>
            <p className="text-slate-600 dark:text-slate-300">{evalData.syntheticCaveat}</p>
          </div>

          {/* 6-Model Benchmark Comparison Table */}
          <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1326] overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold">Hold-Out Test Split Comparison ({evalData.testCount.toLocaleString()} claims)</h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Cluster-preserving 70/15/15 chronological split · Est. 100k batch runtime: {evalData.batchBenchmark100kEstimatedSec}s
                </p>
              </div>
              <span className="text-xs font-mono-tabular text-slate-500">Version: {evalData.modelVersion}</span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <th className="py-3 px-4">Model Variant</th>
                    <th className="py-3 px-4 text-right">Recall@10%</th>
                    <th className="py-3 px-4 text-right">Precision@10%</th>
                    <th className="py-3 px-4 text-right">F1@10%</th>
                    <th className="py-3 px-4 text-right">PR-AUC</th>
                    <th className="py-3 px-4 text-right">ROC-AUC</th>
                    <th className="py-3 px-4 text-right">FPR (≤15%)</th>
                    <th className="py-3 px-4 text-right">Value Caught</th>
                    <th className="py-3 px-4 text-right">Workload Red.</th>
                    <th className="py-3 px-4 text-right">p95 (ms)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
                  {evalData.benchmarks.map((b) => (
                    <tr key={b.modelName} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="py-3 px-4 font-medium">{b.modelName}</td>
                      <td className={`py-3 px-4 text-right font-mono-tabular font-semibold ${b.meetsRecallTarget ? 'text-sky-600 dark:text-sky-400' : 'text-amber-600 dark:text-amber-400'}`}>
                        {formatPct(b.recallAtTop10)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono-tabular">{formatPct(b.precisionAtTop10)}</td>
                      <td className="py-3 px-4 text-right font-mono-tabular">{formatPct(b.f1AtTop10)}</td>
                      <td className="py-3 px-4 text-right font-mono-tabular">{b.prAuc.toFixed(4)}</td>
                      <td className="py-3 px-4 text-right font-mono-tabular">{b.rocAuc.toFixed(4)}</td>
                      <td className="py-3 px-4 text-right font-mono-tabular">{formatPct(b.falsePositiveRate)}</td>
                      <td className="py-3 px-4 text-right font-mono-tabular">
                        {formatCurrency(b.fraudValueCaught)} ({formatPct(b.fraudValueCaughtPct, 0)})
                      </td>
                      <td className="py-3 px-4 text-right font-mono-tabular">{b.workloadReductionPct}%</td>
                      <td className="py-3 px-4 text-right font-mono-tabular">{b.p95LatencyMs.toFixed(3)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Charts + Confusion Matrix + Calibration */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <section className="p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1326]">
              <h2 className="text-sm font-semibold mb-1">Recall@10% & PR-AUC Progression</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">Comparing manual rule baseline vs. hybrid layers</p>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={evalData.benchmarks}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.16)" />
                    <XAxis dataKey="modelName" tick={{ fontSize: 9 }} interval={0} angle={-12} textAnchor="end" height={55} />
                    <YAxis domain={[0, 1]} tick={{ fontSize: 11 }} />
                    <Tooltip contentStyle={{ backgroundColor: '#0B1326', borderColor: '#1E293B', color: '#F8FAFC', fontSize: 12 }} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar dataKey="recallAtTop10" name="Recall@10%" fill="#F59E0B" radius={[3, 3, 0, 0]} />
                    <Bar dataKey="prAuc" name="PR-AUC" fill="#38BDF8" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>

            <section className="p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1326]">
              <h2 className="text-sm font-semibold mb-1">Reliability / Calibration Curve (Uncalibrated Output)</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">Mean predicted probability vs. empirical test-set fraud rate</p>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={evalData.calibrationCurve}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.16)" />
                    <XAxis dataKey="binLabel" tick={{ fontSize: 11 }} />
                    <YAxis domain={[0, 1]} tick={{ fontSize: 11 }} />
                    <Tooltip contentStyle={{ backgroundColor: '#0B1326', borderColor: '#1E293B', color: '#F8FAFC', fontSize: 12 }} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Line type="monotone" dataKey="meanPredicted" name="Predicted Prob." stroke="#38BDF8" strokeWidth={2} />
                    <Line type="monotone" dataKey="empiricalFraudRate" name="Observed Rate" stroke="#F59E0B" strokeWidth={2} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </section>
          </div>

          {/* Confusion Matrix, Data Quality & Configurable Fusion Weights */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {hybrid && (
              <section className="p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1326] text-xs space-y-3">
                <h2 className="text-sm font-semibold">Hybrid + Graph Confusion Matrix (Top 10%)</h2>
                <div className="grid grid-cols-2 gap-3 font-mono-tabular">
                  <div className="p-3 rounded border border-slate-200 dark:border-slate-800">
                    <span className="text-slate-500 block font-sans">True Positives</span>
                    <span className="text-lg font-semibold text-sky-600 dark:text-sky-400">{hybrid.confusionMatrix.tp}</span>
                  </div>
                  <div className="p-3 rounded border border-slate-200 dark:border-slate-800">
                    <span className="text-slate-500 block font-sans">False Positives</span>
                    <span className="text-lg font-semibold text-amber-600 dark:text-amber-400">{hybrid.confusionMatrix.fp}</span>
                  </div>
                  <div className="p-3 rounded border border-slate-200 dark:border-slate-800">
                    <span className="text-slate-500 block font-sans">False Negatives</span>
                    <span className="text-lg font-semibold">{hybrid.confusionMatrix.fn}</span>
                  </div>
                  <div className="p-3 rounded border border-slate-200 dark:border-slate-800">
                    <span className="text-slate-500 block font-sans">True Negatives</span>
                    <span className="text-lg font-semibold">{hybrid.confusionMatrix.tn}</span>
                  </div>
                </div>
              </section>
            )}

            <section className="p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1326] text-xs space-y-2">
              <h2 className="text-sm font-semibold">Synthetic Data Quality Report</h2>
              <div className="flex justify-between"><span>Total Claims (seed=42)</span><span className="font-mono-tabular">{evalData.datasetQuality.totalClaims.toLocaleString()}</span></div>
              <div className="flex justify-between"><span>Train / Val / Test</span><span className="font-mono-tabular">{evalData.datasetQuality.trainCount.toLocaleString()} / {evalData.datasetQuality.valCount.toLocaleString()} / {evalData.datasetQuality.testCount.toLocaleString()}</span></div>
              <div className="flex justify-between"><span>Overall Fraud Rate</span><span className="font-mono-tabular">{formatPct(evalData.datasetQuality.overallFraudRate, 2)}</span></div>
              <div className="flex justify-between"><span>Missing Receipts</span><span className="font-mono-tabular">{evalData.datasetQuality.missingReceiptCount.toLocaleString()}</span></div>
              <div className="flex justify-between"><span>Exact / Fuzzy Dup. Groups</span><span className="font-mono-tabular">{evalData.datasetQuality.exactDuplicateClusters} / {evalData.datasetQuality.fuzzyDuplicatePairs}</span></div>
              <div className="flex justify-between"><span>IQR Amount Outliers</span><span className="font-mono-tabular">{evalData.datasetQuality.amountOutlierCount.toLocaleString()}</span></div>
              <div className="flex justify-between"><span>Look-Alikes / Label Noise</span><span className="font-mono-tabular">{evalData.datasetQuality.lookAlikeCount.toLocaleString()} / {evalData.datasetQuality.labelNoiseCount}</span></div>
            </section>

            <section className="p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1326] text-xs space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold">Fusion Weights & Thresholds</h2>
                <span className="font-mono-tabular text-slate-500">Sum: {weightSum.toFixed(2)}</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {(['rule', 'duplicate', 'vendor', 'anomaly', 'supervised'] as const).map((k) => (
                  <label key={k} className="block">
                    <span className="capitalize text-slate-500">{k}</span>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      max="1"
                      disabled={!canTune}
                      value={weights[k]}
                      onChange={(e) => setWeights({ ...weights, [k]: Number(e.target.value) })}
                      className="mt-1 w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#050914] font-mono-tabular"
                    />
                  </label>
                ))}
                <label className="block">
                  <span className="text-slate-500">High Threshold</span>
                  <input
                    type="number"
                    min="50"
                    max="95"
                    disabled={!canTune}
                    value={thresholds.highMin}
                    onChange={(e) => setThresholds({ ...thresholds, highMin: Number(e.target.value) })}
                    className="mt-1 w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#050914] font-mono-tabular"
                  />
                </label>
              </div>
              {canTune ? (
                <button
                  type="button"
                  onClick={() => configMutation.mutate()}
                  disabled={configMutation.isPending}
                  className="w-full py-2 rounded bg-sky-500 text-slate-950 font-semibold hover:bg-sky-400 transition-colors"
                >
                  {configMutation.isPending ? 'Saving...' : 'Save Configuration'}
                </button>
              ) : (
                <p className="text-slate-500">Tuning restricted to ML Engineer or Admin roles.</p>
              )}
              {saveNote && <p className="text-sky-600 dark:text-sky-400">{saveNote}</p>}
            </section>
          </div>
        </div>
      )}
    </WorkspaceLayout>
  );
}
