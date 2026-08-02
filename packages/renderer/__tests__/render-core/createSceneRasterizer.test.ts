import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import type { ExportResult } from '@repo/engine/export';
import { createNode } from '@repo/engine/nodes';
import {
  createNativeSceneResourceBundle,
  encodeNativeSceneSnapshot,
  hashNativeSceneSnapshot,
} from '@repo/engine/serialization';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import type { ExportChannel } from '../../src/render-core/readback/ExportChannel';
import { CANDIDATE_RENDER_LIMITS } from '../../src/render-core/candidateRenderLimits';
import {
  createSceneRasterizer,
  type CreateSceneRasterizerDependenciesV1,
  type SceneRasterizerComposeResultV1,
  type SceneRasterizerHostSessionV1,
  type SceneRasterizerReadinessResultV1,
  type SceneRasterizerReadinessInputV1,
} from '../../src/render-core/createSceneRasterizer';

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, reject, resolve };
}

function request() {
  const graph = createStandaloneSceneGraph();
  const root = createNode('frame');
  root.id = 'root';
  root.name = 'root';
  graph.addNode(root);
  const snapshot = encodeNativeSceneSnapshot(graph, ['root']);
  return {
    materialization: {
      snapshot,
      resources: createNativeSceneResourceBundle({
        schemaVersion: 1,
        fonts: [],
        images: [],
        variableSets: [],
        variableModes: [],
        variableCollections: [],
        activeVariableModes: [],
      }),
      snapshotHash: hashNativeSceneSnapshot(snapshot),
    },
    viewport: {
      scale: 1,
      width: 100,
      height: 100,
      contentsOnly: true,
      background: { kind: 'transparent' as const },
      maxOutputBytes: 1_024,
    },
  };
}

function requestForRoots(rootIds: readonly string[], maxOutputBytes = 1_024) {
  const graph = createStandaloneSceneGraph();
  for (const id of rootIds) {
    const root = createNode('frame');
    root.id = id;
    root.name = id;
    graph.addNode(root);
  }
  const snapshot = encodeNativeSceneSnapshot(graph, rootIds);
  return {
    materialization: {
      snapshot,
      resources: createNativeSceneResourceBundle({
        schemaVersion: 1,
        fonts: [],
        images: [],
        variableSets: [],
        variableModes: [],
        variableCollections: [],
        activeVariableModes: [],
      }),
      snapshotHash: hashNativeSceneSnapshot(snapshot),
    },
    selection: { rootIds: [...rootIds].reverse() },
    viewport: {
      scale: 1,
      width: 100,
      height: 100,
      contentsOnly: true,
      background: { kind: 'transparent' as const },
      maxOutputBytes,
    },
  };
}

function successDependencies() {
  const calls: string[] = [];
  const exportNode = vi.fn<ExportChannel['exportNode']>(() => ({
    ok: true,
    bytes: new Uint8Array([1, 2, 3]),
    report: { outcomes: [] },
  }));
  const dispose = vi.fn(() => undefined);
  const dependencies: CreateSceneRasterizerDependenciesV1 = {
    createSession: () => ({
      renderer: {
        rendererId: 'render-core',
        buildId: 'build-1',
        backend: 'fake',
        colorProfile: 'srgb',
      },
      capture: {
        exportChannel: { exportNode },
        composePng: (roots) => ({
          pngBytes: new Uint8Array(roots.flatMap(({ pngBytes }) => [...pngBytes])),
          width: 1,
          height: 1,
          diagnostics: [],
        }),
      },
      dispose,
    }),
    readiness: {
      prepare: () => ({
        ok: true,
        rootBounds: [{ rootId: 'root', bounds: { width: 10, height: 20 } }],
        diagnostics: [],
        degradations: [],
      }),
    },
  };
  return { calls, dependencies, dispose, exportNode };
}

