import { describe, expect, it } from 'vitest';
import { raceAbort, withinMs } from '../src/capture-deadline';
import { CaptureTimeoutError } from '../src/capture-host';

describe('capture step bounds', () => {
  it('withinMs rejects a step that never settles with CAPTURE_TIMEOUT naming the step', async () => {
    const run = withinMs(new Promise(() => {}), 20, 'paint order');
    await expect(run).rejects.toBeInstanceOf(CaptureTimeoutError);
    await expect(run).rejects.toThrow(/paint order/);
  });

  it('withinMs passes a step that settles in time through unchanged', async () => {
    await expect(withinMs(Promise.resolve(7), 1_000, 'x')).resolves.toBe(7);
    await expect(
      withinMs(Promise.reject(new Error('boom')), 1_000, 'x'),
    ).rejects.toThrow('boom');
  });

  it('raceAbort rejects with the abort reason, immediately when already aborted', async () => {
    const controller = new AbortController();
    const reason = new Error('deadline');
    const pending = raceAbort(new Promise(() => {}), controller.signal);
    controller.abort(reason);
    await expect(pending).rejects.toBe(reason);
    await expect(raceAbort(Promise.resolve(1), controller.signal)).rejects.toBe(
      reason,
    );
  });
});
