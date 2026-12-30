/**
 * The site's languages. English is the default and has no prefix in its
 * URLs (`/pricing`); every other language lives under its own
 * (`/ja/pricing`). A visitor's first page is in their browser's language
 * (proxy.ts), never the one of the country they browse from; the footer's
 * switcher overrides it for good (the `LOCALE_COOKIE`).
 */
export const LOCALES = ['en', 'zh', 'hi', 'ja', 'es', 'pt'] as const;

export type Locale = (typeof LOCALES)[number];

export const DEFAULT_LOCALE: Locale = 'en';

/** The visitor's own choice, from the footer's switcher or the prompt. */
export const LOCALE_COOKIE = 'crystal-locale';

/** The language the visitor's browser chose, for this visit (proxy.ts). */
export const AUTO_LOCALE_COOKIE = 'crystal-auto-locale';

/** The language of the pages the visitor closed the prompt on (language-prompt.tsx). */
export const PROMPT_CLOSED_COOKIE = 'crystal-language-prompt-closed';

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

export function isLocale(value: unknown): value is Locale {
  return (LOCALES as readonly unknown[]).includes(value);
}

/** Chinese as Taiwan, Hong Kong and Macau write it; ours is Simplified. */
const TRADITIONAL_CHINESE = /^zh-(hant|tw|hk|mo)\b/;

/**
 * The first of our languages a browser asks for (its `Accept-Language`), in
 * its reader's order; English where none of ours is on the list.
 *
 * Traditional Chinese is not ours, and a browser set to it also lists a plain
 * `zh` after it, which then means the same: both are passed over.
 */
export function localeForLanguages(
  acceptLanguage: string | null | undefined,
): Locale {
  const tags = (acceptLanguage ?? '')
    .toLowerCase()
    .split(',')
    .map((entry) => {
      const [tag = '', ...parameters] = entry
        .split(';')
        .map((part) => part.trim());
      const quality = parameters.find((part) => part.startsWith('q='));
      return { tag, quality: quality ? Number(quality.slice(2)) : 1 };
    })
    .filter(({ quality }) => quality > 0)
    .sort((a, b) => b.quality - a.quality)
    .map(({ tag }) => tag);
  const readsTraditional = tags.some((tag) => TRADITIONAL_CHINESE.test(tag));

  for (const tag of tags) {
    if (TRADITIONAL_CHINESE.test(tag)) continue;
    if (tag === 'zh' && readsTraditional) continue;
    const [language] = tag.split('-', 1);
    if (isLocale(language)) return language;
  }
  return DEFAULT_LOCALE;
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
