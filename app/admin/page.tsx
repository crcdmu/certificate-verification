import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { AdminPanelClient } from '@/components/AdminPanelClient';
import { Footer } from '@/components/Footer';
import { Header } from '@/components/Header';
import {
  ADMIN_COOKIE_NAME,
  getAdminSessionSecret,
  verifyAdminSessionToken,
} from '@/lib/admin-auth';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Admin Console | CR&PC Verification',
  description: 'Restricted CR&PC certificate administration console.',
  robots: {
    index: false,
    follow: false,
  },
};

export default async function AdminPage() {
  const cookieStore = await cookies();
  const token = cookieStore.get(ADMIN_COOKIE_NAME)?.value;
  const session = verifyAdminSessionToken(token, getAdminSessionSecret());

  return (
    <div className="page-wrapper" style={{ background: 'none' }}>
      <Header brandCase="title" showBackLink standaloneLegalBack />
      <main className="legal-wrapper admin-wrapper">
        <AdminPanelClient
          initialAuthenticated={session.valid}
          initialExpiresAt={session.valid ? session.exp : null}
          initialExpiredNotice={!session.valid && session.reason === 'expired'}
        />
      </main>
      <Footer />
    </div>
  );
}
