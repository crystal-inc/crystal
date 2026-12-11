/**
 * The site's languages. English is the default and has no prefix in its
 * URLs (`/pricing`); every other language lives under its own
 * (`/ja/pricing`). A visitor's first page is chosen by the country they
 * browse from (proxy.ts), never by the browser's language; the footer's
 * switcher overrides it for good (the `LOCALE_COOKIE`).
 */
export const LOCALES = ['en', 'zh', 'hi', 'ja', 'es', 'pt'] as const;

export type Locale = (typeof LOCALES)[number];

export const DEFAULT_LOCALE: Locale = 'en';

/** The visitor's own choice, from the footer's switcher. */
export const LOCALE_COOKIE = 'crystal-locale';

type LocaleInfo = {
  /** The language's name in itself, as the switcher lists it. */
  readonly name: string;
  /** `<html lang>` and hreflang. */
  readonly tag: string;
  /** Open Graph's `og:locale`. */
  readonly ogLocale: string;
};

export const LOCALE_INFO: Readonly<Record<Locale, LocaleInfo>> = {
  en: { name: 'English', tag: 'en', ogLocale: 'en_US' },
  zh: { name: '简体中文', tag: 'zh-Hans', ogLocale: 'zh_CN' },
  hi: { name: 'हिन्दी', tag: 'hi', ogLocale: 'hi_IN' },
  ja: { name: '日本語', tag: 'ja', ogLocale: 'ja_JP' },
  es: { name: 'Español', tag: 'es', ogLocale: 'es_ES' },
  pt: { name: 'Português', tag: 'pt-BR', ogLocale: 'pt_BR' },
};

/**
 * Where each language is the one people read: ISO 3166-1 alpha-2 codes, as
 * Cloudflare reports a visitor's country. Every other country reads English.
 * Chinese is Simplified, so only the countries that write it: Taiwan, Hong
 * Kong and Macau write Traditional and read English here.
 */
const COUNTRY_LOCALES: Readonly<Partial<Record<Locale, readonly string[]>>> = {
  zh: ['CN', 'SG'],
  hi: ['IN'],
  ja: ['JP'],
  es: [
    'AR',
    'BO',
    'CL',
    'CO',
    'CR',
    'CU',
    'DO',
    'EC',
    'ES',
    'GQ',
    'GT',
    'HN',
    'MX',
    'NI',
    'PA',
    'PE',
    'PR',
    'PY',
    'SV',
    'UY',
    'VE',
  ],
  pt: ['AO', 'BR', 'CV', 'GW', 'MZ', 'PT', 'ST', 'TL'],
};

const LOCALE_BY_COUNTRY: ReadonlyMap<string, Locale> = new Map(
  Object.entries(COUNTRY_LOCALES).flatMap(([locale, countries]) =>
    countries.map((country) => [country, locale as Locale] as const),
  ),
);

export function isLocale(value: unknown): value is Locale {
  return (LOCALES as readonly unknown[]).includes(value);
}

/** The language read in a country, English where none of ours is. */
export function localeForCountry(country: string | null | undefined): Locale {
  return LOCALE_BY_COUNTRY.get(country?.toUpperCase() ?? '') ?? DEFAULT_LOCALE;
}

/**
 * Pages that exist in English only, whatever the reader's language: the
 * legal documents, which are not translated without a lawyer.
 */
export const ENGLISH_ONLY_PATHS: readonly string[] = ['/terms', '/privacy'];

/** A path of the site (`/pricing`, `/blog#x`) in a language's URLs. */
export function localizePath(locale: Locale, path: string): string {
  if (!path.startsWith('/') || path.startsWith('//')) return path;
  if (locale === DEFAULT_LOCALE) return path;
  const pathname = path.split(/[?#]/, 1)[0] ?? path;
  if (ENGLISH_ONLY_PATHS.includes(pathname)) return path;
  return path === '/' ? `/${locale}` : `/${locale}${path}`;
}

/** A URL's language and its path without the prefix: `/ja/pricing` → ja, `/pricing`. */
export function splitLocale(pathname: string): {
  locale: Locale;
  path: string;
} {
  const [, first, ...rest] = pathname.split('/');
  if (first && first !== DEFAULT_LOCALE && isLocale(first)) {
    return { locale: first, path: `/${rest.join('/')}` };
  }
  return { locale: DEFAULT_LOCALE, path: pathname || '/' };
}
