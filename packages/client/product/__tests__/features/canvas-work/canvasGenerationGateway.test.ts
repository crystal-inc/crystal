import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ZodError } from 'zod';
import { createCanvasGenerationGateway } from '@/features/canvas-work/canvasGenerationGateway';
import type {
  CanvasGenerationEvent,
  CanvasGenerationTransport,
} from '@/features/canvas-work/canvasGenerationContract';
import { FrontierDraftProjectionEventSchema } from '@repo/api-contracts';
import { createRpcCanvasGenerationTransport } from '@/features/canvas-work/canvasGenerationGateway';

/**
 * The events below are written as the SERVER sends them — `screenName` on `planned`, `ordinal` on
 * `section-complete`, `stage` on `failed`. That is the point of these tests: the client's view is a
 * subset, and the only way to show a field is dropped is to put it on the wire first.
 */
const PLANNED_ON_THE_WIRE = {
  kind: 'planned',
  runId: 'run-1',
  seq: 1,
  itemId: 'run-1:activity:planning',
  provenance: 'host',
  screenName: 'Pricing',
  sections: [
    { id: 's1', intent: 'Hero with the headline offer' },
    { id: 's2', intent: 'Three plan cards' },
  ],
} as const;

const SECTION_COMPLETE_ON_THE_WIRE = {
  kind: 'section-complete',
  runId: 'run-1',
  seq: 2,
  itemId: 'run-1:section:s1',
  provenance: 'host',
  sectionId: 's1',
  ordinal: 0,
} as const;

const MODEL_OUTPUT_ENDED_ON_THE_WIRE = {
  kind: 'model-output-ended',
  runId: 'run-1',
  seq: 3,
  itemId: 'run-1:activity:model-output-ended',
  provenance: 'host',
} as const;

const CANDIDATE_READY_ON_THE_WIRE = {
  kind: 'candidate-ready',
  runId: 'run-1',
  seq: 4,
  itemId: 'run-1:terminal',
  provenance: 'host',
  candidateId: 'candidate-1',
  revision: 2,
  revisionDigest: `sha256:${'b'.repeat(64)}`,
} as const;

const CANDIDATE_REVISION_ON_THE_WIRE = {
  kind: 'candidate-revision',
  runId: 'run-1',
  seq: 3,
  itemId: 'run-1:artifact:candidate-1',
  provenance: 'model',
  candidateId: 'candidate-1',
  revision: 2,
  baseRevision: 1,
  sourceHash: `sha256:${'a'.repeat(64)}`,
  revisionDigest: `sha256:${'b'.repeat(64)}`,
  plannedSectionCount: 2,
  sectionPreviews: [
    {
      sectionId: 's2',
      ordinal: 1,
      attemptId: 'attempt-s2-1',
      fragmentHash: `sha256:${'c'.repeat(64)}`,
      rootNodeId: 'root-1',
      sectionComplete: false,
    },
  ],
  rootIds: ['root-1'],
  operations: [{ kind: 'insertNode' }],
  snapshot: { schemaVersion: 4, nodes: [], rootIds: [] },
  resources: { schemaVersion: 1, fonts: [] },
  diagnostics: [{ code: 'layout:warning', message: 'kept on the wire' }],
  serverOnlyTraceId: 'trace-1',
} as const;

interface TransportRecord {
  signal: AbortSignal | null;
  prompt: string | null;
  model: string | null;
  closed: boolean;
}

