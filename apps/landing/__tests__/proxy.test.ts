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
    { language, cookie }: { language?: string; cookie?: string } = {},
  ) =>
    proxy(
      new NextRequest(`https://crystal.design${path}`, {
        headers: {
          ...(language ? { 'accept-language': language } : {}),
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
    // A crawler names no language.
    expect(servedFrom(visit('/pricing'))).toBe('/en/pricing');
    expect(servedFrom(visit('/'))).toBe('/en');
  });

  it('reads the browser’s language, and never the country', () => {
    const response = proxy(
      new NextRequest('https://crystal.design/pricing', {
        headers: { 'accept-language': 'en-US,en;q=0.9', 'cf-ipcountry': 'ES' },
      }),
    );
    expect(servedFrom(response)).toBe('/en/pricing');
    expect(redirectedTo(visit('/pricing', { language: 'es-ES,es' }))).toBe(
      '/es/pricing',
    );
  });

  it('redirects to the browser’s language, never cached for others', () => {
    const response = visit('/docs/editor/vectors', { language: 'ja' });
    expect(response.status).toBe(307);
    expect(redirectedTo(response)).toBe('/ja/docs/editor/vectors');
    expect(response.headers.get('cache-control')).toBe('private, no-store');
  });

  it('marks a language the browser chose, never one the reader chose', () => {
    const byBrowser = visit('/pricing', { language: 'es' });
    expect(byBrowser.cookies.get('crystal-auto-locale')?.value).toBe('es');
    // For the visit only, and readable by the page (language-prompt.tsx).
    expect(byBrowser.headers.get('set-cookie')).not.toMatch(
      /max-age|expires|httponly/i,
    );

    for (const response of [
      visit('/pricing', { language: 'es', cookie: 'es' }),
      visit('/pricing', { language: 'pl' }),
      visit('/es/pricing', { language: 'es' }),
      visit('/terms', { language: 'es' }),
    ])
      expect(response.headers.has('set-cookie')).toBe(false);
  });

  it('keeps the reader’s own choice over their browser’s', () => {
    expect(
      servedFrom(visit('/pricing', { language: 'zh-CN', cookie: 'en' })),
    ).toBe('/en/pricing');
    expect(
      redirectedTo(visit('/pricing', { language: 'pl', cookie: 'es' })),
    ).toBe('/es/pricing');
    // A cookie that is not a language is no choice.
    expect(
      servedFrom(visit('/pricing', { language: 'pl', cookie: 'xx' })),
    ).toBe('/en/pricing');
  });

  it('never moves a page whose address names its language', () => {
    const response = visit('/zh/pricing', { language: 'ja', cookie: 'es' });
    expect(response.status).toBe(200);
    expect(response.headers.has('x-middleware-rewrite')).toBe(false);
    expect(redirectedTo(visit('/en/pricing'))).toBe('/pricing');
  });

  it('keeps the legal pages in English for everyone', () => {
    expect(servedFrom(visit('/terms', { language: 'zh-CN' }))).toBe(
      '/en/terms',
    );
    expect(redirectedTo(visit('/zh/privacy'))).toBe('/privacy');
  });
});

describe('a page as Markdown', () => {
  const visit = (path: string, headers: Record<string, string> = {}) =>
    proxy(new NextRequest(`https://crystal.design${path}`, { headers }));
  const servedFrom = (response: Response) => {
    const rewrite = response.headers.get('x-middleware-rewrite');
    return rewrite ? new URL(rewrite).pathname : undefined;
  };
  /** What each agent sends, as observed at an echo server. */
  const CLAUDE_CODE = 'text/markdown, text/html, */*';
  const OPENCODE =
    'text/markdown;q=1.0, text/x-markdown;q=0.9, text/plain;q=0.8, text/html;q=0.7, */*;q=0.1';
  const BROWSER =
    'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,*/*;q=0.8';

  it('is at the page’s address with .md after it, in its language', () => {
    expect(servedFrom(visit('/docs/editor/vectors.md'))).toBe(
      '/markdown/en/docs/editor/vectors',
    );
    expect(servedFrom(visit('/ja/pricing.md'))).toBe('/markdown/ja/pricing');
    for (const home of ['/index.md', '/ja/index.md', '/ja.md'])
      expect(servedFrom(visit(home))).toBe(
        home.startsWith('/ja') ? '/markdown/ja' : '/markdown/en',
      );
    expect(servedFrom(visit('/docs/index.md'))).toBe('/markdown/en/docs');
    // The address names its language: a browser's does not move it.
    expect(servedFrom(visit('/docs.md', { 'accept-language': 'es' }))).toBe(
      '/markdown/en/docs',
    );
  });

  it('answers an agent that asks for it at the page’s own address', () => {
    for (const accept of [CLAUDE_CODE, OPENCODE]) {
      expect(servedFrom(visit('/', { accept }))).toBe('/markdown/en');
      expect(servedFrom(visit('/zh/docs', { accept }))).toBe(
        '/markdown/zh/docs',
      );
    }
  });

  it('is never what a browser or a crawler gets', () => {
    for (const accept of [
      BROWSER,
      '*/*',
      '',
      'text/html, text/markdown;q=0.5',
      'text/markdown;q=0, */*',
    ])
      expect(servedFrom(visit('/pricing', { accept }))).toBe('/en/pricing');
  });

  it('tells caches the page depends on what was asked for', () => {
    expect(visit('/pricing').headers.get('vary')).toContain('Accept');
    expect(visit('/ja/docs').headers.get('vary')).toContain('Accept');
  });

  it('leaves a page without a Markdown version in HTML', () => {
    for (const path of ['/download', '/privacy', '/no-such-page'])
      expect(servedFrom(visit(path, { accept: CLAUDE_CODE }))).toBe(
        `/en${path}`,
      );
  });
});
