import { __resetForMeasurement } from '@repo/product/testing';

/**
 * Returns every module-scoped singleton a measured run can observe to a fresh-process state.
 * `bootEditor().destroy()` unwinds only what `bootEditor` itself published; the product's
 * other module-level singletons survive across boots in the same vitest worker, and a second
 * run measuring the first run's leftover camera/selection/theme state is a real, measured
 * failure mode — see the package README's "What `destroy()` does not unwind" for the evidence.
 *
 * Each reset is owned by the module that owns the state: adding a reset means adding
 * `__resetForMeasurement()` to the owning module, not another line here.
 */
export function resetModuleGlobals(): void {
  // `@repo/product`'s nine observable Zustand stores, creation-property memory, and the
  // state provider's theme memo — one seam, since the product owns what the engine can see.
  __resetForMeasurement();

  // DELIBERATELY NOT RESET — each measured against RenderCoreHost counters and shown not to
  // move them (see the package README's "What is deliberately not reset"):
  // - `generateId()`'s counter — ids differ, but the delta interns them to integers.
  // - `Math.random()` jitter in `jittered-fractional-indexing` — varies `sys:index` content
  //   and length, but REORDER records carry interned ids, not index strings.
  // - image bytes — each render engine owns and disposes its own registry.
  // - the scene store's stale `graph` pointer — overwritten by the next boot.
}
