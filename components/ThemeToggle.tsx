'use client';

import { useEffect, useReducer } from 'react';
import {
  INITIAL_THEME_STATE,
  transitionTheme,
  type Theme,
} from '@/lib/state-machines/theme';

function getPreferredTheme(): Theme {
  if (typeof window === 'undefined') return 'light';
  try {
    const savedTheme = localStorage.getItem('theme');
    if (savedTheme === 'dark' || savedTheme === 'light') {
      return savedTheme;
    }
  } catch {
    // Ignore storage errors
  }
  return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
    ? 'dark'
    : 'light';
}

export function ThemeToggle() {
  const [state, dispatch] = useReducer(transitionTheme, INITIAL_THEME_STATE);

  useEffect(() => {
    const current = document.documentElement.getAttribute('data-theme');
    const initialTheme: Theme =
      current === 'dark' || current === 'light' ? current : getPreferredTheme();
    dispatch({ type: 'HYDRATE', theme: initialTheme });

    const mediaQuery = window.matchMedia
      ? window.matchMedia('(prefers-color-scheme: dark)')
      : null;

    const handleSystemThemeChange = (e: MediaQueryListEvent) => {
      try {
        if (!localStorage.getItem('theme')) {
          dispatch({ type: 'SYNC_EXTERNAL', theme: e.matches ? 'dark' : 'light' });
        }
      } catch {
        // Ignore storage errors
      }
    };

    if (mediaQuery) {
      if (mediaQuery.addEventListener) {
        mediaQuery.addEventListener('change', handleSystemThemeChange);
      } else if (mediaQuery.addListener) {
        mediaQuery.addListener(handleSystemThemeChange);
      }
    }

    const handleStorage = (e: StorageEvent) => {
      if (e.key === 'theme' && (e.newValue === 'dark' || e.newValue === 'light')) {
        dispatch({ type: 'SYNC_EXTERNAL', theme: e.newValue });
      }
    };
    window.addEventListener('storage', handleStorage);

    return () => {
      if (mediaQuery) {
        if (mediaQuery.removeEventListener) {
          mediaQuery.removeEventListener('change', handleSystemThemeChange);
        } else if (mediaQuery.removeListener) {
          mediaQuery.removeListener(handleSystemThemeChange);
        }
      }
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  useEffect(() => {
    if (state.status !== 'ready') return;
    document.documentElement.setAttribute('data-theme', state.theme);
    if (state.persist) {
      try {
        localStorage.setItem('theme', state.theme);
      } catch {
        // Ignore storage errors
      }
    }
  }, [state.status, state.theme, state.persist]);

  const toggleTheme = () => {
    dispatch({ type: 'TOGGLE' });
  };

  const isDark = state.status === 'ready' && state.theme === 'dark';

  return (
    <button
      type="button"
      className="theme-toggle-btn"
      id="theme-toggle-btn"
      aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
      title={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
      aria-pressed={isDark ? 'true' : 'false'}
      onClick={toggleTheme}
    >
      <span className="theme-icon-slot theme-icon-sun" aria-hidden="true">
        <svg
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <circle cx="12" cy="12" r="5" />
          <line x1="12" y1="1" x2="12" y2="3" />
          <line x1="12" y1="21" x2="12" y2="23" />
          <line x1="4.22" y1="4.22" x2="5.64" y2="5.64" />
          <line x1="18.36" y1="18.36" x2="19.78" y2="19.78" />
          <line x1="1" y1="12" x2="3" y2="12" />
          <line x1="21" y1="12" x2="23" y2="12" />
          <line x1="4.22" y1="19.78" x2="5.64" y2="18.36" />
          <line x1="18.36" y1="5.64" x2="19.78" y2="4.22" />
        </svg>
      </span>
      <span className="theme-icon-slot theme-icon-moon" aria-hidden="true">
        <svg
          width="19"
          height="19"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
        </svg>
      </span>
    </button>
  );
}
