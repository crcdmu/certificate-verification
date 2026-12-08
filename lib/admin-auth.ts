import crypto from 'node:crypto';

export const ADMIN_COOKIE_NAME = 'crpc_admin_session';
export const ADMIN_SESSION_TTL_MS = 30 * 60 * 1000; // 30 minutes
export const ADMIN_SESSION_TTL_SECONDS = 30 * 60;

export interface AdminSessionPayload {
  role: 'admin';
  iat: number;
  exp: number;
  nonce: string;
}

export type SessionCheckResult =
  | {
      valid: true;
      iat: number;
      exp: number;
      remainingMs: number;
    }
  | {
      valid: false;
      reason: 'missing' | 'malformed' | 'invalid_signature' | 'expired';
    };

function sha256Digest(value: string): Buffer {
  return crypto.createHash('sha256').update(value, 'utf8').digest();
}

export function getConfiguredAdminPassword(override?: string): string | null {
  const configured = override ?? process.env.ADMIN_PASSWORD;
  return configured && configured.length > 0 ? configured : null;
}

export function verifyAdminPassword(candidate: unknown, configuredPassword?: string): boolean {
  const expected = getConfiguredAdminPassword(configuredPassword);
  if (!expected || typeof candidate !== 'string' || candidate.length === 0) {
    return false;
  }
  const candidateDigest = sha256Digest(candidate);
  const expectedDigest = sha256Digest(expected);
  return crypto.timingSafeEqual(candidateDigest, expectedDigest);
}

export function getAdminSessionSecret(override?: string): string | null {
  const secret =
    override ||
    process.env.ADMIN_SESSION_SECRET ||
    process.env.SECRET_SALT ||
    process.env.SECRET_KEY ||
    '';
  return secret.length >= 16 ? secret : null;
}

function signPayload(encodedPayload: string, secret: string): string {
  return crypto
    .createHmac('sha256', `crpc-admin-v1:${secret}`)
    .update(encodedPayload, 'utf8')
    .digest('base64url');
}

export function createAdminSessionToken(
  secret: string,
  nowMs: number = Date.now()
): { token: string; expiresAt: number } {
  const expiresAt = nowMs + ADMIN_SESSION_TTL_MS;
  const payload: AdminSessionPayload = {
    role: 'admin',
    iat: nowMs,
    exp: expiresAt,
    nonce: crypto.randomBytes(8).toString('hex'),
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = signPayload(encodedPayload, secret);
  return {
    token: `${encodedPayload}.${signature}`,
    expiresAt,
  };
}

export function verifyAdminSessionToken(
  token: string | undefined | null,
  secret: string | null | undefined,
  nowMs: number = Date.now()
): SessionCheckResult {
  if (!token || typeof token !== 'string' || !secret) {
    return { valid: false, reason: 'missing' };
  }

  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { valid: false, reason: 'malformed' };
  }

  const [encodedPayload, providedSignature] = parts;
  const expectedSignature = signPayload(encodedPayload, secret);
  const providedBuf = Buffer.from(providedSignature, 'utf8');
  const expectedBuf = Buffer.from(expectedSignature, 'utf8');

  if (
    providedBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(providedBuf, expectedBuf)
  ) {
    return { valid: false, reason: 'invalid_signature' };
  }

  let parsed: Partial<AdminSessionPayload>;
  try {
    parsed = JSON.parse(
      Buffer.from(encodedPayload, 'base64url').toString('utf8')
    ) as Partial<AdminSessionPayload>;
  } catch {
    return { valid: false, reason: 'malformed' };
  }

  if (
    parsed.role !== 'admin' ||
    typeof parsed.iat !== 'number' ||
    typeof parsed.exp !== 'number' ||
    !Number.isFinite(parsed.iat) ||
    !Number.isFinite(parsed.exp) ||
    parsed.exp - parsed.iat !== ADMIN_SESSION_TTL_MS
  ) {
    return { valid: false, reason: 'malformed' };
  }

  if (nowMs >= parsed.exp) {
    return { valid: false, reason: 'expired' };
  }

  return {
    valid: true,
    iat: parsed.iat,
    exp: parsed.exp,
    remainingMs: parsed.exp - nowMs,
  };
}
