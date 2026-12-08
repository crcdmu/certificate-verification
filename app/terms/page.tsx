import type { Metadata } from 'next';
import { Footer } from '@/components/Footer';
import { Header } from '@/components/Header';
import { TermsOfUseContent } from '@/components/LegalContent';

export const metadata: Metadata = {
  title: 'Terms of Use | CR&PC Verification',
};

export default function TermsPage() {
  return (
    <div className="page-wrapper" style={{ background: 'none' }}>
      <Header brandCase="title" showBackLink standaloneLegalBack />
      <main className="legal-wrapper">
        <div className="legal-container">
          <TermsOfUseContent />
        </div>
      </main>
      <Footer activeLegal="terms" />
    </div>
  );
}
