import type { AdminCertificateRecord } from '../admin-certificates.ts';
import { isTransitionAllowed, type TransitionMap } from './core.ts';

export type AdminTab = 'certificates' | 'add' | 'qr' | 'history';

export interface CertificateFormState {
  certId: string;
  name: string;
  programme: string;
  term: string;
  issuedOn: string;
  statusPreset: string;
  customStatus: string;
  notes: string;
}

export type PendingAction =
  | {
      type: 'create';
      title: string;
      description: string;
      payload: {
        certId: string;
        name: string;
        programme: string;
        term: string;
        issuedOn: string;
        status: string;
        notes: string;
      };
      changes: Array<{ label: string; from?: string; to: string }>;
    }
  | {
      type: 'update';
      title: string;
      description: string;
      payload: {
        id: string;
        certId: string;
        name: string;
        programme: string;
        term: string;
        issuedOn: string;
        status: string;
        notes: string;
      };
      changes: Array<{ label: string; from?: string; to: string }>;
    }
  | {
      type: 'delete';
      title: string;
      description: string;
      payload: {
        id: string;
      };
      changes: Array<{ label: string; from?: string; to: string }>;
    };

// ---------------------------------------------------------------------------
// 1. Admin Auth & Session State Machine
// ---------------------------------------------------------------------------

export type AdminAuthStatus = 'unauthenticated' | 'authenticating' | 'authenticated';

export type AdminAuthState =
  | { status: 'unauthenticated'; expiredNotice: boolean; error: string }
  | { status: 'authenticating' }
  | { status: 'authenticated'; expiresAt: number; remainingMs: number };

export type AdminAuthEvent =
  | { type: 'LOGIN_SUBMIT' }
  | { type: 'LOGIN_SUCCEEDED'; expiresAt: number; nowMs: number }
  | { type: 'LOGIN_FAILED'; message: string }
  | { type: 'CLEAR_LOGIN_ERROR' }
  | { type: 'SESSION_TICK'; nowMs: number }
  | { type: 'EXPIRE_SESSION'; showExpiredBanner: boolean }
  | { type: 'LOGOUT' };

export const ADMIN_AUTH_TRANSITIONS: TransitionMap<
  AdminAuthStatus,
  AdminAuthEvent['type']
> = {
  unauthenticated: ['LOGIN_SUBMIT', 'CLEAR_LOGIN_ERROR'],
  authenticating: ['LOGIN_SUCCEEDED', 'LOGIN_FAILED'],
  authenticated: ['SESSION_TICK', 'EXPIRE_SESSION', 'LOGOUT'],
};

export function createInitialAdminAuthState(
  initialAuthenticated: boolean,
  initialExpiresAt: number | null,
  initialExpiredNotice: boolean,
  nowMs: number = 0
): AdminAuthState {
  if (initialAuthenticated && initialExpiresAt) {
    return {
      status: 'authenticated',
      expiresAt: initialExpiresAt,
      remainingMs: nowMs > 0 ? Math.max(0, initialExpiresAt - nowMs) : 0,
    };
  }
  return {
    status: 'unauthenticated',
    expiredNotice: initialExpiredNotice,
    error: '',
  };
}

/** Pure state transition for admin authentication and 30-minute session countdown. */
export function transitionAdminAuth(
  state: AdminAuthState,
  event: AdminAuthEvent
): AdminAuthState {
  if (!isTransitionAllowed(ADMIN_AUTH_TRANSITIONS, state.status, event.type)) {
    return state;
  }

  switch (event.type) {
    case 'LOGIN_SUBMIT':
      return { status: 'authenticating' };
    case 'LOGIN_SUCCEEDED':
      return {
        status: 'authenticated',
        expiresAt: event.expiresAt,
        remainingMs: Math.max(0, event.expiresAt - event.nowMs),
      };
    case 'LOGIN_FAILED':
      return {
        status: 'unauthenticated',
        expiredNotice: false,
        error: event.message,
      };
    case 'CLEAR_LOGIN_ERROR':
      if (state.status !== 'unauthenticated' || !state.error) return state;
      return { ...state, error: '' };
    case 'SESSION_TICK': {
      if (state.status !== 'authenticated') return state;
      const diff = state.expiresAt - event.nowMs;
      if (diff <= 0) {
        return { status: 'unauthenticated', expiredNotice: true, error: '' };
      }
      return { ...state, remainingMs: diff };
    }
    case 'EXPIRE_SESSION':
      return {
        status: 'unauthenticated',
        expiredNotice: event.showExpiredBanner,
        error: '',
      };
    case 'LOGOUT':
      return {
        status: 'unauthenticated',
        expiredNotice: false,
        error: '',
      };
  }
}

