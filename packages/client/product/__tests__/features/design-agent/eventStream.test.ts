import type { RunSnapshotV1 } from '@repo/api-contracts';
import { describe, expect, it, vi } from 'vitest';
import type { DesignRunGatewayV2 } from '../../../src/features/design-agent/designRunGateway';
import {
  createDesignRunEventConsumer,
  createDesignRunEventStream,
} from '../../../src/features/design-agent/eventStream';
import {
  checkpointEvent,
  fences,
  presence,
  snapshot,
  statusEvent,
  terminalEvent,
} from './_eventFixtures';

function gateway(
  override: Partial<DesignRunGatewayV2> = {},
): DesignRunGatewayV2 {
  return {
    prepareEvidenceUpload: vi.fn(),
    completeEvidenceUpload: vi.fn(),
    locateResumable: vi.fn(),
    start: vi.fn(),
    command: vi.fn(),
    snapshot: vi.fn(async () => snapshot()),
    acknowledge: vi.fn(async (input) => ({
      schemaVersion: 1,
      runId: input.runId,
      acknowledgedSequence: input.acknowledgedSequence,
      durableEventHeadSequence: input.acknowledgedSequence,
      eventId: input.eventId,
      eventHash: input.eventHash,
    })),
    readCheckpoint: vi.fn(),
    events: vi.fn(() => ({
      [Symbol.asyncIterator]() {
        return {
          next: async () => ({ done: true as const, value: undefined }),
        };
      },
    })),
    ...override,
  } as DesignRunGatewayV2;
}

describe('DesignRunEventConsumer', () => {
  it('never acknowledges telemetry presence and ACKs a checkpoint only after its side effect', async () => {
    const transport = gateway();
    const sideEffect = vi.fn(async () => undefined);
    const stateChanges = vi.fn();
    const consumer = createDesignRunEventConsumer({
      gateway: transport,
      initialSnapshot: snapshot(),
      onReplayableEvent: sideEffect,
      onViewStateChange: stateChanges,
    });
    const signal = new AbortController().signal;

    await consumer.consume(presence(1, 0), signal);
    expect(transport.acknowledge).not.toHaveBeenCalled();

    const event = checkpointEvent(1);
    await consumer.consume(event, signal);
    expect(sideEffect).toHaveBeenCalledWith(event, expect.anything(), signal);
    expect(transport.acknowledge).toHaveBeenCalledWith(
      {
        schemaVersion: 1,
        runId: 'run-1',
        acknowledgedSequence: 1,
        eventId: event.eventId,
        eventHash: event.eventHash,
      },
      signal,
    );
    expect(consumer.getCursors()).toMatchObject({
      lastSeenRunSequence: 1,
      lastAcknowledgedRunSequence: 1,
      lastAppliedCheckpoint: {
        checkpointId: 'checkpoint-1',
        checkpointHash:
          event.payload.kind === 'SEMANTIC_CHECKPOINT_READY'
            ? event.payload.checkpointHash
            : '',
        sequence: 1,
      },
    });
    expect(stateChanges).toHaveBeenCalledTimes(2);
    expect(stateChanges).toHaveBeenLastCalledWith(
      expect.objectContaining({
        activeCheckpoint: expect.objectContaining({
          checkpointId: 'checkpoint-1',
        }),
      }),
    );
  });

  it('keeps a failed checkpoint before the replay and ACK cursors, then retries the same identity', async () => {
    const transport = gateway();
    const project = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error('projection failed'))
      .mockResolvedValue(undefined);
    const consumer = createDesignRunEventConsumer({
      gateway: transport,
      initialSnapshot: snapshot(),
      onReplayableEvent: project,
    });
    const event = checkpointEvent(1);
    const signal = new AbortController().signal;

    await expect(consumer.consume(event, signal)).rejects.toThrow(
      'projection failed',
    );
    expect(transport.acknowledge).not.toHaveBeenCalled();
    expect(consumer.getCursors()).toMatchObject({
      lastSeenRunSequence: 0,
      lastAcknowledgedRunSequence: 0,
      lastAppliedCheckpoint: null,
    });

    await expect(consumer.consume(event, signal)).resolves.toBeUndefined();
    expect(project).toHaveBeenCalledTimes(2);
    expect(transport.acknowledge).toHaveBeenCalledOnce();
  });

  it('rejects presence from a stale fence and never creates a replay gap from lost ordinals', async () => {
    const transport = gateway();
    const consumer = createDesignRunEventConsumer({
      gateway: transport,
      initialSnapshot: snapshot(),
    });
    const signal = new AbortController().signal;

    await consumer.consume(presence(1, 0), signal);
    await consumer.consume(presence(3, 0), signal);
    expect(consumer.getViewState().activity).toMatchObject({
      fresh: true,
      presenceOrdinal: 3,
    });

    await consumer.consume(
      presence(4, 0, { fences: fences({ runEpoch: 0 }) }),
      signal,
    );
    expect(consumer.getViewState().activity.fresh).toBe(false);
    expect(transport.acknowledge).not.toHaveBeenCalled();
  });

  it('reports a durable gap with the last successful ACK as the reopen cursor', async () => {
    const consumer = createDesignRunEventConsumer({
      gateway: gateway(),
      initialSnapshot: snapshot(),
    });
    const signal = new AbortController().signal;
    await consumer.consume(statusEvent(1), signal);

    await expect(
      consumer.consume(statusEvent(3), signal),
    ).rejects.toMatchObject({
      code: 'DURABLE_SEQUENCE_GAP',
      reopenAfter: 1,
    });
  });

  it('rejects a snapshot that forgets an already durable server ACK watermark', async () => {
    const consumer = createDesignRunEventConsumer({
      gateway: gateway(),
      initialSnapshot: snapshot(),
    });
    const signal = new AbortController().signal;
    await consumer.consume(statusEvent(1), signal);

    await expect(
      consumer.reconcile(
        snapshot({
          status: 'GENERATING',
          snapshotSequence: 2,
          durableEventHeadSequence: 2,
          durableEventHeadHash: statusEvent(2).eventHash,
          acknowledgedSequence: 0,
        }),
        signal,
      ),
    ).rejects.toMatchObject({ code: 'INCOMPATIBLE_SNAPSHOT' });
    expect(consumer.getCursors().lastAcknowledgedRunSequence).toBe(1);
  });
});

