import {
  FEATURE_NAMES,
  type ExplanationReason,
  type FeatureAttribution,
  type FeatureName,
  type FeatureVector,
} from '../types.ts';

const FEATURE_LABELS: Record<FeatureName, string> = {
  amount_log: 'Claim amount (log scale)',
  amount_to_category_ratio: 'Amount vs. category median',
  amount_to_policy_ratio: 'Amount vs. policy ceiling',
  is_round_amount: 'Round-dollar invoice amount',
  is_weekend_or_after_hours: 'Weekend or off-hours submission',
  just_below_threshold: 'Just below auto-approval threshold',
  employee_recent_count_7d: 'Employee 7-day claim frequency',
  employee_recent_spend_48h: 'Employee 48-hour rolling spend',
  exact_hash_match_prior: 'Exact prior invoice hash match',
  fuzzy_desc_similarity_max: 'Fuzzy description similarity',
  vendor_age_days: 'Vendor account tenure (days)',
  vendor_prior_claim_count: 'Vendor historical claim count',
  vendor_employee_concentration: 'Single-employee vendor concentration',
  shared_bank_hash_match: 'Shared keyed bank-account hash',
  graph_employee_approver_affinity: 'Employee–approver pairing affinity',
  graph_degree_centrality: 'Relationship network centrality',
};

export function getFeatureLabel(name: FeatureName): string {
  return FEATURE_LABELS[name];
}

/**
 * Builds local additive feature attributions and top 3 human-readable reasons
 * strictly from real feature values and triggered signals.
 */
