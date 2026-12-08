import { cookies } from 'next/headers';
import { NextRequest, NextResponse } from 'next/server';
import {
  ADMIN_COOKIE_NAME,
  ADMIN_SESSION_TTL_MS,
  ADMIN_SESSION_TTL_SECONDS,
  createAdminSessionToken,
  getAdminSessionSecret,
  getConfiguredAdminPassword,
  verifyAdminPassword,
} from '@/lib/admin-auth';
import {
  extractClientIp,
  getCorsHeaders,
  NO_CACHE_HEADERS,
} from '@/lib/server-verification';
import {
  evaluateMemoryRateLimit,
  type MemoryRateLimitEntry,
} from '@/lib/state-machines/rate-limit';
import { getSupabase } from '@/lib/supabase';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_LOGIN_ATTEMPTS = 10;
const LOGIN_WINDOW_SECS = 60;
const inMemoryLoginLimits = new Map<string, MemoryRateLimitEntry>();

async function checkLoginRateLimit(clientIp: string): Promise<boolean> {
  const supabase = getSupabase();
  if (supabase) {
    try {
      const { data, error } = await supabase.rpc('increment_rate_limit', {
        client_ip: `admin:${clientIp}`,
        max_reqs: MAX_LOGIN_ATTEMPTS,
        window_seconds: LOGIN_WINDOW_SECS,
      });
      if (!error && data) {
        return Boolean((data as { allowed?: boolean }).allowed);
      }
    } catch {
      // Fall through to in-memory limiter
    }
  }

  const now = Date.now();
  if (inMemoryLoginLimits.size > 1000) {
    const windowMs = LOGIN_WINDOW_SECS * 1000;
    for (const [ip, entry] of inMemoryLoginLimits.entries()) {
      if (now - entry.windowStart > windowMs) {
        inMemoryLoginLimits.delete(ip);
      }
    }
  }

  const result = evaluateMemoryRateLimit(
    inMemoryLoginLimits.get(clientIp),
    now,
    MAX_LOGIN_ATTEMPTS,
    LOGIN_WINDOW_SECS * 1000
  );
  inMemoryLoginLimits.set(clientIp, result.entry);
  return result.allowed;
}

export async function OPTIONS(request: NextRequest) {
  const cors = getCorsHeaders(request.headers.get('origin'));
  const headers = { ...NO_CACHE_HEADERS, ...cors.headers };
  if (!cors.allowed) {
    return NextResponse.json(
      { success: false, message: 'Forbidden: Untrusted Origin.' },
      { status: 403, headers }
    );
  }
  return new NextResponse(null, { status: 204, headers });
}

export async function POST(request: NextRequest) {
  const cors = getCorsHeaders(request.headers.get('origin'));
  const headers = { ...NO_CACHE_HEADERS, ...cors.headers };

  if (!cors.allowed) {
    return NextResponse.json(
      { success: false, message: 'Forbidden: Untrusted Origin.' },
      { status: 403, headers }
    );
  }

  const clientIp = extractClientIp(request.headers);
  const allowed = await checkLoginRateLimit(clientIp);
  if (!allowed) {
    return NextResponse.json(
      { success: false, message: 'Too many login attempts. Please wait a minute and try again.' },
      { status: 429, headers: { ...headers, 'Retry-After': '60' } }
    );
  }

  const sessionSecret = getAdminSessionSecret();
  if (!sessionSecret) {
    return NextResponse.json(
      { success: false, message: 'Server session secret is not configured.' },
      { status: 500, headers }
    );
  }

  if (!getConfiguredAdminPassword()) {
    return NextResponse.json(
      { success: false, message: 'Admin password is not configured on the server.' },
      { status: 500, headers }
    );
  }

  let password: unknown;
  try {
    const body = (await request.json()) as { password?: unknown };
    password = body?.password;
  } catch {
    return NextResponse.json(
      { success: false, message: 'Invalid login payload.' },
      { status: 400, headers }
    );
  }

  if (!verifyAdminPassword(password)) {
    return NextResponse.json(
      { success: false, message: 'Incorrect admin password.' },
      { status: 401, headers }
    );
  }

  const { token, expiresAt } = createAdminSessionToken(sessionSecret);
  const cookieStore = await cookies();
  cookieStore.set({
    name: ADMIN_COOKIE_NAME,
    value: token,
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: ADMIN_SESSION_TTL_SECONDS,
    expires: new Date(expiresAt),
  });

  return NextResponse.json(
    {
      success: true,
      expiresAt,
      ttlMs: ADMIN_SESSION_TTL_MS,
    },
    { status: 200, headers }
  );
}
