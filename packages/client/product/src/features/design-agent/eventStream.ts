import {
  AckReceiptSchema,
  RunEventSchema,
  RunSnapshotSchema,
  type PresenceTickV1,
  type ReplayableRunEventV1,
  type RunEventV1,
  type RunSnapshotV1,
} from '@repo/api-contracts';
import type { DesignRunGatewayV2 } from './designRunGateway';
import {
  DesignRunProtocolError,
  createDesignRunViewState,
  markDesignRunActivityStale,
  reduceDesignRunEvent,
  reduceDesignRunPresence,
  type DesignRunViewStateV2,
} from './designRunReducer';

export type AppliedCheckpointCursorV2 = Readonly<{
  checkpointId: string;
  checkpointHash: string;
  sequence: number;
}>;

export type DesignRunStreamCursorsV2 = Readonly<{
  lastSeenRunSequence: number;
  lastAcknowledgedRunSequence: number;
  lastPresenceOrdinalByConnection: Readonly<Record<string, number>>;
  lastAppliedCheckpoint: AppliedCheckpointCursorV2 | null;
  serverAcknowledgedSequence: number;
  eventHeadHash: string;
}>;

export type DesignRunConnectionStatusV2 =
  | 'CONNECTING'
  | 'STREAMING'
  | 'CONNECTION_DEGRADED'
  | 'RECONCILING'
  | 'CLOSED'
  | 'FATAL';

export class DesignRunEventStreamError extends Error {
  readonly code:
    | 'INVALID_EVENT'
    | 'INVALID_ACK_RECEIPT'
    | 'INCOMPATIBLE_SNAPSHOT'
    | 'DURABLE_SEQUENCE_GAP'
    | 'DURABLE_EVENT_CONFLICT'
    | 'RUN_ID_MISMATCH';
  readonly reopenAfter: number;

  constructor(
    code: DesignRunEventStreamError['code'],
    reopenAfter: number,
    cause?: unknown,
  ) {
    super(code, { cause });
    this.name = 'DesignRunEventStreamError';
    this.code = code;
    this.reopenAfter = reopenAfter;
  }
}

type ReplayableSideEffect = (
  event: ReplayableRunEventV1,
  nextState: DesignRunViewStateV2,
  signal: AbortSignal,
) => Promise<void>;

type SnapshotSideEffect = (
  snapshot: RunSnapshotV1,
  signal: AbortSignal,
) => Promise<void>;

export type DesignRunEventConsumerOptionsV2 = Readonly<{
  gateway: Pick<DesignRunGatewayV2, 'acknowledge'>;
  initialSnapshot: RunSnapshotV1;
  onReplayableEvent?: ReplayableSideEffect;
  onSnapshot?: SnapshotSideEffect;
  onViewStateChange?: (state: DesignRunViewStateV2) => void;
  now?: () => number;
}>;

export interface DesignRunEventConsumerV2 {
  consume(event: RunEventV1, signal: AbortSignal): Promise<void>;
  reconcile(snapshot: RunSnapshotV1, signal: AbortSignal): Promise<void>;
  markConnectionDegraded(): void;
  getViewState(): DesignRunViewStateV2;
  getCursors(): DesignRunStreamCursorsV2;
  getLastValidActivityAt(): number;
}

function frozenCursors(
  cursors: DesignRunStreamCursorsV2,
): DesignRunStreamCursorsV2 {
  return Object.freeze({
    ...cursors,
    lastPresenceOrdinalByConnection: Object.freeze({
      ...cursors.lastPresenceOrdinalByConnection,
    }),
    lastAppliedCheckpoint:
      cursors.lastAppliedCheckpoint === null
        ? null
        : Object.freeze({ ...cursors.lastAppliedCheckpoint }),
  });
}

