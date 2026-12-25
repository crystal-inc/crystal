'use client';

import { useRouter } from 'next/navigation';
import type { JSX } from 'react';
import { useCopy, useLocale, usePagePath } from '../i18n/locale-context';
import {
  LOCALE_COOKIE,
  LOCALES,
  LOCALE_INFO,
  isLocale,
  localizePath,
  type Locale,
} from '../i18n/locales';

/** A year: the choice stands until the reader makes another. */
const COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

/** Remembers the reader's language, for proxy.ts to read. */
function remember(locale: Locale) {
  document.cookie = `${LOCALE_COOKIE}=${locale}; path=/; max-age=${COOKIE_MAX_AGE}; samesite=lax; secure`;
}

/**
 * The footer's language: each language by its own name. Choosing one opens
 * this page in it and keeps it for the reader's next visits, over the one
 * their country chose (proxy.ts).
 */
export function LocaleSwitcher(): JSX.Element {
  const locale = useLocale();
  const pagePath = usePagePath();
  const copy = useCopy().common;
  const router = useRouter();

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
          if (!isLocale(next)) return;
          remember(next);
          // This page in that language: the same view, at the same place on it.
          const { search, hash } = window.location;
          router.push(`${localizePath(next, pagePath)}${search}${hash}`);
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
