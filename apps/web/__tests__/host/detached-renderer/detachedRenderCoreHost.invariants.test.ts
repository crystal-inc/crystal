import {
  createExportReportBuilder,
  exportOk,
  type ExportResult,
} from '@repo/engine/export';
import type { SceneGraph } from '@repo/engine/scene';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import type {
  FrozenSceneResourceSourceV1,
  SceneRasterizerHostSessionV1,
  SceneRasterizerOrderedRootExportV1,
  SceneRasterizerViewportV1,
} from '@repo/renderer';
import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createDetachedRenderCoreHost,
  type DetachedRenderCoreHostDependencies,
} from '../../../src/host/detached-renderer/createDetachedRenderCoreHost.web';
import type { DecodedCandidateResources } from '@repo/renderer/render-core/browserCandidateRuntime';

const ownedGraphs = new Set<SceneGraph>();
afterEach(() => {
  for (const graph of ownedGraphs) graph.destroy();
  ownedGraphs.clear();
});

const EMPTY_REPORT = createExportReportBuilder().build();
const EMPTY_DECODED: DecodedCandidateResources = Object.freeze({
  acknowledgements: Object.freeze([]),
  fonts: Object.freeze([]),
  images: Object.freeze([]),
});
const SOURCE = Object.freeze({
  kind: 'frozen',
  getFont: () => undefined,
  getFontById: () => undefined,
  getImage: () => undefined,
  listFonts: () => [],
  listImages: () => [],
  listPrograms: () => [],
}) as FrozenSceneResourceSourceV1;
const VIEWPORT: SceneRasterizerViewportV1 = Object.freeze({
  width: 4,
  height: 4,
  scale: 1,
  contentsOnly: true,
  background: Object.freeze({ kind: 'transparent' }),
  maxOutputBytes: 1_000,
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((nextResolve, nextReject) => {
    resolve = nextResolve;
    reject = nextReject;
  });
  return { promise, resolve, reject };
}

async function settledWithinMicrotasks<T>(promise: Promise<T>, turns = 12) {
  let outcome:
    | { status: 'resolved'; value: T }
    | { status: 'rejected'; error: unknown }
    | null = null;
  void promise.then(
    (value) => {
      outcome = { status: 'resolved', value };
    },
    (error) => {
      outcome = { status: 'rejected', error };
    },
  );
  for (let turn = 0; turn < turns && outcome === null; turn += 1)
    await Promise.resolve();
  return outcome;
}

interface SessionHarness {
  readonly index: number;
  readonly rootId: string;
  readonly graph: SceneGraph;
  readonly canvas: { width: number; height: number };
  callbacks: {
    onContextLost?: () => void;
    onContextRestored?: (ok: boolean) => void;
  };
  core: {
    rasterExport: object;
    applyDeltas: ReturnType<typeof vi.fn>;
    render: ReturnType<typeof vi.fn>;
    isContextLost: ReturnType<typeof vi.fn>;
    teardown: ReturnType<typeof vi.fn>;
  };
  decoder: {
    decode: ReturnType<typeof vi.fn>;
    dispose: ReturnType<typeof vi.fn>;
  };
  serializer: {
    internedId: ReturnType<typeof vi.fn>;
    dispose: ReturnType<typeof vi.fn>;
  };
  typedExport: { exportNode: ReturnType<typeof vi.fn> };
  composer: { compose: ReturnType<typeof vi.fn> };
  nextExport: ExportResult | Promise<ExportResult> | null;
}

function createHarness() {
  const states: SessionHarness[] = [];
  let canvasIndex = -1;
  let decoderIndex = -1;
  let composerIndex = -1;
  let readClock = () => 0;
  const dependencies: Partial<DetachedRenderCoreHostDependencies> = {
    createCanvas: () => {
      canvasIndex += 1;
      const canvas = { width: 0, height: 0 };
      const index = canvasIndex;
      const graph = createStandaloneSceneGraph();
      ownedGraphs.add(graph);
      const root = createTestNode('frame', {
        transform: { x: index * 10, y: 0, width: 2, height: 2 },
      });
      root.id = `root-${index}`;
      graph.addNode(root);
      states[index] = {
        index,
        rootId: root.id,
        graph,
        canvas,
        callbacks: {},
        core: undefined as never,
        decoder: undefined as never,
        serializer: undefined as never,
        typedExport: undefined as never,
        composer: undefined as never,
        nextExport: null,
      };
      return canvas as HTMLCanvasElement;
    },
    createResourceDecoder: () => {
      decoderIndex += 1;
      const decoder = {
        decode: vi.fn(async () => EMPTY_DECODED),
        dispose: vi.fn(),
      };
      states[decoderIndex]!.decoder = decoder;
      return decoder;
    },
    loadCore: vi.fn(async (_canvas, callbacks) => {
      const index = states.findIndex(
        (state) => state.callbacks.onContextLost === undefined,
      );
      const core = {
        rendererBuildId: String(index).padStart(64, 'a'),
        rasterExport: {},
        registerFont: vi.fn(),
        registerAsset: vi.fn(),
        registerAssetRgba: vi.fn(),
        resizeSurface: vi.fn(() => 0),
        setViewport: vi.fn(),
        setBackground: vi.fn(),
        applyDeltas: vi.fn(() => 0),
        nodeExportGeometry: vi.fn(() => ({
          deviceLeft: index * 10,
          deviceTop: 0,
          deviceWidth: 2,
          deviceHeight: 2,
        })),
        render: vi.fn(() => 0),
        isContextLost: vi.fn(() => false),
        teardown: vi.fn(),
      };
      states[index]!.callbacks = callbacks;
      states[index]!.core = core;
      return core;
    }),
    createLocalScene: () => ({}),
    createSerializer: (graph) => {
      const state = states.find((candidate) => candidate.graph === graph);
      if (!state)
        throw new Error('Serializer received a foreign fixture graph.');
      const serializer = {
        serializeBulk: vi.fn(() => new ArrayBuffer(0)),
        resolveFontId: vi.fn(() => 1),
        resolveAssetId: vi.fn(() => 2),
        internedId: vi.fn((rootId: string) =>
          rootId === state.rootId ? indexFor(state) : undefined,
        ),
        dispose: vi.fn(),
      };
      state.serializer = serializer;
      return serializer;
    },
    createExportChannel: (rasterExport) => {
      const state = states.find(
        (candidate) => candidate.core?.rasterExport === rasterExport,
      )!;
      const typedExport = {
        exportNode: vi.fn(
          (): ExportResult | Promise<ExportResult> =>
            state.nextExport ??
            exportOk(new Uint8Array([state.index + 1]), EMPTY_REPORT, {
              deviceLeft: 0,
              deviceTop: 0,
              deviceWidth: 10,
              deviceHeight: 10,
            }),
        ),
      };
      state.typedExport = typedExport;
      return typedExport;
    },
    createPngComposer: () => {
      composerIndex += 1;
      const state = states[composerIndex]!;
      const composer = {
        compose: vi.fn(async () =>
          Object.freeze({
            pngBytes: new Uint8Array([137, 80, 78, 71, state.index]),
            width: 4,
            height: 4,
            diagnostics: Object.freeze([]),
          }),
        ),
      };
      state.composer = composer;
      return composer;
    },
    prepareCandidateGeometry: () => ({ ok: true }),
    now: () => readClock(),
  };
  const factory = createDetachedRenderCoreHost(dependencies);
  return {
    factory,
    states,
    setClock: (next: () => number) => {
      readClock = next;
    },
  };
}

function indexFor(state: SessionHarness): number {
  return 100 + state.index;
}

async function prepareTwoSessions() {
  const harness = createHarness();
  const sessions = await Promise.all([
    harness.factory.createSession(new AbortController().signal),
    harness.factory.createSession(new AbortController().signal),
  ]);
  return { ...harness, sessions };
}

type ActionKind =
  | 'register'
  | 'apply'
  | 'settle'
  | 'export'
  | 'compose'
  | 'dispose'
  | 'context-loss';
interface Model {
  stage: 'created' | 'resources' | 'applied' | 'full';
  disposed: boolean;
  terminal: boolean;
  exported: SceneRasterizerOrderedRootExportV1 | null;
  composed: boolean;
}

const actionArbitrary = fc.record({
  session: fc.constantFrom(0 as const, 1 as const),
  kind: fc.constantFrom<ActionKind>(
    'register',
    'apply',
    'settle',
    'export',
    'compose',
    'dispose',
    'context-loss',
  ),
});

async function perform(
  session: SceneRasterizerHostSessionV1,
  state: SessionHarness,
  model: Model,
  kind: ActionKind,
): Promise<boolean> {
  try {
    if (kind === 'register') {
      await session.readiness.registerResources({
        graph: state.graph,
        requiredResources: [],
        source: SOURCE,
        signal: new AbortController().signal,
        remainingMs: 100,
      });
      model.stage = 'resources';
    } else if (kind === 'apply') {
      await session.readiness.prepareGeometry({
        signal: new AbortController().signal,
        remainingMs: 100,
      });
      await session.readiness.applySnapshot({
        selection: { rootIds: [state.rootId] },
        viewport: VIEWPORT,
        signal: new AbortController().signal,
        remainingMs: 100,
      });
      model.stage = 'applied';
    } else if (kind === 'settle') {
      const result = await session.readiness.settleRender({
        budget: { maxFrames: 1, maxWallTimeMs: 10 },
        signal: new AbortController().signal,
      });
      if (result.status === 'full') model.stage = 'full';
    } else if (kind === 'export') {
      const result = await session.capture.exportChannel.exportNode(
        state.rootId,
        {
          scale: 1,
          format: 'png',
          contentsOnly: true,
          bounds: { width: 2, height: 2 },
          signal: new AbortController().signal,
        },
      );
      if (!result.ok) return false;
      model.exported = {
        rootId: state.rootId,
        pngBytes: result.bytes,
        report: result.report,
      };
    } else if (kind === 'compose') {
      await session.capture.composePng(
        model.exported ? [model.exported] : [],
        VIEWPORT,
        new AbortController().signal,
      );
      model.composed = true;
    } else if (kind === 'dispose') {
      await session.dispose();
      model.disposed = true;
    } else {
      state.callbacks.onContextLost?.();
      model.terminal = true;
    }
    return true;
  } catch {
    return false;
  }
}

function legal(model: Model, kind: ActionKind): boolean {
  if (kind === 'dispose') return true;
  if (kind === 'context-loss') return true;
  if (model.disposed || model.terminal) return false;
  if (kind === 'register') return model.stage === 'created';
  if (kind === 'apply') return model.stage === 'resources';
  if (kind === 'settle') return model.stage === 'applied';
  if (kind === 'export')
    return model.stage === 'full' && model.exported === null && !model.composed;
  return model.stage === 'full' && model.exported !== null && !model.composed;
}

describe('detached render-core lifecycle invariants', () => {
  it('preserves prerequisites, isolation, terminal safety, idempotent cleanup, and invalid-action state across generated two-session traces', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc
          .array(actionArbitrary, { minLength: 0, maxLength: 20 })
          .map((actions) => [
            { session: 0 as const, kind: 'register' as const },
            { session: 0 as const, kind: 'apply' as const },
            ...actions,
            { session: 0 as const, kind: 'dispose' as const },
            { session: 0 as const, kind: 'dispose' as const },
          ]),
        async (actions) => {
          const { sessions, states } = await prepareTwoSessions();
          const models: [Model, Model] = [0, 1].map(() => ({
            stage: 'created',
            disposed: false,
            terminal: false,
            exported: null,
            composed: false,
          })) as [Model, Model];
          for (const action of actions) {
            const model = models[action.session];
            const state = states[action.session]!;
            const other = states[action.session === 0 ? 1 : 0]!;
            const expected = legal(model, action.kind);
            const beforeModel = { ...model };
            const beforeOther = {
              apply: other.core.applyDeltas.mock.calls.length,
              render: other.core.render.mock.calls.length,
              export: other.typedExport?.exportNode.mock.calls.length ?? 0,
              decode: other.decoder.decode.mock.calls.length,
              decoderDispose: other.decoder.dispose.mock.calls.length,
              internedIds: other.serializer?.internedId.mock.calls.length ?? 0,
              compose: other.composer.compose.mock.calls.length,
              teardown: other.core.teardown.mock.calls.length,
              serializerDispose:
                other.serializer?.dispose.mock.calls.length ?? 0,
              canvas: [other.canvas.width, other.canvas.height] as const,
              model: {
                ...models[action.session === 0 ? 1 : 0],
                exported: models[action.session === 0 ? 1 : 0].exported
                  ? {
                      ...models[action.session === 0 ? 1 : 0].exported,
                      pngBytes: [
                        ...models[action.session === 0 ? 1 : 0].exported!
                          .pngBytes,
                      ],
                    }
                  : null,
              },
            };
            const before = {
              apply: state.core.applyDeltas.mock.calls.length,
              render: state.core.render.mock.calls.length,
              export: state.typedExport?.exportNode.mock.calls.length ?? 0,
            };
            const succeeded = await perform(
              sessions[action.session],
              state,
              model,
              action.kind,
            );
            expect(succeeded).toBe(expected);
            if (!succeeded) expect(model).toEqual(beforeModel);
            expect(
              state.core.applyDeltas.mock.calls.length - before.apply,
            ).toBe(succeeded && action.kind === 'apply' ? 1 : 0);
            expect(state.core.render.mock.calls.length - before.render).toBe(
              succeeded && action.kind === 'settle' ? 1 : 0,
            );
            expect(
              (state.typedExport?.exportNode.mock.calls.length ?? 0) -
                before.export,
            ).toBe(succeeded && action.kind === 'export' ? 1 : 0);
            expect({
              apply: other.core.applyDeltas.mock.calls.length,
              render: other.core.render.mock.calls.length,
              export: other.typedExport?.exportNode.mock.calls.length ?? 0,
              decode: other.decoder.decode.mock.calls.length,
              decoderDispose: other.decoder.dispose.mock.calls.length,
              internedIds: other.serializer?.internedId.mock.calls.length ?? 0,
              compose: other.composer.compose.mock.calls.length,
              teardown: other.core.teardown.mock.calls.length,
              serializerDispose:
                other.serializer?.dispose.mock.calls.length ?? 0,
              canvas: [other.canvas.width, other.canvas.height] as const,
              model: {
                ...models[action.session === 0 ? 1 : 0],
                exported: models[action.session === 0 ? 1 : 0].exported
                  ? {
                      ...models[action.session === 0 ? 1 : 0].exported,
                      pngBytes: [
                        ...models[action.session === 0 ? 1 : 0].exported!
                          .pngBytes,
                      ],
                    }
                  : null,
              },
            }).toEqual(beforeOther);
            expect(state.core.teardown.mock.calls.length).toBeLessThanOrEqual(
              1,
            );
            expect(
              state.serializer?.dispose.mock.calls.length ?? 0,
            ).toBeLessThanOrEqual(1);
          }
          await Promise.all(
            sessions.map(async (session) => {
              try {
                await session.dispose();
              } catch (error) {
                void error;
              }
            }),
          );
        },
      ),
      { numRuns: 50 },
    );
  });

  it('settles aborted creation before a pending load and tears down a late core exactly once', async () => {
    const load =
      deferred<
        Awaited<
          ReturnType<
            NonNullable<DetachedRenderCoreHostDependencies['loadCore']>
          >
        >
      >();
    const teardown = vi.fn();
    const decoderDispose = vi.fn();
    const canvas = { width: 0, height: 0 };
    const factory = createDetachedRenderCoreHost({
      createCanvas: () => canvas as HTMLCanvasElement,
      createResourceDecoder: () => ({
        decode: vi.fn(),
        dispose: decoderDispose,
      }),
      loadCore: () => load.promise,
    });
    const abort = new AbortController();
    const add = vi.spyOn(abort.signal, 'addEventListener');
    const remove = vi.spyOn(abort.signal, 'removeEventListener');
    const pending = factory.createSession(
      abort.signal,
    ) as Promise<SceneRasterizerHostSessionV1>;
    abort.abort();
    const outcome = await settledWithinMicrotasks(pending);
    expect(outcome).toMatchObject({
      status: 'rejected',
      error: { name: 'AbortError' },
    });
    expect(add).toHaveBeenCalled();
    expect(remove).toHaveBeenCalled();
    load.resolve({
      rendererBuildId: 'a'.repeat(64),
      rasterExport: {},
      registerFont: vi.fn(),
      registerAsset: vi.fn(),
      registerAssetRgba: vi.fn(),
      resizeSurface: vi.fn(() => 0),
      setViewport: vi.fn(),
      setBackground: vi.fn(),
      applyDeltas: vi.fn(() => 0),
      nodeExportGeometry: vi.fn(() => null),
      render: vi.fn(() => 0),
      isContextLost: vi.fn(() => false),
      teardown,
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(teardown).toHaveBeenCalledOnce();
    expect(decoderDispose).toHaveBeenCalledOnce();
    expect(canvas).toEqual({ width: 0, height: 0 });
  });

  it('rejects a concurrent register without starting a second decoder operation', async () => {
    const harness = createHarness();
    const states = harness.states;
    const session = await harness.factory.createSession(
      new AbortController().signal,
    );
    const pendingDecode = deferred<DecodedCandidateResources>();
    harness.states[0]!.decoder.decode.mockReturnValueOnce(
      pendingDecode.promise,
    );
    const input = {
      graph: states[0]!.graph,
      requiredResources: [],
      source: SOURCE,
      signal: new AbortController().signal,
      remainingMs: 100,
    };
    const first = session.readiness.registerResources(input);
    await expect(session.readiness.registerResources(input)).rejects.toThrow(
      'operation',
    );
    expect(harness.states[0]!.decoder.decode).toHaveBeenCalledOnce();
    pendingDecode.resolve(EMPTY_DECODED);
    await expect(first).resolves.toEqual([]);
  });

  it('settles an aborted pending register and removes its listener without advancing readiness', async () => {
    const harness = createHarness();
    const states = harness.states;
    const session = await harness.factory.createSession(
      new AbortController().signal,
    );
    const pendingDecode = deferred<DecodedCandidateResources>();
    harness.states[0]!.decoder.decode.mockReturnValueOnce(
      pendingDecode.promise,
    );
    const abort = new AbortController();
    const add = vi.spyOn(abort.signal, 'addEventListener');
    const remove = vi.spyOn(abort.signal, 'removeEventListener');
    const pending = session.readiness.registerResources({
      graph: states[0]!.graph,
      requiredResources: [],
      source: SOURCE,
      signal: abort.signal,
      remainingMs: 100,
    });
    abort.abort();
    expect(
      await settledWithinMicrotasks(Promise.resolve(pending)),
    ).toMatchObject({
      status: 'rejected',
      error: { name: 'AbortError' },
    });
    expect(add).toHaveBeenCalled();
    expect(remove).toHaveBeenCalled();
    pendingDecode.resolve(EMPTY_DECODED);
    await Promise.resolve();
    await expect(
      session.readiness.applySnapshot({
        selection: { rootIds: [harness.states[0]!.rootId] },
        viewport: VIEWPORT,
        signal: new AbortController().signal,
        remainingMs: 100,
      }),
    ).rejects.toThrow();
    expect(harness.states[0]!.core.applyDeltas).not.toHaveBeenCalled();
  });

  it('settles a pending export on disposal and removes its abort listener', async () => {
    const { sessions, states } = await prepareTwoSessions();
    const session = sessions[0]!;
    await session.readiness.registerResources({
      graph: states[0]!.graph,
      requiredResources: [],
      source: SOURCE,
      signal: new AbortController().signal,
      remainingMs: 100,
    });
    await session.readiness.prepareGeometry({
      signal: new AbortController().signal,
      remainingMs: 100,
    });
    await session.readiness.applySnapshot({
      selection: { rootIds: [states[0]!.rootId] },
      viewport: VIEWPORT,
      signal: new AbortController().signal,
      remainingMs: 100,
    });
    await session.readiness.settleRender({
      budget: { maxFrames: 1, maxWallTimeMs: 10 },
      signal: new AbortController().signal,
    });
    const pendingExport = deferred<ExportResult>();
    states[0]!.nextExport = pendingExport.promise;
    const signal = new AbortController().signal;
    const add = vi.spyOn(signal, 'addEventListener');
    const remove = vi.spyOn(signal, 'removeEventListener');
    const pending = session.capture.exportChannel.exportNode(
      states[0]!.rootId,
      {
        scale: 1,
        format: 'png',
        contentsOnly: true,
        bounds: { width: 2, height: 2 },
        signal,
      },
    ) as Promise<ExportResult>;
    await session.dispose();
    const outcome = await settledWithinMicrotasks(pending);
    expect(outcome).toMatchObject({ status: 'rejected' });
    expect(add).toHaveBeenCalled();
    expect(remove).toHaveBeenCalled();
    pendingExport.resolve(exportOk(new Uint8Array([1]), EMPTY_REPORT));
    await Promise.resolve();
    expect(states[0]!.composer.compose).not.toHaveBeenCalled();
  });

  it.each(['dispose', 'context-loss'] as const)(
    'settles a pending composition on %s, aborts the forwarded signal, and suppresses late success',
    async (boundary) => {
      const { sessions, states } = await prepareTwoSessions();
      const session = sessions[0]!;
      await session.readiness.registerResources({
        graph: states[0]!.graph,
        requiredResources: [],
        source: SOURCE,
        signal: new AbortController().signal,
        remainingMs: 100,
      });
      await session.readiness.prepareGeometry({
        signal: new AbortController().signal,
        remainingMs: 100,
      });
      await session.readiness.applySnapshot({
        selection: { rootIds: [states[0]!.rootId] },
        viewport: VIEWPORT,
        signal: new AbortController().signal,
        remainingMs: 100,
      });
      await session.readiness.settleRender({
        budget: { maxFrames: 1, maxWallTimeMs: 10 },
        signal: new AbortController().signal,
      });
      const exported = await session.capture.exportChannel.exportNode(
        states[0]!.rootId,
        {
          scale: 1,
          format: 'png',
          contentsOnly: true,
          bounds: { width: 2, height: 2 },
        },
      );
      if (!exported.ok) throw new Error('test export unexpectedly failed');
      const pendingCompose = deferred<{
        pngBytes: Uint8Array;
        width: number;
        height: number;
        diagnostics: readonly [];
      }>();
      states[0]!.composer.compose.mockReturnValueOnce(pendingCompose.promise);
      const signal = new AbortController().signal;
      const add = vi.spyOn(signal, 'addEventListener');
      const remove = vi.spyOn(signal, 'removeEventListener');
      const pending = session.capture.composePng(
        [
          {
            rootId: states[0]!.rootId,
            pngBytes: exported.bytes,
            report: exported.report,
          },
        ],
        VIEWPORT,
        signal,
      ) as Promise<Awaited<ReturnType<typeof session.capture.composePng>>>;
      const forwardedSignal = states[0]!.composer.compose.mock.calls[0]![0]
        .signal as AbortSignal;
      expect(forwardedSignal).not.toBe(signal);
      expect(forwardedSignal.aborted).toBe(false);
      if (boundary === 'dispose') await session.dispose();
      else states[0]!.callbacks.onContextLost?.();
      expect(await settledWithinMicrotasks(pending)).toMatchObject({
        status: 'rejected',
      });
      expect(forwardedSignal.aborted).toBe(true);
      expect(add).toHaveBeenCalled();
      expect(remove).toHaveBeenCalled();
      pendingCompose.resolve({
        pngBytes: new Uint8Array([137, 80, 78, 71]),
        width: 4,
        height: 4,
        diagnostics: Object.freeze([]),
      });
      await Promise.resolve();
      await session.dispose();
      expect(states[0]!.core.teardown).toHaveBeenCalledOnce();
    },
  );

  it.each([
    ['non-finite', [Number.NaN]],
    ['decreasing', [10, 9]],
  ] as const)(
    'makes a %s settle clock terminal before rendering',
    async (_name, readings) => {
      const harness = createHarness();
      const states = harness.states;
      const session = await harness.factory.createSession(
        new AbortController().signal,
      );
      await session.readiness.registerResources({
        graph: states[0]!.graph,
        requiredResources: [],
        source: SOURCE,
        signal: new AbortController().signal,
        remainingMs: 100,
      });
      await session.readiness.prepareGeometry({
        signal: new AbortController().signal,
        remainingMs: 100,
      });
      await session.readiness.applySnapshot({
        selection: { rootIds: [harness.states[0]!.rootId] },
        viewport: VIEWPORT,
        signal: new AbortController().signal,
        remainingMs: 100,
      });
      let index = 0;
      harness.setClock(() => readings[Math.min(index++, readings.length - 1)]!);
      await expect(
        session.readiness.settleRender({
          budget: { maxFrames: 1, maxWallTimeMs: 10 },
          signal: new AbortController().signal,
        }),
      ).rejects.toThrow('clock');
      expect(harness.states[0]!.core.render).not.toHaveBeenCalled();
      await expect(
        session.capture.exportChannel.exportNode(harness.states[0]!.rootId, {
          scale: 1,
          format: 'png',
          contentsOnly: true,
          bounds: { width: 2, height: 2 },
        }),
      ).rejects.toThrow();
    },
  );

  it.each([
    ['invalid build id', false],
    ['partial composer construction', true],
  ] as const)(
    'cleans up %s failure before exposing a session',
    async (_name, composerThrows) => {
      const teardown = vi.fn();
      const decoderDispose = vi.fn();
      const canvas = { width: 0, height: 0 };
      const factory = createDetachedRenderCoreHost({
        createCanvas: () => canvas as HTMLCanvasElement,
        createResourceDecoder: () => ({
          decode: vi.fn(),
          dispose: decoderDispose,
        }),
        createPngComposer: () => {
          if (composerThrows) throw new Error('composer construction failed');
          return { compose: vi.fn() };
        },
        loadCore: async () => ({
          rendererBuildId: composerThrows ? 'a'.repeat(64) : 'not-a-build-id',
          rasterExport: {},
          registerFont: vi.fn(),
          registerAsset: vi.fn(),
          registerAssetRgba: vi.fn(),
          resizeSurface: vi.fn(() => 0),
          setViewport: vi.fn(),
          setBackground: vi.fn(),
          applyDeltas: vi.fn(() => 0),
          nodeExportGeometry: vi.fn(() => null),
          render: vi.fn(() => 0),
          isContextLost: vi.fn(() => false),
          teardown,
        }),
      });
      const outcome = await factory
        .createSession(new AbortController().signal)
        .then(
          async (session) => {
            await session.dispose();
            return 'resolved';
          },
          () => 'rejected',
        );
      expect(outcome).toBe('rejected');
      expect(decoderDispose).toHaveBeenCalledOnce();
      expect(teardown).toHaveBeenCalledOnce();
      expect(canvas).toEqual({ width: 0, height: 0 });
    },
  );

  it('attempts every owned cleanup exactly once and preserves the first cleanup error', async () => {
    const harness = createHarness();
    const states = harness.states;
    const session = await harness.factory.createSession(
      new AbortController().signal,
    );
    await session.readiness.registerResources({
      graph: states[0]!.graph,
      requiredResources: [],
      source: SOURCE,
      signal: new AbortController().signal,
      remainingMs: 100,
    });
    await session.readiness.prepareGeometry({
      signal: new AbortController().signal,
      remainingMs: 100,
    });
    await session.readiness.applySnapshot({
      selection: { rootIds: [harness.states[0]!.rootId] },
      viewport: VIEWPORT,
      signal: new AbortController().signal,
      remainingMs: 100,
    });
    const state = harness.states[0]!;
    state.decoder.dispose.mockImplementationOnce(() => {
      throw new Error('decoder first');
    });
    state.serializer.dispose.mockImplementationOnce(() => {
      throw new Error('serializer second');
    });
    state.core.teardown.mockImplementationOnce(() => {
      throw new Error('core third');
    });
    let width = state.canvas.width;
    let height = state.canvas.height;
    const reset: string[] = [];
    Object.defineProperties(state.canvas, {
      width: {
        configurable: true,
        get: () => width,
        set: (value: number) => {
          if (value === 0) {
            reset.push('width');
            throw new Error('width fourth');
          }
          width = value;
        },
      },
      height: {
        configurable: true,
        get: () => height,
        set: (value: number) => {
          if (value === 0) reset.push('height');
          height = value;
        },
      },
    });
    expect(() => session.dispose()).toThrow('decoder first');
    expect(session.dispose()).toBeUndefined();
    expect(state.decoder.dispose).toHaveBeenCalledOnce();
    expect(state.serializer.dispose).toHaveBeenCalledOnce();
    expect(state.core.teardown).toHaveBeenCalledOnce();
    expect(reset).toEqual(['width', 'height']);
    expect(height).toBe(0);
  });
});
