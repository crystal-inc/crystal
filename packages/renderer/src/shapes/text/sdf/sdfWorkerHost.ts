import type { SdfGenRequest, SdfGenResponse, WorkerToHost } from './workerMessages';

/**
 * Thrown when a caller awaits a worker host's promise (handshake or
 * in-flight generate) and the host is destroyed before the promise
 * settles. Identified by name so callers can branch on cleanup vs
 * genuine worker failures.
 */
export class SdfWorkerHostDestroyedError extends Error {
  override readonly name = 'SdfWorkerHostDestroyedError';
  constructor(message = 'SDF worker host destroyed') {
    super(message);
  }
}

/**
 * Thrown to in-flight + subsequent `generate` calls when the underlying worker
 * thread crashes (uncaught throw, WASM abort / OOM in `Memory.grow`). The crash
 * fires `error` but posts NO reply, so without this the awaiting bake hangs
 * forever and the upstream coalescers pin that font's slot to a dead promise.
 * Distinct from the destroy error so callers can tell a crash from an
 * intentional teardown.
 */
export class SdfWorkerCrashedError extends Error {
  override readonly name = 'SdfWorkerCrashedError';
  constructor(message?: string) {
    super(message ? `SDF worker crashed: ${message}` : 'SDF worker crashed');
  }
}

export interface GenerateInput {
  /**
   * Stable content key for the font binary (the registry's SHA-256 hash).
   * Threaded into the worker so it can cache the loaded font handles per
   * key and skip re-parsing the same font on consecutive bakes.
   */
  fontKey: string;
  fontBuffer: ArrayBuffer;
  glyphIds: readonly number[];
  /**
   * Codepoints parallel to `glyphIds` — the msdfgen-wasm worker bakes by
   * Unicode codepoint, not font-specific glyph IDs. Callers capture the
   * originating codepoint alongside the glyph id (e.g. via
   * `shapeCodepointsToGlyphs`) so the worker can populate the BitmapFont's
   * char-indexed lookup table.
   */
  codepoints: readonly number[];
  axes: Readonly<Record<string, number>>;
  sdfSize: number;
  pxRange: number;
}

export interface SdfWorkerHost {
  /**
   * Send the msdfgen WASM binary to the worker. Awaits the worker's
   * `worker-ready` signal before posting (otherwise the message can race
   * worker module load and be silently dropped); resolves when the worker
   * has stored the bytes (acked via `init-wasm-ack`).
   *
   * Idempotent — repeated calls share the same in-flight handshake and
   * return the same resolved Promise after the first ack.
   */
  initWasm(bytes: ArrayBuffer): Promise<void>;
  /**
   * Queue a bake request. Awaits `initWasm` completion before posting to
   * the worker, so callers can `generate(...)` immediately after host
   * construction without worrying about the boot order.
   */
  generate(input: GenerateInput): Promise<SdfGenResponse>;
  /** Tear down the worker. In-flight generates reject. */
  destroy(): void;
}

interface PendingRequest {
  resolve(response: SdfGenResponse): void;
  reject(err: Error): void;
}

/**
 * Wraps a Web Worker exposing the typed SDF gen protocol. Drives the boot
 * handshake (`worker-ready` → `init-wasm` → `init-wasm-ack`), tracks
 * in-flight `generate` requests by requestId so callers can run multiple
 * parallel bakes.
 *
 * Boot handshake is internal — callers only see `initWasm(bytes)` and
 * `generate(input)`. The host caller (e.g. apps/web's sdfPrewarmHost) is
 * responsible for fetching the WASM binary; this wrapper stays
 * environment-agnostic so node tests can drive a fake worker without a
 * real WASM blob.
 */
