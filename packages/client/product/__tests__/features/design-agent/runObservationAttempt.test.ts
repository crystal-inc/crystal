import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  runObservationAttempt,
  RunObservationTimeoutError,
} from '../../../src/features/design-agent/transport/runObservationAttempt';
afterEach(() => vi.useRealTimers());
describe('bounded observation attempts', () => {
  it('expires even when I/O ignores abort and rejects late results', async () => {
    vi.useFakeTimers();
    let child!: AbortSignal;
    let complete!: (value: string) => void;
    const promise = runObservationAttempt({
      parent: new AbortController().signal,
      timeoutMs: 5000,
      operation: (signal) => {
        child = signal;
        return new Promise<string>((resolve) => {
          complete = resolve;
        });
      },
    });
    const rejected = expect(promise).rejects.toBeInstanceOf(
      RunObservationTimeoutError,
    );
    await vi.advanceTimersByTimeAsync(5001);
    await rejected;
    expect(child.aborted).toBe(true);
    complete('late');
    expect(vi.getTimerCount()).toBe(0);
  });
  it('propagates parent cancellation and removes its listener on success', async () => {
    const parent = new AbortController();
    const remove = vi.spyOn(parent.signal, 'removeEventListener');
    expect(
      await runObservationAttempt({
        parent: parent.signal,
        timeoutMs: 10,
        operation: async () => 7,
      }),
    ).toBe(7);
    expect(remove).toHaveBeenCalled();
    const pending = runObservationAttempt({
      parent: parent.signal,
      timeoutMs: 5000,
      operation: () => new Promise<never>(() => {}),
    });
    const rejected = expect(pending).rejects.toBe('user aborted');
    parent.abort('user aborted');
    await rejected;
  });
});
