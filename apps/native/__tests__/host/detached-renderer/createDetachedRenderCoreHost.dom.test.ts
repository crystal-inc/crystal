import type { SceneGraph } from '@repo/engine/scene';
import { createExportReportBuilder, vectorOutcome } from '@repo/engine/export';
import {
  createExportChannel,
  type ExportTransport,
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
  createDetachedRenderCoreHostNative,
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

const EMPTY_SOURCE = Object.freeze({
  kind: 'frozen',
  getFont: () => undefined,
  getFontById: () => undefined,
  getImage: () => undefined,
  listFonts: () => [],
  listImages: () => [],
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
  return {} as SceneGraph;
}

function registerInput(
  signal = new AbortController().signal,
): SceneRasterizerRegisterResourcesInputV1 {
  return {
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

function setup(options: SetupOptions = {}) {
  const calls: Array<readonly [string, unknown]> = [];
  const decoders: Array<{
    decode: ReturnType<typeof vi.fn>;
    dispose: ReturnType<typeof vi.fn>;
  }> = [];
  const serializers: Array<{
    serializeBulk: ReturnType<typeof vi.fn>;
    resolveFontId: ReturnType<typeof vi.fn>;
    resolveAssetId: ReturnType<typeof vi.fn>;
    internedId: ReturnType<typeof vi.fn>;
    dispose: ReturnType<typeof vi.fn>;
  }> = [];
  const composer = {
    compose: vi.fn(async () =>
      Object.freeze({
        pngBytes: new Uint8Array([137, 80, 78, 71]),
        width: 20,
        height: 10,
        diagnostics: Object.freeze([]),
      }),
    ),
  };
  const nativeExports: ExportTransport[] = [];
  let nextSession = 1;
  const fallback = async (command: string): Promise<unknown> => {
    switch (command) {
      case DETACHED_RENDERER_COMMANDS.createSession:
        return { sessionId: String(nextSession++), renderer: identity };
      case DETACHED_RENDERER_COMMANDS.destroySession:
        return { destroyed: true };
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
        return new Uint8Array([1, 2, 3, 4]);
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
        resolveAssetId: vi.fn(() => 41),
        internedId: vi.fn((id: string) => (id === 'first' ? 11 : undefined)),
        dispose: vi.fn(),
      };
      serializers.push(serializer);
      return serializer;
    }),
    createExportChannel: (host, resolveId) => {
      nativeExports.push(host);
      return createDetachedRenderCoreHostNativeExportChannel(host, resolveId);
    },
    createPngComposer: () => {
      if (options.composerError) throw options.composerError;
      if (options.composerUndefined)
        return undefined as unknown as DetachedPngComposer;
      return composer;
    },
    now: () => 0,
  };
  return {
    factory: createDetachedRenderCoreHostNative(dependencies),
    invoke,
    calls,
    decoders,
    serializers,
    composer,
    nativeExports,
  };
}

// Keep the production channel construction in the behavioral path while still
// capturing the session's own transport for the PDF-stays-off-IPC assertion.
const createDetachedRenderCoreHostNativeExportChannel = createExportChannel;

async function readySession(fakes = setup()) {
  const session = await fakes.factory.createSession(
    new AbortController().signal,
  );
  await session.readiness.registerResources(registerInput());
  return { ...fakes, session };
}

async function appliedSession(fakes = setup()) {
  const ready = await readySession(fakes);
  await ready.session.readiness.applySnapshot({
    graph: graph(),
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
      'applySnapshot',
      'settleRender',
    ]);
    expect(Object.keys(session.capture)).toEqual([
      'exportChannel',
      'composePng',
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
    const ready = await readySession(fakes);
    const applying = ready.session.readiness.applySnapshot({
      graph: graph(),
      selection: { rootIds: ['first'] },
      viewport: VIEWPORT,
      signal: new AbortController().signal,
      remainingMs: 1_000,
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
    await applying;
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
    const ready = await readySession(fakes);
    await expect(
      ready.session.readiness.registerResources.call({}, registerInput()),
    ).rejects.toThrow('foreign receiver');
    await expect(
      ready.session.readiness.registerResources(registerInput()),
    ).rejects.toThrow('only legal once');
    const applying = ready.session.readiness.applySnapshot({
      graph: graph(),
      selection: { rootIds: ['first'] },
      viewport: VIEWPORT,
      signal: new AbortController().signal,
      remainingMs: 1_000,
    });
    await vi.waitFor(() =>
      expect(fakes.invoke).toHaveBeenCalledWith(
        DETACHED_RENDERER_COMMANDS.sealResources,
        { sessionId: '1' },
      ),
    );
    await expect(
      ready.session.readiness.applySnapshot({
        graph: graph(),
        selection: { rootIds: ['first'] },
        viewport: VIEWPORT,
        signal: new AbortController().signal,
        remainingMs: 1_000,
      }),
    ).rejects.toThrow(/active|registerResources/);
    seal.resolve(undefined);
    await applying;
  });

  it('destroys on an invalid apply deadline before any native mutation', async () => {
    const ready = await readySession();
    await expect(
      ready.session.readiness.applySnapshot({
        graph: graph(),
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
        ([command]) => command === DETACHED_RENDERER_COMMANDS.sealResources,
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

  it('uses the async PNG IPC, keeps PDF null off IPC, and destroys an aborted export', async () => {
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
    const exportCount = exported.calls.filter(
      ([command]) => command === DETACHED_RENDERER_COMMANDS.exportNode,
    ).length;
    // A PDF request is declined by the session's own transport, so it never
    // reaches the IPC surface.
    await expect(
      exported.nativeExports[0]!.submit({
        kind: 'pdf',
        nodeId: 11,
        contentsOnly: true,
      }).result,
    ).resolves.toEqual({ kind: 'rejected' });
    expect(
      exported.calls.filter(
        ([command]) => command === DETACHED_RENDERER_COMMANDS.exportNode,
      ),
    ).toHaveLength(exportCount);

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
