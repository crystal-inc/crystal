import { installDevTrace } from '@repo/shared';
import wireFixture from '../../../fixtures/detached-renderer-wire-v2.json';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { createInstanceNode } from '@repo/engine/nodes';
import { componentLayerId } from '@repo/engine/scene';
import {
  decodeNativeSceneSnapshot,
  encodeNativeSceneSnapshot,
} from '@repo/engine/serialization';
import {
  DecodedPoolV2,
  applyDeltaV2ToPool,
} from '../../../../../packages/renderer/__tests__/render-core/delta/_deltaDecodeV2';
import type { SceneGraph } from '@repo/engine/scene';
import { createExportReportBuilder, vectorOutcome } from '@repo/engine/export';
import {
  type FrozenSceneResourceSourceV1,
  type SceneRasterizerRegisterResourcesInputV1,
  type SceneRasterizerViewportV1,
} from '@repo/renderer';
import type {
  DecodedCandidateResources,
  DetachedPngComposer,
} from '@repo/renderer/render-core/browserCandidateRuntime';
import { describe, expect, it, vi } from 'vitest';
import {
  createScenePrograms,
  parseProgramNotDrawn,
  programNotDrawnDiagnostic,
  type ScenePrograms,
} from '@repo/renderer/render-core/channels/scenePrograms';
import {
  createDetachedRenderCoreHostNative,
  createDetachedRenderCoreExportChannel,
  type DetachedRenderCoreHostNativeDependencies,
} from '../../../src/host/detached-renderer/createDetachedRenderCoreHost.native';
import {
  buildBackgroundRequest,
  buildCreateSessionRequest,
  buildExportRequest,
  buildGeometryRequest,
  buildResizeSurfaceRequest,
  buildSessionRequest,
  buildViewportRequest,
  buildWaitRequest,
  DETACHED_RENDERER_COMMANDS,
} from '../../../src/host/detached-renderer/detachedRendererWire';

const identity = Object.freeze({
  rendererId: 'render-core',
  buildId: `sha256:${'a'.repeat(64)}`,
  backend: 'metal-offscreen',
  colorProfile: 'srgb',
});

const WAVE = Object.freeze({
  id: 'wave',
  name: 'Wave',
  role: 'fill' as const,
  source: 'half4 main(float2 p) { return half4(1); }',
  inputs: [],
});

const EMPTY_SOURCE = Object.freeze({
  kind: 'frozen',
  getFont: () => undefined,
  getFontById: () => undefined,
  getImage: () => undefined,
  listFonts: () => [],
  listImages: () => [],
  listPrograms: () => [],
}) as FrozenSceneResourceSourceV1;

const VIEWPORT: SceneRasterizerViewportV1 = Object.freeze({
  width: 10,
  height: 5,
  scale: 2,
  contentsOnly: true,
  background: Object.freeze({ kind: 'transparent' }),
  maxOutputBytes: 1_000_000,
});

const EMPTY_DECODED: DecodedCandidateResources = Object.freeze({
  acknowledgements: Object.freeze([]),
  fonts: Object.freeze([]),
  images: Object.freeze([]),
});

const WITH_RESOURCES = Object.freeze({
  acknowledgements: Object.freeze([
    Object.freeze({
      status: 'ready' as const,
      kind: 'font' as const,
      id: 'font-a',
      contentHash: `sha256:${'1'.repeat(64)}`,
      byteLength: 3,
    }),
    Object.freeze({
      status: 'ready' as const,
      kind: 'image' as const,
      id: 'image-a',
      contentHash: `sha256:${'2'.repeat(64)}`,
      byteLength: 4,
    }),
  ]),
  fonts: Object.freeze([
    Object.freeze({
      id: 'font-a',
      contentHash: `sha256:${'1'.repeat(64)}`,
      family: 'Candidate',
      weight: 400,
      style: 'normal' as const,
      subsetTag: 'latin-ext',
      isFallback: true,
      bytes: new Uint8Array([1, 2, 3]),
    }),
  ]),
  images: Object.freeze([
    Object.freeze({
      id: 'image-a',
      contentHash: `sha256:${'2'.repeat(64)}`,
      width: 1,
      height: 1,
      rgba: new Uint8Array([10, 20, 30, 255]),
    }),
  ]),
}) satisfies DecodedCandidateResources;

function graph(): SceneGraph {
  return { getNode: () => undefined } as SceneGraph;
}

