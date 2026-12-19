import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { RoleName } from '../ml/types.ts';
import { getDb, writeAuditLog } from './db.ts';
import { hashPassword, loadServerSecrets, verifyPassword } from './security.ts';

export interface SessionUser {
  id: string;
  email: string;
  fullName: string;
  role: RoleName;
}

export interface AuthedRequest extends Request {
  user?: SessionUser;
}

const SESSION_COOKIE_NAME = 'fg_session';
const SESSION_TTL_MS = 4 * 60 * 60 * 1000; // 4 hours

export function signSessionToken(user: SessionUser): string {
  const secrets = loadServerSecrets();
  const payload = {
    uid: user.id,
    email: user.email,
    name: user.fullName,
    role: user.role,
    exp: Date.now() + SESSION_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secrets.sessionSecret).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string): SessionUser | null {
  try {
    const secrets = loadServerSecrets();
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [encoded, sig] = parts;
    const expectedSig = crypto.createHmac('sha256', secrets.sessionSecret).update(encoded).digest('base64url');
    const bufA = Buffer.from(sig);
    const bufB = Buffer.from(expectedSig);
    if (bufA.length !== bufB.length || !crypto.timingSafeEqual(bufA, bufB)) return null;

    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as {
      uid: string;
      email: string;
      name: string;
      role: RoleName;
      exp: number;
    };
    if (!payload.exp || payload.exp < Date.now()) return null;

    // Verify user is still active in DB
    const db = getDb();
    const row = db
      .prepare('SELECT id, email, full_name, role_name, is_active FROM users WHERE id = ?')
      .get(payload.uid) as { id: string; email: string; full_name: string; role_name: RoleName; is_active: number } | undefined;
    if (!row || row.is_active !== 1) return null;

    return {
      id: row.id,
      email: row.email,
      fullName: row.full_name,
      role: row.role_name,
    };
  } catch {
    return null;
  }
}

export function parseCookie(req: Request, name: string): string | null {
  const header = req.headers.cookie;
  if (!header) return null;
  const pairs = header.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const k = pair.slice(0, idx).trim();
    if (k === name) return decodeURIComponent(pair.slice(idx + 1).trim());
  }
  return null;
}

export function setSessionCookie(req: Request, res: Response, token: string): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const attrs = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
  ];
  if (isHttps) {
    attrs.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
}

export function clearSessionCookie(req: Request, res: Response): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const attrs = [`${SESSION_COOKIE_NAME}=`, 'Path=/', 'HttpOnly', 'Max-Age=0'];
  if (isHttps) {
    attrs.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
}

/**
 * Seeds users ONLY when ADMIN_BOOTSTRAP_PASSWORD is explicitly provided in environment variables.
 * Never hardcodes fallback passwords in code.
 */
export function seedUsersFromEnvIfConfigured(): void {
  const adminPw = process.env.ADMIN_BOOTSTRAP_PASSWORD?.trim();
  if (!adminPw) return;

  const db = getDb();
  const financePw = process.env.DEMO_FINANCE_PASSWORD?.trim() || adminPw;
  const auditorPw = process.env.DEMO_AUDITOR_PASSWORD?.trim() || adminPw;
  const mlPw = process.env.DEMO_ML_PASSWORD?.trim() || adminPw;

  const seeds: Array<{ id: string; email: string; name: string; role: RoleName; pw: string }> = [
    { id: 'usr_admin', email: 'admin@fraudguard.local', name: 'A. Vance (Admin)', role: 'Admin', pw: adminPw },
    { id: 'usr_finance', email: 'finance@fraudguard.local', name: 'R. Kapoor (Finance)', role: 'Finance Manager', pw: financePw },
    { id: 'usr_auditor', email: 'auditor@fraudguard.local', name: 'E. Chen (Auditor)', role: 'Auditor', pw: auditorPw },
    { id: 'usr_ml', email: 'ml@fraudguard.local', name: 'D. Mercer (ML Eng)', role: 'ML Engineer', pw: mlPw },
  ];

  const upsert = db.prepare(
    `INSERT INTO users (id, email, full_name, role_name, password_hash, must_change_password)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       password_hash = excluded.password_hash,
       updated_at = datetime('now')`
  );
  for (const s of seeds) {
    upsert.run(s.id, s.email, s.name, s.role, hashPassword(s.pw), s.role === 'Admin' ? 1 : 0);
  }
}

export function authenticateRequest(req: AuthedRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  let token: string | null = null;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.slice(7).trim();
  } else {
    token = parseCookie(req, SESSION_COOKIE_NAME);
  }

  if (!token) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  // CSRF defense for cookie-authenticated state-changing requests
  if (!authHeader && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase())) {
    const xrw = req.headers['x-requested-with'];
    if (xrw !== 'XMLHttpRequest' && xrw !== 'FraudGuardSPA') {
      res.status(403).json({ error: 'Missing CSRF header' });
      return;
    }
  }

  const user = verifySessionToken(token);
  if (!user) {
    res.status(401).json({ error: 'Invalid or expired session' });
    return;
  }

  req.user = user;
  next();
}

export function requireRoles(...allowedRoles: RoleName[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (!allowedRoles.includes(req.user.role)) {
      writeAuditLog({
        actorUserId: req.user.id,
        actorEmail: req.user.email,
        actorRole: req.user.role,
        action: 'RBAC_ACCESS_DENIED',
        targetType: 'route',
        targetId: req.originalUrl,
        details: { requiredRoles: allowedRoles },
      });
      res.status(403).json({ error: `Role ${req.user.role} is not authorized for this action.` });
      return;
    }
    next();
  };
}

export function verifyUserCredentials(email: string, password: string): SessionUser | null {
  const db = getDb();
  const row = db
    .prepare('SELECT id, email, full_name, role_name, password_hash, is_active FROM users WHERE LOWER(email) = LOWER(?)')
    .get(email.trim()) as
    | { id: string; email: string; full_name: string; role_name: RoleName; password_hash: string; is_active: number }
    | undefined;
  if (!row || row.is_active !== 1) return null;
  if (!verifyPassword(password, row.password_hash)) return null;
  return {
    id: row.id,
    email: row.email,
    fullName: row.full_name,
    role: row.role_name,
  };
}

/**
 * Simple in-memory sliding-window rate limiter for login and upload routes.
 */
const rateBuckets = new Map<string, number[]>();

export function rateLimit(keyPrefix: string, maxRequests: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const key = `${keyPrefix}:${ip}`;
    const now = Date.now();
    const arr = (rateBuckets.get(key) ?? []).filter((t) => now - t < windowMs);
    if (arr.length >= maxRequests) {
      res.status(429).json({ error: 'Too many requests. Please try again shortly.' });
      return;
    }
    arr.push(now);
    rateBuckets.set(key, arr);
    next();
  };
}
