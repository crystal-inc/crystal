import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import localFont from 'next/font/local';
import { landingCopy } from '../content/landing-copy';
import './globals.css';

const inter = localFont({
  src: '../../../../packages/client/product/src/assets/fonts/InterVariable.ttf',
  variable: '--font-inter',
});

export const metadata: Metadata = {
  title: landingCopy.metadataTitle,
  description: landingCopy.metadataDescription,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: ReactNode;
}>) {
  return (
    <html lang="en">
      <body className={inter.variable}>{children}</body>
    </html>
  );
}
