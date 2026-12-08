import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ADMIN_SESSION_TTL_MS,
  createAdminSessionToken,
  verifyAdminPassword,
  verifyAdminSessionToken,
} from '../lib/admin-auth.ts';
import {
  handleAdminCreateCertificate,
  handleAdminDeleteCertificate,
  handleAdminListCertificates,
  handleAdminListHistory,
  handleAdminUpdateCertificate,
  validateConfirmation,
  type AdminSupabaseClient,
  type CertificateHistoryEntry,
} from '../lib/admin-certificates.ts';
import { generateHash } from '../lib/server-verification.ts';
import { CERT_ID_REGEX, generateRandomCertificateId } from '../lib/verification.ts';

const TEST_HASH_SECRET = 'TEST-SECRET-KEY-FOR-UNIT-TESTS-ONLY-32CHARS';
const TEST_SESSION_SECRET = 'TEST-ADMIN-SESSION-SECRET-32-CHARS-LONG';

interface StoredRow {
  id: string;
  cert_id?: string | null;
  name: string;
  programme: string;
  term?: string;
  issued_on: string;
  status: string;
  notes?: string;
  qr_svg?: string | null;
  updated_at?: string;
}

interface StoredHistoryRow {
  id: number;
  certificate_id: string;
  cert_id?: string | null;
  action: 'created' | 'updated' | 'deleted';
  changes: unknown[];
  snapshot: Record<string, unknown>;
  created_at: string;
}

function createInMemorySupabase(
  initialRows: StoredRow[] = [],
  schemaMode: 'full' | 'pre_qr' | 'legacy' = 'full',
  hasHistoryTable: boolean = schemaMode === 'full'
): AdminSupabaseClient {
  const rows = new Map<string, StoredRow>(initialRows.map((r) => [r.id, { ...r }]));
  const historyRows: StoredHistoryRow[] = [];
  let nextHistoryId = 1;
  const legacyColumns = new Set(['id', 'name', 'programme', 'issued_on', 'status']);
  const preQrColumns = new Set(['id', 'cert_id', 'name', 'programme', 'term', 'issued_on', 'status', 'notes', 'updated_at']);

  function checkColumns(selectCols: string, payloadKeys: string[] = []) {
    if (schemaMode === 'full') return null;
    const allowed = schemaMode === 'pre_qr' ? preQrColumns : legacyColumns;
    const requested = selectCols
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    for (const col of [...requested, ...payloadKeys]) {
      if (!allowed.has(col)) {
        return { code: '42703', message: `column "${col}" does not exist` };
      }
    }
    return null;
  }

  return {
    from(table: string) {
      if (table === 'certificate_history') {
        const missingErr = {
          code: '42P01',
          message: 'relation "public.certificate_history" does not exist',
        };
        return {
          async insert(payload: Omit<StoredHistoryRow, 'id'>) {
            if (!hasHistoryTable) return { data: null, error: missingErr };
            historyRows.push({ id: nextHistoryId++, ...payload });
            return { data: null, error: null };
          },
          select() {
            let filterHash: string | null = null;
            let limitCount = 100;
            const buildResult = () => {
              if (!hasHistoryTable) return Promise.resolve({ data: null, error: missingErr });
              const filtered = (
                filterHash
                  ? historyRows.filter((r) => r.certificate_id === filterHash)
                  : [...historyRows]
              )
                .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id - a.id)
                .slice(0, limitCount);
              return Promise.resolve({ data: filtered, error: null });
            };
            const chain = {
              order() {
                return chain;
              },
              limit(n: number) {
                limitCount = n;
                return chain;
              },
              eq(_col: string, val: string) {
                filterHash = val;
                return chain;
              },
              then(
                resolve: (value: { data: StoredHistoryRow[] | null; error: typeof missingErr | null }) => unknown,
                reject?: (reason: unknown) => unknown
              ) {
                return buildResult().then(resolve, reject);
              },
            };
            return chain;
          },
        };
      }

      assert.equal(table, 'certificates');
      return {
        select(cols: string) {
          return {
            async order() {
              const err = checkColumns(cols);
              if (err) return { data: null, error: err };
              return { data: Array.from(rows.values()), error: null };
            },
            eq(_col: string, val: string) {
              return {
                async maybeSingle() {
                  const err = checkColumns(cols);
                  if (err) return { data: null, error: err };
                  return { data: rows.get(val) ?? null, error: null };
                },
              };
            },
          };
        },
        insert(payload: StoredRow) {
          return {
            select(cols: string) {
              return {
                async single() {
                  const err = checkColumns(cols, Object.keys(payload));
                  if (err) return { data: null, error: err };
                  rows.set(payload.id, { ...payload });
                  return { data: { ...payload }, error: null };
                },
              };
            },
          };
        },
        update(patch: Partial<StoredRow>) {
          return {
            eq(_col: string, targetId: string) {
              return {
                select(cols: string) {
                  return {
                    async maybeSingle() {
                      const err = checkColumns(cols, Object.keys(patch));
                      if (err) return { data: null, error: err };
                      const existing = rows.get(targetId);
                      if (!existing) return { data: null, error: null };
                      const updated = { ...existing, ...patch };
                      rows.set(targetId, updated);
                      return { data: updated, error: null };
                    },
                  };
                },
              };
            },
          };
        },
        delete() {
          return {
            eq(_col: string, targetId: string) {
              return {
                async select() {
                  const existing = rows.get(targetId);
                  if (!existing) return { data: [], error: null };
                  rows.delete(targetId);
                  return { data: [{ id: targetId }], error: null };
                },
              };
            },
          };
        },
      };
    },
  };
}

