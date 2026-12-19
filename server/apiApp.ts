import 'dotenv/config';
import crypto from 'node:crypto';
import express, { type Request, type Response } from 'express';
import type { RoleName } from '../ml/types.ts';
import {
  authenticateRequest,
  clearSessionCookie,
  rateLimit,
  requireRoles,
  seedUsersFromEnvIfConfigured,
  setSessionCookie,
  signSessionToken,
  verifyUserCredentials,
  type AuthedRequest,
} from './auth.ts';
import { getDb, writeAuditLog } from './db.ts';
import {
  getActiveEvaluation,
  getEngineState,
  initializeMlAndDatabase,
  retrainFromVerifiedFeedback,
  scoreLiveClaim,
  type ReceiptScoringContext,
} from './mlService.ts';
import {
  analyzeReceiptImage,
  ReceiptForensicsError,
  type ReceiptBinaryMetadata,
  type ReceiptForensicReport,
  type ReceiptOcrExtraction,
} from './receiptForensics.ts';
import { hashPassword, loadServerSecrets, sanitizeCsvCell } from './security.ts';

let initDone = false;

/**
 * Initializes server secrets, the 50k-claim ML engine, SQLite schema/seed,
 * and env-configured user accounts exactly once per process or warm serverless instance.
 */
export function ensureBackendInitialized(): void {
  if (initDone) return;
  loadServerSecrets();
  initializeMlAndDatabase();
  seedUsersFromEnvIfConfigured();
  initDone = true;
}

