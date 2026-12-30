'use client';

import type { JSX } from 'react';
import { useChooseLocale } from '../i18n/locale-choice';
import { useCopy, useLocale } from '../i18n/locale-context';
import { LOCALES, LOCALE_INFO, isLocale } from '../i18n/locales';

/**
 * The footer's language: each language by its own name. Choosing one opens
 * this page in it and keeps it for the reader's next visits, over the one
 * their browser chose (proxy.ts).
 */
export function LocaleSwitcher(): JSX.Element {
  const locale = useLocale();
  const copy = useCopy().common;
  const chooseLocale = useChooseLocale();

  return (
    <label className='footer-language'>
      <svg aria-hidden='true' fill='none' viewBox='0 0 16 16'>
        <circle
          cx='8'
          cy='8'
          r='6.25'
          stroke='currentColor'
          strokeWidth='1.2'
        />
        <path
          d='M1.75 8h12.5M8 1.75c1.7 1.75 2.5 3.83 2.5 6.25S9.7 12.5 8 14.25C6.3 12.5 5.5 10.42 5.5 8S6.3 3.5 8 1.75Z'
          stroke='currentColor'
          strokeWidth='1.2'
        />
      </svg>
      <span className='footer-language-name'>{LOCALE_INFO[locale].name}</span>
      <select
        aria-label={copy.language}
        onChange={(event) => {
          const next = event.target.value;
          if (isLocale(next)) chooseLocale(next);
        }}
        value={locale}
      >
        {LOCALES.map((option) => (
          <option key={option} lang={LOCALE_INFO[option].tag} value={option}>
            {LOCALE_INFO[option].name}
          </option>
        ))}
      </select>
      <svg
        aria-hidden='true'
        className='footer-language-chevron'
        fill='none'
        viewBox='0 0 12 12'
      >
        <path
          d='M3 4.5 6 7.5l3-3'
          stroke='currentColor'
          strokeLinecap='round'
          strokeLinejoin='round'
          strokeWidth='1.25'
        />
      </svg>
    </label>
  );
}
