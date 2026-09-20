import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runScenario } from '../metrics/collect';
import { UNAVAILABLE_METRICS } from '../metrics/collect';
import { PERF_METRICS, type PerfMetric, type PerfResult } from '../metrics/result';
import { SCENE_MANIFEST } from '../scene/sceneManifest';
import type { Script } from '../script/types';

/**
 * A scaling gate compares the SAME metric across scene sizes within ONE run
 * and asserts the ratio it measures lands inside the band its declared
 * complexity class predicts. It needs NO stored baseline — no committed
 * "last known good" number, no CI machinery, no bootstrap run — so it works
 * on the very first pull request this harness ever gates, and it keeps
 * working on any PR where a baseline artifact is missing or stale.
 *
 * It is also immune to the failure mode that makes curve-fitting approaches
 * (Google Benchmark's `BigO` complexity fit, notably) unreliable: rather than
 * fitting a curve to noisy wall-clock TIMINGS and inferring a complexity
 * class from the fit, this harness's counters are deterministic (see the
 * package README's "Why counters, not timings") — the same script against
 * the same scene produces the exact same count on any machine, so the ratio
 * between two runs is exact, not a regression estimate.
 */
export type ComplexityClass =
  | 'O(1)'
  | 'O(log n)'
  | 'O(n)'
  | 'O(n log n)'
  | 'O(n^2)';

/**
 * A DECLARED scaling gate — an executable statement of intended complexity
 * for one metric under one script, checked across a sequence of scene sizes.
 *
 * `metric` and `script` are plain `string` (not `PerfMetric` / a literal
 * union) because gates are authored as JSON in `gates.json` — an untyped,
 * data-only artifact a reviewer can read without a TypeScript toolchain —
 * and `loadScalingGates` is what turns that JSON into something this module
 * will actually run, validating every field on the way in. `runScalingGate`
 * and `evaluateScalingSeries` re-validate a gate handed to them directly too,
 * so a hand-built `ScalingGate` object gets the exact same checks as one
 * loaded from disk.
 */
export interface ScalingGate {
  /** A `PerfMetric` identifier (`result.ts`) — never one of the four
   *  structurally-unavailable metrics (`UNAVAILABLE_METRICS`, below). */
  metric: string;
  /** A script id resolving to `scripts/<script>.json`. */
  script: string;
  /** Scene ids (`SCENE_MANIFEST` keys), smallest first, at least two. Each
   *  ADJACENT pair is checked as its own ratio — three scenes produce two
   *  checks, not one big one — so a regression between the second and third
   *  point is visible even if the first-to-second ratio still passes. */
  scenes: string[];
  expected: ComplexityClass;
  /** How far the measured ratio may drift from the expected growth factor,
   *  as a multiplicative band: `[centre / tolerance, centre * tolerance]`.
   *  Must be `> 1`. */
  tolerance: number;
}

/** How many times bigger the metric is expected to get for a scene
 *  `sizeRatio` times bigger, for each declared complexity class.
 *  `Math.log2(r) || 1` guards `sizeRatio === 1` (log2(1) === 0, which would
 *  demand the metric shrink to nothing — the fallback keeps a same-size
 *  comparison neutral instead of nonsensical). */
const GROWTH: Record<ComplexityClass, (sizeRatio: number) => number> = {
  'O(1)': () => 1,
  'O(log n)': (r) => Math.log2(r) || 1,
  'O(n)': (r) => r,
  'O(n log n)': (r) => r * (Math.log2(r) || 1),
  'O(n^2)': (r) => r * r,
};

/**
 * The multiplicative band a measured value-ratio must land in for
 * `expected` to hold at this `sizeRatio`, given `tolerance`. Pure arithmetic,
 * no measurement — see `evaluateScalingSeries` for where a real ratio is
 * checked against it.
 */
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
 * Structural checks a `ScalingGate` must pass BEFORE anything is measured —
 * deliberately cheap (no scenario run, no file read past `gates.json`
 * itself) so a typo fails in milliseconds rather than after a 30-second
 * scenario run discovers it. Both `runScalingGate` (the real executor) and
 * `evaluateScalingSeries` (the pure verdict function, reachable with
 * hand-built points that bypass the executor entirely) call this, so neither
 * entry point can be used to smuggle a gate on an unmeasurable metric past
 * validation.
 */
