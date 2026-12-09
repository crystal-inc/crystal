import { fc, it } from '@fast-check/vitest';
import { sha256Bytes } from '@repo/shared';
import { expect, vi } from 'vitest';
import type { SceneGraph } from '@repo/engine/scene';
import {
  createSceneRasterizerForTesting as createProductionSceneRasterizerForTesting,
  type SceneRasterizerV1,
} from '../../../src/render-core/createSceneRasterizer';
import type {
  SceneRasterizerApplySnapshotInputV1,
  SceneRasterizerExportChannelV1,
  SceneRasterizerHostFactoryV1,
  SceneRasterizerHostSessionV1,
} from '../../../src/render-core/candidateRenderHost';
import type { CandidateRenderDiagnosticV1 } from '../../../src/render-core/candidateRenderContracts';
import {
  asyncDeadlineStageArb,
  cancellationStageArb,
  createRasterizerRequestWithImages,
  createRasterizerRequest,
  cumulativeRootPngBudgetArb,
  deadlineStageArb,
  lifecycleViewportArb,
  lateSettlementArb,
  malformedHostSurfaceArb,
  readinessStateMachineArb,
  selectedRootOrderArb,
} from './_sceneRasterizerArbitraries';
import type {
  ExportNodeOptions,
  RasterExportNodeOptions,
} from '../../../src/render-core/readback/ExportChannel';

/** A look exports raster roots only; narrows an export call's options to them. */
function raster(options: ExportNodeOptions): RasterExportNodeOptions {
  if (options.format === 'pdf') throw new Error('expected a raster export');
  return options;
}

const textEncoder = new TextEncoder();

interface TestApplyFacts {
  readonly rootBounds: readonly {
    readonly rootId: string;
    readonly bounds: { readonly width: number; readonly height: number };
  }[];
  readonly diagnostics: readonly CandidateRenderDiagnosticV1[];
}

interface TestDependencies {
  createSession: (
    graph: SceneGraph | undefined,
    signal: AbortSignal,
  ) => TestSession | Promise<TestSession>;
  applyFacts: {
    readonly create: (
      input: SceneRasterizerApplySnapshotInputV1,
    ) => TestApplyFacts | Promise<TestApplyFacts>;
  };
  readonly now?: () => number;
}

type TestSession = Omit<SceneRasterizerHostSessionV1, 'readiness'>;

function adaptDependencies(
  dependencies: TestDependencies,
): SceneRasterizerHostFactoryV1 {
  return {
    createSession(signal) {
      const attachReadiness = (
        raw: TestSession,
      ): SceneRasterizerHostSessionV1 => ({
        ...raw,
        readiness: {
          registerResources: () => [],
          prepareGeometry: () => ({ ok: true }),
          applySnapshot: (input) => {
            const ownFacts = (facts: TestApplyFacts) => ({
              rootBounds: facts.rootBounds,
              diagnostics: facts.diagnostics,
            });
            const facts = dependencies.applyFacts.create(input);
            return facts instanceof Promise
              ? facts.then(ownFacts)
              : ownFacts(facts);
          },
          settleRender: () => ({ status: 'full', frames: 1, elapsedMs: 0 }),
        },
      });
      const raw = dependencies.createSession(undefined, signal);
      return raw instanceof Promise
        ? raw.then(attachReadiness)
        : attachReadiness(raw);
    },
  };
}

function createSceneRasterizer(
  dependencies: TestDependencies,
): SceneRasterizerV1 {
  return createProductionSceneRasterizerForTesting(
    adaptDependencies(dependencies),
    {
      now: dependencies.now,
    },
  );
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, reject, resolve };
}

async function flushMicrotasks(count = 12): Promise<void> {
  for (let index = 0; index < count; index += 1) await Promise.resolve();
}

