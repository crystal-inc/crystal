import { expect, it, vi } from 'vitest';
import { subscribeResumeSignals } from '@/shared/sync/resumeSignals';

it('shares recovery hints without retaining a released owner', () => {
  const listener = vi.fn();
  const stop = subscribeResumeSignals(listener, {
    window,
    document,
    signals: ['online', 'offline'],
  });
  window.dispatchEvent(new Event('online'));
  window.dispatchEvent(new Event('offline'));
  expect(listener.mock.calls.map(([signal]) => signal)).toEqual([
    'online',
    'offline',
  ]);
  stop();
  window.dispatchEvent(new Event('online'));
  expect(listener).toHaveBeenCalledTimes(2);
});
