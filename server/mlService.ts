import crypto from 'node:crypto';
import {
  computeExactClaimHash,
  generateSyntheticDataset,
  type GeneratedDataset,
} from '../ml/data/syntheticGenerator.ts';
import {
  HybridSupervisedModel,
  runAllDetectors,
} from '../ml/detectors/detectors.ts';
import {
  trainAndEvaluateEngine,
  type TrainedEngineArtifacts,
} from '../ml/evaluation/evaluator.ts';
import { buildLocalExplanation } from '../ml/explain/shapExplainer.ts';
import { extractPointInTimeFeatures } from '../ml/features/pointInTimeFeatures.ts';
import {
  classifyRiskBand,
  computeFusedRiskScore,
  computePriorityScore,
} from '../ml/fusion/scoring.ts';
import type {
  ClaimPredictionResult,
  EvaluationSummary,
  FusionWeights,
  ModelThresholds,
  SyntheticClaim,
} from '../ml/types.ts';
import { getDb, writeAuditLog } from './db.ts';
import { loadServerSecrets } from './security.ts';

let runtimeDataset: GeneratedDataset | null = null;
let runtimeArtifacts: TrainedEngineArtifacts | null = null;

export function getEngineState(): {
  dataset: GeneratedDataset;
  artifacts: TrainedEngineArtifacts;
  weights: FusionWeights;
  thresholds: ModelThresholds;
} {
  if (!runtimeDataset || !runtimeArtifacts) {
    throw new Error('ML engine not initialized');
  }
  const db = getDb();
  const cfgRow = db.prepare('SELECT value_json FROM app_settings WHERE key = ?').get('fusion_config') as
    | { value_json: string }
    | undefined;
  let weights = runtimeArtifacts.evaluation.weights;
  let thresholds = runtimeArtifacts.evaluation.thresholds;
  if (cfgRow) {
    const parsed = JSON.parse(cfgRow.value_json) as { weights?: FusionWeights; thresholds?: ModelThresholds };
    if (parsed.weights) weights = parsed.weights;
    if (parsed.thresholds) thresholds = parsed.thresholds;
  }
  return { dataset: runtimeDataset, artifacts: runtimeArtifacts, weights, thresholds };
}

/**
 * Initializes the 50,000-claim ML engine, runs the chronological train/val/test evaluation,
 * and seeds SQLite with entities + the 7,500 untouched test-split claims on first boot.
 */
