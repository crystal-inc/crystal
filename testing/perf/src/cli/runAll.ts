import { runScenario } from '../metrics/collect';
import type { PerfResult } from '../metrics/result';
import { SCENE_MANIFEST } from '../scene/sceneManifest';
import { listScriptIds, loadScriptFile } from '../script/scriptCatalog';
import type { Script } from '../script/types';

/** One `--repeat`-driven timing observation for one (script, scene) pair.
 *  Never compared, never gated — see the package README's "Why counters,
 *  not timings". Reported ALONGSIDE the counters, in a field a consumer that
 *  only wants `results` can ignore entirely. */
export interface TimingResult {
  script: string;
  scene: string;
  /** How many times `runScenario` was actually run to produce this timing. */
  iterations: number;
  /** Wall-clock milliseconds summed across every iteration. */
  totalMs: number;
  /** `totalMs / iterations`. */
  meanMs: number;
}

export interface RunTarget {
  script: string;
  scene: string;
}

export interface RunAllOptions {
  /** Explicit script ids to run. Empty or omitted: every committed script,
   *  sorted (`listScriptIds()`). */
  scriptIds?: string[];
  /** Explicit scene ids. Non-empty: every selected script runs against
   *  EVERY given scene (opt-in expensive path). Empty or omitted: each
   *  script runs once, against its OWN declared `.scene`. */
  sceneIds?: string[];
  /** `undefined`: run each target once, no timing recorded. A number: run
   *  each target that many times and record `TimingResult` for it. */
  repeat?: number;
  /** Fired before each (script, scene) pair runs — `index` is 1-based. Pure
   *  progress reporting; `runAll` has no console output of its own so it
   *  stays usable from a test without polluting stdout. */
  onProgress?: (target: RunTarget, index: number, total: number) => void;
}

export interface RunAllResult {
  results: PerfResult[];
  timing?: TimingResult[];
}

interface ResolvedTarget {
  script: Script;
  scene: string;
}

function resolveScripts(scriptIds: string[] | undefined): Script[] {
  const ids = scriptIds && scriptIds.length > 0 ? scriptIds : listScriptIds();
  return ids.map(loadScriptFile);
}

function validateSceneIds(sceneIds: string[]): void {
  for (const scene of sceneIds) {
    if (!(scene in SCENE_MANIFEST)) {
      throw new Error(`unknown scene id "${scene}" — known: ${Object.keys(SCENE_MANIFEST).join(', ')}`);
    }
  }
}

/**
 * Every (script, scene) pair this run will execute, in order. When
 * `sceneIds` is non-empty every selected script is crossed with every given
 * scene; otherwise each script contributes exactly one pair, using its own
 * `.scene` field — see `RunAllOptions.sceneIds`.
 */
function resolveTargets(opts: RunAllOptions): ResolvedTarget[] {
  const scripts = resolveScripts(opts.scriptIds);
  const sceneIds = opts.sceneIds ?? [];
  validateSceneIds(sceneIds);

  const targets: ResolvedTarget[] = [];
  for (const script of scripts) {
    const scenes = sceneIds.length > 0 ? sceneIds : [script.scene];
    for (const scene of scenes) targets.push({ script, scene });
  }
  return targets;
}

/**
 * Run every resolved (script, scene) pair through `runScenario`, in order —
 * sequentially, never concurrently (see the package README's "What
 * `destroy()` does not unwind": this harness boots one real editor per call
 * and module-level product singletons are not safe to interleave across
 * concurrent boots).
 *
 * `opts.repeat` is the timing variant: when given, each pair's `runScenario`
 * runs `repeat` times (timed with `performance.now()`), the LAST iteration's
 * counters are kept (the scene has settled, JIT has warmed — an arbitrary
 * but stated choice; counters are deterministic across iterations by the
 * harness's own contract, so the pick does not change what is reported), and
 * one `TimingResult` per pair is appended. `opts.repeat` omitted runs each
 * pair exactly once and records no timing at all.
 */
export async function runAll(opts: RunAllOptions = {}): Promise<RunAllResult> {
  const targets = resolveTargets(opts);
  const iterations = opts.repeat ?? 1;
  const wantsTiming = opts.repeat !== undefined;

  const results: PerfResult[] = [];
  const timing: TimingResult[] = [];

  for (let i = 0; i < targets.length; i += 1) {
    const { script, scene } = targets[i]!;
    opts.onProgress?.({ script: script.id, scene }, i + 1, targets.length);

    let totalMs = 0;
    let last: PerfResult[] = [];
    for (let r = 0; r < iterations; r += 1) {
      const start = performance.now();
      last = await runScenario({ scene, script });
      totalMs += performance.now() - start;
    }
    results.push(...last);
    if (wantsTiming) {
      timing.push({ script: script.id, scene, iterations, totalMs, meanMs: totalMs / iterations });
    }
  }

  return wantsTiming ? { results, timing } : { results };
}
