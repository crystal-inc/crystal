import { NextResponse } from 'next/server';

import { readJsonObjectRequest } from '../../../server/http/read-json-object-request';
import { WaitlistConfigurationError } from '../../../server/waitlist/d1-waitlist-repository';
import { d1WaitlistRepository } from '../../../server/waitlist/d1-waitlist-runtime';
import { subscribeToWaitlist } from '../../../server/waitlist/subscribe-to-waitlist';

const MAX_BODY_BYTES = 1024;

function errorResponse(status: number, code: string, message: string) {
  return NextResponse.json({ error: { code, message } }, { status });
}

export async function POST(request: Request): Promise<Response> {
  const body = await readJsonObjectRequest(request, MAX_BODY_BYTES);

  if (!body.ok) {
    return body.code === 'PAYLOAD_TOO_LARGE'
      ? errorResponse(413, body.code, 'Request body is too large.')
      : errorResponse(400, body.code, 'Send a valid JSON object.');
  }

  try {
    const result = await subscribeToWaitlist(body.value, d1WaitlistRepository);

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
    if (error instanceof WaitlistConfigurationError) {
      return errorResponse(
        503,
        'SERVICE_UNAVAILABLE',
        'Waitlist is temporarily unavailable.',
      );
    }

    console.error('Waitlist persistence failed.');
    return errorResponse(500, 'INTERNAL_ERROR', 'Unable to join the waitlist.');
  }
}
