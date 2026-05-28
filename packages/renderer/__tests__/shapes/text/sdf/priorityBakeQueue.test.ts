import { describe, it, expect } from 'vitest';
import { createPriorityBakeQueue } from '../../../../src/shapes/text/sdf/priorityBakeQueue';

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

describe('createPriorityBakeQueue', () => {
  it('runs a single foreground job to completion', async () => {
    const q = createPriorityBakeQueue();
    let ran = false;
    await q.enqueueForeground(async () => {
      ran = true;
    });
    expect(ran).toBe(true);
  });

  it('runs a single background job to completion', async () => {
    const q = createPriorityBakeQueue();
    let ran = false;
    await q.enqueueBackground(async () => {
      ran = true;
    });
    expect(ran).toBe(true);
  });

  it('foreground job runs before queued background jobs (one already in-flight)', async () => {
    const q = createPriorityBakeQueue();
    const order: string[] = [];
    // bg1 starts immediately (queue empty), takes 20ms
    void q.enqueueBackground(async () => {
      await sleep(20);
      order.push('bg1');
    });
    // foreground enqueued while bg1 is in flight → runs after bg1 finishes
    // (we don't preempt in flight) but BEFORE bg2 which is enqueued after fg
    void q.enqueueForeground(async () => {
      order.push('fg');
    });
    // bg2 enqueued after fg → should run last
    void q.enqueueBackground(async () => {
      order.push('bg2');
    });
    await q.drain();
    expect(order[0]).toBe('bg1');
    expect(order.indexOf('fg')).toBeLessThan(order.indexOf('bg2'));
  });

  it('drain resolves after queue empties', async () => {
    const q = createPriorityBakeQueue();
    let count = 0;
    void q.enqueueBackground(async () => {
      await sleep(5);
      count++;
    });
    void q.enqueueBackground(async () => {
      await sleep(5);
      count++;
    });
    await q.drain();
    expect(count).toBe(2);
  });

  it('drain on an empty/idle queue resolves immediately', async () => {
    const q = createPriorityBakeQueue();
    const t0 = performance.now();
    await q.drain();
    expect(performance.now() - t0).toBeLessThan(50);
  });

  it('rejection in foreground work propagates to caller', async () => {
    const q = createPriorityBakeQueue();
    const p = q.enqueueForeground(async () => {
      throw new Error('foreground boom');
    });
    await expect(p).rejects.toThrow('foreground boom');
  });

  it('rejection in background work propagates to caller', async () => {
    const q = createPriorityBakeQueue();
    const p = q.enqueueBackground(async () => {
      throw new Error('background boom');
    });
    await expect(p).rejects.toThrow('background boom');
  });

  it('foreground rejection does NOT stop processing of subsequent jobs', async () => {
    const q = createPriorityBakeQueue();
    let ran = false;
    void q.enqueueForeground(async () => {
      throw new Error('first boom');
    }).catch(() => {});
    void q.enqueueBackground(async () => {
      ran = true;
    });
    await q.drain();
    expect(ran).toBe(true);
  });
});
