import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

let dbInstance: DatabaseSync | null = null;

export function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance;
  const dbPath =
    process.env.SQLITE_DB_PATH?.trim() ||
    (process.env.VERCEL ? '/tmp/fraudguard.db' : path.resolve(process.cwd(), 'fraudguard.db'));
  const db = new DatabaseSync(dbPath);
  db.exec(process.env.VERCEL ? 'PRAGMA journal_mode = DELETE;' : 'PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  initSchema(db);
  dbInstance = db;
  return db;
}

function initSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS roles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      role_name TEXT NOT NULL REFERENCES roles(name),
      password_hash TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      must_change_password INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS employees (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      department TEXT NOT NULL,
      role_title TEXT NOT NULL,
      bank_account_encrypted TEXT NOT NULL,
      bank_account_masked TEXT NOT NULL,
      bank_account_hash TEXT NOT NULL,
      tenure_days INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS vendors (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      country TEXT NOT NULL,
      is_verified INTEGER NOT NULL,
      created_at_day INTEGER NOT NULL,
      bank_account_encrypted TEXT NOT NULL,
      bank_account_masked TEXT NOT NULL,
      bank_account_hash TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS approvers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      department TEXT NOT NULL,
      approval_limit REAL NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS expense_policies (
      id TEXT PRIMARY KEY,
      category TEXT NOT NULL UNIQUE,
      max_amount REAL NOT NULL,
      auto_approve_limit REAL NOT NULL,
      requires_receipt_above REAL NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS expense_claims (
      id TEXT PRIMARY KEY,
      claim_number TEXT NOT NULL UNIQUE,
      employee_id TEXT NOT NULL REFERENCES employees(id),
      vendor_id TEXT NOT NULL REFERENCES vendors(id),
      approver_id TEXT NOT NULL REFERENCES approvers(id),
      policy_id TEXT NOT NULL REFERENCES expense_policies(id),
      category TEXT NOT NULL,
      amount REAL NOT NULL CHECK (amount >= 0),
      currency TEXT NOT NULL DEFAULT 'USD',
      submitted_at TEXT NOT NULL,
      submitted_epoch_ms INTEGER NOT NULL,
      description TEXT NOT NULL,
      receipt_attached INTEGER NOT NULL,
      exact_hash TEXT NOT NULL,
      cluster_id TEXT NOT NULL,
      is_synthetic_fraud INTEGER NOT NULL DEFAULT 0,
      synthetic_pattern TEXT NOT NULL DEFAULT 'legitimate',
      split TEXT NOT NULL DEFAULT 'live',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS fraud_predictions (
      id TEXT PRIMARY KEY,
      claim_id TEXT NOT NULL UNIQUE REFERENCES expense_claims(id) ON DELETE CASCADE,
      model_version TEXT NOT NULL,
      risk_score REAL NOT NULL CHECK (risk_score >= 0 AND risk_score <= 100),
      risk_band TEXT NOT NULL CHECK (risk_band IN ('Low', 'Medium', 'High')),
      uncalibrated_prob REAL NOT NULL,
      expected_loss REAL NOT NULL,
      priority_score REAL NOT NULL,
      rule_score REAL NOT NULL,
      duplicate_score REAL NOT NULL,
      vendor_score REAL NOT NULL,
      anomaly_score REAL NOT NULL,
      supervised_score REAL NOT NULL,
      graph_boost_score REAL NOT NULL,
      duplicate_match_id TEXT,
      duplicate_similarity REAL NOT NULL DEFAULT 0,
      top_reasons_json TEXT NOT NULL,
      attributions_json TEXT NOT NULL,
      scored_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS fraud_signals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      claim_id TEXT NOT NULL REFERENCES expense_claims(id) ON DELETE CASCADE,
      signal_code TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS investigations (
      id TEXT PRIMARY KEY,
      claim_id TEXT NOT NULL UNIQUE REFERENCES expense_claims(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_review', 'info_requested', 'confirmed_fraud', 'false_positive', 'pending', 'closed')),
      assigned_to_user_id TEXT REFERENCES users(id),
      notes TEXT NOT NULL DEFAULT '',
      updated_by_user_id TEXT REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS auditor_feedback (
      id TEXT PRIMARY KEY,
      claim_id TEXT NOT NULL REFERENCES expense_claims(id) ON DELETE CASCADE,
      auditor_user_id TEXT NOT NULL REFERENCES users(id),
      verified_label INTEGER NOT NULL CHECK (verified_label IN (0, 1)),
      decision_status TEXT NOT NULL,
      rationale TEXT NOT NULL,
      is_verified INTEGER NOT NULL DEFAULT 1,
      used_in_retrain_version TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS model_versions (
      id TEXT PRIMARY KEY,
      version TEXT NOT NULL UNIQUE,
      trained_at TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      evaluation_json TEXT NOT NULL,
      created_by TEXT NOT NULL DEFAULT 'system'
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_user_id TEXT,
      actor_email TEXT,
      actor_role TEXT,
      action TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      details_json TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS receipt_analyses (
      id TEXT PRIMARY KEY,
      claim_id TEXT UNIQUE REFERENCES expense_claims(id) ON DELETE CASCADE,
      file_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      byte_size INTEGER NOT NULL,
      sha256_hash TEXT NOT NULL,
      image_metadata_json TEXT NOT NULL,
      ocr_json TEXT NOT NULL,
      forensic_json TEXT NOT NULL,
      authenticity_assessment TEXT NOT NULL CHECK (authenticity_assessment IN ('likely_authentic', 'uncertain_review', 'suspected_ai_or_tampered')),
      ai_generated_score REAL NOT NULL DEFAULT 0,
      tampering_score REAL NOT NULL DEFAULT 0,
      created_by_user_id TEXT REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_claims_submitted ON expense_claims(submitted_epoch_ms DESC);
    CREATE INDEX IF NOT EXISTS idx_claims_emp ON expense_claims(employee_id);
    CREATE INDEX IF NOT EXISTS idx_claims_vendor ON expense_claims(vendor_id);
    CREATE INDEX IF NOT EXISTS idx_claims_hash ON expense_claims(exact_hash);
    CREATE INDEX IF NOT EXISTS idx_pred_score ON fraud_predictions(risk_score DESC, priority_score DESC);
    CREATE INDEX IF NOT EXISTS idx_signals_claim ON fraud_signals(claim_id);
    CREATE INDEX IF NOT EXISTS idx_inv_status ON investigations(status);
    CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_receipt_sha256 ON receipt_analyses(sha256_hash);
    CREATE INDEX IF NOT EXISTS idx_receipt_claim ON receipt_analyses(claim_id);
  `);

  const rolesSeed = [
    ['Admin', 'Full system configuration, user roles, audit logs, and model governance'],
    ['Finance Manager', 'Executive risk dashboard, vendor oversight, reports, and escalation review'],
    ['Auditor', 'Claim triage, investigation workflow, evidence review, and verified feedback'],
    ['ML Engineer', 'Model metrics, calibration, feature attributions, threshold tuning, and retraining'],
  ];
  const insertRole = db.prepare('INSERT OR IGNORE INTO roles (name, description) VALUES (?, ?)');
  for (const [name, desc] of rolesSeed) {
    insertRole.run(name, desc);
  }
}

export function writeAuditLog(params: {
  actorUserId: string | null;
  actorEmail: string | null;
  actorRole: string | null;
  action: string;
  targetType: string;
  targetId: string;
  details: Record<string, unknown>;
}): void {
  const db = getDb();
  db.prepare(
    `INSERT INTO audit_logs (actor_user_id, actor_email, actor_role, action, target_type, target_id, details_json)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    params.actorUserId,
    params.actorEmail,
    params.actorRole,
    params.action,
    params.targetType,
    params.targetId,
    JSON.stringify(params.details)
  );
}
