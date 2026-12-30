'use client';

import { useRouter } from 'next/navigation';
import { usePagePath } from './locale-context';
import {
  AUTO_LOCALE_COOKIE,
  LOCALE_COOKIE,
  PROMPT_CLOSED_COOKIE,
  isLocale,
  localizePath,
  type Locale,
} from './locales';

/** A year: an answer stands until the reader gives another. */
const COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

function writeCookie(name: string, value: string) {
  document.cookie = `${name}=${value}; path=/; max-age=${COOKIE_MAX_AGE}; samesite=lax; secure`;
}

function readCookie(name: string): string | undefined {
  return document.cookie
    .split('; ')
    .find((cookie) => cookie.startsWith(`${name}=`))
    ?.slice(name.length + 1);
}

/**
 * Opens this page in the language the reader picks, the same view at the
 * same place on it, and keeps that language for their next visits, over the
 * one their browser chose (proxy.ts).
 */
export function useChooseLocale(): (locale: Locale) => void {
  const pagePath = usePagePath();
  const router = useRouter();
  return (locale) => {
    writeCookie(LOCALE_COOKIE, locale);
    const { search, hash } = window.location;
    router.push(`${localizePath(locale, pagePath)}${search}${hash}`);
  };
}

/**
 * Whether to offer English on a page in this language: the browser chose it,
 * the reader has chosen none, and has not closed the offer in it before.
 */
export function shouldOfferEnglish(locale: Locale): boolean {
  return (
    readCookie(AUTO_LOCALE_COOKIE) === locale &&
    readCookie(PROMPT_CLOSED_COOKIE) !== locale &&
    !isLocale(readCookie(LOCALE_COOKIE))
  );
}

/**
 * Remembers that the reader closed the offer in this language. Not a choice
 * of it: set to another language, the browser chooses that one.
 */
export function rememberOfferClosed(locale: Locale) {
  writeCookie(PROMPT_CLOSED_COOKIE, locale);
}
