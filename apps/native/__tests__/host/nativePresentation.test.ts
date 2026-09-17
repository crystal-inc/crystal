import { describe, expect, it, vi } from 'vitest';
import {
  createTauriRenderCoreHost,
  type TauriInvoke,
} from '../../src/host/tauriRenderCoreHost';
import { inertTextMeasurement } from './_inertTextMeasurement';

const createHost = (invoke: TauriInvoke) =>
  createTauriRenderCoreHost({
    invoke,
    textMeasurement: inertTextMeasurement(),
  });

const snapshot = (presented: string | null, hostInstance = '10') => ({
  hostInstance,
  sceneGeneration: '7',
  presentedSceneGeneration: presented,
});

describe('native presented scene receipt', () => {
  it('does not accept frame application before actual presentation', async () => {
    let presented: string | null = null;
    const invoke = vi.fn(async (command: string) =>
      command === 'read_presentation_state' ? snapshot(presented) : 0,
    ) as TauriInvoke;
    const host = createHost(invoke);
    host.setBackground(0, 0, 0);
    host.render(0, 16);
    let done = false;
    const pending = host.awaitPresentedScene!(
      new AbortController().signal,
    ).then((value) => {
      done = true;
      return value;
    });
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(done).toBe(false);
    presented = '7';
    expect(await pending).toEqual({ hostInstance: '10', sceneGeneration: '7' });
    host.teardown();
  });
  it('rejects a host replacement and malformed or impossible receipts', async () => {
    for (const next of [
      snapshot('7', '11'),
      { ...snapshot('8'), sceneGeneration: '7' },
      { ...snapshot('7'), hostInstance: '' },
    ]) {
      let calls = 0;
      const invoke = vi.fn(async () =>
        ++calls === 1 ? snapshot(null) : next,
      ) as TauriInvoke;
      const host = createHost(invoke);
      expect(
        await host.awaitPresentedScene!(new AbortController().signal),
      ).toBeNull();
      host.teardown();
    }
  });
  it('aborts a pending observation and cannot reuse completion after teardown', async () => {
    let resolve!: (value: unknown) => void;
    const invoke = vi.fn(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    ) as TauriInvoke;
    const host = createHost(invoke);
    const abort = new AbortController();
    const pending = host.awaitPresentedScene!(abort.signal);
    abort.abort();
    expect(await pending).toBeNull();
    host.teardown();
    resolve(snapshot('7'));
    expect(
      await host.awaitPresentedScene!(new AbortController().signal),
    ).toBeNull();
  });
});
