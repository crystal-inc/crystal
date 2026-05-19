import { describe, it, expect } from 'vitest';
import { ActionQueue } from '../src/atomic/ActionQueue';

describe('ActionQueue', () => {
  it('runs tasks serially (B waits for A)', async () => {
    const queue = new ActionQueue();
    const events: string[] = [];

    const a = queue.enqueue(async () => {
      events.push('A-start');
      await new Promise((r) => setTimeout(r, 5));
      events.push('A-end');
      return 1;
    });

    const b = queue.enqueue(async () => {
      events.push('B-start');
      return 2;
    });

    await Promise.all([a, b]);
    expect(events).toEqual(['A-start', 'A-end', 'B-start']);
  });

  it('continues after a failing task', async () => {
    const queue = new ActionQueue();
    const events: string[] = [];
    const a = queue.enqueue(async () => { events.push('A'); throw new Error('boom'); });
    const b = queue.enqueue(async () => { events.push('B'); return 'ok'; });

    await expect(a).rejects.toThrow('boom');
    await expect(b).resolves.toBe('ok');
    expect(events).toEqual(['A', 'B']);
  });

  it('returns the fn return value', async () => {
    const queue = new ActionQueue();
    const result = await queue.enqueue(() => 42);
    expect(result).toBe(42);
  });

  it('awaits sync fn just like async fn', async () => {
    const queue = new ActionQueue();
    const calls: string[] = [];
    const a = queue.enqueue(() => { calls.push('sync-a'); return 'sa'; });
    const b = queue.enqueue(async () => { calls.push('async-b'); return 'ab'; });
    await Promise.all([a, b]);
    expect(calls).toEqual(['sync-a', 'async-b']);
  });
});