export function createApiApp(): express.Express {
  ensureBackendInitialized();
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '8mb' }));

  // Strict CORS allowlist (never wildcard on authenticated routes)
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    const allowedRaw = (process.env.ALLOWED_ORIGINS || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (process.env.APP_URL) allowedRaw.push(process.env.APP_URL.trim());
    if (process.env.VERCEL_URL) allowedRaw.push('https://' + process.env.VERCEL_URL.trim());
    allowedRaw.push('http://localhost:3000', 'http://127.0.0.1:3000');

    if (origin && (allowedRaw.includes(origin) || origin.endsWith('.run.app'))) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  const api = express.Router();

  // ── Health & Bootstrap ──────────────────────────────────────────────────────
  api.get('/health', (_req: Request, res: Response) => {
    const db = getDb();
    const claims = (db.prepare('SELECT COUNT(*) as cnt FROM expense_claims').get() as { cnt: number }).cnt;
    res.json({ status: 'ok', claimsLoaded: claims, timestamp: new Date().toISOString() });
  });

  api.get('/auth/bootstrap-status', (_req: Request, res: Response) => {
    const db = getDb();
    const userCount = (db.prepare('SELECT COUNT(*) as cnt FROM users').get() as { cnt: number }).cnt;
    res.json({
      needsBootstrap: userCount === 0,
      hasEnvBootstrap: Boolean(process.env.ADMIN_BOOTSTRAP_PASSWORD?.trim()),
    });
  });

  api.post('/auth/bootstrap', rateLimit('bootstrap', 10, 60_000), (req: Request, res: Response) => {
    const db = getDb();
    const userCount = (db.prepare('SELECT COUNT(*) as cnt FROM users').get() as { cnt: number }).cnt;
    if (userCount > 0) {
      res.status(409).json({ error: 'Workspace is already initialized.' });
      return;
    }

    const { adminEmail, adminName, adminPassword, includeDemoRoles } = req.body as {
      adminEmail?: string;
      adminName?: string;
      adminPassword?: string;
      includeDemoRoles?: boolean;
    };

    if (!adminPassword || adminPassword.length < 8) {
      res.status(400).json({ error: 'Choose an administrator password of at least 8 characters.' });
      return;
    }

    const email = (adminEmail || 'admin@fraudguard.local').trim().toLowerCase();
    const fullName = (adminName || 'Workspace Admin').trim();
    const ins = db.prepare(
      `INSERT INTO users (id, email, full_name, role_name, password_hash) VALUES (?, ?, ?, ?, ?)`
    );

    const adminId = `usr_${crypto.randomBytes(6).toString('hex')}`;
    const pwHash = hashPassword(adminPassword);
    ins.run(adminId, email, fullName, 'Admin', pwHash);

    if (includeDemoRoles) {
      ins.run(`usr_fin_${crypto.randomBytes(3).toString('hex')}`, 'finance@fraudguard.local', 'R. Kapoor (Finance)', 'Finance Manager', pwHash);
      ins.run(`usr_aud_${crypto.randomBytes(3).toString('hex')}`, 'auditor@fraudguard.local', 'E. Chen (Auditor)', 'Auditor', pwHash);
      ins.run(`usr_mle_${crypto.randomBytes(3).toString('hex')}`, 'ml@fraudguard.local', 'D. Mercer (ML Eng)', 'ML Engineer', pwHash);
    }

    writeAuditLog({
      actorUserId: adminId,
      actorEmail: email,
      actorRole: 'Admin',
      action: 'WORKSPACE_BOOTSTRAP_CLAIMED',
      targetType: 'users',
      targetId: adminId,
      details: { includeDemoRoles: Boolean(includeDemoRoles) },
    });

    const user = { id: adminId, email, fullName, role: 'Admin' as RoleName };
    const token = signSessionToken(user);
    setSessionCookie(req, res, token);
    res.status(201).json({ user, token });
  });

  // ── Auth Routes ─────────────────────────────────────────────────────────────
  api.post('/auth/login', rateLimit('login', 15, 60_000), (req: Request, res: Response) => {
    const { email, password } = req.body as { email?: string; password?: string };
    if (!email || !password) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }

    const user = verifyUserCredentials(email, password);
    if (!user) {
      writeAuditLog({
        actorUserId: null,
        actorEmail: email,
        actorRole: null,
        action: 'AUTH_LOGIN_FAILED',
        targetType: 'auth',
        targetId: email,
        details: {},
      });
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const token = signSessionToken(user);
    setSessionCookie(req, res, token);
    writeAuditLog({
      actorUserId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'AUTH_LOGIN_SUCCESS',
      targetType: 'auth',
      targetId: user.id,
      details: {},
    });
    res.json({ user, token });
  });

  api.post('/auth/logout', authenticateRequest, (req: AuthedRequest, res: Response) => {
    if (req.user) {
      writeAuditLog({
        actorUserId: req.user.id,
        actorEmail: req.user.email,
        actorRole: req.user.role,
        action: 'AUTH_LOGOUT',
        targetType: 'auth',
        targetId: req.user.id,
        details: {},
      });
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  api.get('/auth/me', authenticateRequest, (req: AuthedRequest, res: Response) => {
    res.json({ user: req.user });
  });

  // ── Dashboard Summary & Trends ──────────────────────────────────────────────
  api.get('/dashboard/summary', authenticateRequest, (_req: AuthedRequest, res: Response) => {
    const db = getDb();
    const totals = db
      .prepare(
        `SELECT
          COUNT(*) as totalClaims,
          SUM(CASE WHEN p.risk_band = 'High' THEN 1 ELSE 0 END) as highRiskCount,
          SUM(CASE WHEN p.risk_band = 'Medium' THEN 1 ELSE 0 END) as mediumRiskCount,
          SUM(CASE WHEN p.risk_band = 'Low' THEN 1 ELSE 0 END) as lowRiskCount,
          ROUND(SUM(c.amount), 2) as totalVolume,
          ROUND(SUM(CASE WHEN p.risk_band IN ('High','Medium') THEN p.expected_loss ELSE 0 END), 2) as expectedLossAtRisk,
          ROUND(AVG(p.risk_score), 1) as avgRiskScore
        FROM expense_claims c
        JOIN fraud_predictions p ON p.claim_id = c.id`
      )
      .get() as Record<string, number>;

    const invCounts = db
      .prepare(
        `SELECT
          SUM(CASE WHEN status IN ('open', 'in_review', 'info_requested', 'pending') THEN 1 ELSE 0 END) as activeCases,
          SUM(CASE WHEN status = 'confirmed_fraud' THEN 1 ELSE 0 END) as confirmedFraud,
          SUM(CASE WHEN status = 'false_positive' THEN 1 ELSE 0 END) as falsePositives,
          SUM(CASE WHEN status = 'closed' THEN 1 ELSE 0 END) as closedCases
        FROM investigations`
      )
      .get() as Record<string, number>;

    const byCategory = db
      .prepare(
        `SELECT
          c.category,
          COUNT(*) as claimCount,
          SUM(CASE WHEN p.risk_band = 'High' THEN 1 ELSE 0 END) as highRiskCount,
          ROUND(SUM(p.expected_loss), 2) as expectedLoss
        FROM expense_claims c
        JOIN fraud_predictions p ON p.claim_id = c.id
        GROUP BY c.category
        ORDER BY expectedLoss DESC`
      )
      .all();

    const priorityQueue = db
      .prepare(
        `SELECT
          c.id, c.claim_number, c.category, c.amount, c.submitted_at, c.description,
          e.name as employee_name, e.department as employee_department,
          v.name as vendor_name, v.is_verified as vendor_verified,
          p.risk_score, p.risk_band, p.expected_loss, p.priority_score, p.top_reasons_json,
          COALESCE(i.status, 'unassigned') as investigation_status
        FROM expense_claims c
        JOIN employees e ON e.id = c.employee_id
        JOIN vendors v ON v.id = c.vendor_id
        JOIN fraud_predictions p ON p.claim_id = c.id
        LEFT JOIN investigations i ON i.claim_id = c.id
        ORDER BY p.priority_score DESC, p.risk_score DESC
        LIMIT 8`
      )
      .all() as Array<Record<string, unknown>>;

    const evaluation = getActiveEvaluation();

    res.json({
      totals,
      investigations: invCounts,
      byCategory,
      priorityQueue: priorityQueue.map((r) => ({
        ...r,
        topReasons: JSON.parse(String(r.top_reasons_json || '[]')),
      })),
      datasetTotalClaims: evaluation.sampleCount,
      modelVersion: evaluation.modelVersion,
    });
  });

  api.get('/dashboard/trends', authenticateRequest, (_req: AuthedRequest, res: Response) => {
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT
          substr(c.submitted_at, 1, 10) as day,
          COUNT(*) as totalClaims,
          SUM(CASE WHEN p.risk_band = 'High' THEN 1 ELSE 0 END) as highRiskCount,
          SUM(CASE WHEN p.risk_band = 'Medium' THEN 1 ELSE 0 END) as mediumRiskCount,
          ROUND(SUM(c.amount), 2) as totalAmount,
          ROUND(SUM(CASE WHEN p.risk_band = 'High' THEN p.expected_loss ELSE 0 END), 2) as flaggedExposure
        FROM expense_claims c
        JOIN fraud_predictions p ON p.claim_id = c.id
        GROUP BY day
        ORDER BY day ASC`
      )
      .all();

    res.json({ trends: rows });
  });

  // ── Claims List, Detail, Upload & Scoring ───────────────────────────────────
  api.get('/claims', authenticateRequest, (req: AuthedRequest, res: Response) => {
    const db = getDb();
    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10));
    const pageSize = Math.min(100, Math.max(10, parseInt(String(req.query.pageSize || '25'), 10)));
    const band = String(req.query.band || 'ALL');
    const category = String(req.query.category || 'ALL');
    const search = String(req.query.search || '').trim();
    const sortBy = String(req.query.sort || 'priority');

    const where: string[] = [];
    const params: Array<string | number> = [];

    if (['High', 'Medium', 'Low'].includes(band)) {
      where.push('p.risk_band = ?');
      params.push(band);
    }
    if (category && category !== 'ALL') {
      where.push('c.category = ?');
      params.push(category);
    }
    if (search) {
      where.push('(c.claim_number LIKE ? OR e.name LIKE ? OR v.name LIKE ? OR c.description LIKE ?)');
      const pat = `%${search}%`;
      params.push(pat, pat, pat, pat);
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const orderSql =
      sortBy === 'risk'
        ? 'ORDER BY p.risk_score DESC, p.priority_score DESC'
        : sortBy === 'amount'
        ? 'ORDER BY c.amount DESC'
        : sortBy === 'recent'
        ? 'ORDER BY c.submitted_epoch_ms DESC'
        : 'ORDER BY p.priority_score DESC, p.risk_score DESC';

    const countRow = db
      .prepare(
        `SELECT COUNT(*) as total
         FROM expense_claims c
         JOIN employees e ON e.id = c.employee_id
         JOIN vendors v ON v.id = c.vendor_id
         JOIN fraud_predictions p ON p.claim_id = c.id
         ${whereSql}`
      )
      .get(...params) as { total: number };

    const offset = (page - 1) * pageSize;
    const rows = db
      .prepare(
        `SELECT
          c.id, c.claim_number, c.category, c.amount, c.currency, c.submitted_at, c.description, c.receipt_attached,
          e.id as employee_id, e.name as employee_name, e.department as employee_department, e.bank_account_masked as employee_bank_masked,
          v.id as vendor_id, v.name as vendor_name, v.is_verified as vendor_verified, v.bank_account_masked as vendor_bank_masked,
          (e.bank_account_hash = v.bank_account_hash) as shared_bank_matched,
          a.name as approver_name,
          p.risk_score, p.risk_band, p.uncalibrated_prob, p.expected_loss, p.priority_score,
          p.rule_score, p.duplicate_score, p.vendor_score, p.anomaly_score, p.supervised_score, p.graph_boost_score,
          p.top_reasons_json,
          COALESCE(i.status, 'unopened') as investigation_status
        FROM expense_claims c
        JOIN employees e ON e.id = c.employee_id
        JOIN vendors v ON v.id = c.vendor_id
        JOIN approvers a ON a.id = c.approver_id
        JOIN fraud_predictions p ON p.claim_id = c.id
        LEFT JOIN investigations i ON i.claim_id = c.id
        ${whereSql}
        ${orderSql}
        LIMIT ? OFFSET ?`
      )
      .all(...params, pageSize, offset) as Array<Record<string, unknown>>;

    res.json({
      total: countRow.total,
      page,
      pageSize,
      items: rows.map((r) => ({
        ...r,
        receiptAttached: Boolean(r.receipt_attached),
        vendorVerified: Boolean(r.vendor_verified),
        sharedBankMatched: Boolean(r.shared_bank_matched),
        topReasons: JSON.parse(String(r.top_reasons_json || '[]')),
      })),
    });
  });

  api.get('/claims/:id', authenticateRequest, (req: AuthedRequest, res: Response) => {
    const db = getDb();
    const id = String(req.params.id);
    const row = db
      .prepare(
        `SELECT
          c.*,
          e.name as employee_name, e.department as employee_department, e.role_title as employee_role,
          e.bank_account_masked as employee_bank_masked, e.tenure_days as employee_tenure_days,
          v.name as vendor_name, v.category as vendor_category, v.country as vendor_country,
          v.is_verified as vendor_verified, v.bank_account_masked as vendor_bank_masked,
          (e.bank_account_hash = v.bank_account_hash) as shared_bank_matched,
          a.name as approver_name, a.department as approver_department, a.approval_limit as approver_limit,
          pol.max_amount as policy_max_amount, pol.auto_approve_limit as policy_auto_limit,
          p.model_version, p.risk_score, p.risk_band, p.uncalibrated_prob, p.expected_loss, p.priority_score,
          p.rule_score, p.duplicate_score, p.vendor_score, p.anomaly_score, p.supervised_score, p.graph_boost_score,
          p.duplicate_match_id, p.duplicate_similarity, p.top_reasons_json, p.attributions_json, p.scored_at
        FROM expense_claims c
        JOIN employees e ON e.id = c.employee_id
        JOIN vendors v ON v.id = c.vendor_id
        JOIN approvers a ON a.id = c.approver_id
        JOIN expense_policies pol ON pol.id = c.policy_id
        JOIN fraud_predictions p ON p.claim_id = c.id
        WHERE c.id = ? OR c.claim_number = ?`
      )
      .get(id, id) as Record<string, unknown> | undefined;

    if (!row) {
      res.status(404).json({ error: 'Claim not found' });
      return;
    }

    const signals = db
      .prepare('SELECT signal_code FROM fraud_signals WHERE claim_id = ?')
      .all(String(row.id)) as Array<{ signal_code: string }>;

    const investigation = db
      .prepare(
        `SELECT i.*, u.full_name as updated_by_name
         FROM investigations i
         LEFT JOIN users u ON u.id = i.updated_by_user_id
         WHERE i.claim_id = ?`
      )
      .get(String(row.id));

    const feedbackHistory = db
      .prepare(
        `SELECT f.*, u.full_name as auditor_name, u.role_name as auditor_role
         FROM auditor_feedback f
         JOIN users u ON u.id = f.auditor_user_id
         WHERE f.claim_id = ?
         ORDER BY f.created_at DESC`
      )
      .all(String(row.id));

    // Recent related claims by same employee for context
    const recentEmployeeClaims = db
      .prepare(
        `SELECT c.id, c.claim_number, c.amount, c.category, c.submitted_at, c.description, p.risk_score, p.risk_band
         FROM expense_claims c
         JOIN fraud_predictions p ON p.claim_id = c.id
         WHERE c.employee_id = ? AND c.id != ?
         ORDER BY c.submitted_epoch_ms DESC
         LIMIT 6`
      )
      .all(String(row.employee_id), String(row.id));

    // Attached receipt OCR & AI-authenticity forensic report (if uploaded via photo)
    const receiptRow = db
      .prepare('SELECT * FROM receipt_analyses WHERE claim_id = ?')
      .get(String(row.id)) as Record<string, unknown> | undefined;

    let receiptAnalysis: Record<string, unknown> | null = null;
    if (receiptRow) {
      const dupMatches = db
        .prepare(
          `SELECT r.claim_id, c.claim_number, r.file_name, r.created_at
           FROM receipt_analyses r
           JOIN expense_claims c ON c.id = r.claim_id
           WHERE r.sha256_hash = ? AND r.claim_id IS NOT NULL AND r.claim_id != ?
           ORDER BY r.created_at DESC
           LIMIT 5`
        )
        .all(String(receiptRow.sha256_hash), String(row.id));

      receiptAnalysis = {
        id: receiptRow.id,
        fileName: receiptRow.file_name,
        mimeType: receiptRow.mime_type,
        byteSize: receiptRow.byte_size,
        sha256Hash: receiptRow.sha256_hash,
        authenticityAssessment: receiptRow.authenticity_assessment,
        aiGeneratedScore: receiptRow.ai_generated_score,
        tamperingScore: receiptRow.tampering_score,
        metadata: JSON.parse(String(receiptRow.image_metadata_json || '{}')),
        ocr: JSON.parse(String(receiptRow.ocr_json || '{}')),
        forensics: JSON.parse(String(receiptRow.forensic_json || '{}')),
        duplicateImageMatches: dupMatches,
        createdAt: receiptRow.created_at,
      };
    }

    res.json({
      claim: {
        ...row,
        receiptAttached: Boolean(row.receipt_attached),
        vendorVerified: Boolean(row.vendor_verified),
        sharedBankMatched: Boolean(row.shared_bank_matched),
        topReasons: JSON.parse(String(row.top_reasons_json || '[]')),
        attributions: JSON.parse(String(row.attributions_json || '[]')),
        signals: signals.map((s) => s.signal_code),
      },
      investigation: investigation || null,
      feedbackHistory,
      recentEmployeeClaims,
      receiptAnalysis,
    });
  });

  api.post(
    '/claims/analyze-receipt',
    authenticateRequest,
    rateLimit('receipt_ocr', 20, 60_000),
    async (req: AuthedRequest, res: Response) => {
      const { imageBase64, mimeType, fileName } = req.body as {
        imageBase64?: string;
        mimeType?: string;
        fileName?: string;
      };

      if (!imageBase64 || typeof imageBase64 !== 'string') {
        res.status(400).json({ error: 'Provide a base64-encoded receipt photo (JPEG, PNG, or WebP).' });
        return;
      }

      try {
        const result = await analyzeReceiptImage({
          imageBase64,
          mimeType: String(mimeType || ''),
          fileName: fileName || 'receipt-upload',
        });

        const db = getDb();
        const analysisId = `rcp_${crypto.randomBytes(6).toString('hex')}`;

        // Check whether this exact photo digest appeared on an existing saved claim
        const duplicateImageMatches = db
          .prepare(
            `SELECT r.claim_id, c.claim_number, r.file_name, r.created_at
             FROM receipt_analyses r
             JOIN expense_claims c ON c.id = r.claim_id
             WHERE r.sha256_hash = ? AND r.claim_id IS NOT NULL
             ORDER BY r.created_at DESC
             LIMIT 5`
          )
          .all(result.sha256Hash) as Array<{
          claim_id: string;
          claim_number: string;
          file_name: string;
          created_at: string;
        }>;

        if (duplicateImageMatches.length > 0) {
          result.forensics.forensicSignals.unshift({
            signal: 'Duplicate Receipt Image Fingerprint',
            severity: 'high_review',
            detail: `Exact SHA-256 image digest matches prior claim ${duplicateImageMatches[0].claim_number}.`,
          });
          if (result.forensics.authenticityAssessment === 'likely_authentic') {
            result.forensics.authenticityAssessment = 'uncertain_review';
          }
        }

        db.prepare(
          `INSERT INTO receipt_analyses (
            id, claim_id, file_name, mime_type, byte_size, sha256_hash,
            image_metadata_json, ocr_json, forensic_json,
            authenticity_assessment, ai_generated_score, tampering_score, created_by_user_id
          ) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          analysisId,
          result.fileName,
          result.mimeType,
          result.byteSize,
          result.sha256Hash,
          JSON.stringify(result.metadata),
          JSON.stringify(result.ocr),
          JSON.stringify(result.forensics),
          result.forensics.authenticityAssessment,
          result.forensics.aiGeneratedLikelihood,
          result.forensics.tamperingLikelihood,
          req.user!.id
        );

        // Best-effort vendor match so the submission form can pre-select matching vendor
        const { dataset } = getEngineState();
        const merchantLower = result.ocr.merchantName.toLowerCase();
        const matchedVendor =
          dataset.vendors.find(
            (v) =>
              merchantLower.length >= 3 &&
              (v.name.toLowerCase().includes(merchantLower) || merchantLower.includes(v.name.toLowerCase()))
          ) ?? null;

        writeAuditLog({
          actorUserId: req.user!.id,
          actorEmail: req.user!.email,
          actorRole: req.user!.role,
          action: 'RECEIPT_OCR_ANALYZED',
          targetType: 'receipt_analyses',
          targetId: analysisId,
          details: {
            sha256Prefix: result.sha256Hash.slice(0, 16),
            authenticity: result.forensics.authenticityAssessment,
            aiLikelihood: result.forensics.aiGeneratedLikelihood,
            duplicateImageMatches: duplicateImageMatches.length,
          },
        });

        res.json({
          analysisId,
          ...result,
          duplicateImageMatches,
          matchedVendorId: matchedVendor?.id || null,
        });
      } catch (err) {
        if (err instanceof ReceiptForensicsError) {
          res.status(err.status).json({ error: err.message });
          return;
        }
        res.status(500).json({ error: err instanceof Error ? err.message : 'Receipt OCR inspection failed.' });
      }
    }
  );

  api.post(
    '/claims/upload',
    authenticateRequest,
    requireRoles('Admin', 'Auditor', 'Finance Manager'),
    rateLimit('upload', 20, 60_000),
    (req: AuthedRequest, res: Response) => {
      const { claims: rawItems, csvText } = req.body as {
        claims?: Array<{
          employeeId?: string;
          vendorId?: string;
          approverId?: string;
          category?: string;
          amount?: number;
          description?: string;
          receiptAttached?: boolean;
          submittedAt?: string;
        }>;
        csvText?: string;
      };

      const { dataset } = getEngineState();
      const validCategories = new Set(dataset.policies.map((p) => p.category));
      const parsedItems: Array<{
        employeeId: string;
        vendorId: string;
        approverId: string;
        category: string;
        amount: number;
        description: string;
        receiptAttached: boolean;
        submittedAt?: string;
      }> = [];

      if (csvText && typeof csvText === 'string') {
        if (csvText.length > 1_000_000) {
          res.status(400).json({ error: 'CSV upload exceeds 1MB limit.' });
          return;
        }
        const lines = csvText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
        if (lines.length < 2 || lines.length > 201) {
          res.status(400).json({ error: 'CSV must include header + 1 to 200 rows.' });
          return;
        }
        const headers = lines[0].split(',').map((h) => h.trim().toLowerCase());
        for (let i = 1; i < lines.length; i++) {
          const cols = lines[i].split(',').map((c) => c.trim());
          const rowObj: Record<string, string> = {};
          headers.forEach((h, idx) => {
            rowObj[h] = cols[idx] || '';
          });
          const amt = Number(rowObj.amount);
          if (!Number.isFinite(amt) || amt <= 0 || amt > 100000) {
            res.status(400).json({ error: `Row ${i}: invalid amount.` });
            return;
          }
          parsedItems.push({
            employeeId: dataset.employees.some((e) => e.id === rowObj.employee_id) ? rowObj.employee_id : dataset.employees[0].id,
            vendorId: dataset.vendors.some((v) => v.id === rowObj.vendor_id) ? rowObj.vendor_id : dataset.vendors[0].id,
            approverId: dataset.approvers.some((a) => a.id === rowObj.approver_id) ? rowObj.approver_id : dataset.approvers[0].id,
            category: validCategories.has(rowObj.category) ? rowObj.category : 'Travel',
            amount: amt,
            description: (rowObj.description || 'Uploaded expense claim').slice(0, 180),
            receiptAttached: rowObj.receipt_attached !== 'false' && rowObj.receipt_attached !== '0',
            submittedAt: rowObj.submitted_at || new Date().toISOString(),
          });
        }
      } else if (Array.isArray(rawItems) && rawItems.length > 0 && rawItems.length <= 200) {
        for (const item of rawItems) {
          const amt = Number(item.amount);
          if (!Number.isFinite(amt) || amt <= 0 || amt > 100000) {
            res.status(400).json({ error: 'All uploaded claims must have positive numeric amount <= 100,000.' });
            return;
          }
          parsedItems.push({
            employeeId: dataset.employees.some((e) => e.id === item.employeeId) ? item.employeeId! : dataset.employees[0].id,
            vendorId: dataset.vendors.some((v) => v.id === item.vendorId) ? item.vendorId! : dataset.vendors[0].id,
            approverId: dataset.approvers.some((a) => a.id === item.approverId) ? item.approverId! : dataset.approvers[0].id,
            category: item.category && validCategories.has(item.category) ? item.category : 'Travel',
            amount: amt,
            description: String(item.description || 'Uploaded expense claim').slice(0, 180),
            receiptAttached: item.receiptAttached !== false,
            submittedAt: item.submittedAt,
          });
        }
      } else {
        res.status(400).json({ error: 'Provide either csvText or claims[] (1-200 rows).' });
        return;
      }

      const db = getDb();
      const modelVer = getActiveEvaluation().modelVersion;
      const inserted: Array<Record<string, unknown>> = [];

      db.exec('BEGIN TRANSACTION;');
      try {
        const insClaim = db.prepare(
          `INSERT INTO expense_claims (
            id, claim_number, employee_id, vendor_id, approver_id, policy_id,
            category, amount, currency, submitted_at, submitted_epoch_ms, description,
            receipt_attached, exact_hash, cluster_id, is_synthetic_fraud, synthetic_pattern, split
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'legitimate', 'live')`
        );
        const insPred = db.prepare(
          `INSERT INTO fraud_predictions (
            id, claim_id, model_version, risk_score, risk_band, uncalibrated_prob, expected_loss, priority_score,
            rule_score, duplicate_score, vendor_score, anomaly_score, supervised_score, graph_boost_score,
            duplicate_match_id, duplicate_similarity, top_reasons_json, attributions_json
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        const insSig = db.prepare('INSERT INTO fraud_signals (claim_id, signal_code) VALUES (?, ?)');
        const insInv = db.prepare('INSERT INTO investigations (id, claim_id, status, notes) VALUES (?, ?, ?, ?)');

        for (const item of parsedItems) {
          const { claim, prediction } = scoreLiveClaim({ ...item, commitToIndex: true });
          insClaim.run(
            claim.id, claim.claimNumber, claim.employeeId, claim.vendorId, claim.approverId, claim.policyId,
            claim.category, claim.amount, claim.currency, claim.submittedAt, claim.submittedEpochMs, claim.description,
            claim.receiptAttached ? 1 : 0, claim.exactHash, claim.clusterId
          );
          insPred.run(
            `pred_${claim.id}`, claim.id, modelVer, prediction.riskScore, prediction.riskBand,
            prediction.uncalibratedProb, prediction.expectedLoss, prediction.priorityScore,
            prediction.layers.ruleScore, prediction.layers.duplicateScore, prediction.layers.vendorScore,
            prediction.layers.anomalyScore, prediction.layers.supervisedScore, prediction.layers.graphBoostScore,
            prediction.duplicateMatchId, prediction.duplicateSimilarity,
            JSON.stringify(prediction.topReasons), JSON.stringify(prediction.attributions)
          );
          for (const sig of prediction.triggeredSignals) {
            insSig.run(claim.id, sig);
          }
          if (prediction.riskBand !== 'Low') {
            insInv.run(`inv_${claim.id}`, claim.id, 'open', 'Auto-queued from live upload');
          }
          inserted.push({ claim, prediction });
        }

        db.exec('COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }

      writeAuditLog({
        actorUserId: req.user!.id,
        actorEmail: req.user!.email,
        actorRole: req.user!.role,
        action: 'CLAIMS_BATCH_UPLOADED',
        targetType: 'expense_claims',
        targetId: `${inserted.length}_rows`,
        details: { count: inserted.length },
      });

      res.status(201).json({ uploadedCount: inserted.length, results: inserted });
    }
  );

  api.post('/predict', authenticateRequest, (req: AuthedRequest, res: Response) => {
    const { employeeId, vendorId, approverId, category, amount, description, receiptAttached, persist, receiptAnalysisId } =
      req.body as {
        employeeId?: string;
        vendorId?: string;
        approverId?: string;
        category?: string;
        amount?: number;
        description?: string;
        receiptAttached?: boolean;
        persist?: boolean;
        receiptAnalysisId?: string;
      };

    const amt = Number(amount);
    if (!Number.isFinite(amt) || amt <= 0 || amt > 100000) {
      res.status(400).json({ error: 'Amount must be a positive number <= 100,000.' });
      return;
    }

    const db = getDb();
    let receiptContext: ReceiptScoringContext | undefined;
    let verifiedReceiptId: string | null = null;

    if (receiptAnalysisId && typeof receiptAnalysisId === 'string') {
      const rcp = db
        .prepare('SELECT * FROM receipt_analyses WHERE id = ?')
        .get(receiptAnalysisId.trim()) as Record<string, unknown> | undefined;

      if (!rcp) {
        res.status(404).json({ error: 'Referenced receipt analysis was not found.' });
        return;
      }
      if (rcp.claim_id) {
        res.status(409).json({ error: 'This analyzed receipt photo is already linked to another claim.' });
        return;
      }

      const ocrParsed = JSON.parse(String(rcp.ocr_json || '{}')) as ReceiptOcrExtraction;
      const _metaParsed = JSON.parse(String(rcp.image_metadata_json || '{}')) as ReceiptBinaryMetadata;
      const _forensicParsed = JSON.parse(String(rcp.forensic_json || '{}')) as ReceiptForensicReport;
      void _metaParsed;
      void _forensicParsed;

      const priorImg = db
        .prepare(
          `SELECT c.claim_number
           FROM receipt_analyses r
           JOIN expense_claims c ON c.id = r.claim_id
           WHERE r.sha256_hash = ? AND r.claim_id IS NOT NULL
           ORDER BY r.created_at DESC
           LIMIT 1`
        )
        .get(String(rcp.sha256_hash)) as { claim_number: string } | undefined;

      verifiedReceiptId = String(rcp.id);
      receiptContext = {
        authenticityAssessment: rcp.authenticity_assessment as ReceiptScoringContext['authenticityAssessment'],
        aiGeneratedScore: Number(rcp.ai_generated_score || 0),
        tamperingScore: Number(rcp.tampering_score || 0),
        ocrTotalAmount: Number(ocrParsed.totalAmount || 0),
        mathConsistent: Boolean(ocrParsed.mathConsistent ?? true),
        isExpenseReceipt: Boolean(ocrParsed.isExpenseReceipt ?? true),
        duplicateImageClaimNumber: priorImg?.claim_number || null,
      };
    }

    const { dataset } = getEngineState();
    const t0 = performance.now();
    const { claim, prediction } = scoreLiveClaim({
      employeeId: dataset.employees.some((e) => e.id === employeeId) ? employeeId! : dataset.employees[0].id,
      vendorId: dataset.vendors.some((v) => v.id === vendorId) ? vendorId! : dataset.vendors[0].id,
      approverId: dataset.approvers.some((a) => a.id === approverId) ? approverId! : dataset.approvers[0].id,
      category: category || 'Travel',
      amount: amt,
      description: String(description || 'Submitted claim').slice(0, 180),
      receiptAttached: verifiedReceiptId ? true : receiptAttached !== false,
      commitToIndex: Boolean(persist),
      receiptContext,
    });
    const latencyMs = Math.round((performance.now() - t0) * 100) / 100;

    if (persist) {
      const modelVer = getActiveEvaluation().modelVersion;
      db.exec('BEGIN TRANSACTION;');
      try {
        db.prepare(
          `INSERT INTO expense_claims (
            id, claim_number, employee_id, vendor_id, approver_id, policy_id,
            category, amount, currency, submitted_at, submitted_epoch_ms, description,
            receipt_attached, exact_hash, cluster_id, is_synthetic_fraud, synthetic_pattern, split
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'legitimate', 'live')`
        ).run(
          claim.id, claim.claimNumber, claim.employeeId, claim.vendorId, claim.approverId, claim.policyId,
          claim.category, claim.amount, claim.currency, claim.submittedAt, claim.submittedEpochMs, claim.description,
          claim.receiptAttached ? 1 : 0, claim.exactHash, claim.clusterId
        );
        db.prepare(
          `INSERT INTO fraud_predictions (
            id, claim_id, model_version, risk_score, risk_band, uncalibrated_prob, expected_loss, priority_score,
            rule_score, duplicate_score, vendor_score, anomaly_score, supervised_score, graph_boost_score,
            duplicate_match_id, duplicate_similarity, top_reasons_json, attributions_json
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          `pred_${claim.id}`, claim.id, modelVer, prediction.riskScore, prediction.riskBand,
          prediction.uncalibratedProb, prediction.expectedLoss, prediction.priorityScore,
          prediction.layers.ruleScore, prediction.layers.duplicateScore, prediction.layers.vendorScore,
          prediction.layers.anomalyScore, prediction.layers.supervisedScore, prediction.layers.graphBoostScore,
          prediction.duplicateMatchId, prediction.duplicateSimilarity,
          JSON.stringify(prediction.topReasons), JSON.stringify(prediction.attributions)
        );
        for (const sig of prediction.triggeredSignals) {
          db.prepare('INSERT INTO fraud_signals (claim_id, signal_code) VALUES (?, ?)').run(claim.id, sig);
        }
        if (verifiedReceiptId) {
          db.prepare('UPDATE receipt_analyses SET claim_id = ? WHERE id = ?').run(claim.id, verifiedReceiptId);
        }
        if (prediction.riskBand !== 'Low') {
          db.prepare('INSERT INTO investigations (id, claim_id, status, notes) VALUES (?, ?, ?, ?)').run(
            `inv_${claim.id}`,
            claim.id,
            'open',
            verifiedReceiptId ? 'Auto-queued from photo receipt OCR & forensic scoring' : 'Auto-queued from single claim scoring'
          );
        }
        db.exec('COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }

      if (verifiedReceiptId) {
        writeAuditLog({
          actorUserId: req.user!.id,
          actorEmail: req.user!.email,
          actorRole: req.user!.role,
          action: 'CLAIM_SCORED_FROM_RECEIPT',
          targetType: 'expense_claims',
          targetId: claim.id,
          details: { receiptAnalysisId: verifiedReceiptId, riskScore: prediction.riskScore, riskBand: prediction.riskBand },
        });
      }
    }

    res.json({ claim, prediction, latencyMs });
  });

  api.post('/batch-predict', authenticateRequest, (req: AuthedRequest, res: Response) => {
    const items = (req.body?.claims ?? []) as Array<Record<string, unknown>>;
    if (!Array.isArray(items) || items.length === 0 || items.length > 500) {
      res.status(400).json({ error: 'Provide between 1 and 500 claims.' });
      return;
    }
    const { dataset } = getEngineState();
    const t0 = performance.now();
    const results = items.map((item) =>
      scoreLiveClaim({
        employeeId: String(item.employeeId || dataset.employees[0].id),
        vendorId: String(item.vendorId || dataset.vendors[0].id),
        approverId: String(item.approverId || dataset.approvers[0].id),
        category: String(item.category || 'Travel'),
        amount: Math.max(1, Number(item.amount || 100)),
        description: String(item.description || 'Batch expense'),
        receiptAttached: item.receiptAttached !== false,
        commitToIndex: false,
      })
    );
    const totalMs = Math.round((performance.now() - t0) * 100) / 100;
    res.json({ count: results.length, totalMs, results });
  });

  // ── Entities Lookup for Upload Form ─────────────────────────────────────────
  api.get('/entities/options', authenticateRequest, (_req: AuthedRequest, res: Response) => {
    const db = getDb();
    const employees = db.prepare('SELECT id, name, department FROM employees ORDER BY name ASC LIMIT 60').all();
    const vendors = db.prepare('SELECT id, name, category, is_verified FROM vendors ORDER BY name ASC LIMIT 80').all();
    const approvers = db.prepare('SELECT id, name, department FROM approvers ORDER BY name ASC').all();
    const policies = db.prepare('SELECT id, category, max_amount, auto_approve_limit FROM expense_policies').all();
    res.json({ employees, vendors, approvers, policies });
  });

  // ── Duplicates & Vendors ────────────────────────────────────────────────────
  api.get('/duplicates', authenticateRequest, (_req: AuthedRequest, res: Response) => {
    const db = getDb();
    const items = db
      .prepare(
        `SELECT
          c.id, c.claim_number, c.amount, c.category, c.submitted_at, c.description, c.exact_hash,
          e.name as employee_name, v.name as vendor_name,
          p.risk_score, p.risk_band, p.duplicate_score, p.duplicate_match_id, p.duplicate_similarity
        FROM expense_claims c
        JOIN employees e ON e.id = c.employee_id
        JOIN vendors v ON v.id = c.vendor_id
        JOIN fraud_predictions p ON p.claim_id = c.id
        WHERE p.duplicate_score >= 0.45 OR p.duplicate_match_id IS NOT NULL
        ORDER BY p.duplicate_score DESC, p.risk_score DESC
        LIMIT 80`
      )
      .all();

    res.json({ duplicates: items });
  });

  api.get('/vendors', authenticateRequest, (_req: AuthedRequest, res: Response) => {
    const db = getDb();
    const vendors = db
      .prepare(
        `SELECT
          v.id, v.name, v.category, v.country, v.is_verified, v.bank_account_masked,
          COUNT(c.id) as claim_count,
          COUNT(DISTINCT c.employee_id) as unique_employees,
          ROUND(COALESCE(SUM(c.amount), 0), 2) as total_volume,
          ROUND(COALESCE(AVG(p.risk_score), 0), 1) as avg_risk_score,
          SUM(CASE WHEN p.risk_band = 'High' THEN 1 ELSE 0 END) as high_risk_claims,
          MAX(CASE WHEN e.bank_account_hash = v.bank_account_hash THEN 1 ELSE 0 END) as has_shared_bank_match
        FROM vendors v
        LEFT JOIN expense_claims c ON c.vendor_id = v.id
        LEFT JOIN fraud_predictions p ON p.claim_id = c.id
        LEFT JOIN employees e ON e.id = c.employee_id
        GROUP BY v.id
        ORDER BY has_shared_bank_match DESC, avg_risk_score DESC, high_risk_claims DESC`
      )
      .all() as Array<Record<string, unknown>>;

    res.json({
      vendors: vendors.map((v) => ({
        ...v,
        isVerified: Boolean(v.is_verified),
        hasSharedBankMatch: Boolean(v.has_shared_bank_match),
      })),
    });
  });

  api.get('/vendors/:id', authenticateRequest, (req: AuthedRequest, res: Response) => {
    const db = getDb();
    const id = String(req.params.id);
    const vendor = db
      .prepare('SELECT id, name, category, country, is_verified, created_at_day, bank_account_masked, bank_account_hash FROM vendors WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    if (!vendor) {
      res.status(404).json({ error: 'Vendor not found' });
      return;
    }
    const matchingEmployees = db
      .prepare('SELECT id, name, department, bank_account_masked FROM employees WHERE bank_account_hash = ?')
      .all(String(vendor.bank_account_hash));

    const claims = db
      .prepare(
        `SELECT c.id, c.claim_number, c.amount, c.category, c.submitted_at, c.description,
                e.name as employee_name, p.risk_score, p.risk_band, p.expected_loss
         FROM expense_claims c
         JOIN employees e ON e.id = c.employee_id
         JOIN fraud_predictions p ON p.claim_id = c.id
         WHERE c.vendor_id = ?
         ORDER BY p.risk_score DESC
         LIMIT 50`
      )
      .all(id);

    // Strip internal hash from API response
    const { bank_account_hash: _omit, ...safeVendor } = vendor;
    res.json({
      vendor: { ...safeVendor, isVerified: Boolean(safeVendor.is_verified) },
      sharedBankEmployees: matchingEmployees,
      claims,
    });
  });

  // ── 3D Relationship Graph ───────────────────────────────────────────────────
  api.get('/graph/relationships', authenticateRequest, (req: AuthedRequest, res: Response) => {
    const db = getDb();
    const minRisk = Math.max(0, Math.min(95, Number(req.query.minRisk || 55)));
    const rows = db
      .prepare(
        `SELECT
          c.id as claim_id, c.claim_number, c.amount, c.category,
          e.id as emp_id, e.name as emp_name, e.department as emp_dept, e.bank_account_hash as emp_bank,
          v.id as vnd_id, v.name as vnd_name, v.is_verified as vnd_verified, v.bank_account_hash as vnd_bank,
          a.id as app_id, a.name as app_name,
          p.risk_score, p.risk_band
        FROM expense_claims c
        JOIN employees e ON e.id = c.employee_id
        JOIN vendors v ON v.id = c.vendor_id
        JOIN approvers a ON a.id = c.approver_id
        JOIN fraud_predictions p ON p.claim_id = c.id
        WHERE p.risk_score >= ?
        ORDER BY p.risk_score DESC
        LIMIT 120`
      )
      .all(minRisk) as Array<Record<string, unknown>>;

    const nodesMap = new Map<string, { id: string; label: string; type: 'employee' | 'vendor' | 'approver'; riskScore: number; band: string; meta: string }>();
    const links: Array<{ source: string; target: string; kind: 'submitted_to' | 'approved_by' | 'shared_bank'; riskScore: number; amount: number; claimNumber: string }> = [];
    const seenShared = new Set<string>();

    for (const r of rows) {
      const score = Number(r.risk_score);
      const band = String(r.risk_band);
      const empId = String(r.emp_id);
      const vndId = String(r.vnd_id);
      const appId = String(r.app_id);

      const upsert = (id: string, label: string, type: 'employee' | 'vendor' | 'approver', meta: string) => {
        const cur = nodesMap.get(id);
        if (!cur || score > cur.riskScore) {
          nodesMap.set(id, { id, label, type, riskScore: score, band, meta });
        }
      };

      upsert(empId, String(r.emp_name), 'employee', String(r.emp_dept));
      upsert(vndId, String(r.vnd_name), 'vendor', Boolean(r.vnd_verified) ? 'Verified Vendor' : 'Unverified Vendor');
      upsert(appId, String(r.app_name), 'approver', 'Approver');

      links.push({
        source: empId,
        target: vndId,
        kind: 'submitted_to',
        riskScore: score,
        amount: Number(r.amount),
        claimNumber: String(r.claim_number),
      });
      links.push({
        source: empId,
        target: appId,
        kind: 'approved_by',
        riskScore: score,
        amount: Number(r.amount),
        claimNumber: String(r.claim_number),
      });

      if (r.emp_bank === r.vnd_bank) {
        const key = `${empId}|${vndId}`;
        if (!seenShared.has(key)) {
          seenShared.add(key);
          links.push({
            source: empId,
            target: vndId,
            kind: 'shared_bank',
            riskScore: Math.max(score, 85),
            amount: Number(r.amount),
            claimNumber: String(r.claim_number),
          });
        }
      }
    }

    res.json({
      nodes: Array.from(nodesMap.values()),
      links,
    });
  });

  // ── Investigations & Feedback ───────────────────────────────────────────────
  api.get('/investigations', authenticateRequest, (req: AuthedRequest, res: Response) => {
    const db = getDb();
    const status = String(req.query.status || 'ALL');
    const where = status !== 'ALL' ? 'WHERE i.status = ?' : '';
    const params = status !== 'ALL' ? [status] : [];

    const items = db
      .prepare(
        `SELECT
          i.*,
          c.claim_number, c.amount, c.category, c.submitted_at, c.description,
          e.name as employee_name, v.name as vendor_name,
          p.risk_score, p.risk_band, p.expected_loss, p.priority_score, p.top_reasons_json
        FROM investigations i
        JOIN expense_claims c ON c.id = i.claim_id
        JOIN employees e ON e.id = c.employee_id
        JOIN vendors v ON v.id = c.vendor_id
        JOIN fraud_predictions p ON p.claim_id = c.id
        ${where}
        ORDER BY p.priority_score DESC, i.updated_at DESC
        LIMIT 120`
      )
      .all(...params) as Array<Record<string, unknown>>;

    res.json({
      investigations: items.map((r) => ({
        ...r,
        topReasons: JSON.parse(String(r.top_reasons_json || '[]')),
      })),
    });
  });

  api.get('/investigations/:id', authenticateRequest, (req: AuthedRequest, res: Response) => {
    const db = getDb();
    const id = String(req.params.id);
    const inv = db.prepare('SELECT * FROM investigations WHERE id = ? OR claim_id = ?').get(id, id);
    if (!inv) {
      res.status(404).json({ error: 'Investigation not found' });
      return;
    }
    res.json({ investigation: inv });
  });

  api.patch(
    '/investigations/:id',
    authenticateRequest,
    requireRoles('Admin', 'Auditor', 'Finance Manager'),
    (req: AuthedRequest, res: Response) => {
      const db = getDb();
      const claimOrInvId = String(req.params.id);
      const { status, notes } = req.body as { status?: string; notes?: string };

      const validStatuses = ['open', 'in_review', 'info_requested', 'confirmed_fraud', 'false_positive', 'pending', 'closed'];
      if (!status || !validStatuses.includes(status)) {
        res.status(400).json({ error: `Status must be one of: ${validStatuses.join(', ')}` });
        return;
      }

      // Only Auditors & Admins may finalize fraud / false-positive labels
      if (['confirmed_fraud', 'false_positive'].includes(status) && !['Admin', 'Auditor'].includes(req.user!.role)) {
        res.status(403).json({ error: 'Only Auditors or Admins can record confirmed fraud or false positive labels.' });
        return;
      }

      const claimRow = db.prepare('SELECT id FROM expense_claims WHERE id = ?').get(claimOrInvId) as { id: string } | undefined;
      let existing = db.prepare('SELECT * FROM investigations WHERE id = ? OR claim_id = ?').get(claimOrInvId, claimOrInvId) as
        | { id: string; claim_id: string; notes: string }
        | undefined;

      if (!existing && claimRow) {
        const newInvId = `inv_${claimRow.id}`;
        db.prepare('INSERT INTO investigations (id, claim_id, status, notes, updated_by_user_id) VALUES (?, ?, ?, ?, ?)').run(
          newInvId,
          claimRow.id,
          status,
          String(notes ?? ''),
          req.user!.id
        );
        existing = { id: newInvId, claim_id: claimRow.id, notes: String(notes ?? '') };
      } else if (!existing) {
        res.status(404).json({ error: 'Claim or investigation not found' });
        return;
      } else {
        db.prepare(
          `UPDATE investigations
           SET status = ?, notes = ?, updated_by_user_id = ?, updated_at = datetime('now')
           WHERE id = ?`
        ).run(status, notes !== undefined ? String(notes) : existing.notes, req.user!.id, existing.id);
      }

      // Record verified auditor feedback when an auditor resolves fraud or false positive
      if (status === 'confirmed_fraud' || status === 'false_positive') {
        const fbId = `fb_${crypto.randomBytes(6).toString('hex')}`;
        db.prepare(
          `INSERT INTO auditor_feedback (id, claim_id, auditor_user_id, verified_label, decision_status, rationale, is_verified)
           VALUES (?, ?, ?, ?, ?, ?, 1)`
        ).run(
          fbId,
          existing.claim_id,
          req.user!.id,
          status === 'confirmed_fraud' ? 1 : 0,
          status,
          String(notes || `Marked ${status} during investigation`).slice(0, 500)
        );
      }

      writeAuditLog({
        actorUserId: req.user!.id,
        actorEmail: req.user!.email,
        actorRole: req.user!.role,
        action: `INVESTIGATION_${status.toUpperCase()}`,
        targetType: 'investigation',
        targetId: existing.id,
        details: { claimId: existing.claim_id, status, notesLength: String(notes ?? '').length },
      });

      const updated = db.prepare('SELECT * FROM investigations WHERE id = ?').get(existing.id);
      res.json({ investigation: updated });
    }
  );

  api.get('/feedback', authenticateRequest, (_req: AuthedRequest, res: Response) => {
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT f.*, c.claim_number, c.amount, c.category, u.full_name as auditor_name, u.role_name as auditor_role
         FROM auditor_feedback f
         JOIN expense_claims c ON c.id = f.claim_id
         JOIN users u ON u.id = f.auditor_user_id
         ORDER BY f.created_at DESC
         LIMIT 100`
      )
      .all();
    res.json({ feedback: rows });
  });

  api.post(
    '/feedback',
    authenticateRequest,
    requireRoles('Admin', 'Auditor'),
    (req: AuthedRequest, res: Response) => {
      const db = getDb();
      const { claimId, verifiedLabel, rationale } = req.body as {
        claimId?: string;
        verifiedLabel?: number;
        rationale?: string;
      };
      if (!claimId || (verifiedLabel !== 0 && verifiedLabel !== 1)) {
        res.status(400).json({ error: 'Valid claimId and verifiedLabel (0 or 1) are required.' });
        return;
      }
      const fbId = `fb_${crypto.randomBytes(6).toString('hex')}`;
      const status = verifiedLabel === 1 ? 'confirmed_fraud' : 'false_positive';
      db.prepare(
        `INSERT INTO auditor_feedback (id, claim_id, auditor_user_id, verified_label, decision_status, rationale, is_verified)
         VALUES (?, ?, ?, ?, ?, ?, 1)`
      ).run(fbId, claimId, req.user!.id, verifiedLabel, status, String(rationale || '').slice(0, 500));

      writeAuditLog({
        actorUserId: req.user!.id,
        actorEmail: req.user!.email,
        actorRole: req.user!.role,
        action: 'AUDITOR_FEEDBACK_RECORDED',
        targetType: 'auditor_feedback',
        targetId: fbId,
        details: { claimId, verifiedLabel },
      });

      res.status(201).json({ id: fbId, status });
    }
  );

  // ── Models Metrics, Info, Retrain & Config ──────────────────────────────────
  api.get('/models/metrics', authenticateRequest, (_req: AuthedRequest, res: Response) => {
    res.json(getActiveEvaluation());
  });

  api.get('/models/info', authenticateRequest, (_req: AuthedRequest, res: Response) => {
    const db = getDb();
    const versions = db.prepare('SELECT id, version, trained_at, is_active, created_by FROM model_versions ORDER BY trained_at DESC').all();
    const { weights, thresholds } = getEngineState();
    res.json({ versions, weights, thresholds });
  });

  api.patch(
    '/models/config',
    authenticateRequest,
    requireRoles('Admin', 'ML Engineer'),
    (req: AuthedRequest, res: Response) => {
      const db = getDb();
      const { weights, thresholds } = req.body as {
        weights?: { rule: number; duplicate: number; vendor: number; anomaly: number; supervised: number };
        thresholds?: { mediumMin: number; highMin: number };
      };
      const cur = getEngineState();
      const nextWeights = weights ?? cur.weights;
      const nextThresholds = thresholds ?? cur.thresholds;

      const sum = nextWeights.rule + nextWeights.duplicate + nextWeights.vendor + nextWeights.anomaly + nextWeights.supervised;
      if (Math.abs(sum - 1) > 0.05) {
        res.status(400).json({ error: 'Fusion weights must sum to approximately 1.00.' });
        return;
      }

      db.prepare('INSERT OR REPLACE INTO app_settings (key, value_json, updated_at) VALUES (?, ?, datetime(\'now\'))').run(
        'fusion_config',
        JSON.stringify({ weights: nextWeights, thresholds: nextThresholds })
      );

      writeAuditLog({
        actorUserId: req.user!.id,
        actorEmail: req.user!.email,
        actorRole: req.user!.role,
        action: 'MODEL_WEIGHTS_UPDATED',
        targetType: 'app_settings',
        targetId: 'fusion_config',
        details: { weights: nextWeights, thresholds: nextThresholds },
      });

      res.json({ weights: nextWeights, thresholds: nextThresholds });
    }
  );

  api.post(
    '/models/retrain',
    authenticateRequest,
    requireRoles('Admin', 'ML Engineer'),
    (req: AuthedRequest, res: Response) => {
      const result = retrainFromVerifiedFeedback(req.user!.id, req.user!.email, req.user!.role);
      res.json(result);
    }
  );

  // ── Reports Export (Formula-Injection Safe CSV) ─────────────────────────────
  api.get('/reports/export', authenticateRequest, (req: AuthedRequest, res: Response) => {
    const db = getDb();
    const band = String(req.query.band || 'High');
    const rows = db
      .prepare(
        `SELECT
          c.claim_number, c.submitted_at, c.category, c.amount, c.description,
          e.name as employee_name, e.department, v.name as vendor_name,
          p.risk_score, p.risk_band, p.expected_loss, p.priority_score, p.top_reasons_json,
          COALESCE(i.status, 'unopened') as investigation_status
        FROM expense_claims c
        JOIN employees e ON e.id = c.employee_id
        JOIN vendors v ON v.id = c.vendor_id
        JOIN fraud_predictions p ON p.claim_id = c.id
        LEFT JOIN investigations i ON i.claim_id = c.id
        ${band !== 'ALL' ? 'WHERE p.risk_band = ?' : ''}
        ORDER BY p.priority_score DESC
        LIMIT 500`
      )
      .all(...(band !== 'ALL' ? [band] : [])) as Array<Record<string, unknown>>;

    const headers = [
      'Claim Number',
      'Submitted At',
      'Employee',
      'Department',
      'Vendor',
      'Category',
      'Amount USD',
      'Risk Score',
      'Risk Band',
      'Expected Loss USD',
      'Priority Score',
      'Investigation Status',
      'Top Evidence Reason',
      'Description',
    ];

    const csvLines = [headers.join(',')];
    for (const r of rows) {
      const reasons = JSON.parse(String(r.top_reasons_json || '[]')) as Array<{ summary?: string }>;
      csvLines.push(
        [
          sanitizeCsvCell(r.claim_number),
          sanitizeCsvCell(r.submitted_at),
          sanitizeCsvCell(r.employee_name),
          sanitizeCsvCell(r.department),
          sanitizeCsvCell(r.vendor_name),
          sanitizeCsvCell(r.category),
          sanitizeCsvCell(r.amount),
          sanitizeCsvCell(r.risk_score),
          sanitizeCsvCell(r.risk_band),
          sanitizeCsvCell(r.expected_loss),
          sanitizeCsvCell(r.priority_score),
          sanitizeCsvCell(r.investigation_status),
          sanitizeCsvCell(reasons[0]?.summary || ''),
          sanitizeCsvCell(r.description),
        ].join(',')
      );
    }

    writeAuditLog({
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'REPORT_CSV_EXPORTED',
      targetType: 'reports',
      targetId: band,
      details: { rows: rows.length },
    });

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="fraudguard-${band.toLowerCase()}-report.csv"`);
    res.send(csvLines.join('\n'));
  });

  // ── Audit Logs & Admin Users ────────────────────────────────────────────────
  api.get(
    '/audit-logs',
    authenticateRequest,
    requireRoles('Admin', 'Finance Manager'),
    (_req: AuthedRequest, res: Response) => {
      const db = getDb();
      const logs = db.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 150').all();
      res.json({ logs });
    }
  );

  api.get('/admin/users', authenticateRequest, requireRoles('Admin'), (_req: AuthedRequest, res: Response) => {
    const db = getDb();
    const users = db
      .prepare('SELECT id, email, full_name, role_name, is_active, created_at FROM users ORDER BY created_at ASC')
      .all();
    res.json({ users });
  });

  api.post('/admin/users', authenticateRequest, requireRoles('Admin'), (req: AuthedRequest, res: Response) => {
    const db = getDb();
    const { email, fullName, role, password } = req.body as {
      email?: string;
      fullName?: string;
      role?: RoleName;
      password?: string;
    };
    const validRoles: RoleName[] = ['Admin', 'Finance Manager', 'Auditor', 'ML Engineer'];
    if (!email || !fullName || !role || !validRoles.includes(role) || !password || password.length < 8) {
      res.status(400).json({ error: 'Provide email, fullName, valid role, and password (>= 8 chars).' });
      return;
    }

    const id = `usr_${crypto.randomBytes(6).toString('hex')}`;
    try {
      db.prepare('INSERT INTO users (id, email, full_name, role_name, password_hash) VALUES (?, ?, ?, ?, ?)').run(
        id,
        email.trim().toLowerCase(),
        fullName.trim(),
        role,
        hashPassword(password)
      );
    } catch {
      res.status(409).json({ error: 'A user with that email already exists.' });
      return;
    }

    writeAuditLog({
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'ADMIN_USER_CREATED',
      targetType: 'users',
      targetId: id,
      details: { email: email.trim().toLowerCase(), role },
    });

    res.status(201).json({ id, email: email.trim().toLowerCase(), fullName: fullName.trim(), role });
  });

  api.patch('/admin/users/:id', authenticateRequest, requireRoles('Admin'), (req: AuthedRequest, res: Response) => {
    const db = getDb();
    const targetId = String(req.params.id);
    const { role, isActive } = req.body as { role?: RoleName; isActive?: boolean };
    if (role) {
      db.prepare('UPDATE users SET role_name = ?, updated_at = datetime(\'now\') WHERE id = ?').run(role, targetId);
    }
    if (typeof isActive === 'boolean') {
      db.prepare('UPDATE users SET is_active = ?, updated_at = datetime(\'now\') WHERE id = ?').run(isActive ? 1 : 0, targetId);
    }
    writeAuditLog({
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'ADMIN_USER_UPDATED',
      targetType: 'users',
      targetId,
      details: { role, isActive },
    });
    res.json({ ok: true });
  });

  app.use('/api/v1', api);
  return app;
}