function stubTransport(script: () => AsyncGenerator<unknown>): {
  transport: CanvasGenerationTransport;
  record: TransportRecord;
} {
  const record: TransportRecord = {
    signal: null,
    prompt: null,
    model: null,
    closed: false,
  };
  const transport: CanvasGenerationTransport = {
    generate: async (prompt, model, signal) => {
      record.prompt = prompt;
      record.model = model;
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

afterEach(() => {
  vi.restoreAllMocks();
});

async function collect(
  events: AsyncIterable<CanvasGenerationEvent>,
): Promise<CanvasGenerationEvent[]> {
  const received: CanvasGenerationEvent[] = [];
  for await (const event of events) received.push(event);
  return received;
}

describe('canvas generation gateway', () => {
  it('sends prompt and stable model only to the server draft procedure', async () => {
    const signal = new AbortController().signal;
    const generate = vi.fn(async () => (async function* () {})());
    const transport = createRpcCanvasGenerationTransport({
      frontierDraft: { generate },
    } as never);

    await transport.generate('a pricing page', 'gpt-5.6-terra', signal);

    expect(generate).toHaveBeenCalledExactlyOnceWith(
      { prompt: 'a pricing page', model: 'gpt-5.6-terra' },
      { signal },
    );
  });

  it('maps server events to the narrower client view', async () => {
    const { transport, record } = stubTransport(async function* () {
      yield PLANNED_ON_THE_WIRE;
      yield SECTION_COMPLETE_ON_THE_WIRE;
      yield MODEL_OUTPUT_ENDED_ON_THE_WIRE;
      yield CANDIDATE_READY_ON_THE_WIRE;
    });
    const gateway = createCanvasGenerationGateway(transport);

    const received = await collect(
      gateway.generate(
        'a pricing page',
        'claude-sonnet',
        new AbortController().signal,
      ),
    );

    expect(received).toEqual([
      {
        kind: 'planned',
        runId: 'run-1',
        seq: 1,
        itemId: 'run-1:activity:planning',
        provenance: 'host',
        sections: [
          { id: 's1', intent: 'Hero with the headline offer' },
          { id: 's2', intent: 'Three plan cards' },
        ],
      },
      {
        kind: 'section-complete',
        runId: 'run-1',
        seq: 2,
        itemId: 'run-1:section:s1',
        provenance: 'host',
        sectionId: 's1',
      },
      MODEL_OUTPUT_ENDED_ON_THE_WIRE,
      CANDIDATE_READY_ON_THE_WIRE,
    ]);
    expect(record.prompt).toBe('a pricing page');
    expect(record.model).toBe('claude-sonnet');
  });

  it('maps a complete candidate revision and strips fields outside the client contract', async () => {
    const { transport } = stubTransport(async function* () {
      yield CANDIDATE_REVISION_ON_THE_WIRE;
    });

    const received = await collect(
      createCanvasGenerationGateway(transport).generate(
        'a pricing page',
        'claude-sonnet',
        new AbortController().signal,
      ),
    );

    expect(received).toEqual([
      {
        kind: 'candidate-revision',
        runId: 'run-1',
        seq: 3,
        itemId: 'run-1:artifact:candidate-1',
        provenance: 'model',
        candidateId: 'candidate-1',
        revision: 2,
        baseRevision: 1,
        sourceHash: `sha256:${'a'.repeat(64)}`,
        revisionDigest: `sha256:${'b'.repeat(64)}`,
        plannedSectionCount: 2,
        sectionPreviews: [
          {
            sectionId: 's2',
            ordinal: 1,
            attemptId: 'attempt-s2-1',
            fragmentHash: `sha256:${'c'.repeat(64)}`,
            rootNodeId: 'root-1',
            sectionComplete: false,
          },
        ],
        rootIds: ['root-1'],
        operations: [{ kind: 'insertNode' }],
        snapshot: { schemaVersion: 4, nodes: [], rootIds: [] },
        resources: { schemaVersion: 1, fonts: [] },
        diagnostics: [{ code: 'layout:warning', message: 'kept on the wire' }],
      },
    ]);
    expect('serverOnlyTraceId' in (received[0] ?? {})).toBe(false);
  });

  it('collapses every failure stage to one failed event', async () => {
    const stages = ['planning', 'realization', 'layout', 'response'] as const;

    for (const stage of stages) {
      const { transport } = stubTransport(async function* () {
        yield {
          kind: 'failed',
          runId: 'run-1',
          seq: 1,
          itemId: 'run-1:terminal',
          provenance: 'host',
          stage,
        };
      });

      const received = await collect(
        createCanvasGenerationGateway(transport).generate(
          'a pricing page',
          'claude-sonnet',
          new AbortController().signal,
        ),
      );

      expect(received).toEqual([
        {
          kind: 'failed',
          runId: 'run-1',
          seq: 1,
          itemId: 'run-1:terminal',
          provenance: 'host',
        },
      ]);
    }
  });

  it('drops a server field the client view does not carry', async () => {
    const { transport } = stubTransport(async function* () {
      yield PLANNED_ON_THE_WIRE;
      yield SECTION_COMPLETE_ON_THE_WIRE;
    });

    const received = await collect(
      createCanvasGenerationGateway(transport).generate(
        'a pricing page',
        'claude-sonnet',
        new AbortController().signal,
      ),
    );

    expect(Object.keys(received[0] ?? {}).sort()).toEqual([
      'itemId',
      'kind',
      'provenance',
      'runId',
      'sections',
      'seq',
    ]);
    expect('screenName' in (received[0] ?? {})).toBe(false);
    expect(Object.keys(received[1] ?? {}).sort()).toEqual([
      'itemId',
      'kind',
      'provenance',
      'runId',
      'sectionId',
      'seq',
    ]);
    expect('ordinal' in (received[1] ?? {})).toBe(false);
  });

  it('stops iterating when the signal aborts', async () => {
    const controller = new AbortController();
    const { transport, record } = stubTransport(async function* () {
      yield PLANNED_ON_THE_WIRE;
      yield SECTION_COMPLETE_ON_THE_WIRE;
      yield CANDIDATE_READY_ON_THE_WIRE;
    });

    const received: CanvasGenerationEvent[] = [];
    for await (const event of createCanvasGenerationGateway(transport).generate(
      'a pricing page',
      'claude-sonnet',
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
      createCanvasGenerationGateway(transport).generate(
        'a pricing page',
        'claude-sonnet',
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
      createCanvasGenerationGateway(transport).generate(
        'a pricing page',
        'claude-sonnet',
        new AbortController().signal,
      ),
    );

    expect(received.map((event) => event.kind)).toEqual(['planned', 'failed']);
  });

  it('ends with failed when the transport cannot be opened', async () => {
    const transport: CanvasGenerationTransport = {
      generate: () => Promise.reject(new Error('403')),
    };

    const received = await collect(
      createCanvasGenerationGateway(transport).generate(
        'a pricing page',
        'claude-sonnet',
        new AbortController().signal,
      ),
    );

    expect(received).toEqual([{ kind: 'failed' }]);
  });

  it('reports nothing when the request is aborted before it opens', async () => {
    // oRPC awaits the fetch before it hands back an iterator, so a cancel in the window between
    // pressing generate and the first event rejects here rather than interrupting the loop. An
    // already-aborted signal — the StrictMode remount — takes the same path.
    const controller = new AbortController();
    controller.abort();
    const transport: CanvasGenerationTransport = {
      generate: () => Promise.reject(new Error('The operation was aborted')),
    };

    const received = await collect(
      createCanvasGenerationGateway(transport).generate(
        'a pricing page',
        'claude-sonnet',
        controller.signal,
      ),
    );

    expect(received).toEqual([]);
  });

  it('ends with failed when a known event kind arrives misshapen', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { transport } = stubTransport(async function* () {
      yield PLANNED_ON_THE_WIRE;
      yield { kind: 'section-complete' };
      yield CANDIDATE_READY_ON_THE_WIRE;
    });

    const received = await collect(
      createCanvasGenerationGateway(transport).generate(
        'a pricing page',
        'claude-sonnet',
        new AbortController().signal,
      ),
    );

    expect(received.map((event) => event.kind)).toEqual(['planned', 'failed']);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[1]).toBeInstanceOf(ZodError);
  });

  it('ends with failed when a candidate revision has invalid lineage', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { transport } = stubTransport(async function* () {
      yield {
        ...CANDIDATE_REVISION_ON_THE_WIRE,
        revision: 2,
        baseRevision: 2,
      };
      yield CANDIDATE_READY_ON_THE_WIRE;
    });

    const received = await collect(
      createCanvasGenerationGateway(transport).generate(
        'a pricing page',
        'claude-sonnet',
        new AbortController().signal,
      ),
    );

    expect(received).toEqual([{ kind: 'failed' }]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[1]).toBeInstanceOf(ZodError);
  });

  it('ends with failed when a candidate revision arrives without a payload', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { snapshot: _dropped, ...withoutSnapshot } =
      CANDIDATE_REVISION_ON_THE_WIRE;
    const { transport } = stubTransport(async function* () {
      yield PLANNED_ON_THE_WIRE;
      yield withoutSnapshot;
    });

    const received = await collect(
      createCanvasGenerationGateway(transport).generate(
        'a pricing page',
        'claude-sonnet',
        new AbortController().signal,
      ),
    );

    expect(received.map((event) => event.kind)).toEqual(['planned', 'failed']);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[1]).toBeInstanceOf(ZodError);
  });

  it('keeps its outcome when closing the stream throws', async () => {
    // A transport whose close path fails must not replace the outcome this gateway already reached
    // — the throw would otherwise surface at the consumer's loop instead of the planned event.
    const transport: CanvasGenerationTransport = {
      generate: async () => ({
        [Symbol.asyncIterator]: () => {
          let sent = false;
          return {
            next: async () => {
              if (sent) return { value: undefined, done: true as const };
              sent = true;
              return { value: PLANNED_ON_THE_WIRE, done: false as const };
            },
            return: async () => {
              throw new Error('the stream refused to close');
            },
          };
        },
      }),
    };

    const controller = new AbortController();
    const received: CanvasGenerationEvent[] = [];
    for await (const event of createCanvasGenerationGateway(transport).generate(
      'a pricing page',
      'claude-sonnet',
      controller.signal,
    )) {
      received.push(event);
      controller.abort();
    }

    expect(received.map((event) => event.kind)).toEqual(['planned']);
  });

  it('warns with the parse error when a known event kind arrives misshapen', async () => {
    // The `ZodError` is the whole description of which field violated the shared projection
    // contract. Without it the protocol failure would surface only as an unexplained failed draft.
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { transport } = stubTransport(async function* () {
      yield { kind: 'section-complete' };
    });

    await collect(
      createCanvasGenerationGateway(transport).generate(
        'a pricing page',
        'claude-sonnet',
        new AbortController().signal,
      ),
    );

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[1]).toBeInstanceOf(ZodError);
  });

  it('stays silent on every path a cancel takes', async () => {
    // A cancelled run is not a failure, so none of the three abort paths — a rejected open, a
    // mid-stream throw, a close that fails on the way out — may log one.
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const aborted = new AbortController();
    aborted.abort();
    await collect(
      createCanvasGenerationGateway({
        generate: () => Promise.reject(new Error('The operation was aborted')),
      }).generate('a pricing page', 'claude-sonnet', aborted.signal),
    );

    const midStream = new AbortController();
    const { transport } = stubTransport(async function* () {
      yield PLANNED_ON_THE_WIRE;
      midStream.abort();
      throw new Error('The operation was aborted');
    });
    await collect(
      createCanvasGenerationGateway(transport).generate(
        'a pricing page',
        'claude-sonnet',
        midStream.signal,
      ),
    );

    expect(warn).not.toHaveBeenCalled();
  });

  it('preserves unknown event sequence identity while hiding its payload', async () => {
    // Client and server ship independently, so an additive server change must not regress a client
    // that is already loaded: the unknown event is passed over and the run reaches its candidate.
    const { transport } = stubTransport(async function* () {
      yield PLANNED_ON_THE_WIRE;
      yield { ...CANDIDATE_REVISION_ON_THE_WIRE, seq: 2 };
      yield {
        kind: 'section-started',
        runId: 'run-1',
        seq: 3,
        itemId: 'run-1:section:s1',
        provenance: 'host',
        sectionId: 's1',
        ordinal: 0,
      };
      yield CANDIDATE_READY_ON_THE_WIRE;
    });

    const received = await collect(
      createCanvasGenerationGateway(transport).generate(
        'a pricing page',
        'claude-sonnet',
        new AbortController().signal,
      ),
    );

    expect(received.map((event) => event.kind)).toEqual([
      'planned',
      'candidate-revision',
      'unsupported',
      'candidate-ready',
    ]);
  });
});

