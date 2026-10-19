import { expect, it } from 'vitest';
import { fc } from '@fast-check/vitest';
import type { AgentCanvasActivity } from '@repo/api-contracts';
import { readDesignToolResponse } from '@/features/mcp-host/application/readDesignToolResponse';

const activity: AgentCanvasActivity = {
  kind: 'canvas.activity',
  activityId: 'call',
  operation: 'read',
  phase: 'started',
  pageId: 'page',
  nodeIds: ['hero'],
};
const result = { content: [{ type: 'text', text: 'Zażółć gęślą' }] };
const text =
  JSON.stringify({ kind: 'activity', activity }) +
  '\n' +
  JSON.stringify({ kind: 'result', result }) +
  '\n';
const bytes = new TextEncoder().encode(text);
const response = (cuts: readonly number[]) =>
  new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        let start = 0;
        for (const stop of [...cuts, bytes.length]) {
          controller.enqueue(bytes.slice(start, stop));
          start = stop;
        }
        controller.close();
      },
    }),
    { headers: { 'content-type': 'application/x-ndjson' } },
  );

it('preserves unicode and live events across arbitrary HTTP chunk boundaries', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.integer({ min: 0, max: bytes.length }), { maxLength: 20 }),
      async (cuts) => {
        const events: AgentCanvasActivity[] = [];
        expect(
          await readDesignToolResponse(
            response([...new Set(cuts)].sort((a, b) => a - b)),
            (a) => events.push(a),
          ),
        ).toEqual(result);
        expect(events).toEqual([activity]);
      },
    ),
    { numRuns: 30 },
  );
});

it('delivers progress while the final result is still pending', async () => {
  let stream: ReadableStreamDefaultController<Uint8Array> | undefined;
  const events: AgentCanvasActivity[] = [];
  let received: (() => void) | undefined;
  const started = new Promise<void>((resolve) => {
    received = resolve;
  });
  const input = new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        stream = controller;
        controller.enqueue(
          new TextEncoder().encode(
            JSON.stringify({ kind: 'activity', activity }) + '\n',
          ),
        );
      },
    }),
    { headers: { 'content-type': 'application/x-ndjson' } },
  );
  const reading = readDesignToolResponse(input, (a) => {
    events.push(a);
    received?.();
  });
  await started;
  expect(events).toEqual([activity]);
  stream?.enqueue(
    new TextEncoder().encode(JSON.stringify({ kind: 'result', result }) + '\n'),
  );
  stream?.close();
  expect(await reading).toEqual(result);
});

it('rejects truncated or malformed streams and releases the reader on cancellation', async () => {
  await expect(
    readDesignToolResponse(new Response(''), () => {}),
  ).rejects.toThrow();
  await expect(
    readDesignToolResponse(
      new Response(JSON.stringify({ kind: 'activity', activity }) + '\n', {
        headers: { 'content-type': 'application/x-ndjson' },
      }),
      () => {},
    ),
  ).rejects.toThrow('not delivered');
  await expect(
    readDesignToolResponse(
      new Response(
        JSON.stringify({
          kind: 'activity',
          activity: { ...activity, nodeIds: [2] },
        }) + '\n',
        { headers: { 'content-type': 'application/x-ndjson' } },
      ),
      () => {},
    ),
  ).rejects.toThrow();
  const controller = new AbortController();
  const input = new Response(
    new ReadableStream<Uint8Array>({
      start(stream) {
        stream.enqueue(
          new TextEncoder().encode(
            JSON.stringify({ kind: 'activity', activity }) + '\n',
          ),
        );
      },
    }),
    { headers: { 'content-type': 'application/x-ndjson' } },
  );
  await expect(
    readDesignToolResponse(input, () => controller.abort(), controller.signal),
  ).rejects.toThrow();
  expect(input.body?.locked).toBe(false);
});

it('delivers owned work snapshots independently of finite activity and preserves the result', async () => {
  const work = {
    generation: 'session',
    revision: 1,
    pages: [{ pageId: 'page', nodeIds: ['hero'] }],
  };
  const received: unknown[] = [];
  const input = new Response(
    JSON.stringify({ kind: 'work', work }) +
      '\n' +
      JSON.stringify({ kind: 'result', result }) +
      '\n',
    { headers: { 'content-type': 'application/x-ndjson' } },
  );
  expect(
    await readDesignToolResponse(
      input,
      () => {},
      undefined,
      (state) => received.push(state),
    ),
  ).toEqual(result);
  expect(received).toEqual([work]);
});
