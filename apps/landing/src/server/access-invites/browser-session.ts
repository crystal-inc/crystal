import type { NextRequest } from 'next/server';

export const INVITE_SESSION_COOKIE = '__Host-crystal-invite-session';

export function readInviteSession(request: NextRequest): string | undefined {
  const value = request.cookies.get(INVITE_SESSION_COOKIE)?.value;
  if (
    value &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
      value,
    )
  ) {
    return value;
  }
}
