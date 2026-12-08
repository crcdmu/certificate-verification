import { notFound, redirect } from 'next/navigation';
import { decodeCompactCertificateCode } from '@/lib/qr/certificate';
import { CERT_ID_REGEX } from '@/lib/verification';

export default async function CompactCertificateRedirectPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  const trimmed = code.trim().toUpperCase();
  const certId = CERT_ID_REGEX.test(trimmed)
    ? trimmed
    : decodeCompactCertificateCode(code);
  if (!certId) {
    notFound();
  }
  redirect(`/?id=${encodeURIComponent(certId)}`);
}
