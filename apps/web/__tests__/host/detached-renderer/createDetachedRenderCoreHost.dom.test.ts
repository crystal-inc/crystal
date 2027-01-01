import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import type { SceneGraph } from '@repo/engine/scene';
import {
  createExportReportBuilder,
  exportError,
  exportOk,
  vectorOutcome,
  type ExportResult,
} from '@repo/engine/export';
import type {
  ExportChannel,
  FrozenSceneResourceSourceV1,
  SceneRasterizerOrderedRootExportV1,
  SceneRasterizerRegisterResourcesInputV1,
  SceneRasterizerViewportV1,
} from '@repo/renderer';
import { sha256Bytes } from '@repo/shared';
import { describe, expect, it, vi } from 'vitest';
import {
  createDetachedRenderCoreHost,
  type DetachedRenderCoreHostDependencies,
} from '../../../src/host/detached-renderer/createDetachedRenderCoreHost.web';
import type {
  DecodedCandidateResources,
  DetachedPngComposer,
} from '@repo/renderer/render-core/browserCandidateRuntime';
import {
  createScenePrograms,
  parseProgramNotDrawn,
  programNotDrawnDiagnostic,
} from '@repo/renderer/render-core/channels/scenePrograms';

const EMPTY_SOURCE = Object.freeze({
  kind: 'frozen',
  getFont: () => undefined,
  getFontById: () => undefined,
  getImage: () => undefined,
  listFonts: () => [],
  listImages: () => [],
  listPrograms: () => [],
}) as FrozenSceneResourceSourceV1;

const REGISTER_INPUT: SceneRasterizerRegisterResourcesInputV1 = {
  graph: graph(),
  requiredResources: [],
  source: EMPTY_SOURCE,
  signal: new AbortController().signal,
  remainingMs: 1_000,
};

const VIEWPORT: SceneRasterizerViewportV1 = Object.freeze({
  width: 10.25,
  height: 3.2,
  scale: 2,
  contentsOnly: false,
  background: Object.freeze({ kind: 'transparent' }),
  maxOutputBytes: 1_000_000,
});

const EMPTY_DECODED: DecodedCandidateResources = Object.freeze({
  acknowledgements: Object.freeze([]),
  fonts: Object.freeze([]),
  images: Object.freeze([]),
});

const EMPTY_REPORT = createExportReportBuilder().build();

function graph(): SceneGraph {
  return { getNode: () => undefined } as SceneGraph;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((nextResolve, nextReject) => {
    resolve = nextResolve;
    reject = nextReject;
  });
  return { promise, resolve, reject };
}

function setup(decoded: DecodedCandidateResources = EMPTY_DECODED) {
  const order: string[] = [];
  const callbacks: Array<{
    onContextLost?: () => void;
    onContextRestored?: (ok: boolean) => void;
  }> = [];
  const canvases: HTMLCanvasElement[] = [];
  const resizeObserved: Array<readonly [number, number]> = [];
  const bulk = new ArrayBuffer(16);
  const localScene = Object.freeze({ kind: 'local-scene' });
  const geometry = new Map<
    number,
    {
      deviceLeft: number;
      deviceTop: number;
      deviceWidth: number;
      deviceHeight: number;
    } | null
  >([
    [11, { deviceLeft: -3, deviceTop: 7, deviceWidth: 21, deviceHeight: 9 }],
    [12, { deviceLeft: 18, deviceTop: -5, deviceWidth: 8, deviceHeight: 13 }],
  ]);
  const core = {
    rendererBuildId: 'a'.repeat(64),
    rasterExport: {},
    registerFont: vi.fn(() => order.push('register-font')),
    registerAsset: vi.fn(() => order.push('register-encoded-asset')),
    registerAssetRgba: vi.fn(() => order.push('register-rgba')),
    resizeSurface: vi.fn(() => {
      order.push('resize');
      resizeObserved.push([canvases.at(-1)!.width, canvases.at(-1)!.height]);
      return 0;
    }),
    setViewport: vi.fn(() => order.push('viewport')),
    setBackground: vi.fn(() => order.push('background')),
    applyDeltas: vi.fn(() => {
      order.push('apply');
      return 0;
    }),
    nodeExportGeometry: vi.fn((id: number) => {
      order.push(`geometry-${id}`);
      return geometry.get(id) ?? null;
    }),
    render: vi.fn(() => 0),
    isContextLost: vi.fn(() => false),
    teardown: vi.fn(),
  };
  const serializer = {
    nodeIdsOf: vi.fn(() => new Map([[11, 'first']])),
    serializeBulk: vi.fn(() => {
      order.push('serialize');
      return bulk;
    }),
    resolveFontId: vi.fn(() => {
      order.push('resolve-font');
      return 31;
    }),
    resolveFontFaceId: vi.fn(() => {
      order.push('resolve-font-face');
      return 32;
    }),
    resolveAssetId: vi.fn(() => {
      order.push('resolve-asset');
      return 41;
    }),
    internedId: vi.fn((id: string) => {
      order.push(`intern-${id}`);
      return id === 'first' ? 11 : id === 'second' ? 12 : undefined;
    }),
    dispose: vi.fn(),
  };
  const decoder = {
    decode: vi.fn(async () => decoded),
    dispose: vi.fn(),
  };
  const exportedBytes = new Map([
    ['first', new Uint8Array([1, 2, 3])],
    ['second', new Uint8Array([4, 5, 6])],
  ]);
  const typedExportChannel: ExportChannel = {
    exportSelection: vi.fn(() =>
      exportOk(new Uint8Array([7, 8, 9]), EMPTY_REPORT, {
        deviceLeft: -3,
        deviceTop: -5,
        deviceWidth: 29,
        deviceHeight: 21,
      }),
    ),
    exportNode: vi.fn((rootId: string): ExportResult =>
      exportOk(
        exportedBytes.get(rootId) ?? new Uint8Array([9]),
        EMPTY_REPORT,
        geometry.get(rootId === 'first' ? 11 : 12) ?? undefined,
      ),
    ),
  };
  const composer = {
    compose: vi.fn<DetachedPngComposer['compose']>(async () =>
      Object.freeze({
        pngBytes: new Uint8Array([137, 80, 78, 71]),
        width: 21,
        height: 7,
        diagnostics: Object.freeze([]),
      }),
    ),
  };
  let clock = 0;
  const dependencies: Partial<DetachedRenderCoreHostDependencies> = {
    createCanvas: () => {
      const canvas = document.createElement('canvas');
      canvases.push(canvas);
      return canvas;
    },
    loadCore: vi.fn(async (_canvas, nextCallbacks) => {
      callbacks.push(nextCallbacks);
      return core;
    }),
    createResourceDecoder: () => decoder,
    createLocalScene: vi.fn(() => {
      order.push('local-scene');
      return localScene;
    }),
    createSerializer: vi.fn(() => {
      order.push('serializer');
      return serializer;
    }),
    createExportChannel: vi.fn(() => typedExportChannel),
    createPngComposer: vi.fn(() => composer),
    prepareCandidateGeometry: vi.fn(() => {
      order.push('prepare-geometry');
      return { ok: true as const };
    }),
    now: () => clock,
  };
  return {
    factory: createDetachedRenderCoreHost(dependencies),
    dependencies,
    core,
    serializer,
    decoder,
    order,
    callbacks,
    canvases,
    geometry,
    bulk,
    localScene,
    resizeObserved,
    typedExportChannel,
    exportedBytes,
    composer,
    setClock: (value: number) => {
      clock = value;
    },
    advanceClock: (value: number) => {
      clock += value;
    },
  };
}

