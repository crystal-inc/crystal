import { describe, it, expect } from 'vitest';
import { PriorityBakeQueue } from '../../../../src/shapes/text/sdf/priorityBakeQueue';

describe('PriorityBakeQueue', () => {
  it('processes items in priority order (0 before 1 before 2)', async () => {
    const processed: string[] = [];
    let resolveGate!: () => void;
    const gate = new Promise<void>((r) => {
      resolveGate = r;
    });
    const queue = new PriorityBakeQueue<string>(async (item) => {
      // Block on the first item ('gate') so we can fill all priority
      // queues before the drain loop starts dequeuing in priority order.
      if (item === 'gate') await gate;
      processed.push(item);
    });
    // Seed the queue with a blocking item so subsequent enqueues all
    // land while the drainer is suspended on `await this.process(item)`.
    // After we release the gate, the drainer continues and processes
    // the remaining items in priority order regardless of insertion order.
    queue.enqueue('gate', 0);
    queue.enqueue('c', 2);
    queue.enqueue('b', 1);
    queue.enqueue('a', 0);
    resolveGate();
    await queue.drain();
    expect(processed).toEqual(['gate', 'a', 'b', 'c']);
  });

  it('priorityEnqueue jumps ahead of all priority queues mid-drain', async () => {
    const processed: string[] = [];
    let resolveFirst!: () => void;
    const firstGate = new Promise<void>((r) => {
      resolveFirst = r;
    });
    const queue = new PriorityBakeQueue<string>(async (item) => {
      // Block on the first item so we can enqueue interrupts before it
      // finishes — exercises the "jump ahead" behaviour.
      if (item === 'first') await firstGate;
      processed.push(item);
    });
    queue.enqueue('first', 0);
    queue.enqueue('p0-second', 0);
    queue.enqueue('p1-second', 1);
    // Now inject an interrupt — should be picked next, BEFORE the
    // remaining priority-0 / priority-1 items.
    queue.priorityEnqueue('interrupt');
    resolveFirst();
    await queue.drain();
    expect(processed).toEqual(['first', 'interrupt', 'p0-second', 'p1-second']);
  });

  it('FIFO within the same priority level', async () => {
    const processed: string[] = [];
    const queue = new PriorityBakeQueue<string>(async (item) => {
      processed.push(item);
    });
    queue.enqueue('a', 1);
    queue.enqueue('b', 1);
    queue.enqueue('c', 1);
    await queue.drain();
    expect(processed).toEqual(['a', 'b', 'c']);
  });

  it('drain() returns immediately when nothing to process', async () => {
    const queue = new PriorityBakeQueue<string>(async () => {});
    await expect(queue.drain()).resolves.toBeUndefined();
  });

  it('concurrent drain() callers share the same in-flight promise', async () => {
    const processed: string[] = [];
    let resolveItem!: () => void;
    const gate = new Promise<void>((r) => {
      resolveItem = r;
    });
    const queue = new PriorityBakeQueue<string>(async (item) => {
      await gate;
      processed.push(item);
    });
    queue.enqueue('a', 0);
    const d1 = queue.drain();
    const d2 = queue.drain();
    expect(d1).toBe(d2);
    resolveItem();
    await Promise.all([d1, d2]);
    expect(processed).toEqual(['a']);
  });
});
