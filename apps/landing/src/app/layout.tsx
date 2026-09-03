import type { Metadata } from 'next';
import Script from 'next/script';
import type { ReactNode } from 'react';
import localFont from 'next/font/local';
import { landingCopy } from '../content/landing-copy';
import './globals.css';

const UMAMI_DOMAINS = ['crystal.design'] as const;
const UMAMI_WEBSITE_ID = '7c9f243d-3603-4929-8733-2999b1dfeed7';

const inter = localFont({
  src: '../../../../packages/client/product/src/assets/fonts/InterVariable.ttf',
  variable: '--font-inter',
});

export const metadata: Metadata = {
  title: landingCopy.metadataTitle,
  description: landingCopy.metadataDescription,
};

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
      <body className={inter.variable}>
        {children}
        {process.env.NODE_ENV === 'production' ? (
          <UmamiAnalytics />
        ) : null}
      </body>
    </html>
  );
}
