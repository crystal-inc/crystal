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

describe('the language of a page', () => {
  const visit = (
    path: string,
    { country, cookie }: { country?: string; cookie?: string } = {},
  ) =>
    proxy(
      new NextRequest(`https://crystal.design${path}`, {
        headers: {
          ...(country ? { 'cf-ipcountry': country } : {}),
          ...(cookie ? { cookie: `crystal-locale=${cookie}` } : {}),
        },
      }),
    );
  const redirectedTo = (response: Response) =>
    response.status === 307 || response.status === 308
      ? new URL(response.headers.get('location') ?? '').pathname
      : undefined;
  const servedFrom = (response: Response) => {
    const rewrite = response.headers.get('x-middleware-rewrite');
    return rewrite ? new URL(rewrite).pathname : undefined;
  };

  it('serves English when nothing says otherwise', () => {
    // Local development has no Cloudflare: no country header.
    expect(servedFrom(visit('/pricing'))).toBe('/en/pricing');
    expect(servedFrom(visit('/'))).toBe('/en');
  });

  it('sends Chinese only to China and Singapore, of every country code', () => {
    const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    const chinese: string[] = [];
    for (const a of letters)
      for (const b of letters) {
        const response = visit('/pricing', { country: a + b });
        if (redirectedTo(response) === '/zh/pricing') chinese.push(a + b);
        if (!redirectedTo(response))
          expect(servedFrom(response), a + b).toBe('/en/pricing');
      }
    expect(chinese).toEqual(['CN', 'SG']);
  });

  it('reads the country Cloudflare gives, and nothing else', () => {
    const response = proxy(
      new NextRequest('https://crystal.design/pricing', {
        headers: { 'accept-language': 'zh-CN,zh;q=0.9', 'cf-ipcountry': 'PL' },
      }),
    );
    expect(servedFrom(response)).toBe('/en/pricing');
    // Cloudflare's codes for unknown and Tor.
    expect(servedFrom(visit('/pricing', { country: 'XX' }))).toBe(
      '/en/pricing',
    );
    expect(servedFrom(visit('/pricing', { country: 'T1' }))).toBe(
      '/en/pricing',
    );
  });

  it('redirects to the country’s language, never cached for others', () => {
    const response = visit('/docs/editor/vectors', { country: 'JP' });
    expect(response.status).toBe(307);
    expect(redirectedTo(response)).toBe('/ja/docs/editor/vectors');
    expect(response.headers.get('cache-control')).toBe('private, no-store');
  });

  it('keeps the reader’s own choice over their country', () => {
    expect(servedFrom(visit('/pricing', { country: 'CN', cookie: 'en' }))).toBe(
      '/en/pricing',
    );
    expect(
      redirectedTo(visit('/pricing', { country: 'PL', cookie: 'es' })),
    ).toBe('/es/pricing');
    // A cookie that is not a language is no choice.
    expect(servedFrom(visit('/pricing', { country: 'PL', cookie: 'xx' }))).toBe(
      '/en/pricing',
    );
  });

  it('never moves a page whose address names its language', () => {
    const response = visit('/zh/pricing', { country: 'JP', cookie: 'es' });
    expect(response.status).toBe(200);
    expect(response.headers.has('x-middleware-rewrite')).toBe(false);
    expect(redirectedTo(visit('/en/pricing'))).toBe('/pricing');
  });

  it('keeps the legal pages in English for everyone', () => {
    expect(servedFrom(visit('/terms', { country: 'CN' }))).toBe('/en/terms');
    expect(redirectedTo(visit('/zh/privacy'))).toBe('/privacy');
  });
});
