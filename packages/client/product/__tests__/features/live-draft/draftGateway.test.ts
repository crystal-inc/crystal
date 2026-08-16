import { describe, expect, it } from 'vitest';
import {
  createDraftGateway,
  type DraftTransportV1,
  type DraftViewEventV1,
} from '@/features/live-draft';

/**
 * The events below are written as the SERVER sends them — `screenName` on `planned`, `ordinal` on
 * `section-complete`, `stage` on `failed`. That is the point of these tests: the client's view is a
 * subset, and the only way to show a field is dropped is to put it on the wire first.
 */
const PLANNED_ON_THE_WIRE = {
  kind: 'planned',
  screenName: 'Pricing',
  sections: [
    { id: 's1', intent: 'Hero with the headline offer' },
    { id: 's2', intent: 'Three plan cards' },
  ],
} as const;

const SECTION_COMPLETE_ON_THE_WIRE = {
  kind: 'section-complete',
  sectionId: 's1',
  ordinal: 0,
} as const;

const CANDIDATE_ON_THE_WIRE = {
  kind: 'candidate',
  candidateId: 'candidate-1',
  rootIds: ['root-1'],
  operations: [{ kind: 'insertNode' }],
  snapshot: { schemaVersion: 1 },
  resources: { fonts: [] },
} as const;

interface TransportRecord {
  signal: AbortSignal | null;
  prompt: string | null;
  closed: boolean;
}

function stubTransport(script: () => AsyncGenerator<unknown>): {
  transport: DraftTransportV1;
  record: TransportRecord;
} {
  const record: TransportRecord = { signal: null, prompt: null, closed: false };
  const transport: DraftTransportV1 = {
    generate: async (prompt, signal) => {
      record.prompt = prompt;
      record.signal = signal;
      return (async function* () {
        try {
          yield* script();
        } finally {
          record.closed = true;
        }
      })();
    },
  };
  return { transport, record };
}

async function collect(
  events: AsyncIterable<DraftViewEventV1>,
): Promise<DraftViewEventV1[]> {
  const received: DraftViewEventV1[] = [];
  for await (const event of events) received.push(event);
  return received;
}

describe('draft gateway', () => {
  it('maps server events to the narrower client view', async () => {
    const { transport, record } = stubTransport(async function* () {
      yield PLANNED_ON_THE_WIRE;
      yield SECTION_COMPLETE_ON_THE_WIRE;
      yield CANDIDATE_ON_THE_WIRE;
    });
    const gateway = createDraftGateway(transport);

    const received = await collect(
      gateway.generate('a pricing page', new AbortController().signal),
    );

    expect(received).toEqual([
      {
        kind: 'planned',
        sections: [
          { id: 's1', intent: 'Hero with the headline offer' },
          { id: 's2', intent: 'Three plan cards' },
        ],
      },
      { kind: 'section-complete', sectionId: 's1' },
      {
        kind: 'candidate',
        candidateId: 'candidate-1',
        rootIds: ['root-1'],
        operations: [{ kind: 'insertNode' }],
        snapshot: { schemaVersion: 1 },
        resources: { fonts: [] },
      },
    ]);
    expect(record.prompt).toBe('a pricing page');
  });

  it('collapses every failure stage to one failed event', async () => {
    const stages = ['planning', 'realization', 'layout', 'response'] as const;

    for (const stage of stages) {
      const { transport } = stubTransport(async function* () {
        yield { kind: 'failed', stage };
      });

      const received = await collect(
        createDraftGateway(transport).generate(
          'a pricing page',
          new AbortController().signal,
        ),
      );

      expect(received).toEqual([{ kind: 'failed' }]);
      expect(Object.keys(received[0] ?? {})).toEqual(['kind']);
    }
  });

  it('drops a server field the client view does not carry', async () => {
    const { transport } = stubTransport(async function* () {
      yield PLANNED_ON_THE_WIRE;
      yield SECTION_COMPLETE_ON_THE_WIRE;
    });

    const received = await collect(
      createDraftGateway(transport).generate(
        'a pricing page',
        new AbortController().signal,
      ),
    );

    expect(Object.keys(received[0] ?? {}).sort()).toEqual(['kind', 'sections']);
    expect('screenName' in (received[0] ?? {})).toBe(false);
    expect(Object.keys(received[1] ?? {}).sort()).toEqual([
      'kind',
      'sectionId',
    ]);
    expect('ordinal' in (received[1] ?? {})).toBe(false);
  });

  it('stops iterating when the signal aborts', async () => {
    const controller = new AbortController();
    const { transport, record } = stubTransport(async function* () {
      yield PLANNED_ON_THE_WIRE;
      yield SECTION_COMPLETE_ON_THE_WIRE;
      yield CANDIDATE_ON_THE_WIRE;
    });

    const received: DraftViewEventV1[] = [];
    for await (const event of createDraftGateway(transport).generate(
      'a pricing page',
      controller.signal,
    )) {
      received.push(event);
      controller.abort();
    }

    expect(received).toHaveLength(1);
    expect(received[0]?.kind).toBe('planned');
    // The transport was TOLD, twice over: it holds the same signal the caller aborted, and its
    // stream was closed rather than left open behind an abandoned consumer.
    expect(record.signal).toBe(controller.signal);
    expect(record.signal?.aborted).toBe(true);
    expect(record.closed).toBe(true);
  });

  it('does not report a failure when the aborted transport throws', async () => {
    const controller = new AbortController();
    const { transport } = stubTransport(async function* () {
      yield PLANNED_ON_THE_WIRE;
      controller.abort();
      throw new Error('The operation was aborted');
    });

    const received = await collect(
      createDraftGateway(transport).generate(
        'a pricing page',
        controller.signal,
      ),
    );

    expect(received.map((event) => event.kind)).toEqual(['planned']);
  });

  it('ends with failed when the transport throws mid-stream', async () => {
    const { transport } = stubTransport(async function* () {
      yield PLANNED_ON_THE_WIRE;
      throw new Error('the stream died');
    });

    const received = await collect(
      createDraftGateway(transport).generate(
        'a pricing page',
        new AbortController().signal,
      ),
    );

    expect(received.map((event) => event.kind)).toEqual(['planned', 'failed']);
  });

  it('ends with failed when the transport cannot be opened', async () => {
    const transport: DraftTransportV1 = {
      generate: () => Promise.reject(new Error('403')),
    };

    const received = await collect(
      createDraftGateway(transport).generate(
        'a pricing page',
        new AbortController().signal,
      ),
    );

    expect(received).toEqual([{ kind: 'failed' }]);
  });

  it('ends with failed on an event it cannot read', async () => {
    const { transport } = stubTransport(async function* () {
      yield PLANNED_ON_THE_WIRE;
      yield { kind: 'section-complete' };
      yield CANDIDATE_ON_THE_WIRE;
    });

    const received = await collect(
      createDraftGateway(transport).generate(
        'a pricing page',
        new AbortController().signal,
      ),
    );

    expect(received.map((event) => event.kind)).toEqual(['planned', 'failed']);
  });
});
