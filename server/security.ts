import crypto from 'node:crypto';

export interface ServerSecrets {
  sessionSecret: string;
  fieldEncryptionKey: string;
  bankHashKey: string;
  strictMode: boolean;
}

let cachedSecrets: ServerSecrets | null = null;

/**
 * Loads required secrets strictly from environment variables.
 * In strict mode (STRICT_ENV_SECRETS=true), refuses to start if any are missing.
 * In local preview mode before .env is configured, generates ephemeral in-memory keys
 * using crypto.randomBytes(32) (never hardcoded literals).
 */
export function loadServerSecrets(): ServerSecrets {
  if (cachedSecrets) return cachedSecrets;

  const strictMode = process.env.STRICT_ENV_SECRETS === 'true';
  const missing: string[] = [];

  const envSession = process.env.SESSION_SECRET?.trim();
  const envField = process.env.FIELD_ENCRYPTION_KEY?.trim();
  const envBank = process.env.BANK_HASH_KEY?.trim();

  if (!envSession) missing.push('SESSION_SECRET');
  if (!envField) missing.push('FIELD_ENCRYPTION_KEY');
  if (!envBank) missing.push('BANK_HASH_KEY');

  if (strictMode && missing.length > 0) {
    throw new Error(`Missing required environment secret(s): ${missing.join(', ')}`);
  }

  cachedSecrets = {
    sessionSecret: envSession || crypto.randomBytes(32).toString('hex'),
    fieldEncryptionKey: envField || crypto.randomBytes(32).toString('hex'),
    bankHashKey: envBank || crypto.randomBytes(32).toString('hex'),
    strictMode,
  };
  return cachedSecrets;
}

/**
 * Password hashing using Node built-in scrypt with per-user 16-byte random salt
 * and constant-time comparison.
 */
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hexKey] = parts;
  const expected = Buffer.from(hexKey, 'hex');
  const actual = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

/**
 * Neutralizes spreadsheet formula injection on CSV/TSV exports.
 */
export function sanitizeCsvCell(value: unknown): string {
  const raw = String(value ?? '');
  const trimmed = raw.replace(/\r?\n/g, ' ');
  const needsPrefix = /^[=+\-@\t\r]/.test(trimmed);
  const safe = needsPrefix ? `'${trimmed}` : trimmed;
  if (safe.includes(',') || safe.includes('"')) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}