export function createDesignRunEventConsumer(
  options: DesignRunEventConsumerOptionsV2,
): DesignRunEventConsumerV2 {
  const parsedInitial = RunSnapshotSchema.safeParse(options.initialSnapshot);
  if (!parsedInitial.success) {
    throw new DesignRunEventStreamError(
      'INCOMPATIBLE_SNAPSHOT',
      0,
      parsedInitial.error,
    );
  }
  const runId = parsedInitial.data.runId;
  const now = options.now ?? Date.now;
  let state = createDesignRunViewState(parsedInitial.data);
  let lastValidActivityAt = now();
  let cursors = frozenCursors({
    lastSeenRunSequence: parsedInitial.data.snapshotSequence,
    lastAcknowledgedRunSequence: parsedInitial.data.acknowledgedSequence,
    lastPresenceOrdinalByConnection: {},
    lastAppliedCheckpoint: null,
    serverAcknowledgedSequence: parsedInitial.data.acknowledgedSequence,
    eventHeadHash: parsedInitial.data.durableEventHeadHash,
  });

  const acknowledge = async (
    event: ReplayableRunEventV1,
    signal: AbortSignal,
  ): Promise<void> => {
    signal.throwIfAborted();
    const rawReceipt = await options.gateway.acknowledge(
      {
        schemaVersion: 1,
        runId,
        acknowledgedSequence: event.sequence,
        eventId: event.eventId,
        eventHash: event.eventHash,
      },
      signal,
    );
    signal.throwIfAborted();
    const parsedReceipt = AckReceiptSchema.safeParse(rawReceipt);
    if (
      !parsedReceipt.success ||
      parsedReceipt.data.runId !== runId ||
      parsedReceipt.data.eventId !== event.eventId ||
      parsedReceipt.data.eventHash !== event.eventHash ||
      parsedReceipt.data.acknowledgedSequence < event.sequence
    ) {
      throw new DesignRunEventStreamError(
        'INVALID_ACK_RECEIPT',
        cursors.lastAcknowledgedRunSequence,
        parsedReceipt.success ? rawReceipt : parsedReceipt.error,
      );
    }
    cursors = frozenCursors({
      ...cursors,
      lastAcknowledgedRunSequence: parsedReceipt.data.acknowledgedSequence,
      serverAcknowledgedSequence: parsedReceipt.data.acknowledgedSequence,
    });
  };

  const applyReplayable = async (
    event: ReplayableRunEventV1,
    signal: AbortSignal,
  ): Promise<void> => {
    // After snapshot reconciliation, the authenticated snapshot can be ahead of the
    // local side-effect ACK. Replayed events in that closed interval are processed in
    // ACK order while the snapshot remains the state authority.
    if (
      event.sequence <= state.lastDurableSequence &&
      state.durableEventsBySequence[event.sequence] === undefined &&
      event.sequence > cursors.lastAcknowledgedRunSequence
    ) {
      const expectedReplay = cursors.lastAcknowledgedRunSequence + 1;
      if (event.sequence !== expectedReplay) {
        throw new DesignRunEventStreamError(
          'DURABLE_SEQUENCE_GAP',
          cursors.lastAcknowledgedRunSequence,
        );
      }
      if (
        event.sequence === state.lastDurableSequence &&
        event.eventHash !== state.lastDurableEventHash
      ) {
        throw new DesignRunEventStreamError(
          'DURABLE_EVENT_CONFLICT',
          cursors.lastAcknowledgedRunSequence,
        );
      }
      await options.onReplayableEvent?.(event, state, signal);
      signal.throwIfAborted();
      if (event.payload.kind === 'SEMANTIC_CHECKPOINT_READY') {
        cursors = frozenCursors({
          ...cursors,
          lastAppliedCheckpoint: {
            checkpointId: event.payload.checkpointId,
            checkpointHash: event.payload.checkpointHash,
            sequence: event.sequence,
          },
        });
      }
      await acknowledge(event, signal);
      lastValidActivityAt = now();
      return;
    }

    let nextState: DesignRunViewStateV2;
    try {
      nextState = reduceDesignRunEvent(state, event);
    } catch (error) {
      if (error instanceof DesignRunProtocolError) {
        throw new DesignRunEventStreamError(
          error.code,
          cursors.lastAcknowledgedRunSequence,
          error,
        );
      }
      throw error;
    }

    const duplicate = nextState === state;
    if (!duplicate) {
      await options.onReplayableEvent?.(event, nextState, signal);
      signal.throwIfAborted();
      state = nextState;
      options.onViewStateChange?.(state);
      cursors = frozenCursors({
        ...cursors,
        lastSeenRunSequence: event.sequence,
        eventHeadHash: event.eventHash,
        lastAppliedCheckpoint:
          event.payload.kind === 'SEMANTIC_CHECKPOINT_READY'
            ? {
                checkpointId: event.payload.checkpointId,
                checkpointHash: event.payload.checkpointHash,
                sequence: event.sequence,
              }
            : cursors.lastAppliedCheckpoint,
      });
    }

    if (event.sequence > cursors.lastAcknowledgedRunSequence) {
      await acknowledge(event, signal);
    }
    lastValidActivityAt = now();
  };

  const applyPresence = (presence: PresenceTickV1): void => {
    const nextState = reduceDesignRunPresence(
      state,
      presence,
      cursors.lastPresenceOrdinalByConnection,
    );
    state = nextState;
    options.onViewStateChange?.(state);
    if (
      nextState.activity.fresh &&
      nextState.activity.connectionId === presence.connectionId &&
      nextState.activity.presenceOrdinal === presence.presenceOrdinal
    ) {
      cursors = frozenCursors({
        ...cursors,
        lastPresenceOrdinalByConnection: {
          ...cursors.lastPresenceOrdinalByConnection,
          [presence.connectionId]: presence.presenceOrdinal,
        },
      });
      lastValidActivityAt = now();
    }
  };

  const consumer: DesignRunEventConsumerV2 = {
    async consume(rawEvent, signal) {
      signal.throwIfAborted();
      const parsed = RunEventSchema.safeParse(rawEvent);
      if (!parsed.success) {
        throw new DesignRunEventStreamError(
          'INVALID_EVENT',
          cursors.lastAcknowledgedRunSequence,
          parsed.error,
        );
      }
      if (parsed.data.durable) {
        if (parsed.data.runId !== runId) {
          throw new DesignRunEventStreamError(
            'RUN_ID_MISMATCH',
            cursors.lastAcknowledgedRunSequence,
          );
        }
        await applyReplayable(parsed.data, signal);
      } else {
        applyPresence(parsed.data);
      }
    },
    async reconcile(rawSnapshot, signal) {
      signal.throwIfAborted();
      const parsed = RunSnapshotSchema.safeParse(rawSnapshot);
      if (
        !parsed.success ||
        parsed.data.runId !== runId ||
        parsed.data.snapshotSequence < cursors.lastAcknowledgedRunSequence ||
        parsed.data.acknowledgedSequence < cursors.lastAcknowledgedRunSequence
      ) {
        throw new DesignRunEventStreamError(
          'INCOMPATIBLE_SNAPSHOT',
          cursors.lastAcknowledgedRunSequence,
          parsed.success ? rawSnapshot : parsed.error,
        );
      }
      await options.onSnapshot?.(parsed.data, signal);
      signal.throwIfAborted();
      state = markDesignRunActivityStale(createDesignRunViewState(parsed.data));
      options.onViewStateChange?.(state);
      cursors = frozenCursors({
        ...cursors,
        lastSeenRunSequence: parsed.data.snapshotSequence,
        lastAcknowledgedRunSequence: parsed.data.acknowledgedSequence,
        serverAcknowledgedSequence: parsed.data.acknowledgedSequence,
        eventHeadHash: parsed.data.durableEventHeadHash,
      });
    },
    markConnectionDegraded() {
      state = markDesignRunActivityStale(state);
      options.onViewStateChange?.(state);
    },
    getViewState: () => state,
    getCursors: () => cursors,
    getLastValidActivityAt: () => lastValidActivityAt,
  };
  return Object.freeze(consumer);
}

