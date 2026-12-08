import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ADMIN_AUTH_TRANSITIONS,
  ADMIN_LEDGER_TRANSITIONS,
  ADMIN_MODAL_TRANSITIONS,
  createInitialAdminAuthState,
  INITIAL_ADMIN_LEDGER_STATE,
  INITIAL_ADMIN_MODAL_STATE,
  transitionAdminAuth,
  transitionAdminLedger,
  transitionAdminModal,
} from '../lib/state-machines/admin.ts';
import {
  INITIAL_PORTAL_STATE,
  PORTAL_LEGAL_TRANSITIONS,
  PORTAL_VERIFICATION_TRANSITIONS,
  transitionPortal,
} from '../lib/state-machines/portal.ts';
import {
  INITIAL_PRELOADER_STATE,
  PRELOADER_TRANSITIONS,
  SHADER_TRANSITIONS,
  transitionPreloader,
  transitionShaderStatus,
} from '../lib/state-machines/preloader.ts';
import {
  INITIAL_QR_COPY_STATE,
  QR_COPY_TRANSITIONS,
  transitionQrCopy,
} from '../lib/state-machines/qr-copy.ts';
import {
  canSwitchCameraInState,
  INITIAL_QR_SCANNER_STATE,
  QR_SCANNER_TRANSITIONS,
  transitionQrScanner,
} from '../lib/state-machines/qr-scanner.ts';
import {
  evaluateMemoryRateLimit,
  RATE_LIMIT_TRANSITIONS,
} from '../lib/state-machines/rate-limit.ts';
import {
  INITIAL_THEME_STATE,
  THEME_TRANSITIONS,
  transitionTheme,
} from '../lib/state-machines/theme.ts';
import {
  INITIAL_TOAST_STATE,
  TOAST_TRANSITIONS,
  transitionToast,
} from '../lib/state-machines/toast.ts';

test('preloader state machine enforces linear transitions and skip', () => {
  assert.deepEqual(PRELOADER_TRANSITIONS.removed, []);

  // Disallowed transitions from drawing are ignored
  assert.equal(
    transitionPreloader(INITIAL_PRELOADER_STATE, { type: 'REMOVE' }),
    INITIAL_PRELOADER_STATE
  );

  let s = transitionPreloader(INITIAL_PRELOADER_STATE, { type: 'START_SHADER' });
  assert.equal(s.status, 'shader_active');
  s = transitionPreloader(s, { type: 'START_HIDE' });
  assert.equal(s.status, 'hiding');
  s = transitionPreloader(s, { type: 'REMOVE' });
  assert.equal(s.status, 'removed');

  // Skip jumps directly from drawing -> removed
  const skipped = transitionPreloader(INITIAL_PRELOADER_STATE, { type: 'SKIP' });
  assert.equal(skipped.status, 'removed');
  assert.equal(transitionPreloader(skipped, { type: 'START_SHADER' }), skipped);

  // Shader controller transitions
  assert.deepEqual(SHADER_TRANSITIONS.disposed, []);
  let shader = transitionShaderStatus('idle', 'START');
  assert.equal(shader, 'running');
  assert.equal(transitionShaderStatus(shader, 'START'), 'running');
  shader = transitionShaderStatus(shader, 'COMPLETE');
  assert.equal(shader, 'idle');
  shader = transitionShaderStatus(shader, 'CLEANUP');
  assert.equal(shader, 'disposed');
  assert.equal(transitionShaderStatus(shader, 'START'), 'disposed');
});

