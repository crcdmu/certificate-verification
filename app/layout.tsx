import type { Metadata } from 'next';
import { Inter } from 'next/font/google';
import './globals.css';

const inter = Inter({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700', '800'],
  variable: '--font-inter',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Certificate Verification | CR&PC, Dhanamanjuri University',
  description:
    'certificate verification portal for the Campus Recruitment & Placement Cell, Dhanamanjuri University. Verify student certificate authenticity.',
  keywords: [
    'Dhanamanjuri University',
    'DMU',
    'CR&PC',
    'Certificate Verification',
    'Placement Cell',
  ],
  robots: {
    index: true,
    follow: true,
  },
  openGraph: {
    type: 'website',
    url: 'https://verification-dmu.vercel.app/',
    title: 'Certificate Verification | CR&PC, DMU',
    description:
      'certificate verification portal for the Campus Recruitment & Placement Cell, Dhanamanjuri University.',
    images: [
      {
        url: 'https://verification-dmu.vercel.app/logo_b.png',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Certificate Verification | CR&PC, DMU',
    description:
      'certificate verification portal for the Campus Recruitment & Placement Cell, Dhanamanjuri University.',
  },
  icons: {
    icon: [{ url: '/dmu.svg', type: 'image/svg+xml' }],
  },
  alternates: {
    canonical: 'https://verification-dmu.vercel.app/',
  },
};

const themeInitScript = `(function(){try{var s=localStorage.getItem('theme');var d=window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches;var t=(s==='dark'||s==='light')?s:(d?'dark':'light');document.documentElement.setAttribute('data-theme',t);}catch(e){}})();`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={inter.variable} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
