import { NextResponse, type NextRequest } from 'next/server';

import {
  INVITE_SESSION_COOKIE,
  readInviteSession,
} from './server/access-invites/browser-session';

export const config = { matcher: ['/invite'] };

export function proxy(request: NextRequest): NextResponse {
  const response = NextResponse.next();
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
