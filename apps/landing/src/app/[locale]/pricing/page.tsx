import type { Metadata } from 'next';
import { PricingPage } from '../../../components/pricing-page';
import { Footer } from '../../../components/footer';
import { Navigation } from '../../../components/navigation';
import { getCopy } from '../../../content/i18n';
import { pageLocale, type LocaleParams } from '../../../i18n/params';
import { pageMetadata } from '../../../lib/seo';

export async function generateMetadata({
  params,
}: LocaleParams): Promise<Metadata> {
  const locale = await pageLocale(params);
  const copy = getCopy(locale).pricing;
  return pageMetadata(
    '/pricing',
    copy.metadataTitle,
    copy.metadataDescription,
    locale,
  );
}

export default async function Pricing({ params }: LocaleParams) {
  const locale = await pageLocale(params);
  return (
    <>
      <Navigation locale={locale} />
      <main className='landing-page' id='main-content'>
        <PricingPage locale={locale} />
      </main>
      <Footer locale={locale} />
    </>
  );
}
