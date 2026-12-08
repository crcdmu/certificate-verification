import { encodeQR, type ECLevel } from './encode.ts';

export interface QROptions {
  /** Error correction. Default 'L'. */
  level?: ECLevel;
  /** Rendered width and height in px. Default 256. */
  size?: number;
  /** Quiet zone in modules. The QR standard asks for 4. */
  margin?: number;
  /** Module color. Keep it much darker than the background. */
  dark?: string;
  light?: string;
  /** Accessible label. */
  title?: string;
}

const escapeXml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const SAFE_SVG_TAG_REGEX = /^<\/?(svg|rect|path)(?=[\s/>])/i;
const UNSAFE_SVG_ATTR_OR_URI_REGEX = /(?:^|\s)on[a-z]+\s*=|javascript:|vbscript:|data:text\/html/i;

/** Validates that a persisted QR SVG contains only static SVG geometry and no active scripting. */
export function isSafeQrSvg(svg: unknown): svg is string {
  if (typeof svg !== 'string') return false;
  const trimmed = svg.trim();
  if (!trimmed.startsWith('<svg') || !trimmed.endsWith('</svg>')) return false;
  if (UNSAFE_SVG_ATTR_OR_URI_REGEX.test(trimmed)) return false;

  const tags = trimmed.match(/<[^>]*>/g);
  if (!tags || tags.length < 2) return false;
  return tags.every((tag) => SAFE_SVG_TAG_REGEX.test(tag));
}

const isFinderModule = (x: number, y: number, count: number) =>
  (x < 7 && y < 7) || (x >= count - 7 && y < 7) || (x < 7 && y >= count - 7);

export function toSVG(text: string, options: QROptions = {}): string {
  const {
    size = 256,
    margin = 4,
    dark = '#853e3e',
    light = '#ffffff',
    title = 'QR code',
  } = options;

  const matrix = encodeQR(text, options.level ?? 'L');
  const count = matrix.length;
  const full = count + margin * 2;
  const escapedDark = escapeXml(dark);
  const escapedLight = escapeXml(light);

  // One path, with horizontal runs merged, keeps the markup small.
  // Finder patterns are skipped here and drawn separately with rounded eyes.
  let path = '';
  matrix.forEach((row, y) => {
    for (let x = 0; x < count; x++) {
      if (!row[x] || isFinderModule(x, y, count)) continue;
      let end = x;
      while (end < count && row[end] && !isFinderModule(end, y, count)) end++;
      path += `M${x + margin} ${y + margin}h${end - x}v1h${x - end}z`;
      x = end;
    }
  });

  const finders = [
    [margin, margin],
    [margin + count - 7, margin],
    [margin, margin + count - 7],
  ]
    .map(
      ([fx, fy]) =>
        `<rect x="${fx}" y="${fy}" width="7" height="7" rx="1" fill="${escapedDark}"/>` +
        `<rect x="${fx + 1}" y="${fy + 1}" width="5" height="5" rx="0.45" fill="${escapedLight}"/>` +
        `<rect x="${fx + 2}" y="${fy + 2}" width="3" height="3" rx="0.6" fill="${escapedDark}"/>`
    )
    .join('');

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${full} ${full}" role="img" aria-label="${escapeXml(title)}">` +
    `<rect width="${full}" height="${full}" fill="${escapedLight}"/>` +
    `<path d="${path}" fill="${escapedDark}" shape-rendering="crispEdges"/>` +
    finders +
    `</svg>`
  );
}
