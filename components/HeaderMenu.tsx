'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

export function HeaderMenu() {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const pathname = usePathname();
  const isAdminPage = pathname === '/admin';

  useEffect(() => {
    if (!isOpen) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setIsOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsOpen(false);
        buttonRef.current?.focus();
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  return (
    <div className="header-menu" ref={containerRef}>
      <button
        ref={buttonRef}
        type="button"
        className="header-menu-btn"
        id="header-menu-btn"
        aria-label="More options"
        title="More options"
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-controls="header-menu-dropdown"
        onClick={() => setIsOpen((prev) => !prev)}
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="currentColor"
          aria-hidden="true"
        >
          <circle cx="12" cy="5" r="2" />
          <circle cx="12" cy="12" r="2" />
          <circle cx="12" cy="19" r="2" />
        </svg>
      </button>

      {isOpen ? (
        <div
          id="header-menu-dropdown"
          className="header-menu-dropdown"
          role="menu"
          aria-labelledby="header-menu-btn"
        >
          <Link
            href="/admin"
            role="menuitem"
            className={`header-menu-item${isAdminPage ? ' active' : ''}`}
            aria-current={isAdminPage ? 'page' : undefined}
            onClick={() => setIsOpen(false)}
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
              <path d="M9.5 12l1.8 1.8 3.7-3.8" />
            </svg>
            <span>Admin Panel</span>
          </Link>
        </div>
      ) : null}
    </div>
  );
}
