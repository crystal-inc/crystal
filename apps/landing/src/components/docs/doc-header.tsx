import { notFound } from 'next/navigation';
import type { JSX } from 'react';
import { docSections, findDocPage } from '../../content/docs/pages';
import { getCopy } from '../../content/i18n';
import { LocaleLink } from '../../i18n/locale-link';
import type { Locale } from '../../i18n/locales';
import { markdownPath, markdownUrl } from '../../lib/seo';
import { docStructuredData } from '../../lib/structured-data';
import { JsonLd } from '../json-ld';
import { CopyPage } from './copy-page';

/**
 * The top of a docs page's MDX: the trail back (Docs › section) with the
 * page's copy button across from it, the title and its one-line lead, read from the page's entry in pages.ts, with the
 * same facts as structured data. An unknown page is a 404.
 */
export function DocHeader({
  locale,
  section,
  slug,
}: {
  locale: Locale;
  section: string;
  slug: string;
}): JSX.Element {
  const landingCopy = getCopy(locale);
  const entry = findDocPage(section, slug, docSections(landingCopy));
  if (!entry) notFound();
  const copy = landingCopy.docs;

  return (
    <header className='doc-header'>
      <JsonLd data={docStructuredData(locale, entry)} />
      <div className='doc-topline'>
        <nav aria-label={copy.breadcrumbLabel} className='doc-breadcrumb'>
          <LocaleLink href='/docs'>{copy.title}</LocaleLink>
          <span aria-hidden='true'>/</span>
          <LocaleLink href={`/docs#${entry.section.id}`}>
            {entry.section.title}
          </LocaleLink>
        </nav>
        {/* Keyed by its page: the next one starts closed, with nothing copied. */}
        <CopyPage
          key={entry.href}
          markdownHref={markdownPath(entry.href, locale)}
          markdownUrl={markdownUrl(entry.href, locale)}
        />
      </div>
      <h1>{entry.page.title}</h1>
      <p className='doc-lead'>{entry.page.description}</p>
    </header>
  );
}
