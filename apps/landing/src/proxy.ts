import { NextResponse, type NextRequest } from 'next/server';

import { isSitePage } from './content/site-pages';
import {
  AUTO_LOCALE_COOKIE,
  DEFAULT_LOCALE,
  ENGLISH_ONLY_PATHS,
  LOCALE_COOKIE,
  isLocale,
  localeForLanguages,
  localizePath,
  splitLocale,
  type Locale,
} from './i18n/locales';
import {
  prefersMarkdown,
  readMarkdownAddress,
} from './lib/markdown/markdown-request';
import {
  INVITE_SESSION_COOKIE,
  readInviteSession,
} from './server/access-invites/browser-session';

/**
 * Every page, and its Markdown; not the API, the build's files or anything
 * else with an extension.
 */
export const config = {
  matcher: ['/((?!api/|_next/|@|.*\\.).*)', '/(.*\\.md)'],
};

/** The reader's own choice of language, from the footer or the prompt. */
function chosenLocale(request: NextRequest): Locale | undefined {
  const chosen = request.cookies.get(LOCALE_COOKIE)?.value;
  return isLocale(chosen) ? chosen : undefined;
}

/** A page's Markdown, from the route that writes it (app/markdown/). */
function serveMarkdown(
  request: NextRequest,
  locale: Locale,
  path: string,
): NextResponse {
  const page = path === '/' ? '' : path;
  return NextResponse.rewrite(
    new URL(`/markdown/${locale}${page}`, request.url),
  );
}

/**
 * A page at its own address: its Markdown to an agent that asks for it
 * (`Accept: text/markdown`), HTML to everyone else.
 */
function servePage(
  request: NextRequest,
  locale: Locale,
  path: string,
): NextResponse {
  const hasMarkdown = isSitePage(path);
  if (hasMarkdown && prefersMarkdown(request.headers.get('accept'))) {
    return serveMarkdown(request, locale, path);
  }
  const { search } = request.nextUrl;
  const response =
    locale === DEFAULT_LOCALE
      ? NextResponse.rewrite(
          new URL(`/en${path === '/' ? '' : path}${search}`, request.url),
        )
      : NextResponse.next();
  if (hasMarkdown) response.headers.append('vary', 'Accept');
  return response;
}

/**
 * Every page by its language. English has no prefix: `/pricing` is served
 * from the `[locale]` route as `/en/pricing`, unless the reader's language
 * is another, when it redirects to that language's page (`/ja/pricing`).
 * `/en/…` redirects to the unprefixed page. A page in English only (the
 * legal documents) is English in every language's links.
 *
 * The reader's language is their own choice, else their browser's. That one
 * they did not ask us for, so its redirect says so to the page, which offers
 * the way back to English (language-prompt.tsx).
 */
function route(request: NextRequest): NextResponse {
  const { pathname, search } = request.nextUrl;
  // A `.md` address names its page and its language: nobody is moved from it.
  const markdown = readMarkdownAddress(pathname);
  if (markdown) return serveMarkdown(request, markdown.locale, markdown.path);

  const redirect = (path: string, status: number) =>
    NextResponse.redirect(new URL(`${path}${search}`, request.url), status);

  if (pathname === '/en' || pathname.startsWith('/en/')) {
    return redirect(pathname.slice(3) || '/', 308);
  }
  const { locale, path } = splitLocale(pathname);
  if (locale !== DEFAULT_LOCALE) {
    return ENGLISH_ONLY_PATHS.includes(path)
      ? redirect(path, 308)
      : servePage(request, locale, path);
  }

  const chosen = chosenLocale(request);
  const preferred = ENGLISH_ONLY_PATHS.includes(pathname)
    ? DEFAULT_LOCALE
    : (chosen ?? localeForLanguages(request.headers.get('accept-language')));
  if (preferred !== DEFAULT_LOCALE) {
    // The choice is the reader's: never cache it for anyone else.
    const response = redirect(localizePath(preferred, pathname), 307);
    response.headers.set('cache-control', 'private, no-store');
    if (!chosen) {
      response.cookies.set(AUTO_LOCALE_COOKIE, preferred, {
        secure: true,
        sameSite: 'lax',
        path: '/',
      });
    }
    return response;
  }
  return servePage(request, DEFAULT_LOCALE, pathname);
}

export function proxy(request: NextRequest): NextResponse {
  const response = route(request);
  if (splitLocale(request.nextUrl.pathname).path !== '/invite') return response;

  response.headers.set('cache-control', 'private, no-store');
  response.headers.set('x-robots-tag', 'noindex, nofollow');
  response.headers.set('referrer-policy', 'no-referrer');

  if (request.method === 'GET' && !readInviteSession(request)) {
    response.cookies.set(INVITE_SESSION_COOKIE, crypto.randomUUID(), {
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/',
    });
  }

  return response;
}
