import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { proxy } from '../src/proxy';

describe('GET /invite', () => {
  const url = 'https://crystal.design/invite';
  const session = 'f07ac6ec-223f-4fc9-b1ad-298dee40d411';

  it('creates a browser session before hydration and prevents caching or indexing', () => {
    const response = proxy(new NextRequest(url));
    const cookie = response.headers.get('set-cookie');

    expect(cookie).toMatch(/^__Host-crystal-invite-session=[0-9a-f-]{36};/);
    expect(cookie).toMatch(/; Path=\//i);
    expect(cookie).toMatch(/; HttpOnly/i);
    expect(cookie).toMatch(/; Secure/i);
    expect(cookie).toMatch(/; SameSite=lax/i);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
  });

  it('keeps the same session on refresh', () => {
    const response = proxy(
      new NextRequest(url, {
        headers: { cookie: `__Host-crystal-invite-session=${session}` },
      }),
    );
    expect(response.headers.has('set-cookie')).toBe(false);
  });
});
