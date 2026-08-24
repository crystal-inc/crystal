import { describe, expect, it } from 'vitest';

import {
  bootstrapAdjacentSuperblockP95ConfidenceInterval,
  bootstrapPairedP95ConfidenceInterval,
  classifyTraceOverheadGate,
  extendTraceOverheadHarness,
  groupAdjacentTraceOverheadSuperblocks,
  nearestRankPercentile,
  runBoundedTraceOverheadGate,
  runTraceOverheadHarness,
  summarizeDurations,
  type TraceOverheadPair,
  type TraceOverheadSweep,
} from '../../../src/render-core/trace/traceOverheadHarness';
import { CanvasTraceRecorder } from '../../../src/render-core/trace/CanvasTraceRecorder';

function pair(
  sweepIndex: number,
  caseIndex: number,
  caseId: string,
  offDurationMs: number,
  lightDurationMs: number,
): TraceOverheadPair {
  return {
    sweepIndex,
    caseIndex,
    caseId,
    executionOrder: ['off', 'light'],
    off: { durationMs: offDurationMs, allocations: null },
    light: {
      durationMs: lightDurationMs,
      allocations: null,
      profilerEncodedBytes: 0,
      profilerDrops: 0,
    },
  };
}

function sweep(
  sweepIndex: number,
  pairs: readonly TraceOverheadPair[],
): TraceOverheadSweep {
  return { sweepIndex, pairs };
}

