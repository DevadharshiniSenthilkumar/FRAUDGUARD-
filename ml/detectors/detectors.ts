import { createSeededRng } from '../data/syntheticGenerator.ts';
import type { DetectorLayerScores, FeatureVector } from '../types.ts';

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function sigmoid(z: number): number {
  if (z > 30) return 1;
  if (z < -30) return 0;
  return 1 / (1 + Math.exp(-z));
}

/**
 * Layer 1: Deterministic Policy & Rule Detector (0..1)
 */
export function scoreRules(fv: FeatureVector): { score: number; signals: string[] } {
  const ctx = fv.rawContext;
  let score = 0;
  const signals: string[] = [];

  if (ctx.amount > ctx.policyMax) {
    const excessRatio = Math.min(1, (ctx.amount - ctx.policyMax) / ctx.policyMax);
    score += 0.38 + 0.15 * excessRatio;
    signals.push('POLICY_LIMIT_EXCEEDED');
  } else if (ctx.amount > ctx.categoryMedian * 2.2) {
    score += 0.25;
    signals.push('AMOUNT_ABOVE_CATEGORY_NORM');
  }

  if (!fv.receiptAttached && ctx.amount > 75) {
    score += 0.22;
    signals.push('MISSING_REQUIRED_RECEIPT');
  }

  if (ctx.isRound) {
    score += 0.16;
    signals.push('ROUND_DOLLAR_AMOUNT');
  }

  if (ctx.isWeekend) {
    score += 0.16;
    signals.push('WEEKEND_OR_OFF_HOURS');
  }

  if (ctx.justBelowLimit) {
    score += 0.18;
    signals.push('JUST_BELOW_APPROVAL_THRESHOLD');
  }

  return { score: clamp01(score), signals };
}

/**
 * Layer 2: Exact Hash + Fuzzy Similarity + Split-Billing Duplicate Detector (0..1)
 */
export function scoreDuplicates(fv: FeatureVector): { score: number; signals: string[] } {
  const ctx = fv.rawContext;
  const exact = fv.values[8]; // exact_hash_match_prior
  const fuzzy = fv.values[9]; // fuzzy_desc_similarity_max
  let score = 0;
  const signals: string[] = [];

  if (exact >= 1) {
    score += 0.92;
    signals.push('EXACT_DUPLICATE_HASH');
  } else if (fuzzy >= 0.72) {
    score += 0.65 + 0.3 * ((fuzzy - 0.72) / 0.28);
    signals.push('FUZZY_DUPLICATE_MATCH');
  }

  if (ctx.justBelowLimit && ctx.recent48hCount >= 1) {
    score += 0.42;
    signals.push('SPLIT_BILLING_48H');
  } else if (ctx.recent48hCount >= 2) {
    score += 0.28;
    signals.push('HIGH_48H_SUBMISSION_BURST');
  }

  return { score: clamp01(score), signals };
}

/**
 * Layer 3: Vendor Risk & Shared Bank Account Detector (0..1)
 */
export function scoreVendorRisk(fv: FeatureVector, isVendorVerified: boolean): { score: number; signals: string[] } {
  const ctx = fv.rawContext;
  let score = 0;
  const signals: string[] = [];

  if (ctx.sharedBankMatched) {
    score += 0.75;
    signals.push('SHARED_BANK_ACCOUNT_HASH');
  }

  if (!isVendorVerified) {
    score += 0.32;
    signals.push('UNVERIFIED_VENDOR_PROFILE');
  }

  if (ctx.vendorAgeDays < 90 && ctx.amount > 400) {
    score += 0.22;
    signals.push('NEW_VENDOR_HIGH_CLAIM');
  }

  if (ctx.vendorConcentration >= 0.65 && ctx.vendorClaimCount >= 2) {
    score += 0.25;
    signals.push('SINGLE_EMPLOYEE_VENDOR_CONCENTRATION');
  }

  return { score: clamp01(score), signals };
}

