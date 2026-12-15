import {
  BLOG_POSTS,
  listBlogPosts,
  PUBLISHED_ONLY,
} from '../../../content/blog/posts';
import { landingCopy } from '../../../content/landing-copy';
import { SITE_URL } from '../../../lib/seo';

const escapeXml = (value: string) =>
  value.replace(/[<>&'"]/g, (char) => `&#${char.charCodeAt(0)};`);

/** RSS 2.0 feed of the published posts, newest first. */
export function GET(): Response {
  const items = listBlogPosts(BLOG_POSTS, PUBLISHED_ONLY)
    .map((post) => {
      const url = `${SITE_URL}/blog/${post.slug}`;
      return [
        '<item>',
        `<title>${escapeXml(post.title)}</title>`,
        `<link>${url}</link>`,
        `<guid isPermaLink="true">${url}</guid>`,
        `<description>${escapeXml(post.description)}</description>`,
        `<pubDate>${new Date(`${post.publishedAt}T00:00:00Z`).toUTCString()}</pubDate>`,
        '</item>',
      ].join('');
    })
    .join('');

  const feed = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    '<channel>',
    `<title>${escapeXml(landingCopy.blog.metadataTitle)}</title>`,
    `<link>${SITE_URL}/blog</link>`,
    `<atom:link href="${SITE_URL}/blog/rss.xml" rel="self" type="application/rss+xml"/>`,
    `<description>${escapeXml(landingCopy.blog.metadataDescription)}</description>`,
    '<language>en</language>',
    items,
    '</channel>',
    '</rss>',
  ].join('');

  return new Response(feed, {
    headers: { 'content-type': 'application/rss+xml; charset=utf-8' },
  });
}
