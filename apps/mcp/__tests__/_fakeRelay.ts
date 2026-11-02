import { createHmac, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { TestContext } from 'vitest';
import { closeServer, portOf } from './_http';

/**
 * A Crystal relay of the same installation answering `/health` with a chosen
 * protocol: `signed` is what the HMAC covers, `reported` what the body says.
 * `undefined` reproduces a relay built before the protocol version existed.
 */
export async function fakeRelay(
  t: TestContext,
  options: {
    credential: string;
    apiOrigin: string;
    hostOrigins: readonly string[];
    signed: number | undefined;
    reported?: number | undefined;
  },
) {
  const relayId = randomUUID();
  let origin = '';
  const server = createServer((request, response) => {
    const challenge = new URL(request.url ?? '/', origin).searchParams.get(
      'challenge',
    );
    const status = (protocolVersion: number | undefined) => ({
      origin,
      apiOrigin: options.apiOrigin,
      hostOrigins: options.hostOrigins,
      relayId,
      ...(protocolVersion === undefined ? {} : { protocolVersion }),
    });
    const proof = createHmac('sha256', options.credential)
      .update(challenge + '\n' + JSON.stringify(status(options.signed)))
      .digest('base64url');
    const reported = 'reported' in options ? options.reported : options.signed;
    response
      .writeHead(200, { 'content-type': 'application/json' })
      .end(JSON.stringify({ ok: true, ...status(reported), proof }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = `http://127.0.0.1:${portOf(server)}`;
  t.onTestFinished(() => closeServer(server));
  return origin;
}
