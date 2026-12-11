'use client';

import { useCopy } from '../../i18n/locale-context';
import { LocaleLink } from '../../i18n/locale-link';

/**
 * A page that is not here, in the page's language (the root layout gives
 * it): a heading, a line and the way home.
 */
export default function NotFound() {
  const copy = useCopy().common;
  return (
    <main className='not-found' id='main-content'>
      <div className='section-intro'>
        <h1>{copy.notFoundTitle}</h1> <p>{copy.notFoundLead}</p>
      </div>
      <LocaleLink
        className='hero-primary hero-action inline-flex items-center justify-center rounded-full font-medium text-white'
        href='/'
      >
        {copy.notFoundAction}
      </LocaleLink>
    </main>
  );
}
