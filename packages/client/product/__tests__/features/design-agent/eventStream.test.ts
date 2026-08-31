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