// ---------------------------------------------------------------------------
// 2. Admin Certificate Ledger Fetch & Lookup State Machine
// ---------------------------------------------------------------------------

export type AdminLedgerStatus =
  | 'idle'
  | 'loading'
  | 'ready'
  | 'unconfigured'
  | 'error';

export type LookupStatus = 'idle' | 'looking_up';

export interface AdminLedgerState {
  status: AdminLedgerStatus;
  certificates: AdminCertificateRecord[];
  schemaNeedsMigration: boolean;
  errorMessage: string;
  lookupStatus: LookupStatus;
}

export type AdminLedgerEvent =
  | { type: 'FETCH_START' }
  | {
      type: 'FETCH_SUCCEEDED';
      certificates: AdminCertificateRecord[];
      schemaNeedsMigration: boolean;
    }
  | { type: 'FETCH_UNCONFIGURED'; message: string }
  | { type: 'FETCH_FAILED'; message: string }
  | { type: 'LOOKUP_START' }
  | { type: 'LOOKUP_SUCCEEDED' }
  | { type: 'LOOKUP_FAILED'; message: string }
  | { type: 'MARK_SCHEMA_NEEDS_MIGRATION' }
  | { type: 'RESET' };

export const ADMIN_LEDGER_TRANSITIONS: TransitionMap<
  AdminLedgerStatus,
  AdminLedgerEvent['type']
> = {
  idle: ['FETCH_START', 'RESET'],
  loading: ['FETCH_SUCCEEDED', 'FETCH_UNCONFIGURED', 'FETCH_FAILED', 'RESET'],
  ready: [
    'FETCH_START',
    'LOOKUP_START',
    'LOOKUP_SUCCEEDED',
    'LOOKUP_FAILED',
    'MARK_SCHEMA_NEEDS_MIGRATION',
    'RESET',
  ],
  unconfigured: ['FETCH_START', 'RESET'],
  error: [
    'FETCH_START',
    'LOOKUP_START',
    'LOOKUP_SUCCEEDED',
    'LOOKUP_FAILED',
    'MARK_SCHEMA_NEEDS_MIGRATION',
    'RESET',
  ],
};

export const INITIAL_ADMIN_LEDGER_STATE: AdminLedgerState = {
  status: 'idle',
  certificates: [],
  schemaNeedsMigration: false,
  errorMessage: '',
  lookupStatus: 'idle',
};

/** Pure state transition for fetching and looking up admin certificate records. */
export function transitionAdminLedger(
  state: AdminLedgerState,
  event: AdminLedgerEvent
): AdminLedgerState {
  if (!isTransitionAllowed(ADMIN_LEDGER_TRANSITIONS, state.status, event.type)) {
    return state;
  }

  switch (event.type) {
    case 'FETCH_START':
      return { ...state, status: 'loading', errorMessage: '' };
    case 'FETCH_SUCCEEDED':
      return {
        ...state,
        status: 'ready',
        certificates: event.certificates,
        schemaNeedsMigration: event.schemaNeedsMigration,
        errorMessage: '',
      };
    case 'FETCH_UNCONFIGURED':
      return {
        status: 'unconfigured',
        certificates: [],
        schemaNeedsMigration: state.schemaNeedsMigration,
        errorMessage: event.message,
        lookupStatus: 'idle',
      };
    case 'FETCH_FAILED':
      return {
        ...state,
        status: 'error',
        errorMessage: event.message,
      };
    case 'LOOKUP_START':
      return {
        ...state,
        errorMessage: '',
        lookupStatus: 'looking_up',
      };
    case 'LOOKUP_SUCCEEDED':
      return {
        ...state,
        status: 'ready',
        errorMessage: '',
        lookupStatus: 'idle',
      };
    case 'LOOKUP_FAILED':
      return {
        ...state,
        status: 'error',
        errorMessage: event.message,
        lookupStatus: 'idle',
      };
    case 'MARK_SCHEMA_NEEDS_MIGRATION':
      return { ...state, schemaNeedsMigration: true };
    case 'RESET':
      return INITIAL_ADMIN_LEDGER_STATE;
  }
}

