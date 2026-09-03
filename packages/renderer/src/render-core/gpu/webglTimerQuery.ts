// packages/renderer/src/render-core/gpu/webglTimerQuery.ts
//
// The WebGL2 timer-query surface, narrowed to what the channel actually calls.
//
// It is declared structurally rather than as `WebGL2RenderingContext` for one
// reason: the disjoint case has to be TESTABLE. `GPU_DISJOINT_EXT` fires when the
// GPU is interrupted — a mode switch, a context steal, a driver reset — and it is
// not something a test can provoke on a real device, so the only way to pin the
// behaviour is to hand the channel a context that says it happened. A real
// `WebGL2RenderingContext` satisfies this interface as-is.

/** The queries the channel creates. Opaque — only identity matters. */
export type TimerQueryHandle = object;

/**
 * The subset of a WebGL2 context the timer-query channel uses.
 *
 * `getQueryParameter` and `getExtension` are `unknown`-returning here on
 * purpose: the DOM lib types them `any`, and an `any` crossing into this module
 * would let a driver returning something unexpected flow into arithmetic
 * unchecked.
 */
export interface TimerQueryContext {
  createQuery(): TimerQueryHandle | null;
  deleteQuery(query: TimerQueryHandle | null): void;
  beginQuery(target: number, query: TimerQueryHandle): void;
  endQuery(target: number): void;
  getQueryParameter(query: TimerQueryHandle, pname: number): unknown;
  getParameter(pname: number): unknown;
  getExtension(name: string): unknown;
  isContextLost(): boolean;
  readonly QUERY_RESULT_AVAILABLE: number;
  readonly QUERY_RESULT: number;
}

/**
 * The one extension name this channel accepts.
 *
 * The WebGL1-era `EXT_disjoint_timer_query` puts its own `beginQueryEXT` /
 * `getQueryObjectEXT` entry points on the extension object and is a different
 * protocol; accepting it here would mean two code paths for a case that does not
 * arise on the WebGL2 context this renderer creates. Where only that one exists,
 * the channel reports `extension-missing` and falls back to the bound.
 */
export const TIMER_QUERY_EXTENSION = 'EXT_disjoint_timer_query_webgl2';

/** `TIME_ELAPSED_EXT` — the query target. Spec value, used if the ext omits it. */
const TIME_ELAPSED_EXT = 0x88bf;
/** `GPU_DISJOINT_EXT` — reading it both tests AND clears the flag. */
const GPU_DISJOINT_EXT = 0x8fbb;

/** The extension's two constants, resolved against the live extension object. */
export interface TimerQueryExtension {
  readonly timeElapsed: number;
  readonly gpuDisjoint: number;
}

function readEnum(source: Record<string, unknown>, key: string): number | null {
  const value = source[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * Resolve the timer-query extension on `gl`, or `null` when the browser does not
 * expose it.
 *
 * The constants are read off the extension object when it carries them and fall
 * back to the spec values otherwise — an implementation that hands back an
 * extension object without its own enums still works, and one that renumbers
 * them is followed rather than second-guessed.
 */
export function resolveTimerQueryExtension(
  gl: TimerQueryContext,
): TimerQueryExtension | null {
  let raw: unknown;
  try {
    raw = gl.getExtension(TIMER_QUERY_EXTENSION);
  } catch {
    return null;
  }
  if (raw === null || typeof raw !== 'object') return null;
  const source = raw as Record<string, unknown>;
  return Object.freeze({
    timeElapsed: readEnum(source, 'TIME_ELAPSED_EXT') ?? TIME_ELAPSED_EXT,
    gpuDisjoint: readEnum(source, 'GPU_DISJOINT_EXT') ?? GPU_DISJOINT_EXT,
  });
}

/**
 * Has a GPU disjoint happened since the last call?
 *
 * Reading `GPU_DISJOINT_EXT` CLEARS it, so this must be called from exactly one
 * place per frame — every caller that reads it consumes the event for everyone
 * else. The channel owns that single read.
 */
export function consumeDisjoint(
  gl: TimerQueryContext,
  ext: TimerQueryExtension,
): boolean {
  try {
    // GLboolean is a JS boolean by spec; `1` is accepted because a hand-written
    // or polyfilled context is a likelier source of this value than a browser.
    const flag = gl.getParameter(ext.gpuDisjoint);
    return flag === true || flag === 1;
  } catch {
    // A context that cannot answer is a context whose results are not
    // trustworthy; treat it as disjoint so the in-flight queries are dropped.
    return true;
  }
}