describe('trace overhead harness execution', () => {
  it('reports the approved adjacent-superblock interval from its public aggregate', async () => {
    let now = 0;
    const durations = [
      { off: 1, light: 100 },
      { off: 100, light: 1 },
      { off: 1_000, light: 2_000 },
      { off: 2_000, light: 1_000 },
    ] as const;

    const result = await runTraceOverheadHarness({
      repetitions: 4,
      warmups: 0,
      caseIds: ['case'],
      bootstrapResamples: 512,
      bootstrapSeed: 0x10203040,
      clock: () => now,
      workload: ({ mode, sweepIndex }) => {
        now += durations[sweepIndex]![mode];
      },
    });

    expect(result.paired.ci95).toEqual({ lower: 0, upper: 0 });
  });

  it('balances pair order, isolates warm-up, and never constructs a recorder for OFF', async () => {
    let now = 0;
    const calls: string[] = [];
    const recorderCalls = {
      constructed: 0,
      started: 0,
      recorded: 0,
      stopped: 0,
    };

    const result = await runTraceOverheadHarness({
      repetitions: 4,
      warmups: 2,
      caseIds: ['alpha', 'beta'],
      bootstrapResamples: 32,
      bootstrapSeed: 7,
      clock: () => now,
      workload: ({ mode, phase, sweepIndex, caseIndex, caseId }) => {
        calls.push(`${phase}:${sweepIndex}:${caseIndex}:${caseId}:${mode}`);
        now += mode === 'off' ? 10 : 11;
        return { allocations: mode === 'off' ? 4 : 5 };
      },
      createLightRecorder: (options) => {
        recorderCalls.constructed += 1;
        const recorder = new CanvasTraceRecorder(options);
        return {
          startLight(context) {
            recorderCalls.started += 1;
            recorder.startLight(context);
          },
          record(input) {
            recorderCalls.recorded += 1;
            return recorder.record(input);
          },
          stop() {
            recorderCalls.stopped += 1;
            return recorder.stop();
          },
        };
      },
    });

    expect(calls).toEqual([
      'warmup:0:0:alpha:off',
      'warmup:0:1:beta:off',
      'warmup:0:0:alpha:light',
      'warmup:0:1:beta:light',
      'warmup:1:0:alpha:light',
      'warmup:1:1:beta:light',
      'warmup:1:0:alpha:off',
      'warmup:1:1:beta:off',
      'measured:0:0:alpha:off',
      'measured:0:1:beta:off',
      'measured:0:0:alpha:light',
      'measured:0:1:beta:light',
      'measured:1:0:alpha:light',
      'measured:1:1:beta:light',
      'measured:1:0:alpha:off',
      'measured:1:1:beta:off',
      'measured:2:0:alpha:off',
      'measured:2:1:beta:off',
      'measured:2:0:alpha:light',
      'measured:2:1:beta:light',
      'measured:3:0:alpha:light',
      'measured:3:1:beta:light',
      'measured:3:0:alpha:off',
      'measured:3:1:beta:off',
    ]);
    expect(recorderCalls).toEqual({
      constructed: 6,
      started: 6,
      recorded: 24,
      stopped: 6,
    });
    expect(result.caseIds).toEqual(['alpha', 'beta']);
    expect(result.warmupSweeps).toHaveLength(2);
    expect(result.sweeps).toHaveLength(4);
    expect(
      result.warmupSweeps.map(({ pairs }) =>
        pairs.map(({ caseId, off, light }) => [
          caseId,
          off.durationMs,
          light.durationMs,
        ]),
      ),
    ).toEqual([
      [
        ['alpha', 10, 11],
        ['beta', 10, 11],
      ],
      [
        ['alpha', 10, 11],
        ['beta', 10, 11],
      ],
    ]);
    expect(
      result.sweeps.flatMap(({ pairs }) =>
        pairs.map(({ off, light }) => [off.durationMs, light.durationMs]),
      ),
    ).toEqual(Array.from({ length: 8 }, () => [10, 11]));
    expect(result.allocations).toEqual({
      off: { sampleCount: 8, median: 4, p95: 4 },
      light: { sampleCount: 8, median: 5, p95: 5 },
    });
    expect(result.profiler.encodedBytes).toBeGreaterThan(0);
    expect(result.profiler.drops).toBe(0);
  });

  it.each([4, 6, 8] as const)(
    'gives every case equal AB/BA counts at the %i-sweep verdict',
    async (repetitions) => {
      let now = 0;
      const result = await runTraceOverheadHarness({
        repetitions,
        warmups: 0,
        caseIds: ['alpha', 'beta'],
        bootstrapResamples: 8,
        bootstrapSeed: 1,
        clock: () => now,
        workload: () => {
          now += 1;
        },
      });

      for (const caseId of result.caseIds) {
        const orders = result.sweeps.map(
          (sweep) =>
            sweep.pairs.find((candidate) => candidate.caseId === caseId)!
              .executionOrder,
        );
        expect(orders.filter(([first]) => first === 'off')).toHaveLength(
          repetitions / 2,
        );
        expect(orders.filter(([first]) => first === 'light')).toHaveLength(
          repetitions / 2,
        );
      }
    },
  );

  it('times only per-case work and LIGHT records while setup, teardown, and sweep lifecycle remain outside the clock', async () => {
    let now = 0;
    const stabilizations: string[] = [];
    const workloads: string[] = [];
    const teardowns: string[] = [];
    const events: string[] = [];
    let activeObservation = '';
    const result = await runTraceOverheadHarness({
      repetitions: 2,
      warmups: 0,
      caseIds: ['alpha', 'beta'],
      bootstrapResamples: 8,
      bootstrapSeed: 2,
      clock: () => now,
      beforeObservation: ({ mode, sweepIndex, caseIndex, caseId }) => {
        activeObservation = `${mode}:${sweepIndex}:${caseIndex}:${caseId}`;
        stabilizations.push(activeObservation);
        events.push(`before:${activeObservation}`);
        now += 50;
      },
      workload: ({ mode, sweepIndex, caseIndex, caseId }) => {
        const observation = `${mode}:${sweepIndex}:${caseIndex}:${caseId}`;
        workloads.push(observation);
        events.push(`work:${observation}`);
        now += mode === 'off' ? 10 : 20;
      },
      afterObservation: ({ mode, sweepIndex, caseIndex, caseId }) => {
        const observation = `${mode}:${sweepIndex}:${caseIndex}:${caseId}`;
        teardowns.push(observation);
        events.push(`after:${observation}`);
        activeObservation = '';
        now += 75;
      },
      createLightRecorder: (options) => {
        now += 100;
        const recorder = new CanvasTraceRecorder(options);
        return {
          startLight(context) {
            now += 100;
            recorder.startLight(context);
          },
          record(input) {
            events.push(`record:${activeObservation}:${input.kind}`);
            now += 1;
            return recorder.record(input);
          },
          stop() {
            now += 100;
            return recorder.stop();
          },
        };
      },
    });

    expect(
      result.sweeps.flatMap(({ pairs }) =>
        pairs.map(({ off, light }) => [off.durationMs, light.durationMs]),
      ),
    ).toEqual(Array.from({ length: 4 }, () => [10, 22]));
    expect(stabilizations).toEqual(workloads);
    expect(teardowns).toEqual(workloads);
    expect(stabilizations).toHaveLength(8);
    expect(events).toEqual([
      'before:off:0:0:alpha',
      'work:off:0:0:alpha',
      'after:off:0:0:alpha',
      'before:off:0:1:beta',
      'work:off:0:1:beta',
      'after:off:0:1:beta',
      'before:light:0:0:alpha',
      'record:light:0:0:alpha:trace-context',
      'work:light:0:0:alpha',
      'record:light:0:0:alpha:frame-summary',
      'after:light:0:0:alpha',
      'before:light:0:1:beta',
      'record:light:0:1:beta:trace-context',
      'work:light:0:1:beta',
      'record:light:0:1:beta:frame-summary',
      'after:light:0:1:beta',
      'before:light:1:0:alpha',
      'record:light:1:0:alpha:trace-context',
      'work:light:1:0:alpha',
      'record:light:1:0:alpha:frame-summary',
      'after:light:1:0:alpha',
      'before:light:1:1:beta',
      'record:light:1:1:beta:trace-context',
      'work:light:1:1:beta',
      'record:light:1:1:beta:frame-summary',
      'after:light:1:1:beta',
      'before:off:1:0:alpha',
      'work:off:1:0:alpha',
      'after:off:1:0:alpha',
      'before:off:1:1:beta',
      'work:off:1:1:beta',
      'after:off:1:1:beta',
    ]);
    expect(result.stabilizerConfigured).toBe(true);
    expect(result.teardownConfigured).toBe(true);
  });

  it('extends a cumulative prefix without rerunning warm-up or resetting absolute parity', async () => {
    let now = 0;
    const calls: string[] = [];
    const options = {
      warmups: 1,
      caseIds: ['alpha', 'beta'],
      bootstrapResamples: 32,
      bootstrapSeed: 9,
      clock: () => now,
      workload: ({
        mode,
        phase,
        sweepIndex,
        caseIndex,
      }: {
        mode: 'off' | 'light';
        phase: 'warmup' | 'measured';
        sweepIndex: number;
        caseIndex: number;
      }) => {
        calls.push(`${phase}:${sweepIndex}:${caseIndex}:${mode}`);
        now += mode === 'off' ? 10 + caseIndex : 11 + caseIndex;
      },
    } as const;

    const atFour = await runTraceOverheadHarness({
      ...options,
      repetitions: 4,
    });
    const atFourSnapshot = JSON.stringify(atFour);
    const atSix = await extendTraceOverheadHarness(atFour, {
      ...options,
      repetitions: 6,
    });
    const atSixSnapshot = JSON.stringify(atSix);
    const atEight = await extendTraceOverheadHarness(atSix, {
      ...options,
      repetitions: 8,
    });

    expect(JSON.stringify(atFour)).toBe(atFourSnapshot);
    expect(JSON.stringify(atSix)).toBe(atSixSnapshot);
    expect(calls.filter((call) => call.startsWith('warmup:'))).toHaveLength(4);
    expect(calls.filter((call) => call.startsWith('measured:'))).toHaveLength(
      32,
    );
    for (let sweepIndex = 0; sweepIndex < 8; sweepIndex += 1) {
      expect(
        calls.filter((call) => call.startsWith(`measured:${sweepIndex}:`)),
      ).toHaveLength(4);
    }
    expect(atEight.sweeps.map(({ sweepIndex }) => sweepIndex)).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7,
    ]);

    let oneShotNow = 0;
    const oneShot = await runTraceOverheadHarness({
      ...options,
      repetitions: 8,
      clock: () => oneShotNow,
      workload: ({ mode, caseIndex }) => {
        oneShotNow += mode === 'off' ? 10 + caseIndex : 11 + caseIndex;
      },
    });
    expect(atEight).toEqual(oneShot);
  });

  it('rejects mismatched incremental configuration and malformed sweep prefixes', async () => {
    let now = 0;
    const options = {
      warmups: 1,
      caseIds: ['alpha', 'beta'],
      bootstrapResamples: 8,
      bootstrapSeed: 4,
      clock: () => now,
      workload: ({ mode }: { mode: 'off' | 'light' }) => {
        now += mode === 'off' ? 1 : 2;
      },
    } as const;
    const prior = await runTraceOverheadHarness({
      ...options,
      repetitions: 4,
    });

    await expect(
      extendTraceOverheadHarness(prior, {
        ...options,
        repetitions: 6,
        caseIds: ['alpha', 'changed'],
      }),
    ).rejects.toThrow(/incremental.*case IDs/i);
    await expect(
      extendTraceOverheadHarness(prior, {
        ...options,
        repetitions: 6,
        bootstrapSeed: 5,
      }),
    ).rejects.toThrow(/incremental.*bootstrap seed/i);
    await expect(
      extendTraceOverheadHarness(prior, {
        ...options,
        repetitions: 6,
        warmups: 2,
      }),
    ).rejects.toThrow(/incremental.*warmups/i);
    await expect(
      extendTraceOverheadHarness(prior, {
        ...options,
        repetitions: 6,
        beforeObservation: () => undefined,
      }),
    ).rejects.toThrow(/incremental.*stabilizer/i);
    await expect(
      extendTraceOverheadHarness(prior, {
        ...options,
        repetitions: 6,
        afterObservation: () => undefined,
      }),
    ).rejects.toThrow(/incremental.*teardown/i);
    await expect(
      extendTraceOverheadHarness(prior, {
        ...options,
        repetitions: 4,
      }),
    ).rejects.toThrow(/incremental.*greater/i);

    const malformed = {
      ...prior,
      sweeps: [
        ...prior.sweeps.slice(0, 3),
        { ...prior.sweeps[3]!, sweepIndex: 0 },
      ],
    };
    await expect(
      extendTraceOverheadHarness(malformed, {
        ...options,
        repetitions: 6,
      }),
    ).rejects.toThrow(/sweep indices.*absolute contiguous prefix/i);
  });

  it('reports exact measured LIGHT encoded bytes and drops from the real recorder', async () => {
    let now = 0;
    let measuredEncodedBytes = 0;

    const result = await runTraceOverheadHarness({
      repetitions: 2,
      warmups: 1,
      caseIds: ['alpha', 'beta'],
      bootstrapResamples: 16,
      bootstrapSeed: 11,
      clock: () => now,
      workload: ({ mode }) => {
        now += mode === 'off' ? 100 : 101;
      },
      createLightRecorder: (options, observation) => {
        const recorder = new CanvasTraceRecorder({
          ...options,
          encodeRecord(record) {
            const encoded = options.encodeRecord(record);
            if (observation.phase === 'measured') {
              measuredEncodedBytes += encoded.byteLength;
            }
            return encoded;
          },
        });
        return recorder;
      },
    });

    expect(result.profiler).toEqual({
      encodedBytes: measuredEncodedBytes,
      drops: 0,
    });
    expect(
      result.sweeps
        .flatMap(({ pairs }) => pairs)
        .every(({ light }) => light.profilerEncodedBytes > 0),
    ).toBe(true);
    expect(
      result.sweeps
        .flatMap(({ pairs }) => pairs)
        .every(({ light }) => light.profilerDrops === 0),
    ).toBe(true);
  });

  it('rejects invalid inputs and non-finite or decreasing clock readings', async () => {
    const valid = {
      repetitions: 2,
      warmups: 0,
      bootstrapResamples: 8,
      bootstrapSeed: 1,
      workload: () => undefined,
    } as const;

    await expect(
      runTraceOverheadHarness({ ...valid, repetitions: 0, clock: () => 0 }),
    ).rejects.toThrow(/repetitions.*positive integer/i);
    await expect(
      runTraceOverheadHarness({ ...valid, repetitions: 3, clock: () => 0 }),
    ).rejects.toThrow(/repetitions.*even/i);
    await expect(
      runTraceOverheadHarness({ ...valid, clock: () => Number.NaN }),
    ).rejects.toThrow(/clock.*finite non-negative/i);
    await expect(
      runTraceOverheadHarness({ ...valid, caseIds: [], clock: () => 0 }),
    ).rejects.toThrow(/case IDs.*non-empty/i);
    await expect(
      runTraceOverheadHarness({
        ...valid,
        caseIds: ['duplicate', 'duplicate'],
        clock: () => 0,
      }),
    ).rejects.toThrow(/case IDs.*unique/i);
    await expect(
      runTraceOverheadHarness({
        ...valid,
        caseIds: Array.from({ length: 65 }, (_, index) => `case-${index}`),
        clock: () => 0,
      }),
    ).rejects.toThrow(/case IDs.*at most 64/i);

    const readings = [5, 4];
    await expect(
      runTraceOverheadHarness({ ...valid, clock: () => readings.shift()! }),
    ).rejects.toThrow(/clock.*monotonic/i);
  });

  it('stops an active LIGHT recorder when the workload fails', async () => {
    let constructed = 0;
    let stopped = 0;
    const teardowns: string[] = [];
    await expect(
      runTraceOverheadHarness({
        repetitions: 2,
        warmups: 0,
        bootstrapResamples: 8,
        bootstrapSeed: 1,
        clock: () => 1,
        workload: ({ mode }) => {
          if (mode === 'light') throw new Error('workload failed');
        },
        afterObservation: ({ mode }) => {
          teardowns.push(mode);
        },
        createLightRecorder: (options) => {
          constructed += 1;
          const recorder = new CanvasTraceRecorder(options);
          return {
            startLight: (context) => recorder.startLight(context),
            record: (input) => recorder.record(input),
            stop: () => {
              stopped += 1;
              return recorder.stop();
            },
          };
        },
      }),
    ).rejects.toThrow('workload failed');
    expect(constructed).toBe(1);
    expect(stopped).toBe(1);
    expect(teardowns).toEqual(['off', 'light']);
  });

  it('tears down exactly once and stops LIGHT when a timed record fails', async () => {
    let stopped = 0;
    const teardowns: string[] = [];
    await expect(
      runTraceOverheadHarness({
        repetitions: 2,
        warmups: 0,
        bootstrapResamples: 8,
        bootstrapSeed: 1,
        clock: () => 1,
        workload: () => undefined,
        afterObservation: ({ mode }) => {
          teardowns.push(mode);
        },
        createLightRecorder: (options) => {
          const recorder = new CanvasTraceRecorder(options);
          let records = 0;
          return {
            startLight: (context) => recorder.startLight(context),
            record: (input) => {
              records += 1;
              if (records === 2) throw new Error('record failed');
              return recorder.record(input);
            },
            stop: () => {
              stopped += 1;
              return recorder.stop();
            },
          };
        },
      }),
    ).rejects.toThrow('record failed');
    expect(teardowns).toEqual(['off', 'light']);
    expect(stopped).toBe(1);
  });

  it('never constructs a recorder when an OFF mode pass fails', async () => {
    let constructed = 0;
    const teardowns: string[] = [];
    await expect(
      runTraceOverheadHarness({
        repetitions: 2,
        warmups: 0,
        caseIds: ['alpha', 'beta'],
        bootstrapResamples: 8,
        bootstrapSeed: 1,
        clock: () => 1,
        workload: ({ mode, caseId }) => {
          if (mode === 'off' && caseId === 'beta') {
            throw new Error('OFF workload failed');
          }
        },
        afterObservation: ({ mode, caseId }) => {
          teardowns.push(`${mode}:${caseId}`);
        },
        createLightRecorder: (options) => {
          constructed += 1;
          return new CanvasTraceRecorder(options);
        },
      }),
    ).rejects.toThrow('OFF workload failed');
    expect(constructed).toBe(0);
    expect(teardowns).toEqual(['off:alpha', 'off:beta']);
  });

  it('returns deeply frozen observations without retaining mutable workload aliases', async () => {
    let now = 0;
    const allocationSample = { allocations: 9 };
    const result = await runTraceOverheadHarness({
      repetitions: 2,
      warmups: 0,
      bootstrapResamples: 8,
      bootstrapSeed: 3,
      clock: () => now,
      workload: () => {
        now += 10;
        return allocationSample;
      },
    });
    allocationSample.allocations = 99;

    expect(result.allocations?.off.median).toBe(9);
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.sweeps)).toBe(true);
    expect(Object.isFrozen(result.sweeps[0])).toBe(true);
    expect(Object.isFrozen(result.sweeps[0]!.pairs)).toBe(true);
    expect(Object.isFrozen(result.sweeps[0]!.pairs[0]!.executionOrder)).toBe(
      true,
    );
    expect(() => {
      (result.sweeps[0]!.pairs as TraceOverheadPair[]).push(
        pair(0, 0, 'extra', 1, 1),
      );
    }).toThrow();
  });
});