function deterministicDependencies(): TestDependencies {
  return {
    createSession: () => ({
      renderer: {
        rendererId: 'property-host',
        buildId: 'deterministic-v1',
        backend: 'fake',
        colorProfile: 'srgb',
      },
      capture: {
        exportChannel: {
          exportNode: ((rootId) => ({
            ok: true,
            bytes: textEncoder.encode(rootId),
            report: { outcomes: [{ kind: 'vector', nodeId: rootId }] },
          })) satisfies SceneRasterizerExportChannelV1['exportNode'],
        },
        composePng: (roots, viewport) => ({
          pngBytes: Uint8Array.from([
            roots.length,
            viewport.contentsOnly ? 1 : 0,
            ...roots.flatMap(({ pngBytes }) => [...pngBytes]),
          ]),
          width: viewport.width,
          height: viewport.height,
          diagnostics: [
            {
              kind: 'lossy-rendering',
              feature: 'deterministic-compose',
              nodeId: null,
            },
          ],
        }),
      },
      dispose: () => undefined,
    }),
    applyFacts: {
      create: ({ selection }) => ({
        rootBounds: selection.rootIds.map((rootId, index) => ({
          rootId,
          bounds: { width: index + 1, height: index + 2 },
        })),
        diagnostics: [
          {
            kind: 'lossy-rendering',
            feature: 'deterministic-readiness',
            nodeId: selection.rootIds[0] ?? null,
          },
        ],
      }),
    },
  };
}

