import type { SdfGenRequest, SdfGenResponse, WorkerToHost } from './workerMessages';

export interface GenerateInput {
  fontBuffer: ArrayBuffer;
  glyphIds: readonly number[];
  /**
   * Codepoints parallel to `glyphIds` — required by the msdfgen-wasm
   * worker (Phase 4) since it bakes by Unicode codepoint, not font-specific
   * glyph IDs. Callers that previously only tracked glyph IDs must capture
   * the originating codepoint alongside (e.g. via `shapeCodepointsToGlyphs`).
   */
  codepoints: readonly number[];
  axes: Readonly<Record<string, number>>;
  sdfSize: number;
  pxRange: number;
}

export interface SdfWorkerHost {
  generate(input: GenerateInput): Promise<SdfGenResponse>;
  destroy(): void;
}

interface PendingRequest {
  resolve(response: SdfGenResponse): void;
  reject(err: Error): void;
}

/**
 * Wraps a Web Worker exposing the typed SDF gen protocol. Tracks in-flight
 * requests by requestId so callers can run multiple parallel generates.
 *
 * Phase 4 note: the worker now requires a one-shot `init-wasm` message
 * carrying the msdfgen WASM binary BEFORE the first `generate`. The host
 * caller (e.g. apps/web's sdfPrewarmHost) is responsible for fetching the
 * WASM and posting that message — this wrapper deliberately stays
 * environment-agnostic so node tests can drive a fake worker without a
 * real WASM blob.
 */
export function createSdfWorkerHost(worker: Worker): SdfWorkerHost {
  let nextRequestId = 1;
  const pending = new Map<number, PendingRequest>();

  worker.onmessage = (ev: MessageEvent<WorkerToHost>) => {
    const msg = ev.data;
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
    generate(input) {
      return new Promise<SdfGenResponse>((resolve, reject) => {
        const requestId = nextRequestId++;
        pending.set(requestId, { resolve, reject });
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
