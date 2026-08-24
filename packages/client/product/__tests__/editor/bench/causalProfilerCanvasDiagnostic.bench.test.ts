import { readFileSync } from 'node:fs';
import { setImmediate as yieldToRunner } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import { createStandaloneSceneGraph } from '@repo/engine/testing';
import {
  bootstrapAdjacentSuperblockP95ConfidenceInterval,
  groupAdjacentTraceOverheadSuperblocks,
  runTraceOverheadHarness,
  type TraceOverheadWorkloadContext,
} from '@repo/renderer/render-core/trace';
import { describe, expect, it } from 'vitest';

import {
  BENCH_SCENES,
  buildBenchScene,
  type BenchSceneId,
} from '@/features/editor/bench/buildBenchScene';

const RESULT_PREFIX = 'CAUSAL_PROFILER_CANVAS_DIAGNOSTIC_RESULT ';
const WARMUPS = 1;
const BOOTSTRAP_RESAMPLES = 512;
const BOOTSTRAP_SEED = 0xcafef00d;
const DIAGNOSTIC_SWEEPS = 8;
const TIMING_SCOPE = 'inner-scene-build-v1' as const;
const FOUNDATION_SCENE_IDS = [
  'mixed-1k',
  'mixed-10k',
  'rects-50k',
  'gradients-2k',
  'flat-2k',
  'text-5k',
  'effects-2k',
  'instances-1k',
  'flat-100k',
  'real-file',
  'heavy-mixed',
  'parity-surface',
] as const satisfies readonly BenchSceneId[];