it.prop([selectedRootOrderArb, lifecycleViewportArb], { numRuns: 40 })(
  'produces an identical owned artifact for identical canonical inputs without mutation',
  async (rootIds, viewport) => {
    const base = createRasterizerRequest();
    const input = {
      ...base,
      selection: { rootIds: [...rootIds] },
      viewport,
    };
    const before = JSON.stringify(input);
    const rasterizer = createSceneRasterizer(deterministicDependencies());

    const first = await rasterizer.rasterize(input);
    const second = await rasterizer.rasterize(input);

    expect(first).toEqual(second);
    expect(JSON.stringify(input)).toBe(before);
    expect(first.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(first.artifact.rootIds).toEqual(rootIds);
    expect(first.artifact.rootIds).not.toBe(input.selection.rootIds);
    expect(first.artifact.pngBytes).toEqual(second.artifact.pngBytes);
    expect(first.artifact.pngBytes).not.toBe(second.artifact.pngBytes);
    expect(first.artifact.sha256).toBe(
      `sha256:${sha256Bytes(first.artifact.pngBytes)}`,
    );
    expect(first.artifact.renderer).toEqual({
      rendererId: 'property-host',
      buildId: 'deterministic-v1',
      backend: 'fake',
      colorProfile: 'srgb',
    });
    expect(first.artifact.diagnostics).toEqual([
      {
        kind: 'lossy-rendering',
        feature: 'deterministic-readiness',
        nodeId: rootIds[0],
      },
      {
        kind: 'lossy-rendering',
        feature: 'deterministic-compose',
        nodeId: null,
      },
    ]);
    expect(first.artifact.degradations).toEqual([]);
    expect(Object.isFrozen(first.artifact)).toBe(true);
  },
);

it.prop([cumulativeRootPngBudgetArb], { numRuns: 48 })(
  'rejects individually valid root PNGs that cross the cumulative byte budget before composition',
  async ({ budget, byteLengths }) => {
    const rootIds = ['root-a', 'root-b', 'root-c'].slice(0, byteLengths.length);
    const exportLimits: Array<{
      readonly maxBytes: number;
      readonly maxMs: number;
      readonly maxPixels: number;
    }> = [];
    const composePng = vi.fn();
    const dispose = vi.fn();
    let clock = 0;
    const rasterizer = createSceneRasterizer({
      now: () => clock++,
      createSession: () => ({
        renderer: {
          rendererId: 'property-host',
          buildId: 'cumulative-v1',
          backend: 'fake',
          colorProfile: 'srgb',
        },
        capture: {
          exportChannel: {
            exportNode: ((rootId, options) => {
              const limits = raster(options).limits;
              if (
                limits?.maxBytes === undefined ||
                limits.maxMs === undefined ||
                limits.maxPixels === undefined
              ) {
                throw new Error('expected exact export limits');
              }
              exportLimits.push({
                maxBytes: limits.maxBytes,
                maxMs: limits.maxMs,
                maxPixels: limits.maxPixels,
              });
              const index = rootIds.indexOf(rootId);
              return {
                ok: true,
                bytes: new Uint8Array(byteLengths[index]!),
                report: { outcomes: [] },
              };
            }) satisfies SceneRasterizerExportChannelV1['exportNode'],
          },
          composePng,
        },
        dispose,
      }),
      applyFacts: {
        create: ({ selection }) => ({
          rootBounds: selection.rootIds.map((rootId) => ({
            rootId,
            bounds: { width: 1, height: 1 },
          })),
          diagnostics: [],
        }),
      },
    });
    let cumulative = 0;
    const crossingIndex = byteLengths.findIndex((length) => {
      cumulative += length;
      return cumulative > budget;
    });

    const result = await rasterizer.rasterize({
      ...createRasterizerRequest(rootIds),
      selection: { rootIds },
      timeoutMs: 1_000,
      viewport: {
        ...createRasterizerRequest(rootIds).viewport,
        maxOutputBytes: budget,
      },
    });

    expect(result).toMatchObject({
      ok: false,
      failures: [
        {
          kind: 'resource-limit',
          limit: 'output-bytes',
          actual: cumulative,
          maximum: budget,
        },
      ],
    });
    expect(composePng).not.toHaveBeenCalled();
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(exportLimits).toHaveLength(crossingIndex + 1);
    expect(exportLimits.every((limits) => limits.maxBytes === budget)).toBe(
      true,
    );
    expect(
      exportLimits.every((limits) => limits.maxPixels === 64_000_000),
    ).toBe(true);
    expect(exportLimits.every((limits) => limits.maxMs > 0)).toBe(true);
    for (let index = 1; index < exportLimits.length; index += 1) {
      expect(exportLimits[index]!.maxMs).toBeLessThan(
        exportLimits[index - 1]!.maxMs,
      );
    }
  },
);

it.prop([cancellationStageArb, selectedRootOrderArb, fc.nat()], {
  numRuns: 48,
})(
  'cancels generated lifecycle schedules without late publication or double disposal',
  async (stage, rootIds, generatedIndex) => {
    const controller = new AbortController();
    const input = {
      ...createRasterizerRequest(),
      selection: { rootIds: [...rootIds] },
      signal: controller.signal,
    };
    const targetExport = generatedIndex % rootIds.length;
    let exportCount = 0;
    let composeCount = 0;
    let disposeCount = 0;
    let nowCount = 0;
    const abortBeforeResolve = async <T>(value: T): Promise<T> => {
      controller.abort();
      return value;
    };
    const session = {
      renderer: {
        rendererId: 'property-host',
        buildId: 'cancellation-v1',
        backend: 'fake',
        colorProfile: 'srgb',
      },
      capture: {
        exportChannel: {
          exportNode: ((rootId) => {
            const current = exportCount++;
            const value = {
              ok: true as const,
              bytes: textEncoder.encode(rootId),
              report: { outcomes: [] },
            };
            return stage === 'export' && current === targetExport
              ? abortBeforeResolve(value)
              : value;
          }) satisfies SceneRasterizerExportChannelV1['exportNode'],
        },
        composePng: () => {
          composeCount += 1;
          const value = {
            pngBytes: new Uint8Array([1]),
            width: 1,
            height: 1,
            diagnostics: [],
          };
          return stage === 'compose' || stage === 'hash-adjacent'
            ? abortBeforeResolve(value)
            : value;
        },
      },
      dispose: () => {
        disposeCount += 1;
        return stage === 'cleanup' ? abortBeforeResolve(undefined) : undefined;
      },
    };
    const createSession = vi.fn(() =>
      stage === 'create' ? abortBeforeResolve(session) : session,
    );
    const rasterizer = createSceneRasterizer({
      now: () => {
        nowCount += 1;
        if (stage === 'decode-adjacent' && nowCount === 2) controller.abort();
        return 0;
      },
      createSession,
      applyFacts: {
        create: ({ selection }) => {
          const value = {
            rootBounds: selection.rootIds.map((rootId) => ({
              rootId,
              bounds: { width: 1, height: 1 },
            })),
            diagnostics: [],
          };
          return stage === 'readiness' ? abortBeforeResolve(value) : value;
        },
      },
    });
    if (stage === 'preflight') controller.abort();

    const result = await rasterizer.rasterize(input);
    await flushMicrotasks();

    expect(result).toMatchObject({
      ok: false,
      failures: [{ kind: 'cancelled' }],
    });
    expect(disposeCount).toBe(
      stage === 'preflight' || stage === 'decode-adjacent' ? 0 : 1,
    );
    expect(disposeCount).toBeLessThanOrEqual(1);
    if (
      stage === 'preflight' ||
      stage === 'decode-adjacent' ||
      stage === 'create' ||
      stage === 'readiness' ||
      stage === 'export'
    ) {
      expect(composeCount).toBe(0);
    }
  },
);

it.prop([readinessStateMachineArb], { numRuns: 48 })(
  'never captures before one successful register, apply, and Full event',
  async ({ outcome, reverseAcknowledgements, stage }) => {
    const useFakeTime = outcome === 'hang';
    if (useFakeTime) {
      vi.useFakeTimers();
      vi.setSystemTime(0);
    }
    const controller = new AbortController();
    const hanging = new Promise<never>(() => undefined);
    const events: string[] = [];
    const dispose = vi.fn(() => {
      events.push('dispose');
    });
    const captureEvent = (event: 'export' | 'compose'): void => {
      const prefix = events;
      const registerIndex = prefix.lastIndexOf('register');
      const applyIndex = prefix.lastIndexOf('apply');
      const fullIndex = prefix.lastIndexOf('full');
      expect(registerIndex).toBeGreaterThanOrEqual(0);
      expect(applyIndex).toBeGreaterThan(registerIndex);
      expect(fullIndex).toBeGreaterThan(applyIndex);
      events.push(event);
    };
    const targetOutcome = <T>(
      candidate: typeof stage,
      valid: T,
    ): T | Promise<T> => {
      if (candidate !== stage || outcome === 'success') return valid;
      if (outcome === 'hang') return hanging;
      if (outcome === 'cancel') {
        controller.abort();
        return hanging;
      }
      if (candidate === 'apply-snapshot')
        throw new Error('generated apply failure');
      return valid;
    };
    const rasterizer = createProductionSceneRasterizerForTesting(
      {
        createSession: () => {
          events.push('create');
          return {
            renderer: {
              rendererId: 'property-host',
              buildId: 'state-machine-v1',
              backend: 'fake',
              colorProfile: 'srgb',
            },
            readiness: {
              registerResources: ({ requiredResources }) => {
                events.push('register-attempt');
                const acknowledgements = requiredResources.map((resource) => ({
                  status: 'ready' as const,
                  kind: 'image' as const,
                  id: resource.id,
                  contentHash: resource.contentHash,
                  byteLength: resource.byteLength,
                  decodedWidth:
                    resource.kind === 'image' ? resource.declaredWidth : 1,
                  decodedHeight:
                    resource.kind === 'image' ? resource.declaredHeight : 1,
                }));
                if (reverseAcknowledgements) acknowledgements.reverse();
                if (stage === 'register-resources' && outcome === 'failure') {
                  return [];
                }
                const result = targetOutcome(
                  'register-resources',
                  acknowledgements,
                );
                if (!(result instanceof Promise)) events.push('register');
                return result;
              },
              prepareGeometry: () => ({ ok: true }),
              applySnapshot: ({ selection }) => {
                events.push('apply-attempt');
                const result = targetOutcome('apply-snapshot', {
                  rootBounds: selection.rootIds.map((rootId) => ({
                    rootId,
                    bounds: { width: 1, height: 1 },
                  })),
                  diagnostics: [],
                });
                if (!(result instanceof Promise)) events.push('apply');
                return result;
              },
              settleRender: () => {
                events.push('settle-attempt');
                if (stage === 'settle-render' && outcome === 'failure') {
                  return { status: 'exhausted', frames: 240, elapsedMs: 1 };
                }
                const result = targetOutcome('settle-render', {
                  status: 'full' as const,
                  frames: 1,
                  elapsedMs: 0,
                });
                if (!(result instanceof Promise)) events.push('full');
                return result;
              },
            },
            capture: {
              exportChannel: {
                exportNode: () => {
                  captureEvent('export');
                  return {
                    ok: true,
                    bytes: new Uint8Array([1]),
                    report: { outcomes: [] },
                  };
                },
              },
              composePng: () => {
                captureEvent('compose');
                return {
                  pngBytes: new Uint8Array([1]),
                  width: 1,
                  height: 1,
                  diagnostics: [],
                };
              },
            },
            dispose,
          };
        },
      },
      { now: () => (useFakeTime ? Date.now() : 0) },
    );
    try {
      const pending = rasterizer.rasterize({
        ...createRasterizerRequestWithImages(),
        signal: controller.signal,
      });
      if (useFakeTime) await vi.advanceTimersByTimeAsync(5);
      const result = await pending;

      expect(result.ok).toBe(outcome === 'success');
      if (outcome !== 'success') {
        expect(events).not.toContain('export');
        expect(events).not.toContain('compose');
      }
      expect(dispose).toHaveBeenCalledTimes(1);
    } finally {
      if (useFakeTime) vi.useRealTimers();
    }
  },
);

it.prop([deadlineStageArb], { numRuns: 36 })(
  'rejects generated synchronous boundary overruns against one monotonic deadline',
  async (stage) => {
    let clock = 0;
    let nowCount = 0;
    const overrun = (candidate: typeof stage) => {
      if (stage === candidate) clock = 6;
    };
    const exportNode = vi.fn<SceneRasterizerExportChannelV1['exportNode']>(
      () => {
        overrun('export');
        return {
          ok: true,
          bytes: new Uint8Array([1]),
          report: { outcomes: [] },
        };
      },
    );
    const composePng = vi.fn(() => {
      overrun('compose');
      return {
        pngBytes: new Uint8Array([1]),
        width: 1,
        height: 1,
        diagnostics: [],
      };
    });
    const rasterizer = createSceneRasterizer({
      now: () => {
        nowCount += 1;
        if (stage === 'hash' && nowCount >= 22) return 6;
        return clock;
      },
      createSession: () => {
        overrun('create');
        return {
          renderer: {
            rendererId: 'property-host',
            buildId: 'deadline-v1',
            backend: 'fake',
            colorProfile: 'srgb',
          },
          capture: { exportChannel: { exportNode }, composePng },
          dispose: () => {
            overrun('cleanup');
          },
        };
      },
      applyFacts: {
        create: () => {
          overrun('readiness');
          return {
            rootBounds: [{ rootId: 'root-a', bounds: { width: 1, height: 1 } }],
            diagnostics: [],
          };
        },
      },
    });

    const result = await rasterizer.rasterize({
      ...createRasterizerRequest(['root-a']),
      timeoutMs: 5,
    });

    const operation = {
      create: 'create-session',
      readiness: 'apply-snapshot',
      export: 'export-root',
      compose: 'encode-png',
      hash: 'encode-png',
      cleanup: 'dispose-session',
    }[stage];
    expect(result).toMatchObject({
      ok: false,
      failures: [
        { kind: 'operation-failed', operation, code: 'deadline-exceeded' },
      ],
    });
  },
);

it.prop([malformedHostSurfaceArb], { numRuns: 60 })(
  'rejects generated malformed host surfaces without invoking accessors',
  async (variant) => {
    let getterCalls = 0;
    const accessor = {
      enumerable: true,
      get: () => {
        getterCalls += 1;
        throw new Error('hostile getter must not run');
      },
    } as const;
    let renderer: unknown = {
      rendererId: 'property-host',
      buildId: 'malformed-v1',
      backend: 'fake',
      colorProfile: 'srgb',
    };
    if (variant === 'identity-accessor') {
      renderer = {
        buildId: 'malformed-v1',
        backend: 'fake',
        colorProfile: 'srgb',
      };
      Object.defineProperty(renderer, 'rendererId', accessor);
    }
    if (variant === 'identity-extra')
      renderer = { ...(renderer as object), extra: true };

    const oversized = new Array(10_001);
    Object.defineProperty(oversized, '0', accessor);
    const exoticArrayOf = <T>(entry: T): T[] => {
      const array = [entry];
      Object.setPrototypeOf(array, { inherited: true });
      return array;
    };
    let readinessResult: unknown = {
      rootBounds: [{ rootId: 'root-a', bounds: { width: 1, height: 1 } }],
      diagnostics: [],
    };
    if (variant === 'readiness-accessor') {
      readinessResult = { diagnostics: [] };
      Object.defineProperty(readinessResult, 'rootBounds', accessor);
    }
    if (variant === 'readiness-array') {
      readinessResult = {
        ...(readinessResult as object),
        diagnostics: oversized,
      };
    } else if (variant === 'readiness-array-prototype') {
      readinessResult = {
        ...(readinessResult as object),
        diagnostics: exoticArrayOf({
          kind: 'lossy-rendering',
          feature: 'exotic',
          nodeId: null,
        }),
      };
    }

    let exportResult: unknown = {
      ok: true,
      bytes: new Uint8Array([1]),
      report: { outcomes: [] },
    };
    if (variant === 'export-accessor') {
      exportResult = { bytes: new Uint8Array([1]), report: { outcomes: [] } };
      Object.defineProperty(exportResult, 'ok', accessor);
    } else if (variant === 'report-accessor') {
      const report = {};
      Object.defineProperty(report, 'outcomes', accessor);
      exportResult = { ok: true, bytes: new Uint8Array([1]), report };
    } else if (variant === 'report-array-prototype') {
      exportResult = {
        ok: true,
        bytes: new Uint8Array([1]),
        report: {
          outcomes: exoticArrayOf({ kind: 'vector', nodeId: 'root-a' }),
        },
      };
    } else if (variant === 'outcome-accessor') {
      const outcome = { nodeId: 'root-a' };
      Object.defineProperty(outcome, 'kind', accessor);
      exportResult = {
        ok: true,
        bytes: new Uint8Array([1]),
        report: { outcomes: [outcome] },
      };
    } else if (variant === 'reason-accessor') {
      const outcome = { kind: 'rasterized', nodeId: 'root-a' };
      Object.defineProperty(outcome, 'reason', accessor);
      exportResult = {
        ok: true,
        bytes: new Uint8Array([1]),
        report: { outcomes: [outcome] },
      };
    } else if (variant === 'export-prototype') {
      exportResult = Object.assign(
        Object.create({ inherited: true }),
        exportResult,
      );
    } else if (variant === 'export-symbol') {
      (exportResult as Record<PropertyKey, unknown>)[Symbol('extra')] = true;
    } else if (variant === 'export-proxy-trap') {
      exportResult = new Proxy(exportResult as object, {
        ownKeys: () => {
          throw new Error('host reflection trap');
        },
      });
    } else if (
      variant === 'shared-bytes' &&
      typeof SharedArrayBuffer !== 'undefined'
    ) {
      exportResult = {
        ok: true,
        bytes: new Uint8Array(new SharedArrayBuffer(1)),
        report: { outcomes: [] },
      };
    }

    let composeResult: unknown = {
      pngBytes: new Uint8Array([1]),
      width: 1,
      height: 1,
      diagnostics: [],
    };
    if (variant === 'composer-accessor') {
      composeResult = { width: 1, height: 1, diagnostics: [] };
      Object.defineProperty(composeResult, 'pngBytes', accessor);
    } else if (variant === 'composer-diagnostics-array') {
      composeResult = { ...(composeResult as object), diagnostics: oversized };
    } else if (variant === 'composer-array-prototype') {
      composeResult = {
        ...(composeResult as object),
        diagnostics: exoticArrayOf({
          kind: 'lossy-rendering',
          feature: 'exotic',
          nodeId: null,
        }),
      };
    } else if (variant === 'composer-prototype') {
      composeResult = Object.assign(
        Object.create({ inherited: true }),
        composeResult,
      );
    }

    const exportNode = vi.fn<SceneRasterizerExportChannelV1['exportNode']>(
      () => exportResult as never,
    );
    const composePng = vi.fn(() => composeResult as never);
    const rasterizer = createProductionSceneRasterizerForTesting(
      {
        createSession: () => ({
          renderer: renderer as never,
          readiness: {
            registerResources: () => [],
            prepareGeometry: () => ({ ok: true }),
            applySnapshot: () => readinessResult as never,
            settleRender: () => ({
              status: 'full' as const,
              frames: 1,
              elapsedMs: 0,
            }),
          },
          capture: { exportChannel: { exportNode }, composePng },
          dispose: () => undefined,
        }),
      },
      {},
    );

    const result = await rasterizer.rasterize(
      createRasterizerRequest(['root-a']),
    );

    expect(result.ok).toBe(false);
    expect(getterCalls).toBe(0);
    if (variant.startsWith('identity') || variant.startsWith('readiness')) {
      expect(composePng).not.toHaveBeenCalled();
    }
    if (!variant.startsWith('composer'))
      expect(composePng).not.toHaveBeenCalled();
  },
);

it.prop([asyncDeadlineStageArb, lateSettlementArb], { numRuns: 30 })(
  'settles generated async deadlines and absorbs every late resolution or rejection',
  async (stage, lateSettlement) => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const pending = deferred<unknown>();
    let disposeCount = 0;
    let composeCount = 0;
    const session = {
      renderer: {
        rendererId: 'property-host',
        buildId: 'async-deadline-v1',
        backend: 'fake',
        colorProfile: 'srgb',
      },
      capture: {
        exportChannel: {
          exportNode: (() =>
            stage === 'export'
              ? (pending.promise as never)
              : {
                  ok: true,
                  bytes: new Uint8Array([1]),
                  report: { outcomes: [] },
                }) satisfies SceneRasterizerExportChannelV1['exportNode'],
        },
        composePng: () => {
          composeCount += 1;
          return stage === 'compose'
            ? (pending.promise as never)
            : {
                pngBytes: new Uint8Array([1]),
                width: 1,
                height: 1,
                diagnostics: [],
              };
        },
      },
      dispose: () => {
        disposeCount += 1;
        return stage === 'cleanup'
          ? (pending.promise as Promise<never>)
          : undefined;
      },
    };
    const rasterizer = createSceneRasterizer({
      now: () => Date.now(),
      createSession: () =>
        stage === 'create' ? (pending.promise as never) : session,
      applyFacts: {
        create: () =>
          stage === 'readiness'
            ? (pending.promise as never)
            : {
                rootBounds: [
                  { rootId: 'root-a', bounds: { width: 1, height: 1 } },
                ],
                diagnostics: [],
              },
      },
    });
    try {
      const pendingResult = rasterizer.rasterize({
        ...createRasterizerRequest(['root-a']),
        timeoutMs: 5,
      });
      await vi.advanceTimersByTimeAsync(5);
      const result = await pendingResult;
      const composeAtSettlement = composeCount;

      expect(result).toMatchObject({
        ok: false,
        failures: [{ kind: 'operation-failed', code: 'deadline-exceeded' }],
      });
      if (lateSettlement === 'reject') {
        pending.reject(new Error(`late ${stage} rejection`));
      } else if (stage === 'create') {
        pending.resolve(session);
      } else if (stage === 'readiness') {
        pending.resolve({
          rootBounds: [{ rootId: 'root-a', bounds: { width: 1, height: 1 } }],
          diagnostics: [],
        });
      } else if (stage === 'export') {
        pending.resolve({
          ok: true,
          bytes: new Uint8Array([1]),
          report: { outcomes: [] },
        });
      } else if (stage === 'compose') {
        pending.resolve({
          pngBytes: new Uint8Array([1]),
          width: 1,
          height: 1,
          diagnostics: [],
        });
      } else {
        pending.resolve(undefined);
      }
      await flushMicrotasks();

      expect(composeCount).toBe(composeAtSettlement);
      expect(disposeCount).toBe(
        stage === 'create' ? (lateSettlement === 'resolve' ? 1 : 0) : 1,
      );
      expect(disposeCount).toBeLessThanOrEqual(1);
    } finally {
      pending.promise.catch(() => undefined);
      vi.useRealTimers();
    }
  },
);

