'use client';

import { useCallback, useEffect, useReducer } from 'react';
import { INITIAL_TOAST_STATE, transitionToast } from '@/lib/state-machines/toast';

/** Manages toast notification state with an explicit visibility/auto-dismiss state machine. */
export function useToast(durationMs = 3000) {
  const [state, dispatch] = useReducer(transitionToast, INITIAL_TOAST_STATE);

  const showToast = useCallback((message: string) => {
    dispatch({ type: 'SHOW', message });
  }, []);

  const hideToast = useCallback(() => {
    dispatch({ type: 'HIDE' });
  }, []);

  useEffect(() => {
    if (state.status !== 'visible') return;
    const timer = setTimeout(() => {
      dispatch({ type: 'HIDE' });
    }, durationMs);
    return () => clearTimeout(timer);
  }, [state.status, state.nonce, durationMs]);

  return {
    toastMessage: state.message,
    toastVisible: state.status === 'visible',
    showToast,
    hideToast,
  };
}
