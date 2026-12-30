import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import localFont from 'next/font/local';
import { LanguagePrompt } from '../../components/language-prompt';
import { PageViewAnalytics } from '../../components/page-view-analytics';
import { UmamiAnalytics } from '../../components/umami-analytics';
import { VisitAttributionProvider } from '../../components/visit-attribution';
import { getCopy } from '../../content/i18n';
import { LocaleProvider } from '../../i18n/locale-context';
import { LOCALES, LOCALE_INFO } from '../../i18n/locales';
import { pageLocale, type LocaleParams } from '../../i18n/params';
import { SITE_URL } from '../../lib/seo';
import '../globals.css';

/* InterVariable's wght axis runs 100–900. Without the range the @font-face
   declares weight 400 only, and WebKit draws every heavier weight as a
   synthesized bold on top of the axis. */
const inter = localFont({
  src: '../../../../../packages/client/product/src/assets/fonts/InterVariable.ttf',
  weight: '100 900',
  variable: '--font-inter',
});

/** Every language is a page of its own, built ahead; any other segment is a 404. */
export function generateStaticParams() {
  return LOCALES.map((locale) => ({ locale }));
}

export const dynamicParams = false;

// Page-specific search and social tags live with each route, so legal and
// signup pages never inherit the homepage canonical or social title.
export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  robots: { index: true, follow: true, 'max-image-preview': 'large' },
  icons: { icon: '/icon.svg' },
};

/**
 * The site's root: the page in its language (`<html lang>`), and that
 * language's words for the client components under it.
 */
export default async function RootLayout({
  children,
  params,
}: Readonly<{ children: ReactNode }> & LocaleParams) {
  const locale = await pageLocale(params);

  return (
    <html lang={LOCALE_INFO[locale].tag}>
      <body className={inter.variable}>
        <VisitAttributionProvider>
          <LocaleProvider copy={getCopy(locale)} locale={locale}>
            {children}
            <LanguagePrompt />
            <PageViewAnalytics />
          </LocaleProvider>
        </VisitAttributionProvider>
        <UmamiAnalytics />
      </body>
    </html>
  );
}
