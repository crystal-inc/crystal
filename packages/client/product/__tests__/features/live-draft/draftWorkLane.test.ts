import { describe, expect, it, vi } from 'vitest';
import {
  createDraftWorkLane,
  DraftWorkLaneCapacityError,
} from '@/features/live-draft/draftWorkLane';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

describe('draft work lane', () => {
  it('bounds retained work without dropping or reordering accepted values', async () => {
    const first = deferred<'visible'>();
    const processed: number[] = [];
    const errors: unknown[] = [];
    let now = 10;
    const lane = createDraftWorkLane<number>({
      capacity: 3,
      now: () => now,
      process: async (value) => {
        processed.push(value);
        if (value === 1) return first.promise;
        return 'visible';
      },
      onError: (error) => errors.push(error),
    });

    expect(lane.accept(1)).toBe('accepted');
    expect(lane.accept(2)).toBe('accepted');
    now = 25;
    expect(lane.accept(3)).toBe('accepted');
    expect(lane.accept(4)).toBe('rejected');
    expect(errors[0]).toBeInstanceOf(DraftWorkLaneCapacityError);
    expect(lane.inspect()).toEqual({
      capacity: 3,
      accepted: 3,
      queued: 2,
      processing: 1,
      visiblyApplied: 0,
      discarded: 0,
      rejected: 1,
      retained: 3,
      oldestQueuedAgeMs: 15,
      state: 'open',
    });

    first.resolve('visible');
    await lane.whenIdle();

    expect(processed).toEqual([1, 2, 3]);
    expect(lane.inspect()).toMatchObject({
      accepted: 3,
      queued: 0,
      processing: 0,
      visiblyApplied: 3,
      retained: 0,
      state: 'open',
    });
  });

  it('releases queued values on close and classifies in-flight stale work as discarded', async () => {
    const pending = deferred<'discarded'>();
    const lane = createDraftWorkLane<number>({
      capacity: 3,
      process: vi.fn(
        (value): Promise<'visible' | 'discarded'> =>
          value === 1 ? pending.promise : Promise.resolve('visible'),
      ),
    });

    lane.accept(1);
    lane.accept(2);
    lane.accept(3);
    lane.close();
    expect(lane.inspect()).toMatchObject({
      queued: 0,
      retained: 1,
      state: 'closed',
    });

    pending.resolve('discarded');
    await lane.whenIdle();
    expect(lane.inspect()).toMatchObject({
      processing: 0,
      visiblyApplied: 0,
      discarded: 3,
      retained: 0,
      state: 'closed',
    });
  });

  it('observes the full wait of a lone dequeued item', async () => {
    const first = deferred<'visible'>();
    const transitions: unknown[] = [];
    let now = 0;
    const lane = createDraftWorkLane<number>({
      capacity: 2,
      now: () => now,
      process: (value) =>
        value === 1 ? first.promise : Promise.resolve('visible'),
      onTransition: (state) => transitions.push(state),
    });

    lane.accept(1);
    lane.accept(2);
    now = 10_000;
    first.resolve('visible');
    await lane.whenIdle();

    expect(transitions).toContainEqual(
      expect.objectContaining({
        queued: 1,
        processing: 0,
        oldestQueuedAgeMs: 10_000,
      }),
    );
  });
});
