import { cookies } from 'next/headers';
import { NextRequest, NextResponse } from 'next/server';
import {
  ADMIN_COOKIE_NAME,
  getAdminSessionSecret,
  verifyAdminSessionToken,
} from '@/lib/admin-auth';
import { getCorsHeaders, NO_CACHE_HEADERS } from '@/lib/server-verification';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const cors = getCorsHeaders(request.headers.get('origin'));
  const headers = { ...NO_CACHE_HEADERS, ...cors.headers };

  if (!cors.allowed) {
    return NextResponse.json(
      { authenticated: false, message: 'Forbidden: Untrusted Origin.' },
      { status: 403, headers }
    );
  }

  const cookieStore = await cookies();
  const token = cookieStore.get(ADMIN_COOKIE_NAME)?.value;
  const check = verifyAdminSessionToken(token, getAdminSessionSecret());

  if (!check.valid) {
    if (token) {
      cookieStore.delete(ADMIN_COOKIE_NAME);
    }
    return NextResponse.json(
      {
        authenticated: false,
        expired: check.reason === 'expired',
        reason: check.reason,
      },
      { status: 401, headers }
    );
  }

  return NextResponse.json(
    {
      authenticated: true,
      expiresAt: check.exp,
      remainingMs: check.remainingMs,
    },
    { status: 200, headers }
  );
}
