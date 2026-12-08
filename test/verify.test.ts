import test from 'node:test';
import assert from 'node:assert/strict';
import jsQR from 'jsqr';
import {
  isAllowedQrUrl,
  isCertificateStatusActive,
  mapCertificateStatus,
  parseScannedQrPayload,
  resolveRedirectQrUrl,
  validateCertificateId,
  formatCertificateInput,
} from '../lib/verification.ts';
import {
  generateHash,
  handleVerifyRequest,
  verifyBearerToken,
} from '../lib/server-verification.ts';
import {
  certificateUrl,
  compactCertificateUrl,
  decodeCompactCertificateCode,
} from '../lib/qr/certificate.ts';
import { encodeQR } from '../lib/qr/encode.ts';
import { isSafeQrSvg, toSVG } from '../lib/qr/svg.ts';

const TEST_SECRET = 'TEST-SECRET-KEY-FOR-UNIT-TESTS-ONLY-32CHARS';
const PINNED_ID = 'CRC-20250812-ABC';
// Generated from the unmodified PBKDF2-SHA-256 implementation (100000 iterations, 32 bytes, hex)
const PINNED_HASH = '5c59635c7d074b6cbaabade20fdb622b4c4821926382b76395b763e75b61891d';

function createMockRequest({
  headers = {} as Record<string, string>,
  body = {} as unknown,
  ip = '203.0.113.10',
} = {}) {
  const h = new Headers(headers);
  if (ip && !h.has('x-real-ip')) {
    h.set('x-real-ip', ip);
  }
  return {
    headers: h,
    rawBody: typeof body === 'string' ? body : JSON.stringify(body),
  };
}

test('PBKDF2-SHA-256 produces the pinned hash for a fixed ID and TEST secret', async () => {
  const hash = await generateHash(PINNED_ID, TEST_SECRET);
  assert.equal(hash, PINNED_HASH);
});

test('validateCertificateId accepts 3-5 char alphanumeric suffixes and normalizes whitespace/case', () => {
  assert.deepEqual(validateCertificateId('CRC-20250812-ABC'), {
    valid: true,
    cleanId: 'CRC-20250812-ABC',
  });
  assert.deepEqual(validateCertificateId('  crc-20250812-a1b2  '), {
    valid: true,
    cleanId: 'CRC-20250812-A1B2',
  });
  assert.deepEqual(validateCertificateId('crc-20250812-9z8y7'), {
    valid: true,
    cleanId: 'CRC-20250812-9Z8Y7',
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
    'CRC-20250812-ABC\nextra',
  ];

  for (const input of invalidInputs) {
    const result = validateCertificateId(input);
    assert.equal(result.valid, false, `Expected invalid for ${JSON.stringify(input)}`);
  }
});

test('formatCertificateInput formats CRC IDs and preserves http(s) URLs', () => {
  assert.equal(formatCertificateInput('crc20250812abc'), 'CRC-20250812-ABC');
  assert.equal(formatCertificateInput('https://q.me-qr.com/abc'), 'https://q.me-qr.com/abc');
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
    'not-a-url',
  ];

  for (const url of blockedUrls) {
    assert.equal(isAllowedQrUrl(url), false, `Expected blocked for ${url}`);
  }
});

test('resolveRedirectQrUrl rejects non-allowlisted initial URLs without calling fetch', async () => {
  let fetchCalls = 0;
  const mockFetch = (async () => {
    fetchCalls++;
    throw new Error('fetch should not have been called');
  }) as unknown as typeof fetch;

  assert.equal(await resolveRedirectQrUrl('http://localtest.me/x', mockFetch), null);
  assert.equal(await resolveRedirectQrUrl('http://localhost./x', mockFetch), null);
  assert.equal(await resolveRedirectQrUrl('http://metadata.google.internal/', mockFetch), null);
  assert.equal(fetchCalls, 0);
});

