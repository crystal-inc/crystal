import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import localFont from 'next/font/local';
import { UmamiAnalytics } from '../components/umami-analytics';
import { SITE_URL } from '../lib/seo';
import './globals.css';

/* InterVariable's wght axis runs 100–900. Without the range the @font-face
   declares weight 400 only, and WebKit draws every heavier weight as a
   synthesized bold on top of the axis. */
const inter = localFont({
  src: '../../../../packages/client/product/src/assets/fonts/InterVariable.ttf',
  weight: '100 900',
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

// Page-specific search and social tags live with each route, so legal and
// signup pages never inherit the homepage canonical or social title.
export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  robots: { index: true, follow: true, 'max-image-preview': 'large' },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: ReactNode;
}>) {
  return (
    <html lang='en'>
      <body className={`${inter.variable} ${satoshi.variable}`}>
        {children}
        <UmamiAnalytics />
      </body>
    </html>
  );
}
