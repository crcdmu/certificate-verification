import { NextRequest, NextResponse } from 'next/server';
import {
  getCorsHeaders,
  handleVerifyRequest,
  NO_CACHE_HEADERS,
} from '@/lib/server-verification';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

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
  let rawBody: string | undefined;
  try {
    rawBody = await request.text();
  } catch {
    rawBody = undefined;
  }

  const result = await handleVerifyRequest({
    headers: request.headers,
    rawBody,
  });

  return NextResponse.json(result.body, {
    status: result.status,
    headers: result.headers,
  });
}

async function methodNotAllowed(request: NextRequest) {
  const cors = getCorsHeaders(request.headers.get('origin'));
  const headers = { ...NO_CACHE_HEADERS, ...cors.headers };

  if (!cors.allowed) {
    return NextResponse.json(
      { success: false, message: 'Forbidden: Untrusted Origin.' },
      { status: 403, headers }
    );
  }

  return NextResponse.json(
    { success: false, message: 'Method Not Allowed.' },
    { status: 405, headers }
  );
}

export const GET = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
