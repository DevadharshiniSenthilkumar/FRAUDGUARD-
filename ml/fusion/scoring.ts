import type {
  DetectorLayerScores,
  FusionWeights,
  ModelThresholds,
  RiskBand,
} from '../types.ts';

export const DEFAULT_FUSION_WEIGHTS: FusionWeights = {
  rule: 0.15,
  duplicate: 0.2,
  vendor: 0.15,
  anomaly: 0.2,
  supervised: 0.3,
};

export const DEFAULT_THRESHOLDS: ModelThresholds = {
  mediumMin: 40,
  highMin: 70,
};

/**
 * Initial score formula specified in brief:
 * Risk = 100 * (0.15 Rule + 0.20 Duplicate + 0.15 Vendor + 0.20 Anomaly + 0.30 Supervised)
 * Plus optional graph boost folded smoothly when graph features are enabled.
 */
export function computeFusedRiskScore(
  layers: DetectorLayerScores,
  weights: FusionWeights = DEFAULT_FUSION_WEIGHTS,
  includeGraphBoost = true
): number {
  const base =
    weights.rule * layers.ruleScore +
    weights.duplicate * layers.duplicateScore +
    weights.vendor * layers.vendorScore +
    weights.anomaly * layers.anomalyScore +
    weights.supervised * layers.supervisedScore;

  // Add subtle bounded point-in-time graph boost when collusion/shared-bank subgraph fires
  const graphContribution = includeGraphBoost ? 0.08 * layers.graphBoostScore : 0;
  const raw = Math.min(1, base + graphContribution) * 100;
  return Math.round(raw * 10) / 10;
}

export function classifyRiskBand(score: number, thresholds: ModelThresholds = DEFAULT_THRESHOLDS): RiskBand {
  if (score >= thresholds.highMin) return 'High';
  if (score >= thresholds.mediumMin) return 'Medium';
  return 'Low';
}

/**
 * Prioritizes cases by expected loss (uncalibrated probability * claim amount),
 * adjusted for evidence strength (count of independent triggered detector layers)
 * and inverse estimated review effort.
 */
export function computePriorityScore(
  uncalibratedProb: number,
  amount: number,
  layers: DetectorLayerScores,
  triggeredSignalsCount: number
): { expectedLoss: number; priorityScore: number } {
  const expectedLoss = Math.round(uncalibratedProb * amount * 100) / 100;
  const activeLayerCount = [
    layers.ruleScore >= 0.3,
    layers.duplicateScore >= 0.4,
    layers.vendorScore >= 0.35,
    layers.anomalyScore >= 0.55,
    layers.supervisedScore >= 0.45,
    layers.graphBoostScore >= 0.35,
  ].filter(Boolean).length;

  const evidenceStrength = 1 + 0.15 * activeLayerCount + 0.04 * Math.min(6, triggeredSignalsCount);
  const reviewEffortHours = activeLayerCount >= 3 ? 0.6 : 1.0; // Clear multi-signal cases triage faster
  const priorityScore = Math.round(((expectedLoss * evidenceStrength) / reviewEffortHours) * 100) / 100;

  return { expectedLoss, priorityScore };
}

/**
 * Tunes fusion weights on the validation split ONLY using Recall@Top10% objective.
 */
export function tuneFusionWeightsOnValidation(
  valLayers: DetectorLayerScores[],
  valLabels: number[]
): FusionWeights {
  const candidates: FusionWeights[] = [
    DEFAULT_FUSION_WEIGHTS,
    { rule: 0.12, duplicate: 0.24, vendor: 0.14, anomaly: 0.18, supervised: 0.32 },
    { rule: 0.10, duplicate: 0.25, vendor: 0.15, anomaly: 0.15, supervised: 0.35 },
    { rule: 0.15, duplicate: 0.22, vendor: 0.18, anomaly: 0.15, supervised: 0.30 },
  ];

  let bestWeights = DEFAULT_FUSION_WEIGHTS;
  let bestRecall = -1;
  const totalFraud = valLabels.reduce((acc, y) => acc + y, 0);
  const topK = Math.max(1, Math.floor(valLabels.length * 0.1));

  for (const w of candidates) {
    const scored = valLayers.map((l, idx) => ({
      score: computeFusedRiskScore(l, w, true),
      label: valLabels[idx],
    }));
    scored.sort((a, b) => b.score - a.score);
    let tp = 0;
    for (let i = 0; i < topK; i++) tp += scored[i].label;
    const recall = tp / Math.max(1, totalFraud);
    if (recall > bestRecall) {
      bestRecall = recall;
      bestWeights = w;
    }
  }

  return bestWeights;
}
