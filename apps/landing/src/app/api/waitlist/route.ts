import { NextResponse } from 'next/server';

import {
  WaitlistConfigurationError,
} from '../../../server/waitlist/d1-waitlist-repository';
import { d1WaitlistRepository } from '../../../server/waitlist/d1-waitlist-runtime';
import { subscribeToWaitlist } from '../../../server/waitlist/subscribe-to-waitlist';

const MAX_BODY_BYTES = 1024;

function errorResponse(status: number, code: string, message: string) {
  return NextResponse.json({ error: { code, message } }, { status });
}

function contentLengthExceedsLimit(request: Request): boolean {
  const value = request.headers.get('content-length');
  if (value === null) return false;

  const length = Number(value);
  return Number.isFinite(length) && length > MAX_BODY_BYTES;
}

async function readBodyWithinLimit(request: Request): Promise<string | null> {
  if (!request.body) return '';

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let byteLength = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      byteLength += value.byteLength;
      if (byteLength > MAX_BODY_BYTES) {
        try {
          await reader.cancel();
        } catch {
          // The response is still a payload-limit failure if cancellation fails.
        }
        return null;
      }

      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const body = new Uint8Array(byteLength);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return new TextDecoder().decode(body);
}

export async function POST(request: Request): Promise<Response> {
  if (contentLengthExceedsLimit(request)) {
    return errorResponse(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large.');
  }

  const body = await readBodyWithinLimit(request);
  if (body === null) {
    return errorResponse(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large.');
  }

  let input: unknown;
  try {
    input = JSON.parse(body);
  } catch {
    return errorResponse(400, 'INVALID_JSON', 'Send a valid JSON object.');
  }

  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return errorResponse(400, 'INVALID_JSON', 'Send a valid JSON object.');
  }

  try {
    const result = await subscribeToWaitlist(input, d1WaitlistRepository);

    if (!result.ok) {
      return errorResponse(400, 'INVALID_EMAIL', 'Enter a valid email address.');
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
