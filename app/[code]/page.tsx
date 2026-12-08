import { notFound, redirect } from 'next/navigation';
import { decodeCompactCertificateCode } from '@/lib/qr/certificate';

export default async function CompactCertificateRedirectPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  const certId = decodeCompactCertificateCode(code);
  if (!certId) {
    notFound();
  }
  redirect(`/?id=${encodeURIComponent(certId)}`);
}
