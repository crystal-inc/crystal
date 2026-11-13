/**
 * Frame replies landing out of order. The host's own invoke queue settles
 * frame commits in order today, so the queue is replaced here by one that
 * dispatches every command at once: the host must still answer pointer
 * liveness from the NEWEST frame, not from whichever reply resolved last.
 */
import { describe, it, expect, vi } from 'vitest';
import {
  createTauriRenderCoreHost,
  type TauriInvoke,
} from '../../src/host/tauriRenderCoreHost';
import { inertTextMeasurement } from './_inertTextMeasurement';

vi.mock(
  '../../src/host/render-core/NativeInvokeQueue',
  async (importOriginal) => {
    const original =
      await importOriginal<
        typeof import('../../src/host/render-core/NativeInvokeQueue')
      >();
    class ConcurrentInvokeQueue {
      constructor(
        private readonly invokeHost: (
          cmd: string,
          args?: unknown,
        ) => Promise<unknown>,
      ) {}
      invoke(command: string, args?: unknown): Promise<unknown> {
        return this.invokeHost(command, args);
      }
      close(): void {}
    }
    return { ...original, NativeInvokeQueue: ConcurrentInvokeQueue };
  },
);

const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

/** A status-only frame reply carrying the pointer-live flag. */
function pointerReply(live: boolean): Uint8Array {
  const out = new Uint8Array(52);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x3150464e, true);
  view.setUint16(4, 1, true);
  view.setUint8(6, 0);
  view.setUint8(7, live ? 1 : 0);
  return out;
}

describe('createTauriRenderCoreHost — out-of-order frame replies', () => {
  it('takes pointer liveness from the newest frame, whichever reply lands last', async () => {
    const pending: Array<(live: boolean) => void> = [];
    const invoke = vi
      .fn<TauriInvoke>()
      .mockImplementation((cmd) =>
        cmd === 'frame_commit'
          ? new Promise((resolve) =>
              pending.push((live) => resolve(pointerReply(live))),
            )
          : Promise.resolve(0),
      );
    const host = createTauriRenderCoreHost({
      invoke,
      textMeasurement: inertTextMeasurement(),
    });
    host.setProgramPointer?.(1, 1, 1);
    host.render(0, 16);
    host.setProgramPointer?.(2, 2, 1);
    host.render(0, 16);
    await flush();
    expect(pending).toHaveLength(2);
    // The newer frame answers first: nothing live.
    pending[1]!(false);
    await flush();
    expect(host.programPointerLive?.()).toBe(false);
    // The older frame answers last, still showing a pointer program.
    pending[0]!(true);
    await flush();
    expect(host.programPointerLive?.()).toBe(false);
    host.teardown();
  });
});
