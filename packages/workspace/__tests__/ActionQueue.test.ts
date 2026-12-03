import { describe, it, expect } from 'vitest';
import { ActionQueue } from '../src/atomic/ActionQueue';

describe('ActionQueue', () => {
  it('runs sync and async tasks serially and returns their results', async () => {
    const queue = new ActionQueue();
    const events: string[] = [];

    const a = queue.enqueue(async () => {
      events.push('A-start');
      await new Promise((r) => setTimeout(r, 5));
      events.push('A-end');
      return 1;
    });

    const b = queue.enqueue(() => {
      events.push('B-start');
      return 2;
    });

    const c = queue.enqueue(async () => {
      events.push('C-start');
      return 3;
    });

    await expect(Promise.all([a, b, c])).resolves.toEqual([1, 2, 3]);
    expect(events).toEqual(['A-start', 'A-end', 'B-start', 'C-start']);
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
});
