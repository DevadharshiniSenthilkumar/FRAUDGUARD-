export type RoleName = 'Admin' | 'Finance Manager' | 'Auditor' | 'ML Engineer';

export type FraudPattern =
  | 'legitimate'
  | 'duplicate'
  | 'inflated_amount'
  | 'round_number'
  | 'ghost_vendor'
  | 'split_billing'
  | 'collusion'
  | 'weekend_claim'
  | 'shared_bank';

export type RiskBand = 'Low' | 'Medium' | 'High';

export interface EmployeeEntity {
  id: string;
  name: string;
  department: string;
  roleTitle: string;
  bankAccountEncrypted: string;
  bankAccountMasked: string;
  bankAccountHash: string;
  tenureDays: number;
}

export interface VendorEntity {
  id: string;
  name: string;
  category: string;
  country: string;
  isVerified: boolean;
  createdAtDay: number; // days since dataset epoch
  bankAccountEncrypted: string;
  bankAccountMasked: string;
  bankAccountHash: string;
}

export interface ApproverEntity {
  id: string;
  name: string;
  department: string;
  approvalLimit: number;
}

export interface PolicyEntity {
  id: string;
  category: string;
  maxAmount: number;
  autoApproveLimit: number;
  requiresReceiptAbove: number;
}

export interface SyntheticClaim {
  id: string;
  claimNumber: string;
  employeeId: string;
  vendorId: string;
  approverId: string;
  policyId: string;
  category: string;
  amount: number;
  currency: string;
  submittedAt: string; // ISO timestamp
  submittedEpochMs: number;
  description: string;
  receiptAttached: boolean;
  exactHash: string;
  clusterId: string; // keeps duplicate/split clusters in one time split
  isSyntheticFraud: number; // 0 or 1 (kept separate from auditor-confirmed labels)
  pattern: FraudPattern;
  isLookAlike: boolean;
  split: 'train' | 'val' | 'test';
}

export const FEATURE_NAMES = [
  'amount_log',
  'amount_to_category_ratio',
  'amount_to_policy_ratio',
  'is_round_amount',
  'is_weekend_or_after_hours',
  'just_below_threshold',
  'employee_recent_count_7d',
  'employee_recent_spend_48h',
  'exact_hash_match_prior',
  'fuzzy_desc_similarity_max',
  'vendor_age_days',
  'vendor_prior_claim_count',
  'vendor_employee_concentration',
  'shared_bank_hash_match',
  'graph_employee_approver_affinity',
  'graph_degree_centrality',
] as const;

export type FeatureName = (typeof FEATURE_NAMES)[number];

export interface FeatureVector {
  values: number[]; // ordered by FEATURE_NAMES
  receiptAttached: boolean;
  rawContext: {
    amount: number;
    categoryMedian: number;
    policyMax: number;
    exactMatchClaimId: string | null;
    fuzzyMatchClaimId: string | null;
    fuzzySimilarity: number;
    sharedBankMatched: boolean;
    vendorClaimCount: number;
    vendorConcentration: number;
    vendorAgeDays: number;
    recent48hCount: number;
    recent48hSpend: number;
    approverAffinity: number;
    degreeCentrality: number;
    isWeekend: boolean;
    isRound: boolean;
    justBelowLimit: boolean;
  };
}

export interface DetectorLayerScores {
  ruleScore: number; // 0..1
  duplicateScore: number; // 0..1
  vendorScore: number; // 0..1
  anomalyScore: number; // 0..1
  supervisedScore: number; // 0..1
  graphBoostScore: number; // 0..1
}

export interface FeatureAttribution {
  feature: FeatureName;
  label: string;
  value: number;
  contribution: number; // signed contribution to log-odds
  direction: 'increases_risk' | 'decreases_risk';
}

export interface ExplanationReason {
  rank: number;
  signal: string;
  summary: string;
  featureName: FeatureName;
  featureValue: string;
  contribution: number;
}

export interface ClaimPredictionResult {
  riskScore: number; // 0..100
  riskBand: RiskBand;
  uncalibratedProb: number; // 0..1
  expectedLoss: number; // prob * amount
  priorityScore: number; // expectedLoss adjusted by evidence & review effort
  layers: DetectorLayerScores;
  triggeredSignals: string[];
  topReasons: ExplanationReason[];
  attributions: FeatureAttribution[];
  duplicateMatchId: string | null;
  duplicateSimilarity: number;
}

export interface FusionWeights {
  rule: number;
  duplicate: number;
  vendor: number;
  anomaly: number;
  supervised: number;
}

export interface ModelThresholds {
  mediumMin: number;
  highMin: number;
}

export interface ConfusionMatrix {
  tp: number;
  fp: number;
  tn: number;
  fn: number;
}

export interface ModelBenchmark {
  modelName: string;
  recallAtTop10: number;
  precisionAtTop10: number;
  f1AtTop10: number;
  prAuc: number;
  rocAuc: number;
  falsePositiveRate: number;
  fraudValueCaught: number;
  totalFraudValue: number;
  fraudValueCaughtPct: number;
  workloadReductionPct: number;
  confusionMatrix: ConfusionMatrix;
  p50LatencyMs: number;
  p95LatencyMs: number;
  meetsRecallTarget: boolean;
  meetsFprTarget: boolean;
  meetsLatencyTarget: boolean;
}

export interface CalibrationBin {
  binLabel: string;
  meanPredicted: number;
  empiricalFraudRate: number;
  count: number;
}

export interface GlobalFeatureImportance {
  feature: FeatureName;
  label: string;
  meanAbsContribution: number;
}

export interface DatasetQualityReport {
  totalClaims: number;
  trainCount: number;
  valCount: number;
  testCount: number;
  overallFraudRate: number;
  trainFraudRate: number;
  valFraudRate: number;
  testFraudRate: number;
  missingReceiptCount: number;
  exactDuplicateClusters: number;
  fuzzyDuplicatePairs: number;
  amountOutlierCount: number;
  lookAlikeCount: number;
  labelNoiseCount: number;
  patternBreakdown: Record<FraudPattern, number>;
  sourceAndLicense: string;
}

export interface EvaluationSummary {
  modelVersion: string;
  trainedAt: string;
  sampleCount: number;
  testCount: number;
  mainKpiTarget: string;
  syntheticCaveat: string;
  weights: FusionWeights;
  thresholds: ModelThresholds;
  benchmarks: ModelBenchmark[];
  calibrationCurve: CalibrationBin[];
  globalImportance: GlobalFeatureImportance[];
  datasetQuality: DatasetQualityReport;
  batchBenchmark100kEstimatedSec: number;
}
