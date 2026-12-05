import { describe, it, expect } from 'vitest';
import { ActionQueue } from '../src/atomic/ActionQueue';

describe('ActionQueue', () => {
  it('serializes sync and async tasks across rejection and returns each result', async () => {
    const queue = new ActionQueue();
    const events: string[] = [];
    let started!: () => void;
    const firstStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const error = new Error('boom');

    const first = queue.enqueue(async () => {
      events.push('async-start');
      started();
      await pending;
      events.push('async-end');
      return 1;
    });
    const sync = queue.enqueue(() => {
      events.push('sync');
      return 2;
    });
    const failed = queue.enqueue(async () => {
      events.push('fail');
      throw error;
    });
    const last = queue.enqueue(async () => {
      events.push('after-failure');
      return 3;
    });
    const results = Promise.allSettled([first, sync, failed, last]);

    await firstStarted;
    const beforeRelease = [...events];
    release();
    expect(beforeRelease).toEqual(['async-start']);
    expect(await results).toEqual([
      { status: 'fulfilled', value: 1 },
      { status: 'fulfilled', value: 2 },
      { status: 'rejected', reason: error },
      { status: 'fulfilled', value: 3 },
    ]);
    expect(events).toEqual([
      'async-start',
      'async-end',
      'sync',
      'fail',
      'after-failure',
    ]);
  });
});
