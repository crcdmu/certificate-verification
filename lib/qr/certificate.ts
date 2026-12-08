import {
  CERT_ID_REGEX,
  decodeCompactCertificateCode,
  encodeCompactCertificateCode,
} from '../verification.ts';
import { toSVG, type QROptions } from './svg.ts';

const BASE_URL = 'https://verification-dmu.vercel.app/';
const COMPACT_BASE_URL = 'HTTPS://VERIFICATION-DMU.VERCEL.APP/';

/** Direct verification link: no third-party redirect, so it cannot expire or show ads. */
export function certificateUrl(id: string): string {
  const clean = id.trim().toUpperCase();
  if (!CERT_ID_REGEX.test(clean)) throw new Error(`Invalid certificate ID: ${id}`);
  return `${BASE_URL}?id=${encodeURIComponent(clean)}`;
}

/**
 * Compact uppercase alphanumeric verification URL for low-density (25x25 Version 2) QR codes.
 * Opens the same verification portal via the /[code] redirect route and decodes offline in the portal scanner.
 */
export function compactCertificateUrl(id: string): string {
  const clean = id.trim().toUpperCase();
  if (!CERT_ID_REGEX.test(clean)) throw new Error(`Invalid certificate ID: ${id}`);
  const code = encodeCompactCertificateCode(clean);
  return code ? `${COMPACT_BASE_URL}${code}` : certificateUrl(clean);
}

/** Generates the canonical low-density SVG QR code for a Certificate ID. */
export function buildCertificateQrSvg(id: string, options: Partial<QROptions> = {}): string {
  const clean = id.trim().toUpperCase();
  return toSVG(compactCertificateUrl(clean), {
    level: 'L',
    margin: 2,
    dark: '#853e3e',
    light: '#ffffff',
    size: 280,
    title: `Verification QR code for ${clean}`,
    ...options,
  });
}

export { decodeCompactCertificateCode };
