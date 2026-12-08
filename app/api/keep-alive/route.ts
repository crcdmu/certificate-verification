import { NextRequest, NextResponse } from 'next/server';
import { NO_CACHE_HEADERS, verifyBearerToken } from '@/lib/server-verification';
import { getSupabase } from '@/lib/supabase';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  // Verify the request is from Vercel Cron (not a random visitor)
  if (!verifyBearerToken(request.headers.get('authorization'), process.env.CRON_SECRET)) {
    return NextResponse.json(
      { error: 'Unauthorized' },
      { status: 401, headers: NO_CACHE_HEADERS }
    );
  }

  const supabase = getSupabase();
  if (!supabase) {
    return NextResponse.json(
      { success: false, message: 'Database credentials unconfigured.' },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }

  try {
    const { error: pingError } = await supabase.rpc('ping');
    if (pingError) throw pingError;

    return NextResponse.json(
      {
        success: true,
        message: 'Database pinged successfully.',
        timestamp: new Date().toISOString(),
      },
      { status: 200, headers: NO_CACHE_HEADERS }
    );
  } catch (err) {
    console.error('Keep-alive ping failed:', err);
    return NextResponse.json(
      { success: false, message: 'Ping failed.' },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}

async function methodNotAllowed() {
  return NextResponse.json(
    { error: 'Method Not Allowed' },
    { status: 405, headers: NO_CACHE_HEADERS }
  );
}

export const POST = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
