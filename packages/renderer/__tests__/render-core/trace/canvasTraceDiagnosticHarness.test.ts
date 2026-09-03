import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import * as tracePublic from '../../../src/render-core/trace';
import {
  bootstrapAdjacentCanvasTraceDiagnosticP95ConfidenceInterval,
  CANVAS_TRACE_DIAGNOSTIC_POLICY,
  groupAdjacentCanvasTraceDiagnosticSuperblocks,
  runCanvasTraceDiagnostic,
  summarizeCanvasTraceDiagnosticDurations,
  type CanvasTraceDiagnosticPair,
  type CanvasTraceDiagnosticSweep,
} from '../../../src/render-core/trace/canvasTraceDiagnosticHarness';
import { CanvasTraceRecorder } from '../../../src/render-core/trace/CanvasTraceRecorder';

function pair(
  sweepIndex: number,
  caseIndex: number,
  caseId: string,
  offDurationMs: number,
  lightDurationMs: number,
): CanvasTraceDiagnosticPair {
  return {
    sweepIndex,
    caseIndex,
    caseId,
    executionOrder: sweepIndex % 2 === 0 ? ['off', 'light'] : ['light', 'off'],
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
  pairs: readonly CanvasTraceDiagnosticPair[],
): CanvasTraceDiagnosticSweep {
  return { sweepIndex, pairs };
}

describe('canvas trace diagnostic execution', () => {
  it('exports the fixed diagnostic contract without rejected pre-split gate and retry APIs', () => {
    const source = readFileSync(
      join(
        process.cwd(),
        'src/render-core/trace/canvasTraceDiagnosticHarness.ts',
      ),
      'utf8',
    );

    expect(tracePublic).toHaveProperty('runCanvasTraceDiagnostic');
    expect(tracePublic).toHaveProperty(
      'bootstrapAdjacentCanvasTraceDiagnosticP95ConfidenceInterval',
    );
    for (const rejected of [
      'runTraceOverheadHarness',
      'extendTraceOverheadHarness',
      'runBoundedTraceOverheadGate',
      'bootstrapPairedP95ConfidenceInterval',
      'classifyTraceOverheadGate',
    ]) {
      expect(tracePublic).not.toHaveProperty(rejected);
      expect(source).not.toContain(rejected);
    }
    expect(source).not.toMatch(/foundation|retry|incremental/iu);
  });

  it('pins one warmup, eight measured sweeps, and 512 adjacent-superblock bootstrap resamples', () => {
    expect(CANVAS_TRACE_DIAGNOSTIC_POLICY).toEqual({
      policyVersion: 'causal-profiler-canvas-diagnostic-v1',
      timingScope: 'inner-scene-build-v1',
      measuredSweeps: 8,
      warmupSweeps: 1,
      bootstrapResamples: 512,
      bootstrapSeed: 0xcafef00d,
    });
    expect(Object.isFrozen(CANVAS_TRACE_DIAGNOSTIC_POLICY)).toBe(true);
  });

  it('reads the injected monotonic clock for both LIGHT records inside the outer observation reads', async () => {
    let reading = 0;
    let activeObservation = '';
    const events = new Map<string, string[]>();
    const event = (name: string): void => {
      if (activeObservation.length === 0) return;
      const observationEvents = events.get(activeObservation) ?? [];
      observationEvents.push(name);
      events.set(activeObservation, observationEvents);
    };

    const result = await runCanvasTraceDiagnostic({
      caseIds: ['case'],
      beforeObservation: ({ mode, phase, sweepIndex }) => {
        activeObservation = `${phase}:${mode}:${sweepIndex}`;
      },
      clock: () => {
        event('clock');
        reading += 1;
        return reading;
      },
      workload: () => {
        event('workload');
      },
      afterObservation: () => {
        activeObservation = '';
      },
    });

    for (const [observation, observationEvents] of events) {
      expect(observationEvents, observation).toEqual(
        observation.includes(':light:')
          ? ['clock', 'clock', 'workload', 'clock', 'clock']
          : ['clock', 'workload', 'clock'],
      );
    }
    expect(events.size).toBe(18);
    expect(
      result.sweeps.flatMap(({ pairs }) =>
        pairs.map(({ off, light }) => [off.durationMs, light.durationMs]),
      ),
    ).toEqual(Array.from({ length: 8 }, () => [1, 3]));
  });

  it('balances mode order, excludes warmup, and uses one LIGHT recorder session per sweep', async () => {
    let now = 0;
    const calls: string[] = [];
    const recorderCalls = {
      constructed: 0,
      started: 0,
      recorded: 0,
      stopped: 0,
    };

    const result = await runCanvasTraceDiagnostic({
      caseIds: ['alpha', 'beta'],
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

    expect(calls).toHaveLength(36);
    expect(calls.slice(0, 4)).toEqual([
      'warmup:0:0:alpha:off',
      'warmup:0:1:beta:off',
      'warmup:0:0:alpha:light',
      'warmup:0:1:beta:light',
    ]);
    expect(recorderCalls).toEqual({
      constructed: 9,
      started: 9,
      recorded: 36,
      stopped: 9,
    });
    expect(result.warmupSweeps).toHaveLength(1);
    expect(result.sweeps).toHaveLength(8);
    expect(result.measuredSweepCount).toBe(8);
    expect(result.warmupSweepCount).toBe(1);
    expect(result.allocations).toEqual({
      off: { sampleCount: 16, median: 4, p95: 4 },
      light: { sampleCount: 16, median: 5, p95: 5 },
    });
    expect(result.profiler.encodedBytes).toBeGreaterThan(0);
    expect(result.profiler.drops).toBe(0);

    for (const caseId of result.caseIds) {
      const orders = result.sweeps.map(
        (candidate) =>
          candidate.pairs.find((value) => value.caseId === caseId)!
            .executionOrder,
      );
      expect(orders.filter(([first]) => first === 'off')).toHaveLength(4);
      expect(orders.filter(([first]) => first === 'light')).toHaveLength(4);
    }
  });

  it('keeps setup, teardown, and LIGHT session lifecycle outside case timing', async () => {
    let now = 0;
    const teardowns: string[] = [];
    const result = await runCanvasTraceDiagnostic({
      caseIds: ['case'],
      clock: () => now,
      beforeObservation: () => {
        now += 50;
      },
      workload: ({ mode }) => {
        now += mode === 'off' ? 10 : 20;
      },
      afterObservation: ({ mode, phase, sweepIndex }) => {
        teardowns.push(`${phase}:${sweepIndex}:${mode}`);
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
    ).toEqual(Array.from({ length: 8 }, () => [10, 22]));
    expect(teardowns).toHaveLength(18);
  });

  it('reports exact measured LIGHT encoded bytes and drops', async () => {
    let now = 0;
    let measuredEncodedBytes = 0;
    const result = await runCanvasTraceDiagnostic({
      caseIds: ['alpha', 'beta'],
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
        return {
          startLight(context) {
            const beforeStartup = measuredEncodedBytes;
            recorder.startLight(context);
            // The harness reports per-case bytes; exclude the one-time
            // capability encoding while retaining it in recorder health.
            measuredEncodedBytes = beforeStartup;
          },
          record: (input) => recorder.record(input),
          stop: () => recorder.stop(),
        };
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
  });

  it('stops LIGHT and tears down exactly once when workload or record fails', async () => {
    let stopped = 0;
    const teardowns: string[] = [];
    await expect(
      runCanvasTraceDiagnostic({
        caseIds: ['case'],
        clock: () => 1,
        workload: ({ mode }) => {
          if (mode === 'light') throw new Error('workload failed');
        },
        afterObservation: ({ mode }) => {
          teardowns.push(mode);
        },
        createLightRecorder: (options) => {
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
    expect(stopped).toBe(1);
    expect(teardowns).toEqual(['off', 'light']);

    stopped = 0;
    teardowns.length = 0;
    await expect(
      runCanvasTraceDiagnostic({
        caseIds: ['case'],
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
    expect(stopped).toBe(1);
    expect(teardowns).toEqual(['off', 'light']);
  });

  it('never constructs a recorder when OFF fails', async () => {
    let constructed = 0;
    await expect(
      runCanvasTraceDiagnostic({
        caseIds: ['case'],
        clock: () => 1,
        workload: ({ mode }) => {
          if (mode === 'off') throw new Error('OFF failed');
        },
        createLightRecorder: (options) => {
          constructed += 1;
          return new CanvasTraceRecorder(options);
        },
      }),
    ).rejects.toThrow('OFF failed');
    expect(constructed).toBe(0);
  });

  it('rejects invalid inputs and decreasing clock readings', async () => {
    await expect(
      runCanvasTraceDiagnostic({
        caseIds: [],
        clock: () => 0,
        workload: () => undefined,
      }),
    ).rejects.toThrow(/case IDs.*non-empty/i);
    await expect(
      runCanvasTraceDiagnostic({
        caseIds: ['duplicate', 'duplicate'],
        clock: () => 0,
        workload: () => undefined,
      }),
    ).rejects.toThrow(/case IDs.*unique/i);
    const readings = [5, 4];
    await expect(
      runCanvasTraceDiagnostic({
        caseIds: ['case'],
        clock: () => readings.shift()!,
        workload: () => undefined,
      }),
    ).rejects.toThrow(/clock.*monotonic/i);
  });

  it('returns a deeply frozen result without retaining workload aliases', async () => {
    let now = 0;
    const allocation = { allocations: 9 };
    const result = await runCanvasTraceDiagnostic({
      caseIds: ['case'],
      clock: () => now,
      workload: () => {
        now += 1;
        return allocation;
      },
    });
    allocation.allocations = 99;

    expect(result.allocations?.off.median).toBe(9);
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.sweeps)).toBe(true);
    expect(Object.isFrozen(result.sweeps[0]!.pairs)).toBe(true);
  });
});

describe('canvas trace diagnostic statistics', () => {
  it('uses ordinary median and stable nearest-rank p95', () => {
    expect(summarizeCanvasTraceDiagnosticDurations([5, 1, 3])).toEqual({
      sampleCount: 3,
      median: 3,
      p95: 5,
    });
    expect(summarizeCanvasTraceDiagnosticDurations([4, 1, 3, 2])).toEqual({
      sampleCount: 4,
      median: 2.5,
      p95: 4,
    });
  });

  it('keeps adjacent crossover epochs intact in a repeatable bootstrap', () => {
    const temporalOrderEffect = [
      sweep(0, [pair(0, 0, 'case', 1, 100)]),
      sweep(1, [pair(1, 0, 'case', 100, 1)]),
      sweep(2, [pair(2, 0, 'case', 1_000, 2_000)]),
      sweep(3, [pair(3, 0, 'case', 2_000, 1_000)]),
    ];
    const options = { seed: 0x10203040, resamples: 512 };

    expect(
      bootstrapAdjacentCanvasTraceDiagnosticP95ConfidenceInterval(
        temporalOrderEffect,
        options,
      ),
    ).toEqual({ lower: 0, upper: 0 });
    expect(
      bootstrapAdjacentCanvasTraceDiagnosticP95ConfidenceInterval(
        temporalOrderEffect,
        options,
      ),
    ).toEqual(
      bootstrapAdjacentCanvasTraceDiagnosticP95ConfidenceInterval(
        temporalOrderEffect,
        options,
      ),
    );
  });

  it('groups eight sweeps into four raw adjacent superblocks without dropping cases', () => {
    const caseIds = Array.from({ length: 12 }, (_, index) => `case-${index}`);
    const sweeps = Array.from({ length: 8 }, (_, sweepIndex) =>
      sweep(
        sweepIndex,
        caseIds.map((caseId, caseIndex) =>
          pair(sweepIndex, caseIndex, caseId, 10 + caseIndex, 11 + caseIndex),
        ),
      ),
    );

    const superblocks = groupAdjacentCanvasTraceDiagnosticSuperblocks(sweeps);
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
    expect(
      superblocks.every(({ sweeps: blockSweeps }) =>
        blockSweeps.every(({ pairs }) => pairs.length === 12),
      ),
    ).toBe(true);
    expect(() =>
      groupAdjacentCanvasTraceDiagnosticSuperblocks(sweeps.slice(0, 7)),
    ).toThrow(/even number of adjacent sweeps/i);
  });

  it('rejects invalid samples and bootstrap denominators', () => {
    expect(() => summarizeCanvasTraceDiagnosticDurations([])).toThrow(
      /non-empty/i,
    );
    expect(() =>
      summarizeCanvasTraceDiagnosticDurations([1, Number.POSITIVE_INFINITY]),
    ).toThrow(/finite non-negative/i);
    expect(() =>
      bootstrapAdjacentCanvasTraceDiagnosticP95ConfidenceInterval(
        [
          sweep(0, [pair(0, 0, 'case', 0, 1)]),
          sweep(1, [pair(1, 0, 'case', 0, 1)]),
        ],
        { seed: 1, resamples: 8 },
      ),
    ).toThrow(/OFF.*positive/i);
  });
});
