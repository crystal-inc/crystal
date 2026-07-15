export const DEFAULT_SCENES = ['mixed-1k', 'mixed-10k', 'flat-100k'] as const;

export type MeasurementTemperature = 'cold' | 'warm';
export type TargetOrder = 'before-first' | 'after-first';
export type RunMode = 'full' | 'smoke' | 'diagnostic';
export type BrowserLifetime = 'run' | 'target';

export interface RunnerConfig {
  beforeUrl: string;
  afterUrl: string;
  beforeCommit: string | null;
  afterCommit: string | null;
  replicates: number;
  scenes: string[];
  seed: number;
  bootstrapSamples: number;
  temperature: MeasurementTemperature;
  headed: boolean;
  mode: RunMode;
  browserLifetime: BrowserLifetime;
  output: string | null;
}

export interface ComparableBenchResult {
  openTimeMs: number;
  scenarios: {
    idle: {
      count: number;
      meanMs: number;
      p50: number;
      p95: number;
      p99: number;
      over16: number;
      over33: number;
    };
  };
}

export interface FullBenchResult extends ComparableBenchResult {
  sceneId: string;
  env: { ua: string; dpr: number; date: string; commit: string };
}

export interface TargetSample {
  result: FullBenchResult;
  accessibility: { rootCount: number; descendantCount: number };
}

export interface PairedSample {
  replicate: number;
  order: TargetOrder;
  before: TargetSample;
  after: TargetSample;
}

export interface RunIdentities {
  before: { baseUrl: string; expectedCommit: string | null };
  after: { baseUrl: string; expectedCommit: string | null };
}

export interface CheckpointScene {
  scene: string;
  pairs: PairedSample[];
}

export interface BrowserFingerprint {
  channel: 'chromium';
  launchArgs: string[];
  version: string;
  nodeVersion: string;
  platform: string;
  arch: string;
  osRelease: string;
  playwrightVersion: string;
  chromiumExecutablePath: string;
  cpuModel: string;
  logicalCpuCount: number;
  totalMemoryBytes: number;
}

export interface PerfCheckpoint {
  schemaVersion: 1;
  artifactKind: 'checkpoint' | 'final-report';
  config: RunnerConfig;
  identities: RunIdentities;
  browser: BrowserFingerprint;
  scenes: CheckpointScene[];
}

export interface Summary {
  median: number;
  mad: number;
}

export interface ConfidenceInterval {
  lower: number;
  upper: number;
}

export interface MetricComparison {
  before: Summary;
  after: Summary;
  deltaKind: 'paired-relative' | 'paired-absolute';
  deltaMedian: number;
  deltaMad: number;
  deltaMedianCi95: ConfidenceInterval;
  pass: boolean;
}

export type Comparison = Record<MetricName, MetricComparison>;

const METRICS = {
  openTimeMs: { read: (result: ComparableBenchResult) => result.openTimeMs, deltaKind: 'paired-relative' },
  idleMeanMs: { read: (result: ComparableBenchResult) => result.scenarios.idle.meanMs, deltaKind: 'paired-relative' },
  idleP50Ms: { read: (result: ComparableBenchResult) => result.scenarios.idle.p50, deltaKind: 'paired-relative' },
  idleP95Ms: { read: (result: ComparableBenchResult) => result.scenarios.idle.p95, deltaKind: 'paired-relative' },
  idleP99Ms: { read: (result: ComparableBenchResult) => result.scenarios.idle.p99, deltaKind: 'paired-relative' },
  idleOver16Rate: { read: (result: ComparableBenchResult) => idleRate(result, 'over16'), deltaKind: 'paired-absolute' },
  idleOver33Rate: { read: (result: ComparableBenchResult) => idleRate(result, 'over33'), deltaKind: 'paired-absolute' },
} as const satisfies Record<
  string,
  {
    read: (result: ComparableBenchResult) => number;
    deltaKind: 'paired-relative' | 'paired-absolute';
  }
>;

type MetricName = keyof typeof METRICS;

