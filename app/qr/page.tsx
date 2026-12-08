import type { Metadata } from 'next';
import { Footer } from '@/components/Footer';
import { Header } from '@/components/Header';
import { QrGeneratorClient } from '@/components/QrGeneratorClient';

export const metadata: Metadata = {
  title: 'QR Generator | CR&PC Verification',
  description:
    'Generate direct certificate verification QR codes for CR&PC, Dhanamanjuri University.',
};

export default function QRGeneratorPage() {
  return (
    <div className="page-wrapper" style={{ background: 'none' }}>
      <Header brandCase="title" showBackLink standaloneLegalBack />
      <main className="legal-wrapper qr-gen-wrapper">
        <QrGeneratorClient />
      </main>
      <Footer />
    </div>
  );
}