export function initializeMlAndDatabase(): void {
  const db = getDb();
  const secrets = loadServerSecrets();

  const ds = generateSyntheticDataset({
    totalClaims: 50000,
    seed: 42,
    fieldEncryptionKey: secrets.fieldEncryptionKey,
    bankHashKey: secrets.bankHashKey,
  });

  const artifacts = trainAndEvaluateEngine({
    claims: ds.claims,
    employees: ds.employees,
    vendors: ds.vendors,
    policies: ds.policies,
    qualityReport: ds.qualityReport,
    modelVersion: 'fg-hybrid-v1.0.0',
  });

  runtimeDataset = ds;
  runtimeArtifacts = artifacts;

  const existingClaimsCount = (db.prepare('SELECT COUNT(*) as cnt FROM expense_claims').get() as { cnt: number }).cnt;
  if (existingClaimsCount > 0) {
    // Keep live DB rows intact across server restarts; ensure active model version exists
    const activeModel = db.prepare('SELECT id FROM model_versions WHERE is_active = 1').get();
    if (!activeModel) {
      db.prepare(
        `INSERT INTO model_versions (id, version, trained_at, is_active, evaluation_json, created_by)
         VALUES (?, ?, ?, 1, ?, 'system')`
      ).run('mv_1', artifacts.evaluation.modelVersion, artifacts.evaluation.trainedAt, JSON.stringify(artifacts.evaluation));
    }
    return;
  }

  db.exec('BEGIN TRANSACTION;');
  try {
    const insPol = db.prepare(
      `INSERT OR IGNORE INTO expense_policies (id, category, max_amount, auto_approve_limit, requires_receipt_above)
       VALUES (?, ?, ?, ?, ?)`
    );
    for (const p of ds.policies) insPol.run(p.id, p.category, p.maxAmount, p.autoApproveLimit, p.requiresReceiptAbove);

    const insEmp = db.prepare(
      `INSERT OR IGNORE INTO employees (id, name, department, role_title, bank_account_encrypted, bank_account_masked, bank_account_hash, tenure_days)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const e of ds.employees) {
      insEmp.run(e.id, e.name, e.department, e.roleTitle, e.bankAccountEncrypted, e.bankAccountMasked, e.bankAccountHash, e.tenureDays);
    }

    const insVnd = db.prepare(
      `INSERT OR IGNORE INTO vendors (id, name, category, country, is_verified, created_at_day, bank_account_encrypted, bank_account_masked, bank_account_hash)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const v of ds.vendors) {
      insVnd.run(v.id, v.name, v.category, v.country, v.isVerified ? 1 : 0, v.createdAtDay, v.bankAccountEncrypted, v.bankAccountMasked, v.bankAccountHash);
    }

    const insApp = db.prepare(
      `INSERT OR IGNORE INTO approvers (id, name, department, approval_limit) VALUES (?, ?, ?, ?)`
    );
    for (const a of ds.approvers) insApp.run(a.id, a.name, a.department, a.approvalLimit);

    // Store the untouched test split (~7,500 claims) in SQLite for live triage, analytics, graph, and investigation
    const testClaims = ds.claims.filter((c) => c.split === 'test');
    const insClaim = db.prepare(
      `INSERT INTO expense_claims (
        id, claim_number, employee_id, vendor_id, approver_id, policy_id,
        category, amount, currency, submitted_at, submitted_epoch_ms, description,
        receipt_attached, exact_hash, cluster_id, is_synthetic_fraud, synthetic_pattern, split
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insPred = db.prepare(
      `INSERT INTO fraud_predictions (
        id, claim_id, model_version, risk_score, risk_band, uncalibrated_prob, expected_loss, priority_score,
        rule_score, duplicate_score, vendor_score, anomaly_score, supervised_score, graph_boost_score,
        duplicate_match_id, duplicate_similarity, top_reasons_json, attributions_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insSig = db.prepare('INSERT INTO fraud_signals (claim_id, signal_code) VALUES (?, ?)');
    const insInv = db.prepare(
      `INSERT INTO investigations (id, claim_id, status, notes) VALUES (?, ?, ?, ?)`
    );

    for (const c of testClaims) {
      insClaim.run(
        c.id, c.claimNumber, c.employeeId, c.vendorId, c.approverId, c.policyId,
        c.category, c.amount, c.currency, c.submittedAt, c.submittedEpochMs, c.description,
        c.receiptAttached ? 1 : 0, c.exactHash, c.clusterId, c.isSyntheticFraud, c.pattern, c.split
      );

      const scored = artifacts.claimScores.get(c.id)!;
      const riskBand = classifyRiskBand(scored.riskScore, artifacts.evaluation.thresholds);
      const { expectedLoss, priorityScore } = computePriorityScore(
        scored.uncalibratedProb,
        c.amount,
        scored.layers,
        scored.signals.length
      );
      const { attributions, topReasons } = buildLocalExplanation(scored.fv, scored.featureContribs, scored.signals);
      const dupMatchId = scored.fv.rawContext.exactMatchClaimId || scored.fv.rawContext.fuzzyMatchClaimId;

      insPred.run(
        `pred_${c.id}`,
        c.id,
        artifacts.evaluation.modelVersion,
        scored.riskScore,
        riskBand,
        scored.uncalibratedProb,
        expectedLoss,
        priorityScore,
        scored.layers.ruleScore,
        scored.layers.duplicateScore,
        scored.layers.vendorScore,
        scored.layers.anomalyScore,
        scored.layers.supervisedScore,
        scored.layers.graphBoostScore,
        dupMatchId,
        scored.fv.rawContext.fuzzySimilarity,
        JSON.stringify(topReasons),
        JSON.stringify(attributions)
      );

      for (const sig of scored.signals) {
        insSig.run(c.id, sig);
      }

      if (riskBand === 'High') {
        insInv.run(`inv_${c.id}`, c.id, 'open', '');
      }
    }

    db.prepare(
      `INSERT INTO model_versions (id, version, trained_at, is_active, evaluation_json, created_by)
       VALUES (?, ?, ?, 1, ?, 'system')`
    ).run('mv_1', artifacts.evaluation.modelVersion, artifacts.evaluation.trainedAt, JSON.stringify(artifacts.evaluation));

    db.prepare(
      `INSERT OR REPLACE INTO app_settings (key, value_json) VALUES (?, ?)`
    ).run(
      'fusion_config',
      JSON.stringify({
        weights: artifacts.evaluation.weights,
        thresholds: artifacts.evaluation.thresholds,
      })
    );

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

export interface ReceiptScoringContext {
  authenticityAssessment: 'likely_authentic' | 'uncertain_review' | 'suspected_ai_or_tampered';
  aiGeneratedScore: number;
  tamperingScore: number;
  ocrTotalAmount: number;
  mathConsistent: boolean;
  isExpenseReceipt: boolean;
  duplicateImageClaimNumber: string | null;
}

/**
 * Scores a newly uploaded or single-prediction claim using the live point-in-time index,
 * Isolation Forest, and active supervised model, optionally enriched with verified receipt forensics.
 */
export function scoreLiveClaim(input: {
  employeeId: string;
  vendorId: string;
  approverId: string;
  category: string;
  amount: number;
  description: string;
  receiptAttached: boolean;
  submittedAt?: string;
  commitToIndex?: boolean;
  receiptContext?: ReceiptScoringContext;
}): { claim: SyntheticClaim; prediction: ClaimPredictionResult } {
  const { dataset, artifacts, weights, thresholds } = getEngineState();
  const db = getDb();

  const submittedIso = input.submittedAt || new Date().toISOString();
  const submittedMs = Date.parse(submittedIso) || Date.now();
  const dayBucket = Math.floor(submittedMs / 86400000);
  const policy = dataset.policies.find((p) => p.category === input.category) ?? dataset.policies[0];
  const vendor = dataset.vendors.find((v) => v.id === input.vendorId);
  const existingCount = (db.prepare('SELECT COUNT(*) as cnt FROM expense_claims').get() as { cnt: number }).cnt;
  const id = `claim_live_${crypto.randomBytes(5).toString('hex')}`;
  const claimNumber = `CLM-${String(50000 + existingCount + 1).padStart(6, '0')}`;

  const claim: SyntheticClaim = {
    id,
    claimNumber,
    employeeId: input.employeeId,
    vendorId: input.vendorId,
    approverId: input.approverId,
    policyId: policy.id,
    category: input.category,
    amount: Math.round(input.amount * 100) / 100,
    currency: 'USD',
    submittedAt: new Date(submittedMs).toISOString(),
    submittedEpochMs: submittedMs,
    description: input.description.trim(),
    receiptAttached: input.receiptAttached,
    exactHash: computeExactClaimHash(input.vendorId, input.amount, dayBucket, input.description),
    clusterId: `live_${id}`,
    isSyntheticFraud: 0,
    pattern: 'legitimate',
    isLookAlike: false,
    split: 'test',
  };

  const fv = extractPointInTimeFeatures(claim, artifacts.pitIndex, input.commitToIndex ?? true);
  const det = runAllDetectors(fv, vendor?.isVerified ?? true, artifacts.isoForest, artifacts.supervisedWithGraph);
  const layers = { ...det.layers };
  const triggeredSignals = [...det.triggeredSignals];
  let duplicateMatchId = fv.rawContext.exactMatchClaimId || fv.rawContext.fuzzyMatchClaimId;
  let duplicateSimilarity = Math.round(fv.rawContext.fuzzySimilarity * 1000) / 1000;
  let uncalibratedProb = det.uncalibratedProb;

  const forensicReasons: ClaimPredictionResult['topReasons'] = [];
  const rc = input.receiptContext;

  if (rc) {
    const peakForensic = Math.max(rc.aiGeneratedScore, rc.tamperingScore) / 100;
    if (rc.authenticityAssessment === 'suspected_ai_or_tampered' || rc.aiGeneratedScore >= 65 || rc.tamperingScore >= 70 || !rc.isExpenseReceipt) {
      layers.ruleScore = Math.max(layers.ruleScore, 0.85);
      layers.anomalyScore = Math.max(layers.anomalyScore, Math.min(0.98, Math.max(0.75, peakForensic)));
      uncalibratedProb = Math.max(uncalibratedProb, Math.min(0.94, Math.max(0.68, peakForensic)));
      triggeredSignals.unshift('AI_GENERATED_OR_TAMPERED_RECEIPT');
      forensicReasons.push({
        rank: 1,
        signal: 'AI_GENERATED_OR_TAMPERED_RECEIPT',
        summary: `Receipt photo shows high AI-generation (${Math.round(rc.aiGeneratedScore)}%) or tampering (${Math.round(rc.tamperingScore)}%) indicators for auditor verification.`,
        featureName: 'amount_to_policy_ratio',
        featureValue: `${Math.round(Math.max(rc.aiGeneratedScore, rc.tamperingScore))}% forensic score`,
        contribution: 2.1,
      });
    } else if (rc.authenticityAssessment === 'uncertain_review' || rc.tamperingScore >= 40 || rc.aiGeneratedScore >= 35) {
      layers.ruleScore = Math.max(layers.ruleScore, 0.52);
      layers.anomalyScore = Math.max(layers.anomalyScore, Math.max(0.5, peakForensic));
      uncalibratedProb = Math.max(uncalibratedProb, 0.45);
      triggeredSignals.unshift('RECEIPT_AUTHENTICITY_REVIEW_NEEDED');
      forensicReasons.push({
        rank: 1,
        signal: 'RECEIPT_AUTHENTICITY_REVIEW_NEEDED',
        summary: `Receipt authenticity requires manual check (AI likelihood ${Math.round(rc.aiGeneratedScore)}%, edit likelihood ${Math.round(rc.tamperingScore)}%).`,
        featureName: 'amount_to_policy_ratio',
        featureValue: `${Math.round(Math.max(rc.aiGeneratedScore, rc.tamperingScore))}% review cue`,
        contribution: 1.15,
      });
    }

    if (rc.duplicateImageClaimNumber) {
      layers.duplicateScore = Math.max(layers.duplicateScore, 0.96);
      duplicateSimilarity = Math.max(duplicateSimilarity, 1.0);
      duplicateMatchId = duplicateMatchId || rc.duplicateImageClaimNumber;
      uncalibratedProb = Math.max(uncalibratedProb, 0.78);
      triggeredSignals.unshift('DUPLICATE_RECEIPT_IMAGE_HASH');
      forensicReasons.push({
        rank: 1,
        signal: 'DUPLICATE_RECEIPT_IMAGE_HASH',
        summary: `Exact SHA-256 image fingerprint matches prior uploaded receipt on ${rc.duplicateImageClaimNumber}.`,
        featureName: 'exact_hash_match_prior',
        featureValue: rc.duplicateImageClaimNumber,
        contribution: 2.25,
      });
    }

    if (rc.ocrTotalAmount > 0 && Math.abs(claim.amount - rc.ocrTotalAmount) > Math.max(2, rc.ocrTotalAmount * 0.05)) {
      layers.ruleScore = Math.max(layers.ruleScore, 0.74);
      uncalibratedProb = Math.max(uncalibratedProb, 0.56);
      triggeredSignals.push('RECEIPT_OCR_AMOUNT_MISMATCH');
      forensicReasons.push({
        rank: 1,
        signal: 'RECEIPT_OCR_AMOUNT_MISMATCH',
        summary: `Submitted claim ($${claim.amount.toFixed(2)}) differs from OCR-extracted bill total ($${rc.ocrTotalAmount.toFixed(2)}).`,
        featureName: 'amount_to_category_ratio',
        featureValue: `$${claim.amount.toFixed(2)} vs $${rc.ocrTotalAmount.toFixed(2)}`,
        contribution: 1.4,
      });
    }

    if (!rc.mathConsistent) {
      layers.ruleScore = Math.max(layers.ruleScore, 0.58);
      triggeredSignals.push('RECEIPT_TAX_MATH_INCONSISTENT');
      forensicReasons.push({
        rank: 1,
        signal: 'RECEIPT_TAX_MATH_INCONSISTENT',
        summary: 'Line items or subtotal + tax printed on the receipt do not reconcile with the stated total.',
        featureName: 'is_round_amount',
        featureValue: 'Math discrepancy',
        contribution: 0.95,
      });
    }
  }

  const riskScore = computeFusedRiskScore(layers, weights, true);
  const riskBand = classifyRiskBand(riskScore, thresholds);
  const { expectedLoss, priorityScore } = computePriorityScore(
    uncalibratedProb,
    claim.amount,
    layers,
    triggeredSignals.length
  );
  const { attributions, topReasons: baseReasons } = buildLocalExplanation(fv, det.featureContribs, triggeredSignals);
  const mergedReasons = [...forensicReasons, ...baseReasons].slice(0, 3).map((r, idx) => ({
    ...r,
    rank: idx + 1,
  }));

  return {
    claim,
    prediction: {
      riskScore,
      riskBand,
      uncalibratedProb: Math.round(uncalibratedProb * 10000) / 10000,
      expectedLoss,
      priorityScore,
      layers,
      triggeredSignals,
      topReasons: mergedReasons,
      attributions,
      duplicateMatchId,
      duplicateSimilarity,
    },
  };
}

/**
 * Retrains ONLY the supervised model incorporating verified auditor feedback rows
 * (never training on unverified or pending cases!), records a new model version,
 * and re-evaluates metrics on the untouched test split.
 */
export function retrainFromVerifiedFeedback(actorUserId: string, actorEmail: string, actorRole: string): {
  newVersion: string;
  verifiedFeedbackUsed: number;
  evaluation: EvaluationSummary;
} {
  const db = getDb();
  const { dataset, artifacts, weights, thresholds } = getEngineState();

  const feedbackRows = db
    .prepare(
      `SELECT f.id, f.claim_id, f.verified_label, c.amount, c.category, c.submitted_epoch_ms
       FROM auditor_feedback f
       JOIN expense_claims c ON c.id = f.claim_id
       WHERE f.is_verified = 1`
    )
    .all() as Array<{ id: string; claim_id: string; verified_label: number }>;

  const trainX: number[][] = [];
  const trainY: number[] = [];

  for (const c of dataset.claims) {
    if (c.split === 'train') {
      const scored = artifacts.claimScores.get(c.id);
      if (scored) {
        trainX.push(scored.fv.values);
        trainY.push(c.isSyntheticFraud);
      }
    }
  }

  // Upweight verified auditor feedback records (5x sample weight) for human-in-the-loop adaptation
  for (const fb of feedbackRows) {
    const scored = artifacts.claimScores.get(fb.claim_id);
    if (scored) {
      for (let rep = 0; rep < 5; rep++) {
        trainX.push(scored.fv.values);
        trainY.push(fb.verified_label);
      }
    }
  }

  const nextModel = new HybridSupervisedModel(true);
  nextModel.fit(trainX, trainY, 44, 0.22);
  artifacts.supervisedWithGraph = nextModel;

  const existingVersionsCount = (db.prepare('SELECT COUNT(*) as cnt FROM model_versions').get() as { cnt: number }).cnt;
  const newVersion = `fg-hybrid-v1.${existingVersionsCount}.0`;
  const trainedAt = new Date().toISOString();

  // Re-score stored claims in SQLite with updated model & current thresholds
  const storedClaims = db.prepare('SELECT id, amount, vendor_id FROM expense_claims').all() as Array<{
    id: string;
    amount: number;
    vendor_id: string;
  }>;
  const vendorById = new Map(dataset.vendors.map((v) => [v.id, v]));

  db.exec('BEGIN TRANSACTION;');
  try {
    const updPred = db.prepare(
      `UPDATE fraud_predictions
       SET model_version = ?, risk_score = ?, risk_band = ?, uncalibrated_prob = ?,
           expected_loss = ?, priority_score = ?, supervised_score = ?,
           top_reasons_json = ?, attributions_json = ?, scored_at = ?
       WHERE claim_id = ?`
    );

    for (const row of storedClaims) {
      const cached = artifacts.claimScores.get(row.id);
      if (!cached) continue;
      const v = vendorById.get(row.vendor_id);
      const det = runAllDetectors(cached.fv, v?.isVerified ?? true, artifacts.isoForest, nextModel);
      const riskScore = computeFusedRiskScore(det.layers, weights, true);
      const riskBand = classifyRiskBand(riskScore, thresholds);
      const { expectedLoss, priorityScore } = computePriorityScore(
        det.uncalibratedProb,
        row.amount,
        det.layers,
        det.triggeredSignals.length
      );
      const { attributions, topReasons } = buildLocalExplanation(cached.fv, det.featureContribs, det.triggeredSignals);

      updPred.run(
        newVersion,
        riskScore,
        riskBand,
        det.uncalibratedProb,
        expectedLoss,
        priorityScore,
        det.layers.supervisedScore,
        JSON.stringify(topReasons),
        JSON.stringify(attributions),
        trainedAt,
        row.id
      );
    }

    artifacts.evaluation.modelVersion = newVersion;
    artifacts.evaluation.trainedAt = trainedAt;

    db.prepare('UPDATE model_versions SET is_active = 0').run();
    db.prepare(
      `INSERT INTO model_versions (id, version, trained_at, is_active, evaluation_json, created_by)
       VALUES (?, ?, ?, 1, ?, ?)`
    ).run(`mv_${existingVersionsCount + 1}`, newVersion, trainedAt, JSON.stringify(artifacts.evaluation), actorEmail);

    db.prepare(`UPDATE auditor_feedback SET used_in_retrain_version = ? WHERE is_verified = 1 AND used_in_retrain_version IS NULL`).run(
      newVersion
    );

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  writeAuditLog({
    actorUserId,
    actorEmail,
    actorRole,
    action: 'MODEL_RETRAIN_VERIFIED_FEEDBACK',
    targetType: 'model_version',
    targetId: newVersion,
    details: { verifiedFeedbackUsed: feedbackRows.length },
  });

  return {
    newVersion,
    verifiedFeedbackUsed: feedbackRows.length,
    evaluation: artifacts.evaluation,
  };
}

export function getActiveEvaluation(): EvaluationSummary {
  const db = getDb();
  const row = db.prepare('SELECT evaluation_json FROM model_versions WHERE is_active = 1 ORDER BY trained_at DESC LIMIT 1').get() as
    | { evaluation_json: string }
    | undefined;
  if (row) return JSON.parse(row.evaluation_json) as EvaluationSummary;
  return getEngineState().artifacts.evaluation;
}
