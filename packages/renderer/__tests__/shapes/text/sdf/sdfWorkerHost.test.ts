import { describe, it, expect, vi } from 'vitest';

/**
 * Fake worker that mirrors the real boot handshake:
 *   - On `onmessage` first being assigned, schedules a `worker-ready` post.
 *   - On receiving `init-wasm`, posts `init-wasm-ack`.
 *   - On receiving `generate`, posts a fabricated `generated` response.
 *
 * Without these acks the host's `generate()` (which awaits `wasmReady`)
 * hangs forever. Tests drive the handshake explicitly by calling
 * `host.initWasm(...)` before `host.generate(...)`.
 */
class FakeWorker {
  postedMessages: { msg: unknown; transfer?: Transferable[] }[] = [];

  private _onmessage: ((ev: MessageEvent) => void) | null = null;
  get onmessage(): ((ev: MessageEvent) => void) | null {
    return this._onmessage;
  }
  set onmessage(handler: ((ev: MessageEvent) => void) | null) {
    this._onmessage = handler;
    if (handler) {
      // Mirror the real worker: announce readiness once the host has wired
      // its handler. queueMicrotask matches the production worker's flow.
      queueMicrotask(() => handler.call(this, new MessageEvent('message', { data: { type: 'worker-ready' } })));
    }
  }

  postMessage(msg: any, transfer?: Transferable[]): void {
    this.postedMessages.push({ msg, transfer });
    queueMicrotask(() => {
      if (msg.type === 'init-wasm') {
        this._onmessage?.(new MessageEvent('message', { data: { type: 'init-wasm-ack' } }));
        return;
      }
      if (msg.type === 'generate') {
        const response = {
          type: 'generated',
          requestId: msg.requestId,
          glyphIds: msg.glyphIds,
          offsets: new Uint32Array(msg.glyphIds.length),
          sdfBitmaps: new ArrayBuffer(64 * 64 * 3 * msg.glyphIds.length),
          metrics: msg.glyphIds.map((id: number) => ({ glyphId: id, width: 64, height: 64, xOffset: 0, yOffset: 0, xAdvance: 32 })),
        };
        this._onmessage?.(new MessageEvent('message', { data: response }));
      }
    });
  }
  terminate(): void {}
}

import { createSdfWorkerHost, SdfWorkerHostDestroyedError, SdfWorkerCrashedError } from '../../../../src/shapes/text/sdf/sdfWorkerHost';

