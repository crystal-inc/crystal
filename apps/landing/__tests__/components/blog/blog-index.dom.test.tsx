import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { BlogIndex } from '../../../src/components/blog/blog-index';
import { landingCopy } from '../../../src/content/landing-copy';
import type { BlogPost } from '../../../src/content/blog/posts';

afterEach(cleanup);

const posts: BlogPost[] = [
  {
    slug: 'canvas-agents',
    title: 'How the agent edits your canvas',
    description: 'Real layers, frames and components.',
    publishedAt: '2026-12-01',
    author: 'Crystal team',
  },
  {
    slug: 'mcp',
    title: 'Crystal over MCP',
    description: 'Connect your own agent.',
    publishedAt: '2026-11-02',
    author: 'Crystal team',
  },
];

describe('BlogIndex', () => {
  it('lists every post under the one page heading, linked by slug and dated', () => {
    render(<BlogIndex locale='en' posts={posts} />);

    expect(
      screen.getByRole('heading', { level: 1, name: landingCopy.blog.heading }),
    ).toBeTruthy();
    const items = screen.getAllByRole('article');
    expect(items).toHaveLength(2);
    posts.forEach((post, index) => {
      const item = items[index] as HTMLElement;
      expect(
        within(item)
          .getByRole('link', { name: post.title })
          .getAttribute('href'),
      ).toBe(`/blog/${post.slug}`);
      expect(within(item).getByText(post.description)).toBeTruthy();
      expect(item.querySelector('time')?.getAttribute('dateTime')).toBe(
        post.publishedAt,
      );
    });
    expect(screen.getByText('1 December 2026')).toBeTruthy();
  });

  it('says plainly that nothing is published yet when there are no posts', () => {
    render(<BlogIndex locale='en' posts={[]} />);

    expect(screen.queryAllByRole('article')).toHaveLength(0);
    expect(screen.getByText(landingCopy.blog.empty)).toBeTruthy();
  });
});