type EventStreamGatewayV2 = Pick<
  DesignRunGatewayV2,
  'acknowledge' | 'events' | 'snapshot'
>;

export type DesignRunEventStreamOptionsV2 = Readonly<{
  gateway: EventStreamGatewayV2;
  initialSnapshot: RunSnapshotV1;
  connectionId: string;
  onReplayableEvent?: ReplayableSideEffect;
  onSnapshot?: SnapshotSideEffect;
  onViewStateChange?: (state: DesignRunViewStateV2) => void;
  onConnectionStatus?: (status: DesignRunConnectionStatusV2) => void;
  now?: () => number;
  random?: () => number;
  silenceTimeoutMs?: 900;
  maximumReconnectDelayMs?: number;
  maximumConsecutiveFailures?: number;
}>;

export interface DesignRunEventStreamV2 {
  run(signal: AbortSignal): Promise<void>;
  getViewState(): DesignRunViewStateV2;
  getCursors(): DesignRunStreamCursorsV2;
  getConnectionStatus(): DesignRunConnectionStatusV2;
}

const abortableDelay = (
  milliseconds: number,
  signal: AbortSignal,
): Promise<void> =>
  new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const aborted = () => {
      clearTimeout(timeout);
      reject(signal.reason);
    };
    const timeout = setTimeout(() => {
      signal.removeEventListener('abort', aborted);
      resolve();
    }, milliseconds);
    signal.addEventListener('abort', aborted, { once: true });
  });

function childAbortController(parent: AbortSignal): Readonly<{
  controller: AbortController;
  unlink: () => void;
}> {
  const controller = new AbortController();
  const abort = () => controller.abort(parent.reason);
  if (parent.aborted) abort();
  else parent.addEventListener('abort', abort, { once: true });
  return Object.freeze({
    controller,
    unlink: () => parent.removeEventListener('abort', abort),
  });
}

const isAbort = (error: unknown, signal: AbortSignal): boolean =>
  signal.aborted ||
  (error instanceof DOMException && error.name === 'AbortError');

