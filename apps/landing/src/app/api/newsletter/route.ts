import { NextResponse } from 'next/server';

import { readJsonObjectRequest } from '../../../server/http/read-json-object-request';
import { d1NewsletterRepository } from '../../../server/newsletter/d1-newsletter-runtime';
import { NewsletterConfigurationError } from '../../../server/newsletter/d1-newsletter-repository';
import { recordNewsletterOptIn } from '../../../server/newsletter/record-newsletter-opt-in';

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
    const result = await recordNewsletterOptIn(
      body.value,
      'landing_newsletter',
      d1NewsletterRepository,
    );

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
    if (error instanceof NewsletterConfigurationError) {
      return errorResponse(
        503,
        'SERVICE_UNAVAILABLE',
        'Newsletter signup is temporarily unavailable.',
      );
    }

    console.error('Newsletter persistence failed.');
    return errorResponse(
      500,
      'INTERNAL_ERROR',
      'Unable to subscribe to the newsletter.',
    );
  }
}
