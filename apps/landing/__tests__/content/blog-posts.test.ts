import { describe, expect, it } from 'vitest';
import {
  BLOG_POSTS,
  findBlogPost,
  listBlogPosts,
  type BlogPost,
} from '../../src/content/blog/posts';

const post = (slug: string, publishedAt: string, draft = false): BlogPost => ({
  slug,
  title: slug,
  description: `About ${slug}`,
  publishedAt,
  author: 'Crystal team',
  draft,
});

describe('blog posts', () => {
  it('lists posts newest first', () => {
    const posts = [
      post('older', '2026-10-01'),
      post('newest', '2026-12-01'),
      post('middle', '2026-11-01'),
    ];

    expect(
      listBlogPosts(posts, { includeDrafts: false }).map((p) => p.slug),
    ).toEqual(['newest', 'middle', 'older']);
  });

  it('keeps drafts out unless they are asked for', () => {
    const posts = [
      post('live', '2026-11-01'),
      post('draft', '2026-12-01', true),
    ];

    expect(
      listBlogPosts(posts, { includeDrafts: false }).map((p) => p.slug),
    ).toEqual(['live']);
    expect(
      listBlogPosts(posts, { includeDrafts: true }).map((p) => p.slug),
    ).toEqual(['draft', 'live']);
  });

  it('finds a post by slug only when it is listed', () => {
    const posts = [
      post('live', '2026-11-01'),
      post('draft', '2026-12-01', true),
    ];

    expect(findBlogPost('live', posts, { includeDrafts: false })?.slug).toBe(
      'live',
    );
    expect(
      findBlogPost('draft', posts, { includeDrafts: false }),
    ).toBeUndefined();
    expect(
      findBlogPost('missing', posts, { includeDrafts: true }),
    ).toBeUndefined();
  });

  it('registers each post once, with a URL-safe slug and a real calendar date', () => {
    const slugs = BLOG_POSTS.map((p) => p.slug);

    expect(new Set(slugs).size).toBe(slugs.length);
    for (const { slug, publishedAt, title, description } of BLOG_POSTS) {
      expect(slug).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
      expect(publishedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(
        new Date(`${publishedAt}T00:00:00Z`).toISOString().slice(0, 10),
      ).toBe(publishedAt);
      expect(title.trim()).not.toBe('');
      expect(description.trim()).not.toBe('');
    }
  });
});
