import { describe, expect, it } from 'vitest';

import { CanvasTraceRecorder } from '../../../src/render-core/trace/CanvasTraceRecorder';
import {
  RECORDER_CORE_GATE_POLICY,
  calculateRecorderCoreSuperblockDelta,
  classifyRecorderCoreGate,
  createBalancedCrossoverOrientations,
  orderStatisticQuantileConfidenceInterval,
  runRecorderCoreOverheadGate,
  validateRecorderCoreValidity,
} from '../../../src/render-core/trace/recorderCoreOverheadGate';

function binomialProbability(
  sampleCount: number,
  successes: number,
  probability: number,
): number {
  let coefficient = 1;
  for (let index = 1; index <= successes; index += 1) {
    coefficient *= (sampleCount - successes + index) / index;
  }
  return (
    coefficient *
    probability ** successes *
    (1 - probability) ** (sampleCount - successes)
  );
}

function binomialRangeProbability(
  sampleCount: number,
  probability: number,
  lowerInclusive: number,
  upperInclusive: number,
): number {
  let total = 0;
  for (
    let successes = lowerInclusive;
    successes <= upperInclusive;
    successes += 1
  ) {
    total += binomialProbability(sampleCount, successes, probability);
  }
  return total;
}

describe('recorder core overhead gate statistics', () => {
  it('pins the narrow batch-mean-per-frame policy and explicit exclusions', () => {
    expect(RECORDER_CORE_GATE_POLICY).toEqual({
      policyVersion: 'causal-profiler-recorder-core-v1',
      timingScope: 'recorder-core-batch-mean-per-frame-v1',
      frameRateHz: 60,
      frameBudgetMs: 1000 / 60,
      gatePercent: 2,
      gateBudgetMs: 1 / 3,
      framesPerObservation: 512,
      recordsPerLightFrame: 2,
      warmupSuperblocks: 8,
      measuredSuperblocks: 128,
      quantile: 0.95,
      confidenceLevel: 0.95,
      ringLimitBytes: 8 * 1024 * 1024,
      exclusions: [
        'session lifecycle',
        'long-session eviction/GC',
        'reference-scene relative overhead',
        'end-to-end application overhead',
      ],
    });
    expect(RECORDER_CORE_GATE_POLICY).not.toHaveProperty(
      'singleFrameP95LatencyMs',
    );
  });

  it('derives the conservative finite p95 order-statistic ranks against an independent binomial oracle', () => {
    const samples = Array.from({ length: 128 }, (_, index) => index - 64);
    const interval = orderStatisticQuantileConfidenceInterval(samples, {
      quantile: 0.95,
      confidenceLevel: 0.95,
    });

    expect(interval).toMatchObject({
      lowerRank: 116,
      upperRank: 127,
      lower: samples[115],
      upper: samples[126],
    });

    const alphaTail = 0.025;
    const lowerOutside = binomialRangeProbability(128, 0.95, 0, 115);
    const nextLowerOutside = binomialRangeProbability(128, 0.95, 0, 116);
    const upperOutside = binomialRangeProbability(128, 0.95, 127, 128);
    const previousUpperOutside = binomialRangeProbability(128, 0.95, 126, 128);
    const coverage = binomialRangeProbability(128, 0.95, 116, 126);

    expect(lowerOutside).toBeLessThanOrEqual(alphaTail);
    expect(nextLowerOutside).toBeGreaterThan(alphaTail);
    expect(upperOutside).toBeLessThanOrEqual(alphaTail);
    expect(previousUpperOutside).toBeGreaterThan(alphaTail);
    expect(interval.coverage).toBeCloseTo(coverage, 12);
    expect(interval.coverage).toBeGreaterThanOrEqual(0.95);
  });

  it('rejects a sample count whose upper p95 confidence bound would be infinite', () => {
    expect(() =>
      orderStatisticQuantileConfidenceInterval(
        Array.from({ length: 20 }, (_, index) => index),
        { quantile: 0.95, confidenceLevel: 0.95 },
      ),
    ).toThrow(/finite upper order-statistic bound/i);
  });

  it('applies exact equality semantics at the one-third millisecond budget', () => {
    const budget = 1 / 3;
    expect(classifyRecorderCoreGate({ lower: -1, upper: budget }, budget)).toBe(
      'pass',
    );
    expect(
      classifyRecorderCoreGate({ lower: budget, upper: budget }, budget),
    ).toBe('pass');
    expect(
      classifyRecorderCoreGate(
        { lower: budget, upper: budget + 0.001 },
        budget,
      ),
    ).toBe('inconclusive');
    expect(
      classifyRecorderCoreGate(
        { lower: budget + Number.EPSILON, upper: budget + 1 },
        budget,
      ),
    ).toBe('fail');
  });

  it('creates a deterministic seeded 64/64 measured orientation permutation rather than simple alternation', () => {
    const first = createBalancedCrossoverOrientations(128, 0xcafef00d);
    const second = createBalancedCrossoverOrientations(128, 0xcafef00d);
    const changed = createBalancedCrossoverOrientations(128, 0xcafef00e);

    expect(first).toEqual(second);
    expect(first).not.toEqual(changed);
    expect(first.filter((orientation) => orientation === 'ABBA')).toHaveLength(
      64,
    );
    expect(first.filter((orientation) => orientation === 'BAAB')).toHaveLength(
      64,
    );
    expect(
      first.every(
        (orientation, index) =>
          orientation === (index % 2 === 0 ? 'ABBA' : 'BAAB'),
      ),
    ).toBe(false);
    expect(() => createBalancedCrossoverOrientations(127, 1)).toThrow(
      /positive even/i,
    );
  });

  it.each([
    ['drops', { drops: 1 }],
    ['records', { admittedRecords: 1023 }],
    ['headroom', { maxSessionEncodedByteOccupancy: 8 * 1024 * 1024 }],
  ] as const)(
    'invalidates otherwise finite evidence when %s violate the fixed policy',
    (_case, override) => {
      const validity = validateRecorderCoreValidity({
        lightBatchCount: 1,
        expectedRecordsPerLightBatch: 1024,
        admittedRecords: 1024,
        encodedBytes: 4096,
        drops: 0,
        maxSessionEncodedByteOccupancy: 4096,
        ringLimitBytes: 8 * 1024 * 1024,
        ...override,
      });
      expect(validity.valid).toBe(false);
      expect(validity.issues).not.toHaveLength(0);
    },
  );
});

