import { __resetForMeasurement } from '@repo/product/editor-engine';

/**
 * Return every module-scoped singleton a measured run can observe to the state
 * a freshly loaded process would have.
 *
 * The editor is full of module-level state on purpose — there is one canvas,
 * one selection, one camera — and `bootEditor().destroy()` unwinds only what
 * `bootEditor` itself published. Everything else survives, and a vitest worker
 * runs many boots in one process, so without this the SECOND run of a scenario
 * measures an editor the FIRST run left behind.
 *
 * That is not hypothetical. Two runs of one script — boot, add a rect at a
 * fixed world position, click its centre, count the chrome — measured before
 * this function existed:
 *
 * ```
 * run 1  chromeBytes 270    (camera at the default 0, 0 @ 1.25)
 * run 2  chromeBytes   0    (camera at run 1's leftover -2400, -2400)
 * ```
 *
 * Same script, same scene, same product — and a counter that moved 270 -> 0
 * because the click landed on empty canvas. A harness whose whole claim is that
 * two runs agree byte for byte cannot leave that in place.
 *
 * Each reset is owned by the module that owns the state: this function calls
 * seams, it does not reach into anyone's internals. Adding a reset means adding
 * a `__resetForMeasurement()` to the owning module, not another line here that
 * knows someone else's shape.
 */
export function resetModuleGlobals(): void {
  // `@repo/product` — the nine Zustand stores the canvas engine can observe
  // (scene, selection, viewport, tools, theme, frameLock, activePage, editing,
  // canvasPreferences), the session-sticky creation-property memory, and the
  // state provider's module-level theme memo. One seam, because the product
  // owns which of its singletons the engine is allowed to see.
  __resetForMeasurement();

  // DELIBERATELY NOT RESET — each was measured against the counters at the
  // `RenderCoreHost` seam and shown not to move them. Resetting them anyway
  // would be stating a dependency the evidence does not support.
  //
  // - `generateId()`'s counter (`@repo/shared`). Node ids DO differ between
  //   runs ("1","2","3" then "4","5","6"), but the delta interns ids to
  //   integers, so the string never reaches the wire: seven runs at ids 1..18,
  //   plus one forced to 40-character ids, all produced deltaBytes 297.
  // - `Math.random()` jitter in `jittered-fractional-indexing`, reached via
  //   `@repo/engine`'s `FractionalIndex`. `sys:index` keys vary run to run in
  //   both content and LENGTH ("a0vHb3n", "a1zxUPoqG", "ZzCT0rz"), and
  //   deltaBytes stayed 297 across all of them — REORDER records carry interned
  //   ids, not index strings. Stubbing `Math.random` globally would be a large
  //   hammer for a quantity nothing measured depends on, and the jitter's own
  //   purpose (concurrent-insert collision avoidance) is real.
  // - `setAssetByteResolver` (`@repo/renderer`) and the scene store's stale
  //   `graph` pointer. Both are overwritten by the next boot —
  //   `createRenderCoreEngine` re-installs the resolver, `attachSceneGraph`
  //   replaces the graph slot — before any frame is measured.
}