describe('DesignRunEventStream watchdog', () => {
  it('closes normally after replaying and acknowledging the terminal outcome', async () => {
    const event = terminalEvent(1);
    const transport = gateway({
      events: vi.fn(() =>
        (async function* () {
          yield event;
        })(),
      ),
    });
    const stream = createDesignRunEventStream({
      gateway: transport,
      initialSnapshot: snapshot(),
      connectionId: 'connection-1',
      maximumConsecutiveFailures: 0,
    });

    await stream.run(new AbortController().signal);

    expect(stream.getConnectionStatus()).toBe('CLOSED');
    expect(stream.getViewState().outcome?.code).toBe('CANCELLED_NO_COMMIT');
    expect(transport.acknowledge).toHaveBeenCalledOnce();
    expect(transport.snapshot).not.toHaveBeenCalled();
  });

  it('degrades and aborts a half-open stream by exactly 900 ms without restarting work', async () => {
    vi.useFakeTimers();
    const iteratorReturn = vi.fn(async () => ({
      done: true as const,
      value: undefined,
    }));
    const transport = gateway({
      events: vi.fn(() => ({
        [Symbol.asyncIterator]() {
          return {
            next: () => new Promise<IteratorResult<never>>(() => undefined),
            return: iteratorReturn,
          };
        },
      })),
      snapshot: vi.fn(
        (_input, signal): Promise<RunSnapshotV1> =>
          new Promise<RunSnapshotV1>((_resolve, reject) => {
            signal.addEventListener('abort', () => reject(signal.reason), {
              once: true,
            });
          }),
      ),
    });
    const statuses: string[] = [];
    const controller = new AbortController();
    const stream = createDesignRunEventStream({
      gateway: transport,
      initialSnapshot: snapshot(),
      connectionId: 'connection-1',
      onConnectionStatus: (status) => statuses.push(status),
    });
    const running = stream.run(controller.signal);

    await vi.advanceTimersByTimeAsync(899);
    expect(statuses).not.toContain('CONNECTION_DEGRADED');
    await vi.advanceTimersByTimeAsync(1);
    expect(statuses).toContain('CONNECTION_DEGRADED');
    expect(iteratorReturn).toHaveBeenCalledOnce();
    expect(transport.start).not.toHaveBeenCalled();

    controller.abort(new DOMException('test complete', 'AbortError'));
    await expect(running).resolves.toBeUndefined();
    vi.useRealTimers();
  });
});

function terminalSnapshot(sequence: number, acknowledgedSequence: number) {
  const event = terminalEvent(sequence);
  return snapshot({
    status: 'RECONCILING',
    fences: event.fences,
    snapshotSequence: sequence,
    durableEventHeadSequence: sequence,
    durableEventHeadHash: event.eventHash,
    acknowledgedSequence,
    terminalSequence: sequence,
    outcome:
      event.payload.kind === 'RUN_TERMINATED' ? event.payload.outcome : null,
  });
}