/**
 * Graph Signal Layer: Point-in-time Collusion & Structural Centrality (0..1)
 */
export function scoreGraphSignals(fv: FeatureVector): { score: number; signals: string[] } {
  const ctx = fv.rawContext;
  let score = 0;
  const signals: string[] = [];

  if (ctx.approverAffinity >= 0.65 && ctx.justBelowLimit) {
    score += 0.55;
    signals.push('APPROVER_CONCENTRATION_THRESHOLD');
  } else if (ctx.approverAffinity >= 0.78) {
    score += 0.35;
    signals.push('HIGH_APPROVER_AFFINITY');
  }

  if (ctx.sharedBankMatched) {
    score += 0.45;
  }

  if (ctx.degreeCentrality > 0.6) {
    score += 0.15;
  }

  return { score: clamp01(score), signals };
}

/**
 * Layer 4: Real Multi-Tree Isolation Forest (unsupervised anomaly detector)
 * Fitted ONLY on the training split.
 */
interface IsoNode {
  featureIdx: number;
  splitVal: number;
  left: IsoNode | null;
  right: IsoNode | null;
  size: number;
}

function cFactor(n: number): number {
  if (n <= 1) return 0;
  if (n === 2) return 1;
  return 2 * (Math.log(n - 1) + 0.5772156649) - (2 * (n - 1)) / n;
}

export class IsolationForestModel {
  private trees: IsoNode[] = [];
  private sampleSize: number;
  private maxDepth: number;

  constructor(numTrees = 48, sampleSize = 256) {
    this.sampleSize = sampleSize;
    this.maxDepth = Math.ceil(Math.log2(sampleSize));
    void numTrees;
  }

  fit(X: number[][], numTrees = 48, seed = 101): void {
    const rng = createSeededRng(seed);
    this.trees = [];
    const n = X.length;
    if (n === 0) return;

    for (let t = 0; t < numTrees; t++) {
      const sub: number[][] = [];
      const take = Math.min(this.sampleSize, n);
      for (let i = 0; i < take; i++) {
        sub.push(X[Math.floor(rng() * n)]);
      }
      this.trees.push(this.buildTree(sub, 0, rng));
    }
  }

  private buildTree(data: number[][], depth: number, rng: () => number): IsoNode {
    if (depth >= this.maxDepth || data.length <= 1) {
      return { featureIdx: -1, splitVal: 0, left: null, right: null, size: data.length };
    }
    const dims = data[0].length;
    // Try up to 4 random attributes to find one with non-zero span
    let fIdx = Math.floor(rng() * dims);
    let minV = Infinity;
    let maxV = -Infinity;
    for (let attempt = 0; attempt < 4; attempt++) {
      fIdx = Math.floor(rng() * dims);
      minV = Infinity;
      maxV = -Infinity;
      for (const row of data) {
        if (row[fIdx] < minV) minV = row[fIdx];
        if (row[fIdx] > maxV) maxV = row[fIdx];
      }
      if (maxV > minV) break;
    }
    if (maxV <= minV) {
      return { featureIdx: -1, splitVal: 0, left: null, right: null, size: data.length };
    }
    const splitVal = minV + rng() * (maxV - minV);
    const leftData: number[][] = [];
    const rightData: number[][] = [];
    for (const row of data) {
      if (row[fIdx] < splitVal) leftData.push(row);
      else rightData.push(row);
    }
    return {
      featureIdx: fIdx,
      splitVal,
      left: this.buildTree(leftData, depth + 1, rng),
      right: this.buildTree(rightData, depth + 1, rng),
      size: data.length,
    };
  }

  private pathLength(row: number[], node: IsoNode, depth: number): number {
    if (node.featureIdx === -1 || !node.left || !node.right) {
      return depth + cFactor(node.size);
    }
    if (row[node.featureIdx] < node.splitVal) {
      return this.pathLength(row, node.left, depth + 1);
    }
    return this.pathLength(row, node.right, depth + 1);
  }