function idleRate(result: ComparableBenchResult, threshold: 'over16' | 'over33'): number {
  const idle = result.scenarios.idle;
  if (!Number.isSafeInteger(idle.count) || idle.count <= 0) {
    throw new Error('idle frame count must be a positive integer');
  }
  return idle[threshold] / idle.count;
}

function parseInteger(value: string, flag: string, minimum: number): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < minimum) {
    throw new Error(`${flag} must be an integer >= ${minimum}`);
  }
  return parsed;
}

function option(args: readonly string[], name: string): string | undefined {
  const inline = args.find((arg) => arg.startsWith(`${name}=`));
  if (inline) return inline.slice(name.length + 1);
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}

function requiredUrl(args: readonly string[], name: string): string {
  const raw = option(args, name);
  if (!raw) throw new Error(`${name} is required`);
  const url = new URL(raw);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`${name} must use http or https`);
  }
  return url.origin + url.pathname.replace(/\/$/, '');
}

export function parseRunnerArgs(args: readonly string[]): RunnerConfig {
  const explicitReplicates = option(args, '--reps');
  const smoke = args.includes('--smoke');
  const diagnostic = args.includes('--diagnostic');
  if (smoke && diagnostic) throw new Error('--smoke and --diagnostic are mutually exclusive');
  if (smoke && explicitReplicates) throw new Error('--smoke and --reps are mutually exclusive');
  if (diagnostic && !explicitReplicates) throw new Error('--diagnostic requires --reps between 4 and 19');
  const mode: RunMode = smoke ? 'smoke' : diagnostic ? 'diagnostic' : 'full';
  const temperature = option(args, '--temperature') ?? 'cold';
  if (temperature !== 'cold' && temperature !== 'warm') {
    throw new Error('--temperature must be cold or warm');
  }
  const scenes = (option(args, '--scenes') ?? DEFAULT_SCENES.join(','))
    .split(',')
    .map((scene) => scene.trim())
    .filter(Boolean);
  if (scenes.length === 0) throw new Error('--scenes must contain at least one scene');

  const beforeUrl = requiredUrl(args, '--before-url');
  const afterUrl = requiredUrl(args, '--after-url');
  const beforeCommit = option(args, '--before-commit') ?? null;
  const afterCommit = option(args, '--after-commit') ?? null;
  const output = option(args, '--output') ?? null;
  const browserLifetime = option(args, '--browser-lifetime') ?? 'run';
  if (browserLifetime !== 'run' && browserLifetime !== 'target') {
    throw new Error('--browser-lifetime must be run or target');
  }
  if (output === '') throw new Error('--output must not be empty');
  if (!beforeCommit) throw new Error('--before-commit is required');
  if (!afterCommit) throw new Error('--after-commit is required');
  if (beforeUrl === afterUrl) throw new Error('before and after base URLs must be distinct');
  if (mode !== 'diagnostic' && beforeCommit === afterCommit) {
    throw new Error('before and after commit identities must be distinct');
  }
  if (mode !== 'smoke' && !output) throw new Error('--output is required');

  let replicates: number;
  if (mode === 'smoke') {
    replicates = 1;
  } else if (mode === 'diagnostic') {
    replicates = parseInteger(explicitReplicates!, '--reps', 1);
    if (replicates < 4 || replicates > 19) {
      throw new Error('--diagnostic --reps must be between 4 and 19');
    }
  } else {
    replicates = explicitReplicates ? parseInteger(explicitReplicates, '--reps', 20) : 20;
  }

  return {
    beforeUrl,
    afterUrl,
    beforeCommit,
    afterCommit,
    replicates,
    scenes,
    seed: parseInteger(option(args, '--seed') ?? '1729', '--seed', 0),
    bootstrapSamples: parseInteger(option(args, '--bootstrap') ?? '10000', '--bootstrap', 100),
    temperature,
    headed: args.includes('--headed'),
    mode,
    browserLifetime,
    output,
  };
}

export function assertExpectedCommit(
  actual: string,
  expected: string | null,
  target: 'before' | 'after',
): void {
  if (expected !== null && actual !== expected) {
    throw new Error(`${target} reported commit "${actual}"; expected "${expected}"`);
  }
}