function requireFullGc(candidate: unknown): () => void {
  if (typeof candidate !== 'function') {
    throw new Error(
      'causal profiler foundation benchmark requires --expose-gc',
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

describe('causal profiler canvas diagnostic', () => {
  it('pins measured warm-up samples in the machine schema', () => {
    const source = readFileSync(fileURLToPath(import.meta.url), 'utf8');
    const warmupSamplesField = ['warmup', 'Samples'].join('');

    expect(source).toContain(`${warmupSamplesField}: {`);
  });

  it('pins one authoritative scene build per diagnostic case callback', () => {
    const source = readFileSync(fileURLToPath(import.meta.url), 'utf8');
    const caseListOption = ['caseIds', ': FOUNDATION_SCENE_IDS'].join('');
    const oneCaseBuild = ['buildBenchScene(graph, ', 'caseId', ')'].join('');
    const innerSuiteLoop = [
      'for (const sceneId of ',
      'FOUNDATION_SCENE_IDS)',
    ].join('');
    const fixedPilot = ['const DIAGNOSTIC_', 'SWEEPS = 8;'].join('');
    const observationGraphSlot = ['let observation', 'Graph:'].join('');
    const teardownSeam = ['const after', 'Observation = async'].join('');
    const rootPackage = JSON.parse(
      readFileSync(
        fileURLToPath(
          new URL('../../../../../../package.json', import.meta.url),
        ),
        'utf8',
      ),
    ) as { scripts: Record<string, string> };
    const exactRootCommand = [
      'NODE_OPTIONS=--expose-gc pnpm --filter=@repo/product exec node ',
      '--expose-gc ./node_modules/vitest/vitest.mjs run ',
      '__tests__/editor/bench/causalProfilerCanvasDiagnostic.bench.test.ts',
    ].join('');

    expect(rootPackage.scripts['profiler:bench:canvas-diagnostic']).toBe(
      exactRootCommand,
    );
    expect(source).toContain(fixedPilot);
    expect(source).toContain(observationGraphSlot);
    expect(source).toContain(teardownSeam);
    expect(source).toContain(caseListOption);
    expect(source).toMatch(
      /const workload = \(\{\s*caseId,?\s*\}: TraceOverheadWorkloadContext/u,
    );
    expect(source).toContain(oneCaseBuild);
    expect(source).not.toContain(innerSuiteLoop);
  });

  it('fails closed when full-GC stabilization is unavailable', () => {
    expect(() => requireFullGc(undefined)).toThrow(/requires --expose-gc/i);
  });

  it(
    'measures the complete tracked reference suite and emits one stable machine result',
    async () => {
      expect(FOUNDATION_SCENE_IDS).toEqual(Object.keys(BENCH_SCENES));
      expect(FOUNDATION_SCENE_IDS).toContain('flat-100k');

      const source = readFileSync(fileURLToPath(import.meta.url), 'utf8');
      expect(source).toContain("from '@repo/renderer/render-core/trace'");
      const untrackedDashboardModule = ['devCanvas', 'BenchmarkProject'].join(
        '',
      );
      expect(source).not.toContain(untrackedDashboardModule);
      const rendererDeepImport = ['@repo/renderer', 'src/'].join('/');
      expect(source).not.toContain(rendererDeepImport);
      expect(source.match(/function\s+buildBenchScene/u)).toBeNull();

      const collectGarbage = requireFullGc(Reflect.get(globalThis, 'gc'));
      const sceneBuildCounts = new Map<BenchSceneId, number>();
      let observationGraph:
        | ReturnType<typeof createStandaloneSceneGraph>
        | undefined;
      const beforeObservation = (): void => {
        collectGarbage();
        if (observationGraph !== undefined) {
          throw new Error('benchmark observation graph was not torn down');
        }
        observationGraph = createStandaloneSceneGraph();
      };
      const workload = ({
        caseId,
      }: TraceOverheadWorkloadContext<BenchSceneId>): void => {
        const graph = observationGraph;
        if (graph === undefined) {
          throw new Error('benchmark observation graph was not initialized');
        }
        buildBenchScene(graph, caseId);
        sceneBuildCounts.set(caseId, (sceneBuildCounts.get(caseId) ?? 0) + 1);
      };
      const afterObservation = async (): Promise<void> => {
        const graph = observationGraph;
        observationGraph = undefined;
        if (graph === undefined) {
          throw new Error('benchmark observation graph was not initialized');
        }
        try {
          graph.destroy();
        } finally {
          // Keep Vitest's worker RPC responsive between authoritative scene
          // builders; this is identical in OFF and LIGHT and outside timing.
          await yieldToRunner();
        }
      };
      const result = await runTraceOverheadHarness({
        repetitions: DIAGNOSTIC_SWEEPS,
        warmups: WARMUPS,
        caseIds: FOUNDATION_SCENE_IDS,
        bootstrapResamples: BOOTSTRAP_RESAMPLES,
        bootstrapSeed: BOOTSTRAP_SEED,
        clock: () => performance.now(),
        beforeObservation,
        afterObservation,
        workload,
      });

      expect([...sceneBuildCounts.keys()]).toEqual(FOUNDATION_SCENE_IDS);
      expect(new Set(sceneBuildCounts.values()).size).toBe(1);
      expect(sceneBuildCounts.get('flat-100k')).toBeGreaterThan(0);
      expect(observationGraph).toBeUndefined();

      const rawSuperblocks = groupAdjacentTraceOverheadSuperblocks(
        result.sweeps,
      );
      const machineResult = {
        policyVersion: 'causal-profiler-canvas-diagnostic-v1',
        timingScope: TIMING_SCOPE,
        sweeps: result.repetitions,
        warmups: result.warmups,
        warmupSamples: {
          sweeps: result.warmupSweeps.map(({ sweepIndex, pairs }) => ({
            sweepIndex,
            cases: pairs.map(({ caseId, off, light }) => ({
              caseId,
              off: off.durationMs,
              light: light.durationMs,
            })),
          })),
        },
        bootstrapCount: result.bootstrapResamples,
        sceneIds: [...FOUNDATION_SCENE_IDS],
        independentUnitCount: rawSuperblocks.length,
        rawSuperblocks: rawSuperblocks.map(
          ({ superblockIndex, sweepIndices, sweeps }) => ({
            superblockIndex,
            sweepIndices,
            sweeps: sweeps.map(({ sweepIndex, pairs }) => ({
              sweepIndex,
              cases: pairs.map(({ caseId, off, light }) => ({
                caseId,
                off: off.durationMs,
                light: light.durationMs,
              })),
            })),
          }),
        ),
        off: result.off,
        light: result.light,
        marginalP95RegressionPercent: result.paired.p95RegressionPercent,
        adjacentSuperblockBootstrapCi95:
          bootstrapAdjacentSuperblockP95ConfidenceInterval(result.sweeps, {
            seed: result.bootstrapSeed,
            resamples: result.bootstrapResamples,
          }),
        allocations: result.allocations,
        profiler: result.profiler,
      };
      assertStrictJsonNumbers(machineResult);
      const serialized = JSON.stringify(machineResult);
      expect(JSON.parse(serialized)).toEqual(machineResult);
      expect(Object.keys(machineResult)).toEqual([
        'policyVersion',
        'timingScope',
        'sweeps',
        'warmups',
        'warmupSamples',
        'bootstrapCount',
        'sceneIds',
        'independentUnitCount',
        'rawSuperblocks',
        'off',
        'light',
        'marginalP95RegressionPercent',
        'adjacentSuperblockBootstrapCi95',
        'allocations',
        'profiler',
      ]);
      expect(machineResult).not.toHaveProperty('status');
      expect(machineResult.independentUnitCount).toBe(4);
      expect(
        machineResult.rawSuperblocks.every(
          ({ sweeps }) =>
            sweeps.length === 2 &&
            sweeps.every(({ cases }) => cases.length === 12),
        ),
      ).toBe(true);

      console.log(`${RESULT_PREFIX}${serialized}`);
    },
    20 * 60_000,
  );
});
