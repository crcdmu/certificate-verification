const test = require('node:test');
const assert = require('node:assert/strict');

const verifyHandler = require('../api/verify');
const {
  validateCertificateId,
  isAllowedQrUrl,
  resolveRedirectQrUrl,
  generateHash
} = verifyHandler;
const {
  isCertificateStatusActive,
  mapCertificateStatus
} = require('../script');

const TEST_SECRET = 'TEST-SECRET-KEY-FOR-UNIT-TESTS-ONLY-32CHARS';
const PINNED_ID = 'CRC-20250812-ABC';
// Generated from the unmodified PBKDF2-SHA-256 implementation (100000 iterations, 32 bytes, hex)
const PINNED_HASH = '5c59635c7d074b6cbaabade20fdb622b4c4821926382b76395b763e75b61891d';

function createMockRes() {
  const headers = {};
  const res = {
    statusCode: 200,
    headers,
    body: undefined,
    ended: false,
    setHeader(name, value) {
      headers[name.toLowerCase()] = value;
    },
    status(code) {
      res.statusCode = code;
      return res;
    },
    json(payload) {
      res.body = payload;
      return res;
    },
    end() {
      res.ended = true;
      return res;
    }
  };
  return res;
}

function createMockReq({ method = 'POST', headers = {}, body = {}, ip = '203.0.113.10' } = {}) {
  return {
    method,
    headers,
    body,
    ip,
    socket: { remoteAddress: ip }
  };
}

test('PBKDF2-SHA-256 produces the pinned hash for a fixed ID and TEST secret', async () => {
  const hash = await generateHash(PINNED_ID, TEST_SECRET);
  assert.equal(hash, PINNED_HASH);
});

test('validateCertificateId accepts 3-5 char alphanumeric suffixes and normalizes whitespace/case', () => {
  assert.deepEqual(validateCertificateId('CRC-20250812-ABC'), {
    valid: true,
    cleanId: 'CRC-20250812-ABC'
  });
  assert.deepEqual(validateCertificateId('  crc-20250812-a1b2  '), {
    valid: true,
    cleanId: 'CRC-20250812-A1B2'
  });
  assert.deepEqual(validateCertificateId('crc-20250812-9z8y7'), {
    valid: true,
    cleanId: 'CRC-20250812-9Z8Y7'
  });
});

test('validateCertificateId rejects malformed or missing IDs', () => {
  const invalidInputs = [
    null,
    undefined,
    12345,
    '',
    '   ',
    'DMU-20250812-ABC',
    'CRC-2025081-ABC',
    'CRC-202508123-ABC',
    'CRC-20250812-AB',
    'CRC-20250812-ABCDEF',
    'CRC-20250812-AB$',
    'CRC-20250812-ABC\nextra'
  ];

  for (const input of invalidInputs) {
    const result = validateCertificateId(input);
    assert.equal(result.valid, false, `Expected invalid for ${JSON.stringify(input)}`);
  }
});

test('isAllowedQrUrl enforces exact hostname allowlist and rejects SSRF bypasses', () => {
  assert.equal(isAllowedQrUrl('https://q.me-qr.com/abc123'), true);
  assert.equal(isAllowedQrUrl('http://Q.ME-QR.COM/abc123'), true);
  assert.equal(isAllowedQrUrl('https://q.me-qr.com:443/abc123'), true);
  assert.equal(isAllowedQrUrl('http://q.me-qr.com:80/abc123'), true);

  const blockedUrls = [
    'http://localtest.me/',
    'http://localhost./',
    'http://localhost/',
    'http://metadata.google.internal/computeMetadata/v1/',
    'https://q.me-qr.com./abc123',
    'https://sub.q.me-qr.com/abc123',
    'https://evil-q.me-qr.com/abc123',
    'http://127.0.0.1/',
    'http://169.254.169.254/latest/meta-data/',
    'http://[::1]/',
    'https://q.me-qr.com:8443/abc123',
    'https://q.me-qr.com:80/abc123',
    'https://user:pass@q.me-qr.com/abc123',
    'ftp://q.me-qr.com/abc123',
    'not-a-url'
  ];

  for (const url of blockedUrls) {
    assert.equal(isAllowedQrUrl(url), false, `Expected blocked for ${url}`);
  }
});

