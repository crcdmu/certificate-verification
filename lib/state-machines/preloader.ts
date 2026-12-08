import { isTransitionAllowed, type TransitionMap } from './core.ts';

export type PreloaderStatus = 'drawing' | 'shader_active' | 'hiding' | 'removed';

export interface PreloaderState {
  status: PreloaderStatus;
}

export type PreloaderEvent =
  | { type: 'SKIP' }
  | { type: 'START_SHADER' }
  | { type: 'START_HIDE' }
  | { type: 'REMOVE' };

export const PRELOADER_TRANSITIONS: TransitionMap<
  PreloaderStatus,
  PreloaderEvent['type']
> = {
  drawing: ['SKIP', 'START_SHADER'],
  shader_active: ['START_HIDE'],
  hiding: ['REMOVE'],
  removed: [],
};

export const INITIAL_PRELOADER_STATE: PreloaderState = {
  status: 'drawing',
};

/** Pure state transition for the preloader animation and dismissal lifecycle. */
export function transitionPreloader(
  state: PreloaderState,
  event: PreloaderEvent
): PreloaderState {
  if (!isTransitionAllowed(PRELOADER_TRANSITIONS, state.status, event.type)) {
    return state;
  }

  switch (event.type) {
    case 'SKIP':
    case 'REMOVE':
      return { status: 'removed' };
    case 'START_SHADER':
      return { status: 'shader_active' };
    case 'START_HIDE':
      return { status: 'hiding' };
  }
}

export type ShaderStatus = 'idle' | 'running' | 'disposed';

export type ShaderEvent = 'START' | 'COMPLETE' | 'CLEANUP';

export const SHADER_TRANSITIONS: TransitionMap<ShaderStatus, ShaderEvent> = {
  idle: ['START', 'CLEANUP'],
  running: ['COMPLETE', 'CLEANUP'],
  disposed: [],
};

/** Pure state transition for the WebGL preloader shader controller lifecycle. */
export function transitionShaderStatus(
  status: ShaderStatus,
  event: ShaderEvent
): ShaderStatus {
  if (!isTransitionAllowed(SHADER_TRANSITIONS, status, event)) {
    return status;
  }

  switch (event) {
    case 'START':
      return 'running';
    case 'COMPLETE':
      return 'idle';
    case 'CLEANUP':
      return 'disposed';
  }
}
