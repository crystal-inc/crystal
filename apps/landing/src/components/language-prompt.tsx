'use client';

import { useState, type JSX } from 'react';
import {
  rememberOfferClosed,
  shouldOfferEnglish,
  useChooseLocale,
} from '../i18n/locale-choice';
import { useLocale, usePagePath } from '../i18n/locale-context';
import { DEFAULT_LOCALE, LOCALE_INFO, type Locale } from '../i18n/locales';
import { useHydrated } from './use-hydrated';

/**
 * The way back to English for a reader whose browser chose the page's
 * language (proxy.ts): a card in the bottom right corner, over the page and
 * never in its way. Its words are English in every language, for the reader
 * who cannot read the page, so they are here and not in the dictionaries.
 *
 * Never on an invitation: another language is another page, which would ask
 * for the invitation again and lose one the reader has just accepted.
 */
export function LanguagePrompt(): JSX.Element | null {
  const locale = useLocale();
  // The pages are built ahead: only the browser knows how the reader got here.
  const hydrated = useHydrated();
  const onInvitation = usePagePath() === '/invite';
  if (!hydrated || locale === DEFAULT_LOCALE || onInvitation) return null;
  return <PromptCard key={locale} locale={locale} />;
}

function PromptCard({ locale }: { locale: Locale }): JSX.Element | null {
  const [offered] = useState(() => shouldOfferEnglish(locale));
  const [open, setOpen] = useState(true);
  const chooseLocale = useChooseLocale();
  if (!offered) return null;

  const language = new Intl.DisplayNames(['en'], { type: 'language' }).of(
    LOCALE_INFO[locale].tag,
  );

  return (
    <aside
      aria-label='Language'
      className='language-prompt'
      data-open={open || undefined}
      lang='en'
    >
      <p className='language-prompt-title'>This page is in {language}</p>
      <p className='language-prompt-lead'>
        We matched your browser’s language.
      </p>
      <button
        className='language-prompt-action hero-primary'
        onClick={() => {
          setOpen(false);
          chooseLocale(DEFAULT_LOCALE);
        }}
        type='button'
      >
        Switch to English
      </button>
      <button
        aria-label='Close'
        className='language-prompt-close'
        onClick={() => {
          setOpen(false);
          rememberOfferClosed(locale);
        }}
        type='button'
      >
        <svg aria-hidden='true' fill='none' viewBox='0 0 16 16'>
          <path
            d='m4 4 8 8M12 4l-8 8'
            stroke='currentColor'
            strokeLinecap='round'
            strokeWidth='1.5'
          />
        </svg>
      </button>
    </aside>
  );
}
