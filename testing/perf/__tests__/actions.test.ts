import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runScenario } from '../src/metrics/collect';
import type { Script } from '../src/script/types';

/**
 * The ten committed action scripts under `scripts/` — the user actions this
 * whole harness exists to measure.
 *
 * Most of this suite checks only their STRUCTURE (the catalog is complete,
 * and every script has the silent tail that makes "the renderer never went
 * back to sleep" detectable) rather than executing all ten through
 * `runScenario`. That is a deliberate boundary, not an oversight:
 * `mixed-15006` alone costs on the order of a minute of wall-clock to
 * operate on in this headless jsdom harness (scene generation is cheap and
 * cached — see `sceneManifest.ts` — but copying 15006 nodes into a fresh
 * document and then driving real pointer/camera input through them is not),
 * and three of these ten scripts load it. Running all ten through
 * `runScenario` here would add roughly two minutes to every
 * `pnpm --filter @repo/perf test` invocation for a check this package's own
 * test suite doesn't need to repeat every run — that belongs to the CI gate
 * that actually consumes these scripts' numbers.
 *
 * A pure structure check is not zero execution coverage, though: a renamed
 * scene id, a removed step kind, or a regression of the settle-timing bug
 * below would all pass a structural check silently. The `execution smoke
 * test` describe block below runs exactly ONE script (`resize.json` —
 * `mixed-1506`, single-node target, sub-second) all the way through
 * `runScenario` for that reason, and its second assertion is chosen
 * specifically to be the shape that would catch that regression, not a
 * generic smoke check.
 *
 * Structural correctness is not the same claim as behavioral correctness for
 * the other nine either, so that gap is closed a different way for them:
 * every script below was authored against `runScenario`/`runScript` directly
 * (booted editor, real pointer/camera/tool input, read back the resulting
 * scene state and host counters) until its `cold` and `warm` phases were
 * confirmed to do what their name claims — see the task report for the exact
 * evidence per script.
 *
 * ## Why `cold`/`warm` is a there-and-back pair, not a literal repeat, on
 * four of the ten scripts
 *
 * The brief describes `warm` as "the identical sequence again" — and for
 * `marquee`, `zoom`, `pan`, `hover`, `draw-rect`, and `idle` it IS: none of
 * those mutate persistent node geometry (a marquee only changes selection, a
 * camera step is an absolute `setViewport`, a hover dispatches no
 * down/up, draw-rect creates an independent new node each time), so the
 * exact same coordinates/values produce the exact same shape of work twice.
 *
 * `resize`, `rotate`, `drag-one`, and `drag-many` are different: each grabs
 * a handle or a body at an ABSOLUTE screen position and moves the target
 * BY that motion. A literal repeat of `cold`'s coordinates for `warm` would
 * either miss the target outright (the handle/body has physically moved to
 * a new screen position — dragging a grown resize handle's cold "from"
 * again lands on empty canvas, not the handle) or, if it happened to still
 * land on something, would drift the node further in the same direction on
 * every repeat rather than exercising a stable, repeatable scenario. So
 * these four scripts' `warm` phase is the INVERSE of `cold` — grow then
 * shrink back, rotate +90° then −90° back to 0°, translate a body/selection
 * out then back — which keeps "identical sequence" in the sense the brief
 * cares about (the same magnitude of gesture, exercised twice, so a
 * regression in either the first or the second occurrence is visible) while
 * leaving the scene byte-identical to how it started, so the script is
 * repeatable and the scene under test doesn't drift across runs.
 */
const DIR = resolve(import.meta.dirname, '../scripts');

function readScript(file: string): Script {
  return JSON.parse(readFileSync(resolve(DIR, file), 'utf8')) as Script;
}

describe('action scripts', () => {
  it('has all ten', () => {
    expect(readdirSync(DIR).filter((f) => f.endsWith('.json')).length).toBe(10);
  });

  it('every script ends with an idle phase', () => {
    for (const file of readdirSync(DIR).filter((f) => f.endsWith('.json'))) {
      const script = readScript(file);
      const last = script.steps.at(-1);
      expect(last?.kind, `${file} must end idle`).toBe('idle');
    }
  });
});

describe('execution smoke test', () => {
  /**
   * Runs `resize.json` (the cheapest gesture-driving script — `mixed-1506`,
   * a single named node, no camera setup beyond a click) all the way through
   * the real `runScenario` pipeline: booted editor, real pointer events,
   * real `doc.atomic` commits. This is the one script this suite actually
   * executes, chosen so the other nine stay structure-only per the cost
   * argument above without leaving ZERO behavioral coverage in the
   * committed suite.
   *
   * `resize.json` has exactly one step per phase (`setup`, `cold`, `warm`,
   * `idle`), so a phase's mere presence in `runScenario`'s result is exactly
   * `StepOutcome.executed === true` for that phase's one step — an
   * unexecuted step contributes no counters and, being its phase's only
   * step, leaves the phase absent from the result entirely (see
   * `collect.ts`'s doc comment on `runOneStep`). That is what the first loop
   * below checks, without needing a second, lower-level call into
   * `runScript` just to read `StepOutcome[]` directly.
   *
   * The second assertion — non-zero `deltaBytes`/`deltaRecords` on BOTH
   * `cold` and `warm` — is the one that matters. It is deliberately not a
   * numeric pin and carries no threshold: it exists to catch exactly the
   * failure this task found and fixed in `runScript.ts`'s
   * `settleMicrotasks` (see the task report) — a `warm` phase whose
   * re-grab silently no-ops produces a real `PerfResult` record, present
   * and `unavailable: false`, whose `value` is simply `0`. A phase-presence
   * check alone would not have caught that regression; this one does.
   */
  it('resize.json: every step runs, and neither cold nor warm silently no-ops', async () => {
    const script = readScript('resize.json');
    const results = await runScenario({ scene: script.scene, script });

    for (const phase of ['setup', 'cold', 'warm', 'idle']) {
      const inPhase = results.filter((r) => r.phase === phase);
      expect(inPhase.length, `expected a "${phase}" phase in the result`).toBeGreaterThan(0);
    }

    for (const phase of ['cold', 'warm']) {
      for (const metric of ['deltaBytes', 'deltaRecords'] as const) {
        const record = results.find((r) => r.phase === phase && r.metric === metric);
        if (!record) throw new Error(`missing ${phase}.${metric} record`);
        expect(record.unavailable, `${phase}.${metric} unavailable`).toBe(false);
        if (record.unavailable) continue; // unreachable after the assertion above — narrows `value` below
        expect(record.value, `${phase}.${metric} value`).toBeGreaterThan(0);
      }
    }
  });
});
