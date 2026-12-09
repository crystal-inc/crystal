import { describe, expect, it } from 'vitest';
import { createORPCClient, ORPCError } from '@orpc/client';
import { RPCLink } from '@orpc/client/fetch';
import {
  StandardRPCJsonSerializer,
  StandardRPCSerializer,
} from '@orpc/client/standard';
import { decodeRpcResponseBody } from '@/shared/api/decodeRpcResponseBody';
import {
  callForRawResponseBody,
  takeRawResponseBody,
} from '@/shared/api/rawResponseBody';

const serializer = new StandardRPCSerializer(new StandardRPCJsonSerializer());

/** An answer as an oRPC server writes it, special types included. */
const answer = {
  when: new Date('2026-01-02T03:04:05Z'),
  tags: new Set(['a', 'b']),
  layers: [{ id: 'x', size: 12 }],
};

function client(response: () => Response) {
  return createORPCClient<{
    capture: {
      renderWebLayers: (input: unknown, options?: unknown) => Promise<unknown>;
    };
  }>(
    new RPCLink({
      url: 'https://api.test/rpc',
      fetch: async (_request, _init, options) =>
        takeRawResponseBody(response(), options),
    }) as never,
  );
}

const ok = () =>
  new Response(JSON.stringify(serializer.serialize(answer)), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });

describe('raw RPC response bodies', () => {
  it('hands an opted-in call its undecoded body, which decodes to the same value', async () => {
    const api = client(ok);
    const taken = await callForRawResponseBody((context) =>
      api.capture.renderWebLayers({}, { context }),
    );
    expect(taken.kind).toBe('body');
    if (taken.kind !== 'body') return;
    expect(decodeRpcResponseBody(taken.bytes)).toEqual(answer);
  });

  it('leaves a call that did not opt in alone', async () => {
    expect(await client(ok).capture.renderWebLayers({})).toEqual(answer);
  });

  it('still throws the typed error of a failed call', async () => {
    const api = client(
      () =>
        new Response(
          JSON.stringify(
            serializer.serialize(
              new ORPCError('CAPTURE_FAILED', { status: 502 }).toJSON(),
            ),
          ),
          { status: 502, headers: { 'content-type': 'application/json' } },
        ),
    );
    const error = await callForRawResponseBody((context) =>
      api.capture.renderWebLayers({}, { context }),
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ORPCError);
    expect(error).toMatchObject({ code: 'CAPTURE_FAILED', status: 502 });
  });
});
