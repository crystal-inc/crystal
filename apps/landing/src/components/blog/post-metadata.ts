import type { Metadata } from 'next';
import { blogPosts } from '../../content/blog/posts';
import { getCopy } from '../../content/i18n';
import type { Locale } from '../../i18n/locales';
import { pageMetadata } from '../../lib/seo';

/** A post's search and social tags, from its entry in posts.ts. */
export function postMetadata(locale: Locale, slug: string): Metadata {
  const post = blogPosts(getCopy(locale)).find((entry) => entry.slug === slug);
  if (!post) throw new Error(`No blog post registered for "${slug}".`);

  const base = pageMetadata(
    `/blog/${post.slug}`,
    `${post.title} - Crystal`,
    post.description,
    locale,
  );
  return {
    ...base,
    // Drafts are served in development only; never let one be indexed.
    ...(post.draft ? { robots: { index: false, follow: false } } : {}),
    openGraph: {
      ...base.openGraph,
      type: 'article',
      publishedTime: post.publishedAt,
      authors: [post.author],
    },
  };
}