async function readySession(fakes = setup()) {
  const session = await fakes.factory.createSession(
    new AbortController().signal,
  );
  const scene = graph();
  await session.readiness.registerResources({
    ...REGISTER_INPUT,
    graph: scene,
  });
  return { ...fakes, session, graph: scene };
}

async function appliedSession(fakes = setup()) {
  const ready = await readySession(fakes);
  await ready.session.readiness.prepareGeometry({
    signal: new AbortController().signal,
    remainingMs: 1_000,
  });
  await ready.session.readiness.applySnapshot({
    selection: { rootIds: ['first', 'second'] },
    viewport: VIEWPORT,
    signal: new AbortController().signal,
    remainingMs: 1_000,
  });
  return ready;
}

async function fullSession(fakes = setup()) {
  const applied = await appliedSession(fakes);
  await applied.session.readiness.settleRender({
    budget: { maxFrames: 1, maxWallTimeMs: 10 },
    signal: new AbortController().signal,
  });
  return applied;
}

async function exportSelectedRoots(
  fakes: Awaited<ReturnType<typeof fullSession>>,
) {
  const first = await fakes.session.capture.exportChannel.exportNode('first', {
    scale: VIEWPORT.scale,
    format: 'png',
    contentsOnly: VIEWPORT.contentsOnly,
    bounds: { width: 10.5, height: 4.5 },
    limits: { maxBytes: VIEWPORT.maxOutputBytes, maxPixels: 1_000, maxMs: 100 },
    signal: new AbortController().signal,
  });
  const second = await fakes.session.capture.exportChannel.exportNode(
    'second',
    {
      scale: VIEWPORT.scale,
      format: 'png',
      contentsOnly: VIEWPORT.contentsOnly,
      bounds: { width: 4, height: 6.5 },
      limits: {
        maxBytes: VIEWPORT.maxOutputBytes,
        maxPixels: 1_000,
        maxMs: 100,
      },
      signal: new AbortController().signal,
    },
  );
  if (!first.ok || !second.ok)
    throw new Error('test export unexpectedly failed');
  return Object.freeze([
    Object.freeze({
      rootId: 'first',
      pngBytes: first.bytes,
      report: first.report,
    }),
    Object.freeze({
      rootId: 'second',
      pngBytes: second.bytes,
      report: second.report,
    }),
  ] satisfies readonly SceneRasterizerOrderedRootExportV1[]);
}

