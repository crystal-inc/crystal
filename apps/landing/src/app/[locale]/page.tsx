import type { Metadata } from 'next';
import { JsonLd } from '../../components/json-ld';
import { LandingPage } from '../../components/landing-page';
import { getCopy } from '../../content/i18n';
import { pageLocale, type LocaleParams } from '../../i18n/params';
import { pageMetadata } from '../../lib/seo';
import { landingStructuredData } from '../../lib/structured-data';

export async function generateMetadata({
  params,
}: LocaleParams): Promise<Metadata> {
  const locale = await pageLocale(params);
  const copy = getCopy(locale);
  return pageMetadata(
    '/',
    copy.metadataTitle,
    copy.metadataDescription,
    locale,
  );
}

export default async function Page({ params }: LocaleParams) {
  const locale = await pageLocale(params);
  return (
    <>
      <JsonLd data={landingStructuredData(locale)} />
      <LandingPage locale={locale} />
    </>
  );
}
