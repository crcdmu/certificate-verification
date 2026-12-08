import { toSVG, type QROptions } from '@/lib/qr/svg';

export type QRCodeProps = QROptions & { value: string; className?: string };

/** Works in both Server and Client Components. */
export function QRCode({ value, className, ...options }: QRCodeProps) {
  return <div className={className} dangerouslySetInnerHTML={{ __html: toSVG(value, options) }} />;
}
