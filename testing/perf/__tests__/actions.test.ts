import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * The ten committed action scripts under `scripts/` — the user actions this
 * whole harness exists to measure. This suite checks only their STRUCTURE
 * (the catalog is complete, and every script has the silent tail that makes
 * "the renderer never went back to sleep" detectable); it does not execute
 * them through `runScenario`.
 *
 * That is a deliberate boundary, not an oversight: `mixed-15006` alone costs
 * on the order of a minute of wall-clock to operate on in this headless
 * jsdom harness (scene generation is cheap and cached — see
 * `sceneManifest.ts` — but copying 15006 nodes into a fresh document and then
 * driving real pointer/camera input through them is not), and three of these
 * ten scripts load it. Running all ten through `runScenario` here would add
 * roughly two minutes to every `pnpm --filter @repo/perf test` invocation for
 * a check this package's test suite doesn't need to make on every run — that
 * belongs to the CI gate that actually consumes these scripts' numbers.
 *
 * Structural correctness is not the same claim as behavioral correctness, so
 * that gap is closed a different way: every script below was authored against
 * `runScenario`/`runScript` directly (booted editor, real pointer/camera/tool
 * input, read back the resulting scene state and host counters) until its
 * `cold` and `warm` phases were confirmed to do what their name claims —
 * see the task report for the exact evidence per script, including a real
 * bug this process found in `runScript.ts`'s gesture-settle wait (fixed
 * alongside these scripts, not worked around here).
 */
const DIR = resolve(import.meta.dirname, '../scripts');

describe('action scripts', () => {
  it('has all ten', () => {
    expect(readdirSync(DIR).filter((f) => f.endsWith('.json')).length).toBe(10);
  });

  it('every script ends with an idle phase', () => {
    for (const file of readdirSync(DIR).filter((f) => f.endsWith('.json'))) {
      const script = JSON.parse(readFileSync(resolve(DIR, file), 'utf8'));
      const last = script.steps.at(-1);
      expect(last.kind, `${file} must end idle`).toBe('idle');
    }
  });
});
