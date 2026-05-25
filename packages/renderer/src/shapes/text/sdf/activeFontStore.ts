/**
 * Module-level handle to the active `SdfBitmapFontStore`. The SDF prewarm
 * factory writes here at init time; TextShape's stroke render path reads
 * it without needing to thread the reference through `EngineContext`
 * (which is shared with every renderer plugin — text-specific fields
 * don't belong on it).
 *
 * Same pattern as `msdfFontRegistry` (read via `hasMsdfFont` /
 * `getMsdfFontFamily`): single source of truth, no per-engine
 * indirection.
 *
 * Test isolation: callers can swap the active store via
 * `__resetActiveFontStoreForTests` to clear state between specs.
 * Production code never calls this — only the prewarm bootstrap does.
 */
import type { SdfBitmapFontStore } from './sdfBitmapFontStore';

let active: SdfBitmapFontStore | null = null;

export function setActiveFontStore(store: SdfBitmapFontStore | null): void {
  active = store;
}

export function getActiveFontStore(): SdfBitmapFontStore | null {
  return active;
}

/** Test-only — flips back to null between specs. */
export function __resetActiveFontStoreForTests(): void {
  active = null;
}
