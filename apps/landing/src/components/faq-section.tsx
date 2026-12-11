import type { JSX } from 'react';
import { getCopy } from '../content/i18n';
import type { Locale } from '../i18n/locales';

/**
 * Common questions: the intro over them, as every section's, and the
 * questions in two columns as native disclosures, which open without script and
 * are searchable with find-in-page. page.tsx publishes the same questions as
 * FAQPage data, and llms.txt lists them.
 */
export function FaqSection({ locale }: { locale: Locale }): JSX.Element {
  const landingCopy = getCopy(locale);
  const copy = landingCopy.faq;
  // Two columns, the first half of the questions on the left; each column
  // opens on its own, so an answer never moves the other column.
  const half = Math.ceil(copy.items.length / 2);
  const columns = [copy.items.slice(0, half), copy.items.slice(half)];

  return (
    <section
      aria-labelledby='faq-heading'
      className='faq-section landing-section'
      data-section='faq'
      id='faq'
    >
      <header className='section-intro faq-intro'>
        <h2 id='faq-heading'>{copy.title}</h2> <p>{copy.lead}</p>
      </header>
      <div className='faq-list'>
        {columns.map((column, index) => (
          <div className='faq-column' key={index}>
            {column.map((item) => (
              <details className='faq-item' key={item.question}>
                <summary>
                  <h3>{item.question}</h3>
                  <span aria-hidden='true' className='faq-toggle' />
                </summary>
                <p>{item.answer}</p>
              </details>
            ))}
          </div>
        ))}
      </div>
    </section>
  );
}
