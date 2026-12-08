import type { Metadata } from 'next';
import { Footer } from '@/components/Footer';
import { Header } from '@/components/Header';
import { PrivacyPolicyContent } from '@/components/LegalContent';

export const metadata: Metadata = {
  title: 'Privacy Policy | CR&PC Verification',
};

export default function PrivacyPage() {
  return (
    <div className="page-wrapper" style={{ background: 'none' }}>
      <Header brandCase="title" showBackLink standaloneLegalBack />
      <main className="legal-wrapper">
        <div className="legal-container">
          <PrivacyPolicyContent />
        </div>
      </main>
      <Footer activeLegal="privacy" />
    </div>
  );
}
