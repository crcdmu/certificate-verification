import { verifyAdminSessionToken } from './admin-auth.ts';
import { buildCertificateQrSvg } from './qr/certificate.ts';
import {
  generateHash,
  getCorsHeaders,
  NO_CACHE_HEADERS,
} from './server-verification.ts';
import { getSupabaseAdmin } from './supabase.ts';
import { validateCertificateId } from './verification.ts';

export interface AdminCertificateRecord {
  id: string;
  certId: string | null;
  name: string;
  programme: string;
  term: string;
  issuedOn: string;
  status: string;
  notes: string;
  qrSvg: string | null;
  updatedAt: string | null;
}

export type CertificateHistoryAction = 'created' | 'updated' | 'deleted';

export interface CertificateHistoryChange {
  field: string;
  label: string;
  from?: string;
  to: string;
}

export interface CertificateHistorySnapshot {
  certId: string | null;
  name: string;
  programme: string;
  term: string;
  issuedOn: string;
  status: string;
  notes: string;
}

export interface CertificateHistoryEntry {
  id: number;
  certificateId: string;
  certId: string | null;
  action: CertificateHistoryAction;
  changes: CertificateHistoryChange[];
  snapshot: CertificateHistorySnapshot;
  createdAt: string;
}

interface RawHistoryRow {
  id: number;
  certificate_id: string;
  cert_id?: string | null;
  action: CertificateHistoryAction;
  changes?: CertificateHistoryChange[] | null;
  snapshot?: Partial<CertificateHistorySnapshot> | null;
  created_at: string;
}

interface RawCertificateRow {
  id: string;
  cert_id?: string | null;
  name: string;
  programme: string;
  term?: string | null;
  issued_on: string;
  status: string;
  notes?: string | null;
  qr_svg?: string | null;
  updated_at?: string | null;
}