test('portal state machine guards against stale verification responses and preserves verification behind legal view', () => {
  assert.ok(PORTAL_VERIFICATION_TRANSITIONS.verifying.includes('VERIFY_SUCCEEDED'));
  assert.ok(PORTAL_LEGAL_TRANSITIONS.open.includes('CLOSE_LEGAL'));

  // Ignore VERIFY_SUCCEEDED from idle
  assert.equal(
    transitionPortal(INITIAL_PORTAL_STATE, {
      type: 'VERIFY_SUCCEEDED',
      requestId: 1,
      record: {
        certId: 'CRC-20250812-ABC',
        data: { name: 'A', programme: 'B', issuedOn: 'C', status: 'Valid' },
        qrSvg: null,
        timestamp: 't',
        printTime: 'p',
      },
    }),
    INITIAL_PORTAL_STATE
  );

  // Submit request 1, then supersede with request 2
  let state = transitionPortal(INITIAL_PORTAL_STATE, {
    type: 'SUBMIT_VERIFY',
    requestId: 1,
    candidateId: 'CRC-20250812-AAA',
    isUrl: false,
  });
  state = transitionPortal(state, {
    type: 'SUBMIT_VERIFY',
    requestId: 2,
    candidateId: 'CRC-20250812-BBB',
    isUrl: false,
  });

  // Stale response for request 1 is ignored
  const afterStale = transitionPortal(state, {
    type: 'VERIFY_NOT_FOUND',
    requestId: 1,
    notFound: { displayId: 'CRC-20250812-AAA' },
  });
  assert.equal(afterStale, state);

  // Valid response for request 2 transitions to verified
  state = transitionPortal(state, {
    type: 'VERIFY_SUCCEEDED',
    requestId: 2,
    record: {
      certId: 'CRC-20250812-BBB',
      data: { name: 'Alice', programme: 'Placement', issuedOn: 'June 2026', status: 'Valid' },
      qrSvg: '<svg/>',
      timestamp: 't2',
      printTime: 'p2',
    },
  });
  assert.equal(state.verification.status, 'verified');

  // Opening legal overlay preserves verified state and original returnScrollY
  state = transitionPortal(state, { type: 'OPEN_LEGAL', page: 'privacy', scrollY: 240 });
  assert.equal(state.legal.status, 'open');
  assert.equal(state.legal.returnScrollY, 240);
  assert.equal(state.verification.status, 'verified');

  state = transitionPortal(state, { type: 'OPEN_LEGAL', page: 'terms', scrollY: 0 });
  assert.equal(state.legal.status, 'open');
  if (state.legal.status === 'open') {
    assert.equal(state.legal.page, 'terms');
    assert.equal(state.legal.returnScrollY, 240);
  }

  state = transitionPortal(state, { type: 'CLOSE_LEGAL' });
  assert.equal(state.legal.status, 'closed');
  assert.equal(state.verification.status, 'verified');

  state = transitionPortal(state, { type: 'RESET_SEARCH' });
  assert.equal(state.verification.status, 'idle');
});

test('qr scanner state machine validates session IDs, camera switching, and image decode recovery', () => {
  assert.ok(QR_SCANNER_TRANSITIONS.scanning.includes('SWITCH_CAMERA'));

  let s = transitionQrScanner(INITIAL_QR_SCANNER_STATE, { type: 'START_CAMERA' });
  assert.equal(s.status, 'requesting_camera');
  assert.equal(s.sessionId, 1);

  // Stale sessionId is ignored
  assert.equal(transitionQrScanner(s, { type: 'CAMERA_READY', sessionId: 99 }), s);

  s = transitionQrScanner(s, { type: 'CAMERA_READY', sessionId: 1 });
  assert.equal(s.status, 'scanning');
  assert.equal(canSwitchCameraInState(s), true);

  // Decoding image with no QR preserves ability to switch camera if camera was active
  s = transitionQrScanner(s, { type: 'START_IMAGE_DECODE' });
  assert.equal(s.status, 'decoding_image');
  s = transitionQrScanner(s, { type: 'IMAGE_NO_QR' });
  assert.equal(s.status, 'image_not_found');
  assert.equal(canSwitchCameraInState(s), true);

  s = transitionQrScanner(s, { type: 'SWITCH_CAMERA' });
  assert.equal(s.status, 'requesting_camera');
  assert.equal(s.facingMode, 'user');
  assert.equal(s.sessionId, 2);

  s = transitionQrScanner(s, { type: 'CAMERA_READY', sessionId: 2 });
  assert.equal(s.status, 'scanning');

  s = transitionQrScanner(s, { type: 'QR_DETECTED' });
  assert.equal(s.status, 'closed');
  assert.equal(canSwitchCameraInState(s), false);
});

