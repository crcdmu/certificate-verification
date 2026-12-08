import type { CertificateData } from '../verification.ts';
import { isTransitionAllowed, type TransitionMap } from './core.ts';

export interface VerifiedRecord {
  data: CertificateData;
  certId: string;
  qrSvg: string | null;
  timestamp: string;
  printTime: string;
}

export interface NotFoundState {
  displayId: string;
  customMessage?: string;
}

export type LegalPage = 'privacy' | 'terms';

export type VerificationStatus =
  | 'idle'
  | 'verifying'
  | 'verified'
  | 'not_found'
  | 'error';

export type VerificationState =
  | { status: 'idle' }
  | { status: 'verifying'; requestId: number; candidateId: string; isUrl: boolean }
  | { status: 'verified'; record: VerifiedRecord }
  | { status: 'not_found'; notFound: NotFoundState }
  | { status: 'error'; message: string };

export type LegalViewStatus = 'closed' | 'open';

export type LegalViewState =
  | { status: 'closed' }
  | { status: 'open'; page: LegalPage; returnScrollY: number };

export interface PortalState {
  verification: VerificationState;
  legal: LegalViewState;
}

export type PortalVerificationEvent =
  | { type: 'SUBMIT_VERIFY'; requestId: number; candidateId: string; isUrl: boolean }
  | { type: 'VERIFY_SUCCEEDED'; requestId: number; record: VerifiedRecord }
  | { type: 'VERIFY_NOT_FOUND'; requestId: number; notFound: NotFoundState }
  | { type: 'VERIFY_FAILED'; requestId: number; message: string }
  | { type: 'BACK_TO_SEARCH' }
  | { type: 'RESET_SEARCH' };

export type PortalLegalEvent =
  | { type: 'OPEN_LEGAL'; page: LegalPage; scrollY: number }
  | { type: 'CLOSE_LEGAL' };

export type PortalEvent = PortalVerificationEvent | PortalLegalEvent;

export const PORTAL_VERIFICATION_TRANSITIONS: TransitionMap<
  VerificationStatus,
  PortalVerificationEvent['type']
> = {
  idle: ['SUBMIT_VERIFY'],
  verifying: [
    'SUBMIT_VERIFY',
    'VERIFY_SUCCEEDED',
    'VERIFY_NOT_FOUND',
    'VERIFY_FAILED',
    'RESET_SEARCH',
  ],
  verified: ['SUBMIT_VERIFY', 'RESET_SEARCH'],
  not_found: ['SUBMIT_VERIFY', 'BACK_TO_SEARCH', 'RESET_SEARCH'],
  error: ['SUBMIT_VERIFY', 'BACK_TO_SEARCH', 'RESET_SEARCH'],
};

export const PORTAL_LEGAL_TRANSITIONS: TransitionMap<
  LegalViewStatus,
  PortalLegalEvent['type']
> = {
  closed: ['OPEN_LEGAL'],
  open: ['OPEN_LEGAL', 'CLOSE_LEGAL'],
};

export const INITIAL_PORTAL_STATE: PortalState = {
  verification: { status: 'idle' },
  legal: { status: 'closed' },
};

function transitionVerification(
  state: VerificationState,
  event: PortalVerificationEvent
): VerificationState {
  if (!isTransitionAllowed(PORTAL_VERIFICATION_TRANSITIONS, state.status, event.type)) {
    return state;
  }

  switch (event.type) {
    case 'SUBMIT_VERIFY':
      return {
        status: 'verifying',
        requestId: event.requestId,
        candidateId: event.candidateId,
        isUrl: event.isUrl,
      };
    case 'VERIFY_SUCCEEDED':
      if (state.status !== 'verifying' || state.requestId !== event.requestId) {
        return state;
      }
      return { status: 'verified', record: event.record };
    case 'VERIFY_NOT_FOUND':
      if (state.status !== 'verifying' || state.requestId !== event.requestId) {
        return state;
      }
      return { status: 'not_found', notFound: event.notFound };
    case 'VERIFY_FAILED':
      if (state.status !== 'verifying' || state.requestId !== event.requestId) {
        return state;
      }
      return { status: 'error', message: event.message };
    case 'BACK_TO_SEARCH':
    case 'RESET_SEARCH':
      return { status: 'idle' };
  }
}

function transitionLegal(state: LegalViewState, event: PortalLegalEvent): LegalViewState {
  if (!isTransitionAllowed(PORTAL_LEGAL_TRANSITIONS, state.status, event.type)) {
    return state;
  }

  switch (event.type) {
    case 'OPEN_LEGAL':
      return {
        status: 'open',
        page: event.page,
        returnScrollY: state.status === 'open' ? state.returnScrollY : event.scrollY,
      };
    case 'CLOSE_LEGAL':
      return { status: 'closed' };
  }
}

/** Pure state transition for the verification portal lifecycle and legal view overlay. */
export function transitionPortal(state: PortalState, event: PortalEvent): PortalState {
  if (event.type === 'OPEN_LEGAL' || event.type === 'CLOSE_LEGAL') {
    const nextLegal = transitionLegal(state.legal, event);
    return nextLegal === state.legal ? state : { ...state, legal: nextLegal };
  }

  const nextVerification = transitionVerification(state.verification, event);
  return nextVerification === state.verification
    ? state
    : { ...state, verification: nextVerification };
}
