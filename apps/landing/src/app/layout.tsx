import type { Metadata } from 'next';
import Script from 'next/script';
import type { ReactNode } from 'react';
import localFont from 'next/font/local';
import { landingCopy } from '../content/landing-copy';
import './globals.css';

const inter = localFont({
  src: '../../../../packages/client/product/src/assets/fonts/InterVariable.ttf',
  variable: '--font-inter',
});

/* The hero headline's display face (Fontshare, ITF free license): regular
   for the sentence, medium for its emphasized last word. */
const satoshi = localFont({
  src: [
    { path: '../assets/fonts/Satoshi-Regular.woff2', weight: '400' },
    { path: '../assets/fonts/Satoshi-Medium.woff2', weight: '500' },
  ],
  variable: '--font-satoshi',
});

/* Social crawlers (Slack, X, LinkedIn, WhatsApp) read these tags from the
   HTML without running JS, and require ABSOLUTE image URLs — metadataBase
   is what resolves the relative paths below. One 1200×630 (1.91:1) image
   serves both Open Graph and X's summary_large_image card. */
export const metadata: Metadata = {
  metadataBase: new URL('https://crystal.design'),
  title: landingCopy.metadataTitle,
  description: landingCopy.metadataDescription,
  openGraph: {
    type: 'website',
    url: '/',
    siteName: 'Crystal',
    title: landingCopy.metadataTitle,
    description: landingCopy.metadataDescription,
    images: [
      {
        url: '/og.jpg',
        width: 1200,
        height: 630,
        alt: 'Meet Crystal — join the waitlist',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: landingCopy.metadataTitle,
    description: landingCopy.metadataDescription,
    images: ['/og.jpg'],
  },
};

const UMAMI_DOMAINS = ['crystal.design'] as const;
const UMAMI_WEBSITE_ID = '7c9f243d-3603-4929-8733-2999b1dfeed7';

function UmamiAnalytics() {
  return (
    <Script
      data-domains={UMAMI_DOMAINS.join(',')}
      data-do-not-track="true"
      data-exclude-hash="true"
      data-website-id={UMAMI_WEBSITE_ID}
      id="umami-analytics"
      src="https://cloud.umami.is/script.js"
      strategy="afterInteractive"
    />
  );
}

export default function RootLayout({
  children,
}: Readonly<{
  children: ReactNode;
}>) {
  return (
    <html lang="en">
      <body className={`${inter.variable} ${satoshi.variable}`}>
        {children}
        {process.env.NODE_ENV === 'production' ? (
          <UmamiAnalytics />
        ) : null}
      </body>
    </html>
  );
}
