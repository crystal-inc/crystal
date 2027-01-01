import { BLOG_POSTS, listBlogPosts, PUBLISHED_ONLY } from './blog/posts';
import { DOC_SECTIONS, listDocPages } from './docs/pages';

/**
 * The pages whose words are all in the copy. The docs' and the blog's pages
 * are not listed: they come from their own registries.
 */
export const COPY_PAGES = [
  '/',
  '/pricing',
  '/contact',
  '/blog',
  '/docs',
] as const;

export type CopyPage = (typeof COPY_PAGES)[number];

export type SitePage = {
  readonly path: string;
  /** Calendar date, where the page has one of its own. */
  readonly lastModified?: string;
};

/**
 * Every public page that exists in all languages, by its path in English. The
 * sitemap lists them, and each has a Markdown version (lib/markdown/).
 */
export const SITE_PAGES: readonly SitePage[] = [
  ...COPY_PAGES.map((path) => ({ path })),
  ...listBlogPosts(BLOG_POSTS, PUBLISHED_ONLY).map((post) => ({
    path: `/blog/${post.slug}`,
    lastModified: post.publishedAt,
  })),
  ...listDocPages(DOC_SECTIONS).map((entry) => ({ path: entry.href })),
];

const PATHS: ReadonlySet<string> = new Set(SITE_PAGES.map(({ path }) => path));

export function isSitePage(path: string): boolean {
  return PATHS.has(path);
}
