import type { MetadataRoute } from 'next';
import { SITE_PAGES, type SitePage } from '../content/site-pages';
import { ENGLISH_ONLY_PATHS, LOCALES } from '../i18n/locales';
import { languageAlternates, siteUrl } from '../lib/seo';

/**
 * A page in every language: an entry for each, every one naming all of them
 * (itself included), as search engines read hreflang in a sitemap.
 */
function translated({ path, lastModified }: SitePage) {
  const languages = languageAlternates(path);
  return LOCALES.map((locale) => ({
    url: siteUrl(path, locale),
    ...(lastModified ? { lastModified } : {}),
    alternates: { languages },
  }));
}

export default function sitemap(): MetadataRoute.Sitemap {
  // Only canonical public pages. Do not invent a fresh lastmod on every request.
  return [
    ...SITE_PAGES.flatMap(translated),
    ...ENGLISH_ONLY_PATHS.map((path) => ({ url: siteUrl(path) })),
  ];
}
