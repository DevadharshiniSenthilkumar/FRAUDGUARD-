import type {
  EmployeeEntity,
  FeatureVector,
  PolicyEntity,
  SyntheticClaim,
  VendorEntity,
} from '../types.ts';

/**
 * Fast normalized token + edit-distance similarity in [0, 1] (RapidFuzz-style).
 */
export function fuzzyStringSimilarity(a: string, b: string): number {
  const na = a.toLowerCase().replace(/[^a-z0-9 ]/g, '').trim();
  const nb = b.toLowerCase().replace(/[^a-z0-9 ]/g, '').trim();
  if (!na || !nb) return 0;
  if (na === nb) return 1;

  const tokensA = new Set(na.split(/\s+/));
  const tokensB = new Set(nb.split(/\s+/));
  let overlap = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) overlap++;
  }
  const jaccard = overlap / Math.max(1, tokensA.size + tokensB.size - overlap);

  // Bounded Levenshtein ratio for short strings
  const maxLen = Math.max(na.length, nb.length);
  if (maxLen > 80) return jaccard;
  const dp = new Uint16Array(nb.length + 1);
  for (let j = 0; j <= nb.length; j++) dp[j] = j;
  for (let i = 1; i <= na.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= nb.length; j++) {
      const temp = dp[j];
      const cost = na[i - 1] === nb[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = temp;
    }
  }
  const levRatio = 1 - dp[nb.length] / maxLen;
  return Math.max(jaccard, levRatio);
}

export interface PointInTimeIndex {
  categoryMedians: Map<string, number>;
  epochStartMs: number;
  employeesById: Map<string, EmployeeEntity>;
  vendorsById: Map<string, VendorEntity>;
  policiesByCategory: Map<string, PolicyEntity>;
  // Mutable point-in-time accumulators updated strictly AFTER a claim is scored
  empHistory: Map<string, Array<{ id: string; epochMs: number; amount: number; desc: string; exactHash: string; vendorId: string }>>;
  vendorTotalClaims: Map<string, number>;
  vendorEmployeeCounts: Map<string, Map<string, number>>;
  empApproverCounts: Map<string, Map<string, number>>;
  empTotalCounts: Map<string, number>;
  exactHashLastClaim: Map<string, string>;
  empNeighborVendors: Map<string, Set<string>>;
  empNeighborApprovers: Map<string, Set<string>>;
}

/**
 * Fits training-only category medians and initializes empty point-in-time state.
 * Preprocessing parameters are strictly computed on the training split to prevent leakage.
 */
export function createPointInTimeIndex(
  trainClaims: SyntheticClaim[],
  employees: EmployeeEntity[],
  vendors: VendorEntity[],
  policies: PolicyEntity[]
): PointInTimeIndex {
  const byCat = new Map<string, number[]>();
  for (const c of trainClaims) {
    const arr = byCat.get(c.category) ?? [];
    arr.push(c.amount);
    byCat.set(c.category, arr);
  }
  const categoryMedians = new Map<string, number>();
  for (const [cat, arr] of byCat.entries()) {
    arr.sort((a, b) => a - b);
    categoryMedians.set(cat, arr[Math.floor(arr.length / 2)] || 250);
  }

  return {
    categoryMedians,
    epochStartMs: Date.UTC(2025, 4, 1, 8, 0, 0),
    employeesById: new Map(employees.map((e) => [e.id, e])),
    vendorsById: new Map(vendors.map((v) => [v.id, v])),
    policiesByCategory: new Map(policies.map((p) => [p.category, p])),
    empHistory: new Map(),
    vendorTotalClaims: new Map(),
    vendorEmployeeCounts: new Map(),
    empApproverCounts: new Map(),
    empTotalCounts: new Map(),
    exactHashLastClaim: new Map(),
    empNeighborVendors: new Map(),
    empNeighborApprovers: new Map(),
  };
}

/**
 * Computes features for ONE claim strictly from events occurring BEFORE claim.submittedEpochMs,
 * then optionally commits the claim into the rolling point-in-time history.
 */