test('admin password verification accepts configured password, fails closed when unset, and rejects invalid ones', () => {
  const prevPassword = process.env.ADMIN_PASSWORD;
  delete process.env.ADMIN_PASSWORD;
  try {
    assert.equal(verifyAdminPassword('any-password'), false);
    assert.equal(verifyAdminPassword('TestAdminPass!123', 'TestAdminPass!123'), true);
    assert.equal(verifyAdminPassword('testadminpass!123', 'TestAdminPass!123'), false);
    assert.equal(verifyAdminPassword('wrong-password', 'TestAdminPass!123'), false);
    assert.equal(verifyAdminPassword('', 'TestAdminPass!123'), false);
    assert.equal(verifyAdminPassword(null, 'TestAdminPass!123'), false);
  } finally {
    if (prevPassword !== undefined) {
      process.env.ADMIN_PASSWORD = prevPassword;
    }
  }
});

test('admin session token expires strictly after 30 minutes and rejects tampering', () => {
  const start = 1_700_000_000_000;
  const { token, expiresAt } = createAdminSessionToken(TEST_SESSION_SECRET, start);
  assert.equal(expiresAt, start + ADMIN_SESSION_TTL_MS);
  assert.equal(ADMIN_SESSION_TTL_MS, 30 * 60 * 1000);

  const validCheck = verifyAdminSessionToken(token, TEST_SESSION_SECRET, start + 29 * 60 * 1000);
  assert.equal(validCheck.valid, true);
  if (validCheck.valid) {
    assert.equal(validCheck.remainingMs, 60 * 1000);
  }

  const expiredCheck = verifyAdminSessionToken(token, TEST_SESSION_SECRET, start + ADMIN_SESSION_TTL_MS);
  assert.deepEqual(expiredCheck, { valid: false, reason: 'expired' });

  const tamperedToken = `${token.slice(0, -2)}AA`;
  const tamperedCheck = verifyAdminSessionToken(tamperedToken, TEST_SESSION_SECRET, start + 1000);
  assert.equal(tamperedCheck.valid, false);
});

test('validateConfirmation requires typing confirm', () => {
  assert.equal(validateConfirmation('confirm'), true);
  assert.equal(validateConfirmation('  Confirm  '), true);
  assert.equal(validateConfirmation('CONFIRM'), true);
  assert.equal(validateConfirmation('yes'), false);
  assert.equal(validateConfirmation('confir'), false);
  assert.equal(validateConfirmation(''), false);
  assert.equal(validateConfirmation(null), false);
});