test('resolveRedirectQrUrl rejects non-allowlisted initial URLs without calling fetch', async () => {
  let fetchCalls = 0;
  const mockFetch = async () => {
    fetchCalls++;
    throw new Error('fetch should not have been called');
  };

  assert.equal(await resolveRedirectQrUrl('http://localtest.me/x', mockFetch), null);
  assert.equal(await resolveRedirectQrUrl('http://localhost./x', mockFetch), null);
  assert.equal(await resolveRedirectQrUrl('http://metadata.google.internal/', mockFetch), null);
  assert.equal(fetchCalls, 0);
});

test('resolveRedirectQrUrl resolves allowlisted redirect to certificate ID and blocks unsafe redirect hops', async () => {
  let calls = [];
  const redirectToCertMock = async (url) => {
    calls.push(url);
    return new Response(null, {
      status: 302,
      headers: { location: 'https://verification-dmu.vercel.app/?id=crc-20250812-abc' }
    });
  };

  const resolved = await resolveRedirectQrUrl('https://q.me-qr.com/link1', redirectToCertMock);
  assert.equal(resolved, 'CRC-20250812-ABC');
  assert.deepEqual(calls, ['https://q.me-qr.com/link1']);

  // Redirect hop pointing to SSRF target must be rejected before a second fetch happens
  calls = [];
  const ssrfHopMock = async (url) => {
    calls.push(url);
    return new Response(null, {
      status: 302,
      headers: { location: 'http://metadata.google.internal/computeMetadata/v1/' }
    });
  };

  const blocked = await resolveRedirectQrUrl('https://q.me-qr.com/link2', ssrfHopMock);
  assert.equal(blocked, null);
  assert.deepEqual(calls, ['https://q.me-qr.com/link2']);
});

test('resolveRedirectQrUrl follows allowlisted hops up to MAX_HOPS=3 and enforces 64KB body cap', async () => {
  let hops = 0;
  const multiHopMock = async () => {
    hops++;
    if (hops <= 2) {
      return new Response(null, {
        status: 302,
        headers: { location: `/hop-${hops}` }
      });
    }
    return new Response('<html><body>Certificate CRC-20250812-Z9X8Y</body></html>', { status: 200 });
  };

  const resolved = await resolveRedirectQrUrl('https://q.me-qr.com/start', multiHopMock);
  assert.equal(resolved, 'CRC-20250812-Z9X8Y');
  assert.equal(hops, 3);

  // Exceeding MAX_HOPS=3 stops after 3 fetches
  let infiniteHops = 0;
  const tooManyHopsMock = async () => {
    infiniteHops++;
    return new Response(null, {
      status: 302,
      headers: { location: `/loop-${infiniteHops}` }
    });
  };
  assert.equal(await resolveRedirectQrUrl('https://q.me-qr.com/loop', tooManyHopsMock), null);
  assert.equal(infiniteHops, 3);

  // Body exceeding 64KB with ID only after 64KB is ignored
  const oversizedBody = 'A'.repeat(65536) + 'CRC-20250812-ABC';
  const largeBodyMock = async () => new Response(oversizedBody, { status: 200 });
  assert.equal(await resolveRedirectQrUrl('https://q.me-qr.com/large', largeBodyMock), null);
});

test('status mapping treats valid and verified (case-insensitive) as active and others as inactive', () => {
  for (const activeStatus of ['Valid', 'valid', 'VALID', 'Verified', 'verified', '  VERIFIED  ']) {
    assert.equal(isCertificateStatusActive(activeStatus), true, `Expected active for ${activeStatus}`);
    assert.equal(mapCertificateStatus(activeStatus).active, true);
  }

  for (const inactiveStatus of ['Revoked', 'Expired', 'Suspended', 'Invalid', '', '   ', null, undefined]) {
    assert.equal(isCertificateStatusActive(inactiveStatus), false, `Expected inactive for ${String(inactiveStatus)}`);
    assert.equal(mapCertificateStatus(inactiveStatus).active, false);
  }

  assert.deepEqual(mapCertificateStatus('Verified'), { label: 'Verified', active: true });
  assert.deepEqual(mapCertificateStatus('Revoked'), { label: 'Revoked', active: false });
  assert.deepEqual(mapCertificateStatus(''), { label: 'Inactive', active: false });
});