export function extractPointInTimeFeatures(
  claim: SyntheticClaim,
  index: PointInTimeIndex,
  commitAfterExtract = true
): FeatureVector {
  const emp = index.employeesById.get(claim.employeeId);
  const vendor = index.vendorsById.get(claim.vendorId);
  const policy = index.policiesByCategory.get(claim.category);

  const categoryMedian = index.categoryMedians.get(claim.category) ?? 250;
  const policyMax = policy?.maxAmount ?? 2000;
  const autoLimit = policy?.autoApproveLimit ?? 500;

  const amountLog = Math.log1p(Math.max(0, claim.amount));
  const amountToCategoryRatio = claim.amount / Math.max(1, categoryMedian);
  const amountToPolicyRatio = claim.amount / Math.max(1, policyMax);

  const cents = Math.round((claim.amount % 1) * 100);
  const isRound = cents === 0 && claim.amount >= 250 && (claim.amount % 100 === 0 || claim.amount % 250 === 0);

  const d = new Date(claim.submittedEpochMs);
  const day = d.getUTCDay();
  const hour = d.getUTCHours();
  const isWeekend = day === 0 || day === 6 || hour >= 21 || hour < 6;

  const nearAuto = claim.amount >= autoLimit * 0.85 && claim.amount < autoLimit;
  const near1k = claim.amount >= 850 && claim.amount < 1000;
  const justBelowLimit = nearAuto || near1k;

  // Rolling employee window (strictly prior claims)
  const history = index.empHistory.get(claim.employeeId) ?? [];
  const sevenDaysAgo = claim.submittedEpochMs - 7 * 86400000;
  const twoDaysAgo = claim.submittedEpochMs - 2 * 86400000;
  const thirtyDaysAgo = claim.submittedEpochMs - 30 * 86400000;

  let recent7dCount = 0;
  let recent48hCount = 0;
  let recent48hSpend = 0;
  let fuzzyMax = 0;
  let fuzzyMatchClaimId: string | null = null;

  for (let i = history.length - 1; i >= 0; i--) {
    const prev = history[i];
    if (prev.epochMs < thirtyDaysAgo) break;
    if (prev.epochMs >= sevenDaysAgo) recent7dCount++;
    if (prev.epochMs >= twoDaysAgo) {
      recent48hCount++;
      recent48hSpend += prev.amount;
    }
    if (prev.vendorId === claim.vendorId && Math.abs(prev.amount - claim.amount) <= Math.max(10, claim.amount * 0.08)) {
      const sim = fuzzyStringSimilarity(prev.desc, claim.description);
      if (sim > fuzzyMax) {
        fuzzyMax = sim;
        fuzzyMatchClaimId = prev.id;
      }
    }
  }

  const exactMatchClaimId = index.exactHashLastClaim.get(claim.exactHash) ?? null;
  const exactHashMatchPrior = exactMatchClaimId ? 1 : 0;

  const claimDay = Math.floor((claim.submittedEpochMs - index.epochStartMs) / 86400000);
  const vendorAgeDays = vendor ? Math.max(0, claimDay - vendor.createdAtDay) : 180;
  const vendorPriorCount = index.vendorTotalClaims.get(claim.vendorId) ?? 0;
  const empOnVendor = index.vendorEmployeeCounts.get(claim.vendorId)?.get(claim.employeeId) ?? 0;
  const vendorConcentration = vendorPriorCount >= 2 ? empOnVendor / vendorPriorCount : vendor && !vendor.isVerified ? 0.75 : 0.25;

  const sharedBankMatched = Boolean(emp && vendor && emp.bankAccountHash === vendor.bankAccountHash);

  const empTotal = index.empTotalCounts.get(claim.employeeId) ?? 0;
  const empAppCount = index.empApproverCounts.get(claim.employeeId)?.get(claim.approverId) ?? 0;
  const approverAffinity = empTotal >= 3 ? empAppCount / empTotal : 0.15;

  const degreeV = index.empNeighborVendors.get(claim.employeeId)?.size ?? 0;
  const degreeA = index.empNeighborApprovers.get(claim.employeeId)?.size ?? 0;
  const degreeCentrality = Math.min(1, (degreeV + degreeA) / 25);

  if (commitAfterExtract) {
    history.push({
      id: claim.id,
      epochMs: claim.submittedEpochMs,
      amount: claim.amount,
      desc: claim.description,
      exactHash: claim.exactHash,
      vendorId: claim.vendorId,
    });
    if (history.length > 80) history.shift();
    index.empHistory.set(claim.employeeId, history);

    index.vendorTotalClaims.set(claim.vendorId, vendorPriorCount + 1);
    const vEmpMap = index.vendorEmployeeCounts.get(claim.vendorId) ?? new Map<string, number>();
    vEmpMap.set(claim.employeeId, empOnVendor + 1);
    index.vendorEmployeeCounts.set(claim.vendorId, vEmpMap);

    index.empTotalCounts.set(claim.employeeId, empTotal + 1);
    const eAppMap = index.empApproverCounts.get(claim.employeeId) ?? new Map<string, number>();
    eAppMap.set(claim.approverId, empAppCount + 1);
    index.empApproverCounts.set(claim.employeeId, eAppMap);

    if (!index.exactHashLastClaim.has(claim.exactHash)) {
      index.exactHashLastClaim.set(claim.exactHash, claim.id);
    }

    const vSet = index.empNeighborVendors.get(claim.employeeId) ?? new Set<string>();
    vSet.add(claim.vendorId);
    index.empNeighborVendors.set(claim.employeeId, vSet);

    const aSet = index.empNeighborApprovers.get(claim.employeeId) ?? new Set<string>();
    aSet.add(claim.approverId);
    index.empNeighborApprovers.set(claim.employeeId, aSet);
  }

  return {
    values: [
      amountLog,
      amountToCategoryRatio,
      amountToPolicyRatio,
      isRound ? 1 : 0,
      isWeekend ? 1 : 0,
      justBelowLimit ? 1 : 0,
      recent7dCount,
      recent48hSpend,
      exactHashMatchPrior,
      fuzzyMax,
      vendorAgeDays,
      vendorPriorCount,
      vendorConcentration,
      sharedBankMatched ? 1 : 0,
      approverAffinity,
      degreeCentrality,
    ],
    receiptAttached: claim.receiptAttached,
    rawContext: {
      amount: claim.amount,
      categoryMedian,
      policyMax,
      exactMatchClaimId,
      fuzzyMatchClaimId,
      fuzzySimilarity: fuzzyMax,
      sharedBankMatched,
      vendorClaimCount: vendorPriorCount,
      vendorConcentration,
      vendorAgeDays,
      recent48hCount,
      recent48hSpend,
      approverAffinity,
      degreeCentrality,
      isWeekend,
      isRound,
      justBelowLimit,
    },
  };
}