  score(row: number[]): number {
    if (this.trees.length === 0) return 0;
    let sumPath = 0;
    for (const tree of this.trees) {
      sumPath += this.pathLength(row, tree, 0);
    }
    const avgPath = sumPath / this.trees.length;
    const raw = Math.pow(2, -avgPath / Math.max(1, cFactor(this.sampleSize)));
    // Stretch typical [0.35, 0.72] range smoothly into [0, 1]
    return clamp01((raw - 0.38) / 0.34);
  }
}

/**
 * Layer 5: Supervised Classifier (Standardized L2 Logistic Regression + Gradient Boosted Stumps)
 * Standardization means/stds are fitted strictly on training data.
 */
interface BoostedStump {
  featureIdx: number;
  threshold: number;
  leftWeight: number;
  rightWeight: number;
}

export class HybridSupervisedModel {
  means: number[] = [];
  stds: number[] = [];
  weights: number[] = [];
  bias = -3.0;
  stumps: BoostedStump[] = [];
  useGraphFeatures: boolean;

  constructor(useGraphFeatures = true) {
    this.useGraphFeatures = useGraphFeatures;
  }

  private maskFeatures(row: number[]): number[] {
    if (this.useGraphFeatures) return row;
    // Zero out graph-specific indices (13: shared_bank, 14: approver_affinity, 15: degree_centrality)
    const copy = row.slice();
    copy[13] = 0;
    copy[14] = 0;
    copy[15] = 0;
    return copy;
  }

  fit(rawX: number[][], y: number[], epochs = 42, lr = 0.22): void {
    const n = rawX.length;
    if (n === 0) return;
    const X = rawX.map((r) => this.maskFeatures(r));
    const d = X[0].length;

    this.means = new Array(d).fill(0);
    this.stds = new Array(d).fill(1);
    for (const row of X) {
      for (let j = 0; j < d; j++) this.means[j] += row[j];
    }
    for (let j = 0; j < d; j++) this.means[j] /= n;

    for (const row of X) {
      for (let j = 0; j < d; j++) {
        const diff = row[j] - this.means[j];
        this.stds[j] += diff * diff;
      }
    }
    for (let j = 0; j < d; j++) {
      this.stds[j] = Math.sqrt(this.stds[j] / n) || 1;
    }

    // Class-balanced weights for imbalanced ~4% fraud rate
    let posCount = 0;
    for (const label of y) if (label === 1) posCount++;
    const posWeight = Math.min(10, Math.max(1, (n - posCount) / Math.max(1, posCount) * 0.45));

    this.weights = new Array(d).fill(0);
    this.bias = -2.4;

    const l2 = 0.002;
    const standardized = X.map((row) => row.map((v, j) => (v - this.means[j]) / this.stds[j]));

    for (let ep = 0; ep < epochs; ep++) {
      const gradW = new Array(d).fill(0);
      let gradB = 0;
      for (let i = 0; i < n; i++) {
        const row = standardized[i];
        let z = this.bias;
        for (let j = 0; j < d; j++) z += this.weights[j] * row[j];
        const p = sigmoid(z);
        const wSample = y[i] === 1 ? posWeight : 1;
        const err = (p - y[i]) * wSample;
        gradB += err;
        for (let j = 0; j < d; j++) gradW[j] += err * row[j];
      }
      this.bias -= (lr * gradB) / n;
      for (let j = 0; j < d; j++) {
        this.weights[j] -= lr * (gradW[j] / n + l2 * this.weights[j]);
      }
    }

    // Fit 14 Gradient Boosted Decision Stumps on residuals for non-linear interactions (split billing, collusion)
    this.stumps = [];
    const logits = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let z = this.bias;
      for (let j = 0; j < d; j++) z += this.weights[j] * standardized[i][j];
      logits[i] = z;
    }