interface SupabaseErrorLike {
  code?: string;
  message?: string;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AdminSupabaseClient = { from: (table: string) => any };

export interface AdminCertDeps {
  supabaseAdmin?: AdminSupabaseClient | null;
  hashSecret?: string;
  sessionSecret?: string | null;
  nowMs?: number;
}

export interface AdminApiResult<T = Record<string, unknown>> {
  status: number;
  headers: Record<string, string>;
  body: T;
}

const HASH_ID_REGEX = /^[a-f0-9]{64}$/i;
const FULL_SELECT_COLS = 'id, cert_id, name, programme, term, issued_on, status, notes, qr_svg, updated_at';
const PRE_QR_SELECT_COLS = 'id, cert_id, name, programme, term, issued_on, status, notes, updated_at';
const LEGACY_SELECT_COLS = 'id, name, programme, issued_on, status';

function mapRow(row: RawCertificateRow): AdminCertificateRecord {
  return {
    id: row.id,
    certId: row.cert_id ?? null,
    name: row.name ?? '',
    programme: row.programme ?? '',
    term: row.term ?? '',
    issuedOn: row.issued_on ?? '',
    status: row.status ?? 'Valid',
    notes: row.notes ?? '',
    qrSvg: row.qr_svg ?? null,
    updatedAt: row.updated_at ?? null,
  };
}

function isMissingSchemaColumnError(err: SupabaseErrorLike | null | undefined): boolean {
  if (!err) return false;
  if (err.code === '42703' || err.code === 'PGRST204') return true;
  const msg = err.message || '';
  return /column .* does not exist|could not find the .* column/i.test(msg);
}

function isMissingHistoryTableError(err: SupabaseErrorLike | null | undefined): boolean {
  if (!err) return false;
  if (err.code === '42P01' || err.code === 'PGRST205') return true;
  const msg = err.message || '';
  return /relation .*certificate_history.* does not exist|could not find the table .*certificate_history/i.test(msg);
}

function toHistorySnapshot(rec: AdminCertificateRecord): CertificateHistorySnapshot {
  return {
    certId: rec.certId,
    name: rec.name,
    programme: rec.programme,
    term: rec.term,
    issuedOn: rec.issuedOn,
    status: rec.status,
    notes: rec.notes,
  };
}

function buildCreateChanges(rec: AdminCertificateRecord): CertificateHistoryChange[] {
  const changes: CertificateHistoryChange[] = [];
  if (rec.certId) changes.push({ field: 'certId', label: 'Certificate ID', to: rec.certId });
  changes.push({ field: 'name', label: 'Candidate Name', to: rec.name });
  changes.push({ field: 'programme', label: 'Programme', to: rec.programme });
  if (rec.term) changes.push({ field: 'term', label: 'Term', to: rec.term });
  changes.push({ field: 'issuedOn', label: 'Issued Date', to: rec.issuedOn });
  changes.push({ field: 'status', label: 'Status', to: rec.status });
  if (rec.notes) changes.push({ field: 'notes', label: 'Notes', to: rec.notes });
  return changes;
}

function buildUpdateChanges(
  prev: AdminCertificateRecord,
  next: AdminCertificateRecord
): CertificateHistoryChange[] {
  const changes: CertificateHistoryChange[] = [];
  if ((next.certId ?? '') !== (prev.certId ?? '')) {
    changes.push({
      field: 'certId',
      label: 'Certificate ID',
      from: prev.certId || 'Not stored',
      to: next.certId || '—',
    });
  }
  if (next.name !== prev.name) {
    changes.push({ field: 'name', label: 'Candidate Name', from: prev.name, to: next.name });
  }
  if (next.programme !== prev.programme) {
    changes.push({ field: 'programme', label: 'Programme', from: prev.programme, to: next.programme });
  }
  if (next.term !== prev.term) {
    changes.push({ field: 'term', label: 'Term', from: prev.term || '—', to: next.term || '—' });
  }
  if (next.issuedOn !== prev.issuedOn) {
    changes.push({ field: 'issuedOn', label: 'Issued Date', from: prev.issuedOn, to: next.issuedOn });
  }
  if (next.status !== prev.status) {
    changes.push({ field: 'status', label: 'Status', from: prev.status, to: next.status });
  }
  if (next.notes !== prev.notes) {
    changes.push({ field: 'notes', label: 'Notes', from: prev.notes || '—', to: next.notes || '—' });
  }
  return changes;
}

function buildDeleteChanges(rec: AdminCertificateRecord): CertificateHistoryChange[] {
  const changes: CertificateHistoryChange[] = [];
  if (rec.certId) changes.push({ field: 'certId', label: 'Certificate ID', to: rec.certId });
  changes.push({ field: 'name', label: 'Candidate Name', to: rec.name });
  changes.push({ field: 'programme', label: 'Programme', to: rec.programme });
  changes.push({ field: 'status', label: 'Status', to: rec.status });
  return changes;
}

async function fetchCertificateByHash(
  supabaseAdmin: AdminSupabaseClient,
  hash: string
): Promise<{
  record: AdminCertificateRecord | null;
  schemaNeedsMigration: boolean;
  error: SupabaseErrorLike | null;
}> {
  let schemaNeedsMigration = false;
  let { data, error } = await supabaseAdmin
    .from('certificates')
    .select(FULL_SELECT_COLS)
    .eq('id', hash)
    .maybeSingle();

  if (error && isMissingSchemaColumnError(error as SupabaseErrorLike)) {
    schemaNeedsMigration = true;
    ({ data, error } = await supabaseAdmin
      .from('certificates')
      .select(PRE_QR_SELECT_COLS)
      .eq('id', hash)
      .maybeSingle());

    if (error && isMissingSchemaColumnError(error as SupabaseErrorLike)) {
      ({ data, error } = await supabaseAdmin
        .from('certificates')
        .select(LEGACY_SELECT_COLS)
        .eq('id', hash)
        .maybeSingle());
    }
  }

  if (error) {
    return { record: null, schemaNeedsMigration, error: error as SupabaseErrorLike };
  }

  return {
    record: data ? mapRow(data as RawCertificateRow) : null,
    schemaNeedsMigration,
    error: null,
  };
}

async function recordCertificateHistory(
  supabaseAdmin: AdminSupabaseClient,
  entry: {
    certificateId: string;
    certId: string | null;
    action: CertificateHistoryAction;
    changes: CertificateHistoryChange[];
    snapshot: CertificateHistorySnapshot;
    createdAt: string;
  }
): Promise<{ ok: boolean; missingTable: boolean }> {
  const { error } = await supabaseAdmin.from('certificate_history').insert({
    certificate_id: entry.certificateId,
    cert_id: entry.certId,
    action: entry.action,
    changes: entry.changes,
    snapshot: entry.snapshot,
    created_at: entry.createdAt,
  });

  if (error) {
    const err = error as SupabaseErrorLike;
    if (isMissingHistoryTableError(err)) {
      return { ok: false, missingTable: true };
    }
    console.warn('[Admin History] Failed to record edit history:', err.message);
    return { ok: false, missingTable: false };
  }

  return { ok: true, missingTable: false };
}

export function validateConfirmation(confirmation: unknown): boolean {
  return typeof confirmation === 'string' && confirmation.trim().toLowerCase() === 'confirm';
}

function cleanText(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

function validateCertificateFields(
  body: Record<string, unknown>,
  requireCertId: boolean
):
  | {
      valid: true;
      cleanCertId: string | null;
      name: string;
      programme: string;
      term: string;
      issuedOn: string;
      status: string;
      notes: string;
    }
  | { valid: false; message: string } {
  let cleanCertId: string | null = null;
  if (requireCertId || (typeof body.certId === 'string' && body.certId.trim().length > 0)) {
    const idCheck = validateCertificateId(body.certId);
    if (!idCheck.valid) {
      return { valid: false, message: idCheck.message };
    }
    cleanCertId = idCheck.cleanId;
  }

  const name = cleanText(body.name, 200);
  if (!name) {
    return { valid: false, message: 'Candidate name is required.' };
  }

  const programme = cleanText(body.programme, 250);
  if (!programme) {
    return { valid: false, message: 'Programme is required.' };
  }

  const term = cleanText(body.term, 120);
  const issuedOn = cleanText(body.issuedOn, 100);
  if (!issuedOn) {
    return { valid: false, message: 'Issued date is required.' };
  }

  const status = cleanText(body.status, 60);
  if (!status) {
    return { valid: false, message: 'Status is required.' };
  }

  const notes = cleanText(body.notes, 500);

  return {
    valid: true,
    cleanCertId,
    name,
    programme,
    term,
    issuedOn,
    status,
    notes,
  };
}

function parseJsonObject(rawBody: string | unknown): Record<string, unknown> | null {
  try {
    if (rawBody === undefined || rawBody === null || rawBody === '') return null;
    const parsed = typeof rawBody === 'string' ? JSON.parse(rawBody) : rawBody;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

function checkAdminPreconditions(
  headers: Headers,
  sessionToken: string | undefined | null,
  deps: AdminCertDeps
):
  | {
      ok: true;
      baseHeaders: Record<string, string>;
      hashSecret: string;
      supabaseAdmin: AdminSupabaseClient;
    }
  | { ok: false; result: AdminApiResult } {
  const cors = getCorsHeaders(headers.get('origin'));
  const baseHeaders: Record<string, string> = {
    ...NO_CACHE_HEADERS,
    ...cors.headers,
  };

  if (!cors.allowed) {
    return {
      ok: false,
      result: {
        status: 403,
        headers: baseHeaders,
        body: { success: false, message: 'Forbidden: Untrusted Origin.' },
      },
    };
  }

  const sessionSecret =
    deps.sessionSecret !== undefined
      ? deps.sessionSecret
      : process.env.ADMIN_SESSION_SECRET || process.env.SECRET_SALT || process.env.SECRET_KEY || null;

  const sessionCheck = verifyAdminSessionToken(sessionToken, sessionSecret, deps.nowMs);
  if (!sessionCheck.valid) {
    return {
      ok: false,
      result: {
        status: 401,
        headers: baseHeaders,
        body: {
          success: false,
          expired: sessionCheck.reason === 'expired',
          message:
            sessionCheck.reason === 'expired'
              ? 'Admin session expired (30-minute limit). Please sign in again.'
              : 'Unauthorized. Admin sign-in required.',
        },
      },
    };
  }

  const hashSecret = deps.hashSecret || process.env.SECRET_SALT || process.env.SECRET_KEY || '';
  if (!hashSecret || hashSecret.length < 32) {
    return {
      ok: false,
      result: {
        status: 500,
        headers: baseHeaders,
        body: { success: false, message: 'Server cryptographic salt is not configured.' },
      },
    };
  }

  const supabaseAdmin =
    deps.supabaseAdmin !== undefined ? deps.supabaseAdmin : getSupabaseAdmin();
  if (!supabaseAdmin) {
    return {
      ok: false,
      result: {
        status: 503,
        headers: baseHeaders,
        body: {
          success: false,
          serviceRoleConfigured: false,
          message:
            'SUPABASE_SERVICE_ROLE_KEY is not configured on the server. Add it to enable reading and editing database records.',
        },
      },
    };
  }

  return { ok: true, baseHeaders, hashSecret, supabaseAdmin };
}

export async function handleAdminListCertificates(
  req: { headers: Headers; sessionToken?: string | null; lookupCertId?: string | null },
  deps: AdminCertDeps = {}
): Promise<AdminApiResult> {
  const pre = checkAdminPreconditions(req.headers, req.sessionToken, deps);
  if (!pre.ok) return pre.result;

  const { baseHeaders, hashSecret, supabaseAdmin } = pre;

  if (req.lookupCertId && req.lookupCertId.trim()) {
    const idCheck = validateCertificateId(req.lookupCertId);
    if (!idCheck.valid) {
      return {
        status: 400,
        headers: baseHeaders,
        body: { success: false, message: idCheck.message },
      };
    }

    const hash = await generateHash(idCheck.cleanId, hashSecret);
    let schemaNeedsMigration = false;
    let { data, error } = await supabaseAdmin
      .from('certificates')
      .select(FULL_SELECT_COLS)
      .eq('id', hash)
      .maybeSingle();

    if (error && isMissingSchemaColumnError(error as SupabaseErrorLike)) {
      schemaNeedsMigration = true;
      ({ data, error } = await supabaseAdmin
        .from('certificates')
        .select(PRE_QR_SELECT_COLS)
        .eq('id', hash)
        .maybeSingle());

      if (error && isMissingSchemaColumnError(error as SupabaseErrorLike)) {
        ({ data, error } = await supabaseAdmin
          .from('certificates')
          .select(LEGACY_SELECT_COLS)
          .eq('id', hash)
          .maybeSingle());
      }
    }

    if (error) {
      return {
        status: 500,
        headers: baseHeaders,
        body: { success: false, message: `Database lookup failed: ${error.message}` },
      };
    }

    if (!data) {
      return {
        status: 404,
        headers: baseHeaders,
        body: { success: false, message: `No certificate record found for ${idCheck.cleanId}.` },
      };
    }

    const mapped = mapRow(data as RawCertificateRow);
    if (!mapped.certId) {
      mapped.certId = idCheck.cleanId;
    }

    return {
      status: 200,
      headers: baseHeaders,
      body: {
        success: true,
        serviceRoleConfigured: true,
        schemaNeedsMigration,
        certificate: mapped,
      },
    };
  }

  let schemaNeedsMigration = false;
  let { data, error } = await supabaseAdmin
    .from('certificates')
    .select(FULL_SELECT_COLS)
    .order('updated_at', { ascending: false });

  if (error && isMissingSchemaColumnError(error as SupabaseErrorLike)) {
    schemaNeedsMigration = true;
    ({ data, error } = await supabaseAdmin
      .from('certificates')
      .select(PRE_QR_SELECT_COLS)
      .order('updated_at', { ascending: false }));

    if (error && isMissingSchemaColumnError(error as SupabaseErrorLike)) {
      ({ data, error } = await supabaseAdmin
        .from('certificates')
        .select(LEGACY_SELECT_COLS)
        .order('name', { ascending: true }));
    }
  }

  if (error) {
    return {
      status: 500,
      headers: baseHeaders,
      body: { success: false, message: `Could not fetch certificates: ${error.message}` },
    };
  }

  const rows = ((data as RawCertificateRow[] | null) || []).map(mapRow);
  return {
    status: 200,
    headers: baseHeaders,
    body: {
      success: true,
      serviceRoleConfigured: true,
      schemaNeedsMigration,
      certificates: rows,
    },
  };
}

export async function handleAdminCreateCertificate(
  req: { headers: Headers; sessionToken?: string | null; rawBody?: string | unknown },
  deps: AdminCertDeps = {}
): Promise<AdminApiResult> {
  const pre = checkAdminPreconditions(req.headers, req.sessionToken, deps);
  if (!pre.ok) return pre.result;

  const { baseHeaders, hashSecret, supabaseAdmin } = pre;
  const body = parseJsonObject(req.rawBody);
  if (!body) {
    return {
      status: 400,
      headers: baseHeaders,
      body: { success: false, message: 'Invalid JSON request body.' },
    };
  }

  if (!validateConfirmation(body.confirmation)) {
    return {
      status: 400,
      headers: baseHeaders,
      body: {
        success: false,
        message: 'Confirmation required: type "confirm" to create this certificate.',
      },
    };
  }

  const fields = validateCertificateFields(body, true);
  if (!fields.valid || !fields.cleanCertId) {
    return {
      status: 400,
      headers: baseHeaders,
      body: { success: false, message: fields.valid ? 'Certificate ID is required.' : fields.message },
    };
  }

  const hash = await generateHash(fields.cleanCertId, hashSecret);

  const { data: existing, error: existingErr } = await supabaseAdmin
    .from('certificates')
    .select('id')
    .eq('id', hash)
    .maybeSingle();

  if (existingErr) {
    return {
      status: 500,
      headers: baseHeaders,
      body: { success: false, message: `Database error: ${existingErr.message}` },
    };
  }

  if (existing) {
    return {
      status: 409,
      headers: baseHeaders,
      body: {
        success: false,
        message: `Certificate ID ${fields.cleanCertId} already exists in the ledger.`,
      },
    };
  }

  const nowIso = new Date(deps.nowMs ?? Date.now()).toISOString();
  const generatedQrSvg = buildCertificateQrSvg(fields.cleanCertId);
  let schemaNeedsMigration = false;

  const baseInsertPayload = {
    id: hash,
    cert_id: fields.cleanCertId,
    name: fields.name,
    programme: fields.programme,
    term: fields.term,
    issued_on: fields.issuedOn,
    status: fields.status,
    notes: fields.notes,
    updated_at: nowIso,
  };

  let { data: inserted, error: insertError } = await supabaseAdmin
    .from('certificates')
    .insert({ ...baseInsertPayload, qr_svg: generatedQrSvg })
    .select(FULL_SELECT_COLS)
    .single();

  if (insertError && isMissingSchemaColumnError(insertError as SupabaseErrorLike)) {
    schemaNeedsMigration = true;
    ({ data: inserted, error: insertError } = await supabaseAdmin
      .from('certificates')
      .insert(baseInsertPayload)
      .select(PRE_QR_SELECT_COLS)
      .single());

    if (insertError && isMissingSchemaColumnError(insertError as SupabaseErrorLike)) {
      if (fields.term || fields.notes) {
        return {
          status: 400,
          headers: baseHeaders,
          schemaNeedsMigration: true,
          body: {
            success: false,
            schemaNeedsMigration: true,
            message:
              'Database columns "term", "cert_id", "notes", or "qr_svg" are missing. Run the updated schema.sql migration in Supabase SQL Editor first.',
          },
        } as AdminApiResult;
      }

      ({ data: inserted, error: insertError } = await supabaseAdmin
        .from('certificates')
        .insert({
          id: hash,
          name: fields.name,
          programme: fields.programme,
          issued_on: fields.issuedOn,
          status: fields.status,
        })
        .select(LEGACY_SELECT_COLS)
        .single());
    }
  }

  if (insertError || !inserted) {
    return {
      status: 500,
      headers: baseHeaders,
      body: {
        success: false,
        message: `Failed to create certificate: ${insertError?.message || 'Unknown error'}`,
      },
    };
  }

  const record = mapRow(inserted as RawCertificateRow);
  if (!record.certId) {
    record.certId = fields.cleanCertId;
  }
  if (!record.qrSvg) {
    record.qrSvg = generatedQrSvg;
  }

  const historyRes = await recordCertificateHistory(supabaseAdmin, {
    certificateId: record.id,
    certId: record.certId,
    action: 'created',
    changes: buildCreateChanges(record),
    snapshot: toHistorySnapshot(record),
    createdAt: nowIso,
  });
  if (historyRes.missingTable) {
    schemaNeedsMigration = true;
  }

  return {
    status: 201,
    headers: baseHeaders,
    body: {
      success: true,
      schemaNeedsMigration,
      certificate: record,
      message: `Certificate ${fields.cleanCertId} created.`,
    },
  };
}

export async function handleAdminUpdateCertificate(
  req: { headers: Headers; sessionToken?: string | null; rawBody?: string | unknown },
  deps: AdminCertDeps = {}
): Promise<AdminApiResult> {
  const pre = checkAdminPreconditions(req.headers, req.sessionToken, deps);
  if (!pre.ok) return pre.result;

  const { baseHeaders, hashSecret, supabaseAdmin } = pre;
  const body = parseJsonObject(req.rawBody);
  if (!body) {
    return {
      status: 400,
      headers: baseHeaders,
      body: { success: false, message: 'Invalid JSON request body.' },
    };
  }

  if (!validateConfirmation(body.confirmation)) {
    return {
      status: 400,
      headers: baseHeaders,
      body: {
        success: false,
        message: 'Confirmation required: type "confirm" to save changes.',
      },
    };
  }

  let targetHash = typeof body.id === 'string' ? body.id.trim().toLowerCase() : '';
  if (!targetHash && typeof body.certId === 'string' && body.certId.trim()) {
    const idCheck = validateCertificateId(body.certId);
    if (!idCheck.valid) {
      return {
        status: 400,
        headers: baseHeaders,
        body: { success: false, message: idCheck.message },
      };
    }
    targetHash = await generateHash(idCheck.cleanId, hashSecret);
  }

  if (!HASH_ID_REGEX.test(targetHash)) {
    return {
      status: 400,
      headers: baseHeaders,
      body: { success: false, message: 'Valid certificate record hash or Certificate ID is required.' },
    };
  }

  const fields = validateCertificateFields(body, false);
  if (!fields.valid) {
    return {
      status: 400,
      headers: baseHeaders,
      body: { success: false, message: fields.message },
    };
  }

  // If admin also supplied a plaintext certId for a legacy row, verify it hashes to the same primary key!
  if (fields.cleanCertId) {
    const expectedHash = await generateHash(fields.cleanCertId, hashSecret);
    if (expectedHash !== targetHash) {
      return {
        status: 400,
        headers: baseHeaders,
        body: {
          success: false,
          message:
            'The provided Certificate ID does not match this record hash. Create a new record to issue a different Certificate ID.',
        },
      };
    }
  }

  const existingLookup = await fetchCertificateByHash(supabaseAdmin, targetHash);
  if (existingLookup.error) {
    return {
      status: 500,
      headers: baseHeaders,
      body: { success: false, message: `Failed to fetch certificate: ${existingLookup.error.message}` },
    };
  }
  if (!existingLookup.record) {
    return {
      status: 404,
      headers: baseHeaders,
      body: { success: false, message: 'Certificate record not found.' },
    };
  }

  const nowIso = new Date(deps.nowMs ?? Date.now()).toISOString();
  const generatedQrSvg = fields.cleanCertId ? buildCertificateQrSvg(fields.cleanCertId) : null;
  let schemaNeedsMigration = existingLookup.schemaNeedsMigration;

  const preQrUpdatePayload: Record<string, unknown> = {
    name: fields.name,
    programme: fields.programme,
    term: fields.term,
    issued_on: fields.issuedOn,
    status: fields.status,
    notes: fields.notes,
    updated_at: nowIso,
  };
  if (fields.cleanCertId) {
    preQrUpdatePayload.cert_id = fields.cleanCertId;
  }

  const fullUpdatePayload: Record<string, unknown> = generatedQrSvg
    ? { ...preQrUpdatePayload, qr_svg: generatedQrSvg }
    : preQrUpdatePayload;

  let { data: updated, error: updateError } = await supabaseAdmin
    .from('certificates')
    .update(fullUpdatePayload)
    .eq('id', targetHash)
    .select(FULL_SELECT_COLS)
    .maybeSingle();

  if (updateError && isMissingSchemaColumnError(updateError as SupabaseErrorLike)) {
    schemaNeedsMigration = true;
    ({ data: updated, error: updateError } = await supabaseAdmin
      .from('certificates')
      .update(preQrUpdatePayload)
      .eq('id', targetHash)
      .select(PRE_QR_SELECT_COLS)
      .maybeSingle());

    if (updateError && isMissingSchemaColumnError(updateError as SupabaseErrorLike)) {
      if (fields.term || fields.notes) {
        return {
          status: 400,
          headers: baseHeaders,
          body: {
            success: false,
            schemaNeedsMigration: true,
            message:
              'Database columns "term", "cert_id", "notes", or "qr_svg" are missing. Run the updated schema.sql migration in Supabase SQL Editor first.',
          },
        };
      }

      ({ data: updated, error: updateError } = await supabaseAdmin
        .from('certificates')
        .update({
          name: fields.name,
          programme: fields.programme,
          issued_on: fields.issuedOn,
          status: fields.status,
        })
        .eq('id', targetHash)
        .select(LEGACY_SELECT_COLS)
        .maybeSingle());
    }
  }

  if (updateError) {
    return {
      status: 500,
      headers: baseHeaders,
      body: { success: false, message: `Failed to update certificate: ${updateError.message}` },
    };
  }

  if (!updated) {
    return {
      status: 404,
      headers: baseHeaders,
      body: { success: false, message: 'Certificate record not found.' },
    };
  }

  const record = mapRow(updated as RawCertificateRow);
  if (!record.certId && fields.cleanCertId) {
    record.certId = fields.cleanCertId;
  }
  if (!record.qrSvg && generatedQrSvg) {
    record.qrSvg = generatedQrSvg;
  }

  const diffChanges = buildUpdateChanges(existingLookup.record, record);
  const historyRes = await recordCertificateHistory(supabaseAdmin, {
    certificateId: record.id,
    certId: record.certId ?? existingLookup.record.certId,
    action: 'updated',
    changes: diffChanges,
    snapshot: toHistorySnapshot(record),
    createdAt: nowIso,
  });
  if (historyRes.missingTable) {
    schemaNeedsMigration = true;
  }

  return {
    status: 200,
    headers: baseHeaders,
    body: {
      success: true,
      schemaNeedsMigration,
      certificate: record,
      message: 'Certificate changes saved.',
    },
  };
}

export async function handleAdminDeleteCertificate(
  req: { headers: Headers; sessionToken?: string | null; rawBody?: string | unknown },
  deps: AdminCertDeps = {}
): Promise<AdminApiResult> {
  const pre = checkAdminPreconditions(req.headers, req.sessionToken, deps);
  if (!pre.ok) return pre.result;

  const { baseHeaders, hashSecret, supabaseAdmin } = pre;
  const body = parseJsonObject(req.rawBody);
  if (!body) {
    return {
      status: 400,
      headers: baseHeaders,
      body: { success: false, message: 'Invalid JSON request body.' },
    };
  }

  if (!validateConfirmation(body.confirmation)) {
    return {
      status: 400,
      headers: baseHeaders,
      body: {
        success: false,
        message: 'Confirmation required: type "confirm" to delete this certificate.',
      },
    };
  }

  let targetHash = typeof body.id === 'string' ? body.id.trim().toLowerCase() : '';
  if (!targetHash && typeof body.certId === 'string' && body.certId.trim()) {
    const idCheck = validateCertificateId(body.certId);
    if (!idCheck.valid) {
      return {
        status: 400,
        headers: baseHeaders,
        body: { success: false, message: idCheck.message },
      };
    }
    targetHash = await generateHash(idCheck.cleanId, hashSecret);
  }

  if (!HASH_ID_REGEX.test(targetHash)) {
    return {
      status: 400,
      headers: baseHeaders,
      body: { success: false, message: 'Valid certificate record hash is required.' },
    };
  }

  const existingLookup = await fetchCertificateByHash(supabaseAdmin, targetHash);
  if (existingLookup.error) {
    return {
      status: 500,
      headers: baseHeaders,
      body: { success: false, message: `Failed to fetch certificate: ${existingLookup.error.message}` },
    };
  }
  if (!existingLookup.record) {
    return {
      status: 404,
      headers: baseHeaders,
      body: { success: false, message: 'Certificate record not found.' },
    };
  }

  const { data: deleted, error: deleteError } = await supabaseAdmin
    .from('certificates')
    .delete()
    .eq('id', targetHash)
    .select('id');

  if (deleteError) {
    return {
      status: 500,
      headers: baseHeaders,
      body: { success: false, message: `Failed to delete certificate: ${deleteError.message}` },
    };
  }

  if (!deleted || (Array.isArray(deleted) && deleted.length === 0)) {
    return {
      status: 404,
      headers: baseHeaders,
      body: { success: false, message: 'Certificate record not found.' },
    };
  }

  const nowIso = new Date(deps.nowMs ?? Date.now()).toISOString();
  const historyRes = await recordCertificateHistory(supabaseAdmin, {
    certificateId: targetHash,
    certId: existingLookup.record.certId,
    action: 'deleted',
    changes: buildDeleteChanges(existingLookup.record),
    snapshot: toHistorySnapshot(existingLookup.record),
    createdAt: nowIso,
  });

  return {
    status: 200,
    headers: baseHeaders,
    body: {
      success: true,
      schemaNeedsMigration: existingLookup.schemaNeedsMigration || historyRes.missingTable,
      deletedId: targetHash,
      message: 'Certificate deleted.',
    },
  };
}

export async function handleAdminListHistory(
  req: { headers: Headers; sessionToken?: string | null; certificateId?: string | null; limit?: number },
  deps: AdminCertDeps = {}
): Promise<AdminApiResult> {
  const pre = checkAdminPreconditions(req.headers, req.sessionToken, deps);
  if (!pre.ok) return pre.result;

  const { baseHeaders, supabaseAdmin } = pre;
  const maxRows = Math.min(200, Math.max(1, Number(req.limit) || 100));
  const filterCertId = typeof req.certificateId === 'string' ? req.certificateId.trim().toLowerCase() : '';
  if (filterCertId && !HASH_ID_REGEX.test(filterCertId)) {
    return {
      status: 400,
      headers: baseHeaders,
      body: { success: false, message: 'Invalid certificate hash filter.' },
    };
  }

  let query = supabaseAdmin
    .from('certificate_history')
    .select('id, certificate_id, cert_id, action, changes, snapshot, created_at')
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(maxRows);

  if (filterCertId) {
    query = query.eq('certificate_id', filterCertId);
  }

  const { data, error } = await query;

  if (error) {
    const err = error as SupabaseErrorLike;
    if (isMissingHistoryTableError(err)) {
      return {
        status: 200,
        headers: baseHeaders,
        body: {
          success: true,
          historyAvailable: false,
          schemaNeedsMigration: true,
          history: [],
        },
      };
    }
    return {
      status: 500,
      headers: baseHeaders,
      body: { success: false, message: `Could not fetch edit history: ${err.message}` },
    };
  }

  const history: CertificateHistoryEntry[] = ((data as RawHistoryRow[] | null) || []).map((row) => ({
    id: row.id,
    certificateId: row.certificate_id,
    certId: row.cert_id ?? null,
    action: row.action,
    changes: Array.isArray(row.changes) ? row.changes : [],
    snapshot: {
      certId: row.snapshot?.certId ?? row.cert_id ?? null,
      name: row.snapshot?.name ?? '',
      programme: row.snapshot?.programme ?? '',
      term: row.snapshot?.term ?? '',
      issuedOn: row.snapshot?.issuedOn ?? '',
      status: row.snapshot?.status ?? '',
      notes: row.snapshot?.notes ?? '',
    },
    createdAt: row.created_at,
  }));

  return {
    status: 200,
    headers: baseHeaders,
    body: {
      success: true,
      historyAvailable: true,
      schemaNeedsMigration: false,
      history,
    },
  };
}