test('resolveRedirectQrUrl resolves allowlisted redirect to certificate ID and blocks unsafe redirect hops', async () => {
  let calls: string[] = [];
  const redirectToCertMock = (async (url: string) => {
    calls.push(url);
    return new Response(null, {
      status: 302,
      headers: { location: 'https://verification-dmu.vercel.app/?id=crc-20250812-abc' },
    });
  }) as unknown as typeof fetch;

  const resolved = await resolveRedirectQrUrl('https://q.me-qr.com/link1', redirectToCertMock);
  assert.equal(resolved, 'CRC-20250812-ABC');
  assert.deepEqual(calls, ['https://q.me-qr.com/link1']);

  // Redirect hop pointing to SSRF target must be rejected before a second fetch happens
  calls = [];
  const ssrfHopMock = (async (url: string) => {
    calls.push(url);
    return new Response(null, {
      status: 302,
      headers: { location: 'http://metadata.google.internal/computeMetadata/v1/' },
    });
  }) as unknown as typeof fetch;

  const blocked = await resolveRedirectQrUrl('https://q.me-qr.com/link2', ssrfHopMock);
  assert.equal(blocked, null);
  assert.deepEqual(calls, ['https://q.me-qr.com/link2']);
});

test('resolveRedirectQrUrl follows allowlisted hops up to MAX_HOPS=3 and enforces 64KB body cap', async () => {
  let hops = 0;
  const multiHopMock = (async () => {
    hops++;
    if (hops <= 2) {
      return new Response(null, {
        status: 302,
        headers: { location: `/hop-${hops}` },
      });
    }
    return new Response('<html><body>Certificate CRC-20250812-Z9X8Y</body></html>', { status: 200 });
  }) as unknown as typeof fetch;

  const resolved = await resolveRedirectQrUrl('https://q.me-qr.com/start', multiHopMock);
  assert.equal(resolved, 'CRC-20250812-Z9X8Y');
  assert.equal(hops, 3);

  // Exceeding MAX_HOPS=3 stops after 3 fetches
  let infiniteHops = 0;
  const tooManyHopsMock = (async () => {
    infiniteHops++;
    return new Response(null, {
      status: 302,
      headers: { location: `/loop-${infiniteHops}` },
    });
  }) as unknown as typeof fetch;
  assert.equal(await resolveRedirectQrUrl('https://q.me-qr.com/loop', tooManyHopsMock), null);
  assert.equal(infiniteHops, 3);

  // Body exceeding 64KB with ID only after 64KB is ignored
  const oversizedBody = 'A'.repeat(65536) + 'CRC-20250812-ABC';
  const largeBodyMock = (async () => new Response(oversizedBody, { status: 200 })) as unknown as typeof fetch;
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

test('verifyBearerToken performs timing-safe validation', () => {
  assert.equal(verifyBearerToken('Bearer my-secret-token', 'my-secret-token'), true);
  assert.equal(verifyBearerToken('Bearer wrong-secret-tok', 'my-secret-token'), false);
  assert.equal(verifyBearerToken('Bearer short', 'my-secret-token'), false);
  assert.equal(verifyBearerToken(null, 'my-secret-token'), false);
});

test('handler returns 429 when rate limit is exceeded and 500 on rate-limit RPC error', async () => {
  const rateLimitedSupabase = {
    async rpc(fnName: string) {
      assert.equal(fnName, 'increment_rate_limit');
      return { data: { allowed: false, remaining: 0 }, error: null };
    },
  } as unknown as NonNullable<Parameters<typeof handleVerifyRequest>[1]>['supabase'];

  const res429 = await handleVerifyRequest(
    createMockRequest({ body: { certificateId: PINNED_ID } }),
    { supabase: rateLimitedSupabase, secret: TEST_SECRET }
  );
  assert.equal(res429.status, 429);
  assert.equal(res429.headers['Retry-After'], '60');
  assert.equal(res429.body.success, false);

  const rpcErrorSupabase = {
    async rpc() {
      return { data: null, error: { message: 'db down' } };
    },
  } as unknown as NonNullable<Parameters<typeof handleVerifyRequest>[1]>['supabase'];

  const res500 = await handleVerifyRequest(
    createMockRequest({ body: { certificateId: PINNED_ID } }),
    { supabase: rpcErrorSupabase, secret: TEST_SECRET }
  );
  assert.equal(res500.status, 500);
  assert.equal(res500.body.success, false);
});

test('handler returns 200 on RPC lookup hit and 404 on RPC lookup miss', async () => {
  let lookedUpHash: string | null = null;
  const foundSupabase = {
    async rpc(fnName: string, params?: Record<string, unknown>) {
      if (fnName === 'increment_rate_limit') {
        return { data: { allowed: true, remaining: 9 }, error: null };
      }
      if (fnName === 'get_certificate_by_hash') {
        lookedUpHash = (params?.p_hash as string) ?? null;
        return {
          data: [
            {
              name: 'Test Candidate',
              programme: 'Career Readiness Workshop',
              issued_on: 'June 2026',
              status: 'Verified',
            },
          ],
          error: null,
        };
      }
      throw new Error(`Unexpected RPC: ${fnName}`);
    },
  } as unknown as NonNullable<Parameters<typeof handleVerifyRequest>[1]>['supabase'];

  const res200 = await handleVerifyRequest(
    createMockRequest({ body: { certificateId: '  crc-20250812-abc ' } }),
    { supabase: foundSupabase, secret: TEST_SECRET }
  );
  assert.equal(lookedUpHash, PINNED_HASH);
  assert.equal(res200.status, 200);
  assert.equal(res200.body.success, true);
  if (res200.body.success) {
    assert.equal(res200.body.cleanId, PINNED_ID);
    assert.deepEqual(res200.body.data, {
      name: 'Test Candidate',
      programme: 'Career Readiness Workshop',
      issuedOn: 'June 2026',
      status: 'Verified',
    });
    assert.ok(typeof res200.body.qrSvg === 'string' && res200.body.qrSvg.includes('<svg'));
  }

  const notFoundSupabase = {
    async rpc(fnName: string) {
      if (fnName === 'increment_rate_limit') {
        return { data: { allowed: true, remaining: 9 }, error: null };
      }
      if (fnName === 'get_certificate_by_hash') {
        return { data: [], error: null };
      }
      throw new Error(`Unexpected RPC: ${fnName}`);
    },
  } as unknown as NonNullable<Parameters<typeof handleVerifyRequest>[1]>['supabase'];

  const res404 = await handleVerifyRequest(
    createMockRequest({ body: { certificateId: PINNED_ID } }),
    { supabase: notFoundSupabase, secret: TEST_SECRET }
  );
  assert.equal(res404.status, 404);
  assert.equal(res404.body.success, false);
  if (!res404.body.success) {
    assert.equal(res404.body.message, 'Record not found.');
  }
});

test('handler returns 500 when get_certificate_by_hash RPC errors without falling back to direct table reads', async () => {
  let tableReadAttempted = false;
  const failingRpcSupabase = {
    async rpc(fnName: string) {
      if (fnName === 'increment_rate_limit') {
        return { data: { allowed: true, remaining: 9 }, error: null };
      }
      if (fnName === 'get_certificate_by_hash') {
        return { data: null, error: { message: 'rpc failed' } };
      }
      throw new Error(`Unexpected RPC: ${fnName}`);
    },
    from() {
      tableReadAttempted = true;
      throw new Error('Direct table fallback should not be called');
    },
  } as unknown as NonNullable<Parameters<typeof handleVerifyRequest>[1]>['supabase'];

  const res500 = await handleVerifyRequest(
    createMockRequest({ body: { certificateId: PINNED_ID } }),
    { supabase: failingRpcSupabase, secret: TEST_SECRET }
  );
  assert.equal(tableReadAttempted, false);
  assert.equal(res500.status, 500);
  assert.equal(res500.body.success, false);
  if (!res500.body.success) {
    assert.equal(res500.body.message, 'Verification service unavailable.');
  }
});

function renderQrMatrixToRgba(matrix: boolean[][], scale = 4, margin = 4) {
  const count = matrix.length;
  const full = count + margin * 2;
  const width = full * scale;
  const data = new Uint8ClampedArray(width * width * 4);
  data.fill(255);

  for (let y = 0; y < count; y++) {
    for (let x = 0; x < count; x++) {
      if (!matrix[y][x]) continue;
      for (let sy = 0; sy < scale; sy++) {
        for (let sx = 0; sx < scale; sx++) {
          const px = (x + margin) * scale + sx;
          const py = (y + margin) * scale + sy;
          const idx = (py * width + px) * 4;
          data[idx] = 9;
          data[idx + 1] = 26;
          data[idx + 2] = 54;
          data[idx + 3] = 255;
        }
      }
    }
  }

  return { data, width, height: width };
}

test('qr-generator builds direct certificate URLs, renders SVG, and round-trips through jsQR', () => {
  const url = certificateUrl('  crc-20250812-abc ');
  assert.equal(url, 'https://verification-dmu.vercel.app/?id=CRC-20250812-ABC');
  assert.throws(() => certificateUrl('INVALID-ID'), /Invalid certificate ID/);

  const defaultSvg = toSVG(url);
  assert.ok(defaultSvg.startsWith('<svg '));
  assert.equal(isSafeQrSvg(defaultSvg), true);
  assert.equal(isSafeQrSvg('<svg onload="alert(1)"><rect/></svg>'), false);
  assert.equal(isSafeQrSvg('<svg><script>alert(1)</script></svg>'), false);
  assert.ok(defaultSvg.includes('viewBox="0 0 37 37"'));
  assert.ok(defaultSvg.includes('fill="#853e3e"'));
  assert.ok(defaultSvg.includes('rx="1"') && defaultSvg.includes('rx="0.6"'));

  const svg = toSVG(url, { level: 'Q', dark: '#091a36', size: 280 });
  assert.ok(svg.startsWith('<svg '));
  assert.ok(svg.includes('fill="#091a36"'));

  const defaultMatrix = encodeQR(url);
  assert.equal(defaultMatrix.length, 29);
  const defaultRendered = renderQrMatrixToRgba(defaultMatrix);
  const defaultDecoded = jsQR(defaultRendered.data, defaultRendered.width, defaultRendered.height);
  assert.ok(defaultDecoded, 'Expected jsQR to decode default low-density QR matrix');
  assert.equal(defaultDecoded.data, url);

  const longUrl = certificateUrl('CRC-20250812-ABCDE');
  const longMatrix = encodeQR(longUrl);
  assert.equal(longMatrix.length, 33);
  const longRendered = renderQrMatrixToRgba(longMatrix);
  const longDecoded = jsQR(longRendered.data, longRendered.width, longRendered.height);
  assert.ok(longDecoded, 'Expected jsQR to decode 5-char suffix QR matrix');
  assert.equal(longDecoded.data, longUrl);

  const matrix = encodeQR(url, 'H');
  const { data, width, height } = renderQrMatrixToRgba(matrix);
  const decoded = jsQR(data, width, height);
  assert.ok(decoded, 'Expected jsQR to decode generated QR matrix');
  assert.equal(decoded.data, url);

  const parsed = parseScannedQrPayload(decoded.data);
  assert.deepEqual(parsed, {
    value: PINNED_ID,
    toastMessage: `QR Code Scanned: ${PINNED_ID}`,
  });
});

test('compactCertificateUrl produces 25x25 Version 2 QR codes for 3-5 char IDs and decodes via jsQR & path parser', () => {
  for (const id of ['CRC-20250812-ABC', 'CRC-20250812-ABCD', 'CRC-20250812-ABCDE', 'CRC-20261208-X7K9P']) {
    const compactUrl = compactCertificateUrl(id);
    assert.ok(compactUrl.startsWith('HTTPS://VERIFICATION-DMU.VERCEL.APP/'));

    const code = compactUrl.split('/').pop() ?? '';
    assert.equal(decodeCompactCertificateCode(code), id);

    const matrix = encodeQR(compactUrl);
    assert.equal(matrix.length, 25, `Expected 25x25 Version 2 QR for ${id}`);

    const { data, width, height } = renderQrMatrixToRgba(matrix);
    const decoded = jsQR(data, width, height);
    assert.ok(decoded, `Expected jsQR to decode compact QR for ${id}`);
    assert.equal(decoded.data, compactUrl);

    const parsed = parseScannedQrPayload(decoded.data);
    assert.deepEqual(parsed, {
      value: id,
      toastMessage: `QR Code Scanned: ${id}`,
    });
  }

  assert.equal(decodeCompactCertificateCode('settings'), null);
  assert.equal(decodeCompactCertificateCode('bad'), null);
  assert.equal(decodeCompactCertificateCode('ZZZZZABC'), null);
});

test('qr encoder uses numeric, alphanumeric, and UTF-8 byte modes and round-trips through jsQR', () => {
  const samples = [
    { text: '01234567890123456789012345678901234', expectedSize: 21 },
    { text: 'CRC-20250812-ABCDE', expectedSize: 21 },
    { text: 'Cert ✓ 2026-ABC', expectedSize: 21 },
    { text: 'https://verification-dmu.vercel.app/?id=CRC-20260401-XYZ1', expectedSize: 29 },
    { text: 'https://verification-dmu.vercel.app/?id=CRC-20260401-XYZ12', expectedSize: 33 },
  ];

  for (const { text, expectedSize } of samples) {
    const matrix = encodeQR(text, 'L');
    assert.equal(matrix.length, expectedSize, `Unexpected size for ${text}`);
    const { data, width, height } = renderQrMatrixToRgba(matrix);
    const decoded = jsQR(data, width, height);
    assert.ok(decoded, `Expected jsQR to decode ${text}`);
    assert.equal(decoded.data, text);
  }
});

test('legacy QR codes (q.me-qr.com dynamic links and raw IDs) remain scannable and verifiable', async () => {
  const legacyDynamicUrl = 'https://q.me-qr.com/AbCd123';
  const matrix = encodeQR(legacyDynamicUrl, 'Q');
  const { data, width, height } = renderQrMatrixToRgba(matrix);
  const decoded = jsQR(data, width, height);
  assert.ok(decoded);
  assert.equal(decoded.data, legacyDynamicUrl);

  const parsedDynamic = parseScannedQrPayload(decoded.data);
  assert.deepEqual(parsedDynamic, {
    value: legacyDynamicUrl,
    toastMessage: 'Resolving Dynamic QR Link...',
  });

  const parsedRaw = parseScannedQrPayload('crc-20250812-abc');
  assert.deepEqual(parsedRaw, {
    value: PINNED_ID,
    toastMessage: `QR Code Scanned: ${PINNED_ID}`,
  });

  const foundSupabase = {
    async rpc(fnName: string) {
      if (fnName === 'increment_rate_limit') {
        return { data: { allowed: true, remaining: 9 }, error: null };
      }
      if (fnName === 'get_certificate_by_hash') {
        return {
          data: [
            {
              name: 'Legacy QR Candidate',
              programme: 'Placement Drive',
              issued_on: 'June 2025',
              status: 'Verified',
            },
          ],
          error: null,
        };
      }
      throw new Error(`Unexpected RPC: ${fnName}`);
    },
  } as unknown as NonNullable<Parameters<typeof handleVerifyRequest>[1]>['supabase'];

  const mockRedirectFetch = (async (url: string) => {
    assert.equal(url, legacyDynamicUrl);
    return new Response(null, {
      status: 302,
      headers: { location: 'https://verification-dmu.vercel.app/?id=CRC-20250812-ABC' },
    });
  }) as unknown as typeof fetch;

  const res = await handleVerifyRequest(
    createMockRequest({ body: { certificateId: parsedDynamic.value } }),
    { supabase: foundSupabase, secret: TEST_SECRET, fetch: mockRedirectFetch }
  );
  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);
  if (res.body.success) {
    assert.equal(res.body.cleanId, PINNED_ID);
    assert.ok(typeof res.body.qrSvg === 'string' && res.body.qrSvg.includes('<svg'));
  }
});
