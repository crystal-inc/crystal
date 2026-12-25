import type { NextRequest } from 'next/server';

import { isLocale } from '../../i18n/locales';
import {
  inviteTokenPattern,
  isInviteAcceptance,
  isInviteReservation,
} from '../../lib/access-invite';
import { responseErrorCode } from '../../lib/post-json';
import { readSameOriginJsonObject } from '../http/read-json-object-request';
import { readInviteSession } from './browser-session';
import { requestInviteApi } from './request-invite-api';

const MAX_BODY_BYTES = 1024;
type Operation = 'reserve' | 'redeem';

function json(
  body: object,
  status = 200,
  extraHeaders?: Record<string, string>,
) {
  return Response.json(body, {
    status,
    headers: { 'cache-control': 'no-store', ...extraHeaders },
  });
}

function unavailable() {
  return json({ error: 'INVITE_TEMPORARILY_UNAVAILABLE' }, 503);
}

export async function forwardInviteRequest(
  request: NextRequest,
  operation: Operation,
): Promise<Response> {
  const browserSession = readInviteSession(request);
  if (!browserSession) return json({ error: 'FORBIDDEN' }, 403);

  const body = await readSameOriginJsonObject(request, MAX_BODY_BYTES);
  if (!body.ok) return json({ error: body.code }, body.status);

  const { token, email, locale } = body.value;
  if (typeof token !== 'string' || !inviteTokenPattern.test(token)) {
    return json({ error: 'INVITE_UNAVAILABLE' }, 410);
  }
  if (operation === 'redeem' && typeof email !== 'string') {
    return json({ error: 'INVALID_EMAIL' }, 400);
  }

  try {
    const response = await requestInviteApi(
      request,
      operation,
      operation === 'redeem'
        ? { token, browserSession, email }
        : { token, browserSession },
      isLocale(locale) ? locale : undefined,
    );
    if (!response) return unavailable();

    const value: unknown = await response.json();
    if (response.ok) {
      if (operation === 'reserve' && isInviteReservation(value)) {
        return json({ expiresAt: value.expiresAt });
      }
      if (operation === 'redeem' && isInviteAcceptance(value)) {
        return json({ status: 'accepted' });
      }
    }
    const code = responseErrorCode(value);
    if (code === 'INVITE_UNAVAILABLE' && response.status === 410) {
      return json({ error: code }, 410);
    }
    if (
      code === 'INVALID_EMAIL' &&
      response.status === 400 &&
      operation === 'redeem'
    ) {
      return json({ error: code }, 400);
    }
    if (code === 'RATE_LIMITED' && response.status === 429) {
      const retryAfter = response.headers.get('retry-after');
      return json(
        { error: code },
        429,
        retryAfter && /^\d+$/.test(retryAfter)
          ? { 'retry-after': retryAfter }
          : undefined,
      );
    }
    return unavailable();
  } catch {
    return unavailable();
  }
}