describe('recorder core overhead gate execution', () => {
  it('runs fixed warm-up/measured superblocks with real recorder admission and excludes GC/lifecycle cost from clocks', () => {
    let now = 0;
    let garbageCollections = 0;
    let constructed = 0;
    let started = 0;
    let recorded = 0;
    let stopped = 0;

    const result = runRecorderCoreOverheadGate({
      seed: 0xcafef00d,
      clock: () => now,
      collectGarbage: () => {
        garbageCollections += 1;
        now += 10_000;
      },
      createLightRecorder: (options) => {
        constructed += 1;
        now += 100;
        const recorder = new CanvasTraceRecorder({
          ...options,
          encodeRecord(record) {
            now += 1;
            return options.encodeRecord(record);
          },
        });
        return {
          startLight(context) {
            started += 1;
            now += 100;
            recorder.startLight(context);
          },
          record(input) {
            recorded += 1;
            return recorder.record(input);
          },
          stop() {
            stopped += 1;
            now += 100;
            return recorder.stop();
          },
        };
      },
    });

    const totalSuperblocks = 8 + 128;
    expect(result.warmupSuperblocks).toHaveLength(8);
    expect(result.measuredSuperblocks).toHaveLength(128);
    expect(result.orientationBalance).toEqual({ ABBA: 64, BAAB: 64 });
    expect(garbageCollections).toBe(totalSuperblocks * 4);
    expect(constructed).toBe(totalSuperblocks * 2);
    expect(started).toBe(totalSuperblocks * 2);
    expect(stopped).toBe(totalSuperblocks * 2);
    expect(recorded).toBe(totalSuperblocks * 2 * 512 * 2);
    expect(
      result.measuredSuperblocks.every(
        ({ observations }) =>
          observations
            .filter(({ mode }) => mode === 'off')
            .every(({ durationMs }) => durationMs === 0) &&
          observations
            .filter(({ mode }) => mode === 'light')
            .every(({ durationMs }) => durationMs === 1024),
      ),
    ).toBe(true);
    expect(result.p95BatchMeanPerFrameDeltaMs).toBe(2);
    expect(result.ci95).toMatchObject({ lower: 2, upper: 2 });
    expect(result.status).toBe('fail');
    expect(result.validity).toMatchObject({
      valid: true,
      lightBatchCount: 256,
      expectedRecordsPerLightBatch: 1024,
      admittedRecords: 256 * 1024,
      drops: 0,
      ringLimitBytes: 8 * 1024 * 1024,
    });
    expect(result.validity.encodedBytes).toBeGreaterThan(0);
    expect(result.validity.maxSessionEncodedByteOccupancy).toBeLessThan(
      result.validity.ringLimitBytes,
    );
    expect(result.exclusions).toEqual(RECORDER_CORE_GATE_POLICY.exclusions);
  });

  it.each(['ABBA', 'BAAB'] as const)(
    'cancels a linear temporal drift inside an %s superblock',
    (orientation) => {
      const sequence =
        orientation === 'ABBA'
          ? (['off', 'light', 'light', 'off'] as const)
          : (['light', 'off', 'off', 'light'] as const);
      const observations = sequence.map((mode, index) => ({
        mode,
        durationMs: 100 + index * 7 + (mode === 'light' ? 5 : 0),
      }));
      const result = calculateRecorderCoreSuperblockDelta(
        orientation,
        observations,
        512,
      );
      expect(result).toBeCloseTo(5 / 512, 12);
    },
  );
});
