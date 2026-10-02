import { expect, it, vi } from 'vitest';
import { createNativeLocalAiHost } from '../../src/host/localAiHost';

const assignment = {
  fence: {
    assignmentId: 'assignment-1',
    connectionId: 'connection-1',
    generation: 1,
  },
  principalId: 'user-1',
  deviceId: 'device-1',
  offeringId: 'offer-1',
  command: {
    kind: 'session.open' as const,
    workspaceId: 'agent',
    continuity: { kind: 'ephemeral' as const },
    interaction: 'bounded-turn' as const,
  },
};

it('delivers only matching sequenced publications and never exposes provider records', async () => {
  const invoke = vi.fn(
    async (command: string, args?: Record<string, unknown>) => {
      if (command === 'local_ai_execute') {
        const channel = args?.channel as {
          onmessage: (value: unknown) => void;
        };
        channel.onmessage({
          version: 1,
          requestId: args?.requestId,
          sequence: 1,
          payload: {
            kind: 'publication',
            publication: {
              fence: assignment.fence,
              sequence: 1,
              event: { kind: 'bounded-event', event: { kind: 'message.delta', delta: 'answer' } },
            },
          },
        });
        channel.onmessage({
          version: 1,
          requestId: args?.requestId,
          sequence: 2,
          payload: {
            kind: 'publication',
            publication: {
              fence: assignment.fence,
              sequence: 2,
              event: { kind: 'completed', outcome: 'completed' },
            },
          },
        });
      }
      return null;
    },
  );
  const host = createNativeLocalAiHost(invoke, (onmessage) => ({ onmessage }));
  const events = [];
  for await (const event of host.execute(
    assignment,
    new AbortController().signal,
  ))
    events.push(event);
  expect(events.map((event) => event.event.kind)).toEqual([
    'bounded-event',
    'completed',
  ]);
  expect(invoke).toHaveBeenCalledWith(
    'local_ai_execute',
    expect.objectContaining({ assignment, channel: expect.any(Object) }),
  );
});

it('accepts a contiguous receipt replay after an acknowledged prefix', async () => {
  const invoke = vi.fn(
    async (command: string, args?: Record<string, unknown>) => {
      if (command === 'local_ai_execute') {
        const channel = args?.channel as {
          onmessage: (value: unknown) => void;
        };
        for (const [sequence, event] of [
          [2, { kind: 'bounded-event', event: { kind: 'message.delta', delta: 'remaining' } }],
          [3, { kind: 'completed', outcome: 'uncertain' }],
        ] as const) {
          channel.onmessage({
            version: 1,
            requestId: args?.requestId,
            sequence,
            payload: {
              kind: 'publication',
              publication: { fence: assignment.fence, sequence, event },
            },
          });
        }
      }
      return null;
    },
  );
  const host = createNativeLocalAiHost(invoke, (onmessage) => ({ onmessage }));
  const events = [];
  for await (const event of host.execute(
    { ...assignment, settlementOnly: true },
    new AbortController().signal,
  ))
    events.push(event);
  expect(events.map(({ sequence }) => sequence)).toEqual([2, 3]);
});

it('rejects a gap after the first replayed publication', async () => {
  const invoke = vi.fn(async (command: string, args?: Record<string, unknown>) => {
    if (command !== 'local_ai_execute') return null;
    const channel = args?.channel as { onmessage: (value: unknown) => void };
    for (const sequence of [2, 4])
      channel.onmessage({
        version: 1,
        requestId: args?.requestId,
        sequence,
        payload: {
          kind: 'publication',
          publication: {
            fence: assignment.fence,
            sequence,
            event: { kind: 'bounded-event', event: { kind: 'message.delta', delta: 'part' } },
          },
        },
      });
    return null;
  });
  const host = createNativeLocalAiHost(invoke, (onmessage) => ({ onmessage }));
  await expect(
    (async () => {
      for await (const _event of host.execute(
        assignment,
        new AbortController().signal,
      )) {
        /* drain */
      }
    })(),
  ).rejects.toThrow('LOCAL_AI_FRAME_ORDER');
});

it('fails closed on a wrong request ID instead of accepting a foreign stream', async () => {
  const invoke = vi.fn(
    async (command: string, args?: Record<string, unknown>) => {
      if (command === 'local_ai_execute') {
        const channel = args?.channel as {
          onmessage: (value: unknown) => void;
        };
        channel.onmessage({
          version: 1,
          requestId: 'foreign',
          sequence: 1,
          payload: {
            kind: 'publication',
            publication: {
              fence: assignment.fence,
              sequence: 1,
              event: { kind: 'completed', outcome: 'completed' },
            },
          },
        });
      }
      return null;
    },
  );
  const host = createNativeLocalAiHost(invoke, (onmessage) => ({ onmessage }));
  await expect(
    (async () => {
      for await (const _event of host.execute(
        assignment,
        new AbortController().signal,
      )) {
        /* drain */
      }
    })(),
  ).rejects.toThrow();
});
