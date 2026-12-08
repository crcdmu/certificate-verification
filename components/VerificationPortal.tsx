'use client';

import type React from 'react';
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { compactCertificateUrl } from '@/lib/qr/certificate';
import { isSafeQrSvg, toSVG } from '@/lib/qr/svg';
import {
  INITIAL_PORTAL_STATE,
  transitionPortal,
  type LegalPage,
} from '@/lib/state-machines/portal';
import { Footer } from './Footer';
import { Header } from './Header';
import { PrivacyPolicyContent, TermsOfUseContent } from './LegalContent';
import { Preloader } from './Preloader';
import { QrScannerModal } from './QrScannerModal';
import { useToast } from './useToast';
import {
  formatCertificateInput,
  mapCertificateStatus,
  openMailtoOrGmail,
  type VerifyApiResponse,
} from '@/lib/verification';

function smoothScrollTo(targetPosition: number, duration: number) {
  if (
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  ) {
    window.scrollTo(0, targetPosition);
    return;
  }

  const startPosition = window.scrollY;
  const distance = targetPosition - startPosition;
  let startTime: number | null = null;

  function animation(currentTime: number) {
    if (startTime === null) startTime = currentTime;
    const timeElapsed = currentTime - startTime;
    const progress = Math.min(timeElapsed / duration, 1);

    const easeInOutCubic =
      progress < 0.5 ? 4 * progress * progress * progress : 1 - Math.pow(-2 * progress + 2, 3) / 2;

    window.scrollTo(0, startPosition + distance * easeInOutCubic);

    if (timeElapsed < duration) {
      requestAnimationFrame(animation);
    }
  }

  requestAnimationFrame(animation);
}

const PORTAL_TITLE = 'Certificate Verification | CR&PC, Dhanamanjuri University';

