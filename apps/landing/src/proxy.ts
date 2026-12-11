import { NextResponse, type NextRequest } from 'next/server';

import {
  DEFAULT_LOCALE,
  ENGLISH_ONLY_PATHS,
  LOCALE_COOKIE,
  isLocale,
  localeForCountry,
  localizePath,
  splitLocale,
  type Locale,
} from './i18n/locales';
import {
  INVITE_SESSION_COOKIE,
  readInviteSession,
} from './server/access-invites/browser-session';

/** Every page; not the API, the build's files or anything with an extension. */
export const config = { matcher: ['/((?!api/|_next/|@|.*\\.).*)'] };

/**
 * The language of a page without a prefix: the reader's own choice from the
 * footer, else the one read in the country Cloudflare places them in.
 */
function preferredLocale(request: NextRequest): Locale {
  const chosen = request.cookies.get(LOCALE_COOKIE)?.value;
  if (isLocale(chosen)) return chosen;
  return localeForCountry(request.headers.get('cf-ipcountry'));
}

/**
 * Every page by its language. English has no prefix: `/pricing` is served
 * from the `[locale]` route as `/en/pricing`, unless the reader's language
 * is another, when it redirects to that language's page (`/ja/pricing`).
 * `/en/…` redirects to the unprefixed page. A page in English only (the
 * legal documents) is English in every language's links.
 */
function route(request: NextRequest): NextResponse {
  const { pathname, search } = request.nextUrl;
  const redirect = (path: string, status: number) =>
    NextResponse.redirect(new URL(`${path}${search}`, request.url), status);

  if (pathname === '/en' || pathname.startsWith('/en/')) {
    return redirect(pathname.slice(3) || '/', 308);
  }
  const { locale, path } = splitLocale(pathname);
  if (locale !== DEFAULT_LOCALE) {
    return ENGLISH_ONLY_PATHS.includes(path)
      ? redirect(path, 308)
      : NextResponse.next();
  }

  const preferred = ENGLISH_ONLY_PATHS.includes(pathname)
    ? DEFAULT_LOCALE
    : preferredLocale(request);
  if (preferred !== DEFAULT_LOCALE) {
    // The choice is the reader's: never cache it for anyone else.
    const response = redirect(localizePath(preferred, pathname), 307);
    response.headers.set('cache-control', 'private, no-store');
    return response;
  }
  return NextResponse.rewrite(
    new URL(`/en${pathname === '/' ? '' : pathname}${search}`, request.url),
  );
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
