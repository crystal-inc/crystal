import type { Metadata } from 'next';
import { DocHeader } from '../../../../../../components/docs/doc-header';
import { docMetadata } from '../../../../../../components/docs/doc-metadata';
import { MDX_COMPONENTS } from '../../../../../../components/docs/mdx-components';
import { docBody } from '../../../../../../content/bodies';
import { DOC_SECTIONS } from '../../../../../../content/docs/pages';
import { LOCALES } from '../../../../../../i18n/locales';
import { pageLocale } from '../../../../../../i18n/params';

type DocParams = {
  params: Promise<{ locale: string; section: string; slug: string }>;
};

export function generateStaticParams() {
  return LOCALES.flatMap((locale) =>
    DOC_SECTIONS.flatMap((section) =>
      section.pages.map((page) => ({
        locale,
        section: section.id,
        slug: page.slug,
      })),
    ),
  );
}

export const dynamicParams = false;

export async function generateMetadata({
  params,
}: DocParams): Promise<Metadata> {
  const locale = await pageLocale(params);
  const { section, slug } = await params;
  return docMetadata(locale, section, slug);
}

/** A docs page: its header from pages.ts, then its body in the page's language. */
export default async function DocPage({ params }: DocParams) {
  const locale = await pageLocale(params);
  const { section, slug } = await params;
  const Body = await docBody(locale, section, slug);
  return (
    <>
      <DocHeader locale={locale} section={section} slug={slug} />
      <Body components={MDX_COMPONENTS} />
    </>
  );
}
