'use client';

import type React from 'react';
import Link from 'next/link';
import { openMailtoOrGmail } from '@/lib/verification';

interface FooterProps {
  activeLegal?: 'privacy' | 'terms' | null;
  onOpenLegal?: (page: 'privacy' | 'terms') => void;
}

export function Footer({ activeLegal = null, onOpenLegal }: FooterProps) {
  const handleLegalClick = (page: 'privacy' | 'terms') => (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (onOpenLegal) {
      e.preventDefault();
      onOpenLegal(page);
    }
  };

  const handleMailClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    openMailtoOrGmail('mailto:crcdmu.manipur@gmail.com');
  };

  return (
    <footer className="site-footer">
      <div className="footer-left">
        <img src="/logo.svg" alt="CR&PC Logo" className="footer-logo-img" />
        <div className="footer-text">
          <strong>Campus Recruitment &amp; Placement Cell</strong>
          <span>Imphal, Manipur, India</span>
        </div>
      </div>
      <div className="footer-center">&copy; 2026 CR&amp;PC, DMU. All rights reserved.</div>
      <div className="footer-right">
        {onOpenLegal ? (
          <>
            <a
              href="/privacy"
              style={activeLegal === 'privacy' ? { color: 'white' } : undefined}
              onClick={handleLegalClick('privacy')}
            >
              Privacy Policy
            </a>
            <a
              href="/terms"
              style={activeLegal === 'terms' ? { color: 'white' } : undefined}
              onClick={handleLegalClick('terms')}
            >
              Terms of Use
            </a>
          </>
        ) : (
          <>
            <Link
              href="/privacy"
              style={activeLegal === 'privacy' ? { color: 'white' } : undefined}
            >
              Privacy Policy
            </Link>
            <Link
              href="/terms"
              style={activeLegal === 'terms' ? { color: 'white' } : undefined}
            >
              Terms of Use
            </Link>
          </>
        )}
        <a
          href="mailto:crcdmu.manipur@gmail.com"
          className="mailto-fallback"
          onClick={handleMailClick}
        >
          Contact Us
        </a>
      </div>
    </footer>
  );
}
