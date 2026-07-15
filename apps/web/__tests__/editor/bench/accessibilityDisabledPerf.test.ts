import { describe, expect, it } from 'vitest';
import {
  aggregateComparison,
  assertDisabledAccessibilityRoot,
  assertExpectedCommit,
  bootstrapMedianCi,
  buildPairedOrder,
  createEmptyCheckpoint,
  evaluateStatisticalGate,
  nextMissingPair,
  parseRunnerArgs,
  relativeDelta,
  summarize,
  validateCheckpoint,
  validateTargetSample,
  type ComparableBenchResult,
  type BrowserFingerprint,
  type PairedSample,
  type RunnerConfig,
} from '../../../scripts/canvas-accessibility-perf.js';

function result(openTimeMs: number, idle: readonly number[]): ComparableBenchResult {
  return {
    openTimeMs,
    scenarios: {
      idle: {
        count: idle[0]!,
        meanMs: idle[1]!,
        p50: idle[2]!,
        p95: idle[3]!,
        p99: idle[4]!,
        over16: idle[5]!,
        over33: idle[6]!,
      },
    },
  };
}

describe('canvas accessibility disabled performance comparison', () => {
  it('uses deterministic randomized ABBA ordering for paired replicates', () => {
    const first = buildPairedOrder(10, 73);
    const again = buildPairedOrder(10, 73);

    expect(first).toEqual(again);
    expect(first).toHaveLength(10);
    for (let offset = 0; offset + 3 < first.length; offset += 4) {
      const block = first.slice(offset, offset + 4);
      expect(block).toEqual([block[0], block[0] === 'before-first' ? 'after-first' : 'before-first', block[0] === 'before-first' ? 'after-first' : 'before-first', block[0]]);
    }
  });

  it('defaults to 20 cold replicates and permits an explicit smoke override', () => {
    const required = [
      '--before-url=http://localhost:4100',
      '--after-url=http://localhost:4200',
      '--before-commit=before-sha',
      '--after-commit=after-sha',
      '--output=.tmp/perf.json',
    ];

    expect(parseRunnerArgs(required)).toMatchObject({
      replicates: 20,
      temperature: 'cold',
      scenes: ['mixed-1k', 'mixed-10k', 'flat-100k'],
    });
    expect(
      parseRunnerArgs([
        '--before-url=http://localhost:4100',
        '--after-url=http://localhost:4200',
        '--before-commit=before-sha',
        '--after-commit=after-sha',
        '--smoke',
      ]),
    ).toMatchObject({ replicates: 1, beforeCommit: 'before-sha', afterCommit: 'after-sha', output: null });
    expect(parseRunnerArgs([...required, '--reps=24', '--temperature=warm'])).toMatchObject({
      replicates: 24,
      temperature: 'warm',
    });
  });

  it('supports a bounded non-gating diagnostic mode including A/A commits', () => {
    const args = [
      '--before-url=http://localhost:4100',
      '--after-url=http://localhost:4200',
      '--before-commit=same-source',
      '--after-commit=same-source',
      '--diagnostic',
      '--reps=4',
      '--output=.tmp/diagnostic.json',
    ];

    expect(parseRunnerArgs(args)).toMatchObject({
      mode: 'diagnostic',
      replicates: 4,
      browserLifetime: 'run',
    });
    expect(parseRunnerArgs([...args, '--browser-lifetime=target'])).toMatchObject({
      browserLifetime: 'target',
    });
    expect(() => parseRunnerArgs(args.filter((arg) => arg !== '--reps=4'))).toThrow(
      '--diagnostic requires --reps',
    );
    expect(() => parseRunnerArgs(args.map((arg) => (arg === '--reps=4' ? '--reps=3' : arg)))).toThrow(
      'between 4 and 19',
    );
    expect(() => parseRunnerArgs(args.map((arg) => (arg === '--reps=4' ? '--reps=20' : arg)))).toThrow(
      'between 4 and 19',
    );
    expect(() => parseRunnerArgs(args.filter((arg) => !arg.startsWith('--output=')))).toThrow(
      '--output is required',
    );
    expect(() => parseRunnerArgs([...args, '--smoke'])).toThrow('mutually exclusive');
    expect(() => parseRunnerArgs([...args, '--browser-lifetime=process'])).toThrow(
      '--browser-lifetime must be run or target',
    );
  });

  it('fails closed when any comparison could target the same or unidentified build', () => {
    const urls = ['--before-url=http://localhost:4100', '--after-url=http://localhost:4200'];

    expect(() => parseRunnerArgs(urls)).toThrow('--before-commit is required');
    expect(() =>
      parseRunnerArgs([...urls, '--before-commit=same', '--after-commit=same']),
    ).toThrow('commit identities must be distinct');
    expect(() =>
      parseRunnerArgs([
        '--before-url=http://localhost:4100',
        '--after-url=http://localhost:4100/',
        '--before-commit=before',
        '--after-commit=after',
      ]),
    ).toThrow('base URLs must be distinct');
    expect(() => parseRunnerArgs([...urls, '--smoke'])).toThrow('--before-commit is required');
    expect(() =>
      parseRunnerArgs([
        ...urls,
        '--before-commit=same',
        '--after-commit=same',
        '--smoke',
      ]),
    ).toThrow('commit identities must be distinct');
    expect(() =>
      parseRunnerArgs([
        '--before-url=http://localhost:4100',
        '--after-url=http://localhost:4100',
        '--before-commit=before',
        '--after-commit=after',
        '--smoke',
      ]),
    ).toThrow('base URLs must be distinct');
    expect(() =>
      parseRunnerArgs([
        ...urls,
        '--before-commit=before',
        '--after-commit=after',
      ]),
    ).toThrow('--output is required');
  });

  it('fails immediately when disabled mode exposes any accessibility root', () => {
    expect(assertDisabledAccessibilityRoot(0)).toEqual({ rootCount: 0, descendantCount: 0 });
    expect(() => assertDisabledAccessibilityRoot(1)).toThrow('roots=1');
  });

  it('validates an exact checkpoint and resumes at the next unfinished pair', () => {
    const config = parseRunnerArgs([
      '--before-url=http://localhost:4100',
      '--after-url=http://localhost:4200',
      '--before-commit=before',
      '--after-commit=after',
      '--output=.tmp/perf.json',
      '--scenes=mixed-1k',
    ]);
    const checkpoint = createEmptyCheckpoint(config, browserFingerprint());
    expect(nextMissingPair(checkpoint)).toEqual({ sceneIndex: 0, scene: 'mixed-1k', replicate: 0 });

    checkpoint.scenes[0]!.pairs.push(pair(config, 'mixed-1k', 0));
    const resumed = validateCheckpoint(structuredClone(checkpoint), config, browserFingerprint());

    expect(resumed).toEqual(checkpoint);
    expect(nextMissingPair(resumed)).toEqual({ sceneIndex: 0, scene: 'mixed-1k', replicate: 1 });
  });

  it('fails closed for mismatched or corrupt checkpoints', () => {
    const config = parseRunnerArgs([
      '--before-url=http://localhost:4100',
      '--after-url=http://localhost:4200',
      '--before-commit=before',
      '--after-commit=after',
      '--output=.tmp/perf.json',
      '--scenes=mixed-1k',
    ]);
    const checkpoint = createEmptyCheckpoint(config, browserFingerprint());

    expect(() => validateCheckpoint(null, config, browserFingerprint())).toThrow('checkpoint');
    expect(() =>
      validateCheckpoint(checkpoint, { ...config, seed: config.seed + 1 }, browserFingerprint()),
    ).toThrow(
      'configuration does not exactly match',
    );
    expect(() =>
      validateCheckpoint(checkpoint, config, { ...browserFingerprint(), version: 'other' }),
    ).toThrow('browser fingerprint does not exactly match');
    expect(() =>
      validateCheckpoint(
        checkpoint,
        config,
        { ...browserFingerprint(), cpuModel: 'different-cpu' },
      ),
    ).toThrow('browser fingerprint does not exactly match');

    expect(() =>
      validateCheckpoint(
        { ...checkpoint, artifactKind: 'final-report' },
        config,
        browserFingerprint(),
      ),
    ).toThrow('final report cannot be resumed');

    checkpoint.scenes[0]!.pairs.push(pair(config, 'mixed-1k', 1));
    expect(() => validateCheckpoint(checkpoint, config, browserFingerprint())).toThrow(
      'expected replicate 0',
    );
  });

  it('requires every measured target to report its exact expected commit', () => {
    expect(() => assertExpectedCommit('actual-sha', 'expected-sha', 'before')).toThrow(
      'before reported commit "actual-sha"; expected "expected-sha"',
    );
    expect(() => assertExpectedCommit('expected-sha', 'expected-sha', 'before')).not.toThrow();
    expect(() => assertExpectedCommit('unknown', null, 'before')).not.toThrow();
  });

  it('rejects invalid live and checkpoint BenchResults before they can compare equal', () => {
    const config = parseRunnerArgs([
      '--before-url=http://localhost:4100',
      '--after-url=http://localhost:4200',
      '--before-commit=before',
      '--after-commit=after',
      '--output=.tmp/perf.json',
      '--scenes=mixed-1k',
    ]);
    const valid = pair(config, 'mixed-1k', 0).before;
    expect(() => validateTargetSample(valid, 'mixed-1k', 'before', config)).not.toThrow();

    const negative = structuredClone(valid);
    negative.result.openTimeMs = -1;
    expect(() => validateTargetSample(negative, 'mixed-1k', 'before', config)).toThrow(
      'non-negative finite number',
    );

    const unordered = structuredClone(valid);
    unordered.result.scenarios.idle.p50 = 20;
    unordered.result.scenarios.idle.p95 = 10;
    expect(() => validateTargetSample(unordered, 'mixed-1k', 'before', config)).toThrow(
      'p50 <= p95 <= p99',
    );

    const invalidCounts = structuredClone(valid);
    invalidCounts.result.scenarios.idle.over33 = 4;
    invalidCounts.result.scenarios.idle.over16 = 3;
    expect(() => validateTargetSample(invalidCounts, 'mixed-1k', 'before', config)).toThrow(
      '0 <= over33 <= over16 <= count',
    );

    const wrongIdentity = structuredClone(valid);
    wrongIdentity.result.sceneId = 'wrong-scene';
    expect(() => validateTargetSample(wrongIdentity, 'mixed-1k', 'before', config)).toThrow(
      'identity is invalid',
    );

    const wrongCommit = structuredClone(valid);
    wrongCommit.result.env.commit = 'wrong-commit';
    expect(() => validateTargetSample(wrongCommit, 'mixed-1k', 'before', config)).toThrow(
      'expected "before"',
    );

    const enabledAccessibility = structuredClone(valid);
    enabledAccessibility.accessibility.rootCount = 1;
    expect(() => validateTargetSample(enabledAccessibility, 'mixed-1k', 'before', config)).toThrow(
      'disabled invariant',
    );

    const equallyInvalidBefore = structuredClone(valid);
    const equallyInvalidAfter = structuredClone(valid);
    equallyInvalidBefore.result.scenarios.idle.meanMs = -5;
    equallyInvalidAfter.result.scenarios.idle.meanMs = -5;
    equallyInvalidAfter.result.env.commit = config.afterCommit!;
    expect(() => {
      validateTargetSample(equallyInvalidBefore, 'mixed-1k', 'before', config);
      validateTargetSample(equallyInvalidAfter, 'mixed-1k', 'after', config);
      return aggregateComparison([equallyInvalidBefore.result], [equallyInvalidAfter.result], 17, 100);
    }).toThrow('non-negative finite number');
  });

  it('reports median and MAD without averaging replicates', () => {
    expect(summarize([1, 2, 100, 3, 4])).toEqual({ median: 3, mad: 1 });
  });

  it('defines zero-to-zero as no relative change and zero-to-positive as a failure', () => {
    expect(relativeDelta(0, 0)).toBe(0);
    expect(relativeDelta(0, 1)).toBe(Number.POSITIVE_INFINITY);
    expect(relativeDelta(100, 103)).toBeCloseTo(0.03);
  });

  it('bootstraps a deterministic 95% CI of the paired median', () => {
    const a = bootstrapMedianCi([0.01, 0.02, 0.03, 0.04], 991, 2_000);
    const b = bootstrapMedianCi([0.01, 0.02, 0.03, 0.04], 991, 2_000);

    expect(a).toEqual(b);
    expect(a.lower).toBeLessThanOrEqual(a.upper);
  });

  it('keeps every idle metric separate and passes only when the full CI is in ±3%', () => {
    const before = [
      result(100, [300, 10, 10, 11, 12, 5, 1]),
      result(200, [400, 20, 20, 21, 22, 6, 2]),
    ];
    const after = [
      result(101, [303, 10.1, 10.1, 11.11, 12.12, 5.05, 1.01]),
      result(202, [404, 20.2, 20.2, 21.21, 22.22, 6.06, 2.02]),
    ];

    const comparison = aggregateComparison(before, after, 17, 500);

    expect(Object.keys(comparison)).toEqual([
      'openTimeMs',
      'idleMeanMs',
      'idleP50Ms',
      'idleP95Ms',
      'idleP99Ms',
      'idleOver16Rate',
      'idleOver33Rate',
    ]);
    expect(Object.values(comparison).every((metric) => metric.pass)).toBe(true);

    const outside = aggregateComparison(
      before,
      before.map((sample) => ({ ...sample, openTimeMs: sample.openTimeMs * 1.04 })),
      17,
      500,
    );
    expect(outside.openTimeMs.deltaKind).toBe('paired-relative');
    expect(outside.openTimeMs.deltaMedian).toBeCloseTo(0.04);
    expect(outside.openTimeMs.pass).toBe(false);
  });

  it('compares threshold rates by absolute percentage-point delta, not relative change', () => {
    const before = [result(100, [100, 10, 10, 11, 12, 1, 0])];
    const after = [result(100, [100, 10, 10, 11, 12, 2, 0])];

    const metric = aggregateComparison(before, after, 17, 100).idleOver16Rate;

    expect(metric.deltaKind).toBe('paired-absolute');
    expect(metric.deltaMedian).toBeCloseTo(0.01);
    expect(metric.deltaMad).toBe(0);
    expect(metric.pass).toBe(true);
  });

  it('fails closed when an idle result has no frames', () => {
    const empty = result(100, [0, 0, 0, 0, 0, 0, 0]);

    expect(() => aggregateComparison([empty], [empty], 17, 100)).toThrow('idle frame count');
  });

  it('never treats a one-replicate smoke run as statistical equivalence', () => {
    const identical = aggregateComparison(
      [result(100, [300, 10, 10, 11, 12, 5, 1])],
      [result(100, [300, 10, 10, 11, 12, 5, 1])],
      17,
      100,
    );

    expect(evaluateStatisticalGate(identical, 'smoke')).toBe('not-evaluated-smoke');
    expect(evaluateStatisticalGate(identical, 'diagnostic')).toBe('not-evaluated-diagnostic');
    expect(evaluateStatisticalGate(identical, 'full')).toBe('pass');
  });
});

function pair(config: RunnerConfig, scene: string, replicate: number): PairedSample {
  const sample = (commit: string) => ({
    result: {
      ...result(100, [300, 10, 10, 11, 12, 5, 1]),
      sceneId: scene,
      env: { ua: 'test', dpr: 1, date: '2026-01-01T00:00:00.000Z', commit },
    },
    accessibility: { rootCount: 0, descendantCount: 0 },
  });
  return {
    replicate,
    order: buildPairedOrder(config.replicates, config.seed)[replicate]!,
    before: sample(config.beforeCommit!),
    after: sample(config.afterCommit!),
  };
}

function browserFingerprint(): BrowserFingerprint {
  return {
    channel: 'chromium',
    launchArgs: ['--exact-test-arg'],
    version: '148.0.0.0',
    nodeVersion: 'v22.22.0',
    platform: 'darwin',
    arch: 'arm64',
    osRelease: '25.5.0',
    playwrightVersion: '1.60.0',
    chromiumExecutablePath: '/playwright/chromium',
    cpuModel: 'Test CPU',
    logicalCpuCount: 10,
    totalMemoryBytes: 34_359_738_368,
  };
}
