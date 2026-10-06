import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppUsageEvent } from '@repo/api-contracts';
import { createUsageQueue } from '../../../src/features/app-usage/core/usageQueue';
const event: AppUsageEvent = {
  eventId: 'a',
  visitId: 'v',
  kind: 'opened',
  occurredAt: '2026-10-01T12:00:00Z',
  surface: 'account',
  foregroundMsDelta: 0,
  activeMsDelta: 0,
};
afterEach(() => vi.useRealTimers());
describe('bounded usage delivery', () => {
  it('retains identical IDs on uncertain delivery and never overlaps requests', async () => {
    vi.useFakeTimers();
    let rejectFirst: (error: unknown) => void = () => {};
    const batches: AppUsageEvent[][] = [];
    const send = vi.fn((events: AppUsageEvent[]) => {
      batches.push(events);
      if (batches.length === 1)
        return new Promise<{ accepted: number }>((_, reject) => {
          rejectFirst = reject;
        });
      return Promise.resolve({ accepted: events.length });
    });
    const q = createUsageQueue({
      send,
      schedule: (fn, ms) => setTimeout(fn, ms),
      cancel: clearTimeout,
    });
    q.push(event);
    q.push({ ...event, eventId: 'b', kind: 'closed' });
    expect(send).toHaveBeenCalledTimes(1);
    rejectFirst(new Error('reply lost'));
    await vi.advanceTimersByTimeAsync(1000);
    expect(batches[1]).toEqual([
      event,
      { ...event, eventId: 'b', kind: 'closed' },
    ]);
    q.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });
  it('discards queued work on account teardown and never sends again after an in-flight reply', async () => {
    vi.useFakeTimers();
    let finish: (value: { accepted: number }) => void = () => {};
    const send = vi.fn(
      () =>
        new Promise<{ accepted: number }>((resolve) => {
          finish = resolve;
        }),
    );
    const q = createUsageQueue({
      send,
      schedule: (fn, ms) => setTimeout(fn, ms),
      cancel: clearTimeout,
    });
    q.push(event);
    q.push({ ...event, kind: 'closed', eventId: 'close' });
    q.dispose();
    finish({ accepted: 1 });
    await vi.advanceTimersByTimeAsync(120000);
    expect(send).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
    expect(q.push(event)).toBe(false);
  });
  it('stops at authentication failures and disposal leaves no retry timer', async () => {
    vi.useFakeTimers();
    const send = vi.fn().mockRejectedValue({ status: 401 });
    const q = createUsageQueue({
      send,
      schedule: (fn, ms) => setTimeout(fn, ms),
      cancel: clearTimeout,
    });
    q.push(event);
    await vi.advanceTimersByTimeAsync(60000);
    expect(send).toHaveBeenCalledTimes(1);
    expect(q.push(event)).toBe(false);
    q.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });
  it('bounds memory and sends batches no larger than twenty', async () => {
    vi.useFakeTimers();
    let finish: (value: { accepted: number }) => void = () => {};
    const batches: AppUsageEvent[][] = [];
    const send = vi.fn((events: AppUsageEvent[]) => {
      batches.push(events);
      if (batches.length === 1)
        return new Promise<{ accepted: number }>((resolve) => {
          finish = resolve;
        });
      return Promise.resolve({ accepted: events.length });
    });
    const q = createUsageQueue({
      send,
      schedule: (fn, ms) => setTimeout(fn, ms),
      cancel: clearTimeout,
    });
    for (let i = 0; i < 100; i++)
      expect(q.push({ ...event, eventId: String(i) })).toBe(true);
    expect(q.push(event)).toBe(false);
    finish({ accepted: 1 });
    await vi.advanceTimersByTimeAsync(0);
    expect(batches.flat()).toHaveLength(100);
    expect(batches.every((batch) => batch.length <= 20)).toBe(true);
    q.dispose();
  });
});
