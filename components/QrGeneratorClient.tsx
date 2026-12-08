'use client';

import { useEffect, useReducer, useState } from 'react';
import { certificateUrl, compactCertificateUrl } from '@/lib/qr/certificate';
import { downloadPNG, downloadSVG } from '@/lib/qr/download';
import { isSafeQrSvg, toSVG } from '@/lib/qr/svg';
import { INITIAL_QR_COPY_STATE, transitionQrCopy } from '@/lib/state-machines/qr-copy';
import { CERT_ID_REGEX } from '@/lib/verification';

export interface QrCertificateSummary {
  certId?: string | null;
  name: string;
  programme: string;
  term?: string;
  issuedOn: string;
  status: string;
  qrSvg?: string | null;
}

interface QrGeneratorClientProps {
  externalValue?: string;
  embedded?: boolean;
  certificateSummary?: QrCertificateSummary | null;
  onCopySuccess?: (message: string) => void;
}

export function QrGeneratorClient({
  externalValue,
  embedded = false,
  certificateSummary = null,
  onCopySuccess,
}: QrGeneratorClientProps) {
  const [input, setInput] = useState(externalValue ?? '');
  const [downloadError, setDownloadError] = useState('');
  const [copyState, dispatchCopy] = useReducer(transitionQrCopy, INITIAL_QR_COPY_STATE);

  useEffect(() => {
    if (externalValue !== undefined) {
      setInput(externalValue);
      setDownloadError('');
      dispatchCopy({ type: 'CLEAR_ERROR' });
    }
  }, [externalValue]);

  useEffect(() => {
    if (copyState.status !== 'copied') return;
    const timer = setTimeout(() => {
      dispatchCopy({ type: 'COPY_RESET' });
    }, 2000);
    return () => clearTimeout(timer);
  }, [copyState.status]);

  const text = input.trim();
  const isCert = CERT_ID_REGEX.test(text.toUpperCase());
  const value = isCert ? compactCertificateUrl(text) : text;
  const shareUrl = isCert ? certificateUrl(text) : text;
  const fileName = isCert ? text.toUpperCase() : 'qr';
  const storedMatchesInput =
    isCert &&
    isSafeQrSvg(certificateSummary?.qrSvg) &&
    certificateSummary?.certId?.trim().toUpperCase() === text.toUpperCase();

  let svg = '';
  let encodeError = '';
  if (storedMatchesInput && certificateSummary?.qrSvg) {
    svg = certificateSummary.qrSvg;
  } else if (value) {
    try {
      svg = toSVG(value, {
        level: 'L',
        margin: 2,
        dark: '#853e3e',
        size: 280,
        title: isCert ? `QR code for ${fileName}` : 'QR code',
      });
    } catch (e) {
      encodeError = (e as Error).message;
    }
  }

  const error =
    encodeError || downloadError || (copyState.status === 'error' ? copyState.message : '');

  const handleDownloadPng = async () => {
    setDownloadError('');
    dispatchCopy({ type: 'CLEAR_ERROR' });
    try {
      await downloadPNG(svg, fileName);
    } catch (e) {
      setDownloadError(e instanceof Error ? e.message : 'Could not export PNG.');
    }
  };

  const handleCopyUrl = async () => {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      dispatchCopy({ type: 'COPY_SUCCEEDED' });
      onCopySuccess?.('Verification link copied to clipboard.');
    } catch {
      dispatchCopy({ type: 'COPY_FAILED', message: 'Could not copy verification link.' });
    }
  };

  const content = (
    <div className={embedded ? 'qr-gen-embedded' : 'ui-card qr-gen-card'}>
      {!embedded ? (
        <div className="card-header">
          <div className="doc-icon">
            <svg
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <rect x="3" y="3" width="7" height="7" rx="1" />
              <rect x="14" y="3" width="7" height="7" rx="1" />
              <rect x="3" y="14" width="7" height="7" rx="1" />
              <path d="M14 14h3v3h-3z" />
              <path d="M17 17h4v4h-4z" />
              <path d="M14 20h2" />
              <path d="M20 14v2" />
            </svg>
          </div>
          <h1>Certificate QR Generator</h1>
          <p>
            Generate direct verification QR codes with no third-party redirects or expiry.
          </p>
        </div>
      ) : null}

      {embedded && certificateSummary ? (
        <div className="admin-qr-summary">
          <div>
            <strong>{certificateSummary.name}</strong>
            <span>
              {certificateSummary.programme}
              {certificateSummary.term ? ` • ${certificateSummary.term}` : ''}
              {certificateSummary.issuedOn ? ` • ${certificateSummary.issuedOn}` : ''}
            </span>
          </div>
          <span className="admin-qr-summary-status">{certificateSummary.status}</span>
        </div>
      ) : null}

      <div className="qr-gen-form">
        <div className="qr-gen-field">
          <label
            htmlFor={embedded ? 'admin-qr-value-input' : 'qr-value-input'}
            className="qr-gen-label"
          >
            Certificate ID, URL or text
          </label>
          <div className="input-group qr-gen-input-group">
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
              id={embedded ? 'admin-qr-value-input' : 'qr-value-input'}
              type="text"
              placeholder="e.g.: CRC-20250812-ABC"
              autoComplete="off"
              spellCheck={false}
              value={input}
              onChange={(e) => {
                setDownloadError('');
                dispatchCopy({ type: 'CLEAR_ERROR' });
                setInput(e.target.value);
              }}
            />
          </div>
        </div>

      </div>

      {error ? (
        <p className="qr-gen-error" role="alert">
          {error}
        </p>
      ) : null}

      {svg ? (
        <div className="qr-gen-preview">
          <div
            className="qr-gen-svg-frame"
            dangerouslySetInnerHTML={{ __html: svg }}
          />
          <code className="qr-gen-encoded-value">{value}</code>
          <div className={embedded ? 'admin-qr-actions' : 'credential-actions qr-gen-actions'}>
            <button
              type="button"
              className="action-btn"
              onClick={() => downloadSVG(svg, fileName)}
            >
              Download SVG
            </button>
            <button
              type="button"
              className="action-btn"
              onClick={handleDownloadPng}
            >
              Download PNG
            </button>
            {embedded ? (
              <button
                type="button"
                className="action-btn"
                onClick={handleCopyUrl}
              >
                {copyState.status === 'copied' ? 'Copied!' : 'Copy Link'}
              </button>
            ) : null}
          </div>
          <p className="qr-gen-print-tip">
            SVG is best for print. Print at least 2 cm wide and keep the white margin.
          </p>
        </div>
      ) : (
        <div className="format-reminder qr-gen-placeholder">
          <strong>Direct Certificate Link:</strong> Enter a Certificate ID such as{' '}
          <code>CRC-20250812-ABC</code> to generate a direct verification QR code, or paste any
          URL or text.
        </div>
      )}
    </div>
  );

  if (embedded) {
    return content;
  }

  return <section className="qr-gen-container">{content}</section>;
}
