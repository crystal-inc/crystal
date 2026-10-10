import { runScenario } from '../metrics/collect';
import type { PerfResult, DragReleaseTiming } from '../metrics/result';
import { SCENE_MANIFEST } from '../scene/sceneManifest';
import { listScriptIds, loadScriptFile } from '../script/scriptCatalog';
import type { Script } from '../script/types';

/** One `--repeat`-driven timing observation for one (script, scene) pair. Never compared,
 *  never gated — reported ALONGSIDE the counters, in a field ignorable entirely. */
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
  /** Non-empty: every selected script runs against EVERY given scene (opt-in expensive
   *  path). Empty or omitted: each script runs once, against its own declared `.scene`. */
  sceneIds?: string[];
  /** `undefined`: run each target once, no timing recorded. A number: run
   *  each target that many times and record `TimingResult` for it. */
  repeat?: number;
  /** Fired before each pair runs (`index` 1-based) — `runAll` has no console output of its
   *  own, so this stays usable from a test without polluting stdout. */
  onProgress?: (target: RunTarget, index: number, total: number) => void;
}

export interface RunAllResult {
  results: PerfResult[];
  timing?: TimingResult[];
  releaseTiming?: DragReleaseTiming[];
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
      throw new Error(
        `unknown scene id "${scene}" — known: ${Object.keys(SCENE_MANIFEST).join(', ')}`,
      );
    }
  }
}

/** Every (script, scene) pair this run will execute, in order — see `RunAllOptions.sceneIds`
 *  for the crossed-vs-own-scene rule. */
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
 * Runs every resolved pair through `runScenario`, sequentially — module-level product
 * singletons are not safe to interleave across concurrent boots. `opts.repeat`, when given,
 * times `repeat` iterations per pair and keeps the LAST iteration's counters (an arbitrary
 * choice that doesn't change what's reported: counters are deterministic across iterations).
 */
export async function runAll(opts: RunAllOptions = {}): Promise<RunAllResult> {
  const targets = resolveTargets(opts);
  const iterations = opts.repeat ?? 1;
  const wantsTiming = opts.repeat !== undefined;

  const results: PerfResult[] = [];
  const timing: TimingResult[] = [];
  const releaseTiming: DragReleaseTiming[] = [];

  for (let i = 0; i < targets.length; i += 1) {
    const { script, scene } = targets[i]!;
    opts.onProgress?.({ script: script.id, scene }, i + 1, targets.length);

    let totalMs = 0;
    let last: PerfResult[] = [];
    for (let r = 0; r < iterations; r += 1) {
      const start = performance.now();
      last = await runScenario({
        scene,
        script,
        onReleaseTiming:
          script.id === 'drag-all' && scene === script.scene
            ? (sample) => releaseTiming.push(sample)
            : undefined,
      });
      totalMs += performance.now() - start;
    }
    results.push(...last);
    if (wantsTiming) {
      timing.push({
        script: script.id,
        scene,
        iterations,
        totalMs,
        meanMs: totalMs / iterations,
      });
    }
  }

  return {
    results,
    ...(wantsTiming ? { timing } : {}),
    ...(releaseTiming.length ? { releaseTiming } : {}),
  };
}
