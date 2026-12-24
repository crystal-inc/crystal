import { readSameOriginJsonObject } from '../../../server/http/read-json-object-request';
import {
  joinWaitlist,
  type JoinWaitlistResult,
} from '../../../server/waitlist/join-waitlist';

const ANSWERS: Record<JoinWaitlistResult, readonly [number, object]> = {
  joined: [200, { status: 'joined' }],
  invalid_email: [400, { error: 'INVALID_EMAIL' }],
  rate_limited: [429, { error: 'RATE_LIMITED' }],
  unavailable: [503, { error: 'WAITLIST_UNAVAILABLE' }],
};

function json(status: number, body: object) {
  return Response.json(body, {
    status,
    headers: { 'cache-control': 'no-store' },
  });
}

/** Joins the waitlist for Crystal on Windows and Linux (/download). */
export async function POST(request: Request): Promise<Response> {
  const body = await readSameOriginJsonObject(request, 1024);
  if (!body.ok) return json(body.status, { error: body.code });
  return json(...ANSWERS[await joinWaitlist(request, body.value)]);
}
