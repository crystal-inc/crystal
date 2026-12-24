import type { Metadata } from 'next';
import { headers } from 'next/headers';
import {
  MacDownloadPage,
  WaitlistPage,
} from '../../../components/download-page';
import { Footer } from '../../../components/footer';
import { Navigation } from '../../../components/navigation';
import { getCopy } from '../../../content/i18n';
import { pageLocale, type LocaleParams } from '../../../i18n/params';
import { downloadView } from '../../../lib/download-view';
import { pageMetadata } from '../../../lib/seo';
import { waitlistSystem } from '../../../lib/visitor-client';
import { currentStableRelease } from '../../../server/downloads/current-stable-release';

export async function generateMetadata({
  params,
}: LocaleParams): Promise<Metadata> {
  const locale = await pageLocale(params);
  const copy = getCopy(locale).download;
  // Never indexed, so it names no canonical address or translations.
  return {
    ...pageMetadata(
      '/download',
      copy.metadataTitle,
      copy.metadataDescription,
      locale,
    ),
    alternates: undefined,
    robots: { index: false, follow: false },
    referrer: 'no-referrer',
  };
}
export const dynamic = 'force-dynamic';

export default async function Download({
  params,
  searchParams,
}: LocaleParams & {
  searchParams: Promise<{ for?: string | string[] }>;
}) {
  const locale = await pageLocale(params);
  const visitor = await headers();
  const view = downloadView(visitor, (await searchParams).for);
  const release =
    view === 'download'
      ? ((await currentStableRelease()) ?? undefined)
      : undefined;
  return (
    <>
      <Navigation locale={locale} />
      <main className='landing-page' id='main-content'>
        {view === 'waitlist' ? (
          <WaitlistPage locale={locale} system={waitlistSystem(visitor)} />
        ) : (
          <MacDownloadPage locale={locale} release={release} />
        )}
      </main>
      <Footer locale={locale} />
    </>
  );
}
