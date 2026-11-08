import { expect, it } from 'vitest';
import { createReconnectBackoff } from '@/shared/sync/retryBackoff';
import { parseRetryAfter } from '@/shared/sync/retryAfter';

it('preserves canvas jitter and permits a longer server delay for analytics', () => {
  const delays: number[] = [];
  const backoff = createReconnectBackoff({
    random: () => 1,
    setTimer: (_callback, delay) => {
      delays.push(delay);
      return () => {};
    },
  });
  backoff.schedule(() => {});
  backoff.schedule(() => {});
  backoff.schedule(() => {}, 600000);
  expect(delays).toEqual([250, 500, 61000]);
  expect(parseRetryAfter('300', 0)).toBe(60000);
  expect(parseRetryAfter('300', 0, 300000)).toBe(300000);
});
