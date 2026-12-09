import type {
  NotifyButton,
  NotifyHandle,
  PluginNotify,
} from '../session/types';

/**
 * The R5 NOTIFY capability (layer D, neutral). Wraps a host-injected
 * {@link NotifyPort} (R5b implements it over the ui-kit Toaster) into the
 * plugin-facing {@link PluginNotify} the figma / penpot session façades read off
 * `runtime.notify`.
 *
 * NEUTRAL by construction — no `@repo/*` import. The only work here is a boundary
 * RENAME: figma's `timeout` (the plugin-facing NotifyOptions field) is handed to
 * the port as `timeoutMs` (the host toast speaks milliseconds explicitly), so the
 * two vocabularies can't silently drift.
 */

/** The options the host toast receives (the ms-explicit mirror of {@link import('../session/types').NotifyOptions}). */
export interface NotifyPortOptions {
  /** Auto-dismiss delay in milliseconds (figma's `timeout`). */
  timeoutMs?: number;
  error?: boolean;
  /** An action button (figma). The penpot façade never populates this → buttonless degrade. */
  button?: NotifyButton;
}

/** The host port a toast implementation satisfies (R5b). `show` returns a cancel handle. */
export interface NotifyPort {
  show(message: string, opts?: NotifyPortOptions): NotifyHandle;
}

/** Build the neutral {@link PluginNotify} over a {@link NotifyPort}. */
export function createNotify(port: NotifyPort): PluginNotify {
  return {
    show(message, opts) {
      return port.show(message, {
        timeoutMs: opts?.timeout,
        error: opts?.error,
        button: opts?.button,
      });
    },
  };
}