test('generateRandomCertificateId produces valid CRC-YYYYMMDD-XXXXX IDs', () => {
  const id = generateRandomCertificateId(new Date('2026-12-08T10:00:00Z'));
  assert.match(id, CERT_ID_REGEX);
  assert.ok(id.startsWith('CRC-20261208-'));
});

test('admin certificate handlers enforce auth, 30-min expiration, service key, and typing confirm', async () => {
  const start = 1_700_000_000_000;
  const { token } = createAdminSessionToken(TEST_SESSION_SECRET, start);
  const sb = createInMemorySupabase();
  const headers = new Headers();

  // Unauthenticated -> 401
  const unauth = await handleAdminListCertificates(
    { headers, sessionToken: null },
    { supabaseAdmin: sb, hashSecret: TEST_HASH_SECRET, sessionSecret: TEST_SESSION_SECRET, nowMs: start }
  );
  assert.equal(unauth.status, 401);

  // Expired -> 401 with expired flag
  const expired = await handleAdminListCertificates(
    { headers, sessionToken: token },
    {
      supabaseAdmin: sb,
      hashSecret: TEST_HASH_SECRET,
      sessionSecret: TEST_SESSION_SECRET,
      nowMs: start + ADMIN_SESSION_TTL_MS + 1,
    }
  );
  assert.equal(expired.status, 401);
  assert.equal(expired.body.expired, true);

  // Missing service role key -> 503
  const missingKey = await handleAdminListCertificates(
    { headers, sessionToken: token },
    { supabaseAdmin: null, hashSecret: TEST_HASH_SECRET, sessionSecret: TEST_SESSION_SECRET, nowMs: start + 1000 }
  );
  assert.equal(missingKey.status, 503);
  assert.equal(missingKey.body.serviceRoleConfigured, false);

  // Create without typing "confirm" -> 400
  const noConfirm = await handleAdminCreateCertificate(
    {
      headers,
      sessionToken: token,
      rawBody: JSON.stringify({
        certId: 'CRC-20261208-AB12C',
        name: 'Alice Devi',
        programme: 'Placement Readiness',
        term: '2026-2027',
        issuedOn: 'December 2026',
        status: 'Valid',
        confirmation: 'ok',
      }),
    },
    { supabaseAdmin: sb, hashSecret: TEST_HASH_SECRET, sessionSecret: TEST_SESSION_SECRET, nowMs: start + 1000 }
  );
  assert.equal(noConfirm.status, 400);

  // Create WITH typing "confirm" -> 201
  const created = await handleAdminCreateCertificate(
    {
      headers,
      sessionToken: token,
      rawBody: JSON.stringify({
        certId: 'crc-20261208-ab12c',
        name: 'Alice Devi',
        programme: 'Placement Readiness',
        term: '2026-2027',
        issuedOn: 'December 2026',
        status: 'Valid',
        notes: 'Batch A',
        confirmation: 'confirm',
      }),
    },
    { supabaseAdmin: sb, hashSecret: TEST_HASH_SECRET, sessionSecret: TEST_SESSION_SECRET, nowMs: start + 1000 }
  );
  assert.equal(created.status, 201);
  const expectedHash = await generateHash('CRC-20261208-AB12C', TEST_HASH_SECRET);
  const createdCert = created.body.certificate as Record<string, unknown>;
  assert.deepEqual(createdCert.id, expectedHash);
  assert.equal(createdCert.certId, 'CRC-20261208-AB12C');
  assert.equal(createdCert.term, '2026-2027');
  assert.ok(typeof createdCert.qrSvg === 'string' && createdCert.qrSvg.startsWith('<svg '));
  assert.ok((createdCert.qrSvg as string).includes('viewBox="0 0 29 29"'));

  const listedAfterCreate = await handleAdminListCertificates(
    { headers, sessionToken: token },
    { supabaseAdmin: sb, hashSecret: TEST_HASH_SECRET, sessionSecret: TEST_SESSION_SECRET, nowMs: start + 1500 }
  );
  assert.equal(listedAfterCreate.status, 200);
  const listedCert = (listedAfterCreate.body.certificates as Array<Record<string, unknown>>)[0];
  assert.equal(listedCert.qrSvg, createdCert.qrSvg);

  // Duplicate -> 409
  const dup = await handleAdminCreateCertificate(
    {
      headers,
      sessionToken: token,
      rawBody: JSON.stringify({
        certId: 'CRC-20261208-AB12C',
        name: 'Alice Devi',
        programme: 'Placement Readiness',
        issuedOn: 'December 2026',
        status: 'Valid',
        confirmation: 'confirm',
      }),
    },
    { supabaseAdmin: sb, hashSecret: TEST_HASH_SECRET, sessionSecret: TEST_SESSION_SECRET, nowMs: start + 2000 }
  );
  assert.equal(dup.status, 409);

  // Update without confirm -> 400
  const updateNoConfirm = await handleAdminUpdateCertificate(
    {
      headers,
      sessionToken: token,
      rawBody: JSON.stringify({
        id: expectedHash,
        name: 'Alice Name Updated',
        programme: 'Placement Readiness',
        term: 'Spring 2027',
        issuedOn: 'January 2027',
        status: 'Revoked',
      }),
    },
    { supabaseAdmin: sb, hashSecret: TEST_HASH_SECRET, sessionSecret: TEST_SESSION_SECRET, nowMs: start + 3000 }
  );
  assert.equal(updateNoConfirm.status, 400);

  // Update WITH confirm -> 200
  const updated = await handleAdminUpdateCertificate(
    {
      headers,
      sessionToken: token,
      rawBody: JSON.stringify({
        id: expectedHash,
        name: 'Alice Name Updated',
        programme: 'Placement Readiness II',
        term: 'Spring 2027',
        issuedOn: 'January 2027',
        status: 'Revoked',
        notes: 'Updated record',
        confirmation: 'confirm',
      }),
    },
    { supabaseAdmin: sb, hashSecret: TEST_HASH_SECRET, sessionSecret: TEST_SESSION_SECRET, nowMs: start + 4000 }
  );
  assert.equal(updated.status, 200);
  const updatedCert = updated.body.certificate as Record<string, unknown>;
  assert.equal(updatedCert.name, 'Alice Name Updated');
  assert.equal(updatedCert.term, 'Spring 2027');
  assert.equal(updatedCert.issuedOn, 'January 2027');
  assert.equal(updatedCert.status, 'Revoked');

  // Delete without confirm -> 400
  const delNoConfirm = await handleAdminDeleteCertificate(
    {
      headers,
      sessionToken: token,
      rawBody: JSON.stringify({ id: expectedHash, confirmation: '' }),
    },
    { supabaseAdmin: sb, hashSecret: TEST_HASH_SECRET, sessionSecret: TEST_SESSION_SECRET, nowMs: start + 5000 }
  );
  assert.equal(delNoConfirm.status, 400);

  // Delete WITH confirm -> 200
  const deleted = await handleAdminDeleteCertificate(
    {
      headers,
      sessionToken: token,
      rawBody: JSON.stringify({ id: expectedHash, confirmation: 'confirm' }),
    },
    { supabaseAdmin: sb, hashSecret: TEST_HASH_SECRET, sessionSecret: TEST_SESSION_SECRET, nowMs: start + 6000 }
  );
  assert.equal(deleted.status, 200);

  // Verify complete edit history (created -> updated -> deleted) persisted for expectedHash
  const historyRes = await handleAdminListHistory(
    { headers, sessionToken: token, certificateId: expectedHash },
    { supabaseAdmin: sb, hashSecret: TEST_HASH_SECRET, sessionSecret: TEST_SESSION_SECRET, nowMs: start + 7000 }
  );
  assert.equal(historyRes.status, 200);
  assert.equal(historyRes.body.historyAvailable, true);
  const history = historyRes.body.history as CertificateHistoryEntry[];
  assert.equal(history.length, 3);
  assert.deepEqual(
    history.map((h) => h.action),
    ['deleted', 'updated', 'created']
  );
  assert.equal(history[1].certId, 'CRC-20261208-AB12C');
  assert.deepEqual(
    history[1].changes.map((c) => [c.field, c.from, c.to]),
    [
      ['name', 'Alice Devi', 'Alice Name Updated'],
      ['programme', 'Placement Readiness', 'Placement Readiness II'],
      ['term', '2026-2027', 'Spring 2027'],
      ['issuedOn', 'December 2026', 'January 2027'],
      ['status', 'Valid', 'Revoked'],
      ['notes', 'Batch A', 'Updated record'],
    ]
  );
  assert.equal(history[0].snapshot.name, 'Alice Name Updated');
});

