import { cookies } from 'next/headers';
import { NextRequest, NextResponse } from 'next/server';
import { ADMIN_COOKIE_NAME } from '@/lib/admin-auth';
import { getCorsHeaders, NO_CACHE_HEADERS } from '@/lib/server-verification';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  const cors = getCorsHeaders(request.headers.get('origin'));
  const headers = { ...NO_CACHE_HEADERS, ...cors.headers };

  if (!cors.allowed) {
    return NextResponse.json(
      { success: false, message: 'Forbidden: Untrusted Origin.' },
      { status: 403, headers }
    );
  }

  const cookieStore = await cookies();
  cookieStore.delete(ADMIN_COOKIE_NAME);

  return NextResponse.json({ success: true }, { status: 200, headers });
}
