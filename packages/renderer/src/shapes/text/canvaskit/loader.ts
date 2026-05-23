import type { CanvasKit } from 'canvaskit-wasm';
// Vite asset import — emits the WASM into the build graph with a content-hashed
// filename via the `assetFileNames` rule in apps/web/vite.config.ts.
// In dev mode Vite serves the file under its package path.
import canvaskitWasmUrl from 'canvaskit-wasm/bin/canvaskit.wasm?url';

/**
 * Lazy-load CanvasKit WASM. Subsequent calls return the same instance.
 * Concurrent calls share the same in-flight promise (no double-load).
 *
 * Singleton state is module-level — process-wide, not test-isolated.
 * Tests must `vi.resetModules()` between cases.
 *
 * If init fails (network blip, OOM, etc.) the in-flight promise is cleared
 * so a subsequent call can retry.
 */

let instance: CanvasKit | null = null;
let pending: Promise<CanvasKit> | null = null;

export async function loadCanvasKit(): Promise<CanvasKit> {
  if (instance) return instance;
  if (pending) return pending;
  pending = (async () => {
    try {
      const initModule = (await import('canvaskit-wasm')).default;
      // The `file` argument from CanvasKit is the unhashed filename
      // (e.g. 'canvaskit.wasm'). We ignore it and return the hashed URL
      // that Vite emitted for the file imported above.
      const ck = await initModule({ locateFile: () => canvaskitWasmUrl });
      instance = ck;
      return ck;
    } catch (err) {
      // Clear sticky rejection so a retry can succeed.
      pending = null;
      throw err;
    }
  })();
  return pending;
}

/** Returns the loaded CanvasKit instance, or null before `loadCanvasKit()` resolves. */
export function getCanvasKit(): CanvasKit | null {
  return instance;
}
