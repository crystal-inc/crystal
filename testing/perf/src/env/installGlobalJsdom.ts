/**
 * Installs the SAME jsdom environment vitest's `environment: 'jsdom'` installs, via vitest's
 * own `builtinEnvironments.jsdom.setup` rather than a hand-rolled substitute — so a bare `tsx`
 * process (`cli/main.ts`) and the test suite can never quietly become two different hosts that
 * disagree about a number. `setupEnv.ts` (the `localStorage` stub zustand's `persist` needs at
 * import time) is imported right after, in the same order vitest's `setupFiles` enforces.
 *
 * Runs exactly ONCE per process, before any scenario — never per-boot. `bootEditor.ts`'s own
 * `installJsdomStubs` still owns the per-boot surface (canvas, ResizeObserver, …) on top.
 */
import { builtinEnvironments } from 'vitest/environments';

export async function installGlobalJsdom(): Promise<void> {
  await builtinEnvironments.jsdom.setup(globalThis, {});
  await import('./setupEnv');
}
