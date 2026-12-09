import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runScenario } from '../metrics/collect';
import { UNAVAILABLE_METRICS } from '../metrics/collect';
import {
  PERF_METRICS,
  type PerfMetric,
  type PerfResult,
} from '../metrics/result';
import { SCENE_MANIFEST } from '../scene/sceneManifest';
import { loadScriptFile } from '../script/scriptCatalog';

/**
 * Compares the SAME metric across scene sizes within ONE run — no stored baseline needed.
 * Unlike curve-fitting approaches (e.g. Google Benchmark's `BigO` fit) that infer complexity
 * from noisy wall-clock timings, this harness's counters are deterministic, so the ratio
 * between two runs is exact, not an estimate.
 */
export type ComplexityClass =
  | 'O(1)'
  | 'O(log n)'
  | 'O(n)'
  | 'O(n log n)'
  | 'O(n^2)';

/**
 * A DECLARED scaling gate for one metric under one script, checked across scene sizes.
 * `metric`/`script` are plain `string` because gates are authored as JSON in `gates.json`;
 * `loadScalingGates`, `runScalingGate` and `evaluateScalingSeries` each validate independently,
 * so a hand-built gate gets the same checks as one loaded from disk.
 */
export interface ScalingGate {
  /** Never one of the four structurally-unavailable metrics (`UNAVAILABLE_METRICS`). */
  metric: string;
  /** A script id resolving to `scripts/<script>.json`. */
  script: string;
  /** Scene ids, smallest first, at least two. Each ADJACENT pair is its own check, so a
   *  regression between the 2nd and 3rd scene is visible even if the 1st-to-2nd ratio passes. */
  scenes: string[];
  expected: ComplexityClass;
  /** Multiplicative band half-width: `[centre / tolerance, centre * tolerance]`. Must be `> 1`. */
  tolerance: number;
}

/** Expected growth factor per complexity class for a scene `sizeRatio` times bigger.
 *  `Math.log2(r) || 1` guards `sizeRatio === 1` (log2(1) === 0 would demand the metric
 *  shrink to nothing; the fallback keeps a same-size comparison neutral). */
const GROWTH: Record<ComplexityClass, (sizeRatio: number) => number> = {
  'O(1)': () => 1,
  'O(log n)': (r) => Math.log2(r) || 1,
  'O(n)': (r) => r,
  'O(n log n)': (r) => r * (Math.log2(r) || 1),
  'O(n^2)': (r) => r * r,
};

/** Multiplicative band a measured value-ratio must land in for `expected` to hold. Pure
 *  arithmetic — see `evaluateScalingSeries` for where a real ratio is checked against it. */
export function allowedBand(
  expected: ComplexityClass,
  sizeRatio: number,
  tolerance: number,
): { min: number; max: number } {
  const centre = GROWTH[expected](sizeRatio);
  return { min: centre / tolerance, max: centre * tolerance };
}

function isPerfMetric(value: string): value is PerfMetric {
  return (PERF_METRICS as readonly string[]).includes(value);
}

/**
 * Structural checks a `ScalingGate` must pass BEFORE anything is measured — deliberately
 * cheap, so a typo fails fast rather than after a real scenario run. Both `runScalingGate`
 * and `evaluateScalingSeries` call this, so neither entry point can smuggle a gate on an
 * unmeasurable metric past validation.
 */
function validateGateShape(gate: ScalingGate): asserts gate is ScalingGate & {
  metric: PerfMetric;
} {
  if (!isPerfMetric(gate.metric)) {
    throw new Error(
      `scaling gate: "${gate.metric}" is not a known PerfMetric — known: ${PERF_METRICS.join(', ')}`,
    );
  }
  const unavailableReason = UNAVAILABLE_METRICS.get(gate.metric);
  if (unavailableReason !== undefined) {
    throw new Error(
      `scaling gate: "${gate.metric}" is structurally unavailable in this harness — ${unavailableReason} A scaling gate cannot be declared on a metric this harness cannot measure.`,
    );
  }
  if (!(gate.expected in GROWTH)) {
    throw new Error(
      `scaling gate: "${gate.expected}" is not a known ComplexityClass — known: ${Object.keys(GROWTH).join(', ')}`,
    );
  }
  if (!Number.isFinite(gate.tolerance) || gate.tolerance <= 1) {
    throw new Error(
      `scaling gate: tolerance must be a finite number > 1 (a multiplicative band around the expected growth), got ${gate.tolerance}`,
    );
  }
  if (!Array.isArray(gate.scenes) || gate.scenes.length < 2) {
    throw new Error(
      `scaling gate: needs at least two scenes to compute a ratio, got ${JSON.stringify(gate.scenes)}`,
    );
  }
  for (const scene of gate.scenes) {
    if (!(scene in SCENE_MANIFEST)) {
      throw new Error(
        `scaling gate: unknown scene "${scene}" — known: ${Object.keys(SCENE_MANIFEST).join(', ')}`,
      );
    }
  }
  if (typeof gate.script !== 'string' || gate.script.length === 0) {
    throw new Error(`scaling gate: "script" must be a non-empty script id`);
  }
}

/** One (scene, measured value) point in a gate's series. `value` is `metric` SUMMED across
 *  every phase the script ran — `ScalingGate` names no phase, unlike `PerfResult`. */
export interface ScalingPoint {
  scene: string;
  nodeCount: number;
  value: number;
}

/** The ratio check between one ADJACENT pair of `ScalingPoint`s. */
export interface ScalingRatioCheck {
  from: string;
  to: string;
  sizeRatio: number;
  valueRatio: number;
  band: { min: number; max: number };
  pass: boolean;
}

export interface ScalingGateVerdict {
  gate: ScalingGate;
  points: ScalingPoint[];
  checks: ScalingRatioCheck[];
  /** Every adjacent-pair check passed. */
  pass: boolean;
}