test('admin auth, ledger, and modal machines enforce allowed transitions', () => {
  assert.ok(ADMIN_AUTH_TRANSITIONS.authenticated.includes('SESSION_TICK'));
  assert.ok(ADMIN_LEDGER_TRANSITIONS.loading.includes('FETCH_SUCCEEDED'));
  assert.ok(ADMIN_MODAL_TRANSITIONS.editing.includes('OPEN_CONFIRM'));

  // Auth lifecycle
  let auth = createInitialAdminAuthState(false, null, false);
  assert.equal(auth.status, 'unauthenticated');
  assert.equal(transitionAdminAuth(auth, { type: 'LOGOUT' }), auth);

  auth = transitionAdminAuth(auth, { type: 'LOGIN_SUBMIT' });
  assert.equal(auth.status, 'authenticating');
  auth = transitionAdminAuth(auth, {
    type: 'LOGIN_SUCCEEDED',
    expiresAt: 10_000,
    nowMs: 4_000,
  });
  assert.equal(auth.status, 'authenticated');
  if (auth.status === 'authenticated') {
    assert.equal(auth.remainingMs, 6_000);
  }
  auth = transitionAdminAuth(auth, { type: 'SESSION_TICK', nowMs: 10_000 });
  assert.equal(auth.status, 'unauthenticated');
  if (auth.status === 'unauthenticated') {
    assert.equal(auth.expiredNotice, true);
  }

  // Ledger lifecycle
  let ledger = transitionAdminLedger(INITIAL_ADMIN_LEDGER_STATE, { type: 'FETCH_START' });
  assert.equal(ledger.status, 'loading');
  ledger = transitionAdminLedger(ledger, {
    type: 'FETCH_SUCCEEDED',
    certificates: [],
    schemaNeedsMigration: false,
  });
  assert.equal(ledger.status, 'ready');
  ledger = transitionAdminLedger(ledger, { type: 'LOOKUP_START' });
  assert.equal(ledger.lookupStatus, 'looking_up');
  ledger = transitionAdminLedger(ledger, { type: 'LOOKUP_FAILED', message: 'Not found' });
  assert.equal(ledger.status, 'error');
  assert.equal(ledger.lookupStatus, 'idle');

  // Modal lifecycle
  let modal = transitionAdminModal(INITIAL_ADMIN_MODAL_STATE, {
    type: 'OPEN_EDIT',
    record: {
      id: 'h',
      certId: 'CRC-20250812-ABC',
      name: 'Alice',
      programme: 'P',
      term: '',
      issuedOn: 'June 2026',
      status: 'Valid',
      notes: '',
      qrSvg: null,
      updatedAt: null,
    },
    form: {
      certId: 'CRC-20250812-ABC',
      name: 'Alice',
      programme: 'P',
      term: '',
      issuedOn: 'June 2026',
      statusPreset: 'Valid',
      customStatus: '',
      notes: '',
    },
  });
  assert.equal(modal.status, 'editing');
  modal = transitionAdminModal(modal, {
    type: 'OPEN_CONFIRM',
    action: {
      type: 'delete',
      title: 'Delete',
      description: 'Confirm',
      payload: { id: 'h' },
      changes: [],
    },
  });
  assert.equal(modal.status, 'confirming');
  modal = transitionAdminModal(modal, { type: 'SET_CONFIRM_TEXT', text: 'confirm' });
  modal = transitionAdminModal(modal, { type: 'SUBMIT_CONFIRM' });
  assert.equal(modal.status, 'submitting');
  // Cannot close normally while submitting, only FORCE_CLOSE / SUBMIT_SUCCEEDED / SUBMIT_FAILED
  assert.equal(transitionAdminModal(modal, { type: 'CLOSE_MODAL' }), modal);
  modal = transitionAdminModal(modal, { type: 'SUBMIT_SUCCEEDED' });
  assert.equal(modal.status, 'closed');
});

test('theme, toast, qr-copy, and in-memory rate-limit machines transition deterministically', () => {
  assert.ok(THEME_TRANSITIONS.initializing.includes('HYDRATE'));
  assert.ok(TOAST_TRANSITIONS.hidden.includes('SHOW'));
  assert.ok(QR_COPY_TRANSITIONS.idle.includes('COPY_SUCCEEDED'));
  assert.ok(RATE_LIMIT_TRANSITIONS.untracked.includes('ATTEMPT'));

  // Theme
  assert.equal(transitionTheme(INITIAL_THEME_STATE, { type: 'TOGGLE' }), INITIAL_THEME_STATE);
  let theme = transitionTheme(INITIAL_THEME_STATE, { type: 'HYDRATE', theme: 'light' });
  assert.equal(theme.status, 'ready');
  theme = transitionTheme(theme, { type: 'TOGGLE' });
  assert.equal(theme.theme, 'dark');
  assert.equal(theme.persist, true);

  // Toast
  let toast = transitionToast(INITIAL_TOAST_STATE, { type: 'HIDE' });
  assert.equal(toast, INITIAL_TOAST_STATE);
  toast = transitionToast(toast, { type: 'SHOW', message: 'Copied!' });
  assert.equal(toast.status, 'visible');
  assert.equal(toast.nonce, 1);
  toast = transitionToast(toast, { type: 'HIDE' });
  assert.equal(toast.status, 'hidden');

  // QR Copy
  let copy = transitionQrCopy(INITIAL_QR_COPY_STATE, { type: 'COPY_SUCCEEDED' });
  assert.equal(copy.status, 'copied');
  copy = transitionQrCopy(copy, { type: 'COPY_RESET' });
  assert.equal(copy.status, 'idle');

  // In-memory rate limit
  const r1 = evaluateMemoryRateLimit(undefined, 1000, 2, 60_000);
  assert.equal(r1.allowed, true);
  assert.equal(r1.entry.count, 1);
  const r2 = evaluateMemoryRateLimit(r1.entry, 2000, 2, 60_000);
  assert.equal(r2.allowed, true);
  assert.equal(r2.status, 'blocked');
  const r3 = evaluateMemoryRateLimit(r2.entry, 3000, 2, 60_000);
  assert.equal(r3.allowed, false);
  const r4 = evaluateMemoryRateLimit(r3.entry, 65_000, 2, 60_000);
  assert.equal(r4.allowed, true);
  assert.equal(r4.entry.count, 1);
});
