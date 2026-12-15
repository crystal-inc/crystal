import type { Metadata } from 'next';
import { DocsIndex } from '../../../components/docs/docs-index';
import { getCopy } from '../../../content/i18n';
import { pageLocale, type LocaleParams } from '../../../i18n/params';
import { pageMetadata } from '../../../lib/seo';

export async function generateMetadata({
  params,
}: LocaleParams): Promise<Metadata> {
  const locale = await pageLocale(params);
  const copy = getCopy(locale).docs;
  return pageMetadata(
    '/docs',
    copy.metadataTitle,
    copy.metadataDescription,
    locale,
  );
}

export default async function Docs({ params }: LocaleParams) {
  return <DocsIndex locale={await pageLocale(params)} />;
}
