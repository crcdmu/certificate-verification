import crypto from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { compactCertificateUrl } from './qr/certificate.ts';
import { toSVG } from './qr/svg.ts';
import { getSupabase } from './supabase.ts';
import {
  resolveRedirectQrUrl,
  validateCertificateId,
  type VerifyApiResponse,
} from './verification.ts';

const MAX_REQUESTS = 10;
const WINDOW_SECS = 60;

export function getAllowedOrigins(): string[] {
  return (
    process.env.ALLOWED_ORIGINS ||
    'https://verification-dmu.vercel.app,http://localhost:3000,http://127.0.0.1:3000'
  )
    .split(',')
    .map((o) => o.trim().replace(/\/$/, '').toLowerCase());
}

export function getCorsHeaders(origin: string | null): {
  allowed: boolean;
  headers: Record<string, string>;
} {
  if (!origin) {
    return { allowed: true, headers: {} };
  }
  const normalized = origin.replace(/\/$/, '').toLowerCase();
  if (!getAllowedOrigins().includes(normalized)) {
    return { allowed: false, headers: {} };
  }
  return {
    allowed: true,
    headers: {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Max-Age': '86400',
    },
  };
}

export const NO_CACHE_HEADERS: Record<string, string> = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  Pragma: 'no-cache',
  Expires: '0',
};

export async function generateHash(certificateId: string, secret: string): Promise<string> {
  return new Promise((resolve, reject) => {
    crypto.pbkdf2(certificateId, secret, 100000, 32, 'sha256', (err, derivedKey) => {
      if (err) return reject(err);
      resolve(derivedKey.toString('hex'));
    });
  });
}

export function extractClientIp(headers: Headers): string {
  const rawIp =
    headers.get('x-vercel-forwarded-for')?.split(',')[0].trim() ||
    headers.get('x-real-ip') ||
    (headers.get('x-forwarded-for')
      ? headers.get('x-forwarded-for')!.split(',')[0].trim()
      : null) ||
    '127.0.0.1';

  return /^[a-fA-F0-9:.]+$/.test(rawIp) && rawIp.length <= 45 ? rawIp : '127.0.0.1';
}

export function verifyBearerToken(header: string | null, secret: string | undefined): boolean {
  if (!secret || !header) return false;
  const expected = Buffer.from(`Bearer ${secret}`, 'utf8');
  const actual = Buffer.from(header, 'utf8');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

export interface VerifyDeps {
  supabase?: Pick<SupabaseClient, 'rpc'>;
  secret?: string;
  fetch?: typeof fetch;
}

export async function handleVerifyRequest(
  req: {
    headers: Headers;
    rawBody?: string | unknown;
  },
  deps: VerifyDeps = {}
): Promise<{ status: number; headers: Record<string, string>; body: VerifyApiResponse }> {
  const cors = getCorsHeaders(req.headers.get('origin'));
  const baseHeaders: Record<string, string> = {
    ...NO_CACHE_HEADERS,
    ...cors.headers,
  };

  if (!cors.allowed) {
    return {
      status: 403,
      headers: baseHeaders,
      body: { success: false, message: 'Forbidden: Untrusted Origin.' },
    };
  }

  const effectiveSecret = deps.secret || process.env.SECRET_SALT || process.env.SECRET_KEY;
  if (!effectiveSecret || effectiveSecret.length < 32) {
    console.error('SECRET_KEY missing or too short');
    return {
      status: 500,
      headers: baseHeaders,
      body: { success: false, message: 'Service temporarily unavailable.' },
    };
  }

  const supabase = deps.supabase || getSupabase();
  if (!supabase) {
    console.error('Supabase credentials missing');
    return {
      status: 500,
      headers: baseHeaders,
      body: { success: false, message: 'Database service configuration error.' },
    };
  }

  const clientIp = extractClientIp(req.headers);

  // Rate Limiting (Using Supabase RPC Function)
  const { data: limitData, error: limitError } = await supabase.rpc('increment_rate_limit', {
    client_ip: clientIp,
    max_reqs: MAX_REQUESTS,
    window_seconds: WINDOW_SECS,
  });

  if (limitError) {
    console.error('Supabase RPC Error:', limitError);
    return {
      status: 500,
      headers: baseHeaders,
      body: { success: false, message: 'Internal Server Error during verification.' },
    };
  }

  if (!limitData || !(limitData as { allowed?: boolean }).allowed) {
    return {
      status: 429,
      headers: { ...baseHeaders, 'Retry-After': '60' },
      body: { success: false, message: 'Too many requests. Please try again later.' },
    };
  }

  let parsedBody: Record<string, unknown>;
  try {
    if (req.rawBody === undefined || req.rawBody === null || req.rawBody === '') {
      throw new Error('Empty body');
    }
    const candidate = typeof req.rawBody === 'string' ? JSON.parse(req.rawBody) : req.rawBody;
    if (typeof candidate !== 'object' || candidate === null || Array.isArray(candidate)) {
      throw new Error('Invalid body');
    }
    parsedBody = candidate as Record<string, unknown>;
  } catch {
    return {
      status: 400,
      headers: baseHeaders,
      body: { success: false, message: 'Invalid request body.' },
    };
  }

  const { certificateId } = parsedBody;
  let validation = validateCertificateId(certificateId);

  // If initial regex validation failed, check if certificateId is an allowlisted QR link / redirect URL
  if (!validation.valid && typeof certificateId === 'string' && /^https?:\/\//i.test(certificateId.trim())) {
    const resolvedId = await resolveRedirectQrUrl(certificateId.trim(), deps.fetch);
    if (resolvedId) {
      validation = validateCertificateId(resolvedId);
    }
  }

  if (!validation.valid) {
    return {
      status: 400,
      headers: baseHeaders,
      body: { success: false, message: validation.message },
    };
  }

  let candidateHash: string;
  try {
    candidateHash = await generateHash(validation.cleanId, effectiveSecret);
  } catch (err) {
    console.error('Hash generation error:', err);
    return {
      status: 500,
      headers: baseHeaders,
      body: { success: false, message: 'Verification error.' },
    };
  }

  const { data: rpcRows, error: rpcError } = await supabase.rpc('get_certificate_by_hash', {
    p_hash: candidateHash,
  });

  if (rpcError) {
    console.error('Supabase lookup RPC error:', rpcError);
    return {
      status: 500,
      headers: baseHeaders,
      body: { success: false, message: 'Verification service unavailable.' },
    };
  }

  const rows = rpcRows as Array<{
    name: string;
    programme: string;
    term?: string | null;
    issued_on: string;
    status: string;
  }> | null;
  const row = rows && rows.length > 0 ? rows[0] : null;

  if (!row) {
    return {
      status: 404,
      headers: baseHeaders,
      body: { success: false, message: 'Record not found.' },
    };
  }

  const studentData = {
    name: row.name,
    programme: row.programme,
    ...(row.term ? { term: row.term } : {}),
    issuedOn: row.issued_on,
    status: row.status,
  };

  let qrSvg: string | null = null;
  try {
    qrSvg = toSVG(compactCertificateUrl(validation.cleanId), {
      level: 'L',
      margin: 1,
      dark: '#853e3e',
      light: '#ffffff',
      title: `Verification QR code for ${validation.cleanId}`,
    });
  } catch (qrErr) {
    const msg = qrErr instanceof Error ? qrErr.message : String(qrErr);
    console.warn('[QR Generator] Error generating QR SVG:', msg);
  }

  return {
    status: 200,
    headers: baseHeaders,
    body: {
      success: true,
      data: studentData,
      cleanId: validation.cleanId,
      qrSvg,
    },
  };
}
