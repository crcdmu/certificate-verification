import { cookies } from 'next/headers';
import { NextRequest, NextResponse } from 'next/server';
import { ADMIN_COOKIE_NAME } from '@/lib/admin-auth';
import {
  handleAdminCreateCertificate,
  handleAdminDeleteCertificate,
  handleAdminListCertificates,
  handleAdminListHistory,
  handleAdminUpdateCertificate,
} from '@/lib/admin-certificates';
import { getCorsHeaders, NO_CACHE_HEADERS } from '@/lib/server-verification';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function getSessionToken() {
  const cookieStore = await cookies();
  return cookieStore.get(ADMIN_COOKIE_NAME)?.value;
}

async function clearCookieIfUnauthorized(status: number) {
  if (status === 401) {
    const cookieStore = await cookies();
    cookieStore.delete(ADMIN_COOKIE_NAME);
  }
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
  return new NextResponse(null, {
    status: 204,
    headers: {
      ...headers,
      'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    },
  });
}

export async function GET(request: NextRequest) {
  const sessionToken = await getSessionToken();
  const historyFlag = request.nextUrl.searchParams.get('history');
  const historyFor = request.nextUrl.searchParams.get('certificateId');

  const result =
    historyFlag === '1'
      ? await handleAdminListHistory({
          headers: request.headers,
          sessionToken,
          certificateId: historyFor,
        })
      : await handleAdminListCertificates({
          headers: request.headers,
          sessionToken,
          lookupCertId: request.nextUrl.searchParams.get('certId'),
        });

  await clearCookieIfUnauthorized(result.status);
  return NextResponse.json(result.body, {
    status: result.status,
    headers: result.headers,
  });
}

export async function POST(request: NextRequest) {
  const sessionToken = await getSessionToken();
  let rawBody: string | undefined;
  try {
    rawBody = await request.text();
  } catch {
    rawBody = undefined;
  }

  const result = await handleAdminCreateCertificate({
    headers: request.headers,
    sessionToken,
    rawBody,
  });
  await clearCookieIfUnauthorized(result.status);
  return NextResponse.json(result.body, {
    status: result.status,
    headers: result.headers,
  });
}

export async function PATCH(request: NextRequest) {
  const sessionToken = await getSessionToken();
  let rawBody: string | undefined;
  try {
    rawBody = await request.text();
  } catch {
    rawBody = undefined;
  }

  const result = await handleAdminUpdateCertificate({
    headers: request.headers,
    sessionToken,
    rawBody,
  });
  await clearCookieIfUnauthorized(result.status);
  return NextResponse.json(result.body, {
    status: result.status,
    headers: result.headers,
  });
}

export async function DELETE(request: NextRequest) {
  const sessionToken = await getSessionToken();
  let rawBody: string | undefined;
  try {
    rawBody = await request.text();
  } catch {
    rawBody = undefined;
  }

  const result = await handleAdminDeleteCertificate({
    headers: request.headers,
    sessionToken,
    rawBody,
  });
  await clearCookieIfUnauthorized(result.status);
  return NextResponse.json(result.body, {
    status: result.status,
    headers: result.headers,
  });
}
