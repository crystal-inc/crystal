import type { MetadataRoute } from 'next';
import {
  BLOG_POSTS,
  listBlogPosts,
  PUBLISHED_ONLY,
} from '../content/blog/posts';
import { DOC_SECTIONS, listDocPages } from '../content/docs/pages';
import { LOCALES } from '../i18n/locales';
import { languageAlternates, siteUrl } from '../lib/seo';

/**
 * A page in every language: an entry for each, every one naming all of them
 * (itself included), as search engines read hreflang in a sitemap.
 */
function translated(path: string, lastModified?: string) {
  const languages = languageAlternates(path);
  return LOCALES.map((locale) => ({
    url: siteUrl(path, locale),
    ...(lastModified ? { lastModified } : {}),
    alternates: { languages },
  }));
}

export default function sitemap(): MetadataRoute.Sitemap {
  // Only canonical public pages. Do not invent a fresh lastmod on every request.
  const posts = listBlogPosts(BLOG_POSTS, PUBLISHED_ONLY).flatMap((post) =>
    translated(`/blog/${post.slug}`, post.publishedAt),
  );
  return [
    ...['/', '/pricing', '/contact', '/waitlist', '/blog', '/docs'].flatMap(
      (path) => translated(path),
    ),
    // In English only.
    ...['/privacy', '/terms'].map((path) => ({ url: siteUrl(path) })),
    ...posts,
    ...listDocPages(DOC_SECTIONS).flatMap((entry) => translated(entry.href)),
  ];
}
