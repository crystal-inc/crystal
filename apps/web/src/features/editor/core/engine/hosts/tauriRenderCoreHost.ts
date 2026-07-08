/**
 * TEMPORARY STUB (landed by the mount-chain task so `mountNative` has a factory
 * to import). The real IPC transport implementation lands in the next task and
 * REPLACES this whole file. Until then the factory throws, so the native mount
 * chain immediately falls back to the WASM render-core — the correct behavior.
 */
import type { RenderCoreHandle as RenderCoreHost } from '@repo/renderer';

export type TauriInvoke = (cmd: string, args?: unknown) => Promise<unknown>;

export interface TauriHostOptions {
  /** Injectable for tests; defaults to `window.__TAURI__.core.invoke`. */
  invoke?: TauriInvoke;
  /** Called once when the host latches dead (IPC hard-failed) — the mount chain
   *  uses it to fall back to the WASM backend mid-session. */
  onHostDead?: (reason: string) => void;
}

/** Phase-3 geometry method, exposed on the concrete host beyond `RenderCoreHost`. */
export interface TauriRenderCoreHostExtras {
  /** Push the webview canvas rect (CSS px + dpr) so the native Metal layer aligns. */
  setCanvasRect(x: number, y: number, w: number, h: number, dpr: number): void;
}

export function createTauriRenderCoreHost(
  opts?: TauriHostOptions,
): RenderCoreHost & TauriRenderCoreHostExtras {
  void opts;
  throw new Error('TauriRenderCoreHost not implemented');
}