test('handler returns 429 when rate limit is exceeded and 500 on rate-limit RPC error', async () => {
  const rateLimitedSupabase = {
    async rpc(fnName) {
      assert.equal(fnName, 'increment_rate_limit');
      return { data: { allowed: false, remaining: 0 }, error: null };
    }
  };

  const res429 = createMockRes();
  await verifyHandler(
    createMockReq({ body: { certificateId: PINNED_ID } }),
    res429,
    { supabase: rateLimitedSupabase, secret: TEST_SECRET }
  );
  assert.equal(res429.statusCode, 429);
  assert.equal(res429.headers['retry-after'], '60');
  assert.equal(res429.body.success, false);

  const rpcErrorSupabase = {
    async rpc() {
      return { data: null, error: { message: 'db down' } };
    }
  };

  const res500 = createMockRes();
  await verifyHandler(
    createMockReq({ body: { certificateId: PINNED_ID } }),
    res500,
    { supabase: rpcErrorSupabase, secret: TEST_SECRET }
  );
  assert.equal(res500.statusCode, 500);
  assert.equal(res500.body.success, false);
});

test('handler returns 200 on RPC lookup hit and 404 on RPC lookup miss', async () => {
  let lookedUpHash = null;
  const foundSupabase = {
    async rpc(fnName, params) {
      if (fnName === 'increment_rate_limit') {
        return { data: { allowed: true, remaining: 9 }, error: null };
      }
      if (fnName === 'get_certificate_by_hash') {
        lookedUpHash = params.p_hash;
        return {
          data: [{
            name: 'Test Candidate',
            programme: 'Career Readiness Workshop',
            issued_on: 'June 2026',
            status: 'Verified'
          }],
          error: null
        };
      }
      throw new Error(`Unexpected RPC: ${fnName}`);
    }
  };

  const res200 = createMockRes();
  await verifyHandler(
    createMockReq({ body: { certificateId: '  crc-20250812-abc ' } }),
    res200,
    { supabase: foundSupabase, secret: TEST_SECRET }
  );
  assert.equal(lookedUpHash, PINNED_HASH);
  assert.equal(res200.statusCode, 200);
  assert.equal(res200.body.success, true);
  assert.equal(res200.body.cleanId, PINNED_ID);
  assert.deepEqual(res200.body.data, {
    name: 'Test Candidate',
    programme: 'Career Readiness Workshop',
    issuedOn: 'June 2026',
    status: 'Verified'
  });
  assert.ok(typeof res200.body.qrSvg === 'string' && res200.body.qrSvg.includes('<svg'));

  const notFoundSupabase = {
    async rpc(fnName) {
      if (fnName === 'increment_rate_limit') {
        return { data: { allowed: true, remaining: 9 }, error: null };
      }
      if (fnName === 'get_certificate_by_hash') {
        return { data: [], error: null };
      }
      throw new Error(`Unexpected RPC: ${fnName}`);
    }
  };

  const res404 = createMockRes();
  await verifyHandler(
    createMockReq({ body: { certificateId: PINNED_ID } }),
    res404,
    { supabase: notFoundSupabase, secret: TEST_SECRET }
  );
  assert.equal(res404.statusCode, 404);
  assert.equal(res404.body.success, false);
  assert.equal(res404.body.message, 'Record not found.');
});

test('handler falls back to direct table lookup when get_certificate_by_hash RPC errors', async () => {
  const makeFallbackSupabase = (singleResult) => ({
    async rpc(fnName) {
      if (fnName === 'increment_rate_limit') {
        return { data: { allowed: true, remaining: 9 }, error: null };
      }
      if (fnName === 'get_certificate_by_hash') {
        return { data: null, error: { message: 'function not found' } };
      }
      throw new Error(`Unexpected RPC: ${fnName}`);
    },
    from(table) {
      assert.equal(table, 'certificates');
      return {
        select() { return this; },
        eq(col, val) {
          assert.equal(col, 'id');
          assert.equal(val, PINNED_HASH);
          return this;
        },
        async single() {
          return singleResult;
        }
      };
    }
  });

  const resHit = createMockRes();
  await verifyHandler(
    createMockReq({ body: { certificateId: PINNED_ID } }),
    resHit,
    {
      supabase: makeFallbackSupabase({
        data: { name: 'Fallback User', programme: 'Internship', issued_on: 'May 2026', status: 'Valid' },
        error: null
      }),
      secret: TEST_SECRET
    }
  );
  assert.equal(resHit.statusCode, 200);
  assert.equal(resHit.body.data.name, 'Fallback User');

  const resMiss = createMockRes();
  await verifyHandler(
    createMockReq({ body: { certificateId: PINNED_ID } }),
    resMiss,
    {
      supabase: makeFallbackSupabase({ data: null, error: { code: 'PGRST116' } }),
      secret: TEST_SECRET
    }
  );
  assert.equal(resMiss.statusCode, 404);
});