export function createSdfWorkerHost(worker: Worker): SdfWorkerHost {
  let nextRequestId = 1;
  const pending = new Map<number, PendingRequest>();
  let destroyed = false;
  let crashed = false;

  // Handshake gates. `workerReady` resolves on the `worker-ready` post
  // from the worker; `wasmReady` resolves on `init-wasm-ack`. `generate`
  // awaits `wasmReady` so callers can queue requests freely without
  // sequencing on the boot.
  //
  // The matching reject refs are stashed so `destroy()` can unblock any
  // caller that's currently awaiting a handshake — without this, a
  // destroy fired BEFORE `worker-ready` would leave `initWasm()`/`generate
  // ()` hanging on a never-settling promise (the worker is gone, so no
  // ack will ever land).
  let workerReadyResolve!: () => void;
  let workerReadyReject!: (err: Error) => void;
  let workerReadySettled = false;
  const workerReady = new Promise<void>((res, rej) => {
    workerReadyResolve = () => {
      workerReadySettled = true;
      res();
    };
    workerReadyReject = (err) => {
      if (workerReadySettled) return;
      workerReadySettled = true;
      rej(err);
    };
  });
  // Swallow the unhandled-rejection telemetry — `workerReady` is consumed
  // internally by `initWasm`. Without this, jsdom/node logs a noisy
  // UnhandledPromiseRejection when destroy() rejects the handshake before
  // any caller awaits it (the typical "destroy before any work happens"
  // teardown path).
  workerReady.catch(() => {});

  let wasmReadyResolve!: () => void;
  let wasmReadyReject!: (err: Error) => void;
  let wasmReadySettled = false;
  const wasmReady = new Promise<void>((res, rej) => {
    wasmReadyResolve = () => {
      wasmReadySettled = true;
      res();
    };
    wasmReadyReject = (err) => {
      if (wasmReadySettled) return;
      wasmReadySettled = true;
      rej(err);
    };
  });
  wasmReady.catch(() => {});

  let initWasmCalled = false;

  worker.onmessage = (ev: MessageEvent<WorkerToHost>) => {
    const msg = ev.data;
    if (msg.type === 'worker-ready') {
      workerReadyResolve();
      return;
    }
    if (msg.type === 'init-wasm-ack') {
      wasmReadyResolve();
      return;
    }
    // Generate response / error — correlate by requestId.
    const p = pending.get(msg.requestId);
    if (!p) return;
    pending.delete(msg.requestId);
    if (msg.type === 'error') {
      p.reject(new Error(`SDF worker: ${msg.message}`));
    } else {
      p.resolve(msg);
    }
  };

  // A worker thread crash (uncaught throw, WASM abort / OOM) fires `error` but
  // posts no reply — so an in-flight `generate` would hang forever and the
  // upstream coalescers would pin the font's slot to a dead promise. Reject
  // everything in flight (and, via the `crashed` flag, every future call) so the
  // caller's catch fires and can fall back / retry on a fresh host.
  worker.onerror = (ev: ErrorEvent) => {
    if (destroyed || crashed) return;
    crashed = true;
    const err = new SdfWorkerCrashedError(
      typeof ev?.message === 'string' ? ev.message : undefined,
    );
    workerReadyReject(err);
    wasmReadyReject(err);
    for (const p of pending.values()) p.reject(err);
    pending.clear();
  };

  return {
    async initWasm(bytes: ArrayBuffer): Promise<void> {
      if (destroyed) throw new SdfWorkerHostDestroyedError();
      if (initWasmCalled) {
        // Idempotent — subsequent callers share the same in-flight handshake.
        return wasmReady;
      }
      initWasmCalled = true;
      await workerReady;
      worker.postMessage({ type: 'init-wasm', bytes }, [bytes]);
      return wasmReady;
    },
    async generate(input) {
      // Hold every generate until the WASM is provably loaded inside the
      // worker. Callers don't need to sequence on `initWasm()` themselves.
      await wasmReady;
      if (destroyed) throw new SdfWorkerHostDestroyedError();
      // A crash after wasmReady already resolved leaves `await wasmReady`
      // passing — guard so a post-crash generate rejects instead of posting to
      // a dead worker and hanging on a reply that never comes.
      if (crashed) throw new SdfWorkerCrashedError();
      const result = new Promise<SdfGenResponse>((resolve, reject) => {
        if (destroyed) {
          reject(new SdfWorkerHostDestroyedError());
          return;
        }
        const requestId = nextRequestId++;
        pending.set(requestId, { resolve, reject });
        const req: SdfGenRequest = {
          type: 'generate',
          requestId,
          fontKey: input.fontKey,
          fontBuffer: input.fontBuffer,
          glyphIds: input.glyphIds,
          codepoints: input.codepoints,
          axes: input.axes,
          sdfSize: input.sdfSize,
          pxRange: input.pxRange,
        };
        // The fontBuffer is transferred — caller relinquishes ownership.
        worker.postMessage(req, [input.fontBuffer]);
      });
      return result;
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      // Detach the message handler BEFORE terminate so any in-flight
      // reply that races the terminate doesn't fall through to the pending
      // map (which we're about to clear) and resolve a request the caller
      // has already been told failed.
      worker.onmessage = null;
      worker.terminate();
      // Unblock any handshake awaiters first — without this, a destroy
      // fired before worker-ready lands leaves initWasm() / generate()
      // hanging on a never-settling promise.
      workerReadyReject(new SdfWorkerHostDestroyedError());
      wasmReadyReject(new SdfWorkerHostDestroyedError());
      for (const p of pending.values()) p.reject(new SdfWorkerHostDestroyedError());
      pending.clear();
    },
  };
}