test('admin list handles legacy schema without term/cert_id/notes columns gracefully', async () => {
  const start = 1_700_000_000_000;
  const { token } = createAdminSessionToken(TEST_SESSION_SECRET, start);
  const hash = await generateHash('CRC-20250812-ABC', TEST_HASH_SECRET);
  const legacySb = createInMemorySupabase(
    [
      {
        id: hash,
        name: 'Legacy Student',
        programme: 'Internship',
        issued_on: 'June 2025',
        status: 'Valid',
      },
    ],
    'legacy'
  );

  const listRes = await handleAdminListCertificates(
    { headers: new Headers(), sessionToken: token },
    {
      supabaseAdmin: legacySb,
      hashSecret: TEST_HASH_SECRET,
      sessionSecret: TEST_SESSION_SECRET,
      nowMs: start + 1000,
    }
  );
  assert.equal(listRes.status, 200);
  assert.equal(listRes.body.schemaNeedsMigration, true);
  assert.equal((listRes.body.certificates as Array<Record<string, unknown>>).length, 1);
});

test('admin create falls back cleanly when qr_svg column is missing while still returning generated QR SVG', async () => {
  const start = 1_700_000_000_000;
  const { token } = createAdminSessionToken(TEST_SESSION_SECRET, start);
  const preQrSb = createInMemorySupabase([], 'pre_qr');

  const res = await handleAdminCreateCertificate(
    {
      headers: new Headers(),
      sessionToken: token,
      rawBody: JSON.stringify({
        certId: 'CRC-20261208-QR99Z',
        name: 'Pre-QR Candidate',
        programme: 'Placement Drive',
        term: '2026-2027',
        issuedOn: 'December 2026',
        status: 'Valid',
        notes: 'Keep term and notes',
        confirmation: 'confirm',
      }),
    },
    {
      supabaseAdmin: preQrSb,
      hashSecret: TEST_HASH_SECRET,
      sessionSecret: TEST_SESSION_SECRET,
      nowMs: start + 1000,
    }
  );

  assert.equal(res.status, 201);
  assert.equal(res.body.schemaNeedsMigration, true);
  const cert = res.body.certificate as Record<string, unknown>;
  assert.equal(cert.certId, 'CRC-20261208-QR99Z');
  assert.equal(cert.term, '2026-2027');
  assert.equal(cert.notes, 'Keep term and notes');
  assert.ok(typeof cert.qrSvg === 'string' && cert.qrSvg.startsWith('<svg '));

  const missingHistoryRes = await handleAdminListHistory(
    { headers: new Headers(), sessionToken: token },
    {
      supabaseAdmin: preQrSb,
      hashSecret: TEST_HASH_SECRET,
      sessionSecret: TEST_SESSION_SECRET,
      nowMs: start + 2000,
    }
  );
  assert.equal(missingHistoryRes.status, 200);
  assert.equal(missingHistoryRes.body.historyAvailable, false);
  assert.equal(missingHistoryRes.body.schemaNeedsMigration, true);
  assert.deepEqual(missingHistoryRes.body.history, []);
});
