/**
 * Installs the SAME jsdom global environment `vitest.config.ts`'s
 * `environment: 'jsdom'` installs for every test in this package — by
 * calling vitest's OWN `builtinEnvironments.jsdom.setup`, not a hand-rolled
 * substitute. `@repo/product` assumes a jsdom-shaped `window`/`document`
 * already exist at IMPORT time (its theme store applies a class to
 * `document.documentElement` as a module-load side effect, not from inside
 * a function) — vitest supplies that for every test in this package before
 * the test module graph loads. A bare `tsx` process (`cli/main.ts`) has no
 * such thing and has to install it itself, in the exact same shape, before
 * importing anything that reaches product code — otherwise the CLI and the
 * test suite would be two different hosts that could disagree about a
 * number, which is exactly what this harness exists to rule out.
 *
 * `vitest/environments` is vitest's own public surface for this (used by
 * custom runners); reusing it — rather than constructing a jsdom `Window`
 * by hand and copying globals over — is what guarantees byte-for-byte
 * parity with `pnpm --filter @repo/perf test` instead of a second, subtly
 * different jsdom bootstrap that could drift from it.
 *
 * `src/env/setupEnv.ts` is the other "must run before product loads"
 * concern (the `localStorage` stub zustand's `persist` middleware needs,
 * because it resolves storage once at module-import time) — a vitest
 * `setupFiles` entry for tests; imported here for its side effect
 * immediately after the jsdom install, in the same order vitest already
 * enforces via `setupFiles` running before the test module graph.
 *
 * Meant to run exactly ONCE per process, before any scenario runs — never
 * per-boot. `bootEditor.ts`'s own `installJsdomStubs` still owns the
 * per-boot surface (canvas, ResizeObserver, pointer capture, …) on top of
 * this; this module only gets `window`/`document` to exist at all.
 */
import { builtinEnvironments } from 'vitest/environments';

export async function installGlobalJsdom(): Promise<void> {
  await builtinEnvironments.jsdom.setup(globalThis, {});
  await import('./setupEnv');
}