describe('createSdfWorkerHost', () => {
  it('roundtrips a request → response with the same requestId', async () => {
    const fakeWorker = new FakeWorker();
    const host = createSdfWorkerHost(fakeWorker as unknown as Worker);
    await host.initWasm(new ArrayBuffer(8));
    const fontBuffer = new ArrayBuffer(100);
    const result = await host.generate({
      fontKey: 'font-a',
      fontBuffer,
      glyphIds: [65, 66, 67],
      codepoints: [65, 66, 67],
      axes: { wght: 400 },
      sdfSize: 64,
      pxRange: 4,
    });
    expect(result.glyphIds).toEqual([65, 66, 67]);
    expect(result.metrics.length).toBe(3);
    expect(result.sdfBitmaps.byteLength).toBe(64 * 64 * 3 * 3);
  });

  it('rejects in-flight and future generate calls when the worker crashes (no hang)', async () => {
    let onmessage: ((ev: MessageEvent) => void) | null = null;
    let onerror: ((ev: { message?: string }) => void) | null = null;
    // A worker that acks the boot handshake but NEVER replies to `generate`
    // (mirrors a crash mid-bake); the host learns of it only via `onerror`.
    const worker = {
      get onmessage() { return onmessage; },
      set onmessage(h: ((ev: MessageEvent) => void) | null) {
        onmessage = h;
        if (h) queueMicrotask(() => h(new MessageEvent('message', { data: { type: 'worker-ready' } })));
      },
      get onerror() { return onerror; },
      set onerror(h: ((ev: { message?: string }) => void) | null) { onerror = h; },
      postMessage(msg: { type: string }) {
        if (msg.type === 'init-wasm') {
          queueMicrotask(() => onmessage?.(new MessageEvent('message', { data: { type: 'init-wasm-ack' } })));
        }
        // No reply to 'generate' — the worker has "crashed".
      },
      terminate() {},
    };
    const host = createSdfWorkerHost(worker as unknown as Worker);
    await host.initWasm(new ArrayBuffer(8));
    const req = {
      fontKey: 'f', fontBuffer: new ArrayBuffer(10), glyphIds: [65], codepoints: [65],
      axes: {}, sdfSize: 64, pxRange: 4,
    };
    const inFlight = host.generate(req);
    // Let generate() create its pending entry, then crash the worker.
    await Promise.resolve();
    await Promise.resolve();
    onerror?.({ message: 'wasm abort' });
    await expect(inFlight).rejects.toBeInstanceOf(SdfWorkerCrashedError);
    // A subsequent generate rejects too — never posts to the dead worker.
    await expect(
      host.generate({ ...req, fontBuffer: new ArrayBuffer(10) }),
    ).rejects.toBeInstanceOf(SdfWorkerCrashedError);
  });

  it('handles concurrent requests with separate requestIds', async () => {
    const fakeWorker = new FakeWorker();
    const host = createSdfWorkerHost(fakeWorker as unknown as Worker);
    await host.initWasm(new ArrayBuffer(8));
    const [a, b] = await Promise.all([
      host.generate({ fontKey: 'font-a', fontBuffer: new ArrayBuffer(0), glyphIds: [1], codepoints: [1], axes: {}, sdfSize: 64, pxRange: 4 }),
      host.generate({ fontKey: 'font-a', fontBuffer: new ArrayBuffer(0), glyphIds: [2], codepoints: [2], axes: {}, sdfSize: 64, pxRange: 4 }),
    ]);
    expect(a.glyphIds).toEqual([1]);
    expect(b.glyphIds).toEqual([2]);
  });

  it('rejects pending requests on destroy', async () => {
    // FakeWorker that completes the handshake but never replies to
    // `generate` — lets us prove `destroy()` rejects requests that were
    // waiting on a worker response.
    class NoReplyFakeWorker extends FakeWorker {
      postMessage(msg: any): void {
        this.postedMessages.push({ msg });
        if (msg.type === 'init-wasm') {
          queueMicrotask(() =>
            this.onmessage?.(new MessageEvent('message', { data: { type: 'init-wasm-ack' } })),
          );
        }
        // generate: drop on the floor
      }
    }
    const fakeWorker = new NoReplyFakeWorker();
    const host = createSdfWorkerHost(fakeWorker as unknown as Worker);
    await host.initWasm(new ArrayBuffer(8));
    const pending = host.generate({ fontKey: 'font-a', fontBuffer: new ArrayBuffer(0), glyphIds: [1], codepoints: [1], axes: {}, sdfSize: 64, pxRange: 4 });
    // Give the generate microtask a chance to register in `pending` before
    // we destroy — the await on wasmReady is already resolved, so the
    // postMessage runs in this microtask too.
    await Promise.resolve();
    host.destroy();
    await expect(pending).rejects.toThrow(/destroyed/i);
  });

  it('rejects in-flight generate with SdfWorkerHostDestroyedError + clears onmessage on destroy', async () => {
    // Strengthens the prior `rejects pending requests on destroy` test:
    //   - error type is the named SdfWorkerHostDestroyedError (callers can
    //     branch on cleanup vs genuine worker failures);
    //   - worker.onmessage is nulled BEFORE terminate so any racing reply
    //     can't slip into a freshly-cleared pending map.
    class NoReplyFakeWorker extends FakeWorker {
      postMessage(msg: any): void {
        this.postedMessages.push({ msg });
        if (msg.type === 'init-wasm') {
          queueMicrotask(() =>
            this.onmessage?.(new MessageEvent('message', { data: { type: 'init-wasm-ack' } })),
          );
        }
      }
    }
    const fakeWorker = new NoReplyFakeWorker();
    const host = createSdfWorkerHost(fakeWorker as unknown as Worker);
    await host.initWasm(new ArrayBuffer(8));
    const pending = host.generate({ fontKey: 'font-a', fontBuffer: new ArrayBuffer(0), glyphIds: [1], codepoints: [1], axes: {}, sdfSize: 64, pxRange: 4 });
    await Promise.resolve();
    host.destroy();
    await expect(pending).rejects.toBeInstanceOf(SdfWorkerHostDestroyedError);
    expect(fakeWorker.onmessage).toBeNull();
  });

  it('rejects handshake promises when destroy fires BEFORE worker-ready', async () => {
    // Regression guard: a destroy fired against a host whose worker has
    // not yet posted `worker-ready` (e.g. workspace torn down during the
    // boot handshake) must unblock `initWasm`/`generate` rather than
    // leaving them hanging on never-settling handshake promises.
    class NoReadyFakeWorker {
      postedMessages: { msg: unknown }[] = [];
      // Never auto-emit `worker-ready` so the handshake stays open.
      onmessage: ((ev: MessageEvent) => void) | null = null;
      postMessage(msg: any): void {
        this.postedMessages.push({ msg });
      }
      terminate(): void {}
    }
    const fakeWorker = new NoReadyFakeWorker();
    const host = createSdfWorkerHost(fakeWorker as unknown as Worker);
    // Kick off initWasm — it parks on `workerReady` because the fake
    // worker never emits the ready post.
    const initPromise = host.initWasm(new ArrayBuffer(8));
    // Also kick off a generate so we prove the wasmReady path rejects.
    const generatePromise = host.generate({ fontKey: 'font-a', fontBuffer: new ArrayBuffer(0), glyphIds: [1], codepoints: [1], axes: {}, sdfSize: 64, pxRange: 4 });
    host.destroy();
    await expect(initPromise).rejects.toBeInstanceOf(SdfWorkerHostDestroyedError);
    await expect(generatePromise).rejects.toBeInstanceOf(SdfWorkerHostDestroyedError);
  });

  it('destroy is idempotent', () => {
    const fakeWorker = new FakeWorker();
    const host = createSdfWorkerHost(fakeWorker as unknown as Worker);
    host.destroy();
    expect(() => host.destroy()).not.toThrow();
  });

  it('forwards glyphPathsSvg from worker response to caller', async () => {
    // Regression guard: the host's generate() returns the full SdfGenResponse
    // verbatim. If a future refactor flattens/transforms the response, this
    // test pins the parallel-array contract that downstream callers (the SDF
    // font store + vector-stroke path rendering) depend on.
    const expectedPaths = ['M 0 0 L 10 0 Z', 'M 5 0 L 15 0 Z'];
    class PathFakeWorker extends FakeWorker {
      postMessage(msg: any): void {
        this.postedMessages.push({ msg });
        queueMicrotask(() => {
          if (msg.type === 'init-wasm') {
            this.onmessage?.(new MessageEvent('message', { data: { type: 'init-wasm-ack' } }));
            return;
          }
          if (msg.type === 'generate') {
            const response = {
              type: 'generated',
              requestId: msg.requestId,
              glyphIds: msg.glyphIds,
              offsets: new Uint32Array(msg.glyphIds.length),
              sdfBitmaps: new ArrayBuffer(64 * 64 * 3 * msg.glyphIds.length),
              metrics: msg.glyphIds.map((id: number) => ({ glyphId: id, width: 64, height: 64, xOffset: 0, yOffset: 0, xAdvance: 32 })),
              fontMetrics: { fontSize: 64, lineHeight: 80, baseLineOffset: 16 },
              glyphPathsSvg: expectedPaths,
            };
            this.onmessage?.(new MessageEvent('message', { data: response }));
          }
        });
      }
    }
    const fakeWorker = new PathFakeWorker();
    const host = createSdfWorkerHost(fakeWorker as unknown as Worker);
    await host.initWasm(new ArrayBuffer(8));
    const result = await host.generate({
      fontKey: 'font-a',
      fontBuffer: new ArrayBuffer(100),
      glyphIds: [65, 66],
      codepoints: [65, 66],
      axes: { wght: 400 },
      sdfSize: 64,
      pxRange: 4,
    });
    expect(result.glyphPathsSvg).toEqual(expectedPaths);
    expect(result.glyphPathsSvg.length).toBe(result.glyphIds.length);
  });
});