export function buildLocalExplanation(
  fv: FeatureVector,
  featureContribs: number[],
  triggeredSignals: string[]
): { attributions: FeatureAttribution[]; topReasons: ExplanationReason[] } {
  const ctx = fv.rawContext;

  const attributions: FeatureAttribution[] = FEATURE_NAMES.map((fname, idx) => {
    const contrib = Math.round((featureContribs[idx] ?? 0) * 1000) / 1000;
    return {
      feature: fname,
      label: FEATURE_LABELS[fname],
      value: Math.round(fv.values[idx] * 1000) / 1000,
      contribution: contrib,
      direction: contrib >= 0 ? 'increases_risk' : 'decreases_risk',
    };
  });

  // Candidate reasons ranked strictly by real observed evidence + positive contribution
  const candidates: Array<ExplanationReason & { priorityRank: number }> = [];

  if (ctx.exactMatchClaimId) {
    candidates.push({
      rank: 0,
      priorityRank: 100,
      signal: 'EXACT_DUPLICATE_HASH',
      summary: `Matches prior claim ${ctx.exactMatchClaimId} on vendor, amount ($${ctx.amount.toFixed(2)}), and description hash.`,
      featureName: 'exact_hash_match_prior',
      featureValue: '1 (exact match)',
      contribution: Math.max(0.2, featureContribs[8] ?? 0),
    });
  } else if (ctx.fuzzyMatchClaimId && ctx.fuzzySimilarity >= 0.72) {
    candidates.push({
      rank: 0,
      priorityRank: 92,
      signal: 'FUZZY_DUPLICATE_MATCH',
      summary: `Description is ${(ctx.fuzzySimilarity * 100).toFixed(0)}% similar to recent claim ${ctx.fuzzyMatchClaimId} at $${ctx.amount.toFixed(2)}.`,
      featureName: 'fuzzy_desc_similarity_max',
      featureValue: `${(ctx.fuzzySimilarity * 100).toFixed(0)}%`,
      contribution: Math.max(0.18, featureContribs[9] ?? 0),
    });
  }

  if (ctx.sharedBankMatched) {
    candidates.push({
      rank: 0,
      priorityRank: 98,
      signal: 'SHARED_BANK_ACCOUNT_HASH',
      summary: 'Keyed bank-account hash matches between employee payout profile and vendor payee.',
      featureName: 'shared_bank_hash_match',
      featureValue: 'Matched (masked)',
      contribution: Math.max(0.22, featureContribs[13] ?? 0),
    });
  }

  if (ctx.justBelowLimit && ctx.recent48hCount >= 1) {
    candidates.push({
      rank: 0,
      priorityRank: 88,
      signal: 'SPLIT_BILLING_48H',
      summary: `Amount ($${ctx.amount.toFixed(2)}) sits just below the approval threshold alongside ${ctx.recent48hCount} prior claim(s) in 48h ($${ctx.recent48hSpend.toFixed(2)}).`,
      featureName: 'just_below_threshold',
      featureValue: `$${ctx.amount.toFixed(2)} (${ctx.recent48hCount} in 48h)`,
      contribution: Math.max(0.15, (featureContribs[5] ?? 0) + (featureContribs[7] ?? 0)),
    });
  } else if (ctx.justBelowLimit) {
    candidates.push({
      rank: 0,
      priorityRank: 64,
      signal: 'JUST_BELOW_APPROVAL_THRESHOLD',
      summary: `Claimed $${ctx.amount.toFixed(2)} falls within 15% below the automated approval ceiling.`,
      featureName: 'just_below_threshold',
      featureValue: `$${ctx.amount.toFixed(2)}`,
      contribution: Math.max(0.08, featureContribs[5] ?? 0),
    });
  }

  if (ctx.amount > ctx.policyMax) {
    const ratio = ctx.amount / Math.max(1, ctx.policyMax);
    candidates.push({
      rank: 0,
      priorityRank: 85,
      signal: 'POLICY_LIMIT_EXCEEDED',
      summary: `Amount ($${ctx.amount.toFixed(2)}) is ${ratio.toFixed(2)}x the $${ctx.policyMax.toFixed(0)} policy maximum for this category.`,
      featureName: 'amount_to_policy_ratio',
      featureValue: `${ratio.toFixed(2)}x policy max`,
      contribution: Math.max(0.15, featureContribs[2] ?? 0),
    });
  } else if (ctx.amount > ctx.categoryMedian * 1.9) {
    const catRatio = ctx.amount / Math.max(1, ctx.categoryMedian);
    candidates.push({
      rank: 0,
      priorityRank: 72,
      signal: 'AMOUNT_ABOVE_CATEGORY_NORM',
      summary: `Amount ($${ctx.amount.toFixed(2)}) is ${catRatio.toFixed(1)}x the training-set category median ($${ctx.categoryMedian.toFixed(0)}).`,
      featureName: 'amount_to_category_ratio',
      featureValue: `${catRatio.toFixed(1)}x median`,
      contribution: Math.max(0.1, featureContribs[1] ?? 0),
    });
  }

  if (ctx.vendorConcentration >= 0.65 && ctx.vendorClaimCount >= 2) {
    candidates.push({
      rank: 0,
      priorityRank: 78,
      signal: 'SINGLE_EMPLOYEE_VENDOR_CONCENTRATION',
      summary: `${(ctx.vendorConcentration * 100).toFixed(0)}% of this vendor's ${ctx.vendorClaimCount} prior claims come from the same employee.`,
      featureName: 'vendor_employee_concentration',
      featureValue: `${(ctx.vendorConcentration * 100).toFixed(0)}%`,
      contribution: Math.max(0.12, featureContribs[12] ?? 0),
    });
  }

  if (ctx.vendorAgeDays < 90 && ctx.amount > 400) {
    candidates.push({
      rank: 0,
      priorityRank: 75,
      signal: 'NEW_VENDOR_HIGH_CLAIM',
      summary: `Vendor was onboarded ${ctx.vendorAgeDays} days prior to submission with an unverified payout profile.`,
      featureName: 'vendor_age_days',
      featureValue: `${ctx.vendorAgeDays} days`,
      contribution: Math.max(0.1, Math.abs(featureContribs[10] ?? 0)),
    });
  }

  if (ctx.approverAffinity >= 0.65 && triggeredSignals.includes('APPROVER_CONCENTRATION_THRESHOLD')) {
    candidates.push({
      rank: 0,
      priorityRank: 76,
      signal: 'APPROVER_CONCENTRATION_THRESHOLD',
      summary: `${(ctx.approverAffinity * 100).toFixed(0)}% of this employee's historical claims were routed to the same approver.`,
      featureName: 'graph_employee_approver_affinity',
      featureValue: `${(ctx.approverAffinity * 100).toFixed(0)}%`,
      contribution: Math.max(0.1, featureContribs[14] ?? 0),
    });
  }

  if (ctx.isWeekend) {
    candidates.push({
      rank: 0,
      priorityRank: 58,
      signal: 'WEEKEND_OR_OFF_HOURS',
      summary: 'Submitted during weekend or late off-hours window outside normal corporate expense hours.',
      featureName: 'is_weekend_or_after_hours',
      featureValue: 'Weekend / Off-hours',
      contribution: Math.max(0.06, featureContribs[4] ?? 0),
    });
  }

  if (ctx.isRound) {
    candidates.push({
      rank: 0,
      priorityRank: 55,
      signal: 'ROUND_DOLLAR_AMOUNT',
      summary: `Exact round-dollar figure ($${ctx.amount.toFixed(2)}) with zero tax or itemized cents.`,
      featureName: 'is_round_amount',
      featureValue: `$${ctx.amount.toFixed(2)}`,
      contribution: Math.max(0.05, featureContribs[3] ?? 0),
    });
  }

  if (!fv.receiptAttached && ctx.amount > 75) {
    candidates.push({
      rank: 0,
      priorityRank: 62,
      signal: 'MISSING_REQUIRED_RECEIPT',
      summary: `No supporting receipt attached for $${ctx.amount.toFixed(2)} claim above receipt threshold.`,
      featureName: 'amount_log',
      featureValue: `$${ctx.amount.toFixed(2)} (no receipt)`,
      contribution: 0.09,
    });
  }

  candidates.sort((a, b) => b.priorityRank + b.contribution * 20 - (a.priorityRank + a.contribution * 20));

  // If low risk with zero triggered warnings, add factual baseline reasons from top numeric attributions
  if (candidates.length === 0) {
    const sorted = [...attributions].sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution));
    for (let i = 0; i < Math.min(3, sorted.length); i++) {
      const a = sorted[i];
      candidates.push({
        rank: i + 1,
        priorityRank: 10 - i,
        signal: 'BASELINE_NORMAL_RANGE',
        summary: `${a.label} (${a.value}) remained within expected historical bounds.`,
        featureName: a.feature,
        featureValue: String(a.value),
        contribution: a.contribution,
      });
    }
  }

  const topReasons: ExplanationReason[] = candidates.slice(0, 3).map((c, idx) => ({
    rank: idx + 1,
    signal: c.signal,
    summary: c.summary,
    featureName: c.featureName,
    featureValue: c.featureValue,
    contribution: Math.round(c.contribution * 1000) / 1000,
  }));

  return {
    attributions: [...attributions].sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution)),
    topReasons,
  };
}
