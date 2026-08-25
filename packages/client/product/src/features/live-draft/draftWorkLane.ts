export type DraftWorkOutcome = 'visible' | 'discarded';

export interface DraftWorkLaneStateV1 {
  readonly capacity: number;
  readonly accepted: number;
  readonly queued: number;
  readonly processing: number;
  readonly visiblyApplied: number;
  readonly discarded: number;
  readonly rejected: number;
  readonly retained: number;
  readonly oldestQueuedAgeMs: number;
  readonly state: 'open' | 'closed' | 'failed';
}

export interface DraftWorkLaneV1<T> {
  accept(value: T): 'accepted' | 'rejected';
  inspect(): DraftWorkLaneStateV1;
  whenIdle(): Promise<void>;
  close(): void;
}

export class DraftWorkLaneCapacityError extends Error {
  readonly code = 'draft-work-lane-capacity' as const;
  readonly capacity: number;

  constructor(capacity: number) {
    super(`Draft work lane retained capacity ${capacity} was exceeded`);
    this.name = 'DraftWorkLaneCapacityError';
    this.capacity = capacity;
  }
}

type QueuedWork<T> = Readonly<{ value: T; acceptedAt: number }>;

/**
 * A finite FIFO lane for one presentation class. The queue owns each accepted value only until it
 * is shifted for processing, and releases the whole queued suffix on close. Capacity includes the
 * in-flight value, so a delayed projector cannot hide one extra retained full revision outside the
 * advertised bound.
 */
export function createDraftWorkLane<T>(input: {
  readonly capacity: number;
  readonly process: (value: T) => Promise<DraftWorkOutcome>;
  readonly now?: () => number;
  readonly onTransition?: (state: DraftWorkLaneStateV1) => void;
  readonly onError?: (error: unknown) => void;
}): DraftWorkLaneV1<T> {
  if (!Number.isSafeInteger(input.capacity) || input.capacity <= 0) {
    throw new RangeError(
      'Draft work lane capacity must be a positive safe integer',
    );
  }
  const now = input.now ?? (() => performance.now());
  const queue: QueuedWork<T>[] = [];
  const idleWaiters = new Set<() => void>();
  let state: DraftWorkLaneStateV1['state'] = 'open';
  let accepted = 0;
  let processing = 0;
  let visiblyApplied = 0;
  let discarded = 0;
  let rejected = 0;
  let draining = false;

  const snapshot = (): DraftWorkLaneStateV1 => {
    const oldest = queue[0]?.acceptedAt;
    return Object.freeze({
      capacity: input.capacity,
      accepted,
      queued: queue.length,
      processing,
      visiblyApplied,
      discarded,
      rejected,
      retained: queue.length + processing,
      oldestQueuedAgeMs: oldest === undefined ? 0 : Math.max(0, now() - oldest),
      state,
    });
  };

  const transition = (): void => {
    try {
      input.onTransition?.(snapshot());
    } catch {
      // Observation cannot change scheduling authority.
    }
  };

  const settleIdle = (): void => {
    if (processing !== 0 || queue.length !== 0) return;
    for (const resolve of idleWaiters) resolve();
    idleWaiters.clear();
  };

  const drain = async (): Promise<void> => {
    if (draining) return;
    draining = true;
    try {
      while (state === 'open' && queue.length > 0) {
        const work = queue.shift()!;
        processing = 1;
        transition();
        try {
          const outcome = await input.process(work.value);
          if (outcome === 'visible') visiblyApplied += 1;
          else discarded += 1;
        } catch (error) {
          discarded += 1;
          state = 'failed';
          discarded += queue.length;
          queue.length = 0;
          try {
            input.onError?.(error);
          } catch {
            // Error observation cannot replace the original scheduling failure.
          }
        } finally {
          processing = 0;
          transition();
        }
      }
    } finally {
      draining = false;
      settleIdle();
    }
  };

  return Object.freeze({
    accept(value: T): 'accepted' | 'rejected' {
      if (state !== 'open' || queue.length + processing >= input.capacity) {
        rejected += 1;
        const error = new DraftWorkLaneCapacityError(input.capacity);
        try {
          input.onError?.(error);
        } catch {
          // Capacity remains authoritative even when observation fails.
        }
        transition();
        return 'rejected';
      }
      accepted += 1;
      queue.push(Object.freeze({ value, acceptedAt: now() }));
      transition();
      void drain();
      return 'accepted';
    },
    inspect: snapshot,
    whenIdle(): Promise<void> {
      if (processing === 0 && queue.length === 0) return Promise.resolve();
      return new Promise((resolve) => idleWaiters.add(resolve));
    },
    close(): void {
      if (state !== 'open') return;
      state = 'closed';
      discarded += queue.length;
      queue.length = 0;
      transition();
      settleIdle();
    },
  });
}
