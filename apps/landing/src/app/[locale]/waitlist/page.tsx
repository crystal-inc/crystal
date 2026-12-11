import type { Metadata } from 'next';
import { WaitlistScreen } from '../../../components/waitlist-screen';
import { getCopy } from '../../../content/i18n';
import { pageLocale, type LocaleParams } from '../../../i18n/params';
import { pageMetadata } from '../../../lib/seo';

export async function generateMetadata({
  params,
}: LocaleParams): Promise<Metadata> {
  const locale = await pageLocale(params);
  const copy = getCopy(locale).waitlist;
  return pageMetadata(
    '/waitlist',
    copy.metadataTitle,
    copy.metadataDescription,
    locale,
  );
}

export default async function WaitlistPage({ params }: LocaleParams) {
  return <WaitlistScreen locale={await pageLocale(params)} />;
}