export function VerificationPortal() {
  const [transitionActive, setTransitionActive] = useState(false);
  const [certIdInput, setCertIdInput] = useState('');
  const [portalState, dispatchPortal] = useReducer(transitionPortal, INITIAL_PORTAL_STATE);
  const [qrModalOpen, setQrModalOpen] = useState(false);
  const { toastMessage, toastVisible, showToast } = useToast(3000);

  const heroSideRef = useRef<HTMLElement | null>(null);
  const formSideRef = useRef<HTMLElement | null>(null);
  const certInputRef = useRef<HTMLInputElement | null>(null);
  const statusHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const backToSearchBtnRef = useRef<HTMLButtonElement | null>(null);
  const nextRequestIdRef = useRef(0);

  const verifiedRecord =
    portalState.verification.status === 'verified' ? portalState.verification.record : null;
  const notFound =
    portalState.verification.status === 'not_found' ? portalState.verification.notFound : null;
  const statusError =
    portalState.verification.status === 'error' ? portalState.verification.message : '';
  const isLoading = portalState.verification.status === 'verifying';
  const loadingLabel =
    portalState.verification.status === 'verifying'
      ? portalState.verification.isUrl
        ? 'Resolving QR Certificate...'
        : 'Querying Records...'
      : 'Verify Certificate';
  const legalPage = portalState.legal.status === 'open' ? portalState.legal.page : null;

  const triggerMobileAutoScroll = useCallback((force = false) => {
    const urlParams = new URLSearchParams(window.location.search);

    if ((force || !urlParams.get('id')) && window.innerWidth <= 1024) {
      setTimeout(
        () => {
          if (force || window.scrollY < 40) {
            const formSection = formSideRef.current;
            if (formSection && formSection.style.display !== 'none') {
              const targetY = formSection.getBoundingClientRect().top + window.scrollY;
              smoothScrollTo(targetY, force ? 800 : 1200);
            }
          }
        },
        force ? 120 : 300
      );
    }
  }, []);

  const runVerification = useCallback(async (candidateId: string) => {
    const rawInput = (candidateId || '').trim();
    const isUrl = /^https?:\/\//i.test(rawInput);
    const cleanId = isUrl ? rawInput : rawInput.toUpperCase();
    const requestId = ++nextRequestIdRef.current;

    dispatchPortal({ type: 'SUBMIT_VERIFY', requestId, candidateId: cleanId, isUrl });

    try {
      const response = await fetch('/api/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ certificateId: cleanId }),
      });

      if (
        !response.ok &&
        response.status !== 400 &&
        response.status !== 404 &&
        response.status !== 429
      ) {
        throw new Error(`Server returned HTTP ${response.status}`);
      }

      const result = (await response.json()) as VerifyApiResponse;

      if (result.success) {
        const finalId = result.cleanId || cleanId;
        setCertIdInput(finalId);

        const expectedSearch = `?id=${encodeURIComponent(finalId)}`;
        if (window.location.search !== expectedSearch) {
          window.history.replaceState(
            { id: finalId },
            document.title,
            `${window.location.pathname}${expectedSearch}`
          );
        }

        const now = new Date();
        const printTime = now.toLocaleString('en-GB', {
          day: 'numeric',
          month: 'short',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        });

        dispatchPortal({
          type: 'VERIFY_SUCCEEDED',
          requestId,
          record: {
            data: result.data,
            certId: finalId,
            qrSvg: result.qrSvg,
            timestamp: now.toISOString(),
            printTime,
          },
        });

        window.scrollTo(0, 0);
      } else {
        dispatchPortal({
          type: 'VERIFY_NOT_FOUND',
          requestId,
          notFound: {
            displayId: result.cleanId || cleanId,
            customMessage: result.message,
          },
        });
      }
    } catch (err) {
      console.error('Verification Request Failed:', err);
      dispatchPortal({
        type: 'VERIFY_FAILED',
        requestId,
        message: 'Unable to connect to verification server. Please try again.',
      });
    }
  }, []);

  // Client QR fallback if API did not return a safe qrSvg
  const effectiveQrSvg = useMemo(() => {
    if (!verifiedRecord) return null;
    if (isSafeQrSvg(verifiedRecord.qrSvg)) return verifiedRecord.qrSvg;
    try {
      return toSVG(compactCertificateUrl(verifiedRecord.certId), {
        level: 'L',
        margin: 1,
        dark: '#853e3e',
        light: '#ffffff',
        title: `Verification QR code for ${verifiedRecord.certId}`,
      });
    } catch (err) {
      console.warn('Client QR render fallback notice:', err);
      return null;
    }
  }, [verifiedRecord]);

  // Focus & mobile scroll after rendering Verified or Not Found views
  useEffect(() => {
    if (verifiedRecord && !legalPage) {
      statusHeadingRef.current?.focus();
    }
  }, [verifiedRecord, legalPage]);

  useEffect(() => {
    if (notFound && !legalPage) {
      backToSearchBtnRef.current?.focus();
      if (window.innerWidth <= 1024) {
        const timer = setTimeout(() => {
          const formSection = formSideRef.current;
          if (formSection) {
            const targetY = formSection.getBoundingClientRect().top + window.scrollY;
            smoothScrollTo(targetY, 600);
          }
        }, 150);
        return () => clearTimeout(timer);
      }
    }
  }, [notFound, legalPage]);

  // Sync body classes for verified & invalid states
  const statusInfo = verifiedRecord ? mapCertificateStatus(verifiedRecord.data.status) : null;
  const isVerifiedVisible = Boolean(verifiedRecord && !legalPage);

  useEffect(() => {
    if (isVerifiedVisible) {
      document.body.classList.add('verified-view-active');
      if (statusInfo && !statusInfo.active) {
        document.body.classList.add('status-invalid');
      } else {
        document.body.classList.remove('status-invalid');
      }
    } else {
      document.body.classList.remove('verified-view-active');
      document.body.classList.remove('status-invalid');
    }

    return () => {
      document.body.classList.remove('verified-view-active');
      document.body.classList.remove('status-invalid');
    };
  }, [isVerifiedVisible, statusInfo]);

  // Initial setup: scroll restoration, session flag, URL ?id= param, mobile hero blur
  useEffect(() => {
    if (typeof history !== 'undefined' && 'scrollRestoration' in history) {
      history.scrollRestoration = 'manual';
    }
    window.scrollTo(0, 0);

    try {
      sessionStorage.setItem('app_initialized', 'true');
    } catch {
      // Ignore
    }

    const urlParams = new URLSearchParams(window.location.search);
    const scannedId = urlParams.get('id');
    if (scannedId) {
      const trimmedScanned = scannedId.trim();
      const cleanScanned = /^https?:\/\//i.test(trimmedScanned)
        ? trimmedScanned
        : trimmedScanned.toUpperCase();
      setCertIdInput(cleanScanned);
      runVerification(cleanScanned);
    }

    // Mobile Hero Scroll-Driven Blur Effect
    let ticking = false;
    const updateHeroBlur = () => {
      const heroSide = heroSideRef.current;
      if (!heroSide) {
        ticking = false;
        return;
      }

      if (window.innerWidth > 1024) {
        if (heroSide.style.filter) {
          heroSide.style.filter = '';
          heroSide.style.opacity = '';
          heroSide.style.transform = '';
        }
        ticking = false;
        return;
      }

      const scrollY = window.scrollY || window.pageYOffset || 0;
      const maxScroll = Math.max(160, Math.min(280, (heroSide.offsetHeight || 300) * 0.7));
      const progress = Math.min(Math.max(scrollY / maxScroll, 0), 1);

      if (progress <= 0.005) {
        heroSide.style.filter = '';
        heroSide.style.opacity = '';
        heroSide.style.transform = '';
      } else {
        const eased = 0.5 * (1 - Math.cos(Math.PI * progress));
        const blurPx = (eased * 10).toFixed(1);
        const opacityVal = (1 - eased * 0.55).toFixed(2);
        const scaleVal = (1 - eased * 0.035).toFixed(3);

        heroSide.style.filter = `blur(${blurPx}px)`;
        heroSide.style.opacity = opacityVal;
        heroSide.style.transform = `scale(${scaleVal})`;
      }

      ticking = false;
    };

    const onScrollOrResize = () => {
      if (!ticking) {
        requestAnimationFrame(updateHeroBlur);
        ticking = true;
      }
    };

    window.addEventListener('scroll', onScrollOrResize, { passive: true });
    window.addEventListener('resize', onScrollOrResize, { passive: true });
    updateHeroBlur();

    return () => {
      window.removeEventListener('scroll', onScrollOrResize);
      window.removeEventListener('resize', onScrollOrResize);
    };
  }, [runVerification]);

  // Legal SPA view switching (preserves verification state when navigating from / to /privacy or /terms)
  const isLegalOpen = portalState.legal.status === 'open';
  const openLegalView = useCallback(
    (pageName: LegalPage, pushToHistory = true) => {
      const nextTitle =
        pageName === 'privacy'
          ? 'Privacy Policy | CR&PC Verification'
          : 'Terms of Use | CR&PC Verification';

      dispatchPortal({
        type: 'OPEN_LEGAL',
        page: pageName,
        scrollY: window.scrollY || window.pageYOffset || 0,
      });
      document.title = nextTitle;

      if (pushToHistory) {
        if (isLegalOpen) {
          window.history.replaceState({ legalPage: pageName }, nextTitle, `/${pageName}`);
        } else {
          window.history.pushState({ legalPage: pageName }, nextTitle, `/${pageName}`);
        }
      }

      window.scrollTo(0, 0);
    },
    [isLegalOpen]
  );

  const closeLegalView = useCallback(
    (fromPopState = false) => {
      const returnScrollY =
        portalState.legal.status === 'open' ? portalState.legal.returnScrollY : 0;

      dispatchPortal({ type: 'CLOSE_LEGAL' });
      document.title = PORTAL_TITLE;

      if (!fromPopState) {
        const returnUrl = verifiedRecord?.certId
          ? `/?id=${encodeURIComponent(verifiedRecord.certId)}`
          : '/';
        window.history.pushState(null, '', returnUrl);
      }

      window.scrollTo(0, returnScrollY);
    },
    [portalState.legal, verifiedRecord]
  );

  useEffect(() => {
    const handlePopState = (e: PopStateEvent) => {
      const state = e.state as { legalPage?: LegalPage } | null;
      if (state && state.legalPage) {
        openLegalView(state.legalPage, false);
      } else if (legalPage !== null) {
        closeLegalView(true);
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [legalPage, openLegalView, closeLegalView]);

  const handleLegalBack = (e: React.MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    if (window.history.state && (window.history.state as { legalPage?: string }).legalPage) {
      window.history.back();
    } else {
      closeLegalView(false);
    }
  };

  const handleFormSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmed = certIdInput.trim();
    if (!trimmed) return;
    const candidateId = /^https?:\/\//i.test(trimmed) ? trimmed : trimmed.toUpperCase();
    runVerification(candidateId);
  };

  const handleBackToSearch = () => {
    if (window.location.search) {
      window.history.replaceState({}, document.title, window.location.pathname);
    }
    dispatchPortal({ type: 'BACK_TO_SEARCH' });
    setTimeout(() => {
      certInputRef.current?.focus();
      certInputRef.current?.select();
    }, 0);
  };

  const handleResetSearch = () => {
    if (window.location.search) {
      window.history.replaceState({}, document.title, window.location.pathname);
    }
    nextRequestIdRef.current += 1;
    dispatchPortal({ type: 'RESET_SEARCH' });
    setCertIdInput('');

    if (window.innerWidth <= 1024) {
      window.scrollTo(0, 0);
      triggerMobileAutoScroll(true);
    } else {
      setTimeout(() => {
        certInputRef.current?.focus();
      }, 0);
    }
  };

  const handleCopyLink = () => {
    const id = verifiedRecord?.certId || '';
    const shareUrl = `${window.location.origin}${window.location.pathname}?id=${encodeURIComponent(id)}`;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard
        .writeText(shareUrl)
        .then(() => showToast('Verification link copied to clipboard!'))
        .catch(() => fallbackCopy(shareUrl));
    } else {
      fallbackCopy(shareUrl);
    }
  };

  const fallbackCopy = (text: string) => {
    const tempInput = document.createElement('input');
    tempInput.value = text;
    document.body.appendChild(tempInput);
    tempInput.select();
    try {
      document.execCommand('copy');
      showToast('Verification link copied to clipboard!');
    } catch {
      showToast('Could not copy link automatically.');
    }
    document.body.removeChild(tempInput);
  };

  const handleHelpClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    openMailtoOrGmail('mailto:crcdmu.manipur@gmail.com?subject=Certificate%20Verification%20Help');
  };

  const handleQrDetected = useCallback(
    (certId: string, toastMsg: string | null) => {
      if (toastMsg) showToast(toastMsg);
      setCertIdInput(certId);
      runVerification(certId);
    },
    [runVerification, showToast]
  );

  return (
    <>
      <Preloader
        onShaderStart={() => setTransitionActive(true)}
        onComplete={() => triggerMobileAutoScroll(false)}
      />

      <div className={transitionActive ? 'page-wrapper transition-active' : 'page-wrapper'}>
        <Header
          brandCase="upper"
          showBackLink={legalPage !== null}
          onBackClick={legalPage !== null ? handleLegalBack : undefined}
        />

        <main
          className="split-container"
          id="landing-view"
          style={{ display: !verifiedRecord && !legalPage ? undefined : 'none' }}
        >
          <section className="hero-side" ref={heroSideRef}>
            <div className="hero-content">
              <span className="eyebrow">— Certificate Verification Portal</span>
              <h1>
                Verify with
                <br />
                Confidence.
              </h1>
              <p className="hero-subtitle">
                Verify certificates recorded by the Campus Recruitment &amp; Placement Cell (CR&amp;PC),
                <br />
                Dhanamanjuri University.
              </p>

              <div className="feature-list">
                <div className="feature-item">
                  <div className="feature-icon">
                    <svg
                      width="20"
                      height="20"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="#0a2540"
                      strokeWidth="2"
                    >
                      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                      <polyline points="9 12 11 14 15 10" />
                    </svg>
                  </div>
                  <div className="feature-text">
                    <strong>Authentic</strong>
                    <span>Verify credentials recorded by CR&amp;PC, Dhanamanjuri University.</span>
                  </div>
                </div>
                <div className="feature-item">
                  <div className="feature-icon">
                    <svg
                      width="20"
                      height="20"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="#0a2540"
                      strokeWidth="2"
                    >
                      <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                    </svg>
                  </div>
                  <div className="feature-text">
                    <strong>Secure</strong>
                    <span>Enterprise-grade security for your peace of mind.</span>
                  </div>
                </div>
                <div className="feature-item">
                  <div className="feature-icon">
                    <svg
                      width="20"
                      height="20"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="#0a2540"
                      strokeWidth="2"
                    >
                      <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
                    </svg>
                  </div>
                  <div className="feature-text">
                    <strong>Instant</strong>
                    <span>Get verification results in real-time.</span>
                  </div>
                </div>
              </div>
            </div>
            <div className="hero-background" />
          </section>

          <section className="form-side" ref={formSideRef}>
            <div className="ui-card">
              <div id="search-section" style={{ display: notFound ? 'none' : 'block' }}>
                <div className="card-header">
                  <div className="doc-icon">
                    <svg
                      width="24"
                      height="24"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                    >
                      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                      <polyline points="14 2 14 8 20 8" />
                      <line x1="16" y1="13" x2="8" y2="13" />
                      <line x1="16" y1="17" x2="8" y2="17" />
                      <polyline points="10 9 9 9 8 9" />
                    </svg>
                  </div>
                  <h2>Certificate Verification</h2>
                  <p>Enter a Certificate ID to verify its authenticity.</p>
                </div>

                <form id="verify-form" onSubmit={handleFormSubmit}>
                  <label htmlFor="cert-id-input" className="sr-only">
                    Certificate ID
                  </label>
                  <div className="input-group">
                    <svg
                      className="input-icon"
                      width="18"
                      height="18"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="#64748b"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <rect x="3" y="5" width="18" height="14" rx="2" ry="2" />
                      <path d="M8 15v-1a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v1" />
                      <circle cx="12" cy="9" r="2" />
                    </svg>
                    <input
                      ref={certInputRef}
                      type="text"
                      id="cert-id-input"
                      placeholder="e.g.: CRC-20220709-B9M"
                      required
                      autoCapitalize="characters"
                      autoComplete="off"
                      autoCorrect="off"
                      spellCheck={false}
                      value={certIdInput}
                      onChange={(e) => setCertIdInput(formatCertificateInput(e.target.value))}
                    />
                  </div>

                  <div className="combined-action-btn">
                    <button
                      type="submit"
                      className="combined-verify-btn"
                      id="verify-btn"
                      disabled={isLoading}
                    >
                      <svg
                        width="18"
                        height="18"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        aria-hidden="true"
                      >
                        <circle cx="11" cy="11" r="8" />
                        <line x1="21" y1="21" x2="16.65" y2="16.65" />
                      </svg>
                      <span id="btn-text">{loadingLabel}</span>
                    </button>
                    <div className="combined-btn-divider" aria-hidden="true" />
                    <button
                      type="button"
                      className="combined-qr-btn"
                      id="open-qr-scanner-btn"
                      title="Scan QR Code from Certificate"
                      aria-label="Scan QR Code"
                      onClick={() => setQrModalOpen(true)}
                    >
                      <svg
                        width="18"
                        height="18"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <path d="M3 7V5a2 2 0 0 1 2-2h2" />
                        <path d="M17 3h2a2 2 0 0 1 2 2v2" />
                        <path d="M21 17v2a2 2 0 0 1-2 2h-2" />
                        <path d="M7 21H5a2 2 0 0 1-2-2v-2" />
                        <rect x="7" y="7" width="10" height="10" rx="1" />
                      </svg>
                      <span>Scan QR</span>
                    </button>
                  </div>
                </form>

                <div
                  id="status-message"
                  className={statusError ? 'is-error' : undefined}
                  aria-live="polite"
                >
                  {statusError}
                </div>

                <div className="trust-badge">
                  <svg
                    width="15"
                    height="15"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                    <polyline points="9 12 11 14 15 10" />
                  </svg>
                  <span>We do not share your information with third parties.</span>
                </div>

                <a
                  href="mailto:crcdmu.manipur@gmail.com?subject=Certificate%20Verification%20Help"
                  className="help-box mailto-fallback"
                  onClick={handleHelpClick}
                >
                  <div>
                    <strong>Need Help? Click here</strong>
                    <p>If you face any issues, please contact the University Placement Cell.</p>
                  </div>
                </a>
              </div>

              <div
                id="resultContainer"
                style={{ display: notFound ? 'block' : 'none' }}
                aria-live="polite"
              >
                {notFound ? (
                  <div className="not-found-card">
                    <div className="not-found-icon-box">
                      <svg
                        width="26"
                        height="26"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.5"
                        aria-hidden="true"
                      >
                        <circle cx="12" cy="12" r="10" />
                        <line x1="15" y1="9" x2="9" y2="15" />
                        <line x1="9" y1="9" x2="15" y2="15" />
                      </svg>
                    </div>
                    <div className="not-found-title" id="not-found-heading" tabIndex={-1}>
                      RECORD NOT FOUND
                    </div>
                    <p className="not-found-desc" id="error-msg-container">
                      {notFound.customMessage && notFound.customMessage !== 'Record not found.' ? (
                        notFound.customMessage
                      ) : !notFound.displayId || notFound.displayId === 'Blank' ? (
                        'No authentic certificate provided exists in the repository.'
                      ) : (
                        <>
                          No authentic certificate matching ID{' '}
                          <strong>{notFound.displayId}</strong> exists in the repository.
                        </>
                      )}
                    </p>
                    <div className="format-reminder">
                      <strong>Expected Format:</strong> <code>CRC-YYYYMMDD-XXX</code>
                      <br />
                      Example: <code>CRC-20250812-ABC</code> or scan the QR code on the
                      certificate.
                    </div>
                    <button
                      ref={backToSearchBtnRef}
                      type="button"
                      id="back-to-search-btn"
                      className="verify-another-btn"
                      onClick={handleBackToSearch}
                    >
                      Back to Search
                    </button>
                    <a
                      href="mailto:crcdmu.manipur@gmail.com?subject=Certificate%20Verification%20Help"
                      className="help-box mailto-fallback"
                      onClick={handleHelpClick}
                    >
                      <div>
                        <strong>Need Help? Click here</strong>
                        <p>If you think this is an error, please contact the University Placement Cell.</p>
                      </div>
                    </a>
                  </div>
                ) : null}
              </div>
            </div>
          </section>
        </main>

        <main
          className="verified-fullscreen-view"
          id="verified-view"
          style={{ display: isVerifiedVisible ? 'flex' : 'none' }}
          data-verification-timestamp={verifiedRecord?.timestamp}
        >
          <section className="status-panel">
            <div className="status-icon-wrapper">
              <div className="pulse-ring-outer">
                <div className="pulse-ring-inner">
                  <div className="check-circle" id="status-icon-circle">
                    <svg
                      id="status-valid-icon"
                      width="40"
                      height="40"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="white"
                      strokeWidth="4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      style={{ display: statusInfo?.active ? 'block' : 'none' }}
                      aria-hidden="true"
                    >
                      <polyline points="20 6 9 17 4 12" />
                    </svg>
                    <svg
                      id="status-invalid-icon"
                      width="40"
                      height="40"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="white"
                      strokeWidth="3"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      style={{ display: statusInfo && !statusInfo.active ? 'block' : 'none' }}
                      aria-hidden="true"
                    >
                      <circle cx="12" cy="12" r="10" />
                      <line x1="12" y1="8" x2="12" y2="12" />
                      <line x1="12" y1="16" x2="12.01" y2="16" />
                    </svg>
                  </div>
                </div>
              </div>
            </div>
            <h2
              ref={statusHeadingRef}
              className="status-heading"
              id="status-heading"
              tabIndex={-1}
            >
              {statusInfo && !statusInfo.active
                ? `Certificate Inactive (${statusInfo.label})`
                : 'Official Record Verified'}
            </h2>
            <p className="status-description" id="status-description">
              {statusInfo && !statusInfo.active ? (
                <>
                  Warning: This certificate credential is marked as{' '}
                  <strong>{statusInfo.label}</strong> in CR&amp;PC records.
                </>
              ) : (
                <>
                  This credential matches an active record in the
                  <br />
                  CR&amp;PC verification ledger for Dhanamanjuri University.
                </>
              )}
            </p>
          </section>

          <section className="details-panel">
            <div className="data-card">
              {/* Print-Only University Letterhead */}
              <div className="print-letterhead">
                <img src="/logo.svg" alt="CR&PC Logo" className="print-logo" />
                <div className="print-letterhead-text">
                  <h3>CAMPUS RECRUITMENT &amp; PLACEMENT CELL</h3>
                  <h4>DHANAMANJURI UNIVERSITY, IMPHAL</h4>
                  <p>OFFICIAL CERTIFICATE VERIFICATION STATEMENT</p>
                </div>
              </div>

              <div className="data-card-header">
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="#059669"
                  strokeWidth="2"
                >
                  <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                  <polyline points="9 12 11 14 15 10" />
                </svg>
                <span>OFFICIAL RECORD VERIFIED</span>
              </div>

              <div className="data-list">
                <div className="data-item">
                  <div className="icon-box">
                    <svg
                      width="20"
                      height="20"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="#64748b"
                      strokeWidth="2"
                    >
                      <rect x="3" y="5" width="18" height="14" rx="2" ry="2" />
                      <path d="M8 15v-1a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v1" />
                      <circle cx="12" cy="9" r="2" />
                    </svg>
                  </div>
                  <div className="data-content">
                    <span className="data-label">CERTIFICATE ID</span>
                    <span className="data-value" id="vd-cert-id">
                      {verifiedRecord?.certId || ''}
                    </span>
                  </div>
                </div>

                <div className="data-item">
                  <div className="icon-box">
                    <svg
                      width="20"
                      height="20"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="#64748b"
                      strokeWidth="2"
                    >
                      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                      <circle cx="12" cy="7" r="4" />
                    </svg>
                  </div>
                  <div className="data-content">
                    <span className="data-label">CANDIDATE NAME</span>
                    <span className="data-value" id="vd-name">
                      {verifiedRecord?.data.name || ''}
                    </span>
                  </div>
                </div>

                <div className="data-item">
                  <div className="icon-box">
                    <svg
                      width="20"
                      height="20"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="#64748b"
                      strokeWidth="2"
                    >
                      <path d="M22 10v6M2 10l10-5 10 5-10 5z" />
                      <path d="M6 12v5c3 3 9 3 12 0v-5" />
                    </svg>
                  </div>
                  <div className="data-content">
                    <span className="data-label">PROGRAMME</span>
                    <span className="data-value" id="vd-prog">
                      {verifiedRecord?.data.programme || ''}
                    </span>
                  </div>
                </div>

                {verifiedRecord?.data.term ? (
                  <div className="data-item">
                    <div className="icon-box">
                      <svg
                        width="20"
                        height="20"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="#64748b"
                        strokeWidth="2"
                      >
                        <circle cx="12" cy="12" r="10" />
                        <polyline points="12 6 12 12 16 14" />
                      </svg>
                    </div>
                    <div className="data-content">
                      <span className="data-label">TERM</span>
                      <span className="data-value" id="vd-term">
                        {verifiedRecord.data.term}
                      </span>
                    </div>
                  </div>
                ) : null}

                <div className="data-item">
                  <div className="icon-box">
                    <svg
                      width="20"
                      height="20"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="#64748b"
                      strokeWidth="2"
                    >
                      <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
                      <line x1="16" y1="2" x2="16" y2="6" />
                      <line x1="8" y1="2" x2="8" y2="6" />
                      <line x1="3" y1="10" x2="21" y2="10" />
                    </svg>
                  </div>
                  <div className="data-content">
                    <span className="data-label">ISSUED DATE</span>
                    <span className="data-value" id="vd-date">
                      {verifiedRecord?.data.issuedOn || ''}
                    </span>
                  </div>
                </div>

                <div className="data-item">
                  <div className="icon-box">
                    <svg
                      width="20"
                      height="20"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="#64748b"
                      strokeWidth="2"
                    >
                      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                      <polyline points="9 12 11 14 15 10" />
                    </svg>
                  </div>
                  <div className="data-content">
                    <span className="data-label">STATUS</span>
                    <span
                      className={`data-value ${statusInfo?.active ? 'valid-status' : 'invalid-status'
                        }`}
                      id="vd-status"
                    >
                      {statusInfo?.label || ''}
                    </span>
                  </div>
                </div>

                <div className="data-item authority-item">
                  <div className="icon-box">
                    <svg
                      width="20"
                      height="20"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="#64748b"
                      strokeWidth="2"
                    >
                      <path d="M3 21h18M3 10h18M5 6l7-3 7 3M4 10v11m16-11v11M8 14v3m4-3v3m4-3v3" />
                    </svg>
                  </div>
                  <div className="data-content">
                    <span className="data-value authority-text">
                      CR&amp;PC &nbsp;&bull;&nbsp; Dhanamanjuri University{' '}
                    </span>
                  </div>
                </div>
              </div>

              {/* Print-Only Verification Notice & Metadata with Custom QR Code */}
              <div className="print-footer-notice">
                <div className="print-footer-main">
                  <div className="print-meta-grid">
                    <span>
                      <strong>Verification Date:</strong>{' '}
                      <span id="vd-print-time">{verifiedRecord?.printTime || ''}</span>
                    </span>
                  </div>
                  <p className="print-disclaimer">
                    This document serves as digital verification confirmation from the CR&amp;PC
                    verification ledger for Dhanamanjuri University. Authenticity can be re-verified
                    online at https://verification-dmu.vercel.app
                  </p>
                </div>
                <div className="print-qr-section">
                  <div
                    className="print-qr-frame"
                    id="print-qr-code"
                    aria-label="Certificate Verification QR Code"
                    dangerouslySetInnerHTML={
                      effectiveQrSvg ? { __html: effectiveQrSvg } : undefined
                    }
                  />
                  <span className="print-qr-label">Scan to Verify</span>
                </div>
              </div>

              <div className="credential-actions">
                <button
                  type="button"
                  id="copy-link-btn"
                  className="action-btn"
                  onClick={handleCopyLink}
                >
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                  </svg>
                  Copy Link
                </button>
                <button
                  type="button"
                  id="print-record-btn"
                  className="action-btn"
                  onClick={() => window.print()}
                >
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <polyline points="6 9 6 2 18 2 18 9" />
                    <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
                    <rect x="6" y="14" width="12" height="8" />
                  </svg>
                  Print Record
                </button>
              </div>

              <button
                type="button"
                className="verify-another-btn"
                id="verify-another-btn"
                onClick={handleResetSearch}
              >
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <circle cx="11" cy="11" r="8" />
                  <line x1="21" y1="21" x2="16.65" y2="16.65" />
                </svg>
                Verify Another ID
              </button>
            </div>
          </section>
        </main>

        <main
          className="legal-wrapper"
          id="legal-view"
          style={{ display: legalPage ? 'block' : 'none' }}
          aria-label="Legal Information"
        >
          <div className="legal-container" id="legal-content">
            {legalPage === 'privacy' ? <PrivacyPolicyContent /> : null}
            {legalPage === 'terms' ? <TermsOfUseContent /> : null}
          </div>
        </main>

        <Footer activeLegal={legalPage} onOpenLegal={(p) => openLegalView(p, true)} />

        <div
          id="toast-notice"
          className={toastVisible ? 'toast-notice show' : 'toast-notice'}
          role="status"
          aria-live="polite"
        >
          {toastMessage}
        </div>
      </div>

      <QrScannerModal
        isOpen={qrModalOpen}
        onClose={() => setQrModalOpen(false)}
        onDetected={handleQrDetected}
        onToast={showToast}
      />
    </>
  );
}
