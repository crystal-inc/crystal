import type { JSX } from 'react';
import FIGURES from '../../content/docs/figures.json';
import {
  START_HERE,
  docHref,
  docSections,
  findDocPage,
} from '../../content/docs/pages';
import { getCopy } from '../../content/i18n';
import { LocaleLink as Link } from '../../i18n/locale-link';
import type { Locale } from '../../i18n/locales';
import { DocsSearch } from './docs-search';

/** The docs home: the heading as the landing's sections set it, then every section's pages. */
export function DocsIndex({ locale }: { locale: Locale }): JSX.Element {
  const landingCopy = getCopy(locale);
  const copy = landingCopy.docs;
  const sections = docSections(landingCopy);

  return (
    <div className='docs-home'>
      <header className='docs-home-head'>
        <div className='section-intro'>
          <h1>{copy.heading}</h1> <p>{copy.lead}</p>
        </div>
        <DocsSearch />
      </header>
      <section aria-labelledby='docs-start' className='docs-home-section'>
        <div className='docs-home-section-head'>
          <h2 id='docs-start'>{copy.startHere}</h2>
        </div>
        <ul className='docs-home-start'>
          {START_HERE.map(({ page: path, figure }) => {
            const [section = '', slug = ''] = path.split('/');
            const entry = findDocPage(section, slug, sections);
            if (!entry) throw new Error(`START_HERE names no page: ${path}`);
            const size = FIGURES[figure as keyof typeof FIGURES];
            return (
              <li key={path}>
                <Link className='docs-home-feature' href={entry.href}>
                  <span className='docs-home-feature-stage'>
                    <img
                      alt=''
                      decoding='async'
                      height={size.height}
                      src={`/docs/figures/${figure}.webp`}
                      width={size.width}
                    />
                  </span>
                  <span className='docs-home-page-title'>
                    {entry.page.title}
                  </span>
                  <span className='docs-home-page-description'>
                    {entry.page.description}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </section>
      {sections.map((section) => (
        <section
          aria-labelledby={`docs-${section.id}`}
          className='docs-home-section'
          id={section.id}
          key={section.id}
        >
          <div className='docs-home-section-head'>
            <h2 id={`docs-${section.id}`}>{section.title}</h2>
            <p>{section.description}</p>
          </div>
          <ul className='docs-home-pages'>
            {section.pages.map((page) => (
              <li key={page.slug}>
                <Link className='docs-home-page' href={docHref(section, page)}>
                  <span className='docs-home-page-title'>{page.title}</span>
                  <span className='docs-home-page-description'>
                    {page.description}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