describe('createSceneRasterizer', () => {
  it('runs readiness before ordered export/composition and hashes owned PNG bytes', async () => {
    const { dependencies, dispose, exportNode } = successDependencies();
    const rasterizer = createSceneRasterizer(dependencies);

    const result = await rasterizer.rasterize(request());

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect([...result.artifact.pngBytes]).toEqual([1, 2, 3]);
    expect(result.artifact.sha256).toBe(
      'sha256:039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81',
    );
    expect(result.artifact.rootIds).toEqual(['root']);
    expect(exportNode).toHaveBeenCalledWith('root', {
      scale: 1,
      format: 'png',
      contentsOnly: true,
      bounds: { width: 10, height: 20 },
      limits: { maxBytes: 1_024, maxPixels: 64_000_000, maxMs: expect.any(Number) },
      signal: expect.any(AbortSignal),
    });
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(Object.isFrozen(result.artifact)).toBe(true);
  });

  it('keeps capture capabilities out of the mandatory readiness input type', () => {
    expectTypeOf<SceneRasterizerReadinessInputV1>().not.toHaveProperty('session');
    expectTypeOf<SceneRasterizerReadinessInputV1>().not.toHaveProperty('capture');
    expectTypeOf<SceneRasterizerReadinessInputV1>().not.toHaveProperty(
      'exportChannel',
    );
    expectTypeOf<SceneRasterizerReadinessInputV1>().not.toHaveProperty(
      'composePng',
    );
  });

  it('snapshots session and capture strictly before readiness and invokes no capture capability early', async () => {
    const readiness = vi.fn(() => ({
      ok: true as const,
      rootBounds: [{ rootId: 'root', bounds: { width: 1, height: 1 } }],
      diagnostics: [],
      degradations: [],
    }));
    const dispose = vi.fn();
    const composeGetter = vi.fn(() => {
      throw new Error('capture getter must not run');
    });
    const capture: Record<string, unknown> = {
      exportChannel: { exportNode: vi.fn() },
    };
    Object.defineProperty(capture, 'composePng', {
      enumerable: true,
      get: composeGetter,
    });
    const rasterizer = createSceneRasterizer({
      createSession: () => ({
        renderer: {
          rendererId: 'renderer',
          buildId: 'build',
          backend: 'fake',
          colorProfile: 'srgb',
        },
        capture,
        dispose,
      }) as never,
      readiness: { prepare: readiness },
    });

    const result = await rasterizer.rasterize(request());

    expect(result.ok).toBe(false);
    expect(readiness).not.toHaveBeenCalled();
    expect(composeGetter).not.toHaveBeenCalled();
    expect(dispose).toHaveBeenCalledTimes(1);

    const identityReadiness = vi.fn();
    const identityDispose = vi.fn();
    const invalidIdentity = await createSceneRasterizer({
      createSession: () => ({
        renderer: {
          rendererId: 'renderer',
          buildId: 'build',
          backend: 'fake',
          colorProfile: 'srgb',
          extra: 'forbidden',
        },
        capture: {
          exportChannel: { exportNode: vi.fn() },
          composePng: vi.fn(),
        },
        dispose: identityDispose,
      }) as never,
      readiness: { prepare: identityReadiness },
    }).rasterize(request());
    expect(invalidIdentity.ok).toBe(false);
    expect(identityReadiness).not.toHaveBeenCalled();
    expect(identityDispose).toHaveBeenCalledTimes(1);
  });

  it('exports exact selected-root order with readiness bounds and one decreasing global deadline budget', async () => {
    const rootIds = ['root-a', 'root-b'];
    const input = requestForRoots(rootIds);
    const exportNode = vi.fn<ExportChannel['exportNode']>((rootId) => ({
      ok: true,
      bytes: new Uint8Array(rootId === 'root-b' ? [2] : [1]),
      report: { outcomes: [] },
    }));
    const composePng = vi.fn((roots: readonly { rootId: string; pngBytes: Uint8Array }[]) => ({
      pngBytes: new Uint8Array(roots.flatMap(({ pngBytes }) => [...pngBytes])),
      width: 2,
      height: 1,
      diagnostics: [],
    }));
    let clock = 0;
    const rasterizer = createSceneRasterizer({
      now: () => clock++,
      createSession: () => ({
        renderer: {
          rendererId: 'renderer',
          buildId: 'build',
          backend: 'fake',
          colorProfile: 'srgb',
        },
        capture: { exportChannel: { exportNode }, composePng },
        dispose: () => undefined,
      }),
      readiness: {
        prepare: () => ({
          ok: true,
          rootBounds: [
            { rootId: 'root-b', bounds: { width: 20, height: 10 } },
            { rootId: 'root-a', bounds: { width: 30, height: 15 } },
          ],
          diagnostics: [],
          degradations: [],
        }),
      },
    });

    const result = await rasterizer.rasterize(input);

    expect(result.ok).toBe(true);
    expect(exportNode.mock.calls.map(([rootId]) => rootId)).toEqual([
      'root-b',
      'root-a',
    ]);
    expect(exportNode.mock.calls[0]?.[1]).toMatchObject({
      bounds: { width: 20, height: 10 },
      limits: { maxBytes: 1_024, maxPixels: 64_000_000 },
    });
    expect(exportNode.mock.calls[1]?.[1]).toMatchObject({
      bounds: { width: 30, height: 15 },
      limits: { maxBytes: 1_024, maxPixels: 64_000_000 },
    });
    expect(
      exportNode.mock.calls[1]![1].limits!.maxMs!,
    ).toBeLessThan(exportNode.mock.calls[0]![1].limits!.maxMs!);
    expect(composePng.mock.calls[0]?.[0].map(({ rootId }) => rootId)).toEqual([
      'root-b',
      'root-a',
    ]);
  });

  it('snapshots synchronous host bytes before queued post-return mutation', async () => {
    const rootBytes = new Uint8Array([1, 2, 3]);
    const composedBytes = new Uint8Array([4, 5, 6]);
    const rasterizer = createSceneRasterizer({
      createSession: () => ({
        renderer: {
          rendererId: 'renderer',
          buildId: 'build',
          backend: 'fake',
          colorProfile: 'srgb',
        },
        capture: {
          exportChannel: {
            exportNode: () => {
              queueMicrotask(() => rootBytes.fill(9));
              return { ok: true, bytes: rootBytes, report: { outcomes: [] } };
            },
          },
          composePng: () => {
            queueMicrotask(() => composedBytes.fill(8));
            return {
              pngBytes: composedBytes,
              width: 1,
              height: 1,
              diagnostics: [],
            };
          },
        },
        dispose: () => undefined,
      }),
      readiness: {
        prepare: () => ({
          ok: true,
          rootBounds: [{ rootId: 'root', bounds: { width: 1, height: 1 } }],
          diagnostics: [],
          degradations: [],
        }),
      },
    });

    const result = await rasterizer.rasterize(request());

    expect(result.ok).toBe(true);
    if (result.ok) expect([...result.artifact.pngBytes]).toEqual([4, 5, 6]);
  });

  it('enforces one cumulative root-byte budget before composition while retaining exact per-root limits', async () => {
    const input = requestForRoots(['root-a', 'root-b'], 5);
    const exportNode = vi.fn<ExportChannel['exportNode']>(() => ({
      ok: true,
      bytes: new Uint8Array([1, 2, 3]),
      report: { outcomes: [] },
    }));
    const composePng = vi.fn();
    const rasterizer = createSceneRasterizer({
      createSession: () => ({
        renderer: {
          rendererId: 'renderer',
          buildId: 'build',
          backend: 'fake',
          colorProfile: 'srgb',
        },
        capture: { exportChannel: { exportNode }, composePng },
        dispose: () => undefined,
      }),
      readiness: {
        prepare: () => ({
          ok: true,
          rootBounds: [
            { rootId: 'root-b', bounds: { width: 1, height: 1 } },
            { rootId: 'root-a', bounds: { width: 1, height: 1 } },
          ],
          diagnostics: [],
          degradations: [],
        }),
      },
    });

    const result = await rasterizer.rasterize(input);

    expect(result).toMatchObject({
      ok: false,
      failures: [
        {
          kind: 'resource-limit',
          limit: 'output-bytes',
          actual: 6,
          maximum: 5,
        },
      ],
    });
    expect(exportNode).toHaveBeenCalledTimes(2);
    expect(exportNode.mock.calls.every(([, options]) => options.limits?.maxBytes === 5)).toBe(
      true,
    );
    expect(composePng).not.toHaveBeenCalled();
  });

  it('bounds readiness and export-report arrays before invoking hostile element accessors', async () => {
    const readinessGetter = vi.fn(() => {
      throw new Error('readiness entry getter must not run');
    });
    const oversizedDiagnostics = new Array(CANDIDATE_RENDER_LIMITS.maxNodes + 1);
    Object.defineProperty(oversizedDiagnostics, '0', {
      enumerable: true,
      get: readinessGetter,
    });
    const exportNode = vi.fn<ExportChannel['exportNode']>();
    const first = createSceneRasterizer({
      createSession: () => ({
        renderer: {
          rendererId: 'renderer',
          buildId: 'build',
          backend: 'fake',
          colorProfile: 'srgb',
        },
        capture: { exportChannel: { exportNode }, composePng: vi.fn() },
        dispose: () => undefined,
      }),
      readiness: {
        prepare: () => ({
          ok: true,
          rootBounds: [{ rootId: 'root', bounds: { width: 1, height: 1 } }],
          diagnostics: oversizedDiagnostics,
          degradations: [],
        }),
      },
    });

    const readinessResult = await first.rasterize(request());

    expect(readinessResult.ok).toBe(false);
    expect(readinessGetter).not.toHaveBeenCalled();
    expect(exportNode).not.toHaveBeenCalled();

    const outcomeGetter = vi.fn(() => {
      throw new Error('report entry getter must not run');
    });
    const oversizedOutcomes = new Array(2);
    Object.defineProperty(oversizedOutcomes, '0', {
      enumerable: true,
      get: outcomeGetter,
    });
    const composePng = vi.fn();
    const second = createSceneRasterizer({
      createSession: () => ({
        renderer: {
          rendererId: 'renderer',
          buildId: 'build',
          backend: 'fake',
          colorProfile: 'srgb',
        },
        capture: {
          exportChannel: {
            exportNode: () => ({
              ok: true,
              bytes: new Uint8Array([1]),
              report: { outcomes: oversizedOutcomes },
            }),
          },
          composePng,
        },
        dispose: () => undefined,
      }),
      readiness: {
        prepare: () => ({
          ok: true,
          rootBounds: [{ rootId: 'root', bounds: { width: 1, height: 1 } }],
          diagnostics: [],
          degradations: [],
        }),
      },
    });

    const reportResult = await second.rasterize(request());

    expect(reportResult.ok).toBe(false);
    expect(outcomeGetter).not.toHaveBeenCalled();
    expect(composePng).not.toHaveBeenCalled();
  });

  it('bounds export-report outcomes cumulatively across selected roots', async () => {
    let exportCount = 0;
    const exportNode = vi.fn<ExportChannel['exportNode']>(() => {
      exportCount += 1;
      return {
        ok: true,
        bytes: new Uint8Array([exportCount]),
        report: {
          outcomes:
            exportCount === 1
              ? [
                  { kind: 'vector' as const, nodeId: 'a' },
                  { kind: 'vector' as const, nodeId: 'b' },
                ]
              : [{ kind: 'vector' as const, nodeId: 'a' }],
        },
      };
    });
    const composePng = vi.fn(() => ({
      pngBytes: new Uint8Array([1]),
      width: 1,
      height: 1,
      diagnostics: [],
    }));
    const rasterizer = createSceneRasterizer({
      createSession: () => ({
        renderer: {
          rendererId: 'renderer',
          buildId: 'build',
          backend: 'fake',
          colorProfile: 'srgb',
        },
        capture: { exportChannel: { exportNode }, composePng },
        dispose: () => undefined,
      }),
      readiness: {
        prepare: () => ({
          ok: true,
          rootBounds: [
            { rootId: 'b', bounds: { width: 1, height: 1 } },
            { rootId: 'a', bounds: { width: 1, height: 1 } },
          ],
          diagnostics: [],
          degradations: [],
        }),
      },
    });

    const result = await rasterizer.rasterize(requestForRoots(['a', 'b']));

    expect(result).toMatchObject({
      ok: false,
      failures: [
        {
          kind: 'operation-failed',
          operation: 'export-root',
          code: 'host-rejected',
          rootId: 'a',
        },
      ],
    });
    expect(exportNode).toHaveBeenCalledTimes(2);
    expect(composePng).not.toHaveBeenCalled();
  });

  it('returns every strict readiness failure unchanged and invokes no capture capability', async () => {
    const exportNode = vi.fn<ExportChannel['exportNode']>();
    const composePng = vi.fn();
    const dispose = vi.fn(() => undefined);
    const failures = [
      { kind: 'missing-font' as const, resourceId: 'font-1' },
      {
        kind: 'operation-failed' as const,
        operation: 'settle-render' as const,
        code: 'host-rejected' as const,
        rootId: null,
        message: 'layout did not settle',
      },
    ];
    const prepare = vi.fn(() => ({ ok: false as const, failures }));
    const rasterizer = createSceneRasterizer({
      createSession: () => ({
        renderer: {
          rendererId: 'renderer',
          buildId: 'build',
          backend: 'fake',
          colorProfile: 'srgb',
        },
        capture: { exportChannel: { exportNode }, composePng },
        dispose,
      }),
      readiness: { prepare },
    });

    const result = await rasterizer.rasterize(request());

    expect(result).toEqual({ ok: false, failures });
    expect(Object.isFrozen(result)).toBe(true);
    if (!result.ok) expect(Object.isFrozen(result.failures)).toBe(true);
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(exportNode).not.toHaveBeenCalled();
    expect(composePng).not.toHaveBeenCalled();
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it('rejects malformed readiness root-bound bijections before export', async () => {
    const valid = (rootId: string, width = 1, height = 1) => ({
      rootId,
      bounds: { width, height },
    });
    const cases = [
      [],
      [valid('b'), valid('b')],
      [valid('a'), valid('b')],
      [valid('b'), valid('a'), valid('extra')],
      [valid('b', 0), valid('a')],
      [valid('b', 1, Number.POSITIVE_INFINITY), valid('a')],
      [valid('b', CANDIDATE_RENDER_LIMITS.maxDimension + 1), valid('a')],
    ];
    for (const rootBounds of cases) {
      const exportNode = vi.fn<ExportChannel['exportNode']>();
      const composePng = vi.fn();
      const prepare = vi.fn(() => ({
        ok: true as const,
        rootBounds,
        diagnostics: [],
        degradations: [],
      }));
      const rasterizer = createSceneRasterizer({
        createSession: () => ({
          renderer: {
            rendererId: 'renderer',
            buildId: 'build',
            backend: 'fake',
            colorProfile: 'srgb',
          },
          capture: { exportChannel: { exportNode }, composePng },
          dispose: () => undefined,
        }),
        readiness: { prepare },
      });

      const result = await rasterizer.rasterize(requestForRoots(['a', 'b']));

      expect(result).toMatchObject({
        ok: false,
        failures: [
          {
            kind: 'operation-failed',
            operation: 'settle-render',
            code: 'host-rejected',
            rootId: null,
          },
        ],
      });
      expect(prepare).toHaveBeenCalledTimes(1);
      expect(exportNode).not.toHaveBeenCalled();
      expect(composePng).not.toHaveBeenCalled();
    }
  });

  it('accepts ordinary and cross-realm ArrayBuffers but rejects SharedArrayBuffer bytes before composition', async () => {
    const iframe = document.createElement('iframe');
    document.body.append(iframe);
    const contentWindow = iframe.contentWindow as typeof window;
    try {
      const CrossRealmUint8Array = contentWindow.Uint8Array;
      const crossRealmBytes = new CrossRealmUint8Array([1, 2, 3]);
      const local = successDependencies();
      local.dependencies.createSession = () => ({
        renderer: {
          rendererId: 'renderer',
          buildId: 'build',
          backend: 'fake',
          colorProfile: 'srgb',
        },
        capture: {
          exportChannel: {
            exportNode: () => ({
              ok: true,
              bytes: crossRealmBytes,
              report: { outcomes: [] },
            }),
          },
          composePng: () => ({
            pngBytes: new Uint8Array([4, 5, 6]),
            width: 1,
            height: 1,
            diagnostics: [],
          }),
        },
        dispose: () => undefined,
      });
      const accepted = await createSceneRasterizer(local.dependencies).rasterize(request());
      expect(accepted.ok).toBe(true);

      const composeAfterWrongExport = vi.fn();
      const wrongExport = await createSceneRasterizer({
        createSession: () => ({
          renderer: {
            rendererId: 'renderer',
            buildId: 'build',
            backend: 'fake',
            colorProfile: 'srgb',
          },
          capture: {
            exportChannel: {
              exportNode: () => ({
                ok: true,
                bytes: new Int16Array([257]) as never,
                report: { outcomes: [] },
              }),
            },
            composePng: composeAfterWrongExport,
          },
          dispose: () => undefined,
        }),
        readiness: local.dependencies.readiness,
      }).rasterize(request());
      expect(wrongExport.ok).toBe(false);
      expect(composeAfterWrongExport).not.toHaveBeenCalled();

      const wrongComposition = await createSceneRasterizer({
        ...local.dependencies,
        createSession: () => ({
          renderer: {
            rendererId: 'renderer',
            buildId: 'build',
            backend: 'fake',
            colorProfile: 'srgb',
          },
          capture: {
            exportChannel: { exportNode: local.exportNode },
            composePng: () => ({
              pngBytes: new Float32Array([1]) as never,
              width: 1,
              height: 1,
              diagnostics: [],
            }),
          },
          dispose: () => undefined,
        }),
      }).rasterize(request());
      expect(wrongComposition.ok).toBe(false);

      if (typeof SharedArrayBuffer !== 'undefined') {
        const composePng = vi.fn();
        const sharedBytes = new Uint8Array(new SharedArrayBuffer(3));
        const rejected = await createSceneRasterizer({
          createSession: () => ({
            renderer: {
              rendererId: 'renderer',
              buildId: 'build',
              backend: 'fake',
              colorProfile: 'srgb',
            },
            capture: {
              exportChannel: {
                exportNode: () => ({
                  ok: true,
                  bytes: sharedBytes,
                  report: { outcomes: [] },
                }),
              },
              composePng,
            },
            dispose: () => undefined,
          }),
          readiness: local.dependencies.readiness,
        }).rasterize(request());
        expect(rejected.ok).toBe(false);
        expect(composePng).not.toHaveBeenCalled();
      }
    } finally {
      contentWindow.close();
      iframe.remove();
    }
  });

  it('translates strict non-vector reports and validates measured composer limits', async () => {
    const composePng = vi.fn(() => ({
      pngBytes: new Uint8Array(6),
      width: 1,
      height: 1,
      diagnostics: [],
    }));
    const rasterizer = createSceneRasterizer({
      createSession: () => ({
        renderer: {
          rendererId: 'renderer',
          buildId: 'build',
          backend: 'fake',
          colorProfile: 'srgb',
        },
        capture: {
          exportChannel: {
            exportNode: () => ({
              ok: true,
              bytes: new Uint8Array([1]),
              report: {
                outcomes: [
                  {
                    kind: 'approximated',
                    nodeId: 'root',
                    reason: { code: 'squircle-approximated' },
                  },
                ],
              },
            }),
          },
          composePng,
        },
        dispose: () => undefined,
      }),
      readiness: {
        prepare: () => ({
          ok: true,
          rootBounds: [{ rootId: 'root', bounds: { width: 1, height: 1 } }],
          diagnostics: [],
          degradations: [],
        }),
      },
    });
    const input = request();
    input.viewport.maxOutputBytes = 5;

    const result = await rasterizer.rasterize(input);

    expect(result).toMatchObject({
      ok: false,
      failures: [
        {
          kind: 'resource-limit',
          limit: 'output-bytes',
          actual: 6,
          maximum: 5,
        },
      ],
    });
    expect(composePng).toHaveBeenCalledTimes(1);
  });

  it('maps current typed ExportChannel failures without composition', async () => {
    const cases = [
      [
        { kind: 'cancelled' as const },
        { kind: 'cancelled' },
      ],
      [
        { kind: 'failed' as const, detail: 'backend failed' },
        {
          kind: 'operation-failed',
          operation: 'export-root',
          code: 'export-failed',
          rootId: 'root',
        },
      ],
      [
        { kind: 'resource-limit' as const, limit: 'time' as const },
        {
          kind: 'operation-failed',
          operation: 'export-root',
          code: 'deadline-exceeded',
          rootId: 'root',
        },
      ],
      [
        { kind: 'resource-limit' as const, limit: 'bytes' as const },
        {
          kind: 'operation-failed',
          operation: 'export-root',
          code: 'export-failed',
          rootId: 'root',
        },
      ],
    ] as const;
    for (const [error, expected] of cases) {
      const composePng = vi.fn();
      const rasterizer = createSceneRasterizer({
        createSession: () => ({
          renderer: {
            rendererId: 'renderer',
            buildId: 'build',
            backend: 'fake',
            colorProfile: 'srgb',
          },
          capture: {
            exportChannel: {
              exportNode: () => ({ ok: false, error, report: { outcomes: [] } }),
            },
            composePng,
          },
          dispose: () => undefined,
        }),
        readiness: {
          prepare: () => ({
            ok: true,
            rootBounds: [{ rootId: 'root', bounds: { width: 1, height: 1 } }],
            diagnostics: [],
            degradations: [],
          }),
        },
      });

      const result = await rasterizer.rasterize(request());

      expect(result).toMatchObject({ ok: false, failures: [expected] });
      expect(composePng).not.toHaveBeenCalled();
    }
  });

  it('reports measured composer dimension/pixel limits and bounds diagnostics before entry access', async () => {
    const cases = [
      [8_193, 1, 'dimension', 8_193, 8_192],
      [8_001, 8_000, 'pixel-count', 64_008_000, 64_000_000],
    ] as const;
    for (const [width, height, limit, actual, maximum] of cases) {
      const local = successDependencies();
      local.dependencies.createSession = () => ({
        renderer: {
          rendererId: 'renderer',
          buildId: 'build',
          backend: 'fake',
          colorProfile: 'srgb',
        },
        capture: {
          exportChannel: { exportNode: local.exportNode },
          composePng: () => ({
            pngBytes: new Uint8Array([1]),
            width,
            height,
            diagnostics: [],
          }),
        },
        dispose: () => undefined,
      });
      const result = await createSceneRasterizer(local.dependencies).rasterize(request());
      expect(result).toMatchObject({
        ok: false,
        failures: [{ kind: 'resource-limit', limit, actual, maximum }],
      });
    }

    const diagnosticsGetter = vi.fn(() => {
      throw new Error('composer diagnostic getter must not run');
    });
    const diagnostics = new Array(CANDIDATE_RENDER_LIMITS.maxNodes + 1);
    Object.defineProperty(diagnostics, '0', {
      enumerable: true,
      get: diagnosticsGetter,
    });
    const local = successDependencies();
    local.dependencies.createSession = () => ({
      renderer: {
        rendererId: 'renderer',
        buildId: 'build',
        backend: 'fake',
        colorProfile: 'srgb',
      },
      capture: {
        exportChannel: { exportNode: local.exportNode },
        composePng: () => ({
          pngBytes: new Uint8Array([1]),
          width: 1,
          height: 1,
          diagnostics,
        }),
      },
      dispose: () => undefined,
    });
    const result = await createSceneRasterizer(local.dependencies).rasterize(request());
    expect(result.ok).toBe(false);
    expect(diagnosticsGetter).not.toHaveBeenCalled();
  });

  it('short-circuits an already-aborted request before session or readiness work', async () => {
    const controller = new AbortController();
    controller.abort();
    const createSession = vi.fn<CreateSceneRasterizerDependenciesV1['createSession']>();
    const prepare = vi.fn<CreateSceneRasterizerDependenciesV1['readiness']['prepare']>();
    const rasterizer = createSceneRasterizer({
      createSession,
      readiness: { prepare },
    });

    const result = await rasterizer.rasterize({
      ...request(),
      signal: controller.signal,
    });

    expect(result).toMatchObject({ ok: false, failures: [{ kind: 'cancelled' }] });
    expect(createSession).not.toHaveBeenCalled();
    expect(prepare).not.toHaveBeenCalled();
  });

  it('cancels a hanging async session and disposes a late session resolution exactly once', async () => {
    const controller = new AbortController();
    const pendingSession = deferred<SceneRasterizerHostSessionV1>();
    const dispose = vi.fn(() => undefined);
    const createSession = vi.fn(() => pendingSession.promise);
    const prepare = vi.fn<CreateSceneRasterizerDependenciesV1['readiness']['prepare']>();
    const rasterizer = createSceneRasterizer({
      createSession,
      readiness: { prepare },
    });

    const pendingResult = rasterizer.rasterize({
      ...request(),
      signal: controller.signal,
    });
    await vi.waitFor(() => expect(createSession).toHaveBeenCalledTimes(1));
    controller.abort();

    await expect(pendingResult).resolves.toMatchObject({
      ok: false,
      failures: [{ kind: 'cancelled' }],
    });
    expect(prepare).not.toHaveBeenCalled();

    pendingSession.resolve({
      renderer: {
        rendererId: 'renderer',
        buildId: 'build',
        backend: 'fake',
        colorProfile: 'srgb',
      },
      capture: { exportChannel: { exportNode: vi.fn() }, composePng: vi.fn() },
      dispose,
    });
    await vi.waitFor(() => expect(dispose).toHaveBeenCalledTimes(1));
  });

  it('cancels hanging async readiness and ignores both late resolution and rejection', async () => {
    for (const lateSettlement of ['resolve', 'reject'] as const) {
      const controller = new AbortController();
      const pendingReadiness = deferred<SceneRasterizerReadinessResultV1>();
      const exportNode = vi.fn<ExportChannel['exportNode']>();
      const composePng = vi.fn();
      const dispose = vi.fn(() => undefined);
      const prepare = vi.fn(() => pendingReadiness.promise);
      const rasterizer = createSceneRasterizer({
        createSession: () => ({
          renderer: {
            rendererId: 'renderer',
            buildId: 'build',
            backend: 'fake',
            colorProfile: 'srgb',
          },
          capture: { exportChannel: { exportNode }, composePng },
          dispose,
        }),
        readiness: { prepare },
      });

      const pendingResult = rasterizer.rasterize({
        ...request(),
        signal: controller.signal,
      });
      await vi.waitFor(() => expect(prepare).toHaveBeenCalledTimes(1));
      controller.abort();

      await expect(pendingResult).resolves.toMatchObject({
        ok: false,
        failures: [{ kind: 'cancelled' }],
      });
      expect(dispose).toHaveBeenCalledTimes(1);
      if (lateSettlement === 'resolve') {
        pendingReadiness.resolve({
          ok: true,
          rootBounds: [{ rootId: 'root', bounds: { width: 1, height: 1 } }],
          diagnostics: [],
          degradations: [],
        });
      } else {
        pendingReadiness.reject(new Error('late readiness rejection'));
      }
      await Promise.resolve();
      expect(exportNode).not.toHaveBeenCalled();
      expect(composePng).not.toHaveBeenCalled();
      expect(dispose).toHaveBeenCalledTimes(1);
    }
  });

  it('cancels a hanging async export and ignores its late result without composition', async () => {
    const controller = new AbortController();
    const pendingExport = deferred<ExportResult>();
    const exportNode = vi.fn<ExportChannel['exportNode']>(() => pendingExport.promise);
    const composePng = vi.fn();
    const dispose = vi.fn(() => undefined);
    const rasterizer = createSceneRasterizer({
      createSession: () => ({
        renderer: {
          rendererId: 'renderer',
          buildId: 'build',
          backend: 'fake',
          colorProfile: 'srgb',
        },
        capture: { exportChannel: { exportNode }, composePng },
        dispose,
      }),
      readiness: successDependencies().dependencies.readiness,
    });

    const pendingResult = rasterizer.rasterize({
      ...request(),
      signal: controller.signal,
    });
    await vi.waitFor(() => expect(exportNode).toHaveBeenCalledTimes(1));
    controller.abort();

    await expect(pendingResult).resolves.toMatchObject({
      ok: false,
      failures: [{ kind: 'cancelled' }],
    });
    expect(dispose).toHaveBeenCalledTimes(1);
    pendingExport.resolve({
      ok: true,
      bytes: new Uint8Array([1]),
      report: { outcomes: [] },
    });
    await Promise.resolve();
    expect(composePng).not.toHaveBeenCalled();
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it('cancels a hanging async composition and ignores its late PNG', async () => {
    const controller = new AbortController();
    const pendingComposition = deferred<SceneRasterizerComposeResultV1>();
    const composePng = vi.fn(() => pendingComposition.promise);
    const dispose = vi.fn(() => undefined);
    const local = successDependencies();
    local.dependencies.createSession = () => ({
      renderer: {
        rendererId: 'renderer',
        buildId: 'build',
        backend: 'fake',
        colorProfile: 'srgb',
      },
      capture: { exportChannel: { exportNode: local.exportNode }, composePng },
      dispose,
    });
    const rasterizer = createSceneRasterizer(local.dependencies);

    const pendingResult = rasterizer.rasterize({
      ...request(),
      signal: controller.signal,
    });
    await vi.waitFor(() => expect(composePng).toHaveBeenCalledTimes(1));
    controller.abort();

    await expect(pendingResult).resolves.toMatchObject({
      ok: false,
      failures: [{ kind: 'cancelled' }],
    });
    expect(dispose).toHaveBeenCalledTimes(1);
    pendingComposition.resolve({
      pngBytes: new Uint8Array([9]),
      width: 1,
      height: 1,
      diagnostics: [],
    });
    await Promise.resolve();
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it('rejects every synchronous stage that returns after the global deadline', async () => {
    const cases = [
      ['create-session', 'create-session', null],
      ['readiness', 'settle-render', null],
      ['export', 'export-root', 'root'],
      ['compose', 'encode-png', null],
      ['hash', 'encode-png', null],
      ['cleanup', 'dispose-session', null],
    ] as const;
    for (const [overrunStage, operation, rootId] of cases) {
      let clock = 0;
      let nowCalls = 0;
      const overrun = (stage: typeof overrunStage) => {
        if (overrunStage === stage) clock = 11;
      };
      const exportNode = vi.fn<ExportChannel['exportNode']>(() => {
        overrun('export');
        return {
          ok: true,
          bytes: new Uint8Array([1]),
          report: { outcomes: [] },
        };
      });
      const composePng = vi.fn(() => {
        overrun('compose');
        return {
          pngBytes: new Uint8Array([1]),
          width: 1,
          height: 1,
          diagnostics: [],
        };
      });
      const dispose = vi.fn(() => {
        overrun('cleanup');
      });
      const rasterizer = createSceneRasterizer({
        now: () => {
          nowCalls += 1;
          if (overrunStage === 'hash' && nowCalls >= 11) return 11;
          return clock;
        },
        createSession: () => {
          overrun('create-session');
          return {
            renderer: {
              rendererId: 'renderer',
              buildId: 'build',
              backend: 'fake',
              colorProfile: 'srgb',
            },
            capture: { exportChannel: { exportNode }, composePng },
            dispose,
          };
        },
        readiness: {
          prepare: () => {
            overrun('readiness');
            return {
              ok: true,
              rootBounds: [
                { rootId: 'root', bounds: { width: 1, height: 1 } },
              ],
              diagnostics: [],
              degradations: [],
            };
          },
        },
      });

      const result = await rasterizer.rasterize({ ...request(), timeoutMs: 10 });

      expect(result).toMatchObject({
        ok: false,
        failures: [
          {
            kind: 'operation-failed',
            operation,
            code: 'deadline-exceeded',
            rootId,
          },
        ],
      });
      if (overrunStage !== 'cleanup') expect(dispose).toHaveBeenCalledTimes(1);
    }
  });

  it('uses one wall-time deadline across consecutive async stages', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const pendingReadiness = deferred<SceneRasterizerReadinessResultV1>();
    const pendingExport = deferred<ExportResult>();
    const exportNode = vi.fn<ExportChannel['exportNode']>(() => pendingExport.promise);
    const dispose = vi.fn(() => undefined);
    try {
      const rasterizer = createSceneRasterizer({
        now: () => Date.now(),
        createSession: () => ({
          renderer: {
            rendererId: 'renderer',
            buildId: 'build',
            backend: 'fake',
            colorProfile: 'srgb',
          },
          capture: { exportChannel: { exportNode }, composePng: vi.fn() },
          dispose,
        }),
        readiness: { prepare: () => pendingReadiness.promise },
      });
      let settled = false;
      const pendingResult = rasterizer
        .rasterize({ ...request(), timeoutMs: 10 })
        .then((result) => {
          settled = true;
          return result;
        });

      await vi.advanceTimersByTimeAsync(6);
      pendingReadiness.resolve({
        ok: true,
        rootBounds: [{ rootId: 'root', bounds: { width: 1, height: 1 } }],
        diagnostics: [],
        degradations: [],
      });
      await Promise.resolve();
      await Promise.resolve();
      expect(exportNode).toHaveBeenCalledTimes(1);
      expect(exportNode.mock.calls[0]?.[1].limits?.maxMs).toBe(4);

      await vi.advanceTimersByTimeAsync(3);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(settled).toBe(true);
      const result = await pendingResult;

      expect(result).toMatchObject({
        ok: false,
        failures: [
          {
            kind: 'operation-failed',
            operation: 'export-root',
            code: 'deadline-exceeded',
            rootId: 'root',
          },
        ],
      });
      expect(dispose).toHaveBeenCalledTimes(1);
    } finally {
      pendingExport.reject(new Error('late export rejection'));
      await Promise.resolve();
      vi.useRealTimers();
    }
  });

  it('converts an otherwise successful render when normal async cleanup rejects', async () => {
    const dispose = vi.fn(() => Promise.reject(new Error('dispose failed')));
    const local = successDependencies();
    const composePng = vi.fn(() => ({
      pngBytes: new Uint8Array([1]),
      width: 1,
      height: 1,
      diagnostics: [],
    }));
    local.dependencies.createSession = () => ({
      renderer: {
        rendererId: 'renderer',
        buildId: 'build',
        backend: 'fake',
        colorProfile: 'srgb',
      },
      capture: { exportChannel: { exportNode: local.exportNode }, composePng },
      dispose,
    });

    const result = await createSceneRasterizer(local.dependencies).rasterize(request());

    expect(result).toMatchObject({
      ok: false,
      failures: [
        {
          kind: 'operation-failed',
          operation: 'dispose-session',
          code: 'host-rejected',
          rootId: null,
          message: 'dispose failed',
        },
      ],
    });
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it('bounds a hanging normal cleanup by the remaining global deadline', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const pendingCleanup = deferred<void>();
    const dispose = vi.fn(() => pendingCleanup.promise);
    const local = successDependencies();
    const dependencies: CreateSceneRasterizerDependenciesV1 = {
      ...local.dependencies,
      now: () => Date.now(),
      createSession: () => ({
        renderer: {
          rendererId: 'renderer',
          buildId: 'build',
          backend: 'fake',
          colorProfile: 'srgb',
        },
        capture: {
          exportChannel: { exportNode: local.exportNode },
          composePng: () => ({
            pngBytes: new Uint8Array([1]),
            width: 1,
            height: 1,
            diagnostics: [],
          }),
        },
        dispose,
      }),
    };
    try {
      const pendingResult = createSceneRasterizer(dependencies).rasterize({
        ...request(),
        timeoutMs: 10,
      });
      expect(dispose).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(10);
      const result = await pendingResult;

      expect(result).toMatchObject({
        ok: false,
        failures: [
          {
            kind: 'operation-failed',
            operation: 'dispose-session',
            code: 'deadline-exceeded',
            rootId: null,
          },
        ],
      });
    } finally {
      pendingCleanup.resolve();
      await Promise.resolve();
      vi.useRealTimers();
    }
  });

  it('does not await cancelled cleanup and absorbs its late rejection', async () => {
    const controller = new AbortController();
    const pendingExport = deferred<ExportResult>();
    const pendingCleanup = deferred<void>();
    const exportNode = vi.fn<ExportChannel['exportNode']>(() => pendingExport.promise);
    const dispose = vi.fn(() => pendingCleanup.promise);
    const rasterizer = createSceneRasterizer({
      createSession: () => ({
        renderer: {
          rendererId: 'renderer',
          buildId: 'build',
          backend: 'fake',
          colorProfile: 'srgb',
        },
        capture: { exportChannel: { exportNode }, composePng: vi.fn() },
        dispose,
      }),
      readiness: successDependencies().dependencies.readiness,
    });
    let settled = false;
    const pendingResult = rasterizer
      .rasterize({
        ...request(),
        signal: controller.signal,
      })
      .then((result) => {
        settled = true;
        return result;
      });
    try {
      await vi.waitFor(() => expect(exportNode).toHaveBeenCalledTimes(1));
      controller.abort();
      await vi.waitFor(() => expect(settled).toBe(true));
      const result = await pendingResult;
      expect(result).toMatchObject({
        ok: false,
        failures: [{ kind: 'cancelled' }],
      });
      expect(dispose).toHaveBeenCalledTimes(1);
    } finally {
      pendingCleanup.reject(new Error('late cleanup rejection'));
      pendingExport.reject(new Error('late export rejection'));
      await Promise.resolve();
    }
  });

  it('cancels immediately when a host aborts before returning a hanging Promise', async () => {
    for (const stage of ['create', 'readiness', 'export', 'compose'] as const) {
      vi.useFakeTimers();
      vi.setSystemTime(0);
      const controller = new AbortController();
      const hanging = new Promise<never>(() => undefined);
      const exportNode = vi.fn<ExportChannel['exportNode']>(() => {
        if (stage === 'export') {
          controller.abort();
          return hanging;
        }
        return { ok: true, bytes: new Uint8Array([1]), report: { outcomes: [] } };
      });
      const composePng = vi.fn(() => {
        if (stage === 'compose') {
          controller.abort();
          return hanging;
        }
        return { pngBytes: new Uint8Array([1]), width: 1, height: 1, diagnostics: [] };
      });
      const session: SceneRasterizerHostSessionV1 = {
        renderer: {
          rendererId: 'renderer', buildId: 'build', backend: 'fake', colorProfile: 'srgb',
        },
        capture: { exportChannel: { exportNode }, composePng },
        dispose: () => undefined,
      };
      const rasterizer = createSceneRasterizer({
        now: () => Date.now(),
        createSession: () => {
          if (stage === 'create') {
            controller.abort();
            return hanging;
          }
          return session;
        },
        readiness: {
          prepare: () => {
            if (stage === 'readiness') {
              controller.abort();
              return hanging;
            }
            return {
              ok: true,
              rootBounds: [{ rootId: 'root', bounds: { width: 1, height: 1 } }],
              diagnostics: [],
              degradations: [],
            };
          },
        },
      });
      let settled = false;
      const pending = rasterizer.rasterize({
        ...request(), signal: controller.signal, timeoutMs: 5,
      }).then((result) => {
        settled = true;
        return result;
      });
      try {
        await vi.advanceTimersByTimeAsync(0);
        expect(settled, stage).toBe(true);
        await expect(pending).resolves.toMatchObject({
          ok: false, failures: [{ kind: 'cancelled' }],
        });
      } finally {
        await vi.advanceTimersByTimeAsync(5);
        vi.useRealTimers();
      }
    }
  });

  it('classifies a host rejection at the deadline as deadline-exceeded', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    try {
      const rasterizer = createSceneRasterizer({
        now: () => Date.now(),
        createSession: () => ({
          renderer: {
            rendererId: 'renderer', buildId: 'build', backend: 'fake', colorProfile: 'srgb',
          },
          capture: {
            exportChannel: {
              exportNode: () => new Promise((_, reject) => {
                setTimeout(() => reject(new Error('same-deadline rejection')), 5);
              }),
            },
            composePng: vi.fn(),
          },
          dispose: () => undefined,
        }),
        readiness: successDependencies().dependencies.readiness,
      });
      const pending = rasterizer.rasterize({ ...request(), timeoutMs: 5 });

      await vi.advanceTimersByTimeAsync(5);

      await expect(pending).resolves.toMatchObject({
        ok: false,
        failures: [{
          kind: 'operation-failed', operation: 'export-root', code: 'deadline-exceeded',
        }],
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('classifies synchronous overrun throws by the global deadline', async () => {
    for (const stage of ['create', 'readiness', 'export', 'compose', 'cleanup'] as const) {
      let clock = 0;
      const overrunThrow = (candidate: typeof stage): never => {
        if (stage === candidate) clock = 6;
        throw new Error(`${candidate} threw`);
      };
      const exportNode = vi.fn<ExportChannel['exportNode']>(() => {
        if (stage === 'export') return overrunThrow('export');
        return { ok: true, bytes: new Uint8Array([1]), report: { outcomes: [] } };
      });
      const composePng = vi.fn(() => {
        if (stage === 'compose') return overrunThrow('compose');
        return { pngBytes: new Uint8Array([1]), width: 1, height: 1, diagnostics: [] };
      });
      const rasterizer = createSceneRasterizer({
        now: () => clock,
        createSession: () => {
          if (stage === 'create') return overrunThrow('create');
          return {
            renderer: {
              rendererId: 'renderer', buildId: 'build', backend: 'fake', colorProfile: 'srgb',
            },
            capture: { exportChannel: { exportNode }, composePng },
            dispose: () => {
              if (stage === 'cleanup') overrunThrow('cleanup');
            },
          };
        },
        readiness: {
          prepare: () => {
            if (stage === 'readiness') return overrunThrow('readiness');
            return {
              ok: true,
              rootBounds: [{ rootId: 'root', bounds: { width: 1, height: 1 } }],
              diagnostics: [], degradations: [],
            };
          },
        },
      });

      const result = await rasterizer.rasterize({ ...request(), timeoutMs: 5 });

      expect(result).toMatchObject({
        ok: false,
        failures: [{ kind: 'operation-failed', code: 'deadline-exceeded' }],
      });
    }
  });

  it('classifies strict host snapshot failures after an overrun by the global deadline', async () => {
    for (const stage of ['session', 'readiness', 'export', 'compose'] as const) {
      let clock = 0;
      const failDuringSnapshot = <T extends object>(
        candidate: typeof stage,
        value: T,
      ): T =>
        stage === candidate
          ? new Proxy(value, {
              ownKeys: () => {
                clock = 6;
                throw new Error(`${candidate} snapshot failed`);
              },
            })
          : value;
      const rasterizer = createSceneRasterizer({
        now: () => clock,
        createSession: () =>
          failDuringSnapshot('session', {
            renderer: {
              rendererId: 'renderer', buildId: 'build', backend: 'fake', colorProfile: 'srgb',
            },
            capture: {
              exportChannel: {
                exportNode: () =>
                  failDuringSnapshot('export', {
                    ok: true as const,
                    bytes: new Uint8Array([1]),
                    report: { outcomes: [] },
                  }),
              },
              composePng: () =>
                failDuringSnapshot('compose', {
                  pngBytes: new Uint8Array([1]), width: 1, height: 1, diagnostics: [],
                }),
            },
            dispose: () => undefined,
          }),
        readiness: {
          prepare: () =>
            failDuringSnapshot('readiness', {
              ok: true as const,
              rootBounds: [{ rootId: 'root', bounds: { width: 1, height: 1 } }],
              diagnostics: [], degradations: [],
            }),
        },
      });

      const result = await rasterizer.rasterize({ ...request(), timeoutMs: 5 });

      expect(result).toMatchObject({
        ok: false,
        failures: [{ kind: 'operation-failed', code: 'deadline-exceeded' }],
      });
    }
  });

  it('does not publish an artifact when synchronous cleanup aborts the caller', async () => {
    const controller = new AbortController();
    const { dependencies } = successDependencies();
    const rasterizer = createSceneRasterizer({
      ...dependencies,
      createSession: (graph, signal) => {
        const session = dependencies.createSession(graph, signal);
        if (session instanceof Promise) throw new Error('unexpected async session');
        return {
          ...session,
          dispose: () => controller.abort(),
        };
      },
    });

    const result = await rasterizer.rasterize({
      ...request(),
      signal: controller.signal,
    });

    expect(result).toMatchObject({
      ok: false,
      failures: [{ kind: 'cancelled' }],
    });
  });

  it('rechecks the deadline after internal resource and export snapshots before host work', async () => {
    for (const boundary of ['readiness', 'compose'] as const) {
      let nowCalls = 0;
      const prepare = vi.fn(() => ({
        ok: true as const,
        rootBounds: [{ rootId: 'root', bounds: { width: 1, height: 1 } }],
        diagnostics: [], degradations: [],
      }));
      const composePng = vi.fn(() => ({
        pngBytes: new Uint8Array([1]), width: 1, height: 1, diagnostics: [],
      }));
      const rasterizer = createSceneRasterizer({
        now: () => {
          nowCalls += 1;
          return nowCalls >= (boundary === 'readiness' ? 6 : 10) ? 6 : 0;
        },
        createSession: () => ({
          renderer: {
            rendererId: 'renderer', buildId: 'build', backend: 'fake', colorProfile: 'srgb',
          },
          capture: {
            exportChannel: {
              exportNode: () => ({
                ok: true, bytes: new Uint8Array([1]), report: { outcomes: [] },
              }),
            },
            composePng,
          },
          dispose: () => undefined,
        }),
        readiness: { prepare },
      });

      const result = await rasterizer.rasterize({ ...request(), timeoutMs: 5 });

      expect(result).toMatchObject({
        ok: false,
        failures: [{ kind: 'operation-failed', code: 'deadline-exceeded' }],
      });
      if (boundary === 'readiness') expect(prepare).not.toHaveBeenCalled();
      else expect(composePng).not.toHaveBeenCalled();
    }
  });

  it('removes the caller abort listener after a completed lifecycle', async () => {
    vi.resetModules();
    const add = vi.spyOn(EventTarget.prototype, 'addEventListener');
    const remove = vi.spyOn(EventTarget.prototype, 'removeEventListener');
    try {
      const freshModule = await import(
        '../../src/render-core/createSceneRasterizer'
      );
      const controller = new AbortController();
      const local = successDependencies();

      const result = await freshModule
        .createSceneRasterizer(local.dependencies)
        .rasterize({ ...request(), signal: controller.signal });

      expect(result.ok).toBe(true);
      expect(add.mock.calls.filter(([type]) => type === 'abort')).toHaveLength(1);
      expect(remove.mock.calls.filter(([type]) => type === 'abort')).toHaveLength(1);
    } finally {
      add.mockRestore();
      remove.mockRestore();
    }
  });
});