/**
 * Sums `metric` across every phase, throwing rather than silently reading `0` if the metric
 * comes back `unavailable` on this run — defence-in-depth if a fifth metric goes dark without
 * `UNAVAILABLE_METRICS` being updated to match. Exported so tests can reuse this reduction.
 */
export function sumMetricAcrossPhases(
  results: PerfResult[],
  metric: PerfMetric,
): number {
  let total = 0;
  let found = false;
  for (const r of results) {
    if (r.metric !== metric) continue;
    found = true;
    if (r.unavailable) {
      throw new Error(
        `scaling gate: "${metric}" came back unavailable on this run (${r.reason}) — ` +
          `a scaling gate cannot be evaluated against a metric this run did not measure.`,
      );
    }
    total += r.value;
  }
  if (!found) {
    throw new Error(
      `scaling gate: "${metric}" was not present in this scenario's results at all — is it a real PerfMetric?`,
    );
  }
  return total;
}

/**
 * The pure half of a scaling gate: given already-measured `points` (one per `gate.scenes`
 * entry, in order), decides whether every adjacent pair's ratio lands inside `allowedBand`.
 * No I/O — also exercised directly by tests with synthetic points.
 */
export function evaluateScalingSeries(
  gate: ScalingGate,
  points: ScalingPoint[],
): ScalingGateVerdict {
  validateGateShape(gate);
  if (points.length !== gate.scenes.length) {
    throw new Error(
      `scaling gate ${gate.metric}/${gate.script}: expected ${gate.scenes.length} points (one per declared scene), got ${points.length}`,
    );
  }
  for (let i = 0; i < points.length; i++) {
    if (points[i]!.scene !== gate.scenes[i]) {
      throw new Error(
        `scaling gate ${gate.metric}/${gate.script}: point ${i} is scene "${points[i]!.scene}", expected "${gate.scenes[i]}" — points must be in the same order as gate.scenes`,
      );
    }
  }

  const checks: ScalingRatioCheck[] = [];
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1]!;
    const curr = points[i]!;
    const sizeRatio = curr.nodeCount / prev.nodeCount;
    const band = allowedBand(gate.expected, sizeRatio, gate.tolerance);
    // A zero baseline has no ratio: zero-to-zero is flat (passes any class); zero-to-nonzero
    // is infinite relative growth, which no finite band contains.
    const valueRatio =
      prev.value === 0
        ? curr.value === 0
          ? 1
          : Number.POSITIVE_INFINITY
        : curr.value / prev.value;
    const pass = valueRatio >= band.min && valueRatio <= band.max;
    checks.push({
      from: prev.scene,
      to: curr.scene,
      sizeRatio,
      valueRatio,
      band,
      pass,
    });
  }

  return { gate, points, checks, pass: checks.every((c) => c.pass) };
}

/**
 * Runs `runScenario` against each of `gate.scenes` IN ORDER, sequentially — module-level
 * product singletons are not safe to interleave across concurrent boots (see the README's
 * "What `destroy()` does not unwind") — then hands the summed series to `evaluateScalingSeries`.
 */
export async function runScalingGate(
  gate: ScalingGate,
): Promise<ScalingGateVerdict> {
  validateGateShape(gate);
  const script = loadScriptFile(gate.script);

  const points: ScalingPoint[] = [];
  for (const scene of gate.scenes) {
    const manifestEntry = SCENE_MANIFEST[scene]!; // validated by validateGateShape
    const results = await runScenario({ scene, script });
    const value = sumMetricAcrossPhases(results, gate.metric as PerfMetric);
    points.push({ scene, nodeCount: manifestEntry.nodeCount, value });
  }

  return evaluateScalingSeries(gate, points);
}

const DEFAULT_GATES_PATH = resolve(import.meta.dirname, '../../gates.json');

/**
 * Parses and validates `gates.json` (or an explicit `path`) into `ScalingGate[]` — every entry
 * checked by `validateGateShape` so a malformed or stale declaration fails at load time, not
 * deep inside a scenario run.
 */
export function loadScalingGates(
  path: string = DEFAULT_GATES_PATH,
): ScalingGate[] {
  const raw: unknown = JSON.parse(readFileSync(path, 'utf8'));
  if (!Array.isArray(raw)) {
    throw new Error(
      `${path}: expected a JSON array of scaling gates, got ${typeof raw}`,
    );
  }
  return raw.map((entry, index) => {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      throw new Error(
        `${path}[${index}]: expected a gate object, got ${JSON.stringify(entry)}`,
      );
    }
    const e = entry as Record<string, unknown>;
    const required: Array<[key: string, kind: string]> = [
      ['metric', 'string'],
      ['script', 'string'],
      ['expected', 'string'],
      ['tolerance', 'number'],
    ];
    for (const [key, kind] of required) {
      if (typeof e[key] !== kind) {
        throw new Error(
          `${path}[${index}]: "${key}" must be a ${kind}, got ${JSON.stringify(e[key])}`,
        );
      }
    }
    if (
      !Array.isArray(e.scenes) ||
      !e.scenes.every((s) => typeof s === 'string')
    ) {
      throw new Error(
        `${path}[${index}]: "scenes" must be an array of strings, got ${JSON.stringify(e.scenes)}`,
      );
    }
    const gate: ScalingGate = {
      metric: e.metric as string,
      script: e.script as string,
      scenes: e.scenes as string[],
      expected: e.expected as ComplexityClass,
      tolerance: e.tolerance as number,
    };
    validateGateShape(gate); // also verifies the script file + scene ids exist
    loadScriptFile(gate.script); // fail loudly here, not on first `runScalingGate`
    return gate;
  });
}