function registerInput(
  signal = new AbortController().signal,
): SceneRasterizerRegisterResourcesInputV1 {
  return {
    graph: graph(),
    requiredResources: [],
    source: EMPTY_SOURCE,
    signal,
    remainingMs: 1_000,
  };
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

interface SetupOptions {
  readonly realSerializer?: boolean;
  readonly decoded?: DecodedCandidateResources;
  readonly composerError?: Error;
  readonly composerUndefined?: boolean;
  readonly decoderDisposeError?: Error;
  readonly invoke?: (
    command: string,
    args: unknown,
    fallback: () => Promise<unknown>,
  ) => Promise<unknown>;
}

function framedExport(
  bytes: Uint8Array,
  geometry = [0, 0, 20, 10],
): Uint8Array {
  const framed = new Uint8Array(16 + bytes.length);
  const view = new DataView(framed.buffer);
  geometry.forEach((value, index) => view.setInt32(index * 4, value, true));
  framed.set(bytes, 16);
  return framed;
}

function setup(options: SetupOptions = {}) {
  const calls: Array<readonly [string, unknown]> = [];
  const decoders: Array<{
    decode: ReturnType<typeof vi.fn>;
    dispose: ReturnType<typeof vi.fn>;
  }> = [];
  const serializers: Array<{
    serializeBulk: ReturnType<typeof vi.fn>;
    resolveFontId: ReturnType<typeof vi.fn>;
    resolveFontFaceId: ReturnType<typeof vi.fn>;
    resolveAssetId: ReturnType<typeof vi.fn>;
    internedId: ReturnType<typeof vi.fn>;
    dispose: ReturnType<typeof vi.fn>;
  }> = [];
  const measurementCores: Array<{
    registerFont: ReturnType<typeof vi.fn>;
    textLayoutMetrics: ReturnType<typeof vi.fn>;
    whenReady: ReturnType<typeof vi.fn>;
    teardown: ReturnType<typeof vi.fn>;
  }> = [];
  const scenePrograms: Array<
    ScenePrograms & { readonly dispose: ReturnType<typeof vi.fn> }
  > = [];
  const composer = {
    compose: vi.fn<DetachedPngComposer['compose']>(async () =>
      Object.freeze({
        pngBytes: new Uint8Array([137, 80, 78, 71]),
        width: 20,
        height: 10,
        diagnostics: Object.freeze([]),
      }),
    ),
  };
  let nextSession = 1;
  const fallback = async (command: string): Promise<unknown> => {
    switch (command) {
      case DETACHED_RENDERER_COMMANDS.createSession:
        return { sessionId: String(nextSession++), renderer: identity };
      case DETACHED_RENDERER_COMMANDS.destroySession:
        return { destroyed: true };
      case DETACHED_RENDERER_COMMANDS.registerProgram:
        return { status: 'registered', reason: null };
      case DETACHED_RENDERER_COMMANDS.registerFont:
      case DETACHED_RENDERER_COMMANDS.registerAssetRgba:
      case DETACHED_RENDERER_COMMANDS.sealResources:
      case DETACHED_RENDERER_COMMANDS.resizeSurface:
      case DETACHED_RENDERER_COMMANDS.setViewport:
      case DETACHED_RENDERER_COMMANDS.setBackground:
        return undefined;
      case DETACHED_RENDERER_COMMANDS.applyDeltas:
        return 0;
      case DETACHED_RENDERER_COMMANDS.nodeExportGeometry:
        return {
          deviceLeft: 0,
          deviceTop: 0,
          deviceWidth: 20,
          deviceHeight: 10,
        };
      case DETACHED_RENDERER_COMMANDS.waitUntilFull:
        return { status: 'full', frames: 1, elapsedMs: 0.5 };
      case DETACHED_RENDERER_COMMANDS.exportNode:
      case DETACHED_RENDERER_COMMANDS.exportSelection:
        return framedExport(new Uint8Array([1, 2, 3, 4]));
      default:
        throw new Error(`unexpected ${command}`);
    }
  };
  const invoke = vi.fn(async (command: string, args?: unknown) => {
    calls.push([command, args]);
    const runFallback = () => fallback(command);
    return options.invoke
      ? options.invoke(command, args, runFallback)
      : runFallback();
  });
  const dependencies: Partial<DetachedRenderCoreHostNativeDependencies> = {
    invoke,
    createResourceDecoder: () => {
      const decoder = {
        decode: vi.fn(async () => options.decoded ?? EMPTY_DECODED),
        dispose: vi.fn(() => {
          if (options.decoderDisposeError) throw options.decoderDisposeError;
        }),
      };
      decoders.push(decoder);
      return decoder;
    },
    createLocalScene: vi.fn(() => Object.freeze({ kind: 'local-scene' })),
    createSerializer: vi.fn(() => {
      const serializer = {
        serializeBulk: vi.fn(() => new Uint8Array([71, 76, 90, 68]).buffer),
        resolveFontId: vi.fn(() => 31),
        resolveFontFaceId: vi.fn(() => 32),
        resolveAssetId: vi.fn(() => 41),
        internedId: vi.fn((id: string) =>
          id === 'first' ? 11 : id === 'second' ? 12 : undefined,
        ),
        dispose: vi.fn(),
      };
      serializers.push(serializer);
      return serializer;
    }),
    createExportChannel: createDetachedRenderCoreExportChannel,
    createScenePrograms: vi.fn((definitions) => {
      const programs = createScenePrograms(definitions);
      const owned = { ...programs, dispose: vi.fn(() => programs.dispose()) };
      scenePrograms.push(owned);
      return owned;
    }),
    createPngComposer: () => {
      if (options.composerError) throw options.composerError;
      if (options.composerUndefined)
        return undefined as unknown as DetachedPngComposer;
      return composer;
    },
    createTextMeasurementCore: () => {
      const core = {
        registerFont: vi.fn(),
        textLayoutMetrics: vi.fn(() => null),
        whenReady: vi.fn(async () => undefined),
        teardown: vi.fn(),
      };
      measurementCores.push(core);
      return core;
    },
    prepareCandidateGeometry: vi.fn(() => ({ ok: true as const })),
    now: () => 0,
  };
  const { createLocalScene, createSerializer, ...otherDependencies } =
    dependencies;
  return {
    dependencies,
    factory: createDetachedRenderCoreHostNative(
      options.realSerializer
        ? otherDependencies
        : { ...otherDependencies, createLocalScene, createSerializer },
    ),
    invoke,
    calls,
    decoders,
    serializers,
    measurementCores,
    scenePrograms,
    composer,
  };
}

async function readySession(fakes = setup()) {
  const session = await fakes.factory.createSession(
    new AbortController().signal,
  );
  const scene = graph();
  await session.readiness.registerResources({
    ...registerInput(),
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
    selection: { rootIds: ['first'] },
    viewport: VIEWPORT,
    signal: new AbortController().signal,
    remainingMs: 1_000,
  });
  return ready;
}

async function fullSession(fakes = setup()) {
  const applied = await appliedSession(fakes);
  await applied.session.readiness.settleRender({
    budget: { maxFrames: 4, maxWallTimeMs: 100 },
    signal: new AbortController().signal,
  });
  return applied;
}

describe('createDetachedRenderCoreHostNative', () => {
  it('owns a fresh measurement core for every candidate session', async () => {
    const fakes = setup();
    const first = await fakes.factory.createSession(
      new AbortController().signal,
    );
    const second = await fakes.factory.createSession(
      new AbortController().signal,
    );

    expect(fakes.measurementCores).toHaveLength(2);
    expect(fakes.measurementCores[0]).not.toBe(fakes.measurementCores[1]);
    await first.dispose();
    expect(fakes.measurementCores[0]!.teardown).toHaveBeenCalledOnce();
    expect(fakes.measurementCores[1]!.teardown).not.toHaveBeenCalled();
    await second.dispose();
    expect(fakes.measurementCores[1]!.teardown).toHaveBeenCalledOnce();
  });

  it('disposes a constructed decoder and destroys the native session when composer construction fails', async () => {
    const composerError = new Error('composer construction failed');
    const fakes = setup({
      composerError,
      decoderDisposeError: new Error('decoder cleanup failed'),
    });

    await expect(
      fakes.factory.createSession(new AbortController().signal),
    ).rejects.toBe(composerError);

    expect(fakes.decoders).toHaveLength(1);
    expect(fakes.decoders[0]?.dispose).toHaveBeenCalledOnce();
    expect(fakes.calls).toContainEqual([
      DETACHED_RENDERER_COMMANDS.destroySession,
      { sessionId: '1' },
    ]);
  });

  it('disposes a constructed decoder exactly once when the composer returns undefined at runtime', async () => {
    const fakes = setup({
      composerUndefined: true,
      decoderDisposeError: new Error('decoder cleanup failed'),
      invoke: async (command, _args, fallback) => {
        if (command === DETACHED_RENDERER_COMMANDS.destroySession) {
          throw new Error('native destroy failed');
        }
        return fallback();
      },
    });

    await expect(
      fakes.factory.createSession(new AbortController().signal),
    ).rejects.toThrow('Detached native session owners are unavailable.');

    expect(fakes.decoders).toHaveLength(1);
    expect(fakes.decoders[0]?.dispose).toHaveBeenCalledOnce();
    expect(fakes.calls).toContainEqual([
      DETACHED_RENDERER_COMMANDS.destroySession,
      { sessionId: '1' },
    ]);
  });

  it('validates and freezes response-owned identity and destroys exactly once', async () => {
    const fakes = setup();
    const session = await fakes.factory.createSession(
      new AbortController().signal,
    );

    expect(session.renderer).toEqual(identity);
    expect(Object.isFrozen(session.renderer)).toBe(true);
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
    await session.dispose();
    await session.dispose();
    expect(
      fakes.calls.filter(
        ([command]) => command === DETACHED_RENDERER_COMMANDS.destroySession,
      ),
    ).toEqual([
      [DETACHED_RENDERER_COMMANDS.destroySession, { sessionId: '1' }],
    ]);
  });

  it('rejects malformed identity fields and destroys the response-owned session', async () => {
    const fakes = setup({
      invoke: async (command, _args, fallback) =>
        command === DETACHED_RENDERER_COMMANDS.createSession
          ? { sessionId: '1', renderer: { ...identity, extra: true } }
          : fallback(),
    });
    await expect(
      fakes.factory.createSession(new AbortController().signal),
    ).rejects.toThrow('identity');
    expect(fakes.invoke).toHaveBeenCalledWith(
      DETACHED_RENDERER_COMMANDS.destroySession,
      { sessionId: '1' },
    );
  });

  it('awaits font and RGBA acknowledgements before one seal and preserves exact apply order', async () => {
    const font = deferred<unknown>();
    const image = deferred<unknown>();
    const fakes = setup({
      decoded: WITH_RESOURCES,
      invoke: async (command, _args, fallback) => {
        if (command === DETACHED_RENDERER_COMMANDS.registerFont)
          return font.promise;
        if (command === DETACHED_RENDERER_COMMANDS.registerAssetRgba)
          return image.promise;
        return fallback();
      },
    });
    const session = await fakes.factory.createSession(
      new AbortController().signal,
    );
    const scene = graph();
    const registering = session.readiness.registerResources({
      ...registerInput(),
      graph: scene,
    });
    await vi.waitFor(() =>
      expect(fakes.invoke).toHaveBeenCalledWith(
        DETACHED_RENDERER_COMMANDS.registerFont,
        expect.any(Uint8Array),
      ),
    );
    expect(
      fakes.calls.some(
        ([command]) => command === DETACHED_RENDERER_COMMANDS.registerAssetRgba,
      ),
    ).toBe(false);
    expect(
      fakes.calls.some(
        ([command]) => command === DETACHED_RENDERER_COMMANDS.sealResources,
      ),
    ).toBe(false);
    font.resolve(undefined);
    await vi.waitFor(() =>
      expect(fakes.invoke).toHaveBeenCalledWith(
        DETACHED_RENDERER_COMMANDS.registerAssetRgba,
        expect.any(Uint8Array),
      ),
    );
    expect(
      fakes.calls.some(
        ([command]) => command === DETACHED_RENDERER_COMMANDS.sealResources,
      ),
    ).toBe(false);
    image.resolve(undefined);
    await registering;
    expect(fakes.measurementCores[0]!.registerFont).toHaveBeenCalledWith(
      31,
      32,
      WITH_RESOURCES.fonts[0]!.bytes,
      { weight: 400, italic: false, isFallback: true },
    );
    expect(fakes.serializers[0]!.resolveFontFaceId).toHaveBeenCalledWith(
      'Candidate',
      400,
      false,
      'latin-ext',
    );
    const metalFontPayload = fakes.calls.find(
      ([command]) => command === DETACHED_RENDERER_COMMANDS.registerFont,
    )![1] as Uint8Array;
    const metalFontView = new DataView(metalFontPayload.buffer);
    expect(metalFontView.getUint32(8, true)).toBe(31);
    expect(metalFontView.getUint32(12, true)).toBe(32);
    expect(metalFontView.getUint32(24, true)).toBe(1);
    expect(metalFontPayload.slice(28)).toEqual(WITH_RESOURCES.fonts[0]!.bytes);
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
    expect(
      fakes.calls
        .map(([command]) => command)
        .filter(
          (command) => command !== DETACHED_RENDERER_COMMANDS.createSession,
        ),
    ).toEqual([
      DETACHED_RENDERER_COMMANDS.registerFont,
      DETACHED_RENDERER_COMMANDS.registerAssetRgba,
      DETACHED_RENDERER_COMMANDS.sealResources,
      DETACHED_RENDERER_COMMANDS.resizeSurface,
      DETACHED_RENDERER_COMMANDS.setViewport,
      DETACHED_RENDERER_COMMANDS.setBackground,
      DETACHED_RENDERER_COMMANDS.applyDeltas,
      DETACHED_RENDERER_COMMANDS.nodeExportGeometry,
    ]);
  });

  it('registers the scene program definitions after images and before the seal', async () => {
    const wave = {
      id: 'wave',
      name: 'Wave',
      role: 'fill' as const,
      source: 'half4 main(float2 p) { return half4(1); }',
      inputs: [],
    };
    const fakes = setup({ decoded: WITH_RESOURCES });
    const session = await fakes.factory.createSession(
      new AbortController().signal,
    );
    await session.readiness.registerResources({
      ...registerInput(),
      graph: graph(),
      source: { ...EMPTY_SOURCE, listPrograms: () => [wave] },
    });

    const commands = fakes.calls
      .map(([command]) => command)
      .filter(
        (command) => command !== DETACHED_RENDERER_COMMANDS.createSession,
      );
    expect(commands).toEqual([
      DETACHED_RENDERER_COMMANDS.registerFont,
      DETACHED_RENDERER_COMMANDS.registerAssetRgba,
      DETACHED_RENDERER_COMMANDS.registerProgram,
      DETACHED_RENDERER_COMMANDS.sealResources,
    ]);
    const payload = fakes.calls.find(
      ([command]) => command === DETACHED_RENDERER_COMMANDS.registerProgram,
    )![1] as Uint8Array;
    const view = new DataView(payload.buffer, payload.byteOffset);
    expect(view.getBigUint64(0, true)).toBe(1n);
    // The serializer encodes usages against the same definitions and numbers.
    const programs = vi.mocked(fakes.dependencies.createSerializer!).mock
      .calls[0]![3];
    expect(programs.definitions.get('wave')).toEqual(wave);
    expect(view.getUint32(8, true)).toBe(programs.ids!.existingIdFor('wave'));
    await session.dispose();
  });

  it('reports a program render-core refused on the snapshot result', async () => {
    const fakes = setup({
      invoke: async (command, _args, fallback) =>
        command === DETACHED_RENDERER_COMMANDS.registerProgram
          ? { status: 'refused', reason: "error: unknown identifier 'x'" }
          : fallback(),
    });
    const session = await fakes.factory.createSession(
      new AbortController().signal,
    );
    await session.readiness.registerResources({
      ...registerInput(),
      source: { ...EMPTY_SOURCE, listPrograms: () => [WAVE] },
    });
    await session.readiness.prepareGeometry({
      signal: new AbortController().signal,
      remainingMs: 1_000,
    });
    const applied = await session.readiness.applySnapshot({
      selection: { rootIds: ['first'] },
      viewport: VIEWPORT,
      signal: new AbortController().signal,
      remainingMs: 1_000,
    });

    expect(applied.diagnostics).toEqual([
      programNotDrawnDiagnostic('wave', "error: unknown identifier 'x'"),
    ]);
    expect(parseProgramNotDrawn(applied.diagnostics[0]!.feature)).toEqual({
      programId: 'wave',
      reason: "error: unknown identifier 'x'",
    });
    await session.dispose();
  });

  it('fails registerResources cleanly when program registration is rejected', async () => {
    const fakes = setup({
      invoke: async (command, _args, fallback) => {
        if (command === DETACHED_RENDERER_COMMANDS.registerProgram) {
          throw new Error('detached-renderer: host-dead');
        }
        return fallback();
      },
    });
    const session = await fakes.factory.createSession(
      new AbortController().signal,
    );
    await expect(
      session.readiness.registerResources({
        ...registerInput(),
        source: { ...EMPTY_SOURCE, listPrograms: () => [WAVE] },
      }),
    ).rejects.toThrow('detached-renderer: host-dead');

    expect(fakes.scenePrograms).toHaveLength(1);
    expect(fakes.scenePrograms[0]!.dispose).toHaveBeenCalledOnce();
    expect(fakes.calls).toContainEqual([
      DETACHED_RENDERER_COMMANDS.destroySession,
      { sessionId: '1' },
    ]);
    expect(
      fakes.calls.some(
        ([command]) => command === DETACHED_RENDERER_COMMANDS.sealResources,
      ),
    ).toBe(false);
    await session.dispose();
    expect(fakes.scenePrograms[0]!.dispose).toHaveBeenCalledOnce();
  });

  it('refuses a second registerResources without building programs again', async () => {
    const ready = await readySession();
    await expect(
      ready.session.readiness.registerResources({
        ...registerInput(),
        source: { ...EMPTY_SOURCE, listPrograms: () => [WAVE] },
      }),
    ).rejects.toThrow('registerResources is only legal once');
    expect(ready.scenePrograms).toHaveLength(1);
    expect(ready.scenePrograms[0]!.dispose).not.toHaveBeenCalled();
    await ready.session.dispose();
    expect(ready.scenePrograms[0]!.dispose).toHaveBeenCalledOnce();
  });

  it('seals exactly once for a zero-resource scene before resize and BULK', async () => {
    const applied = await appliedSession();
    const commands = applied.calls.map(([command]) => command);
    expect(
      commands.filter(
        (command) => command === DETACHED_RENDERER_COMMANDS.sealResources,
      ),
    ).toHaveLength(1);
    expect(
      commands.indexOf(DETACHED_RENDERER_COMMANDS.sealResources),
    ).toBeLessThan(commands.indexOf(DETACHED_RENDERER_COMMANDS.resizeSurface));
    expect(
      commands.indexOf(DETACHED_RENDERER_COMMANDS.resizeSurface),
    ).toBeLessThan(commands.indexOf(DETACHED_RENDERER_COMMANDS.applyDeltas));
    await applied.session.dispose();
  });

  it('routes every scalar command through the production wire builders', async () => {
    const full = await fullSession();
    const scalarArgs = new Map(
      full.calls.filter(([, args]) => !(args instanceof Uint8Array)),
    );
    expect(scalarArgs.get(DETACHED_RENDERER_COMMANDS.createSession)).toEqual(
      buildCreateSessionRequest(),
    );
    expect(scalarArgs.get(DETACHED_RENDERER_COMMANDS.sealResources)).toEqual(
      buildSessionRequest('1'),
    );
    expect(scalarArgs.get(DETACHED_RENDERER_COMMANDS.resizeSurface)).toEqual(
      buildResizeSurfaceRequest('1', 20, 10),
    );
    expect(scalarArgs.get(DETACHED_RENDERER_COMMANDS.setViewport)).toEqual(
      buildViewportRequest({
        sessionId: '1',
        x: 0,
        y: 0,
        scale: 2,
        width: 10,
        height: 5,
        dpr: 1,
      }),
    );
    expect(scalarArgs.get(DETACHED_RENDERER_COMMANDS.setBackground)).toEqual(
      buildBackgroundRequest('1', 0, 0, 1),
    );
    expect(
      scalarArgs.get(DETACHED_RENDERER_COMMANDS.nodeExportGeometry),
    ).toEqual(
      buildGeometryRequest({
        sessionId: '1',
        id: 11,
        scale: 2,
        contentsOnly: true,
      }),
    );
    expect(scalarArgs.get(DETACHED_RENDERER_COMMANDS.waitUntilFull)).toEqual(
      buildWaitRequest('1', 4, 100),
    );
    await full.session.capture.exportChannel.exportNode('first', {
      scale: 2,
      format: 'png',
      contentsOnly: true,
      bounds: { width: 10, height: 5 },
    });
    expect(full.calls.at(-1)).toEqual([
      DETACHED_RENDERER_COMMANDS.exportNode,
      buildExportRequest({
        sessionId: '1',
        id: 11,
        scale: 2,
        format: 0,
        quality: 90,
        contentsOnly: true,
      }),
    ]);
    await full.session.dispose();
    expect(full.calls.at(-1)).toEqual([
      DETACHED_RENDERER_COMMANDS.destroySession,
      buildSessionRequest('1'),
    ]);
  });

  it('rejects foreign receivers, repeated stages, and concurrent work', async () => {
    const seal = deferred<unknown>();
    const fakes = setup({
      invoke: async (command, _args, fallback) =>
        command === DETACHED_RENDERER_COMMANDS.sealResources
          ? seal.promise
          : fallback(),
    });
    const session = await fakes.factory.createSession(
      new AbortController().signal,
    );
    const registering = session.readiness.registerResources(registerInput());
    await vi.waitFor(() =>
      expect(fakes.invoke).toHaveBeenCalledWith(
        DETACHED_RENDERER_COMMANDS.sealResources,
        { sessionId: '1' },
      ),
    );
    await expect(
      session.readiness.registerResources.call({}, registerInput()),
    ).rejects.toThrow('foreign receiver');
    await expect(
      session.readiness.registerResources(registerInput()),
    ).rejects.toThrow(/active|only legal once/);
    seal.resolve(undefined);
    await registering;
    await expect(
      session.readiness.registerResources(registerInput()),
    ).rejects.toThrow('only legal once');
  });

  it('binds preparation and apply to the graph captured during registration', async () => {
    const fakes = setup();
    const session = await fakes.factory.createSession(
      new AbortController().signal,
    );
    const registered = graph();
    await session.readiness.registerResources({
      ...registerInput(),
      graph: registered,
    });

    expect(() =>
      session.readiness.prepareGeometry({
        graph: graph(),
        signal: new AbortController().signal,
        remainingMs: 100,
      } as never),
    ).toThrow('foreign graph');
    expect(fakes.serializers[0]!.serializeBulk).not.toHaveBeenCalled();

    session.readiness.prepareGeometry({
      signal: new AbortController().signal,
      remainingMs: 100,
    });
    await expect(
      session.readiness.applySnapshot({
        graph: graph(),
        selection: { rootIds: ['first'] },
        viewport: VIEWPORT,
        signal: new AbortController().signal,
        remainingMs: 100,
      } as never),
    ).rejects.toThrow('foreign graph');
    expect(fakes.serializers[0]!.serializeBulk).not.toHaveBeenCalled();
  });

  it('destroys on an invalid apply deadline before any native mutation', async () => {
    const ready = await readySession();
    await ready.session.readiness.prepareGeometry({
      signal: new AbortController().signal,
      remainingMs: 1_000,
    });
    await expect(
      ready.session.readiness.applySnapshot({
        selection: { rootIds: ['first'] },
        viewport: VIEWPORT,
        signal: new AbortController().signal,
        remainingMs: 0,
      }),
    ).rejects.toThrow('deadline');
    expect(ready.invoke).toHaveBeenCalledWith(
      DETACHED_RENDERER_COMMANDS.destroySession,
      { sessionId: '1' },
    );
    expect(
      ready.calls.some(
        ([command]) => command === DETACHED_RENDERER_COMMANDS.resizeSurface,
      ),
    ).toBe(false);
  });

  it('destroys a late create response after the caller aborts', async () => {
    const create = deferred<unknown>();
    const invoke = vi.fn(async (command: string) => {
      if (command === DETACHED_RENDERER_COMMANDS.createSession)
        return create.promise;
      if (command === DETACHED_RENDERER_COMMANDS.destroySession)
        return { destroyed: true };
      throw new Error(`unexpected ${command}`);
    });
    const controller = new AbortController();
    const creating = createDetachedRenderCoreHostNative({
      invoke,
    }).createSession(controller.signal);
    controller.abort();
    await expect(creating).rejects.toMatchObject({ name: 'AbortError' });
    create.resolve({ sessionId: '99', renderer: identity });
    await vi.waitFor(() =>
      expect(invoke).toHaveBeenCalledWith(
        DETACHED_RENDERER_COMMANDS.destroySession,
        {
          sessionId: '99',
        },
      ),
    );
  });

  it('aborts a pending native wait by destroying directly and ignoring its late reply', async () => {
    const wait = deferred<unknown>();
    const fakes = setup({
      invoke: async (command, _args, fallback) =>
        command === DETACHED_RENDERER_COMMANDS.waitUntilFull
          ? wait.promise
          : fallback(),
    });
    const applied = await appliedSession(fakes);
    const controller = new AbortController();
    const settling = applied.session.readiness.settleRender({
      budget: { maxFrames: 4, maxWallTimeMs: 100 },
      signal: controller.signal,
    });
    controller.abort();
    await expect(settling).rejects.toMatchObject({ name: 'AbortError' });
    expect(fakes.invoke).toHaveBeenCalledWith(
      DETACHED_RENDERER_COMMANDS.destroySession,
      { sessionId: '1' },
    );
    wait.resolve({ status: 'full', frames: 1, elapsedMs: 1 });
  });

  it('accepts Exhausted returned after the exact native wall cap without racing the transport guard', async () => {
    vi.useFakeTimers();
    try {
      const wait = deferred<unknown>();
      const fakes = setup({
        invoke: async (command, _args, fallback) =>
          command === DETACHED_RENDERER_COMMANDS.waitUntilFull
            ? wait.promise
            : fallback(),
      });
      const applied = await appliedSession(fakes);
      let settled = false;
      const result = applied.session.readiness
        .settleRender({
          budget: { maxFrames: 4, maxWallTimeMs: 100 },
          signal: new AbortController().signal,
        })
        .then(
          (value) => ({ kind: 'resolved' as const, value }),
          (error: unknown) => ({ kind: 'rejected' as const, error }),
        )
        .finally(() => {
          settled = true;
        });

      await vi.advanceTimersByTimeAsync(100);
      expect(settled).toBe(false);
      wait.resolve({ status: 'exhausted', frames: 4, elapsedMs: 100 });
      await expect(result).resolves.toEqual({
        kind: 'resolved',
        value: { status: 'exhausted', frames: 4, elapsedMs: 100 },
      });
      expect(fakes.decoders[0]!.dispose).not.toHaveBeenCalled();
      expect(
        fakes.calls.filter(
          ([command]) => command === DETACHED_RENDERER_COMMANDS.destroySession,
        ),
      ).toHaveLength(1);
      await applied.session.dispose();
      expect(fakes.decoders[0]!.dispose).toHaveBeenCalledOnce();
      expect(
        fakes.calls.filter(
          ([command]) => command === DETACHED_RENDERER_COMMANDS.destroySession,
        ),
      ).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('bounds a hung native wait with transport grace and ignores its late Full reply', async () => {
    vi.useFakeTimers();
    try {
      const wait = deferred<unknown>();
      const fakes = setup({
        invoke: async (command, _args, fallback) =>
          command === DETACHED_RENDERER_COMMANDS.waitUntilFull
            ? wait.promise
            : fallback(),
      });
      const applied = await appliedSession(fakes);
      let settled = false;
      const result = applied.session.readiness
        .settleRender({
          budget: { maxFrames: 4, maxWallTimeMs: 100 },
          signal: new AbortController().signal,
        })
        .then(
          () => ({ kind: 'resolved' as const }),
          (error: unknown) => ({ kind: 'rejected' as const, error }),
        )
        .finally(() => {
          settled = true;
        });

      await vi.advanceTimersByTimeAsync(100);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(999);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await expect(result).resolves.toMatchObject({
        kind: 'rejected',
        error: { message: expect.stringContaining('deadline') },
      });
      expect(fakes.decoders[0]!.dispose).toHaveBeenCalledOnce();
      expect(
        fakes.calls.filter(
          ([command]) => command === DETACHED_RENDERER_COMMANDS.destroySession,
        ),
      ).toHaveLength(1);

      wait.resolve({ status: 'full', frames: 1, elapsedMs: 100 });
      await Promise.resolve();
      expect(fakes.decoders[0]!.dispose).toHaveBeenCalledOnce();
      expect(
        fakes.calls.filter(
          ([command]) => command === DETACHED_RENDERER_COMMANDS.destroySession,
        ),
      ).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('rejects malformed geometry and evidence, and Exhausted never enables capture', async () => {
    const malformedGeometry = setup({
      invoke: async (command, _args, fallback) =>
        command === DETACHED_RENDERER_COMMANDS.nodeExportGeometry
          ? {
              deviceLeft: 0,
              deviceTop: 0,
              deviceWidth: 20,
              deviceHeight: 10,
              extra: true,
            }
          : fallback(),
    });
    await expect(appliedSession(malformedGeometry)).rejects.toThrow('geometry');
    expect(malformedGeometry.invoke).toHaveBeenCalledWith(
      DETACHED_RENDERER_COMMANDS.destroySession,
      { sessionId: '1' },
    );

    const malformedEvidence = setup({
      invoke: async (command, _args, fallback) =>
        command === DETACHED_RENDERER_COMMANDS.waitUntilFull
          ? { status: 'full', frames: 1, elapsedMs: 101 }
          : fallback(),
    });
    const malformedApplied = await appliedSession(malformedEvidence);
    await expect(
      malformedApplied.session.readiness.settleRender({
        budget: { maxFrames: 4, maxWallTimeMs: 100 },
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow('settle response');
    expect(malformedEvidence.invoke).toHaveBeenCalledWith(
      DETACHED_RENDERER_COMMANDS.destroySession,
      { sessionId: '1' },
    );

    const exhausted = setup({
      invoke: async (command, _args, fallback) =>
        command === DETACHED_RENDERER_COMMANDS.waitUntilFull
          ? { status: 'exhausted', frames: 4, elapsedMs: 100 }
          : fallback(),
    });
    const applied = await appliedSession(exhausted);
    await expect(
      applied.session.readiness.settleRender({
        budget: { maxFrames: 4, maxWallTimeMs: 100 },
        signal: new AbortController().signal,
      }),
    ).resolves.toEqual({ status: 'exhausted', frames: 4, elapsedMs: 100 });
    await expect(
      applied.session.capture.exportChannel.exportNode('first', {
        scale: 2,
        format: 'png',
        contentsOnly: true,
        bounds: { width: 10, height: 5 },
      }),
    ).rejects.toThrow(/Full|capture|terminal/);
  });

  it('uses the async PNG IPC, the session PDF IPC, and destroys an aborted export', async () => {
    const exported = await fullSession();
    const png = await exported.session.capture.exportChannel.exportNode(
      'first',
      {
        scale: 2,
        format: 'png',
        quality: 100,
        contentsOnly: true,
        bounds: { width: 10, height: 5 },
        limits: { maxBytes: 100, maxPixels: 1_000, maxMs: 100 },
      },
    );
    expect(png).toMatchObject({ ok: true });
    expect(exported.invoke).toHaveBeenCalledWith(
      DETACHED_RENDERER_COMMANDS.exportNode,
      {
        sessionId: '1',
        id: 11,
        scale: 2,
        format: 0,
        quality: 100,
        contentsOnly: true,
      },
    );
    // A PDF goes through the session's own vector command, framed as the main canvas's.
    const report = new TextEncoder().encode('{"outcomes":[]}');
    const pdf = new Uint8Array([37, 80, 68, 70]);
    const framed = new Uint8Array(5 + report.length + pdf.length);
    framed[0] = 3;
    new DataView(framed.buffer).setUint32(1, report.length, true);
    framed.set(report, 5);
    framed.set(pdf, 5 + report.length);
    const vector = await fullSession(
      setup({
        invoke: async (command, _args, fallback) =>
          command === DETACHED_RENDERER_COMMANDS.exportNodePdf
            ? framed
            : fallback(),
      }),
    );
    await expect(
      vector.session.capture.exportChannel.exportNode('first', {
        scale: 1,
        format: 'pdf',
        contentsOnly: true,
      }),
    ).resolves.toMatchObject({ ok: true, bytes: pdf });
    expect(vector.invoke).toHaveBeenCalledWith(
      DETACHED_RENDERER_COMMANDS.exportNodePdf,
      { sessionId: '1', id: 11, contentsOnly: true },
    );

    const pending = deferred<unknown>();
    const destroy = deferred<unknown>();
    const aborting = await fullSession(
      setup({
        invoke: async (command, _args, fallback) => {
          if (command === DETACHED_RENDERER_COMMANDS.exportNode)
            return pending.promise;
          if (command === DETACHED_RENDERER_COMMANDS.destroySession)
            return destroy.promise;
          return fallback();
        },
      }),
    );
    const controller = new AbortController();
    const work = aborting.session.capture.exportChannel.exportNode('first', {
      scale: 2,
      format: 'png',
      contentsOnly: true,
      bounds: { width: 10, height: 5 },
      signal: controller.signal,
    });
    controller.abort();
    const observed = await Promise.race([
      work.then(
        () => ({ kind: 'fulfilled' as const }),
        (error: unknown) => ({ kind: 'rejected' as const, error }),
      ),
      new Promise<{ readonly kind: 'blocked' }>((resolve) => {
        setTimeout(() => resolve({ kind: 'blocked' }), 50);
      }),
    ]);
    destroy.resolve({ destroyed: true });
    expect(observed).toMatchObject({
      kind: 'rejected',
      error: { name: 'AbortError' },
    });
    expect(aborting.invoke).toHaveBeenCalledWith(
      DETACHED_RENDERER_COMMANDS.destroySession,
      { sessionId: '1' },
    );
    pending.resolve(new Uint8Array([1]));
  });

  it('starts direct destroy when async PNG hits its time limit and ignores late bytes', async () => {
    const pending = deferred<unknown>();
    const destroy = deferred<unknown>();
    const fakes = await fullSession(
      setup({
        invoke: async (command, _args, fallback) => {
          if (command === DETACHED_RENDERER_COMMANDS.exportNode)
            return pending.promise;
          if (command === DETACHED_RENDERER_COMMANDS.destroySession)
            return destroy.promise;
          return fallback();
        },
      }),
    );
    const exportResult = fakes.session.capture.exportChannel.exportNode(
      'first',
      {
        scale: 2,
        format: 'png',
        contentsOnly: true,
        bounds: { width: 10, height: 5 },
        limits: { maxBytes: 100, maxPixels: 1_000, maxMs: 1 },
      },
    );
    const observed = await Promise.race([
      exportResult.then((result) => ({ kind: 'settled' as const, result })),
      new Promise<{ readonly kind: 'blocked' }>((resolve) => {
        setTimeout(() => resolve({ kind: 'blocked' }), 50);
      }),
    ]);
    destroy.resolve({ destroyed: true });
    expect(observed.kind).toBe('settled');
    if (observed.kind !== 'settled') return;
    const result = observed.result;
    expect(result).toMatchObject({
      ok: false,
      error: { kind: 'resource-limit', limit: 'time' },
    });
    expect(fakes.invoke).toHaveBeenCalledWith(
      DETACHED_RENDERER_COMMANDS.destroySession,
      { sessionId: '1' },
    );
    pending.resolve(new Uint8Array([9, 9, 9]));
    await expect(
      fakes.session.capture.exportChannel.exportNode('first', {
        scale: 2,
        format: 'png',
        contentsOnly: true,
        bounds: { width: 10, height: 5 },
      }),
    ).rejects.toThrow(/terminal|aborted|disposed|resource-limit/);
  });

  it('binds composition to exact successful bytes, report, geometry, order, and viewport', async () => {
    const full = await fullSession();
    const exported = await full.session.capture.exportChannel.exportNode(
      'first',
      {
        scale: 2,
        format: 'png',
        contentsOnly: true,
        bounds: { width: 10, height: 5 },
      },
    );
    expect(exported.ok).toBe(true);
    if (!exported.ok) throw new Error('expected successful export');
    await expect(
      full.session.capture.composePng(
        [
          {
            rootId: 'first',
            pngBytes: exported.bytes,
            report: exported.report,
          },
        ],
        VIEWPORT,
        new AbortController().signal,
      ),
    ).resolves.toMatchObject({ width: 20, height: 10 });
    expect(full.composer.compose).toHaveBeenCalledWith({
      roots: [
        {
          rootId: 'first',
          pngBytes: new Uint8Array([1, 2, 3, 4]),
          geometry: {
            deviceLeft: 0,
            deviceTop: 0,
            deviceWidth: 20,
            deviceHeight: 10,
          },
        },
      ],
      viewport: VIEWPORT,
      signal: expect.any(AbortSignal),
    });

    const mismatch = await fullSession();
    const mismatchExport =
      await mismatch.session.capture.exportChannel.exportNode('first', {
        scale: 2,
        format: 'png',
        contentsOnly: true,
        bounds: { width: 10, height: 5 },
      });
    if (!mismatchExport.ok) throw new Error('expected successful export');
    const nonEmptyReport = createExportReportBuilder()
      .add(vectorOutcome('first'))
      .build();
    await expect(
      mismatch.session.capture.composePng(
        [
          {
            rootId: 'first',
            pngBytes: mismatchExport.bytes,
            report: nonEmptyReport,
          },
        ],
        VIEWPORT,
        new AbortController().signal,
      ),
    ).rejects.toThrow('export fact');
    expect(mismatch.composer.compose).not.toHaveBeenCalled();
  });

  it('keeps two session ids and destroy lifecycles isolated', async () => {
    const fakes = setup();
    const first = await fakes.factory.createSession(
      new AbortController().signal,
    );
    const second = await fakes.factory.createSession(
      new AbortController().signal,
    );
    await first.dispose();
    await second.dispose();
    expect(
      fakes.calls.filter(
        ([command]) => command === DETACHED_RENDERER_COMMANDS.destroySession,
      ),
    ).toEqual([
      [DETACHED_RENDERER_COMMANDS.destroySession, { sessionId: '1' }],
      [DETACHED_RENDERER_COMMANDS.destroySession, { sessionId: '2' }],
    ]);
  });
});

it('applies a portable component instance snapshot with normalized overrides through the default serializer', async () => {
  const source = createStandaloneSceneGraph();
  const root = createTestNode('frame');
  root.id = 'first';
  source.addNode(root);
  const set = createTestNode('frame', {
    componentSet: { defaultVariantId: 'variant', variantAxes: [] },
  });
  set.id = 'set';
  source.addNode(set);
  const variant = createTestNode('frame', {
    componentVariant: { coordinates: {} },
  });
  variant.id = 'variant';
  source.addNode(variant, set.id);
  const layerId = componentLayerId('tile');
  const tile = createTestNode('rect', { componentLayer: { id: layerId } });
  tile.id = 'tile';
  source.addNode(tile, variant.id);
  const instance = createInstanceNode({
    transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    componentSetId: set.id,
    variantId: variant.id,
  });
  instance.id = 'instance';
  instance.components.instanceOverrides = {
    properties: [
      {
        layerPath: [layerId],
        property: {
          kind: 'component-field',
          component: 'appearance',
          path: ['opacity'],
        },
        value: { kind: 'value', value: 0.5 },
      },
    ],
  };
  source.addNode(instance, root.id);
  // The real rasterizer decodes a portable snapshot before registering it with the host.
  const scene = decodeNativeSceneSnapshot(
    encodeNativeSceneSnapshot(source, source.getRootIds()),
  );
  const fakes = setup({ realSerializer: true });
  const session = await fakes.factory.createSession(
    new AbortController().signal,
  );
  try {
    await session.readiness.registerResources({
      ...registerInput(),
      graph: scene,
    });
    await session.readiness.prepareGeometry({
      signal: new AbortController().signal,
      remainingMs: 1000,
    });
    await expect(
      session.readiness.applySnapshot({
        selection: { rootIds: [root.id] },
        viewport: VIEWPORT,
        signal: new AbortController().signal,
        remainingMs: 1000,
      }),
    ).resolves.toMatchObject({ rootBounds: [{ rootId: root.id }] });
    const payload = fakes.calls.find(
      ([command]) => command === DETACHED_RENDERER_COMMANDS.applyDeltas,
    )?.[1];
    if (!(payload instanceof Uint8Array))
      throw new Error('The host did not submit scene bytes');
    const pool = new DecodedPoolV2();
    applyDeltaV2ToPool(pool, payload.slice(8).buffer);
    const overrides = pool
      .sortedIds()
      .flatMap((id) => pool.get(id)?.instanceOverrides?.records ?? []);
    expect(overrides).toContainEqual(expect.objectContaining({ opacity: 0.5 }));
    expect(scene.getNode(instance.id)?.components.instanceOverrides).toEqual(
      source.getNode(instance.id)?.components.instanceOverrides,
    );
  } finally {
    await session.dispose();
    scene.destroy();
    source.destroy();
  }
});

it('composes the final signed framing carried with the PNG rather than early geometry', async () => {
  const geometry = [-7, -9, 23, 11];
  const full = await fullSession(
    setup({
      invoke: async (command, _args, fallback) =>
        command === DETACHED_RENDERER_COMMANDS.exportNode
          ? framedExport(new Uint8Array([1, 2, 3]), geometry)
          : fallback(),
    }),
  );
  const result = await full.session.capture.exportChannel.exportNode('first', {
    scale: VIEWPORT.scale,
    format: 'png',
    contentsOnly: VIEWPORT.contentsOnly,
    bounds: { width: 10, height: 5 },
  });
  if (!result.ok) throw new Error('expected successful export');
  await full.session.capture.composePng(
    [{ rootId: 'first', pngBytes: result.bytes, report: result.report }],
    VIEWPORT,
    new AbortController().signal,
  );
  expect(full.composer.compose).toHaveBeenCalledWith(
    expect.objectContaining({
      roots: [
        expect.objectContaining({
          geometry: {
            deviceLeft: -7,
            deviceTop: -9,
            deviceWidth: 23,
            deviceHeight: 11,
          },
        }),
      ],
    }),
  );
  await full.session.dispose();
});

it('binds occurrence serialization and candidate preparation to the same session metrics', async () => {
  const ready = await readySession();
  try {
    const metrics = vi.mocked(ready.dependencies.createSerializer).mock
      .calls[0]![2];
    expect(metrics.internFont('Owned Face', 700, false)).toBe(31);
    await ready.session.readiness.prepareGeometry({
      signal: new AbortController().signal,
      remainingMs: 1000,
    });
    expect(ready.dependencies.prepareCandidateGeometry).toHaveBeenCalledWith(
      ready.graph,
      metrics,
    );
    expect(() =>
      metrics.measureText({
        nodeId: 'local',
        revision: 1,
        document: new Uint8Array([0]),
        boxWidth: 10,
        boxHeight: 10,
      }),
    ).toThrow();
    expect(ready.measurementCores[0]!.textLayoutMetrics).toHaveBeenCalledOnce();
  } finally {
    await ready.session.dispose();
  }
});

it('reports registration phase timings without font or image contents', async () => {
  const trace = installDevTrace();
  let ready: Awaited<ReturnType<typeof readySession>> | undefined;
  try {
    ready = await readySession(setup({ decoded: WITH_RESOURCES }));
    const phases = trace.entries.filter(
      (entry) => entry.event === 'design-agent.native-register-phase',
    );
    expect(phases.map((entry) => entry.details.operation)).toEqual([
      'resource-decode',
      'serializer-create',
      'font-upload',
      'image-upload',
      'program-upload',
      'resource-seal',
      'measurement-ready',
    ]);
    for (const phase of phases) {
      expect(phase.details.elapsedMs).toEqual(expect.any(Number));
      expect(phase.details.status).toBe('value');
      expect(Object.keys(phase.details).sort()).toEqual([
        'elapsedMs',
        'fontCount',
        'imageCount',
        'operation',
        'requestElapsedMs',
        'requestId',
        'status',
        'sumFontBytes',
        'sumRgbaBytes',
      ]);
    }
  } finally {
    await ready?.session.dispose();
    trace.dispose();
  }
});

it('exports the applied selection in one native job before composing its union image', async () => {
  const fakes = await fullSession();
  const result = await fakes.session.capture.exportSelectionPng!(
    VIEWPORT,
    new AbortController().signal,
    1_000,
  );
  expect(result).toMatchObject({ width: 20, height: 10 });
  const selectionCalls = fakes.calls.filter(
    ([command]) => command === DETACHED_RENDERER_COMMANDS.exportSelection,
  );
  expect(selectionCalls).toHaveLength(1);
  expect(selectionCalls[0]![1]).toMatchObject({
    nodeIds: [11],
    scale: VIEWPORT.scale,
    contentsOnly: VIEWPORT.contentsOnly,
  });
  expect(
    fakes.calls.some(
      ([command]) => command === DETACHED_RENDERER_COMMANDS.exportNode,
    ),
  ).toBe(false);
  expect(fakes.composer.compose).toHaveBeenCalledWith(
    expect.objectContaining({
      roots: [
        {
          rootId: 'selection',
          pngBytes: new Uint8Array([1, 2, 3, 4]),
          geometry: {
            deviceLeft: 0,
            deviceTop: 0,
            deviceWidth: 20,
            deviceHeight: 10,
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

it.each(['selection', 'ordered-roots'])(
  'keeps native painter warnings on the %s PNG and clears them with the session',
  async (mode) => {
    const fakes = setup({
      invoke: async (command, _args, fallback) =>
        command === DETACHED_RENDERER_COMMANDS.exportNode ||
        command === DETACHED_RENDERER_COMMANDS.exportSelection
          ? new Uint8Array(
              Buffer.from(
                wireFixture.json.responses.exportNodeWithDiagnosticsHex,
                'hex',
              ),
            )
          : fallback(),
    });
    const session = await fakes.factory.createSession(
      new AbortController().signal,
    );
    await session.readiness.registerResources({
      ...registerInput(),
      source: { ...EMPTY_SOURCE, listPrograms: () => [WAVE] },
    });
    await session.readiness.prepareGeometry({
      signal: new AbortController().signal,
      remainingMs: 1_000,
    });
    const applied = await session.readiness.applySnapshot({
      selection: { rootIds: ['first'] },
      viewport: VIEWPORT,
      signal: new AbortController().signal,
      remainingMs: 1_000,
    });
    await session.readiness.settleRender({
      budget: { maxFrames: 4, maxWallTimeMs: 100 },
      signal: new AbortController().signal,
    });
    const result =
      mode === 'selection'
        ? await session.capture.exportSelectionPng!(
            VIEWPORT,
            new AbortController().signal,
            1_000,
          )
        : await (async () => {
            const exported = await session.capture.exportChannel.exportNode(
              'first',
              {
                format: 'png',
                scale: VIEWPORT.scale,
                contentsOnly: VIEWPORT.contentsOnly,
                bounds: applied.rootBounds[0]!.bounds,
              },
            );
            if (!exported.ok) throw new Error('expected PNG');
            return session.capture.composePng(
              [
                {
                  rootId: 'first',
                  pngBytes: exported.bytes,
                  report: exported.report,
                },
              ],
              VIEWPORT,
              new AbortController().signal,
            );
          })();
    expect(result.diagnostics).toContainEqual({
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
      result.diagnostics.some((entry) => parseProgramNotDrawn(entry.feature)),
    ).toBe(false);
    await session.dispose();
    const next = await fullSession(fakes);
    const nextPng = await next.session.capture.exportSelectionPng!(
      VIEWPORT,
      new AbortController().signal,
      1_000,
    );
    expect(nextPng.diagnostics).toEqual([]);
    await next.session.dispose();
  },
);

it('places two Slice crop images at their prepared world anchors rather than both local origins', async () => {
  const fakes = setup();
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
    ...registerInput(),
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

describe('native detached host compile check', () => {
  const BROKEN = Object.freeze({ ...WAVE, id: 'broken', name: 'Broken' });

  it('compiles in a session of its own, answers each refusal, and destroys the session', async () => {
    const fakes = setup({
      invoke: async (command, args, fallback) => {
        if (command === DETACHED_RENDERER_COMMANDS.registerProgram) {
          const registered = fakes.calls.filter(
            ([seen]) => seen === command,
          ).length;
          return registered === 2
            ? {
                status: 'refused',
                reason: "compile error: error: 2: unknown identifier 'oops'",
              }
            : { status: 'registered', reason: null };
        }
        void args;
        return fallback();
      },
    });
    const programs = createScenePrograms([WAVE, BROKEN]);
    const refused = await fakes.factory.compilePrograms!(
      programs.registrations,
      new AbortController().signal,
    );
    programs.dispose();
    expect(refused).toEqual([
      {
        programId: 'broken',
        reason: "compile error: error: 2: unknown identifier 'oops'",
      },
    ]);
    expect(fakes.calls.map(([command]) => command)).toEqual([
      DETACHED_RENDERER_COMMANDS.createSession,
      DETACHED_RENDERER_COMMANDS.registerProgram,
      DETACHED_RENDERER_COMMANDS.registerProgram,
      DETACHED_RENDERER_COMMANDS.destroySession,
    ]);
  });

  it('rejects, and still destroys its session, when the host cannot register', async () => {
    const fakes = setup({
      invoke: async (command, _args, fallback) => {
        if (command === DETACHED_RENDERER_COMMANDS.registerProgram) {
          throw new Error('detached-renderer: host-dead');
        }
        return fallback();
      },
    });
    const programs = createScenePrograms([WAVE]);
    await expect(
      fakes.factory.compilePrograms!(
        programs.registrations,
        new AbortController().signal,
      ),
    ).rejects.toThrow('host-dead');
    programs.dispose();
    expect(fakes.calls.at(-1)?.[0]).toBe(
      DETACHED_RENDERER_COMMANDS.destroySession,
    );
  });
});

it.each([
  ['a root without a size', null],
  [
    'a root that paints far outside its window',
    { deviceLeft: 0, deviceTop: 0, deviceWidth: 20_000, deviceHeight: 20 },
  ],
])('exports a fitted preview by its window alone: %s', async (_, geometry) => {
  const fakes = setup({
    invoke: async (command, _args, fallback) =>
      command === DETACHED_RENDERER_COMMANDS.nodeExportGeometry
        ? geometry
        : fallback(),
  });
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
