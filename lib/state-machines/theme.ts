import { isTransitionAllowed, type TransitionMap } from './core.ts';

export type Theme = 'light' | 'dark';
export type ThemeStatus = 'initializing' | 'ready';

export interface ThemeState {
  status: ThemeStatus;
  theme: Theme;
  persist: boolean;
}

export type ThemeEvent =
  | { type: 'HYDRATE'; theme: Theme }
  | { type: 'TOGGLE' }
  | { type: 'SYNC_EXTERNAL'; theme: Theme };

export const THEME_TRANSITIONS: TransitionMap<ThemeStatus, ThemeEvent['type']> = {
  initializing: ['HYDRATE'],
  ready: ['TOGGLE', 'SYNC_EXTERNAL'],
};

export const INITIAL_THEME_STATE: ThemeState = {
  status: 'initializing',
  theme: 'light',
  persist: false,
};

/** Pure state transition for theme hydration, user toggling, and external sync. */
export function transitionTheme(state: ThemeState, event: ThemeEvent): ThemeState {
  if (!isTransitionAllowed(THEME_TRANSITIONS, state.status, event.type)) {
    return state;
  }

  switch (event.type) {
    case 'HYDRATE':
      return { status: 'ready', theme: event.theme, persist: false };
    case 'TOGGLE':
      return {
        status: 'ready',
        theme: state.theme === 'dark' ? 'light' : 'dark',
        persist: true,
      };
    case 'SYNC_EXTERNAL':
      return { status: 'ready', theme: event.theme, persist: false };
  }
}