    const activeIndices = this.useGraphFeatures
      ? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 13, 14, 15]
      : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12];

    for (let m = 0; m < activeIndices.length; m++) {
      const fIdx = activeIndices[m];
      // Evaluate 5 candidate quantiles/thresholds
      const colVals = X.map((r) => r[fIdx]).sort((a, b) => a - b);
      const candidates = [0.5, 0.75, 0.9, 0.96].map((q) => colVals[Math.floor(q * (n - 1))]);

      let bestLoss = Infinity;
      let bestStump: BoostedStump = { featureIdx: fIdx, threshold: candidates[0], leftWeight: 0, rightWeight: 0 };

      for (const thr of candidates) {
        let gL = 0, hL = 1, gR = 0, hR = 1;
        for (let i = 0; i < n; i++) {
          const p = sigmoid(logits[i]);
          const wSample = y[i] === 1 ? posWeight : 1;
          const g = (p - y[i]) * wSample;
          const h = p * (1 - p) * wSample + 1e-4;
          if (X[i][fIdx] <= thr) {
            gL += g;
            hL += h;
          } else {
            gR += g;
            hR += h;
          }
        }
        const lw = Math.max(-0.8, Math.min(0.8, -gL / (hL + 4)));
        const rw = Math.max(-0.8, Math.min(0.8, -gR / (hR + 4)));
        // Proxy gain
        const gain = (gL * gL) / (hL + 4) + (gR * gR) / (hR + 4);
        if (-gain < bestLoss) {
          bestLoss = -gain;
          bestStump = { featureIdx: fIdx, threshold: thr, leftWeight: lw * 0.45, rightWeight: rw * 0.45 };
        }
      }

      this.stumps.push(bestStump);
      for (let i = 0; i < n; i++) {
        logits[i] += X[i][bestStump.featureIdx] <= bestStump.threshold ? bestStump.leftWeight : bestStump.rightWeight;
      }
    }
  }

  predictDetails(rawRow: number[]): { prob: number; logit: number; featureLogitContribs: number[] } {
    const row = this.maskFeatures(rawRow);
    let z = this.bias;
    const contribs = new Array(row.length).fill(0);

    for (let j = 0; j < row.length; j++) {
      const stdVal = (row[j] - (this.means[j] ?? 0)) / (this.stds[j] || 1);
      const c = (this.weights[j] ?? 0) * stdVal;
      contribs[j] += c;
      z += c;
    }

    for (const s of this.stumps) {
      const delta = row[s.featureIdx] <= s.threshold ? s.leftWeight : s.rightWeight;
      contribs[s.featureIdx] += delta;
      z += delta;
    }

    return { prob: sigmoid(z), logit: z, featureLogitContribs: contribs };
  }

  score(rawRow: number[]): number {
    return this.predictDetails(rawRow).prob;
  }
}

export function runAllDetectors(
  fv: FeatureVector,
  isVendorVerified: boolean,
  isoForest: IsolationForestModel,
  supervised: HybridSupervisedModel
): { layers: DetectorLayerScores; triggeredSignals: string[]; featureContribs: number[]; uncalibratedProb: number } {
  const rules = scoreRules(fv);
  const dups = scoreDuplicates(fv);
  const vendor = scoreVendorRisk(fv, isVendorVerified);
  const graph = scoreGraphSignals(fv);
  const anomalyScore = isoForest.score(fv.values);
  const supDetails = supervised.predictDetails(fv.values);

  const signals = Array.from(
    new Set([
      ...rules.signals,
      ...dups.signals,
      ...vendor.signals,
      ...graph.signals,
      ...(anomalyScore >= 0.68 ? ['ISOLATION_FOREST_OUTLIER'] : []),
      ...(supDetails.prob >= 0.6 ? ['SUPERVISED_HIGH_RISK'] : []),
    ])
  );

  return {
    layers: {
      ruleScore: rules.score,
      duplicateScore: dups.score,
      vendorScore: vendor.score,
      anomalyScore,
      supervisedScore: supDetails.prob,
      graphBoostScore: graph.score,
    },
    triggeredSignals: signals,
    featureContribs: supDetails.featureLogitContribs,
    uncalibratedProb: supDetails.prob,
  };
}
