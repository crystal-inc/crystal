import { capturePreparedScene } from '../../src/render-core/capture/capturePreparedScene';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import type { ExportResult } from '@repo/engine/export';
import * as shared from '@repo/shared';
import { buildTextDocFragment } from '@repo/engine/nodes';
import { createTestNode as createNode } from '@repo/engine/testing';
import {
  createNativeSceneResourceBundle,
  encodeNativeSceneSnapshot,
  hashNativeSceneSnapshot,
} from '@repo/engine/serialization';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { prepareCandidateRenderGeometryWithMetrics } from '../../src/render-core/candidateRenderGeometry';
import type { SceneGraph } from '@repo/engine/scene';
import { CANDIDATE_RENDER_LIMITS } from '../../src/render-core/candidateRenderLimits';
import {
  createSceneRasterizer as createProductionSceneRasterizer,
  createSceneRasterizerForTesting as createProductionSceneRasterizerForTesting,
  type SceneRasterizerV1,
} from '../../src/render-core/createSceneRasterizer';
import type {
  SceneRasterizerApplySnapshotInputV1,
  SceneRasterizerComposeResultV1,
  SceneRasterizerExportChannelV1,
  SceneRasterizerHostFactoryV1,
  SceneRasterizerHostReadinessV1,
  SceneRasterizerHostSessionV1,
} from '../../src/render-core/candidateRenderHost';
import type { CandidateRenderDiagnosticV1 } from '../../src/render-core/candidateRenderContracts';
import type {
  ExportNodeOptions,
  RasterExportNodeOptions,
} from '../../src/render-core/readback/ExportChannel';

/** A look exports raster roots only; narrows an export call's options to them. */
function raster(options: ExportNodeOptions): RasterExportNodeOptions {
  if (options.format === 'pdf') throw new Error('expected a raster export');
  return options;
}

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
          registerResources: ({ requiredResources }) =>
            requiredResources.map((resource) =>
              resource.kind === 'font'
                ? {
                    status: 'ready' as const,
                    kind: 'font' as const,
                    id: resource.id,
                    contentHash: resource.contentHash,
                    byteLength: resource.byteLength,
                  }
                : {
                    status: 'ready' as const,
                    kind: 'image' as const,
                    id: resource.id,
                    contentHash: resource.contentHash,
                    byteLength: resource.byteLength,
                    decodedWidth: resource.declaredWidth,
                    decodedHeight: resource.declaredHeight,
                  },
            ),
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
        schemaVersion: 2,
        fonts: [],
        images: [],
        tokenSets: [],
        themes: [],
        themeGroups: [],
        activeThemes: [],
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
        schemaVersion: 2,
        fonts: [],
        images: [],
        tokenSets: [],
        themes: [],
        themeGroups: [],
        activeThemes: [],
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

