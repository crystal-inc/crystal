import { NextResponse } from 'next/server';

import { readSameOriginJsonObject } from './read-json-object-request';

const MAX_BODY_BYTES = 1024;

type SignupResult =
  | { readonly ok: true; readonly status: 'created' | 'already-subscribed' }
  | { readonly ok: false; readonly code: 'INVALID_EMAIL' };

/** What one email signup endpoint does and says; the request handling is shared. */
export interface EmailSignupRoute {
  readonly subscribe: (input: unknown) => Promise<SignupResult>;
  readonly isConfigurationError: (error: unknown) => boolean;
  readonly unavailableMessage: string;
  readonly failureMessage: string;
  readonly failureLog: string;
}

const REQUEST_ERROR_MESSAGES = {
  FORBIDDEN: 'Request origin is not allowed.',
  INVALID_JSON: 'Send a valid JSON object.',
  PAYLOAD_TOO_LARGE: 'Request body is too large.',
} as const;

function errorResponse(status: number, code: string, message: string) {
  return NextResponse.json({ error: { code, message } }, { status });
}

/**
 * The `POST` handler of an email signup endpoint (waitlist, newsletter): reads the same-origin
 * JSON body, subscribes, and answers 201 for a new subscriber and 200 for a returning one.
 */
export function emailSignupRoute(route: EmailSignupRoute) {
  return async function POST(request: Request): Promise<Response> {
    const body = await readSameOriginJsonObject(request, MAX_BODY_BYTES);
    if (!body.ok) {
      return errorResponse(
        body.status,
        body.code,
        REQUEST_ERROR_MESSAGES[body.code],
      );
    }

    try {
      const result = await route.subscribe(body.value);
      if (!result.ok) {
        return errorResponse(
          400,
          'INVALID_EMAIL',
          'Enter a valid email address.',
        );
      }

      return NextResponse.json(
        { data: { status: 'subscribed' } },
        { status: result.status === 'created' ? 201 : 200 },
      );
    } catch (error) {
      if (route.isConfigurationError(error)) {
        return errorResponse(
          503,
          'SERVICE_UNAVAILABLE',
          route.unavailableMessage,
        );
      }

      console.error(route.failureLog);
      return errorResponse(500, 'INTERNAL_ERROR', route.failureMessage);
    }
  };
}
