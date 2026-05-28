import type { SdfGenRequest, SdfGenResponse, WorkerToHost } from './workerMessages';

export interface GenerateInput {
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

  // Handshake gates. `workerReady` resolves on the `worker-ready` post
  // from the worker; `wasmReady` resolves on `init-wasm-ack`. `generate`
  // awaits `wasmReady` so callers can queue requests freely without
  // sequencing on the boot.
  let workerReadyResolve!: () => void;
  const workerReady = new Promise<void>((r) => {
    workerReadyResolve = r;
  });
  let wasmReadyResolve!: () => void;
  const wasmReady = new Promise<void>((r) => {
    wasmReadyResolve = r;
  });
  let initWasmCalled = false;

  worker.onmessage = (ev: MessageEvent<WorkerToHost>) => {
    const msg = ev.data;
    if (msg.type === 'worker-ready') {
      console.log('[sdf-debug] sdfWorkerHost.recv.worker-ready');
      workerReadyResolve();
      return;
    }
    if (msg.type === 'init-wasm-ack') {
      console.log('[sdf-debug] sdfWorkerHost.recv.init-wasm-ack');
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

  return {
    async initWasm(bytes: ArrayBuffer): Promise<void> {
      if (initWasmCalled) {
        // Idempotent — subsequent callers share the same in-flight handshake.
        return wasmReady;
      }
      initWasmCalled = true;
      console.log('[sdf-debug] sdfWorkerHost.initWasm.await-worker-ready');
      await workerReady;
      console.log('[sdf-debug] sdfWorkerHost.initWasm.post', { byteLength: bytes.byteLength });
      worker.postMessage({ type: 'init-wasm', bytes }, [bytes]);
      return wasmReady;
    },
    async generate(input) {
      // Hold every generate until the WASM is provably loaded inside the
      // worker. Callers don't need to sequence on `initWasm()` themselves.
      await wasmReady;
      return new Promise<SdfGenResponse>((resolve, reject) => {
        const requestId = nextRequestId++;
        pending.set(requestId, { resolve, reject });
        // [sdf-debug] Probe #14 — host posts generate to worker.
        console.log('[sdf-debug] sdfWorkerHost.generate.post', {
          requestId,
          glyphCount: input.glyphIds.length,
          codepoints: Array.from(input.codepoints),
        });
        const req: SdfGenRequest = {
          type: 'generate',
          requestId,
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
    },
    destroy() {
      worker.terminate();
      for (const p of pending.values()) p.reject(new Error('SDF worker destroyed'));
      pending.clear();
    },
  };
}