export function createDesignRunEventStream(
  options: DesignRunEventStreamOptionsV2,
): DesignRunEventStreamV2 {
  const now = options.now ?? Date.now;
  const random = options.random ?? Math.random;
  const silenceTimeoutMs = options.silenceTimeoutMs ?? 900;
  const maximumReconnectDelayMs = options.maximumReconnectDelayMs ?? 2_000;
  const maximumConsecutiveFailures = options.maximumConsecutiveFailures ?? 8;
  const consumer = createDesignRunEventConsumer({
    gateway: options.gateway,
    initialSnapshot: options.initialSnapshot,
    onReplayableEvent: options.onReplayableEvent,
    onSnapshot: options.onSnapshot,
    onViewStateChange: options.onViewStateChange,
    now,
  });
  let connectionStatus: DesignRunConnectionStatusV2 = 'CONNECTING';

  const setStatus = (status: DesignRunConnectionStatusV2) => {
    connectionStatus = status;
    options.onConnectionStatus?.(status);
  };

  const reconcile = async (signal: AbortSignal): Promise<void> => {
    setStatus('RECONCILING');
    const nextSnapshot = await options.gateway.snapshot(
      { schemaVersion: 1, runId: options.initialSnapshot.runId },
      signal,
    );
    await consumer.reconcile(nextSnapshot, signal);
  };

  const deliveryComplete = () =>
    consumer.getViewState().outcome !== null &&
    consumer.getCursors().lastAcknowledgedRunSequence >=
      consumer.getViewState().lastDurableSequence;

  const stream: DesignRunEventStreamV2 = {
    async run(signal) {
      let failures = 0;
      setStatus('CONNECTING');
      try {
        while (!signal.aborted) {
          if (deliveryComplete()) return;
          const connectedAt = now();
          const linked = childAbortController(signal);
          const streamSignal = linked.controller.signal;
          let iterator: AsyncIterator<RunEventV1> | null = null;
          let onAbort = () => {};
          const aborted = new Promise<Readonly<{ kind: 'ABORT' }>>(
            (resolve) => {
              onAbort = () => resolve({ kind: 'ABORT' });
              streamSignal.addEventListener('abort', onAbort, { once: true });
            },
          );
          try {
            setStatus(failures === 0 ? 'CONNECTING' : 'RECONCILING');
            iterator = options.gateway
              .events(
                {
                  schemaVersion: 1,
                  runId: options.initialSnapshot.runId,
                  afterSequence:
                    consumer.getCursors().lastAcknowledgedRunSequence,
                  connectionId: options.connectionId,
                },
                streamSignal,
              )
              [Symbol.asyncIterator]();
            setStatus('STREAMING');
            while (!streamSignal.aborted) {
              const silenceRemaining = Math.max(
                0,
                silenceTimeoutMs -
                  (now() -
                    Math.max(connectedAt, consumer.getLastValidActivityAt())),
              );
              let timer: ReturnType<typeof setTimeout> | undefined;
              const silence = new Promise<Readonly<{ kind: 'SILENCE' }>>(
                (resolve) => {
                  timer = setTimeout(
                    () => resolve({ kind: 'SILENCE' }),
                    silenceRemaining,
                  );
                },
              );
              const next = iterator
                .next()
                .then((result) => ({ kind: 'EVENT' as const, result }));
              const raced = await Promise.race([
                next,
                silence,
                aborted,
              ]).finally(() => clearTimeout(timer));
              if (raced.kind === 'ABORT') return;
              if (raced.kind === 'SILENCE') {
                setStatus('CONNECTION_DEGRADED');
                consumer.markConnectionDegraded();
                break;
              }
              if (raced.result.done === true) break;
              await consumer.consume(raced.result.value, streamSignal);
              failures = 0;
              if (deliveryComplete()) return;
            }
          } catch {
            if (signal.aborted) return;
            consumer.markConnectionDegraded();
          } finally {
            linked.controller.abort(
              new DOMException('event subscription closed', 'AbortError'),
            );
            streamSignal.removeEventListener('abort', onAbort);
            linked.unlink();
            // An async iterator may queue return() behind a stuck next(). Abort
            // is the network cancellation boundary; cleanup must not hold it open.
            try {
              void Promise.resolve(iterator?.return?.()).catch(() => undefined);
            } catch {
              /* already closed */
            }
          }
          if (signal.aborted) return;
          failures += 1;
          if (failures > maximumConsecutiveFailures) {
            setStatus('FATAL');
            return;
          }
          try {
            await reconcile(signal);
            if (deliveryComplete()) return;
          } catch (error) {
            if (isAbort(error, signal)) return;
          }
          const exponential = Math.min(
            maximumReconnectDelayMs,
            100 * 2 ** Math.min(failures - 1, 5),
          );
          const jittered = Math.floor(exponential * (0.5 + random() * 0.5));
          try {
            await abortableDelay(jittered, signal);
          } catch (error) {
            if (isAbort(error, signal)) return;
            throw error;
          }
        }
      } finally {
        if (connectionStatus !== 'FATAL') setStatus('CLOSED');
      }
    },
    getViewState: consumer.getViewState,
    getCursors: consumer.getCursors,
    getConnectionStatus: () => connectionStatus,
  };
  return Object.freeze(stream);
}