export function assertDisabledAccessibilityRoot(
  rootCount: number,
): { rootCount: 0; descendantCount: 0 } {
  if (rootCount !== 0) {
    throw new Error(`canvas accessibility must be absent while disabled (roots=${rootCount})`);
  }
  return { rootCount: 0, descendantCount: 0 };
}

export function identitiesFor(config: RunnerConfig): RunIdentities {
  return {
    before: { baseUrl: config.beforeUrl, expectedCommit: config.beforeCommit },
    after: { baseUrl: config.afterUrl, expectedCommit: config.afterCommit },
  };
}

export function createEmptyCheckpoint(
  config: RunnerConfig,
  browser: BrowserFingerprint,
): PerfCheckpoint {
  return {
    schemaVersion: 1,
    artifactKind: 'checkpoint',
    config,
    identities: identitiesFor(config),
    browser,
    scenes: config.scenes.map((scene) => ({ scene, pairs: [] })),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function exactJson(left: unknown, right: unknown): boolean {
  const canonicalize = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(canonicalize);
    if (!isRecord(value)) return value;
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, canonicalize(value[key])]),
    );
  };
  return JSON.stringify(canonicalize(left)) === JSON.stringify(canonicalize(right));
}

export function assertBrowserFingerprint(
  actual: BrowserFingerprint,
  expected: BrowserFingerprint,
): void {
  if (!exactJson(actual, expected)) {
    throw new Error('checkpoint browser fingerprint does not exactly match this run');
  }
}

function assertNonNegativeFiniteNumber(value: unknown, path: string): asserts value is number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new Error(`${path} must be a non-negative finite number`);
  }
}

export function validateTargetSample(
  value: unknown,
  scene: string,
  target: 'before' | 'after',
  config: RunnerConfig,
  path = `${target} target`,
): asserts value is TargetSample {
  if (!isRecord(value) || !isRecord(value.result) || !isRecord(value.accessibility)) {
    throw new Error(`corrupt checkpoint: ${path} is not a target sample`);
  }
  const result = value.result;
  if (result.sceneId !== scene || !isRecord(result.env) || !isRecord(result.scenarios)) {
    throw new Error(`corrupt checkpoint: ${path}.result identity is invalid`);
  }
  if (typeof result.env.commit !== 'string') {
    throw new Error(`corrupt checkpoint: ${path}.result.env.commit must be a string`);
  }
  assertExpectedCommit(
    result.env.commit,
    target === 'before' ? config.beforeCommit : config.afterCommit,
    target,
  );
  assertNonNegativeFiniteNumber(result.openTimeMs, `${path}.result.openTimeMs`);
  const idle = result.scenarios.idle;
  if (!isRecord(idle)) throw new Error(`corrupt checkpoint: ${path}.result.scenarios.idle is invalid`);
  for (const metric of ['meanMs', 'p50', 'p95', 'p99'] as const) {
    assertNonNegativeFiniteNumber(idle[metric], `${path}.result.scenarios.idle.${metric}`);
  }
  const count = idle.count;
  if (typeof count !== 'number' || !Number.isSafeInteger(count) || count <= 0) {
    throw new Error(`corrupt checkpoint: ${path}.result idle frame count must be positive`);
  }
  if (
    typeof idle.over16 !== 'number' ||
    typeof idle.over33 !== 'number' ||
    !Number.isSafeInteger(idle.over16) ||
    !Number.isSafeInteger(idle.over33) ||
    idle.over33 < 0 ||
    idle.over33 > idle.over16 ||
    idle.over16 > count
  ) {
    throw new Error(`${path}.result idle counts must satisfy 0 <= over33 <= over16 <= count`);
  }
  if (
    typeof idle.p50 !== 'number' ||
    typeof idle.p95 !== 'number' ||
    typeof idle.p99 !== 'number' ||
    idle.p50 > idle.p95 ||
    idle.p95 > idle.p99
  ) {
    throw new Error(`${path}.result idle percentiles must satisfy p50 <= p95 <= p99`);
  }
  if (
    value.accessibility.rootCount !== 0 ||
    value.accessibility.descendantCount !== 0
  ) {
    throw new Error(`corrupt checkpoint: ${path}.accessibility must prove the disabled invariant`);
  }
}

