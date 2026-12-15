import type { Copy } from '../i18n/copy-type';
import { landingCopy } from '../landing-copy';
import { LOCALE_INFO, type Locale } from '../../i18n/locales';

/**
 * Every post on the blog. A post's body is its MDX at
 * `src/content/blog/<locale>/<slug>.mdx`, its words each language's
 * (`blogPosts` in the copy); this list holds what the index, the feed, the
 * sitemap and the post header need without loading any body.
 *
 * A draft is listed and served in development only, so a post can be read
 * in place before it is published by flipping `draft` off.
 */
export type BlogPost = {
  readonly slug: string;
  readonly title: string;
  readonly description: string;
  /** Calendar date, `YYYY-MM-DD`. */
  readonly publishedAt: string;
  readonly author: string;
  readonly draft?: boolean;
};

type ListOptions = { readonly includeDrafts: boolean };

/** What leaves the site (sitemap, feed): never a draft, in any environment. */
export const PUBLISHED_ONLY: ListOptions = { includeDrafts: false };

const SHOW_DRAFTS: ListOptions = {
  includeDrafts: process.env.NODE_ENV !== 'production',
};

/** Each post's date and state; its words are each language's. */
const BLOG_ENTRIES: readonly {
  readonly slug: string;
  readonly publishedAt: string;
  readonly draft?: boolean;
}[] = [{ slug: 'introducing-crystal', publishedAt: '2026-12-09', draft: true }];

/** Every post in one language's words. */
export function blogPosts(copy: Copy): BlogPost[] {
  const text = copy.blogPosts as Readonly<
    Record<
      string,
      {
        title: string;
        description: string;
        author: string;
      }
    >
  >;
  return BLOG_ENTRIES.map((entry) => {
    const words = text[entry.slug];
    if (!words) throw new Error(`No words for blog post "${entry.slug}".`);
    return { ...entry, ...words };
  });
}

/** The posts in English: what the feed, the sitemap and tests read. */
export const BLOG_POSTS: readonly BlogPost[] = blogPosts(landingCopy);

/** The posts a reader can see, newest first. */
export function listBlogPosts(
  posts: readonly BlogPost[] = BLOG_POSTS,
  { includeDrafts }: ListOptions = SHOW_DRAFTS,
): BlogPost[] {
  return posts
    .filter((post) => includeDrafts || !post.draft)
    .toSorted((a, b) => b.publishedAt.localeCompare(a.publishedAt));
}

export function findBlogPost(
  slug: string,
  posts: readonly BlogPost[] = BLOG_POSTS,
  options: ListOptions = SHOW_DRAFTS,
): BlogPost | undefined {
  return listBlogPosts(posts, options).find((post) => post.slug === slug);
}

/**
 * `2026-12-01` → `1 December 2026` (or the language's own way of writing
 * it), the same on the server and in the browser.
 */
export function formatPostDate(publishedAt: string, locale: Locale): string {
  const tag = locale === 'en' ? 'en-GB' : LOCALE_INFO[locale].tag;
  return new Date(`${publishedAt}T00:00:00Z`).toLocaleDateString(tag, {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}
