import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

// `@repo/product` is consumed as SOURCE, and its source imports itself through
// the `@` alias. Every consumer of that package therefore has to supply the
// alias — `apps/web`'s vite config does the same thing for the same reason.
const PRODUCT_SRC = resolve(__dirname, '../../packages/client/product/src');

export default defineConfig({
  resolve: { alias: { '@': PRODUCT_SRC } },
  test: {
    environment: 'jsdom',
    include: ['__tests__/**/*.test.ts'],
    // Runs before the test module graph — and so before `@repo/product` — is
    // imported. `setupEnv` closes environment gaps that a per-boot stub would
    // reach too late to fix; see the file for why `localStorage` is one.
    setupFiles: ['./src/env/setupEnv.ts'],
    // Every test in this package can boot a real headless editor and
    // generate a scene in-process (see the package README's "Booting the
    // editor") — "how long a test here may take" is a property of the
    // PACKAGE, not of any one file, so it is stated once here rather than
    // re-declared per test. `__tests__/loadScene.test.ts` is the file that
    // exposed the gap: it carried NO override (so it inherited vitest's
    // 5000ms default) and timed out once under concurrent local load despite
    // a typical sub-second runtime — the first CI job in this repository
    // (`.github/workflows/test.yml`) is what turns that into a REQUIRED gate
    // on every pull request, on GitHub's hosted 2-vCPU `ubuntu-latest`
    // runners — weaker than any machine this was measured on.
    //
    // 30_000 is not a round guess. Three consecutive full-suite runs on an
    // 8-core dev machine (`vitest run --reporter=verbose`, this file's own
    // history has the raw numbers) put the worst test WITHOUT an explicit
    // override — `collect.test.ts`'s "emits labelled, lower-is-better
    // records…" — at a measured max of 3113ms; `loadScene.test.ts`'s own two
    // tests peaked at 2985ms and 2685ms across the same three runs. 30_000
    // is a ~10x multiple over that measured 3113ms ceiling, built from two
    // stated, separate factors: (1) run-to-run variance already visible on
    // THIS machine even at rest — up to ~1.6x across just three runs, and at
    // least ~2.5x under the contention that produced the original >5000ms
    // flake — and (2) the machine-class gap between an 8-core development
    // box and a hosted 2-vCPU runner, commonly cited in the 2-4x range for
    // CPU-bound, worker-parallel Node/TypeScript suites like this one
    // (fewer cores serialize vitest's own file-level parallelism, on top of
    // weaker per-core throughput). ~3x for each factor, multiplied and
    // rounded to a clean number, is where 30_000 comes from — not an
    // arbitrary "generous-sounding" constant.
    //
    // A handful of individual tests are measurably heavier than this default
    // can cover with the same margin (a live subprocess spawn, a genuinely
    // larger scene load, a scene-size-scaling comparison that runs multiple
    // full scenarios) — those keep their OWN larger override, stated at the
    // call site with why. Every per-test override that this package-wide
    // value already covers with real headroom (every removed `30_000` /
    // `60_000` third argument across `runAll.test.ts`, `compare.test.ts`,
    // `main.test.ts`, `negativeControl.test.ts` and `scaling.test.ts`) was
    // deleted in the same change that added this — two places stating the
    // same "this might need more than the default" rule is exactly what a
    // package-wide value exists to replace.
    //
    // `timeout-minutes: 15` on the CI job stays the backstop against a
    // genuine hang — this value cannot cost more than that per test, and the
    // job-level ceiling is what catches something actually broken instead of
    // merely slow.
    testTimeout: 30_000,
  },
});
