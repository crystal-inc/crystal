import type { Metadata } from 'next';
import { isSitePage } from '../content/site-pages';
import {
  DEFAULT_LOCALE,
  LOCALES,
  LOCALE_INFO,
  localizePath,
  type Locale,
} from '../i18n/locales';

export const SITE_URL = 'https://crystal.design';

/** A page's address in a language. */
export function siteUrl(path: string, locale: Locale = DEFAULT_LOCALE): string {
  return `${SITE_URL}${localizePath(locale, path)}`;
}

/**
 * Where a page's Markdown is on this site: the page's own path with `.md`
 * after it. The home page, which has no name to put it after, is `/index.md`.
 */
export function markdownPath(
  path: string,
  locale: Locale = DEFAULT_LOCALE,
): string {
  const address = localizePath(locale, path);
  return `${address === '/' ? '/index' : address}.md`;
}

/** The public address of a page's Markdown. */
export function markdownUrl(path: string, locale?: Locale): string {
  return `${SITE_URL}${markdownPath(path, locale)}`;
}

/**
 * The same page in every language, for search engines (hreflang): English is
 * also the page for every other language (`x-default`).
 */
export function languageAlternates(path: string): Record<string, string> {
  return {
    ...Object.fromEntries(
      LOCALES.map((locale) => [LOCALE_INFO[locale].tag, siteUrl(path, locale)]),
    ),
    'x-default': siteUrl(path),
  };
}

/**
 * Keep each page's search and social identity together; nested metadata
 * replaces parents. A page in every language names its language, and is
 * linked to its translations; a page in English only (the legal documents)
 * names none. A page with a Markdown version names it, for agents.
 */
export function pageMetadata(
  path: string,
  title: string,
  description: string,
  locale?: Locale,
): Metadata {
  const url = siteUrl(path, locale);
  return {
    title,
    description,
    alternates: {
      canonical: url,
      ...(locale ? { languages: languageAlternates(path) } : {}),
      ...(isSitePage(path)
        ? { types: { 'text/markdown': markdownUrl(path, locale) } }
        : {}),
    },
    openGraph: {
      type: 'website',
      url,
      siteName: 'Crystal',
      locale: LOCALE_INFO[locale ?? DEFAULT_LOCALE].ogLocale,
      title,
      description,
      images: [
        {
          url: `${SITE_URL}/og.jpg`,
          width: 1200,
          height: 630,
          alt: 'The Crystal logo, selected on a design canvas',
        },
      ],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [`${SITE_URL}/og.jpg`],
    },
  };
}