it.prop(
  [fc.constantFrom('readiness', 'export'), selectedRootOrderArb, fc.nat()],
  { numRuns: 36 },
)(
  'never exports before successful readiness and never composes after a failed export',
  async (failureStage, rootIds, generatedIndex) => {
    const failedExport = generatedIndex % rootIds.length;
    let exportCount = 0;
    const exportNode = vi.fn<SceneRasterizerExportChannelV1['exportNode']>(
      () => {
        const current = exportCount++;
        return failureStage === 'export' && current === failedExport
          ? {
              ok: false,
              error: { kind: 'failed', detail: 'generated export failure' },
              report: { outcomes: [] },
            }
          : { ok: true, bytes: new Uint8Array([1]), report: { outcomes: [] } };
      },
    );
    const composePng = vi.fn(() => ({
      pngBytes: new Uint8Array([1]),
      width: 1,
      height: 1,
      diagnostics: [],
    }));
    const rasterizer = createProductionSceneRasterizerForTesting(
      {
        createSession: () => ({
          renderer: {
            rendererId: 'property-host',
            buildId: 'guard-v1',
            backend: 'fake',
            colorProfile: 'srgb',
          },
          readiness: {
            registerResources: () => [],
            prepareGeometry: () => ({ ok: true }),
            applySnapshot: ({ selection }) => ({
              rootBounds: selection.rootIds.map((rootId) => ({
                rootId,
                bounds: { width: 1, height: 1 },
              })),
              diagnostics: [],
            }),
            settleRender: () =>
              failureStage === 'readiness'
                ? { status: 'exhausted' as const, frames: 240, elapsedMs: 1 }
                : { status: 'full' as const, frames: 1, elapsedMs: 0 },
          },
          capture: { exportChannel: { exportNode }, composePng },
          dispose: () => undefined,
        }),
      },
      {},
    );

    const result = await rasterizer.rasterize({
      ...createRasterizerRequest(),
      selection: { rootIds: [...rootIds] },
    });

    expect(result.ok).toBe(false);
    expect(composePng).not.toHaveBeenCalled();
    expect(exportNode).toHaveBeenCalledTimes(
      failureStage === 'readiness' ? 0 : failedExport + 1,
    );
  },
);