function validateGateShape(gate: ScalingGate): asserts gate is ScalingGate & {
  metric: PerfMetric;
} {
  if (!isPerfMetric(gate.metric)) {
    throw new Error(
      `scaling gate: "${gate.metric}" is not a known PerfMetric — known: ${PERF_METRICS.join(', ')}`,
    );
  }
  // Correction from execution: geometryPatches / geometryPasses / dirtyNodes
  // / dirtyTouches carry `unavailable: true` and `value: null` on every
  // `runScenario` result — see `collect.ts`'s `UNAVAILABLE_METRICS`. A gate
  // must never be declared on one of these, and this check is what makes
  // that a load-time failure rather than a scenario silently reporting a
  // "measured" ratio built from a metric it never measured.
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

const SCRIPTS_DIR = resolve(import.meta.dirname, '../../scripts');

function listScriptIds(): string[] {
  return readdirSync(SCRIPTS_DIR)
    .filter((f) => f.endsWith('.json'))
    .map((f) => f.slice(0, -'.json'.length));
}

/**
 * Load `scripts/<scriptId>.json` (the committed action scripts — see the
 * package README's "Scenario scripts"), failing loudly when the id does not
 * resolve to a committed file rather than letting `runScenario` fail deep
 * inside a scenario run with a less legible error.
 */
function loadScriptFile(scriptId: string): Script {
  const path = resolve(SCRIPTS_DIR, `${scriptId}.json`);
  if (!existsSync(path)) {
    throw new Error(
      `scaling gate: no script "${scriptId}.json" under ${SCRIPTS_DIR} — known scripts: ${listScriptIds().join(', ')}`,
    );
  }
  const script = JSON.parse(readFileSync(path, 'utf8')) as Script;
  if (script.id !== scriptId) {
    throw new Error(
      `scaling gate: scripts/${scriptId}.json declares id "${script.id}" — filename and id must match`,
    );
  }
  return script;
}

/**
 * One (scene, measured value) point in a gate's series. `value` is `metric`
 * SUMMED across every phase the script ran — `ScalingGate` names no phase
 * (unlike `PerfResult`, which is keyed by one), so this module reports the
 * script's TOTAL cost for that metric at that scene size, the same way a
 * reviewer reading `gates.json` would read "the `pan` script, run against
 * this scene, costs this many `deltaRecords` end to end."
 */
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
 * Sum `metric`'s value across every phase in one `runScenario` result,
 * throwing rather than silently reading a `0` if the metric turns out to be
 * `unavailable` on this run (a defence-in-depth check: `validateGateShape`
 * already refuses a gate declared on a metric in `UNAVAILABLE_METRICS`
 * statically, but this is the one place that would notice if a FIFTH metric
 * ever went dark without `UNAVAILABLE_METRICS` being updated to match — see
 * `collect.ts`'s own doc comment on why that map is the single source).
 *
 * Exported so a test (or a future report tool) can turn a raw `runScenario`
 * result into the same single number `runScalingGate` would, without
 * duplicating this reduction.
 */
export function sumMetricAcrossPhases(results: PerfResult[], metric: PerfMetric): number {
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
 * The pure half of a scaling gate: given a gate declaration and its already-
 * measured `points` (one per `gate.scenes` entry, in the same order), decide
 * whether every adjacent pair's ratio lands inside `allowedBand`. No I/O, no
 * scenario run — this is what `runScalingGate` calls after it has finished
 * measuring, and it is also what a test exercises directly with synthetic
 * points to prove the gate mechanism itself can both pass and fail without
 * paying for a real scenario run every time.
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
    // A zero baseline has no ratio — 0/0 is not a number, and curr/0 is not
    // finite. Growing from a genuine zero to a genuine zero is flat (passes
    // any class); growing from zero to anything nonzero is infinite relative
    // growth, which no finite complexity class's band ever contains.
    const valueRatio =
      prev.value === 0 ? (curr.value === 0 ? 1 : Number.POSITIVE_INFINITY) : curr.value / prev.value;
    const pass = valueRatio >= band.min && valueRatio <= band.max;
    checks.push({ from: prev.scene, to: curr.scene, sizeRatio, valueRatio, band, pass });
  }

  return { gate, points, checks, pass: checks.every((c) => c.pass) };
}

/**
 * Run one declared gate for real: load its script, run `runScenario` against
 * each of `gate.scenes` IN ORDER (sequentially — `runScenario` boots and
 * destroys a real editor per call, and this package's module-level product
 * singletons are not safe to interleave across concurrent boots; see the
 * README's "What `destroy()` does not unwind" section), sum `gate.metric`
 * across every phase each run reports, and hand the resulting series to
 * `evaluateScalingSeries`.
 */
export async function runScalingGate(gate: ScalingGate): Promise<ScalingGateVerdict> {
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
 * Parse and validate `gates.json` (or an explicit `path`, for tests) into
 * `ScalingGate[]` — every entry checked by `validateGateShape` before it is
 * returned, so a malformed or stale declaration (a metric that no longer
 * exists, a scene id nobody generates, a script file nobody committed) fails
 * here, at load time, rather than surfacing as a confusing failure deep
 * inside a scenario run — or worse, silently passing because a field was
 * missing and a permissive reader defaulted it away.
 */
export function loadScalingGates(path: string = DEFAULT_GATES_PATH): ScalingGate[] {
  const raw: unknown = JSON.parse(readFileSync(path, 'utf8'));
  if (!Array.isArray(raw)) {
    throw new Error(`${path}: expected a JSON array of scaling gates, got ${typeof raw}`);
  }
  return raw.map((entry, index) => {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      throw new Error(`${path}[${index}]: expected a gate object, got ${JSON.stringify(entry)}`);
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
        throw new Error(`${path}[${index}]: "${key}" must be a ${kind}, got ${JSON.stringify(e[key])}`);
      }
    }
    if (!Array.isArray(e.scenes) || !e.scenes.every((s) => typeof s === 'string')) {
      throw new Error(`${path}[${index}]: "scenes" must be an array of strings, got ${JSON.stringify(e.scenes)}`);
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
