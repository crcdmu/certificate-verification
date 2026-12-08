export const CERT_ID_REGEX = /^CRC-\d{8}-[A-Z0-9]{3,5}$/;
export const ALLOWED_QR_HOSTS = new Set(['q.me-qr.com']);
const COMPACT_CODE_REGEX = /^[0-9A-Za-z]{8,10}$/;

function isValidCalendarDigits(dateDigits: string): boolean {
  if (!/^\d{8}$/.test(dateDigits)) return false;
  const year = Number.parseInt(dateDigits.slice(0, 4), 10);
  const month = Number.parseInt(dateDigits.slice(4, 6), 10);
  const day = Number.parseInt(dateDigits.slice(6, 8), 10);
  return year >= 1900 && year <= 2999 && month >= 1 && month <= 12 && day >= 1 && day <= 31;
}

/** Encodes CRC-YYYYMMDD-XXXXX into an 8-10 char uppercase base36+suffix token for Version 2 QR URLs. */
export function encodeCompactCertificateCode(id: string): string | null {
  const clean = id.trim().toUpperCase();
  if (!CERT_ID_REGEX.test(clean)) return null;
  const [, dateDigits, suffix] = clean.split('-');
  if (!isValidCalendarDigits(dateDigits)) return null;
  const dateNum = Number.parseInt(dateDigits, 10);
  if (dateNum > 60466175) return null; // must fit in 5 base36 chars
  return `${dateNum.toString(36).toUpperCase().padStart(5, '0')}${suffix}`;
}

/** Decodes an 8-10 char compact QR code path back into CRC-YYYYMMDD-XXXXX, or null if invalid. */
export function decodeCompactCertificateCode(code: string): string | null {
  const trimmed = code.trim().toUpperCase();
  if (!COMPACT_CODE_REGEX.test(trimmed)) return null;
  const datePart = trimmed.slice(0, 5);
  const suffix = trimmed.slice(5);
  const dateNum = Number.parseInt(datePart, 36);
  if (!Number.isFinite(dateNum) || dateNum < 19000101 || dateNum > 29991231) return null;
  const dateDigits = String(dateNum).padStart(8, '0');
  if (!isValidCalendarDigits(dateDigits)) return null;
  const candidate = `CRC-${dateDigits}-${suffix}`;
  return CERT_ID_REGEX.test(candidate) ? candidate : null;
}

export interface CertificateData {
  name: string;
  programme: string;
  term?: string;
  issuedOn: string;
  status: string;
}

const ID_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** Generates a random certificate ID matching CRC-YYYYMMDD-XXXXX. */
export function generateRandomCertificateId(date: Date = new Date()): string {
  const year = String(date.getFullYear());
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  const randomBytes = new Uint8Array(5);
  globalThis.crypto.getRandomValues(randomBytes);
  let suffix = '';
  for (let i = 0; i < 5; i++) {
    suffix += ID_ALPHABET[randomBytes[i] % ID_ALPHABET.length];
  }
  return `CRC-${year}${month}${day}-${suffix}`;
}

export interface VerifySuccessResponse {
  success: true;
  data: CertificateData;
  cleanId: string;
  qrSvg: string | null;
}

export interface VerifyErrorResponse {
  success: false;
  message: string;
  cleanId?: string;
}

export type VerifyApiResponse = VerifySuccessResponse | VerifyErrorResponse;

export function isCertificateStatusActive(status: unknown): boolean {
  if (typeof status !== 'string') return false;
  const normalized = status.trim().toLowerCase();
  return normalized === 'valid' || normalized === 'verified';
}

export function mapCertificateStatus(status: unknown): { label: string; active: boolean } {
  const label = typeof status === 'string' && status.trim() ? status.trim() : 'Inactive';
  return {
    label,
    active: isCertificateStatusActive(status),
  };
}

export function formatCertificateInput(val: string): string {
  if (!val) return '';
  const trimmed = val.trim();
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  const clean = val.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (clean.startsWith('CRC')) {
    const rest = clean.slice(3);
    const datePart = rest.slice(0, 8);
    const suffix = rest.slice(8, 13);
    let res = 'CRC';
    if (datePart.length > 0) res += '-' + datePart;
    if (suffix.length > 0) res += '-' + suffix;
    return res;
  } else if (clean.length > 0 && !'CRC'.startsWith(clean)) {
    return val.toUpperCase().replace(/[^A-Z0-9-]/g, '');
  }
  return clean;
}

export function validateCertificateId(
  certificateId: unknown
): { valid: true; cleanId: string } | { valid: false; message: string } {
  if (!certificateId || typeof certificateId !== 'string') {
    return { valid: false, message: 'Please provide a valid Certificate ID.' };
  }
  const cleanId = certificateId.trim().toUpperCase();
  if (!CERT_ID_REGEX.test(cleanId)) {
    return { valid: false, message: 'Invalid Certificate ID format.' };
  }
  return { valid: true, cleanId };
}