// ---------------------------------------------------------------------------
// 3. Admin Edit & Type-"confirm" Modal Workflow State Machine
// ---------------------------------------------------------------------------

export type AdminModalStatus = 'closed' | 'editing' | 'confirming' | 'submitting';

export type AdminModalState =
  | { status: 'closed' }
  | {
      status: 'editing';
      record: AdminCertificateRecord;
      form: CertificateFormState;
      error: string;
    }
  | {
      status: 'confirming';
      action: PendingAction;
      confirmText: string;
      error: string;
    }
  | {
      status: 'submitting';
      action: PendingAction;
      confirmText: string;
    };

export type AdminModalEvent =
  | { type: 'OPEN_EDIT'; record: AdminCertificateRecord; form: CertificateFormState }
  | {
      type: 'UPDATE_EDIT_FORM';
      updater: (prev: CertificateFormState) => CertificateFormState;
    }
  | { type: 'SET_EDIT_ERROR'; message: string }
  | { type: 'OPEN_CONFIRM'; action: PendingAction }
  | { type: 'SET_CONFIRM_TEXT'; text: string }
  | { type: 'SET_CONFIRM_ERROR'; message: string }
  | { type: 'SUBMIT_CONFIRM' }
  | { type: 'SUBMIT_FAILED'; message: string }
  | { type: 'SUBMIT_SUCCEEDED' }
  | { type: 'CLOSE_MODAL' }
  | { type: 'FORCE_CLOSE' };

export const ADMIN_MODAL_TRANSITIONS: TransitionMap<
  AdminModalStatus,
  AdminModalEvent['type']
> = {
  closed: ['OPEN_EDIT', 'OPEN_CONFIRM', 'FORCE_CLOSE'],
  editing: [
    'UPDATE_EDIT_FORM',
    'SET_EDIT_ERROR',
    'OPEN_CONFIRM',
    'CLOSE_MODAL',
    'FORCE_CLOSE',
  ],
  confirming: [
    'SET_CONFIRM_TEXT',
    'SET_CONFIRM_ERROR',
    'SUBMIT_CONFIRM',
    'CLOSE_MODAL',
    'FORCE_CLOSE',
  ],
  submitting: ['SUBMIT_SUCCEEDED', 'SUBMIT_FAILED', 'FORCE_CLOSE'],
};

export const INITIAL_ADMIN_MODAL_STATE: AdminModalState = { status: 'closed' };

/** Pure state transition for the edit dialog -> confirmation dialog -> mutation workflow. */
export function transitionAdminModal(
  state: AdminModalState,
  event: AdminModalEvent
): AdminModalState {
  if (!isTransitionAllowed(ADMIN_MODAL_TRANSITIONS, state.status, event.type)) {
    return state;
  }

  switch (event.type) {
    case 'OPEN_EDIT':
      return {
        status: 'editing',
        record: event.record,
        form: event.form,
        error: '',
      };
    case 'UPDATE_EDIT_FORM':
      if (state.status !== 'editing') return state;
      return {
        ...state,
        form: event.updater(state.form),
      };
    case 'SET_EDIT_ERROR':
      if (state.status !== 'editing') return state;
      return { ...state, error: event.message };
    case 'OPEN_CONFIRM':
      return {
        status: 'confirming',
        action: event.action,
        confirmText: '',
        error: '',
      };
    case 'SET_CONFIRM_TEXT':
      if (state.status !== 'confirming') return state;
      return { ...state, confirmText: event.text, error: '' };
    case 'SET_CONFIRM_ERROR':
      if (state.status !== 'confirming') return state;
      return { ...state, error: event.message };
    case 'SUBMIT_CONFIRM':
      if (state.status !== 'confirming') return state;
      return {
        status: 'submitting',
        action: state.action,
        confirmText: state.confirmText,
      };
    case 'SUBMIT_FAILED':
      if (state.status !== 'submitting') return state;
      return {
        status: 'confirming',
        action: state.action,
        confirmText: state.confirmText,
        error: event.message,
      };
    case 'SUBMIT_SUCCEEDED':
    case 'CLOSE_MODAL':
    case 'FORCE_CLOSE':
      return { status: 'closed' };
  }
}