describe('terminal delivery and subscription recovery', () => {
  it('replays every unacknowledged event from a terminal snapshot', async () => {
    const transport = gateway({
      events: vi.fn(() =>
        (async function* () {
          yield statusEvent(1);
          yield statusEvent(2);
          yield terminalEvent(3);
        })(),
      ),
    });
    const applied: number[] = [];
    const stream = createDesignRunEventStream({
      gateway: transport,
      initialSnapshot: terminalSnapshot(3, 0),
      connectionId: 'connection-1',
      onReplayableEvent: async (event) => {
        applied.push(event.sequence);
      },
    });
    await stream.run(new AbortController().signal);
    expect(applied).toEqual([1, 2, 3]);
    expect(stream.getCursors().lastAcknowledgedRunSequence).toBe(3);
    expect(stream.getConnectionStatus()).toBe('CLOSED');
  });

  it('closes an already delivered terminal snapshot without reopening SSE', async () => {
    const transport = gateway();
    const stream = createDesignRunEventStream({
      gateway: transport,
      initialSnapshot: terminalSnapshot(3, 3),
      connectionId: 'connection-1',
      maximumConsecutiveFailures: 0,
    });
    await stream.run(new AbortController().signal);
    expect(stream.getConnectionStatus()).toBe('CLOSED');
    expect(transport.events).not.toHaveBeenCalled();
  });

  it('gives a reconnected transport time to establish after previous silence', async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    let connections = 0;
    const transport = gateway({
      events: vi.fn(() => ({
        [Symbol.asyncIterator]() {
          const connection = ++connections;
          return {
            next: () =>
              connection === 1
                ? new Promise<IteratorResult<ReturnType<typeof terminalEvent>>>(
                    () => {},
                  )
                : new Promise<IteratorResult<ReturnType<typeof terminalEvent>>>(
                    (resolve) => {
                      setTimeout(
                        () => resolve({ done: false, value: terminalEvent(1) }),
                        100,
                      );
                    },
                  ),
            return: async () => ({ done: true as const, value: undefined }),
          };
        },
      })),
    });
    const stream = createDesignRunEventStream({
      gateway: transport,
      initialSnapshot: snapshot(),
      connectionId: 'connection-1',
      random: () => 0,
      maximumConsecutiveFailures: 1,
    });
    const running = stream.run(controller.signal);
    try {
      await vi.advanceTimersByTimeAsync(1_100);
      expect(stream.getViewState().outcome?.code).toBe('CANCELLED_NO_COMMIT');
      expect(stream.getConnectionStatus()).toBe('CLOSED');
      expect(connections).toBe(2);
    } finally {
      controller.abort();
      await running;
      vi.useRealTimers();
    }
  });
});

it('aborts a pending network read without waiting for the silence deadline', async () => {
  vi.useFakeTimers();
  const close = vi.fn(async () => ({ done: true as const, value: undefined }));
  const transport = gateway({
    events: () => ({
      [Symbol.asyncIterator]: () => ({
        next: () => new Promise<IteratorResult<never>>(() => {}),
        return: close,
      }),
    }),
  });
  const controller = new AbortController();
  const stream = createDesignRunEventStream({
    gateway: transport,
    initialSnapshot: snapshot(),
    connectionId: 'connection-1',
  });
  let stopped = false;
  const running = stream.run(controller.signal).then(() => {
    stopped = true;
  });
  controller.abort();
  await vi.advanceTimersByTimeAsync(0);
  try {
    expect(stopped).toBe(true);
    expect(close).toHaveBeenCalledOnce();
  } finally {
    await vi.advanceTimersByTimeAsync(900);
    await running;
    vi.useRealTimers();
  }
});

it('does not ACK a checkpoint that finished preparing after its attachment was aborted', async () => {
  let finish!: () => void;
  const transport = gateway();
  const consumer = createDesignRunEventConsumer({
    gateway: transport,
    initialSnapshot: snapshot(),
    onReplayableEvent: () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  });
  const controller = new AbortController();
  const consuming = consumer.consume(checkpointEvent(1), controller.signal);
  const result = consuming.catch((error: unknown) => error);
  controller.abort();
  finish();
  expect(await result).toMatchObject({ name: 'AbortError' });
  expect(transport.acknowledge).not.toHaveBeenCalled();
  expect(consumer.getCursors().lastAcknowledgedRunSequence).toBe(0);
});

it('rejects cross-run historical replay before projection or acknowledgment', async () => {
  const transport = gateway();
  const project = vi.fn(async () => undefined);
  const consumer = createDesignRunEventConsumer({
    gateway: transport,
    initialSnapshot: terminalSnapshot(3, 0),
    onReplayableEvent: project,
  });
  await expect(
    consumer.consume(
      statusEvent(1, 'GENERATING', { runId: 'other-run' }),
      new AbortController().signal,
    ),
  ).rejects.toMatchObject({ code: 'RUN_ID_MISMATCH' });
  expect(project).not.toHaveBeenCalled();
  expect(transport.acknowledge).not.toHaveBeenCalled();
});
