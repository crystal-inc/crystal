import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  RECORDER_CORE_GATE_POLICY,
  runRecorderCoreOverheadGate,
} from '@repo/renderer/render-core/trace';
import { describe, expect, it } from 'vitest';

const RESULT_PREFIX = 'CAUSAL_PROFILER_FOUNDATION_RESULT ';
const GATE_SEED = 0xcafef00d;

function requireFullGc(candidate: unknown): () => void {
  if (typeof candidate !== 'function') {
    throw new Error(
      'causal profiler foundation recorder-core gate requires --expose-gc',
    );
  }
  return () => candidate();
}

function assertStrictJsonNumbers(value: unknown): void {
  if (typeof value === 'number') {
    expect(Number.isFinite(value)).toBe(true);
    return;
  }
  if (Array.isArray(value)) {
    for (const nested of value) assertStrictJsonNumbers(nested);
    return;
  }
  if (typeof value === 'object' && value !== null) {
    for (const nested of Object.values(value)) assertStrictJsonNumbers(nested);
  }
}

describe('causal profiler foundation recorder-core gate', () => {
  it('pins independent core and canvas commands without an untracked dashboard dependency', () => {
    const source = readFileSync(fileURLToPath(import.meta.url), 'utf8');
    const rootPackage = JSON.parse(
      readFileSync(
        fileURLToPath(
          new URL('../../../../../../package.json', import.meta.url),
        ),
        'utf8',
      ),
    ) as { scripts: Record<string, string> };
    const commandPrefix =
      'NODE_OPTIONS=--expose-gc pnpm --filter=@repo/product exec node --expose-gc ./node_modules/vitest/vitest.mjs run ';
    const rendererDeepImport = ['@repo/renderer', 'src/'].join('/');
    const sceneCatalog = ['BENCH', 'SCENES'].join('_');
    const sceneBuilder = ['build', 'BenchScene'].join('');
    const untrackedDashboard = ['devCanvas', 'BenchmarkProject'].join('');

    expect(rootPackage.scripts['profiler:bench:foundation']).toBe(
      `${commandPrefix}__tests__/editor/bench/causalProfilerFoundation.bench.test.ts`,
    );
    expect(rootPackage.scripts['profiler:bench:canvas-diagnostic']).toBe(
      `${commandPrefix}__tests__/editor/bench/causalProfilerCanvasDiagnostic.bench.test.ts`,
    );
    expect(source).toContain("from '@repo/renderer/render-core/trace'");
    expect(source).not.toContain(rendererDeepImport);
    expect(source).not.toContain(sceneCatalog);
    expect(source).not.toContain(sceneBuilder);
    expect(source).not.toContain(untrackedDashboard);
  });

  it('pins a batch-mean-per-frame machine schema with narrow explicit exclusions', () => {
    expect(RECORDER_CORE_GATE_POLICY.timingScope).toBe(
      'recorder-core-batch-mean-per-frame-v1',
    );
    expect(RECORDER_CORE_GATE_POLICY.exclusions).toEqual([
      'session lifecycle',
      'long-session eviction/GC',
      'reference-scene relative overhead',
      'end-to-end application overhead',
    ]);
    expect(RECORDER_CORE_GATE_POLICY).not.toHaveProperty(
      'singleFrameP95LatencyMs',
    );
  });

  it('fails closed when full-GC stabilization is unavailable', () => {
    expect(() => requireFullGc(undefined)).toThrow(/requires --expose-gc/i);
  });

  it(
    'emits one strict fixed-N recorder-core verdict',
    () => {
      const evidence = runRecorderCoreOverheadGate({
        seed: GATE_SEED,
        clock: () => performance.now(),
        collectGarbage: requireFullGc(Reflect.get(globalThis, 'gc')),
      });
      const result = {
        policyVersion: evidence.policyVersion,
        timingScope: evidence.timingScope,
        status: evidence.status,
        frameRateHz: evidence.frameRateHz,
        frameBudgetMs: evidence.frameBudgetMs,
        gatePercent: evidence.gatePercent,
        gateBudgetMs: evidence.gateBudgetMs,
        framesPerObservation: evidence.framesPerObservation,
        warmupSuperblockCount: evidence.warmupSuperblockCount,
        measuredSuperblockCount: evidence.measuredSuperblockCount,
        independentUnitCount: evidence.independentUnitCount,
        seed: evidence.seed,
        orientationBalance: evidence.orientationBalance,
        p95BatchMeanPerFrameDeltaMs: evidence.p95BatchMeanPerFrameDeltaMs,
        ci95: evidence.ci95,
        frameBudgetPercent: evidence.frameBudgetPercent,
        validity: evidence.validity,
        exclusions: evidence.exclusions,
      };

      assertStrictJsonNumbers(result);
      const serialized = JSON.stringify(result);
      expect(serialized.length).toBeLessThan(4_096);
      expect(JSON.parse(serialized)).toEqual(result);
      expect(Object.keys(result)).toEqual([
        'policyVersion',
        'timingScope',
        'status',
        'frameRateHz',
        'frameBudgetMs',
        'gatePercent',
        'gateBudgetMs',
        'framesPerObservation',
        'warmupSuperblockCount',
        'measuredSuperblockCount',
        'independentUnitCount',
        'seed',
        'orientationBalance',
        'p95BatchMeanPerFrameDeltaMs',
        'ci95',
        'frameBudgetPercent',
        'validity',
        'exclusions',
      ]);
      expect(result.warmupSuperblockCount).toBe(8);
      expect(result.measuredSuperblockCount).toBe(128);
      expect(result.independentUnitCount).toBe(128);
      expect(result.orientationBalance).toEqual({ ABBA: 64, BAAB: 64 });
      expect(result.validity).toMatchObject({
        valid: true,
        lightBatchCount: 256,
        expectedRecordsPerLightBatch: 1024,
        admittedRecords: 256 * 1024,
        drops: 0,
        ringLimitBytes: 8 * 1024 * 1024,
      });
      expect(result.validity.maxSessionEncodedByteOccupancy).toBeLessThan(
        result.validity.ringLimitBytes,
      );
      expect(result.exclusions).toEqual(RECORDER_CORE_GATE_POLICY.exclusions);

      console.log(`${RESULT_PREFIX}${serialized}`);
      expect(result.status, serialized).toBe('pass');
    },
    2 * 60_000,
  );
});