export function validateCheckpoint(
  value: unknown,
  config: RunnerConfig,
  browser: BrowserFingerprint,
): PerfCheckpoint {
  if (!isRecord(value)) throw new Error('corrupt checkpoint: expected a JSON object');
  if (value.schemaVersion !== 1) {
    throw new Error('corrupt checkpoint: unsupported schema or artifact kind');
  }
  if (value.artifactKind === 'final-report') {
    throw new Error(
      'final report cannot be resumed; choose a new --output path or remove the completed artifact',
    );
  }
  if (value.artifactKind !== 'checkpoint') {
    throw new Error('corrupt checkpoint: unsupported schema or artifact kind');
  }
  if (!exactJson(value.config, config)) {
    throw new Error('checkpoint configuration does not exactly match this run');
  }
  if (!exactJson(value.identities, identitiesFor(config))) {
    throw new Error('checkpoint identities do not exactly match this run');
  }
  if (!isRecord(value.browser)) throw new Error('corrupt checkpoint: browser fingerprint is missing');
  assertBrowserFingerprint(value.browser as unknown as BrowserFingerprint, browser);
  if (!Array.isArray(value.scenes) || value.scenes.length !== config.scenes.length) {
    throw new Error('corrupt checkpoint: scene list does not match the configuration');
  }

  let earlierSceneIncomplete = false;
  for (const [sceneIndex, expectedScene] of config.scenes.entries()) {
    const scene = value.scenes[sceneIndex];
    if (!isRecord(scene) || scene.scene !== expectedScene || !Array.isArray(scene.pairs)) {
      throw new Error(`corrupt checkpoint: scene ${sceneIndex} does not match the configuration`);
    }
    if (scene.pairs.length > config.replicates || (earlierSceneIncomplete && scene.pairs.length > 0)) {
      throw new Error(`corrupt checkpoint: scene ${expectedScene} contains out-of-sequence pairs`);
    }
    const expectedOrder = buildPairedOrder(config.replicates, config.seed + sceneIndex * 1009);
    for (const [pairIndex, pair] of scene.pairs.entries()) {
      if (!isRecord(pair) || pair.replicate !== pairIndex) {
        throw new Error(
          `corrupt checkpoint: ${expectedScene} expected replicate ${pairIndex}`,
        );
      }
      if (pair.order !== expectedOrder[pairIndex]) {
        throw new Error(`corrupt checkpoint: ${expectedScene} replicate ${pairIndex} has the wrong order`);
      }
      validateTargetSample(pair.before, expectedScene, 'before', config, `${expectedScene}[${pairIndex}].before`);
      validateTargetSample(pair.after, expectedScene, 'after', config, `${expectedScene}[${pairIndex}].after`);
    }
    if (scene.pairs.length < config.replicates) earlierSceneIncomplete = true;
  }
  return value as unknown as PerfCheckpoint;
}

export function nextMissingPair(
  checkpoint: PerfCheckpoint,
): { sceneIndex: number; scene: string; replicate: number } | null {
  for (const [sceneIndex, scene] of checkpoint.scenes.entries()) {
    if (scene.pairs.length < checkpoint.config.replicates) {
      return { sceneIndex, scene: scene.scene, replicate: scene.pairs.length };
    }
  }
  return null;
}

/** Mulberry32: a tiny deterministic generator suitable for ordering/bootstrap sampling. */
function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/**
 * Returns one target order per paired replicate. Each four-replicate block is
 * ABBA; a seeded coin flip chooses whether A means before-first or after-first.
 */
export function buildPairedOrder(replicates: number, seed: number): TargetOrder[] {
  if (!Number.isSafeInteger(replicates) || replicates < 1) {
    throw new Error('replicates must be a positive integer');
  }
  const random = seededRandom(seed);
  const order: TargetOrder[] = [];
  while (order.length < replicates) {
    const a: TargetOrder = random() < 0.5 ? 'before-first' : 'after-first';
    const b: TargetOrder = a === 'before-first' ? 'after-first' : 'before-first';
    order.push(a, b, b, a);
  }
  return order.slice(0, replicates);
}

