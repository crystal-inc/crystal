import type { Metadata } from 'next';
import { docSections, findDocPage } from '../../content/docs/pages';
import { getCopy } from '../../content/i18n';
import type { Locale } from '../../i18n/locales';
import { pageMetadata } from '../../lib/seo';

/** A docs page's search and social tags, from its entry in pages.ts. */
export function docMetadata(
  locale: Locale,
  sectionId: string,
  slug: string,
): Metadata {
  const entry = findDocPage(sectionId, slug, docSections(getCopy(locale)));
  if (!entry)
    throw new Error(`No docs page registered for "${sectionId}/${slug}".`);
  return pageMetadata(
    entry.href,
    `${entry.page.title} - Crystal Docs`,
    entry.page.description,
    locale,
  );
}
