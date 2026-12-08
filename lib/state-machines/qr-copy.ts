import { isTransitionAllowed, type TransitionMap } from './core.ts';

export type QrCopyStatus = 'idle' | 'copied' | 'error';

export type QrCopyState =
  | { status: 'idle' }
  | { status: 'copied' }
  | { status: 'error'; message: string };

export type QrCopyEvent =
  | { type: 'COPY_SUCCEEDED' }
  | { type: 'COPY_RESET' }
  | { type: 'COPY_FAILED'; message: string }
  | { type: 'CLEAR_ERROR' };

export const QR_COPY_TRANSITIONS: TransitionMap<QrCopyStatus, QrCopyEvent['type']> = {
  idle: ['COPY_SUCCEEDED', 'COPY_FAILED'],
  copied: ['COPY_SUCCEEDED', 'COPY_RESET', 'COPY_FAILED'],
  error: ['COPY_SUCCEEDED', 'CLEAR_ERROR'],
};

export const INITIAL_QR_COPY_STATE: QrCopyState = { status: 'idle' };

/** Pure state transition for copying a generated QR verification URL. */
export function transitionQrCopy(state: QrCopyState, event: QrCopyEvent): QrCopyState {
  if (!isTransitionAllowed(QR_COPY_TRANSITIONS, state.status, event.type)) {
    return state;
  }

  switch (event.type) {
    case 'COPY_SUCCEEDED':
      return { status: 'copied' };
    case 'COPY_RESET':
    case 'CLEAR_ERROR':
      return { status: 'idle' };
    case 'COPY_FAILED':
      return { status: 'error', message: event.message };
  }
}