describe('detached render-core host through Full readiness', () => {
  it('creates disconnected fresh sessions with the frozen public renderer contract', async () => {
    const before = document.querySelectorAll('canvas').length;
    const fakes = setup();
    const first = await fakes.factory.createSession(
      new AbortController().signal,
    );
    const second = await fakes.factory.createSession(
      new AbortController().signal,
    );

    expect(fakes.canvases).toHaveLength(2);
    expect(fakes.canvases[0]).not.toBe(fakes.canvases[1]);
    expect(fakes.canvases.every((canvas) => !canvas.isConnected)).toBe(true);
    expect(fakes.canvases.map(({ width, height }) => [width, height])).toEqual([
      [1, 1],
      [1, 1],
    ]);
    expect(document.querySelectorAll('canvas')).toHaveLength(before);
    expect(fakes.dependencies.loadCore).toHaveBeenCalledTimes(2);
    expect(Object.isFrozen(fakes.factory)).toBe(true);
    expect(fakes.factory).not.toHaveProperty('session');
    expect(fakes.factory).not.toHaveProperty('renderer');
    const session = first;

    expect(Object.keys(session)).toEqual([
      'renderer',
      'readiness',
      'capture',
      'dispose',
    ]);
    expect(Object.keys(session.readiness)).toEqual([
      'registerResources',
      'prepareGeometry',
      'applySnapshot',
      'settleRender',
    ]);
    expect(Object.keys(session.capture)).toEqual([
      'exportChannel',
      'composePng',
      'exportSelectionPng',
    ]);
    expect(Object.keys(session.capture.exportChannel)).toEqual(['exportNode']);
    expect(session.renderer).toEqual({
      rendererId: 'render-core',
      buildId: `sha256:${'a'.repeat(64)}`,
      backend: 'wasm-webgl2',
      colorProfile: 'srgb',
    });
    expect(Object.isFrozen(session.renderer)).toBe(true);
    expect(Object.isFrozen(session)).toBe(true);
    expect(Object.isFrozen(session.readiness)).toBe(true);
    expect(Object.isFrozen(session.capture)).toBe(true);
    expect(Object.isFrozen(session.capture.exportChannel)).toBe(true);
    expect(session).not.toHaveProperty('buildId');
    expect(session).not.toHaveProperty('core');
    expect(session).not.toHaveProperty('canvas');
    await expect(
      session.readiness.registerResources(REGISTER_INPUT),
    ).resolves.toBe(EMPTY_DECODED.acknowledgements);
    expect(fakes.decoder.decode).toHaveBeenCalledExactlyOnceWith(
      REGISTER_INPUT,
    );
    expect(fakes.core.registerFont).not.toHaveBeenCalled();
    expect(fakes.core.registerAssetRgba).not.toHaveBeenCalled();
    expect(fakes.core.applyDeltas).not.toHaveBeenCalled();

    await first.dispose();
    await second.dispose();
  });

  it('registers the scene program definitions with the session core before the bulk', async () => {
    const wave = {
      id: 'wave',
      name: 'Wave',
      role: 'fill' as const,
      source: 'half4 main(float2 p) { return half4(1); }',
      inputs: [],
    };
    const fakes = setup();
    const registerProgram = vi.fn<(bytes: Uint8Array) => number>(() => {
      fakes.order.push('register-program');
      return 0;
    });
    Object.assign(fakes.core, { registerProgram });
    const session = await fakes.factory.createSession(
      new AbortController().signal,
    );
    await session.readiness.registerResources({
      ...REGISTER_INPUT,
      source: { ...EMPTY_SOURCE, listPrograms: () => [wave] },
    });
    await session.readiness.prepareGeometry({
      signal: new AbortController().signal,
      remainingMs: 1_000,
    });
    await session.readiness.applySnapshot({
      selection: { rootIds: ['first', 'second'] },
      viewport: VIEWPORT,
      signal: new AbortController().signal,
      remainingMs: 1_000,
    });

    expect(registerProgram).toHaveBeenCalledTimes(1);
    expect(fakes.order.indexOf('register-program')).toBeLessThan(
      fakes.order.indexOf('apply'),
    );
    // The serializer encodes usages against the same definitions and numbers.
    const programs = vi.mocked(fakes.dependencies.createSerializer!).mock
      .calls[0]![3];
    expect(programs.definitions.get('wave')).toEqual(wave);
    const payload = registerProgram.mock.calls[0]![0];
    expect(
      new DataView(payload.buffer, payload.byteOffset).getUint32(0, true),
    ).toBe(programs.ids!.existingIdFor('wave'));
    await session.dispose();
  });

  it('names every program the core refused, with the store reason, on the snapshot result', async () => {
    const definition = (id: string) => ({
      id,
      name: id,
      role: 'fill' as const,
      source: 'half4 main(float2 p) { return half4(1); }',
      inputs: [],
    });
    const fakes = setup();
    const wireIds: number[] = [];
    Object.assign(fakes.core, {
      registerProgram: vi.fn((bytes: Uint8Array) => {
        const wireId = new DataView(bytes.buffer, bytes.byteOffset).getUint32(
          0,
          true,
        );
        wireIds.push(wireId);
        return wireIds.length === 1 ? 0 : 2;
      }),
      takeProgramDiagnostics: vi.fn(() => [
        { wireId: 999, message: 'someone else' },
        { wireId: wireIds.at(-1)!, message: "error: unknown identifier 'x'" },
      ]),
    });
    const session = await fakes.factory.createSession(
      new AbortController().signal,
    );
    await session.readiness.registerResources({
      ...REGISTER_INPUT,
      source: {
        ...EMPTY_SOURCE,
        listPrograms: () => [definition('ok'), definition('bad')],
      },
    });
    await session.readiness.prepareGeometry({
      signal: new AbortController().signal,
      remainingMs: 1_000,
    });
    const applied = await session.readiness.applySnapshot({
      selection: { rootIds: ['first', 'second'] },
      viewport: VIEWPORT,
      signal: new AbortController().signal,
      remainingMs: 1_000,
    });

    expect(applied.diagnostics).toEqual([
      programNotDrawnDiagnostic('bad', "error: unknown identifier 'x'"),
    ]);
    expect(parseProgramNotDrawn(applied.diagnostics[0]!.feature)).toEqual({
      programId: 'bad',
      reason: "error: unknown identifier 'x'",
    });
    await session.dispose();
  });

  it('names every program as not drawn on a core without a program channel', async () => {
    const fakes = setup();
    Object.assign(fakes.core, { registerProgram: undefined });
    const session = await fakes.factory.createSession(
      new AbortController().signal,
    );
    await session.readiness.registerResources({
      ...REGISTER_INPUT,
      source: {
        ...EMPTY_SOURCE,
        listPrograms: () => [
          {
            id: 'wave',
            name: 'Wave',
            role: 'fill' as const,
            source: 'half4 main(float2 p) { return half4(1); }',
            inputs: [],
          },
        ],
      },
    });
    await session.readiness.prepareGeometry({
      signal: new AbortController().signal,
      remainingMs: 1_000,
    });
    const applied = await session.readiness.applySnapshot({
      selection: { rootIds: ['first', 'second'] },
      viewport: VIEWPORT,
      signal: new AbortController().signal,
      remainingMs: 1_000,
    });
    expect(applied.diagnostics).toEqual([
      programNotDrawnDiagnostic('wave', 'this renderer cannot draw programs'),
    ]);
    await session.dispose();
  });

  it('serializes, registers all ready resources, configures the surface, then pushes one bulk', async () => {
    const decoded: DecodedCandidateResources = Object.freeze({
      acknowledgements: Object.freeze([]),
      fonts: Object.freeze([
        Object.freeze({
          id: 'font',
          contentHash: `sha256:${'b'.repeat(64)}`,
          family: 'Inter',
          weight: 600,
          style: 'italic' as const,
          isFallback: true,
          bytes: new Uint8Array([1, 2, 3]),
        }),
      ]),
      images: Object.freeze([
        Object.freeze({
          id: 'asset',
          contentHash: `sha256:${'c'.repeat(64)}`,
          width: 2,
          height: 3,
          rgba: new Uint8Array(24),
        }),
      ]),
    });
    const fakes = setup(decoded);
    const session = await fakes.factory.createSession(
      new AbortController().signal,
    );
    const resources = { ...REGISTER_INPUT, graph: graph() };
    await expect(session.readiness.registerResources(resources)).resolves.toBe(
      decoded.acknowledgements,
    );
    expect(fakes.decoder.decode).toHaveBeenCalledExactlyOnceWith(resources);
    expect(fakes.core.registerFont).toHaveBeenCalledOnce();
    expect(fakes.core.registerAssetRgba).toHaveBeenCalledOnce();
    expect(fakes.core.applyDeltas).not.toHaveBeenCalled();

    await session.readiness.prepareGeometry({
      signal: new AbortController().signal,
      remainingMs: 1_000,
    });
    const result = await session.readiness.applySnapshot({
      selection: { rootIds: ['first', 'second'] },
      viewport: VIEWPORT,
      signal: new AbortController().signal,
      remainingMs: 1_000,
    });

    expect(fakes.order).toEqual([
      'local-scene',
      'serializer',
      'resolve-font',
      'resolve-font-face',
      'register-font',
      'resolve-asset',
      'register-rgba',
      'prepare-geometry',
      'serialize',
      'resize',
      'viewport',
      'background',
      'apply',
      'intern-first',
      'geometry-11',
      'intern-second',
      'geometry-12',
    ]);
    expect(fakes.core.registerFont).toHaveBeenCalledWith(
      31,
      32,
      decoded.fonts[0]!.bytes,
      {
        weight: 600,
        italic: true,
        isFallback: true,
      },
    );
    expect(fakes.core.registerAssetRgba).toHaveBeenCalledWith(
      41,
      decoded.images[0]!.rgba,
      2,
      3,
    );
    expect(fakes.core.registerAsset).not.toHaveBeenCalled();
    expect(fakes.dependencies.createLocalScene).toHaveBeenCalledWith(
      expect.any(Object),
    );
    expect(fakes.dependencies.createSerializer).toHaveBeenCalledWith(
      (fakes.dependencies.createLocalScene as ReturnType<typeof vi.fn>).mock
        .calls[0]![0],
      fakes.localScene,
      expect.objectContaining({
        internFont: expect.any(Function),
        measureText: expect.any(Function),
      }),
      expect.objectContaining({ definitions: expect.any(Object) }),
    );
    expect(fakes.canvases[0]).toMatchObject({ width: 21, height: 7 });
    expect(fakes.resizeObserved).toEqual([[21, 7]]);
    expect(fakes.core.resizeSurface).toHaveBeenCalledWith(21, 7);
    expect(fakes.core.setViewport).toHaveBeenCalledWith(0, 0, 2, 10.25, 3.2, 1);
    expect(fakes.core.setBackground).toHaveBeenCalledWith(0, 0, 1);
    expect(fakes.core.nodeExportGeometry).toHaveBeenNthCalledWith(
      1,
      11,
      2,
      false,
    );
    expect(fakes.core.applyDeltas).toHaveBeenCalledOnce();
    expect(fakes.core.applyDeltas).toHaveBeenCalledWith(fakes.bulk);
    expect(result).toEqual({
      rootBounds: [
        { rootId: 'first', bounds: { width: 10.5, height: 4.5 } },
        { rootId: 'second', bounds: { width: 4, height: 6.5 } },
      ],
      diagnostics: [],
    });
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.rootBounds)).toBe(true);
    expect(Object.isFrozen(result.rootBounds[0])).toBe(true);
    expect(Object.isFrozen(result.rootBounds[0]!.bounds)).toBe(true);
    expect(Object.isFrozen(result.diagnostics)).toBe(true);
    expect(Object.keys(result.rootBounds[0]!.bounds)).toEqual([
      'width',
      'height',
    ]);
    expect(JSON.stringify(result)).not.toMatch(/deviceLeft|deviceTop/);
  });

  it.each([
    [
      'font registration',
      (f: ReturnType<typeof setup>) =>
        f.core.registerFont.mockImplementation(() => {
          throw new Error('font push');
        }),
      'resize',
    ],
    [
      'resize status',
      (f: ReturnType<typeof setup>) => f.core.resizeSurface.mockReturnValue(3),
      'apply',
    ],
    [
      'apply status',
      (f: ReturnType<typeof setup>) => f.core.applyDeltas.mockReturnValue(-2),
      'geometry',
    ],
    [
      'missing geometry',
      (f: ReturnType<typeof setup>) => f.geometry.set(11, null),
      'render',
    ],
  ] as const)(
    'fails terminally on %s before later work',
    async (_name, arrange, forbidden) => {
      const decoded: DecodedCandidateResources = Object.freeze({
        acknowledgements: Object.freeze([]),
        fonts: Object.freeze([
          Object.freeze({
            id: 'font',
            contentHash: 'sha256:x',
            family: 'F',
            weight: 400,
            style: 'normal',
            bytes: new Uint8Array([1]),
          }),
        ]),
        images: Object.freeze([]),
      });
      const fakes = setup(decoded);
      arrange(fakes);
      if (forbidden === 'resize') {
        await expect(readySession(fakes)).rejects.toThrow();
        expect(fakes.core.resizeSurface).not.toHaveBeenCalled();
        return;
      }
      const { session } = await readySession(fakes);
      await session.readiness.prepareGeometry({
        signal: new AbortController().signal,
        remainingMs: 1_000,
      });
      await expect(
        session.readiness.applySnapshot({
          selection: { rootIds: ['first'] },
          viewport: VIEWPORT,
          signal: new AbortController().signal,
          remainingMs: 1_000,
        }),
      ).rejects.toThrow();
      if (forbidden === 'resize')
        expect(fakes.core.resizeSurface).not.toHaveBeenCalled();
      if (forbidden === 'apply')
        expect(fakes.core.applyDeltas).not.toHaveBeenCalled();
      if (forbidden === 'geometry')
        expect(fakes.core.nodeExportGeometry).not.toHaveBeenCalled();
      if (forbidden === 'render')
        expect(fakes.core.render).not.toHaveBeenCalled();
      await expect(
        session.readiness.settleRender({
          budget: { maxFrames: 1, maxWallTimeMs: 10 },
          signal: new AbortController().signal,
        }),
      ).rejects.toThrow();
    },
  );

  it('rejects duplicate and foreign stage calls deterministically', async () => {
    const fakes = setup();
    const session = await fakes.factory.createSession(
      new AbortController().signal,
    );
    await expect(
      session.readiness.applySnapshot({
        selection: { rootIds: ['first'] },
        viewport: VIEWPORT,
        signal: new AbortController().signal,
        remainingMs: 100,
      }),
    ).rejects.toThrow('prepared candidate geometry');
    await session.readiness.registerResources(REGISTER_INPUT);
    await expect(
      session.readiness.registerResources(REGISTER_INPUT),
    ).rejects.toThrow();

    const unknown = setup();
    const ready = await readySession(unknown);
    await expect(
      ready.session.readiness.applySnapshot({
        selection: { rootIds: ['foreign'] },
        viewport: VIEWPORT,
        signal: new AbortController().signal,
        remainingMs: 100,
      }),
    ).rejects.toThrow();
    expect(unknown.core.nodeExportGeometry).not.toHaveBeenCalled();

    const duplicate = await appliedSession();
    await expect(
      duplicate.session.readiness.applySnapshot({
        selection: { rootIds: ['first'] },
        viewport: VIEWPORT,
        signal: new AbortController().signal,
        remainingMs: 100,
      }),
    ).rejects.toThrow();
  });

  it('rejects a foreign readiness receiver while both sessions remain usable', async () => {
    const first = setup();
    const second = setup();
    const firstSession = await first.factory.createSession(
      new AbortController().signal,
    );
    const secondSession = await second.factory.createSession(
      new AbortController().signal,
    );

    await expect(
      firstSession.readiness.registerResources.call(
        secondSession.readiness,
        REGISTER_INPUT,
      ),
    ).rejects.toThrow('receiver');
    await expect(
      firstSession.readiness.registerResources(REGISTER_INPUT),
    ).resolves.toEqual([]);
    await expect(
      secondSession.readiness.registerResources(REGISTER_INPUT),
    ).resolves.toEqual([]);
  });

  it('binds preparation and apply to the graph captured during registration', async () => {
    const fakes = setup();
    const session = await fakes.factory.createSession(
      new AbortController().signal,
    );
    const registered = graph();
    const foreignPrepare = graph();
    const foreignApply = graph();
    await session.readiness.registerResources({
      ...REGISTER_INPUT,
      graph: registered,
    });

    expect(() =>
      session.readiness.prepareGeometry({
        graph: foreignPrepare,
        signal: new AbortController().signal,
        remainingMs: 100,
      } as never),
    ).toThrow('foreign graph');
    expect(fakes.dependencies.prepareCandidateGeometry).not.toHaveBeenCalled();

    session.readiness.prepareGeometry({
      signal: new AbortController().signal,
      remainingMs: 100,
    });
    await expect(
      session.readiness.applySnapshot({
        graph: foreignApply,
        selection: { rootIds: ['first'] },
        viewport: VIEWPORT,
        signal: new AbortController().signal,
        remainingMs: 100,
      } as never),
    ).rejects.toThrow('foreign graph');
    expect(fakes.serializer.serializeBulk).not.toHaveBeenCalled();
  });

  it('rejects an already-aborted apply before constructing serializer state', async () => {
    const fakes = await readySession();
    await fakes.session.readiness.prepareGeometry({
      signal: new AbortController().signal,
      remainingMs: 100,
    });
    const abort = new AbortController();
    abort.abort();
    await expect(
      fakes.session.readiness.applySnapshot({
        selection: { rootIds: ['first'] },
        viewport: VIEWPORT,
        signal: abort.signal,
        remainingMs: 100,
      }),
    ).rejects.toHaveProperty('name', 'AbortError');
    expect(fakes.serializer.serializeBulk).not.toHaveBeenCalled();
  });

  it('returns exact Full evidence on first and later frames without scheduling browser work', async () => {
    const fakes = await appliedSession();
    const requestAnimationFrame = vi.spyOn(window, 'requestAnimationFrame');
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');
    fakes.setClock(100);
    fakes.core.render
      .mockImplementationOnce(() => {
        fakes.advanceClock(4);
        return 1;
      })
      .mockImplementationOnce(() => {
        fakes.advanceClock(6);
        return 0;
      });

    try {
      const evidence = await fakes.session.readiness.settleRender({
        budget: { maxFrames: 5, maxWallTimeMs: 100 },
        signal: new AbortController().signal,
      });
      expect(evidence).toEqual({ status: 'full', frames: 2, elapsedMs: 10 });
      expect(Object.isFrozen(evidence)).toBe(true);
      expect(fakes.core.render.mock.calls.map(([now]) => now)).toEqual([
        100, 104,
      ]);
      expect(fakes.core.render.mock.calls[0]![1]).toBeGreaterThan(0);
      expect(fakes.core.render.mock.calls[0]![1]).toBeLessThanOrEqual(100);
      expect(fakes.core.render.mock.calls[1]![1]).toBeGreaterThan(0);
      expect(fakes.core.render.mock.calls[1]![1]).toBeLessThanOrEqual(96);
      expect(requestAnimationFrame).not.toHaveBeenCalled();
      expect(setTimeoutSpy).not.toHaveBeenCalled();
    } finally {
      requestAnimationFrame.mockRestore();
      setTimeoutSpy.mockRestore();
    }
  });

  it('returns Full on the first frame and refuses a duplicate settle', async () => {
    const fakes = await appliedSession();
    fakes.setClock(100);
    fakes.core.render.mockImplementationOnce(() => {
      fakes.advanceClock(3);
      return 0;
    });
    await expect(
      fakes.session.readiness.settleRender({
        budget: { maxFrames: 2, maxWallTimeMs: 10 },
        signal: new AbortController().signal,
      }),
    ).resolves.toEqual({ status: 'full', frames: 1, elapsedMs: 3 });
    expect(fakes.core.render.mock.calls[0]![0]).toBe(100);
    expect(fakes.core.render.mock.calls[0]![1]).toBeGreaterThan(0);
    expect(fakes.core.render.mock.calls[0]![1]).toBeLessThanOrEqual(10);
    await expect(
      fakes.session.readiness.settleRender({
        budget: { maxFrames: 2, maxWallTimeMs: 10 },
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow();
    expect(fakes.core.render).toHaveBeenCalledOnce();
  });

  it.each([10, 11] as const)(
    'exhausts a synchronous Full frame that finishes at or past the %ims wall deadline',
    async (advance) => {
      const fakes = await appliedSession();
      fakes.setClock(100);
      fakes.core.render.mockImplementation(() => {
        fakes.advanceClock(advance);
        return 0;
      });

      await expect(
        fakes.session.readiness.settleRender({
          budget: { maxFrames: 2, maxWallTimeMs: 10 },
          signal: new AbortController().signal,
        }),
      ).resolves.toEqual({
        status: 'exhausted',
        frames: 1,
        elapsedMs: advance,
      });
      expect(fakes.core.render).toHaveBeenCalledOnce();
    },
  );

  it.each([
    ['maxFrames', { maxFrames: 2, maxWallTimeMs: 100 }, 5, 2],
    ['maxWallTimeMs', { maxFrames: 10, maxWallTimeMs: 9 }, 5, 2],
  ] as const)(
    'exhausts %s without one extra render',
    async (_name, budget, advance, count) => {
      const fakes = await appliedSession();
      fakes.setClock(100);
      fakes.core.render.mockImplementation(() => {
        fakes.advanceClock(advance);
        return 1;
      });
      const evidence = await fakes.session.readiness.settleRender({
        budget,
        signal: new AbortController().signal,
      });
      expect(evidence).toEqual({
        status: 'exhausted',
        frames: count,
        elapsedMs: 10,
      });
      expect(fakes.core.render).toHaveBeenCalledTimes(count);
      expect(fakes.core.render.mock.calls.map(([now]) => now)).toEqual([
        100, 105,
      ]);
      const upperBounds = _name === 'maxWallTimeMs' ? [9, 4] : [100, 95];
      fakes.core.render.mock.calls.forEach(([, frameBudget], index) => {
        expect(frameBudget).toBeGreaterThan(0);
        expect(frameBudget).toBeLessThanOrEqual(upperBounds[index]!);
      });
    },
  );

  it('rejects invalid render status, abort, and context loss', async () => {
    const invalid = await appliedSession();
    invalid.core.render.mockImplementation(() => {
      invalid.advanceClock(10);
      return 7;
    });
    await expect(
      invalid.session.readiness.settleRender({
        budget: { maxFrames: 2, maxWallTimeMs: 10 },
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow();

    const aborted = await appliedSession();
    const abort = new AbortController();
    abort.abort();
    await expect(
      aborted.session.readiness.settleRender({
        budget: { maxFrames: 2, maxWallTimeMs: 10 },
        signal: abort.signal,
      }),
    ).rejects.toHaveProperty('name', 'AbortError');
    expect(aborted.core.render).not.toHaveBeenCalled();

    const lost = await appliedSession();
    lost.core.isContextLost.mockReturnValue(true);
    await expect(
      lost.session.readiness.settleRender({
        budget: { maxFrames: 2, maxWallTimeMs: 10 },
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow();
    expect(lost.core.render).not.toHaveBeenCalled();
  });

  it.each(['abort', 'context-loss'] as const)(
    'lets %s triggered inside render beat a returned Full status',
    async (terminal) => {
      const fakes = await appliedSession();
      const abort = new AbortController();
      fakes.core.render.mockImplementationOnce(() => {
        if (terminal === 'abort') abort.abort();
        else fakes.core.isContextLost.mockReturnValue(true);
        return 0;
      });
      const pending = fakes.session.readiness.settleRender({
        budget: { maxFrames: 1, maxWallTimeMs: 10 },
        signal: abort.signal,
      });
      if (terminal === 'abort') {
        await expect(pending).rejects.toHaveProperty('name', 'AbortError');
      } else {
        await expect(pending).rejects.toThrow();
      }
    },
  );

  it('makes context-loss and failed-restore callbacks permanently terminal', async () => {
    const lost = await appliedSession();
    lost.callbacks[0]!.onContextLost?.();
    lost.callbacks[0]!.onContextRestored?.(true);
    await expect(
      lost.session.readiness.settleRender({
        budget: { maxFrames: 1, maxWallTimeMs: 10 },
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow();
    expect(lost.core.render).not.toHaveBeenCalled();

    const failedRestore = await appliedSession();
    failedRestore.callbacks[0]!.onContextRestored?.(false);
    await expect(
      failedRestore.session.readiness.settleRender({
        budget: { maxFrames: 1, maxWallTimeMs: 10 },
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow();
    expect(failedRestore.core.render).not.toHaveBeenCalled();
  });

  it('refuses export before Full and for foreign roots or viewport-contract mismatches', async () => {
    const applied = await appliedSession();
    const valid = {
      scale: 2,
      format: 'png' as const,
      contentsOnly: false,
      bounds: { width: 10.5, height: 4.5 },
      signal: new AbortController().signal,
    };
    await expect(
      applied.session.capture.exportChannel.exportNode('first', valid),
    ).rejects.toThrow('Full');
    expect(applied.dependencies.createExportChannel).not.toHaveBeenCalled();
    expect(applied.typedExportChannel.exportNode).not.toHaveBeenCalled();
    await applied.session.readiness.settleRender({
      budget: { maxFrames: 1, maxWallTimeMs: 10 },
      signal: new AbortController().signal,
    });

    for (const [rootId, options] of [
      ['foreign', valid],
      // A raster file keeps the viewport contract whatever its format; a PDF keeps its framing.
      ['first', { ...valid, format: 'jpg' as const, scale: 1 }],
      ['first', { format: 'pdf' as const, scale: 2, contentsOnly: true }],
      ['first', { ...valid, scale: 1 }],
      ['first', { ...valid, contentsOnly: true }],
      ['first', { ...valid, bounds: { width: 10, height: 4.5 } }],
      ['first', { ...valid, bounds: undefined }],
    ] as const) {
      await expect(
        applied.session.capture.exportChannel.exportNode(rootId, options),
      ).rejects.toThrow();
    }
    expect(applied.typedExportChannel.exportNode).not.toHaveBeenCalled();
  });

  it('forwards exact selected id, aligned bounds, and options through the existing typed channel', async () => {
    const fakes = await fullSession();
    const options = {
      scale: 2,
      format: 'png' as const,
      contentsOnly: false,
      bounds: { width: 10.5, height: 4.5 },
      limits: { maxBytes: 999, maxPixels: 888, maxMs: 77 },
      signal: new AbortController().signal,
    };
    const result = await fakes.session.capture.exportChannel.exportNode(
      'first',
      options,
    );

    expect(fakes.dependencies.createExportChannel).toHaveBeenCalledOnce();
    const [rasterExport, resolveId] = (
      fakes.dependencies.createExportChannel as ReturnType<typeof vi.fn>
    ).mock.calls[0]!;
    expect(rasterExport).toBe(fakes.core.rasterExport);
    expect(resolveId('first')).toEqual({
      id: 11,
      generation: fakes.serializer,
      nodeIdsOf: expect.any(Function),
    });
    expect(resolveId('second')).toEqual({
      id: 12,
      generation: fakes.serializer,
      nodeIdsOf: expect.any(Function),
    });
    // Wire ids are named by the generation that issued them.
    expect(resolveId('first').nodeIdsOf(new Set([11]))).toEqual(
      new Map([[11, 'first']]),
    );
    expect(fakes.serializer.nodeIdsOf).toHaveBeenCalledWith(new Set([11]));
    expect(resolveId('foreign')).toBeUndefined();
    expect(fakes.typedExportChannel.exportNode).toHaveBeenCalledWith('first', {
      ...options,
      bounds: { width: 10.5, height: 4.5 },
    });
    expect(result).toEqual(exportOk(new Uint8Array([1, 2, 3]), EMPTY_REPORT));
    if (!result.ok) throw new Error('test export unexpectedly failed');
    expect(result.bytes).not.toBe(fakes.exportedBytes.get('first'));
    expect(result.bytes.buffer).not.toBe(
      fakes.exportedBytes.get('first')!.buffer,
    );
    expect(Object.isFrozen(result)).toBe(true);
  });

  it('preserves an exact typed export failure without recording a successful fact', async () => {
    const fakes = await fullSession();
    const failure = exportError(
      { kind: 'resource-limit', limit: 'bytes', detail: 'bounded' },
      EMPTY_REPORT,
    );
    (
      fakes.typedExportChannel.exportNode as ReturnType<typeof vi.fn>
    ).mockReturnValueOnce(failure);
    const result = await fakes.session.capture.exportChannel.exportNode(
      'first',
      {
        scale: 2,
        format: 'png',
        contentsOnly: false,
        bounds: { width: 10.5, height: 4.5 },
      },
    );
    expect(result).toBe(failure);
    await expect(
      fakes.session.capture.composePng(
        [
          {
            rootId: 'first',
            pngBytes: new Uint8Array([1]),
            report: EMPTY_REPORT,
          },
          {
            rootId: 'second',
            pngBytes: new Uint8Array([2]),
            report: EMPTY_REPORT,
          },
        ],
        VIEWPORT,
        new AbortController().signal,
      ),
    ).rejects.toThrow('successful export');
    expect(fakes.composer.compose).not.toHaveBeenCalled();
  });

  it('refuses composition when a typed raster success carries a non-empty report', async () => {
    const fakes = await fullSession();
    const nonEmptyReport = createExportReportBuilder()
      .add(vectorOutcome('first'))
      .build();
    (
      fakes.typedExportChannel.exportNode as ReturnType<typeof vi.fn>
    ).mockReturnValueOnce(
      exportOk(
        new Uint8Array([1, 2, 3]),
        nonEmptyReport,
        fakes.geometry.get(11) ?? undefined,
      ),
    );
    const exports = await exportSelectedRoots(fakes);
    await expect(
      fakes.session.capture.composePng(
        exports.map((entry) => ({
          rootId: entry.rootId,
          pngBytes: new Uint8Array(entry.pngBytes),
          report: Object.freeze({
            outcomes: Object.freeze([...entry.report.outcomes]),
          }),
        })),
        VIEWPORT,
        new AbortController().signal,
      ),
    ).rejects.toThrow('export fact');
    expect(fakes.composer.compose).not.toHaveBeenCalled();
  });

  it.each(['abort', 'context-loss', 'dispose'] as const)(
    'refuses export after %s without calling the typed channel',
    async (boundary) => {
      const fakes = await fullSession();
      const abort = new AbortController();
      if (boundary === 'abort') abort.abort();
      if (boundary === 'context-loss')
        fakes.core.isContextLost.mockReturnValue(true);
      if (boundary === 'dispose') await fakes.session.dispose();
      const pending = fakes.session.capture.exportChannel.exportNode('first', {
        scale: 2,
        format: 'png',
        contentsOnly: false,
        bounds: { width: 10.5, height: 4.5 },
        signal: abort.signal,
      });
      if (boundary === 'abort') {
        await expect(pending).rejects.toHaveProperty('name', 'AbortError');
      } else {
        await expect(pending).rejects.toThrow();
      }
      expect(fakes.typedExportChannel.exportNode).not.toHaveBeenCalled();
    },
  );

  it('allows only one capture operation at a time and rechecks context after export', async () => {
    const fakes = await fullSession();
    const pending = deferred<ExportResult>();
    (
      fakes.typedExportChannel.exportNode as ReturnType<typeof vi.fn>
    ).mockReturnValueOnce(pending.promise);
    const options = {
      scale: 2,
      format: 'png' as const,
      contentsOnly: false,
      bounds: { width: 10.5, height: 4.5 },
    };
    const first = fakes.session.capture.exportChannel.exportNode(
      'first',
      options,
    );
    await expect(
      fakes.session.capture.exportChannel.exportNode('second', {
        ...options,
        bounds: { width: 4, height: 6.5 },
      }),
    ).rejects.toThrow('operation');
    fakes.core.isContextLost.mockReturnValue(true);
    pending.resolve(exportOk(new Uint8Array([1, 2, 3]), EMPTY_REPORT));
    await expect(first).rejects.toThrow('context');
  });

  it('lets abort after export starts beat a late success and records no compose fact', async () => {
    const fakes = await fullSession();
    const pending = deferred<ExportResult>();
    (
      fakes.typedExportChannel.exportNode as ReturnType<typeof vi.fn>
    ).mockReturnValueOnce(pending.promise);
    const abort = new AbortController();
    const first = fakes.session.capture.exportChannel.exportNode('first', {
      scale: 2,
      format: 'png',
      contentsOnly: false,
      bounds: { width: 10.5, height: 4.5 },
      signal: abort.signal,
    });
    abort.abort();
    pending.resolve(exportOk(new Uint8Array([1, 2, 3]), EMPTY_REPORT));
    await expect(first).rejects.toHaveProperty('name', 'AbortError');

    const second = await fakes.session.capture.exportChannel.exportNode(
      'second',
      {
        scale: 2,
        format: 'png',
        contentsOnly: false,
        bounds: { width: 4, height: 6.5 },
      },
    );
    if (!second.ok) throw new Error('test export unexpectedly failed');
    await expect(
      fakes.session.capture.composePng(
        [
          {
            rootId: 'first',
            pngBytes: new Uint8Array([1, 2, 3]),
            report: EMPTY_REPORT,
          },
          { rootId: 'second', pngBytes: second.bytes, report: second.report },
        ],
        VIEWPORT,
        new AbortController().signal,
      ),
    ).rejects.toThrow('successful export');
    expect(fakes.composer.compose).not.toHaveBeenCalled();
  });

  it('records private digest/device geometry and composes exact selected order with owned bytes', async () => {
    const fakes = await fullSession();
    const exports = await exportSelectedRoots(fakes);
    const signal = new AbortController().signal;
    const equivalentViewport = Object.freeze({
      ...VIEWPORT,
      background: Object.freeze({ ...VIEWPORT.background }),
    });
    const result = await fakes.session.capture.composePng(
      exports.map((entry) =>
        Object.freeze({
          rootId: entry.rootId,
          pngBytes: new Uint8Array(entry.pngBytes),
          report: Object.freeze({
            outcomes: Object.freeze([...entry.report.outcomes]),
          }),
        }),
      ),
      equivalentViewport,
      signal,
    );

    expect(result).toEqual({
      pngBytes: new Uint8Array([137, 80, 78, 71]),
      width: 21,
      height: 7,
      diagnostics: [],
    });
    expect(fakes.dependencies.createPngComposer).toHaveBeenCalledOnce();
    expect(fakes.composer.compose).toHaveBeenCalledOnce();
    const input = fakes.composer.compose.mock.calls[0]![0];
    expect(input.viewport).toBe(equivalentViewport);
    expect(input.signal).not.toBe(signal);
    expect(input.signal.aborted).toBe(false);
    expect(input.roots.map((entry) => entry.rootId)).toEqual([
      'first',
      'second',
    ]);
    expect(input.roots.map((entry) => entry.geometry)).toEqual([
      { deviceLeft: -3, deviceTop: 7, deviceWidth: 21, deviceHeight: 9 },
      { deviceLeft: 18, deviceTop: -5, deviceWidth: 8, deviceHeight: 13 },
    ]);
    expect(input.roots[0]!.pngBytes).toEqual(exports[0]!.pngBytes);
    expect(input.roots[0]!.pngBytes).not.toBe(exports[0]!.pngBytes);
    expect(input.roots[0]!.pngBytes.buffer).not.toBe(
      exports[0]!.pngBytes.buffer,
    );
    expect(Object.keys(fakes.session.capture)).toEqual([
      'exportChannel',
      'composePng',
      'exportSelectionPng',
    ]);
    expect(JSON.stringify(fakes.session.capture)).not.toContain(
      `sha256:${sha256Bytes(exports[0]!.pngBytes)}`,
    );
  });

  it.each([
    [
      'wrong order',
      (roots: SceneRasterizerOrderedRootExportV1[]) => roots.reverse(),
    ],
    [
      'foreign root',
      (roots: SceneRasterizerOrderedRootExportV1[]) => {
        roots[1] = { ...roots[1]!, rootId: 'foreign' };
        return roots;
      },
    ],
    [
      'missing root',
      (roots: SceneRasterizerOrderedRootExportV1[]) => roots.slice(0, 1),
    ],
    [
      'changed bytes',
      (roots: SceneRasterizerOrderedRootExportV1[]) => {
        roots[0] = { ...roots[0]!, pngBytes: new Uint8Array([9]) };
        return roots;
      },
    ],
    [
      'changed report',
      (roots: SceneRasterizerOrderedRootExportV1[]) => {
        roots[0] = {
          ...roots[0]!,
          report: createExportReportBuilder()
            .add(vectorOutcome('first'))
            .build(),
        };
        return roots;
      },
    ],
  ] as const)(
    'refuses composition with %s before allocating a compositor',
    async (_name, mutate) => {
      const fakes = await fullSession();
      const exports = [...(await exportSelectedRoots(fakes))];
      await expect(
        fakes.session.capture.composePng(
          mutate(exports),
          VIEWPORT,
          new AbortController().signal,
        ),
      ).rejects.toThrow();
      expect(fakes.composer.compose).not.toHaveBeenCalled();
    },
  );

  it('blocks export and duplicate composition while the composer is pending', async () => {
    const fakes = await fullSession();
    const exports = await exportSelectedRoots(fakes);
    const pending = deferred<{
      pngBytes: Uint8Array;
      width: number;
      height: number;
      diagnostics: readonly [];
    }>();
    fakes.composer.compose.mockReturnValueOnce(pending.promise);
    const first = fakes.session.capture.composePng(
      exports,
      VIEWPORT,
      new AbortController().signal,
    );
    await expect(
      fakes.session.capture.composePng(
        exports,
        VIEWPORT,
        new AbortController().signal,
      ),
    ).rejects.toThrow('operation');
    await expect(
      fakes.session.capture.exportChannel.exportNode('first', {
        scale: 2,
        format: 'png',
        contentsOnly: false,
        bounds: { width: 10.5, height: 4.5 },
      }),
    ).rejects.toThrow('operation');
    expect(fakes.composer.compose).toHaveBeenCalledOnce();
    expect(fakes.typedExportChannel.exportNode).toHaveBeenCalledTimes(2);
    pending.resolve({
      pngBytes: new Uint8Array([137, 80, 78, 71]),
      width: 21,
      height: 7,
      diagnostics: Object.freeze([]),
    });
    await expect(first).resolves.toMatchObject({ width: 21, height: 7 });
  });

  it('refuses mismatched compose viewport, abort, context loss, foreign receiver, and post-dispose', async () => {
    const viewportMismatch = await fullSession();
    const viewportExports = await exportSelectedRoots(viewportMismatch);
    await expect(
      viewportMismatch.session.capture.composePng(
        viewportExports,
        { ...VIEWPORT, width: VIEWPORT.width + 1 },
        new AbortController().signal,
      ),
    ).rejects.toThrow('viewport');

    const aborted = await fullSession();
    const abortedExports = await exportSelectedRoots(aborted);
    const abort = new AbortController();
    abort.abort();
    await expect(
      aborted.session.capture.composePng(
        abortedExports,
        VIEWPORT,
        abort.signal,
      ),
    ).rejects.toHaveProperty('name', 'AbortError');

    const lost = await fullSession();
    const lostExports = await exportSelectedRoots(lost);
    lost.core.isContextLost.mockReturnValue(true);
    await expect(
      lost.session.capture.composePng(
        lostExports,
        VIEWPORT,
        new AbortController().signal,
      ),
    ).rejects.toThrow('context');

    const foreign = await fullSession();
    const foreignExports = await exportSelectedRoots(foreign);
    await expect(
      foreign.session.capture.composePng.call(
        {} as never,
        foreignExports,
        VIEWPORT,
        new AbortController().signal,
      ),
    ).rejects.toThrow('receiver');

    const disposed = await fullSession();
    const disposedExports = await exportSelectedRoots(disposed);
    await disposed.session.dispose();
    await expect(
      disposed.session.capture.composePng(
        disposedExports,
        VIEWPORT,
        new AbortController().signal,
      ),
    ).rejects.toThrow('disposed');
  });
});

it('composes using final export-owned framing rather than pre-render geometry', async () => {
  const fakes = await fullSession();
  const finalGeometry = {
    deviceLeft: -7,
    deviceTop: -9,
    deviceWidth: 23,
    deviceHeight: 11,
  };
  vi.mocked(fakes.typedExportChannel.exportNode).mockReturnValueOnce(
    exportOk(new Uint8Array([1, 2, 3]), EMPTY_REPORT, finalGeometry),
  );
  const roots = await exportSelectedRoots(fakes);
  await fakes.session.capture.composePng(
    roots,
    VIEWPORT,
    new AbortController().signal,
  );
  expect(fakes.composer.compose).toHaveBeenCalledWith(
    expect.objectContaining({
      roots: expect.arrayContaining([
        expect.objectContaining({ rootId: 'first', geometry: finalGeometry }),
      ]),
    }),
  );
  await fakes.session.dispose();
});

it('rejects a node export that lost its final framing', async () => {
  const fakes = await fullSession();
  vi.mocked(fakes.typedExportChannel.exportNode).mockReturnValueOnce(
    exportOk(new Uint8Array([1, 2, 3]), EMPTY_REPORT),
  );
  await expect(exportSelectedRoots(fakes)).rejects.toThrow(
    'missing final artifact geometry',
  );
  await fakes.session.dispose();
});

it('captures selected roots together and composes exactly one union bitmap', async () => {
  const fakes = await fullSession();
  const result = await fakes.session.capture.exportSelectionPng!(
    VIEWPORT,
    new AbortController().signal,
    1_000,
  );
  expect(result).toMatchObject({ width: 21, height: 7 });
  expect(fakes.typedExportChannel.exportSelection).toHaveBeenCalledWith(
    ['first', 'second'],
    expect.objectContaining({
      format: 'png',
      scale: VIEWPORT.scale,
      contentsOnly: VIEWPORT.contentsOnly,
      bounds: { width: VIEWPORT.width, height: VIEWPORT.height },
    }),
  );
  expect(fakes.typedExportChannel.exportNode).not.toHaveBeenCalled();
  expect(fakes.composer.compose).toHaveBeenCalledWith(
    expect.objectContaining({
      roots: [
        {
          rootId: 'selection',
          pngBytes: new Uint8Array([7, 8, 9]),
          geometry: {
            deviceLeft: -3,
            deviceTop: -5,
            deviceWidth: 29,
            deviceHeight: 21,
          },
        },
      ],
    }),
  );
  await expect(
    fakes.session.capture.exportSelectionPng!(
      VIEWPORT,
      new AbortController().signal,
      1_000,
    ),
  ).rejects.toThrow('once');
  await fakes.session.dispose();
});

it('carries painter warnings with the captured PNG without calling them missing programs', async () => {
  const fakes = setup();
  const wave = {
    id: 'wave',
    name: 'Wave',
    role: 'fill' as const,
    source: 'half4 main(float2 p) { return half4(1); }',
    inputs: [],
  };
  const takeProgramDiagnostics = vi.fn(() => [
    { wireId: 1, message: 'content baked at a lower density' },
  ]);
  Object.assign(fakes.core, {
    registerProgram: () => 0,
    takeProgramDiagnostics,
  });
  const session = await fakes.factory.createSession(
    new AbortController().signal,
  );
  await session.readiness.registerResources({
    ...REGISTER_INPUT,
    source: { ...EMPTY_SOURCE, listPrograms: () => [wave] },
  });
  await session.readiness.prepareGeometry({
    signal: new AbortController().signal,
    remainingMs: 1_000,
  });
  await session.readiness.applySnapshot({
    selection: { rootIds: ['first'] },
    viewport: VIEWPORT,
    signal: new AbortController().signal,
    remainingMs: 1_000,
  });
  await session.readiness.settleRender({
    budget: { maxFrames: 4, maxWallTimeMs: 100 },
    signal: new AbortController().signal,
  });
  const captured = await session.capture.exportSelectionPng!(
    VIEWPORT,
    new AbortController().signal,
    1_000,
  );
  expect(captured.diagnostics).toContainEqual({
    kind: 'lossy-rendering',
    feature:
      'program-render:' +
      JSON.stringify({
        programId: 'wave',
        reason: 'content baked at a lower density',
      }),
    nodeId: null,
  });
  expect(
    captured.diagnostics.some((entry) => parseProgramNotDrawn(entry.feature)),
  ).toBe(false);
  await session.dispose();
});

it('places two Slice crop images at their prepared world anchors rather than both local origins', async () => {
  const fakes = setup();
  fakes.geometry.set(11, {
    deviceLeft: 0,
    deviceTop: 0,
    deviceWidth: 21,
    deviceHeight: 9,
  });
  fakes.geometry.set(12, {
    deviceLeft: 0,
    deviceTop: 0,
    deviceWidth: 21,
    deviceHeight: 9,
  });
  const scene = createStandaloneSceneGraph();
  for (const [id, y] of [
    ['first', 0],
    ['second', 10],
  ] as const) {
    const node = createTestNode('slice', {
      transform: { x: 0, y, width: 10, height: 5 },
    });
    node.id = id;
    scene.addNode(node);
  }
  const session = await fakes.factory.createSession(
    new AbortController().signal,
  );
  await session.readiness.registerResources({
    ...REGISTER_INPUT,
    graph: scene,
  });
  await session.readiness.prepareGeometry({
    signal: new AbortController().signal,
    remainingMs: 1_000,
  });
  const applied = await session.readiness.applySnapshot({
    selection: { rootIds: ['first', 'second'] },
    viewport: VIEWPORT,
    signal: new AbortController().signal,
    remainingMs: 1_000,
  });
  await session.readiness.settleRender({
    budget: { maxFrames: 4, maxWallTimeMs: 100 },
    signal: new AbortController().signal,
  });
  const exports = [];
  for (const [index, rootId] of ['first', 'second'].entries()) {
    const result = await session.capture.exportChannel.exportNode(rootId, {
      format: 'png',
      scale: VIEWPORT.scale,
      contentsOnly: VIEWPORT.contentsOnly,
      bounds: applied.rootBounds[index]!.bounds,
    });
    if (!result.ok) throw new Error('Expected successful crop export');
    exports.push({ rootId, pngBytes: result.bytes, report: result.report });
  }
  await session.capture.composePng(
    exports,
    VIEWPORT,
    new AbortController().signal,
  );
  const composed = fakes.composer.compose.mock.calls[0]![0];
  expect(composed.roots.map((root) => root.geometry.deviceTop)).toEqual([
    0, 20,
  ]);
  await session.dispose();
  scene.destroy();
});

describe('detached render-core host compile check', () => {
  const definition = (id: string) => ({
    id,
    name: id,
    role: 'fill' as const,
    source: 'half4 main(float2 p) { return half4(1); }',
    inputs: [],
  });

  it('compiles in a core of its own, answers each refusal with its reason, and tears the core down', async () => {
    const fakes = setup();
    const wireIds: number[] = [];
    Object.assign(fakes.core, {
      registerProgram: vi.fn((bytes: Uint8Array) => {
        wireIds.push(
          new DataView(bytes.buffer, bytes.byteOffset).getUint32(0, true),
        );
        return wireIds.length === 2 ? 2 : 0;
      }),
      takeProgramDiagnostics: vi.fn(() =>
        wireIds.length === 2
          ? [
              {
                wireId: wireIds[1]!,
                message: "compile error: error: 2: unknown identifier 'oops'",
              },
            ]
          : [],
      ),
    });
    const programs = createScenePrograms([definition('ok'), definition('bad')]);
    const refused = await fakes.factory.compilePrograms!(
      programs.registrations,
      new AbortController().signal,
    );
    programs.dispose();
    expect(refused).toEqual([
      {
        programId: 'bad',
        reason: "compile error: error: 2: unknown identifier 'oops'",
      },
    ]);
    expect(fakes.core.teardown).toHaveBeenCalledTimes(1);
    expect(fakes.canvases).toHaveLength(1);
    expect([fakes.canvases[0]!.width, fakes.canvases[0]!.height]).toEqual([
      0, 0,
    ]);
  });

  it('rejects, rather than passing, on a core without a program channel', async () => {
    const fakes = setup();
    Object.assign(fakes.core, { registerProgram: undefined });
    const programs = createScenePrograms([definition('ok')]);
    await expect(
      fakes.factory.compilePrograms!(
        programs.registrations,
        new AbortController().signal,
      ),
    ).rejects.toThrow('cannot compile programs');
    programs.dispose();
    expect(fakes.core.teardown).toHaveBeenCalledTimes(1);
  });

  it('rejects an aborted check without loading a core', async () => {
    const fakes = setup();
    const controller = new AbortController();
    controller.abort();
    await expect(
      fakes.factory.compilePrograms!([], controller.signal),
    ).rejects.toThrow();
    expect(fakes.dependencies.loadCore).not.toHaveBeenCalled();
  });
});

it.each([
  ['a root without a size', null],
  [
    'a root that paints far outside its window',
    { deviceLeft: 0, deviceTop: 0, deviceWidth: 20_000, deviceHeight: 20 },
  ],
])('exports a fitted preview by its window alone: %s', async (_, geometry) => {
  const fakes = setup();
  fakes.geometry.set(11, geometry);
  const { session } = await readySession(fakes);
  try {
    const signal = new AbortController().signal;
    const viewport = { ...VIEWPORT, contentsOnly: false };
    await session.readiness.prepareGeometry({ signal, remainingMs: 1000 });
    const applied = await session.readiness.applySnapshot({
      selection: { rootIds: ['first'] },
      viewport,
      signal,
      remainingMs: 1000,
      fittedSelection: true,
    });
    expect(applied.rootBounds).toEqual([
      {
        rootId: 'first',
        bounds: { width: viewport.width, height: viewport.height },
      },
    ]);
    await session.readiness.settleRender({
      budget: { maxFrames: 4, maxWallTimeMs: 100 },
      signal,
    });
    const result = await session.capture.exportSelectionPng!(
      viewport,
      signal,
      1000,
    );
    expect(result.width).toBeGreaterThan(0);
    expect(fakes.composer.compose).toHaveBeenCalledOnce();
  } finally {
    await session.dispose();
  }
});
