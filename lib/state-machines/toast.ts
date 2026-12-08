import { isTransitionAllowed, type TransitionMap } from './core.ts';

export type ToastStatus = 'hidden' | 'visible';

export interface ToastState {
  status: ToastStatus;
  message: string;
  nonce: number;
}

export type ToastEvent =
  | { type: 'SHOW'; message: string }
  | { type: 'HIDE' };

export const TOAST_TRANSITIONS: TransitionMap<ToastStatus, ToastEvent['type']> = {
  hidden: ['SHOW'],
  visible: ['SHOW', 'HIDE'],
};

export const INITIAL_TOAST_STATE: ToastState = {
  status: 'hidden',
  message: '',
  nonce: 0,
};

/** Pure state transition for toast notification visibility and auto-dismiss lifecycle. */
export function transitionToast(state: ToastState, event: ToastEvent): ToastState {
  if (!isTransitionAllowed(TOAST_TRANSITIONS, state.status, event.type)) {
    return state;
  }

  switch (event.type) {
    case 'SHOW':
      return {
        status: 'visible',
        message: event.message,
        nonce: state.nonce + 1,
      };
    case 'HIDE':
      return {
        status: 'hidden',
        message: state.message,
        nonce: state.nonce,
      };
  }
}