export function parseScannedQrPayload(rawValue: string): {
  value: string;
  toastMessage: string | null;
} {
  let certId = rawValue.trim();
  try {
    const parsedUrl = new URL(certId);
    const urlId = parsedUrl.searchParams.get('id');
    if (urlId) {
      certId = urlId;
    } else {
      const host = parsedUrl.hostname.toLowerCase();
      if (host === 'verification-dmu.vercel.app' || host === 'localhost' || host === '127.0.0.1') {
        const pathCode = parsedUrl.pathname.replace(/^\/+|\/+$/g, '');
        const decoded = decodeCompactCertificateCode(pathCode);
        if (decoded) certId = decoded;
      }
    }
  } catch {
    // Not a full URL, parse directly
  }

  let toastMessage: string | null = null;
  const match = certId.match(/CRC-\d{8}-[A-Z0-9]{3,5}/i);
  if (match) {
    certId = match[0].toUpperCase();
    toastMessage = `QR Code Scanned: ${certId}`;
  } else if (/^https?:\/\//i.test(certId)) {
    toastMessage = 'Resolving Dynamic QR Link...';
  }

  return { value: certId, toastMessage };
}

export function isAllowedQrUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;

    // Only allow standard web ports
    if (parsed.port) {
      if (parsed.protocol === 'http:' && parsed.port !== '80') return false;
      if (parsed.protocol === 'https:' && parsed.port !== '443') return false;
    }

    const hostname = parsed.hostname.toLowerCase();
    return ALLOWED_QR_HOSTS.has(hostname);
  } catch {
    return false;
  }
}

export async function resolveRedirectQrUrl(
  rawUrl: string,
  fetchFn: typeof fetch = fetch
): Promise<string | null> {
  const directMatch = rawUrl.match(CERT_ID_REGEX) || rawUrl.match(/CRC-\d{8}-[A-Z0-9]{3,5}/i);
  if (directMatch) return directMatch[0].toUpperCase();

  let currentUrl = rawUrl;
  const MAX_HOPS = 3;

  for (let hop = 0; hop < MAX_HOPS; hop++) {
    if (!isAllowedQrUrl(currentUrl)) return null;

    try {
      const response = await fetchFn(currentUrl, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        },
        redirect: 'manual',
        signal: AbortSignal.timeout(5000),
      });

      // Check if redirect response (301, 302, 303, 307, 308)
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get('location');
        if (response.body && typeof response.body.cancel === 'function') {
          response.body.cancel().catch(() => {});
        }
        if (!location) return null;

        // Check if redirect target URL directly contains the certificate ID
        const locMatch = location.match(/CRC-\d{8}-[A-Z0-9]{3,5}/i);
        if (locMatch) return locMatch[0].toUpperCase();

        // Resolve relative or absolute URL against current URL; next loop checks allowlist before fetching
        try {
          const nextUrl = new URL(location, currentUrl).href;
          currentUrl = nextUrl;
          continue;
        } catch {
          return null;
        }
      }

      if (response.ok) {
        // Enforce max 64KB content size to prevent memory exhaustion
        const reader = response.body?.getReader();
        if (!reader) {
          const text = await response.text();
          const match = text.slice(0, 65536).match(/CRC-\d{8}-[A-Z0-9]{3,5}/i);
          return match ? match[0].toUpperCase() : null;
        }

        let totalBytes = 0;
        const decoder = new TextDecoder();
        let textContent = '';
        let streamDone = false;

        while (totalBytes < 65536) {
          const { done, value } = await reader.read();
          if (done) {
            streamDone = true;
            break;
          }
          const remaining = 65536 - totalBytes;
          const slice = value.length > remaining ? value.subarray(0, remaining) : value;
          totalBytes += slice.length;
          textContent += decoder.decode(slice, { stream: true });
          const streamMatch = textContent.match(/CRC-\d{8}-[A-Z0-9]{3,5}/i);
          // Avoid truncating a 4- or 5-char suffix split across chunk boundaries
          const touchesChunkEnd =
            streamMatch && streamMatch.index !== undefined && streamMatch.index + streamMatch[0].length === textContent.length;
          if (streamMatch && (!touchesChunkEnd || totalBytes >= 65536)) {
            reader.cancel().catch(() => {});
            return streamMatch[0].toUpperCase();
          }
        }

        if (streamDone || totalBytes >= 65536) {
          textContent += decoder.decode();
          const finalMatch = textContent.match(/CRC-\d{8}-[A-Z0-9]{3,5}/i);
          reader.cancel().catch(() => {});
          return finalMatch ? finalMatch[0].toUpperCase() : null;
        }
        reader.cancel().catch(() => {});
        return null;
      }
      break;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn('[QR Resolver] Redirect resolution note:', msg);
      break;
    }
  }
  return null;
}

export function openMailtoOrGmail(href: string): void {
  if (!href || !href.startsWith('mailto:')) return;

  const mailto = href.substring(7);
  const [email, queryPart] = mailto.split('?');
  let subject = '';

  if (queryPart) {
    const params = new URLSearchParams(queryPart);
    subject = params.get('subject') || 'Contact from Verification Portal';
  }

  const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);

  if (isMobile) {
    window.location.href = href;
  } else {
    const gmailUrl = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(email)}&su=${encodeURIComponent(subject)}`;
    window.open(gmailUrl, '_blank', 'noopener,noreferrer');
  }
}
