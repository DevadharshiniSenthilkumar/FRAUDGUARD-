import { useQuery } from '@tanstack/react-query';
import { lazy, Suspense, useMemo, useState } from 'react';
import { RiskBandCue } from '../components/RiskCue.tsx';
import WorkspaceLayout from '../components/WorkspaceLayout.tsx';
import { useTheme } from '../context/ThemeContext.tsx';
import { apiFetch } from '../lib/api.ts';
import { formatCurrency } from '../lib/utils.ts';
import type { GraphLink, GraphNode } from '../three/RelationshipGraph3D.tsx';

const RelationshipGraph3D = lazy(() => import('../three/RelationshipGraph3D.tsx'));

export default function GraphPage() {
  const { theme } = useTheme();
  const [minRisk, setMinRisk] = useState(60);
  const [typeFilter, setTypeFilter] = useState<'all' | 'employee' | 'vendor' | 'approver'>('all');
  const [viewMode, setViewMode] = useState<'3d' | 'table'>('3d');
  const [selectedNode, setSelectedNode] = useState<GraphNode | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['relationship-graph', minRisk],
    queryFn: () => apiFetch<{ nodes: GraphNode[]; links: GraphLink[] }>(`/graph/relationships?minRisk=${minRisk}`),
  });

  const filteredNodes = useMemo(() => {
    const all = data?.nodes ?? [];
    if (typeFilter === 'all') return all;
    return all.filter((n) => n.type === typeFilter);
  }, [data?.nodes, typeFilter]);

  const filteredLinks = useMemo(() => {
    const all = data?.links ?? [];
    const allowed = new Set(filteredNodes.map((n) => n.id));
    return all.filter((l) => allowed.has(l.source) && allowed.has(l.target));
  }, [data?.links, filteredNodes]);

  const selectedConnections = useMemo(() => {
    if (!selectedNode || !data) return [];
    return data.links.filter((l) => l.source === selectedNode.id || l.target === selectedNode.id);
  }, [selectedNode, data]);

  return (
    <WorkspaceLayout
      title="Entity Relationship Network"
      subtitle="Interactive 3D collusion & shared-bank subgraph with accessible table fallback"
    >
      {/* Controls Bar */}
      <div className="mb-4 p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1326] flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-4 text-xs">
          <label className="inline-flex items-center gap-2">
            <span className="font-medium">Min Risk Score:</span>
            <input
              type="range"
              min={40}
              max={90}
              step={5}
              value={minRisk}
              onChange={(e) => setMinRisk(Number(e.target.value))}
            />
            <span className="font-mono-tabular font-semibold">{minRisk}</span>
          </label>

          <div className="inline-flex rounded-md border border-slate-200 dark:border-slate-800 p-0.5">
            {(['all', 'employee', 'vendor', 'approver'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTypeFilter(t)}
                className={`px-2.5 py-1 rounded text-xs font-medium capitalize ${
                  typeFilter === t ? 'bg-sky-500 text-slate-950' : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                {t}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs">
          <span className="text-slate-500 font-mono-tabular">
            {filteredNodes.length} nodes · {filteredLinks.length} links
          </span>
          <div className="inline-flex rounded-md border border-slate-200 dark:border-slate-800 p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('3d')}
              className={`px-3 py-1 rounded text-xs font-medium ${
                viewMode === '3d' ? 'bg-sky-500 text-slate-950' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              3D Graph
            </button>
            <button
              type="button"
              onClick={() => setViewMode('table')}
              className={`px-3 py-1 rounded text-xs font-medium ${
                viewMode === 'table' ? 'bg-sky-500 text-slate-950' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              Table View
            </button>
          </div>
        </div>
      </div>

      {/* Legend (Shape + Color + Text) */}
      <div className="mb-4 flex flex-wrap items-center gap-5 text-xs text-slate-600 dark:text-slate-400">
        <span>Sphere: Employee</span>
        <span>Cube: Vendor</span>
        <span>Octahedron: Approver</span>
        <span className="text-sky-600 dark:text-sky-400">Blue: Normal / Watchlist (&lt;70)</span>
        <span className="text-amber-600 dark:text-amber-400">Amber: High Review / Shared Bank Link (≥70)</span>
      </div>

      {isLoading ? (
        <div className="h-[520px] rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1326] animate-pulse" />
      ) : viewMode === '3d' ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 h-[540px] rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-950 overflow-hidden">
            <Suspense fallback={<div className="p-6 text-xs text-slate-400">Loading 3D renderer...</div>}>
              <RelationshipGraph3D
                nodes={filteredNodes}
                links={filteredLinks}
                selectedNodeId={selectedNode?.id ?? null}
                onSelectNode={setSelectedNode}
                theme={theme}
              />
            </Suspense>
          </div>

          <aside className="p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1326] space-y-4">
            <h2 className="text-sm font-semibold">Node Inspector</h2>
            {!selectedNode ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Click any 3D node (or switch to Table View) to inspect entity relationships and shared payout edges.
              </p>
            ) : (
              <div className="space-y-3 text-xs">
                <div>
                  <div className="text-base font-semibold">{selectedNode.label}</div>
                  <div className="text-slate-500 capitalize">
                    {selectedNode.type} · {selectedNode.meta}
                  </div>
                </div>
                <RiskBandCue band={selectedNode.band} score={selectedNode.riskScore} />
                <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
                  <h3 className="font-semibold mb-2">Connected Edges ({selectedConnections.length})</h3>
                  <ul className="space-y-2 max-h-72 overflow-y-auto">
                    {selectedConnections.map((c, idx) => (
                      <li key={idx} className="p-2 rounded border border-slate-200 dark:border-slate-800">
                        <div className="flex justify-between font-mono-tabular">
                          <span className={c.kind === 'shared_bank' ? 'text-amber-500 font-semibold' : ''}>
                            {c.kind.replaceAll('_', ' ')}
                          </span>
                          <span>{formatCurrency(c.amount)}</span>
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono-tabular">
                          {c.claimNumber} · Risk {c.riskScore.toFixed(1)}
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            )}
          </aside>
        </div>
      ) : (
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1326] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-3 px-4">Claim #</th>
                  <th className="py-3 px-4">Relationship Type</th>
                  <th className="py-3 px-4">Source Entity</th>
                  <th className="py-3 px-4">Target Entity</th>
                  <th className="py-3 px-4 text-right">Amount</th>
                  <th className="py-3 px-4 text-right">Edge Risk</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
                {filteredLinks.map((l, idx) => (
                  <tr key={idx}>
                    <td className="py-2.5 px-4 font-mono-tabular">{l.claimNumber}</td>
                    <td className="py-2.5 px-4 capitalize">
                      <span className={l.kind === 'shared_bank' ? 'text-amber-600 dark:text-amber-400 font-semibold' : ''}>
                        {l.kind.replaceAll('_', ' ')}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 font-mono-tabular">{l.source}</td>
                    <td className="py-2.5 px-4 font-mono-tabular">{l.target}</td>
                    <td className="py-2.5 px-4 text-right font-mono-tabular">{formatCurrency(l.amount)}</td>
                    <td className="py-2.5 px-4 text-right font-mono-tabular">{l.riskScore.toFixed(1)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </WorkspaceLayout>
  );
}