function median(values: readonly number[]): number {
  if (values.length === 0) throw new Error('cannot summarize an empty sample');
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[middle - 1]! + sorted[middle]!) / 2
    : sorted[middle]!;
}

export function summarize(values: readonly number[]): Summary {
  const center = median(values);
  return {
    median: center,
    mad: Number.isFinite(center)
      ? median(values.map((value) => Math.abs(value - center)))
      : Number.POSITIVE_INFINITY,
  };
}

export function relativeDelta(before: number, after: number): number {
  if (before === 0) {
    if (after === 0) return 0;
    return after > 0 ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY;
  }
  return (after - before) / Math.abs(before);
}

function empiricalQuantile(sorted: readonly number[], probability: number): number {
  const index = Math.floor((sorted.length - 1) * probability);
  return sorted[index]!;
}

export function bootstrapMedianCi(
  pairedDeltas: readonly number[],
  seed: number,
  samples = 10_000,
): ConfidenceInterval {
  if (pairedDeltas.length === 0) throw new Error('cannot bootstrap an empty sample');
  if (pairedDeltas.some((value) => !Number.isFinite(value))) {
    return { lower: Number.NEGATIVE_INFINITY, upper: Number.POSITIVE_INFINITY };
  }
  const random = seededRandom(seed);
  const bootstrapped = new Array<number>(samples);
  for (let sampleIndex = 0; sampleIndex < samples; sampleIndex += 1) {
    const resample = new Array<number>(pairedDeltas.length);
    for (let index = 0; index < resample.length; index += 1) {
      resample[index] = pairedDeltas[Math.floor(random() * pairedDeltas.length)]!;
    }
    bootstrapped[sampleIndex] = median(resample);
  }
  bootstrapped.sort((left, right) => left - right);
  return {
    lower: empiricalQuantile(bootstrapped, 0.025),
    upper: empiricalQuantile(bootstrapped, 0.975),
  };
}

function fullCiIsWithinBand(ci: ConfidenceInterval, band: number): boolean {
  return Number.isFinite(ci.lower) && Number.isFinite(ci.upper) && ci.lower >= -band && ci.upper <= band;
}

export function aggregateComparison(
  before: readonly ComparableBenchResult[],
  after: readonly ComparableBenchResult[],
  seed: number,
  bootstrapSamples = 10_000,
): Comparison {
  if (before.length === 0 || before.length !== after.length) {
    throw new Error('before and after must contain the same positive number of paired results');
  }

  const entries = Object.entries(METRICS).map(([name, metric], metricIndex) => {
    const beforeValues = before.map(metric.read);
    const afterValues = after.map(metric.read);
    const deltas = beforeValues.map((value, index) =>
      metric.deltaKind === 'paired-relative'
        ? relativeDelta(value, afterValues[index]!)
        : afterValues[index]! - value,
    );
    const deltaSummary = summarize(deltas);
    const ci = bootstrapMedianCi(deltas, seed + metricIndex * 10_007, bootstrapSamples);
    return [
      name,
      {
        before: summarize(beforeValues),
        after: summarize(afterValues),
        deltaKind: metric.deltaKind,
        deltaMedian: deltaSummary.median,
        deltaMad: deltaSummary.mad,
        deltaMedianCi95: ci,
        pass: fullCiIsWithinBand(ci, 0.03),
      },
    ];
  });
  return Object.fromEntries(entries) as Comparison;
}

export type StatisticalVerdict =
  | 'pass'
  | 'fail'
  | 'not-evaluated-smoke'
  | 'not-evaluated-diagnostic';

export function evaluateStatisticalGate(comparison: Comparison, mode: RunMode): StatisticalVerdict {
  if (mode === 'smoke') return 'not-evaluated-smoke';
  if (mode === 'diagnostic') return 'not-evaluated-diagnostic';
  return Object.values(comparison).every((metric) => metric.pass) ? 'pass' : 'fail';
}
