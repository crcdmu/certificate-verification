'use client';

import type React from 'react';
import Link from 'next/link';
import { HeaderMenu } from './HeaderMenu';
import { ThemeToggle } from './ThemeToggle';

interface HeaderProps {
  brandCase?: 'upper' | 'title';
  showBackLink?: boolean;
  onBackClick?: (e: React.MouseEvent<HTMLAnchorElement>) => void;
  standaloneLegalBack?: boolean;
}

export function Header({
  brandCase = 'upper',
  showBackLink = false,
  onBackClick,
  standaloneLegalBack = false,
}: HeaderProps) {
  const handleStandaloneBack = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (onBackClick) {
      onBackClick(e);
      return;
    }
    if (!standaloneLegalBack) return;

    try {
      if (window.history.length > 1 && sessionStorage.getItem('app_initialized')) {
        e.preventDefault();
        window.history.back();
        return;
      }
      sessionStorage.setItem('skip_preloader', 'true');
    } catch {
      // Ignore sessionStorage errors
    }
  };

  return (
    <header className="top-nav">
      <div className="logo-area">
        <img src="/logo.svg" alt="CR&PC Logo" className="header-logo" />
        <div className="brand-text">
          <strong>{brandCase === 'upper' ? 'CAMPUS RECRUITMENT &' : 'Campus Recruitment &'}</strong>
          <span>{brandCase === 'upper' ? 'PLACEMENT CELL' : 'Placement Cell'}</span>
          <small>Learn, Labour and Serve</small>
        </div>
      </div>
      <div className="nav-actions">
        <ThemeToggle />
        {!showBackLink ? (
          <div className="header-badge" id="header-badge">
            <svg
              width="32"
              height="32"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.25"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
              <polyline points="9 12 11 14 15 10" />
            </svg>
            <div className="badge-text">
              <strong>CR&amp;PC Records</strong>
              <span>Officially Verified</span>
            </div>
          </div>
        ) : null}
        {standaloneLegalBack ? (
          <Link href="/" className="back-link" onClick={handleStandaloneBack}>
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <line x1="19" y1="12" x2="5" y2="12" />
              <polyline points="12 19 5 12 12 5" />
            </svg>
            <span className="back-text-full">Back to Verification</span>
            <span className="back-text-short">Back</span>
          </Link>
        ) : (
          <a
            href="/"
            className="back-link"
            id="legal-back-btn"
            style={{ display: showBackLink ? 'inline-flex' : 'none' }}
            onClick={handleStandaloneBack}
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <line x1="19" y1="12" x2="5" y2="12" />
              <polyline points="12 19 5 12 12 5" />
            </svg>
            <span className="back-text-full">Back to Verification</span>
            <span className="back-text-short">Back</span>
          </a>
        )}
        <HeaderMenu />
      </div>
    </header>
  );
}