function requestWithMixedResources(
  imageDimensions: { readonly width: number; readonly height: number } = {
    width: 2,
    height: 2,
  },
) {
  const graph = createStandaloneSceneGraph();
  const root = createNode('text');
  root.id = 'root';
  root.name = 'root';
  root.components.text!.doc = buildTextDocFragment([
    { runs: [{ text: 'mixed resources', marks: [] }] },
  ]);
  graph.addNode(root);
  const imageId = 'a'.repeat(40);
  const image = createNode('image', {
    image: { src: imageId, fit: 'contain' },
  });
  image.id = 'image';
  graph.addNode(image, root.id);
  const snapshot = encodeNativeSceneSnapshot(graph, [root.id]);
  return {
    materialization: {
      snapshot,
      resources: createNativeSceneResourceBundle({
        schemaVersion: 2,
        fonts: [
          {
            id: 'font-inter',
            family: 'Inter',
            weight: 400,
            style: 'normal',
            bytes: [1, 2, 3],
          },
        ],
        images: [
          {
            id: imageId,
            mimeType: 'image/png',
            width: imageDimensions.width,
            height: imageDimensions.height,
            bytes: [4, 5, 6, 7],
          },
        ],
        tokenSets: [],
        themes: [],
        themeGroups: [],
        activeThemes: [],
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
    timeoutMs: 100,
  };
}

function concreteSession(
  overrides: Partial<SceneRasterizerHostReadinessV1> = {},
  capture: {
    readonly exportNode?: SceneRasterizerExportChannelV1['exportNode'];
    readonly composePng?: SceneRasterizerHostSessionV1['capture']['composePng'];
    readonly dispose?: SceneRasterizerHostSessionV1['dispose'];
  } = {},
): SceneRasterizerHostSessionV1 {
  return {
    renderer: {
      rendererId: 'render-core',
      buildId: 'build-1',
      backend: 'fake',
      colorProfile: 'srgb',
    },
    readiness: {
      registerResources:
        overrides.registerResources ??
        (({ requiredResources }) =>
          requiredResources.map((resource) =>
            resource.kind === 'font'
              ? {
                  status: 'ready' as const,
                  kind: 'font' as const,
                  id: resource.id,
                  contentHash: resource.contentHash,
                  byteLength: resource.byteLength,
                }
              : {
                  status: 'ready' as const,
                  kind: 'image' as const,
                  id: resource.id,
                  contentHash: resource.contentHash,
                  byteLength: resource.byteLength,
                  decodedWidth: resource.declaredWidth,
                  decodedHeight: resource.declaredHeight,
                },
          )),
      applySnapshot:
        overrides.applySnapshot ??
        (({ selection }) => ({
          rootBounds: selection.rootIds.map((rootId) => ({
            rootId,
            bounds: { width: 1, height: 1 },
          })),
          diagnostics: [],
        })),
      prepareGeometry: overrides.prepareGeometry ?? (() => ({ ok: true })),
      settleRender:
        overrides.settleRender ??
        (() => ({ status: 'full', frames: 1, elapsedMs: 0 })),
    },
    capture: {
      exportChannel: {
        exportNode:
          capture.exportNode ??
          (() => ({
            ok: true,
            bytes: new Uint8Array([1]),
            report: { outcomes: [] },
          })),
      },
      composePng:
        capture.composePng ??
        (() => ({
          pngBytes: new Uint8Array([1]),
          width: 1,
          height: 1,
          diagnostics: [],
        })),
    },
    dispose: capture.dispose ?? (() => undefined),
  };
}

const READINESS_STAGES = [
  'register-resources',
  'apply-snapshot',
  'settle-render',
] as const;
type ReadinessStage = (typeof READINESS_STAGES)[number];

function stagedSession(
  target: ReadinessStage,
  invokeTarget: (validFact: unknown) => unknown,
  events: string[],
  capture: Parameters<typeof concreteSession>[1] = {},
): SceneRasterizerHostSessionV1 {
  return concreteSession(
    {
      registerResources: () => {
        events.push('register-resources');
        const valid: readonly never[] = [];
        return target === 'register-resources'
          ? (invokeTarget(valid) as never)
          : valid;
      },
      applySnapshot: ({ selection }) => {
        events.push('apply-snapshot');
        const valid = {
          rootBounds: selection.rootIds.map((rootId) => ({
            rootId,
            bounds: { width: 1, height: 1 },
          })),
          diagnostics: [],
        };
        return target === 'apply-snapshot'
          ? (invokeTarget(valid) as never)
          : valid;
      },
      settleRender: () => {
        events.push('settle-render');
        const valid = { status: 'full' as const, frames: 1, elapsedMs: 0 };
        return target === 'settle-render'
          ? (invokeTarget(valid) as never)
          : valid;
      },
    },
    capture,
  );
}

function successDependencies() {
  const calls: string[] = [];
  const exportNode = vi.fn<SceneRasterizerExportChannelV1['exportNode']>(
    () => ({
      ok: true,
      bytes: new Uint8Array([1, 2, 3]),
      report: { outcomes: [] },
    }),
  );
  const dispose = vi.fn(() => undefined);
  const dependencies: TestDependencies = {
    createSession: () => ({
      renderer: {
        rendererId: 'render-core',
        buildId: 'build-1',
        backend: 'fake',
        colorProfile: 'srgb',
      },
      capture: {
        exportChannel: { exportNode },
        composePng: (roots: readonly { readonly pngBytes: Uint8Array }[]) => ({
          pngBytes: new Uint8Array(
            roots.flatMap(({ pngBytes }) => [...pngBytes]),
          ),
          width: 1,
          height: 1,
          diagnostics: [],
        }),
      },
      dispose,
    }),
    applyFacts: {
      create: () => ({
        rootBounds: [{ rootId: 'root', bounds: { width: 10, height: 20 } }],
        diagnostics: [],
      }),
    },
  };
  return { calls, dependencies, dispose, exportNode };
}

describe('createSceneRasterizer', () => {
  it('uses one concrete session from graph-free admission through frozen PNG publication and cleanup', async () => {
    const events: string[] = [];
    const createArguments: unknown[][] = [];
    const exportNode = vi.fn<SceneRasterizerExportChannelV1['exportNode']>(
      () => {
        events.push('export');
        return {
          ok: true,
          bytes: new Uint8Array([1, 2, 3]),
          report: { outcomes: [] },
        };
      },
    );
    const registerResources = vi.fn(function (this: unknown) {
      expect(this).toBe(session.readiness);
      events.push('register');
      return [];
    });
    const applySnapshot = vi.fn(function (this: unknown) {
      expect(this).toBe(session.readiness);
      events.push('apply');
      return {
        rootBounds: [{ rootId: 'root', bounds: { width: 10, height: 20 } }],
        diagnostics: [],
      };
    });
    const prepareGeometry = vi.fn(function (this: unknown) {
      expect(this).toBe(session.readiness);
      events.push('prepare-geometry');
      return { ok: true as const };
    });
    const settleRender = vi.fn(function (this: unknown) {
      expect(this).toBe(session.readiness);
      events.push('full');
      return { status: 'full' as const, frames: 1, elapsedMs: 1 };
    });
    const session = {
      renderer: {
        rendererId: 'render-core',
        buildId: 'build-1',
        backend: 'fake',
        colorProfile: 'srgb',
      },
      readiness: {
        registerResources,
        prepareGeometry,
        applySnapshot,
        settleRender,
      },
      capture: {
        exportChannel: { exportNode },
        composePng: (roots: readonly { readonly pngBytes: Uint8Array }[]) => {
          events.push('compose');
          return {
            pngBytes: new Uint8Array(
              roots.flatMap(({ pngBytes }) => [...pngBytes]),
            ),
            width: 1,
            height: 1,
            diagnostics: [],
          };
        },
      },
      dispose: vi.fn(() => {
        events.push('dispose');
      }),
    };
    const hostFactory = {
      createSession: (...args: unknown[]) => {
        createArguments.push(args);
        events.push('create');
        return session;
      },
    };

    const result =
      await createProductionSceneRasterizer(hostFactory).rasterize(request());

    if (!result.ok) throw new Error(JSON.stringify(result));
    expect([...result.artifact.pngBytes]).toEqual([1, 2, 3]);
    expect(result.artifact.sha256).toBe(
      'sha256:039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81',
    );
    expect(result.artifact.rootIds).toEqual(['root']);
    expect(Object.isFrozen(result.artifact)).toBe(true);
    expect(createArguments).toHaveLength(1);
    expect(createArguments[0]).toEqual([expect.any(AbortSignal)]);
    expect(events).toEqual([
      'create',
      'register',
      'prepare-geometry',
      'apply',
      'full',
      'export',
      'compose',
      'dispose',
    ]);
    expect(registerResources).toHaveBeenCalledTimes(1);
    expect(prepareGeometry).toHaveBeenCalledTimes(1);
    expect(applySnapshot).toHaveBeenCalledTimes(1);
    expect(settleRender).toHaveBeenCalledTimes(1);
    expect(exportNode).toHaveBeenCalledExactlyOnceWith('root', {
      scale: 1,
      format: 'png',
      contentsOnly: true,
      bounds: { width: 10, height: 20 },
      limits: {
        maxBytes: 1_024,
        maxPixels: 64_000_000,
        maxMs: expect.any(Number),
      },
      signal: createArguments[0]?.[0],
    });
    expect(session.dispose).toHaveBeenCalledTimes(1);
  });

  it('passes exact frozen mixed-resource inputs, one signal, and decreasing global budgets without mutation', async () => {
    const input = requestWithMixedResources();
    const before = JSON.stringify(input);
    const resourceBundle = input.materialization.resources;
    const events: string[] = [];
    let clock = 0;
    let lifecycleSignal: AbortSignal | undefined;
    let appliedSnapshot = '';
    let appliedGraph: SceneGraph | undefined;
    const registerResources = vi.fn<
      SceneRasterizerHostReadinessV1['registerResources']
    >((registration) => {
      events.push('register');
      appliedGraph = registration.graph;
      expect(Object.isFrozen(registration)).toBe(true);
      expect(Object.isFrozen(registration.requiredResources)).toBe(true);
      expect(Object.isFrozen(registration.source)).toBe(true);
      expect(registration.requiredResources.map(({ kind }) => kind)).toEqual([
        'font',
        'image',
      ]);
      expect(registration.source.listFonts()).toHaveLength(1);
      expect(registration.source.listImages()).toHaveLength(1);
      expect(registration.remainingMs).toBe(94);
      expect(registration.signal).toBe(lifecycleSignal);
      return registration.requiredResources.map((resource) =>
        resource.kind === 'font'
          ? {
              status: 'ready' as const,
              kind: 'font' as const,
              id: resource.id,
              contentHash: resource.contentHash,
              byteLength: resource.byteLength,
            }
          : {
              status: 'unsupported' as const,
              kind: 'image' as const,
              id: resource.id,
              contentHash: resource.contentHash,
              byteLength: resource.byteLength,
              reason: 'decoder unavailable',
            },
      );
    });
    const applySnapshot = vi.fn<
      SceneRasterizerHostReadinessV1['applySnapshot']
    >((application) => {
      events.push('apply');
      expect(Object.isFrozen(application)).toBe(true);
      expect(Object.isFrozen(application.selection)).toBe(true);
      expect(Object.isFrozen(application.viewport)).toBe(true);
      expect(application.signal).toBe(lifecycleSignal);
      expect(application.remainingMs).toBe(89);
      appliedSnapshot = JSON.stringify(
        encodeNativeSceneSnapshot(appliedGraph!, application.selection.rootIds),
      );
      return {
        rootBounds: [{ rootId: 'root', bounds: { width: 10, height: 20 } }],
        diagnostics: [],
      };
    });
    const prepareGeometry = vi.fn<
      SceneRasterizerHostReadinessV1['prepareGeometry']
    >((preparation) => {
      events.push('prepare-geometry');
      expect(Object.isFrozen(preparation)).toBe(true);
      expect(preparation.signal).toBe(lifecycleSignal);
      expect(preparation.remainingMs).toBe(91);
      return { ok: true };
    });
    const settleRender = vi.fn<SceneRasterizerHostReadinessV1['settleRender']>(
      (settle) => {
        events.push('full');
        expect(Object.isFrozen(settle)).toBe(true);
        expect(Object.isFrozen(settle.budget)).toBe(true);
        expect(settle.signal).toBe(lifecycleSignal);
        expect(settle.budget).toEqual({ maxFrames: 240, maxWallTimeMs: 86 });
        expect(
          JSON.stringify(encodeNativeSceneSnapshot(appliedGraph!, ['root'])),
        ).toBe(appliedSnapshot);
        return { status: 'full', frames: 2, elapsedMs: 1 };
      },
    );
    const exportNode = vi.fn<SceneRasterizerExportChannelV1['exportNode']>(
      (_rootId, options) => {
        events.push('export');
        expect(raster(options).signal).toBe(lifecycleSignal);
        expect(raster(options).limits?.maxMs).toBe(83);
        expect(
          JSON.stringify(encodeNativeSceneSnapshot(appliedGraph!, ['root'])),
        ).toBe(appliedSnapshot);
        return {
          ok: true,
          bytes: new Uint8Array([1]),
          report: { outcomes: [] },
        };
      },
    );
    const composePng = vi.fn<
      SceneRasterizerHostSessionV1['capture']['composePng']
    >((_roots, _viewport, signal) => {
      events.push('compose');
      expect(signal).toBe(lifecycleSignal);
      return {
        pngBytes: new Uint8Array([1]),
        width: 1,
        height: 1,
        diagnostics: [],
      };
    });
    const dispose = vi.fn();
    const factory: SceneRasterizerHostFactoryV1 = {
      createSession(signal) {
        events.push('create');
        lifecycleSignal = signal;
        return concreteSession(
          { registerResources, prepareGeometry, applySnapshot, settleRender },
          { exportNode, composePng, dispose },
        );
      },
    };

    const result = await createProductionSceneRasterizerForTesting(factory, {
      now: () => clock++,
    }).rasterize(input);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(events).toEqual([
      'create',
      'register',
      'prepare-geometry',
      'apply',
      'full',
      'export',
      'compose',
    ]);
    expect(result.artifact.degradations).toEqual([
      {
        kind: 'undecodable-image',
        resourceId: 'a'.repeat(40),
        reason: 'decoder unavailable',
      },
    ]);
    expect(appliedSnapshot).not.toBe('');
    expect(registerResources).toHaveBeenCalledTimes(1);
    expect(prepareGeometry).toHaveBeenCalledTimes(1);
    expect(applySnapshot).toHaveBeenCalledTimes(1);
    expect(settleRender).toHaveBeenCalledTimes(1);
    expect(settleRender.mock.calls[0]).toHaveLength(1);
    expect(exportNode).toHaveBeenCalledTimes(1);
    expect(composePng).toHaveBeenCalledTimes(1);
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(input)).toBe(before);
    expect(input.materialization.resources).toBe(resourceBundle);
  });

  it('rejects referenced image dimensions and pixels by deterministic candidate precedence before host allocation', async () => {
    const cases = [
      {
        dimensions: { width: 8_193, height: 1 },
        failure: {
          kind: 'resource-limit',
          limit: 'dimension',
          actual: 8_193,
          maximum: CANDIDATE_RENDER_LIMITS.maxDimension,
        },
      },
      {
        dimensions: { width: 8_001, height: 8_000 },
        failure: {
          kind: 'resource-limit',
          limit: 'pixel-count',
          actual: 64_008_000,
          maximum: CANDIDATE_RENDER_LIMITS.maxPixels,
        },
      },
      {
        dimensions: { width: 8_193, height: 8_194 },
        failure: {
          kind: 'resource-limit',
          limit: 'dimension',
          actual: 8_194,
          maximum: CANDIDATE_RENDER_LIMITS.maxDimension,
        },
      },
    ] as const;

    for (const { dimensions, failure } of cases) {
      const createSession = vi.fn(() => concreteSession());
      const result = await createProductionSceneRasterizer({
        createSession,
      }).rasterize(requestWithMixedResources(dimensions));

      expect(result, JSON.stringify(dimensions)).toEqual({
        ok: false,
        failures: [failure],
      });
      expect(createSession).not.toHaveBeenCalled();
    }
  });

  it('rejects synchronous and retained asynchronous scene mutation at every graph-bearing host boundary', async () => {
    const cases = [
      {
        mode: 'apply-sync',
        operation: 'apply-snapshot',
        rootId: null,
      },
      {
        mode: 'apply-async',
        operation: 'apply-snapshot',
        rootId: null,
      },
      {
        mode: 'settle-sync',
        operation: 'settle-render',
        rootId: null,
      },
      {
        mode: 'settle-async',
        operation: 'settle-render',
        rootId: null,
      },
      { stage: 'export-root', operation: 'export-root', rootId: 'root' },
      { stage: 'encode-png', operation: 'encode-png', rootId: null },
    ] as const;

    for (const testCase of cases) {
      const mode = 'mode' in testCase ? testCase.mode : testCase.stage;
      const { operation, rootId } = testCase;
      let retainedGraph: SceneGraph | undefined;
      const exportNode = vi.fn<SceneRasterizerExportChannelV1['exportNode']>(
        () => {
          if (mode === 'export-root') {
            retainedGraph!.updateComponent('root', 'transform', { x: 3 });
          }
          return {
            ok: true,
            bytes: new Uint8Array([1]),
            report: { outcomes: [] },
          };
        },
      );
      const composePng = vi.fn(() => {
        if (mode === 'encode-png') {
          retainedGraph!.updateComponent('root', 'transform', { x: 4 });
        }
        return {
          pngBytes: new Uint8Array([1]),
          width: 1,
          height: 1,
          diagnostics: [],
        };
      });
      const dispose = vi.fn();
      const rasterizer = createProductionSceneRasterizer({
        createSession: () =>
          concreteSession(
            {
              registerResources: ({ graph }) => {
                retainedGraph = graph;
                return [];
              },
              applySnapshot: ({ selection }) => {
                const facts = {
                  rootBounds: selection.rootIds.map((rootId) => ({
                    rootId,
                    bounds: { width: 1, height: 1 },
                  })),
                  diagnostics: [],
                };
                if (mode === 'apply-sync') {
                  retainedGraph!.updateComponent('root', 'transform', { x: 1 });
                }
                if (mode === 'apply-async') {
                  return Promise.resolve().then(() => {
                    retainedGraph!.updateComponent('root', 'transform', {
                      x: 2,
                    });
                    return facts;
                  });
                }
                return facts;
              },
              settleRender: () => {
                if (mode === 'settle-sync') {
                  retainedGraph!.updateComponent('root', 'transform', { x: 5 });
                }
                if (mode === 'settle-async') {
                  return Promise.resolve().then(() => {
                    retainedGraph!.updateComponent('root', 'transform', {
                      x: 6,
                    });
                    return { status: 'full' as const, frames: 1, elapsedMs: 0 };
                  });
                }
                return { status: 'full' as const, frames: 1, elapsedMs: 0 };
              },
            },
            { exportNode, composePng, dispose },
          ),
      });

      const result = await rasterizer.rasterize(request());

      expect(result, mode).toEqual({
        ok: false,
        failures: [
          {
            kind: 'operation-failed',
            operation,
            code: 'host-rejected',
            rootId,
            message: 'Host mutated the geometry-prepared scene graph',
          },
        ],
      });
      expect('artifact' in result, mode).toBe(false);
      if (mode.startsWith('apply-') || mode.startsWith('settle-')) {
        expect(exportNode).not.toHaveBeenCalled();
      }
      if (mode !== 'encode-png') expect(composePng).not.toHaveBeenCalled();
      expect(dispose).toHaveBeenCalledTimes(1);
    }
  });

  it('rejects scene mutation triggered while snapshotting every graph-bearing host fact', async () => {
    const cases = [
      { stage: 'apply-snapshot', operation: 'apply-snapshot', rootId: null },
      { stage: 'settle-render', operation: 'settle-render', rootId: null },
      { stage: 'export-root', operation: 'export-root', rootId: 'root' },
      { stage: 'encode-png', operation: 'encode-png', rootId: null },
    ] as const;

    for (const { operation, rootId, stage } of cases) {
      let retainedGraph: SceneGraph | undefined;
      let mutationCount = 0;
      const mutateDuringFactSnapshot = <T extends object>(value: T): T =>
        new Proxy(value, {
          getOwnPropertyDescriptor(target, property) {
            if (mutationCount === 0) {
              mutationCount += 1;
              retainedGraph!.updateComponent('root', 'transform', { x: 9 });
            }
            return Reflect.getOwnPropertyDescriptor(target, property);
          },
        });
      const exportNode = vi.fn<SceneRasterizerExportChannelV1['exportNode']>(
        () => {
          const fact = {
            ok: true as const,
            bytes: new Uint8Array([1]),
            report: { outcomes: [] },
          };
          return stage === 'export-root'
            ? mutateDuringFactSnapshot(fact)
            : fact;
        },
      );
      const composePng = vi.fn(() => {
        const fact = {
          pngBytes: new Uint8Array([1]),
          width: 1,
          height: 1,
          diagnostics: [],
        };
        return stage === 'encode-png' ? mutateDuringFactSnapshot(fact) : fact;
      });
      const dispose = vi.fn();
      const rasterizer = createProductionSceneRasterizer({
        createSession: () =>
          concreteSession(
            {
              registerResources: ({ graph }) => {
                retainedGraph = graph;
                return [];
              },
              applySnapshot: ({ selection }) => {
                const fact = {
                  rootBounds: selection.rootIds.map((rootId) => ({
                    rootId,
                    bounds: { width: 1, height: 1 },
                  })),
                  diagnostics: [],
                };
                return stage === 'apply-snapshot'
                  ? mutateDuringFactSnapshot(fact)
                  : fact;
              },
              settleRender: () => {
                const fact = {
                  status: 'full' as const,
                  frames: 1,
                  elapsedMs: 0,
                };
                return stage === 'settle-render'
                  ? mutateDuringFactSnapshot(fact)
                  : fact;
              },
            },
            { exportNode, composePng, dispose },
          ),
      });

      const result = await rasterizer.rasterize(request());

      expect(result, stage).toEqual({
        ok: false,
        failures: [
          {
            kind: 'operation-failed',
            operation,
            code: 'host-rejected',
            rootId,
            message: 'Host mutated the geometry-prepared scene graph',
          },
        ],
      });
      expect(mutationCount).toBe(1);
      expect('artifact' in result, stage).toBe(false);
      if (stage === 'apply-snapshot' || stage === 'settle-render') {
        expect(exportNode).not.toHaveBeenCalled();
      }
      if (stage !== 'encode-png') expect(composePng).not.toHaveBeenCalled();
      expect(dispose).toHaveBeenCalledTimes(1);
    }
  });

  it('maps every readiness-stage synchronous throw and rejected promise without capture', async () => {
    for (const stage of READINESS_STAGES) {
      for (const mode of ['throw', 'reject'] as const) {
        const events: string[] = [];
        const exportNode =
          vi.fn<SceneRasterizerExportChannelV1['exportNode']>();
        const composePng =
          vi.fn<SceneRasterizerHostSessionV1['capture']['composePng']>();
        const dispose = vi.fn();
        const failure = new Error(`${stage}-${mode}`);
        const invokeTarget = vi.fn(() => {
          if (mode === 'throw') throw failure;
          return Promise.reject(failure);
        });
        const rasterizer = createProductionSceneRasterizer({
          createSession: () =>
            stagedSession(stage, invokeTarget, events, {
              exportNode,
              composePng,
              dispose,
            }),
        });

        const result = await rasterizer.rasterize(request());

        expect(result, `${stage}/${mode}`).toMatchObject({
          ok: false,
          failures: [
            {
              kind: 'operation-failed',
              operation: stage,
              code: 'host-rejected',
              rootId: null,
              message: `${stage}-${mode}`,
            },
          ],
        });
        expect(invokeTarget).toHaveBeenCalledTimes(1);
        expect(exportNode).not.toHaveBeenCalled();
        expect(composePng).not.toHaveBeenCalled();
        expect(dispose).toHaveBeenCalledTimes(1);
      }
    }
  });

  it('maps hostile proxy throws and rejections to the exact readiness stage without unsafe error access', async () => {
    for (const stage of READINESS_STAGES) {
      for (const mode of ['throw', 'reject'] as const) {
        const prototypeTrap = vi.fn(() => {
          throw new Error('prototype trap must not run');
        });
        const messageTrap = vi.fn(() => {
          throw new Error('message getter trap must not run');
        });
        const descriptorTrap = vi.fn(() => {
          throw new Error('message descriptor is hostile');
        });
        const reason = new Proxy(
          { message: `${stage}-safe-message` },
          {
            getPrototypeOf: prototypeTrap,
            get: (target, key, receiver) =>
              key === 'message'
                ? messageTrap()
                : Reflect.get(target, key, receiver),
            ...(mode === 'reject'
              ? { getOwnPropertyDescriptor: descriptorTrap }
              : {}),
          },
        );
        const exportNode =
          vi.fn<SceneRasterizerExportChannelV1['exportNode']>();
        const composePng = vi.fn();
        const dispose = vi.fn();
        const rasterizer = createProductionSceneRasterizer({
          createSession: () =>
            stagedSession(
              stage,
              () => {
                if (mode === 'throw') throw reason;
                return Promise.reject(reason);
              },
              [],
              { exportNode, composePng, dispose },
            ),
        });

        const result = await rasterizer.rasterize(request());

        expect(result, `${stage}/${mode}`).toEqual({
          ok: false,
          failures: [
            {
              kind: 'operation-failed',
              operation: stage,
              code: 'host-rejected',
              rootId: null,
              message:
                mode === 'throw'
                  ? `${stage}-safe-message`
                  : 'Host stage rejected',
            },
          ],
        });
        expect(prototypeTrap).not.toHaveBeenCalled();
        expect(messageTrap).not.toHaveBeenCalled();
        expect(descriptorTrap).toHaveBeenCalledTimes(mode === 'reject' ? 1 : 0);
        expect(exportNode).not.toHaveBeenCalled();
        expect(composePng).not.toHaveBeenCalled();
        expect(dispose).toHaveBeenCalledTimes(1);
      }
    }
  });

  it('keeps hostile readiness return-proxy classification inside the exact stage', async () => {
    for (const stage of READINESS_STAGES) {
      const prototypeTrap = vi.fn(() => {
        throw new Error('promise classification prototype trap');
      });
      const exportNode = vi.fn<SceneRasterizerExportChannelV1['exportNode']>();
      const composePng = vi.fn();
      const dispose = vi.fn();
      const rasterizer = createProductionSceneRasterizer({
        createSession: () =>
          stagedSession(
            stage,
            (validFact) =>
              new Proxy(validFact as object, {
                getPrototypeOf: prototypeTrap,
              }),
            [],
            { exportNode, composePng, dispose },
          ),
      });

      const result = await rasterizer.rasterize(request());

      expect(result, stage).toMatchObject({
        ok: false,
        failures: [
          {
            kind: 'operation-failed',
            operation: stage,
            code: 'host-rejected',
          },
        ],
      });
      expect(prototypeTrap).toHaveBeenCalledTimes(1);
      expect(exportNode).not.toHaveBeenCalled();
      expect(composePng).not.toHaveBeenCalled();
      expect(dispose).toHaveBeenCalledTimes(1);
    }
  });

  it('stops after a fatal registration acknowledgement and never applies or captures', async () => {
    const applySnapshot = vi.fn();
    const settleRender = vi.fn();
    const exportNode = vi.fn<SceneRasterizerExportChannelV1['exportNode']>();
    const composePng =
      vi.fn<SceneRasterizerHostSessionV1['capture']['composePng']>();
    const dispose = vi.fn();
    let unsupportedFontId = '';
    const rasterizer = createProductionSceneRasterizer({
      createSession: () =>
        concreteSession(
          {
            registerResources: ({ requiredResources }) =>
              requiredResources.map((resource) => {
                if (resource.kind === 'font') {
                  unsupportedFontId = resource.id;
                  return {
                    status: 'unsupported' as const,
                    kind: 'font' as const,
                    id: resource.id,
                    contentHash: resource.contentHash,
                    byteLength: resource.byteLength,
                    reason: 'font backend unavailable',
                  };
                }
                return {
                  status: 'ready' as const,
                  kind: 'image' as const,
                  id: resource.id,
                  contentHash: resource.contentHash,
                  byteLength: resource.byteLength,
                  decodedWidth: resource.declaredWidth,
                  decodedHeight: resource.declaredHeight,
                };
              }),
            applySnapshot,
            settleRender,
          },
          { exportNode, composePng, dispose },
        ),
    });

    const result = await rasterizer.rasterize(requestWithMixedResources());

    expect(result).toEqual({
      ok: false,
      failures: [
        {
          kind: 'unsupported-font',
          resourceId: unsupportedFontId,
          reason: 'font backend unavailable',
        },
      ],
    });
    expect(unsupportedFontId).not.toBe('');
    expect(applySnapshot).not.toHaveBeenCalled();
    expect(settleRender).not.toHaveBeenCalled();
    expect(exportNode).not.toHaveBeenCalled();
    expect(composePng).not.toHaveBeenCalled();
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it('rejects malformed facts at every readiness stage without capture', async () => {
    const malformedFacts: Readonly<Record<ReadinessStage, unknown>> = {
      'register-resources': {},
      'apply-snapshot': { rootBounds: [], diagnostics: [] },
      'settle-render': { status: 'full', frames: 241, elapsedMs: 0 },
    };
    for (const stage of READINESS_STAGES) {
      const events: string[] = [];
      const exportNode = vi.fn<SceneRasterizerExportChannelV1['exportNode']>();
      const composePng =
        vi.fn<SceneRasterizerHostSessionV1['capture']['composePng']>();
      const dispose = vi.fn();
      const rasterizer = createProductionSceneRasterizer({
        createSession: () =>
          stagedSession(stage, () => malformedFacts[stage], events, {
            exportNode,
            composePng,
            dispose,
          }),
      });

      const result = await rasterizer.rasterize(request());

      expect(result, stage).toMatchObject({
        ok: false,
        failures: [
          {
            kind: 'operation-failed',
            operation: stage,
            code: 'host-rejected',
            rootId: null,
          },
        ],
      });
      expect(exportNode).not.toHaveBeenCalled();
      expect(composePng).not.toHaveBeenCalled();
      expect(dispose).toHaveBeenCalledTimes(1);
    }
  });

  it('bounds every readiness record key set before descriptor reflection', async () => {
    const cases = [
      {
        stage: 'register-resources',
        createFact: (overKeyed: (record: object) => object) => [
          overKeyed({
            status: 'ready',
            kind: 'image',
            id: 'unexpected-image',
            contentHash: `sha256:${'a'.repeat(64)}`,
            byteLength: 1,
            decodedWidth: 1,
            decodedHeight: 1,
          }),
        ],
      },
      {
        stage: 'apply-snapshot',
        createFact: (overKeyed: (record: object) => object) =>
          overKeyed({
            rootBounds: [{ rootId: 'root', bounds: { width: 1, height: 1 } }],
            diagnostics: [],
          }),
      },
      {
        stage: 'apply-snapshot',
        createFact: (overKeyed: (record: object) => object) => ({
          rootBounds: [
            overKeyed({
              rootId: 'root',
              bounds: { width: 1, height: 1 },
            }),
          ],
          diagnostics: [],
        }),
      },
      {
        stage: 'apply-snapshot',
        createFact: (overKeyed: (record: object) => object) => ({
          rootBounds: [
            {
              rootId: 'root',
              bounds: overKeyed({ width: 1, height: 1 }),
            },
          ],
          diagnostics: [],
        }),
      },
      {
        stage: 'apply-snapshot',
        createFact: (overKeyed: (record: object) => object) => ({
          rootBounds: [{ rootId: 'root', bounds: { width: 1, height: 1 } }],
          diagnostics: [
            overKeyed({
              kind: 'lossy-rendering',
              feature: 'generated',
              nodeId: 'root',
            }),
          ],
        }),
      },
      {
        stage: 'settle-render',
        createFact: (overKeyed: (record: object) => object) =>
          overKeyed({ status: 'full', frames: 1, elapsedMs: 0 }),
      },
    ] as const;

    for (const [index, { createFact, stage }] of cases.entries()) {
      const descriptorTrap = vi.fn(() => {
        throw new Error('descriptor trap must not run');
      });
      const overKeyed = (record: object): object =>
        new Proxy(record, {
          ownKeys: (target) => [...Reflect.ownKeys(target), 'extra'],
          getOwnPropertyDescriptor: descriptorTrap,
        });
      const exportNode = vi.fn<SceneRasterizerExportChannelV1['exportNode']>();
      const composePng = vi.fn();
      const dispose = vi.fn();
      const rasterizer = createProductionSceneRasterizer({
        createSession: () =>
          stagedSession(stage, () => createFact(overKeyed), [], {
            exportNode,
            composePng,
            dispose,
          }),
      });

      const result = await rasterizer.rasterize(request());

      expect(result, `${stage}/${index}`).toMatchObject({
        ok: false,
        failures: [
          {
            kind: 'operation-failed',
            operation: stage,
            code: 'host-rejected',
          },
        ],
      });
      expect(descriptorTrap).not.toHaveBeenCalled();
      expect(exportNode).not.toHaveBeenCalled();
      expect(composePng).not.toHaveBeenCalled();
      expect(dispose).toHaveBeenCalledTimes(1);
    }
  });

  it('cancels every hanging readiness stage and ignores late resolution or rejection', async () => {
    for (const stage of READINESS_STAGES) {
      for (const late of ['resolve', 'reject'] as const) {
        const controller = new AbortController();
        const pending = deferred<unknown>();
        const events: string[] = [];
        const exportNode =
          vi.fn<SceneRasterizerExportChannelV1['exportNode']>();
        const composePng =
          vi.fn<SceneRasterizerHostSessionV1['capture']['composePng']>();
        const dispose = vi.fn();
        let validFact: unknown;
        const invokeTarget = vi.fn((valid: unknown) => {
          validFact = valid;
          return pending.promise;
        });
        const rasterizer = createProductionSceneRasterizer({
          createSession: () =>
            stagedSession(stage, invokeTarget, events, {
              exportNode,
              composePng,
              dispose,
            }),
        });
        const pendingResult = rasterizer.rasterize({
          ...request(),
          signal: controller.signal,
        });
        await vi.waitFor(() => expect(invokeTarget).toHaveBeenCalledTimes(1));
        controller.abort();

        await expect(pendingResult).resolves.toMatchObject({
          ok: false,
          failures: [{ kind: 'cancelled' }],
        });
        expect(dispose).toHaveBeenCalledTimes(1);
        const eventsAtCancellation = [...events];
        if (late === 'resolve') pending.resolve(validFact);
        else pending.reject(new Error(`late ${stage}`));
        for (let index = 0; index < 4; index += 1) await Promise.resolve();

        expect(events).toEqual(eventsAtCancellation);
        expect(exportNode).not.toHaveBeenCalled();
        expect(composePng).not.toHaveBeenCalled();
        expect(dispose).toHaveBeenCalledTimes(1);
      }
    }
  });

  it('bounds every hanging readiness stage by the global deadline and disposes once', async () => {
    for (const stage of READINESS_STAGES) {
      vi.useFakeTimers();
      vi.setSystemTime(0);
      const hanging = new Promise<never>(() => undefined);
      const events: string[] = [];
      const exportNode = vi.fn<SceneRasterizerExportChannelV1['exportNode']>();
      const composePng =
        vi.fn<SceneRasterizerHostSessionV1['capture']['composePng']>();
      const dispose = vi.fn();
      try {
        const rasterizer = createProductionSceneRasterizerForTesting(
          {
            createSession: () =>
              stagedSession(stage, () => hanging, events, {
                exportNode,
                composePng,
                dispose,
              }),
          },
          { now: () => Date.now() },
        );
        const pendingResult = rasterizer.rasterize({
          ...request(),
          timeoutMs: 5,
        });
        await vi.advanceTimersByTimeAsync(5);

        await expect(pendingResult).resolves.toMatchObject({
          ok: false,
          failures: [
            {
              kind: 'operation-failed',
              operation: stage,
              code: 'deadline-exceeded',
            },
          ],
        });
        expect(exportNode).not.toHaveBeenCalled();
        expect(composePng).not.toHaveBeenCalled();
        expect(dispose).toHaveBeenCalledTimes(1);
      } finally {
        vi.useRealTimers();
      }
    }
  });

  it('classifies synchronous clock overruns at each concrete readiness stage', async () => {
    for (const stage of READINESS_STAGES) {
      let clock = 0;
      const events: string[] = [];
      const exportNode = vi.fn<SceneRasterizerExportChannelV1['exportNode']>();
      const composePng =
        vi.fn<SceneRasterizerHostSessionV1['capture']['composePng']>();
      const dispose = vi.fn();
      const rasterizer = createProductionSceneRasterizerForTesting(
        {
          createSession: () =>
            stagedSession(
              stage,
              (valid) => {
                clock = 6;
                return valid;
              },
              events,
              { exportNode, composePng, dispose },
            ),
        },
        { now: () => clock },
      );

      const result = await rasterizer.rasterize({ ...request(), timeoutMs: 5 });

      expect(result, stage).toMatchObject({
        ok: false,
        failures: [
          {
            kind: 'operation-failed',
            operation: stage,
            code: 'deadline-exceeded',
          },
        ],
      });
      expect(exportNode).not.toHaveBeenCalled();
      expect(composePng).not.toHaveBeenCalled();
      expect(dispose).toHaveBeenCalledTimes(1);
    }
  });

  it('snapshots session and capture strictly before readiness and invokes no capture capability early', async () => {
    const readiness = vi.fn(() => ({
      rootBounds: [{ rootId: 'root', bounds: { width: 1, height: 1 } }],
      diagnostics: [],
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
      createSession: () =>
        ({
          renderer: {
            rendererId: 'renderer',
            buildId: 'build',
            backend: 'fake',
            colorProfile: 'srgb',
          },
          capture,
          dispose,
        }) as never,
      applyFacts: { create: readiness },
    });

    const result = await rasterizer.rasterize(request());

    expect(result.ok).toBe(false);
    expect(readiness).not.toHaveBeenCalled();
    expect(composeGetter).not.toHaveBeenCalled();
    expect(dispose).toHaveBeenCalledTimes(1);

    const identityReadiness = vi.fn();
    const identityDispose = vi.fn();
    const invalidIdentity = await createSceneRasterizer({
      createSession: () =>
        ({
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
      applyFacts: { create: identityReadiness },
    }).rasterize(request());
    expect(invalidIdentity.ok).toBe(false);
    expect(identityReadiness).not.toHaveBeenCalled();
    expect(identityDispose).toHaveBeenCalledTimes(1);
  });

  it('exports exact selected-root order with readiness bounds and one decreasing global deadline budget', async () => {
    const rootIds = ['root-a', 'root-b'];
    const input = requestForRoots(rootIds);
    const exportNode = vi.fn<SceneRasterizerExportChannelV1['exportNode']>(
      (rootId) => ({
        ok: true,
        bytes: new Uint8Array(rootId === 'root-b' ? [2] : [1]),
        report: { outcomes: [] },
      }),
    );
    const composePng = vi.fn(
      (roots: readonly { rootId: string; pngBytes: Uint8Array }[]) => ({
        pngBytes: new Uint8Array(
          roots.flatMap(({ pngBytes }) => [...pngBytes]),
        ),
        width: 2,
        height: 1,
        diagnostics: [],
      }),
    );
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
      applyFacts: {
        create: () => ({
          rootBounds: [
            { rootId: 'root-b', bounds: { width: 20, height: 10 } },
            { rootId: 'root-a', bounds: { width: 30, height: 15 } },
          ],
          diagnostics: [],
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
    expect(raster(exportNode.mock.calls[1]![1]).limits!.maxMs!).toBeLessThan(
      raster(exportNode.mock.calls[0]![1]).limits!.maxMs!,
    );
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
      applyFacts: {
        create: () => ({
          rootBounds: [{ rootId: 'root', bounds: { width: 1, height: 1 } }],
          diagnostics: [],
        }),
      },
    });

    const result = await rasterizer.rasterize(request());

    expect(result.ok).toBe(true);
    if (result.ok) expect([...result.artifact.pngBytes]).toEqual([4, 5, 6]);
  });

  it('enforces one cumulative root-byte budget before composition while retaining exact per-root limits', async () => {
    const input = requestForRoots(['root-a', 'root-b'], 5);
    const exportNode = vi.fn<SceneRasterizerExportChannelV1['exportNode']>(
      () => ({
        ok: true,
        bytes: new Uint8Array([1, 2, 3]),
        report: { outcomes: [] },
      }),
    );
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
      applyFacts: {
        create: () => ({
          rootBounds: [
            { rootId: 'root-b', bounds: { width: 1, height: 1 } },
            { rootId: 'root-a', bounds: { width: 1, height: 1 } },
          ],
          diagnostics: [],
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
    expect(
      exportNode.mock.calls.every(
        ([, options]) => options.limits?.maxBytes === 5,
      ),
    ).toBe(true);
    expect(composePng).not.toHaveBeenCalled();
  });

  it('bounds readiness and export-report arrays before invoking hostile element accessors', async () => {
    const readinessGetter = vi.fn(() => {
      throw new Error('readiness entry getter must not run');
    });
    const oversizedDiagnostics = new Array(
      CANDIDATE_RENDER_LIMITS.maxNodes + 1,
    );
    Object.defineProperty(oversizedDiagnostics, '0', {
      enumerable: true,
      get: readinessGetter,
    });
    const exportNode = vi.fn<SceneRasterizerExportChannelV1['exportNode']>();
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
      applyFacts: {
        create: () => ({
          rootBounds: [{ rootId: 'root', bounds: { width: 1, height: 1 } }],
          diagnostics: oversizedDiagnostics,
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
      applyFacts: {
        create: () => ({
          rootBounds: [{ rootId: 'root', bounds: { width: 1, height: 1 } }],
          diagnostics: [],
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
    const exportNode = vi.fn<SceneRasterizerExportChannelV1['exportNode']>(
      () => {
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
      },
    );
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
      applyFacts: {
        create: () => ({
          rootBounds: [
            { rootId: 'b', bounds: { width: 1, height: 1 } },
            { rootId: 'a', bounds: { width: 1, height: 1 } },
          ],
          diagnostics: [],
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

  it('[AL-E2E-SAFE-006] returns exhausted settle evidence as render-incomplete and invokes no capture capability', async () => {
    const exportNode = vi.fn<SceneRasterizerExportChannelV1['exportNode']>();
    const composePng = vi.fn();
    const dispose = vi.fn(() => undefined);
    const settleRender = vi.fn(() => ({
      status: 'exhausted' as const,
      frames: 240,
      elapsedMs: 5,
    }));
    const rasterizer = createProductionSceneRasterizer({
      createSession: () => ({
        renderer: {
          rendererId: 'renderer',
          buildId: 'build',
          backend: 'fake',
          colorProfile: 'srgb',
        },
        readiness: {
          registerResources: () => [],
          prepareGeometry: () => ({ ok: true }),
          applySnapshot: () => ({
            rootBounds: [{ rootId: 'root', bounds: { width: 1, height: 1 } }],
            diagnostics: [],
          }),
          settleRender,
        },
        capture: { exportChannel: { exportNode }, composePng },
        dispose,
      }),
    });

    const result = await rasterizer.rasterize(request());

    expect(result).toEqual({
      ok: false,
      failures: [{ kind: 'render-incomplete', frames: 240, elapsedMs: 5 }],
    });
    expect(Object.isFrozen(result)).toBe(true);
    if (!result.ok) expect(Object.isFrozen(result.failures)).toBe(true);
    expect(settleRender).toHaveBeenCalledTimes(1);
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
      const exportNode = vi.fn<SceneRasterizerExportChannelV1['exportNode']>();
      const composePng = vi.fn();
      const applySnapshot = vi.fn(() => ({
        rootBounds,
        diagnostics: [],
      }));
      const rasterizer = createProductionSceneRasterizer({
        createSession: () => ({
          renderer: {
            rendererId: 'renderer',
            buildId: 'build',
            backend: 'fake',
            colorProfile: 'srgb',
          },
          readiness: {
            registerResources: () => [],
            prepareGeometry: () => ({ ok: true }),
            applySnapshot,
            settleRender: () => ({
              status: 'full' as const,
              frames: 1,
              elapsedMs: 0,
            }),
          },
          capture: { exportChannel: { exportNode }, composePng },
          dispose: () => undefined,
        }),
      });

      const result = await rasterizer.rasterize(requestForRoots(['a', 'b']));

      expect(result).toMatchObject({
        ok: false,
        failures: [
          {
            kind: 'operation-failed',
            operation: 'apply-snapshot',
            code: 'host-rejected',
            rootId: null,
          },
        ],
      });
      expect(applySnapshot).toHaveBeenCalledTimes(1);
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
      const accepted = await createSceneRasterizer(
        local.dependencies,
      ).rasterize(request());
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
        applyFacts: local.dependencies.applyFacts,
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
          applyFacts: local.dependencies.applyFacts,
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
      applyFacts: {
        create: () => ({
          rootBounds: [{ rootId: 'root', bounds: { width: 1, height: 1 } }],
          diagnostics: [],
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
      [{ kind: 'cancelled' as const }, { kind: 'cancelled' }],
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
              exportNode: () => ({
                ok: false,
                error,
                report: { outcomes: [] },
              }),
            },
            composePng,
          },
          dispose: () => undefined,
        }),
        applyFacts: {
          create: () => ({
            rootBounds: [{ rootId: 'root', bounds: { width: 1, height: 1 } }],
            diagnostics: [],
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
      const result = await createSceneRasterizer(local.dependencies).rasterize(
        request(),
      );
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
    const result = await createSceneRasterizer(local.dependencies).rasterize(
      request(),
    );
    expect(result.ok).toBe(false);
    expect(diagnosticsGetter).not.toHaveBeenCalled();
  });

  it('short-circuits an already-aborted request before session or readiness work', async () => {
    const controller = new AbortController();
    controller.abort();
    const createSession = vi.fn<TestDependencies['createSession']>();
    const prepare = vi.fn<TestDependencies['applyFacts']['create']>();
    const rasterizer = createSceneRasterizer({
      createSession,
      applyFacts: { create: prepare },
    });

    const result = await rasterizer.rasterize({
      ...request(),
      signal: controller.signal,
    });

    expect(result).toMatchObject({
      ok: false,
      failures: [{ kind: 'cancelled' }],
    });
    expect(createSession).not.toHaveBeenCalled();
    expect(prepare).not.toHaveBeenCalled();
  });

  it('cancels a hanging async session and disposes a late session resolution exactly once', async () => {
    const controller = new AbortController();
    const pendingSession = deferred<TestSession>();
    const dispose = vi.fn(() => undefined);
    const createSession = vi.fn(() => pendingSession.promise);
    const prepare = vi.fn<TestDependencies['applyFacts']['create']>();
    const rasterizer = createSceneRasterizer({
      createSession,
      applyFacts: { create: prepare },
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

  it('cancels a hanging async export and ignores its late result without composition', async () => {
    const controller = new AbortController();
    const pendingExport = deferred<ExportResult>();
    const exportNode = vi.fn<SceneRasterizerExportChannelV1['exportNode']>(
      () => pendingExport.promise,
    );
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
      applyFacts: successDependencies().dependencies.applyFacts,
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
    const hashBytes = vi.spyOn(shared, 'sha256Bytes');
    const cases = [
      ['create-session', 'create-session', null],
      ['readiness', 'apply-snapshot', null],
      ['export', 'export-root', 'root'],
      ['compose', 'encode-png', null],
      ['hash', 'encode-png', null],
      ['cleanup', 'dispose-session', null],
    ] as const;
    for (const [overrunStage, operation, rootId] of cases) {
      const hashCallsBefore = hashBytes.mock.calls.length;
      let clock = 0;
      let nowCalls = 0;
      const overrun = (stage: typeof overrunStage) => {
        if (overrunStage === stage) clock = 11;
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
      const dispose = vi.fn(() => {
        overrun('cleanup');
      });
      const rasterizer = createSceneRasterizer({
        now: () => {
          nowCalls += 1;
          if (overrunStage === 'hash' && nowCalls >= 22) return 11;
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
        applyFacts: {
          create: () => {
            overrun('readiness');
            return {
              rootBounds: [{ rootId: 'root', bounds: { width: 1, height: 1 } }],
              diagnostics: [],
            };
          },
        },
      });

      const result = await rasterizer.rasterize({
        ...request(),
        timeoutMs: 10,
      });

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
      if (overrunStage === 'hash') {
        expect(hashBytes.mock.calls).toHaveLength(hashCallsBefore);
      }
      if (overrunStage !== 'cleanup') expect(dispose).toHaveBeenCalledTimes(1);
    }
    hashBytes.mockRestore();
  });

  it('uses one wall-time deadline across consecutive async stages', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const pendingReadiness = deferred<TestApplyFacts>();
    const pendingExport = deferred<ExportResult>();
    const exportNode = vi.fn<SceneRasterizerExportChannelV1['exportNode']>(
      () => pendingExport.promise,
    );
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
        applyFacts: { create: () => pendingReadiness.promise },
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
        rootBounds: [{ rootId: 'root', bounds: { width: 1, height: 1 } }],
        diagnostics: [],
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(exportNode).toHaveBeenCalledTimes(1);
      expect(raster(exportNode.mock.calls[0]![1]).limits?.maxMs).toBe(4);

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

    const result = await createSceneRasterizer(local.dependencies).rasterize(
      request(),
    );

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
    const dependencies: TestDependencies = {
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
    const exportNode = vi.fn<SceneRasterizerExportChannelV1['exportNode']>(
      () => pendingExport.promise,
    );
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
      applyFacts: successDependencies().dependencies.applyFacts,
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
      const exportNode = vi.fn<SceneRasterizerExportChannelV1['exportNode']>(
        () => {
          if (stage === 'export') {
            controller.abort();
            return hanging;
          }
          return {
            ok: true,
            bytes: new Uint8Array([1]),
            report: { outcomes: [] },
          };
        },
      );
      const composePng = vi.fn(() => {
        if (stage === 'compose') {
          controller.abort();
          return hanging;
        }
        return {
          pngBytes: new Uint8Array([1]),
          width: 1,
          height: 1,
          diagnostics: [],
        };
      });
      const session: TestSession = {
        renderer: {
          rendererId: 'renderer',
          buildId: 'build',
          backend: 'fake',
          colorProfile: 'srgb',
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
        applyFacts: {
          create: () => {
            if (stage === 'readiness') {
              controller.abort();
              return hanging;
            }
            return {
              rootBounds: [{ rootId: 'root', bounds: { width: 1, height: 1 } }],
              diagnostics: [],
            };
          },
        },
      });
      let settled = false;
      const pending = rasterizer
        .rasterize({
          ...request(),
          signal: controller.signal,
          timeoutMs: 5,
        })
        .then((result) => {
          settled = true;
          return result;
        });
      try {
        await vi.advanceTimersByTimeAsync(0);
        expect(settled, stage).toBe(true);
        await expect(pending).resolves.toMatchObject({
          ok: false,
          failures: [{ kind: 'cancelled' }],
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
            rendererId: 'renderer',
            buildId: 'build',
            backend: 'fake',
            colorProfile: 'srgb',
          },
          capture: {
            exportChannel: {
              exportNode: () =>
                new Promise((_, reject) => {
                  setTimeout(
                    () => reject(new Error('same-deadline rejection')),
                    5,
                  );
                }),
            },
            composePng: vi.fn(),
          },
          dispose: () => undefined,
        }),
        applyFacts: successDependencies().dependencies.applyFacts,
      });
      const pending = rasterizer.rasterize({ ...request(), timeoutMs: 5 });

      await vi.advanceTimersByTimeAsync(5);

      await expect(pending).resolves.toMatchObject({
        ok: false,
        failures: [
          {
            kind: 'operation-failed',
            operation: 'export-root',
            code: 'deadline-exceeded',
          },
        ],
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('classifies synchronous overrun throws by the global deadline', async () => {
    for (const stage of [
      'create',
      'readiness',
      'export',
      'compose',
      'cleanup',
    ] as const) {
      let clock = 0;
      const overrunThrow = (candidate: typeof stage): never => {
        if (stage === candidate) clock = 6;
        throw new Error(`${candidate} threw`);
      };
      const exportNode = vi.fn<SceneRasterizerExportChannelV1['exportNode']>(
        () => {
          if (stage === 'export') return overrunThrow('export');
          return {
            ok: true,
            bytes: new Uint8Array([1]),
            report: { outcomes: [] },
          };
        },
      );
      const composePng = vi.fn(() => {
        if (stage === 'compose') return overrunThrow('compose');
        return {
          pngBytes: new Uint8Array([1]),
          width: 1,
          height: 1,
          diagnostics: [],
        };
      });
      const rasterizer = createSceneRasterizer({
        now: () => clock,
        createSession: () => {
          if (stage === 'create') return overrunThrow('create');
          return {
            renderer: {
              rendererId: 'renderer',
              buildId: 'build',
              backend: 'fake',
              colorProfile: 'srgb',
            },
            capture: { exportChannel: { exportNode }, composePng },
            dispose: () => {
              if (stage === 'cleanup') overrunThrow('cleanup');
            },
          };
        },
        applyFacts: {
          create: () => {
            if (stage === 'readiness') return overrunThrow('readiness');
            return {
              rootBounds: [{ rootId: 'root', bounds: { width: 1, height: 1 } }],
              diagnostics: [],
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
    for (const stage of [
      'session',
      'readiness',
      'export',
      'compose',
    ] as const) {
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
      const rasterizer = createProductionSceneRasterizerForTesting(
        {
          createSession: () =>
            failDuringSnapshot('session', {
              renderer: {
                rendererId: 'renderer',
                buildId: 'build',
                backend: 'fake',
                colorProfile: 'srgb',
              },
              readiness: {
                registerResources: () => [],
                prepareGeometry: () => ({ ok: true }),
                applySnapshot: () =>
                  failDuringSnapshot('readiness', {
                    rootBounds: [
                      { rootId: 'root', bounds: { width: 1, height: 1 } },
                    ],
                    diagnostics: [],
                  }),
                settleRender: () => ({
                  status: 'full' as const,
                  frames: 1,
                  elapsedMs: 0,
                }),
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
                    pngBytes: new Uint8Array([1]),
                    width: 1,
                    height: 1,
                    diagnostics: [],
                  }),
              },
              dispose: () => undefined,
            }),
        },
        { now: () => clock },
      );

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
        if (session instanceof Promise)
          throw new Error('unexpected async session');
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
        rootBounds: [{ rootId: 'root', bounds: { width: 1, height: 1 } }],
        diagnostics: [],
      }));
      const composePng = vi.fn(() => ({
        pngBytes: new Uint8Array([1]),
        width: 1,
        height: 1,
        diagnostics: [],
      }));
      const rasterizer = createSceneRasterizer({
        now: () => {
          nowCalls += 1;
          return nowCalls >= (boundary === 'readiness' ? 6 : 10) ? 6 : 0;
        },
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
                report: { outcomes: [] },
              }),
            },
            composePng,
          },
          dispose: () => undefined,
        }),
        applyFacts: { create: prepare },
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
    // The abort boundary listens through the signal implementation's own
    // EventTarget, which in Vitest's jsdom is Node's, not the DOM global.
    const signalEventTarget = Object.getPrototypeOf(
      AbortSignal.prototype,
    ) as EventTarget;
    const add = vi.spyOn(signalEventTarget, 'addEventListener');
    const remove = vi.spyOn(signalEventTarget, 'removeEventListener');
    try {
      const freshModule =
        await import('../../src/render-core/createSceneRasterizer');
      const controller = new AbortController();
      const local = successDependencies();

      const result = await freshModule
        .createSceneRasterizer(adaptDependencies(local.dependencies))
        .rasterize({ ...request(), signal: controller.signal });

      expect(result.ok).toBe(true);
      expect(add.mock.calls.filter(([type]) => type === 'abort')).toHaveLength(
        1,
      );
      expect(
        remove.mock.calls.filter(([type]) => type === 'abort'),
      ).toHaveLength(1);
    } finally {
      add.mockRestore();
      remove.mockRestore();
    }
  });
});

it('renders an ordinary eight-section page whose total text exceeds the interactive 4KiB slice', async () => {
  const graph = createStandaloneSceneGraph();
  const root = createNode('frame', {
    transform: { x: 0, y: 0, width: 1000, height: 2400 },
  });
  root.id = 'full-page';
  graph.addNode(root);
  for (let section = 0; section < 8; section += 1) {
    const frame = createNode('frame', {
      transform: { x: 0, y: section * 300, width: 1000, height: 300 },
    });
    frame.id = `section-${section}`;
    graph.addNode(frame, root.id);
    for (let index = 0; index < 8; index += 1) {
      const text = createNode('text', {
        transform: { x: 0, y: index * 30, width: 300, height: 20 },
      });
      text.id = `copy-${section}-${index}`;
      text.components.text!.autoResize = 'auto-height';
      text.components.text!.doc = buildTextDocFragment([
        {
          runs: [
            { text: 'Regular coached classes throughout the week', marks: [] },
          ],
        },
      ]);
      graph.addNode(text, frame.id);
    }
  }
  const snapshot = encodeNativeSceneSnapshot(graph, [root.id]);
  const original = JSON.stringify(snapshot);
  let candidate: SceneGraph | undefined;
  const measure = vi.fn((request: { revision: number }) => ({
    revision: request.revision,
    logicalSize: { width: 260, height: 24 },
    firstLine: { blockSize: 24, baselineFromTop: 19 },
  }));
  const base = concreteSession();
  const rasterizer = createProductionSceneRasterizer({
    createSession: () =>
      concreteSession({
        registerResources(input) {
          candidate = input.graph;
          return base.readiness.registerResources(input);
        },
        prepareGeometry() {
          return prepareCandidateRenderGeometryWithMetrics(candidate!, {
            internFont: () => 17,
            measureText: measure,
          });
        },
      }),
  });
  const result = await rasterizer.rasterize({
    materialization: {
      snapshot,
      snapshotHash: hashNativeSceneSnapshot(snapshot),
      resources: createNativeSceneResourceBundle({
        schemaVersion: 2,
        fonts: [
          {
            id: 'inter',
            family: 'Inter',
            weight: 400,
            style: 'normal',
            bytes: [1],
          },
        ],
        images: [],
        tokenSets: [],
        themes: [],
        themeGroups: [],
        activeThemes: [],
      }),
    },
    viewport: {
      width: 1000,
      height: 2400,
      scale: 0.5,
      contentsOnly: false,
      background: { kind: 'transparent' },
      maxOutputBytes: 1000,
    },
  });
  if (!result.ok) throw new Error(JSON.stringify(result.failures));
  expect(result.ok).toBe(true);
  expect(
    new Set(
      measure.mock.calls.map(
        ([request]) => (request as { nodeId?: string }).nodeId,
      ),
    ).size,
  ).toBe(64);
  expect(JSON.stringify(snapshot)).toBe(original);
});

it('fits the entire selection after canonical text geometry grows the page, including its footer', async () => {
  const graph = createStandaloneSceneGraph();
  const root = createNode('frame', {
    transform: { x: -120, y: -40, width: 100, height: 30 },
  });
  root.id = 'page';
  root.components.children!.flexLayout = {
    ...DEFAULT_FLEX_LAYOUT,
    direction: 'vertical',
    padding: { top: 0, left: 0, right: 0, bottom: 0 },
    distribution: { mode: 'packed', gap: 0 },
    sizing: { horizontal: 'fixed', vertical: 'hug' },
  };
  graph.addNode(root);
  const text = createNode('text', {
    transform: { x: 0, y: 0, width: 100, height: 10 },
  });
  text.id = 'wrapped-heading';
  text.components.text!.autoResize = 'auto-height';
  text.components.text!.doc = buildTextDocFragment([
    { runs: [{ text: 'A heading that wraps', marks: [] }] },
  ]);
  graph.addNode(text, root.id);
  const footer = createNode('frame', {
    transform: { x: 0, y: 10, width: 100, height: 20 },
  });
  footer.id = 'footer-contact';
  graph.addNode(footer, root.id);
  const snapshot = encodeNativeSceneSnapshot(graph, [root.id]);
  const before = JSON.stringify(snapshot);
  graph.destroy();
  let candidate: SceneGraph | undefined;
  const base = concreteSession();
  const applySnapshot = vi.fn<SceneRasterizerHostReadinessV1['applySnapshot']>(
    (input) => {
      expect(candidate!.getNode('footer-contact')!.components.transform.y).toBe(
        60,
      );
      expect(input.viewport).toMatchObject({
        width: 100,
        height: 80,
        scale: 0.5,
      });
      expect(candidate!.getNode('page')!.components.transform).toMatchObject({
        x: 0,
        y: 0,
      });
      return {
        rootBounds: [{ rootId: 'page', bounds: { width: 100, height: 80 } }],
        diagnostics: [],
      };
    },
  );
  const composePng = vi.fn<
    SceneRasterizerHostSessionV1['capture']['composePng']
  >((_roots, viewport) => ({
    pngBytes: new Uint8Array([1]),
    width: Math.ceil(viewport.width * viewport.scale),
    height: Math.ceil(viewport.height * viewport.scale),
    diagnostics: [],
  }));
  const rasterizer = createProductionSceneRasterizer({
    createSession: () =>
      concreteSession(
        {
          registerResources(input) {
            candidate = input.graph;
            return base.readiness.registerResources(input);
          },
          prepareGeometry() {
            return prepareCandidateRenderGeometryWithMetrics(candidate!, {
              internFont: () => 17,
              measureText: (request) => ({
                revision: request.revision,
                logicalSize: { width: 180, height: 60 },
                firstLine: { blockSize: 20, baselineFromTop: 15 },
              }),
            });
          },
          applySnapshot,
        },
        { composePng },
      ),
  });
  const result = await rasterizer.rasterize({
    ...request(),
    materialization: {
      snapshot,
      snapshotHash: hashNativeSceneSnapshot(snapshot),
      resources: createNativeSceneResourceBundle({
        schemaVersion: 2,
        fonts: [
          {
            id: 'inter',
            family: 'Inter',
            weight: 400,
            style: 'normal',
            bytes: [1],
          },
        ],
        images: [],
        tokenSets: [],
        themes: [],
        themeGroups: [],
        activeThemes: [],
      }),
    },
    selection: { rootIds: ['page'] },
    framing: { kind: 'fit-selection', maxEdgePx: 50, maxScale: 2 },
  });
  expect(result).toMatchObject({
    ok: true,
    artifact: {
      width: 50,
      height: 40,
      framing: {
        scale: 0.5,
        bounds: { x: -120, y: -40, width: 100, height: 80 },
      },
    },
  });
  expect(applySnapshot).toHaveBeenCalledOnce();
  expect(composePng).toHaveBeenCalledOnce();
  expect(JSON.stringify(snapshot)).toBe(before);
});

it('records bounded lifecycle phase durations without snapshot content or additional clock reads', async () => {
  const store = shared.installDevTrace();
  try {
    const local = successDependencies();
    const result = await createProductionSceneRasterizer(
      adaptDependencies(local.dependencies),
    ).rasterize(request());
    expect(result.ok).toBe(true);
    const phases = store.entries.filter(
      (entry) => entry.event === 'design-agent.raster-phase',
    );
    expect(phases.map((entry) => entry.details.operation)).toEqual([
      'preflight',
      'snapshot-decode',
      'create-session',
      'register-resources',
      'prepare-geometry',
      'apply-snapshot',
      'settle-render',
      'export-root',
      'encode-png',
    ]);
    for (const { details } of phases) {
      expect(Object.keys(details).sort()).toEqual([
        'elapsedMs',
        'operation',
        'remainingMs',
        'requestElapsedMs',
        'requestId',
        'status',
      ]);
      expect(details.elapsedMs).toBeGreaterThanOrEqual(0);
      expect(details.remainingMs).toBeGreaterThan(0);
    }
  } finally {
    store.dispose();
  }
});

it.each([true, false])(
  'prepares parent and sibling text under the candidate authority before exporting descendants (font available: %s)',
  async (fontAvailable) => {
    const graph = createStandaloneSceneGraph();
    const parent = createNode('frame', {
      transform: { x: 30, y: 40, width: 100, height: 100 },
    });
    parent.id = 'column';
    parent.components.children!.flexLayout = {
      ...DEFAULT_FLEX_LAYOUT,
      direction: 'vertical',
      padding: { top: 0, left: 0, right: 0, bottom: 0 },
      distribution: { mode: 'packed', gap: 0 },
      sizing: { horizontal: 'fixed', vertical: 'hug' },
    };
    graph.addNode(parent);
    const text = createNode('text', {
      transform: { x: 0, y: 0, width: 100, height: 10 },
    });
    text.id = 'context-heading';
    text.components.text!.autoResize = 'auto-height';
    text.components.text!.doc = buildTextDocFragment([
      { runs: [{ text: 'Context text changes sibling placement', marks: [] }] },
    ]);
    graph.addNode(text, parent.id);
    for (const [id, height] of [
      ['a', 80],
      ['b', 120],
    ] as const) {
      const child = createNode('frame', {
        transform: { x: 0, y: 0, width: 100, height },
      });
      child.id = id;
      graph.addNode(child, parent.id);
    }
    const snapshot = encodeNativeSceneSnapshot(graph, [parent.id]);
    const before = JSON.stringify(snapshot);
    graph.destroy();
    let candidate: SceneGraph | undefined;
    const base = concreteSession();
    const createSession = vi.fn(() =>
      concreteSession(
        {
          registerResources(input) {
            candidate = input.graph;
            expect(
              input.requiredResources.map((resource) => resource.id),
            ).toEqual(['context-font']);
            return base.readiness.registerResources(input);
          },
          prepareGeometry() {
            return prepareCandidateRenderGeometryWithMetrics(candidate!, {
              internFont: () => 17,
              measureText: (request) => ({
                revision: request.revision,
                logicalSize: { width: 100, height: 60 },
                firstLine: { blockSize: 20, baselineFromTop: 15 },
              }),
            });
          },
          applySnapshot(input) {
            expect(candidate!.getParent('b')?.id).toBe('column');
            expect(candidate!.getNode('a')!.components.transform.y).toBe(60);
            expect(candidate!.getNode('b')!.components.transform.y).toBe(140);
            expect(input.selection.rootIds).toEqual(['a', 'b']);
            expect(input.viewport).toMatchObject({
              width: 100,
              height: 200,
              scale: 1,
            });
            return {
              rootBounds: [
                { rootId: 'a', bounds: { width: 100, height: 80 } },
                { rootId: 'b', bounds: { width: 100, height: 120 } },
              ],
              diagnostics: [],
            };
          },
        },
        {
          exportNode,
          composePng: (_roots, viewport) => ({
            pngBytes: new Uint8Array([1]),
            width: Math.ceil(viewport.width * viewport.scale),
            height: Math.ceil(viewport.height * viewport.scale),
            diagnostics: [],
          }),
        },
      ),
    );
    const exportNode = vi.fn<SceneRasterizerExportChannelV1['exportNode']>(
      () => ({
        ok: true,
        bytes: new Uint8Array([1]),
        report: { outcomes: [] },
      }),
    );
    const result = await createProductionSceneRasterizer({
      createSession,
    }).rasterize({
      ...request(),
      materialization: {
        snapshot,
        snapshotHash: hashNativeSceneSnapshot(snapshot),
        resources: createNativeSceneResourceBundle({
          schemaVersion: 2,
          fonts: fontAvailable
            ? [
                {
                  id: 'context-font',
                  family: 'Inter',
                  weight: 400,
                  style: 'normal',
                  bytes: [1],
                },
              ]
            : [],
          images: [],
          tokenSets: [],
          themes: [],
          themeGroups: [],
          activeThemes: [],
        }),
      },
      selection: { rootIds: ['a', 'b'] },
      layoutContext: 'snapshot',
      framing: { kind: 'fit-selection', maxEdgePx: 500, maxScale: 1 },
    });
    if (fontAvailable) {
      if (!result.ok) throw new Error(JSON.stringify(result.failures));
      expect(result.artifact.framing).toMatchObject({
        bounds: { x: 30, y: 100, width: 100, height: 200 },
      });
      expect(exportNode.mock.calls.map(([id]) => id)).toEqual(['a', 'b']);
    } else {
      expect(result).toMatchObject({
        ok: false,
        failures: [{ kind: 'missing-font' }],
      });
      expect(createSession).not.toHaveBeenCalled();
    }
    expect(JSON.stringify(snapshot)).toBe(before);
  },
);

it('requests one fitted selection even for a single overflowing frame', async () => {
  const exportNode = vi.fn<SceneRasterizerExportChannelV1['exportNode']>();
  const exportSelectionPng = vi.fn<
    NonNullable<SceneRasterizerHostSessionV1['capture']['exportSelectionPng']>
  >((viewport) => ({
    pngBytes: new Uint8Array([1]),
    width: Math.ceil(viewport.width * viewport.scale),
    height: Math.ceil(viewport.height * viewport.scale),
    diagnostics: [],
  }));
  const base = concreteSession({}, { exportNode });
  const session = { ...base, capture: { ...base.capture, exportSelectionPng } };
  const input = requestForRoots(['frame']);
  const result = await createProductionSceneRasterizer({
    createSession: () => session,
  }).rasterize({
    ...input,
    viewport: { ...input.viewport, contentsOnly: false },
    framing: { kind: 'fit-selection', maxEdgePx: 500, maxScale: 1 },
  });
  expect(result).toMatchObject({ ok: true });
  expect(exportSelectionPng).toHaveBeenCalledOnce();
  expect(exportNode).not.toHaveBeenCalled();
});

it('captures a multi-root selection in one raster job when the host supports it', async () => {
  const exportNode = vi.fn<SceneRasterizerExportChannelV1['exportNode']>();
  const composePng =
    vi.fn<SceneRasterizerHostSessionV1['capture']['composePng']>();
  const exportSelectionPng = vi.fn<
    NonNullable<SceneRasterizerHostSessionV1['capture']['exportSelectionPng']>
  >(() => ({
    pngBytes: new Uint8Array([1]),
    width: 100,
    height: 100,
    diagnostics: [],
  }));
  const base = concreteSession({}, { exportNode, composePng });
  const session = { ...base, capture: { ...base.capture, exportSelectionPng } };
  const result = await createProductionSceneRasterizer({
    createSession: () => session,
  }).rasterize(requestForRoots(['first', 'second']));
  expect(result).toMatchObject({
    ok: true,
    artifact: { rootIds: ['second', 'first'], width: 100, height: 100 },
  });
  expect(exportSelectionPng).toHaveBeenCalledOnce();
  expect(exportSelectionPng).toHaveBeenCalledWith(
    expect.objectContaining({ width: 100, height: 100 }),
    expect.any(AbortSignal),
    expect.any(Number),
  );
  expect(exportNode).not.toHaveBeenCalled();
  expect(composePng).not.toHaveBeenCalled();
});

it('retains region capture semantics for a selection containing a Slice', async () => {
  const graph = createStandaloneSceneGraph();
  for (const [id, kind] of [
    ['slice', 'slice'],
    ['frame', 'frame'],
  ] as const) {
    const node = createNode(kind);
    node.id = id;
    graph.addNode(node);
  }
  const snapshot = encodeNativeSceneSnapshot(graph, ['slice', 'frame']);
  graph.destroy();
  const base = concreteSession();
  const exportNode = vi.fn(base.capture.exportChannel.exportNode);
  const exportSelectionPng =
    vi.fn<
      NonNullable<SceneRasterizerHostSessionV1['capture']['exportSelectionPng']>
    >();
  const session = {
    ...base,
    capture: {
      ...base.capture,
      exportChannel: { exportNode },
      exportSelectionPng,
    },
  };
  const original = request();
  const result = await createProductionSceneRasterizer({
    createSession: () => session,
  }).rasterize({
    ...original,
    materialization: {
      ...original.materialization,
      snapshot,
      snapshotHash: hashNativeSceneSnapshot(snapshot),
    },
    selection: { rootIds: ['slice', 'frame'] },
  });
  expect(result.ok).toBe(true);
  expect(exportNode).toHaveBeenCalledTimes(2);
  expect(exportSelectionPng).not.toHaveBeenCalled();
});

describe('request phase diagnostics', () => {
  it('records a resource stall before cancellation, then records cleanup without changing cancellation', async () => {
    const events: import('../../src/render-core/SceneRasterizer').SceneRasterizerPhaseEventV1[] =
      [];
    const controller = new AbortController();
    const dispose = vi.fn();
    const register = vi.fn(
      () => new Promise<readonly never[]>(() => undefined),
    );
    const rasterizer = createProductionSceneRasterizer({
      createSession: () =>
        concreteSession({ registerResources: register }, { dispose }),
    });
    const pending = rasterizer.rasterize({
      ...request(),
      signal: controller.signal,
      onPhase: (event: (typeof events)[number]) => events.push(event),
    });
    await vi.waitFor(() => expect(register).toHaveBeenCalledOnce());
    expect(events.at(-1)).toMatchObject({
      stage: 'resources',
      state: 'started',
      itemCount: 0,
      byteCount: 0,
    });
    controller.abort();
    const result = await pending;
    expect(result.ok).toBe(false);
    if (!result.ok)
      expect(result.failures).toContainEqual(
        expect.objectContaining({ kind: 'cancelled' }),
      );
    expect(events).toContainEqual(
      expect.objectContaining({
        stage: 'resources',
        state: 'cancelled',
        invocationMs: expect.any(Number),
        awaitedMs: expect.any(Number),
      }),
    );
    expect(events.at(-1)).toMatchObject({
      stage: 'disposal',
      state: 'completed',
    });
    expect(dispose).toHaveBeenCalledOnce();
    expect(JSON.stringify(events)).not.toMatch(
      /root|message|materialization|snapshotHash/,
    );
  });

  it('records failed resource registration and disposal while swallowing observer errors', async () => {
    const events: import('../../src/render-core/SceneRasterizer').SceneRasterizerPhaseEventV1[] =
      [];
    const dispose = vi.fn();
    const rasterizer = createProductionSceneRasterizer({
      createSession: () =>
        concreteSession(
          {
            registerResources: () => {
              throw new Error('private://resource');
            },
          },
          { dispose },
        ),
    });
    const result = await rasterizer.rasterize({
      ...request(),
      onPhase: (event: (typeof events)[number]) => {
        events.push(event);
        throw new Error('observer');
      },
    });
    expect(result.ok).toBe(false);
    expect(events).toContainEqual(
      expect.objectContaining({
        stage: 'resources',
        state: 'failed',
        invocationMs: expect.any(Number),
      }),
    );
    expect(events.at(-1)).toMatchObject({
      stage: 'disposal',
      state: 'completed',
    });
    expect(JSON.stringify(events)).not.toMatch(/private|resource;/);
    expect(dispose).toHaveBeenCalledOnce();
  });
});

it('keeps a hanging cleanup visible until the existing lifecycle budget expires', async () => {
  const events: import('../../src/render-core/SceneRasterizer').SceneRasterizerPhaseEventV1[] =
    [];
  const dispose = vi.fn(() => new Promise<void>(() => undefined));
  const rasterizer = createProductionSceneRasterizer({
    createSession: () => concreteSession({}, { dispose }),
  });
  const pending = rasterizer.rasterize({
    ...request(),
    timeoutMs: 100,
    onPhase: (event: (typeof events)[number]) => events.push(event),
  });
  await vi.waitFor(() => expect(dispose).toHaveBeenCalledOnce(), {
    interval: 1,
  });
  expect(events.at(-1)).toMatchObject({ stage: 'disposal', state: 'started' });
  const result = await pending;
  expect(result.ok).toBe(false);
  expect(events.at(-1)).toMatchObject({
    stage: 'disposal',
    state: 'failed',
    budgetMs: 100,
  });
});

describe('exportFile', () => {
  it('exports the one selected root of the settled session in the requested format, composing nothing', async () => {
    for (const output of [
      { format: 'png' },
      { format: 'jpg', quality: 80 },
      { format: 'pdf' },
    ] as const) {
      const { dependencies, dispose, exportNode } = successDependencies();
      const result = await createSceneRasterizer(dependencies).exportFile(
        request(),
        output,
      );

      expect(result).toMatchObject({
        ok: true,
        file: {
          rootId: 'root',
          format: output.format,
          bytes: new Uint8Array([1, 2, 3]),
        },
      });
      expect(exportNode).toHaveBeenCalledOnce();
      expect(exportNode.mock.calls[0]![1]).toMatchObject(
        output.format === 'pdf'
          ? { format: 'pdf', contentsOnly: true }
          : {
              ...output,
              scale: 1,
              contentsOnly: true,
              bounds: { width: 10, height: 20 },
            },
      );
      expect(dispose).toHaveBeenCalledOnce();
    }
  });

  it('refuses several roots or a fitted framing before opening a session', async () => {
    for (const refused of [
      requestForRoots(['a', 'b']),
      {
        ...request(),
        framing: { kind: 'fit-selection' as const, maxEdgePx: 50, maxScale: 1 },
      },
    ]) {
      const { dependencies } = successDependencies();
      const createSession = vi.spyOn(dependencies, 'createSession');
      const result = await createSceneRasterizer(dependencies).exportFile(
        refused,
        { format: 'png' },
      );

      expect(result).toMatchObject({
        ok: false,
        failures: [{ kind: 'invalid-input' }],
      });
      expect(createSession).not.toHaveBeenCalled();
    }
  });
});

it.each([
  [{ kind: 'cancelled' }, { kind: 'cancelled' }],
  [
    { kind: 'resource-limit', limit: 'time' },
    { operation: 'export-root', code: 'deadline-exceeded', rootId: 'frame' },
  ],
  [
    { kind: 'failed', detail: 'renderer stopped' },
    { operation: 'export-root', code: 'export-failed', rootId: 'frame' },
  ],
] as const)(
  'keeps the export failure for a fitted root (%j)',
  async (error, expected) => {
    const failed = { ok: false as const, error, report: { outcomes: [] } };
    const base = concreteSession({}, { exportNode: () => failed });
    const session: SceneRasterizerHostSessionV1 = {
      ...base,
      capture: {
        ...base.capture,
        async exportSelectionPng(viewport, signal, remainingMs) {
          await capturePreparedScene({
            kind: 'selection',
            rootIds: ['frame'],
            viewport,
            signal,
            remainingMs,
            channel: { exportSelection: async () => failed },
            composer: {
              compose: async () => {
                throw new Error('unexpected composition');
              },
            },
          });
          throw new Error('unexpected success');
        },
      },
    };
    const input = requestForRoots(['frame']);
    const result = await createProductionSceneRasterizer({
      createSession: () => session,
    }).rasterize({
      ...input,
      viewport: { ...input.viewport, contentsOnly: false },
      framing: { kind: 'fit-selection', maxEdgePx: 500, maxScale: 1 },
    });
    expect(result).toMatchObject({ ok: false, failures: [expected] });
  },
);