describe('trace overhead statistics', () => {
  it('uses ordinary median and stable nearest-rank p95 for odd and even samples', () => {
    expect(summarizeDurations([5, 1, 3])).toEqual({
      sampleCount: 3,
      median: 3,
      p95: 5,
    });
    expect(summarizeDurations([4, 1, 3, 2])).toEqual({
      sampleCount: 4,
      median: 2.5,
      p95: 4,
    });
    expect(nearestRankPercentile([1, 2, 3, 4, 5], 0.6)).toBe(3);
  });

  it('computes paired p95 regression and a repeatable whole-pair bootstrap interval', () => {
    const sweeps = [
      sweep(0, [pair(0, 0, 'alpha', 10, 11)]),
      sweep(1, [pair(1, 0, 'alpha', 20, 22)]),
    ];
    const first = bootstrapPairedP95ConfidenceInterval(sweeps, {
      seed: 0x12345678,
      resamples: 128,
    });
    const second = bootstrapPairedP95ConfidenceInterval(sweeps, {
      seed: 0x12345678,
      resamples: 128,
    });

    expect(first).toEqual(second);
    expect(first).toEqual({ lower: 10, upper: 10 });
  });

  it('accepts a finite negative regression distribution in the bootstrap interval', () => {
    expect(
      bootstrapPairedP95ConfidenceInterval(
        [
          sweep(0, [pair(0, 0, 'alpha', 10, 9)]),
          sweep(1, [pair(1, 0, 'alpha', 20, 18)]),
        ],
        { seed: 5, resamples: 32 },
      ),
    ).toEqual({ lower: -10, upper: -10 });
  });

  it('resamples whole sweep blocks and keeps heterogeneous cases attached', () => {
    const clustered = [
      sweep(0, [pair(0, 0, 'small', 1, 100), pair(0, 1, 'large', 100, 1)]),
      sweep(1, [pair(1, 0, 'small', 1, 1), pair(1, 1, 'large', 100, 100)]),
    ];

    expect(
      bootstrapPairedP95ConfidenceInterval(clustered, {
        seed: 0xabcdef01,
        resamples: 128,
      }),
    ).toEqual({ lower: 0, upper: 0 });
  });

  it('stratifies whole-sweep resamples so every replicate preserves exact AB/BA balance', () => {
    const pureOrderEffect = [
      sweep(0, [pair(0, 0, 'case', 100, 200)]),
      sweep(1, [pair(1, 0, 'case', 200, 100)]),
      sweep(2, [pair(2, 0, 'case', 100, 200)]),
      sweep(3, [pair(3, 0, 'case', 200, 100)]),
    ];

    // Every valid replicate contains two even (+100%) and two odd (-50%)
    // order blocks. Their pooled p95 values are both 200, so the independent
    // balanced-design oracle is exactly zero for every seed and replicate.
    expect(
      bootstrapPairedP95ConfidenceInterval(pureOrderEffect, {
        seed: 0x10203040,
        resamples: 512,
      }),
    ).toEqual({ lower: 0, upper: 0 });
  });

  it('keeps adjacent crossover epochs intact instead of independently resampling their parities', () => {
    const temporalOrderEffect = [
      sweep(0, [pair(0, 0, 'case', 1, 100)]),
      sweep(1, [pair(1, 0, 'case', 100, 1)]),
      sweep(2, [pair(2, 0, 'case', 1_000, 2_000)]),
      sweep(3, [pair(3, 0, 'case', 2_000, 1_000)]),
    ];

    const independentParity = bootstrapPairedP95ConfidenceInterval(
      temporalOrderEffect,
      { seed: 0x10203040, resamples: 512 },
    );
    expect(independentParity.lower).toBeLessThan(0);
    expect(independentParity.upper).toBeGreaterThan(0);
    expect(
      bootstrapAdjacentSuperblockP95ConfidenceInterval(temporalOrderEffect, {
        seed: 0x10203040,
        resamples: 512,
      }),
    ).toEqual({ lower: 0, upper: 0 });
  });

  it('groups the fixed eight-sweep diagnostic into four raw adjacent superblocks without dropping cases', () => {
    const caseIds = Array.from({ length: 12 }, (_, index) => `case-${index}`);
    const sweeps = Array.from({ length: 8 }, (_, sweepIndex) =>
      sweep(
        sweepIndex,
        caseIds.map((caseId, caseIndex) =>
          pair(sweepIndex, caseIndex, caseId, 10 + caseIndex, 11 + caseIndex),
        ),
      ),
    );

    const superblocks = groupAdjacentTraceOverheadSuperblocks(sweeps);
    expect(superblocks).toHaveLength(4);
    expect(
      superblocks.map(({ superblockIndex, sweepIndices }) => [
        superblockIndex,
        ...sweepIndices,
      ]),
    ).toEqual([
      [0, 0, 1],
      [1, 2, 3],
      [2, 4, 5],
      [3, 6, 7],
    ]);
    for (const superblock of superblocks) {
      expect(superblock.sweeps).toHaveLength(2);
      expect(superblock.sweeps.every(({ pairs }) => pairs.length === 12)).toBe(
        true,
      );
      expect(
        superblock.sweeps.every(({ pairs }) =>
          pairs.every(({ caseId }, index) => caseId === caseIds[index]),
        ),
      ).toBe(true);
    }

    expect(() =>
      groupAdjacentTraceOverheadSuperblocks(sweeps.slice(0, 7)),
    ).toThrow(/even number of adjacent sweeps/i);
    expect(() =>
      groupAdjacentTraceOverheadSuperblocks([
        sweeps[0]!,
        { ...sweeps[1]!, sweepIndex: 2 },
      ]),
    ).toThrow(/absolute contiguous sweep indices/i);
  });

  it('applies the exact two-percent gate boundaries', () => {
    expect(classifyTraceOverheadGate({ lower: -1, upper: 2 }, 2)).toBe('pass');
    expect(classifyTraceOverheadGate({ lower: 2, upper: 2 }, 2)).toBe('pass');
    expect(classifyTraceOverheadGate({ lower: 2, upper: 3 }, 2)).toBe(
      'inconclusive',
    );
    expect(classifyTraceOverheadGate({ lower: 2.000_001, upper: 4 }, 2)).toBe(
      'fail',
    );
  });

  it('retries only inconclusive attempts through the fixed ceiling', async () => {
    const attempts: number[] = [];
    const completed = await runBoundedTraceOverheadGate({
      gatePercent: 2,
      repetitionCounts: [4, 6, 8],
      measure: async (repetitions) => {
        attempts.push(repetitions);
        return {
          result: { repetitions },
          ci95:
            repetitions === 8
              ? { lower: -1, upper: 2 }
              : { lower: 1, upper: 3 },
        };
      },
    });

    expect(attempts).toEqual([4, 6, 8]);
    expect(completed).toEqual({
      status: 'pass',
      result: { repetitions: 8 },
      retryHistory: [
        {
          repetitions: 4,
          status: 'inconclusive',
          ci95: { lower: 1, upper: 3 },
        },
        {
          repetitions: 6,
          status: 'inconclusive',
          ci95: { lower: 1, upper: 3 },
        },
        { repetitions: 8, status: 'pass', ci95: { lower: -1, upper: 2 } },
      ],
    });

    const ceiling = await runBoundedTraceOverheadGate({
      gatePercent: 2,
      repetitionCounts: [2, 4],
      measure: async (repetitions) => ({
        result: repetitions,
        ci95: { lower: 1, upper: 3 },
      }),
    });
    expect(ceiling.status).toBe('inconclusive');
    expect(ceiling.result).toBe(4);
    expect(ceiling.retryHistory).toHaveLength(2);
  });

  it('rejects invalid samples, denominators, intervals, and retry policies', async () => {
    expect(() => summarizeDurations([])).toThrow(/non-empty/i);
    expect(() => summarizeDurations([1, Number.POSITIVE_INFINITY])).toThrow(
      /finite non-negative/i,
    );
    expect(() =>
      bootstrapPairedP95ConfidenceInterval(
        [
          sweep(0, [pair(0, 0, 'default', 0, 1)]),
          sweep(1, [pair(1, 0, 'default', 0, 1)]),
        ],
        { seed: 1, resamples: 8 },
      ),
    ).toThrow(/OFF.*positive/i);
    expect(() =>
      bootstrapPairedP95ConfidenceInterval(
        [
          sweep(0, [pair(0, 0, 'default', 1, 1)]),
          sweep(2, [pair(2, 0, 'default', 1, 1)]),
        ],
        { seed: 1, resamples: 8 },
      ),
    ).toThrow(/non-zero.*even.*odd.*strata/i);
    expect(() =>
      bootstrapPairedP95ConfidenceInterval(
        [
          sweep(0, [pair(0, 0, 'default', 1, 1)]),
          sweep(1, [pair(1, 0, 'default', 1, 1)]),
          sweep(2, [pair(2, 0, 'default', 1, 1)]),
        ],
        { seed: 1, resamples: 8 },
      ),
    ).toThrow(/equal.*even.*odd.*strata/i);
    expect(() => classifyTraceOverheadGate({ lower: 3, upper: 2 }, 2)).toThrow(
      /ordered/i,
    );
    await expect(
      runBoundedTraceOverheadGate({
        gatePercent: 2,
        repetitionCounts: [4, 4],
        measure: async () => ({ result: null, ci95: { lower: 0, upper: 1 } }),
      }),
    ).rejects.toThrow(/strictly increasing/i);
    await expect(
      runBoundedTraceOverheadGate({
        gatePercent: 2,
        repetitionCounts: [4, 5, 6],
        measure: async () => ({ result: null, ci95: { lower: 0, upper: 1 } }),
      }),
    ).rejects.toThrow(/repetition counts.*even/i);
  });
});