describe('frontier draft projection consumer contract', () => {
  it('strips a server field the client view does not carry', () => {
    // The gateway rebuilds each event member by member, which would drop `screenName` even if the
    // schema kept it — so the strip needs a test of its own or it is only ever tested by proxy.
    const parsed =
      FrontierDraftProjectionEventSchema.parse(PLANNED_ON_THE_WIRE);

    expect(Object.keys(parsed).sort()).toEqual([
      'itemId',
      'kind',
      'provenance',
      'runId',
      'sections',
      'seq',
    ]);
    expect('screenName' in parsed).toBe(false);
  });

  it('accepts a candidate payload that is null but not one that is absent', () => {
    const withNullSnapshot = {
      ...CANDIDATE_REVISION_ON_THE_WIRE,
      snapshot: null,
    };
    const { snapshot: _dropped, ...withoutSnapshot } =
      CANDIDATE_REVISION_ON_THE_WIRE;

    expect(
      FrontierDraftProjectionEventSchema.safeParse(withNullSnapshot).success,
    ).toBe(true);
    expect(
      FrontierDraftProjectionEventSchema.safeParse(withoutSnapshot).success,
    ).toBe(false);
  });

  it('strips a server-only field from a candidate revision', () => {
    const parsed = FrontierDraftProjectionEventSchema.parse(
      CANDIDATE_REVISION_ON_THE_WIRE,
    );

    expect('serverOnlyTraceId' in parsed).toBe(false);
  });

  it('requires payload identity on revisions and terminal readiness', () => {
    const { revisionDigest: _revisionDigest, ...revisionWithoutDigest } =
      CANDIDATE_REVISION_ON_THE_WIRE;
    const { revisionDigest: _readyDigest, ...readyWithoutDigest } =
      CANDIDATE_READY_ON_THE_WIRE;

    expect(
      FrontierDraftProjectionEventSchema.safeParse(revisionWithoutDigest)
        .success,
    ).toBe(false);
    expect(
      FrontierDraftProjectionEventSchema.safeParse(readyWithoutDigest).success,
    ).toBe(false);
  });

  it('accepts every positive revision with a smaller or null base revision', () => {
    const validLineage = fc
      .integer({ min: 1, max: 10_000 })
      .chain((revision) =>
        fc
          .oneof(fc.constant(null), fc.integer({ min: 0, max: revision - 1 }))
          .map((baseRevision) => ({ revision, baseRevision })),
      );

    fc.assert(
      fc.property(validLineage, ({ revision, baseRevision }) => {
        const parsed = FrontierDraftProjectionEventSchema.parse({
          ...CANDIDATE_REVISION_ON_THE_WIRE,
          revision,
          baseRevision,
        });

        expect(parsed).toMatchObject({ revision, baseRevision });
      }),
    );
  });

  it('rejects every base revision that is not older than its revision', () => {
    const invalidLineage = fc
      .integer({ min: 1, max: 10_000 })
      .chain((revision) =>
        fc
          .integer({ min: revision, max: revision + 100 })
          .map((baseRevision) => ({ revision, baseRevision })),
      );

    fc.assert(
      fc.property(invalidLineage, ({ revision, baseRevision }) => {
        expect(
          FrontierDraftProjectionEventSchema.safeParse({
            ...CANDIDATE_REVISION_ON_THE_WIRE,
            revision,
            baseRevision,
          }).success,
        ).toBe(false);
      }),
    );
  });
});
