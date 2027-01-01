import { capturePreparedScene } from '@repo/renderer/render-core/capture';
import { MAX_TEXT_MEASUREMENT_BYTES_PER_PASS } from '@repo/renderer/geometry-projection';
import { createNativeSceneComponentContext } from '@repo/engine/serialization';
import { LocalScene, type SceneGraph } from '@repo/engine/scene';
import type {
  ExportElementOutcome,
  ExportReport,
  ExportResult,
} from '@repo/engine/export';
import {
  type CandidateRendererIdentityV1,
  type CandidateRenderDiagnosticV1,
  type CandidateRenderGeometryResultV1,
  createRenderCoreExportChannel,
  type ExportChannel,
  type ExportNodeIdResolver,
  type ExportNodeOptions,
  type SceneRasterizerApplySnapshotInputV1,
  type SceneRasterizerApplySnapshotResultV1,
  type SceneRasterizerHostFactoryV1,
  type SceneRasterizerHostSessionV1,
  type SceneRasterizerPrepareGeometryInputV1,
  type SceneRasterizerRegisterResourcesInputV1,
  type SceneRasterizerSettleRenderInputV1,
  type SceneRasterizerViewportV1,
  prepareCandidateRenderGeometryWithMetrics,
} from '@repo/renderer';
import type { TextLayoutMetricsProvider } from '@repo/renderer/text-metrics';
import { createTextLayoutMetricsChannel } from '@repo/renderer/render-core/readback/TextLayoutMetricsChannel';
import {
  DeltaSerializerV2,
  type SerializerPrograms,
} from '@repo/renderer/render-core/delta/DeltaSerializerV2';
import {
  createScenePrograms,
  programNotDrawnDiagnostic,
  programRenderDiagnostics,
  type ProgramNotDrawn,
  type ScenePrograms,
  type SceneProgramRegistration,
} from '@repo/renderer/render-core/channels/scenePrograms';
import { sha256Bytes } from '@repo/shared';
import {
  createCandidateResourceDecoder,
  type CandidateResourceDecoder,
  type DecodedCandidateResources,
  createDetachedPngComposer,
  resolveDetachedRasterPlacement,
  type DetachedPngComposer,
} from '@repo/renderer/render-core/browserCandidateRuntime';
import { loadRenderCore, type LoadedRenderCore } from '../loadRenderCore.web';

interface DetachedCoreCallbacks {
  readonly onContextLost?: () => void;
  readonly onContextRestored?: (ok: boolean) => void;
}

type DetachedCore = Pick<
  LoadedRenderCore,
  | 'rendererBuildId'
  | 'textLayoutMetrics'
  | 'rasterExport'
  | 'registerFont'
  | 'registerAsset'
  | 'registerAssetRgba'
  | 'registerProgram'
  | 'takeProgramDiagnostics'
  | 'resizeSurface'
  | 'setViewport'
  | 'setBackground'
  | 'applyDeltas'
  | 'nodeExportGeometry'
  | 'render'
  | 'isContextLost'
  | 'teardown'
>;

interface DetachedSerializer {
  serializeBulk(): ArrayBuffer;
  resolveFontId(family: string, weight: number, italic: boolean): number;
  resolveFontFaceId(
    family: string,
    weight: number,
    italic: boolean,
    subsetTag?: string,
  ): number;
  resolveAssetId(id: string): number;
  internedId(id: string): number | undefined;
  nodeIdsOf(wireIds: ReadonlySet<number>): ReadonlyMap<number, string>;
  dispose(): void;
}

export interface DetachedRenderCoreHostDependencies {
  readonly createCanvas: () => HTMLCanvasElement;
  readonly loadCore: (
    canvas: HTMLCanvasElement,
    callbacks: DetachedCoreCallbacks,
  ) => Promise<DetachedCore>;
  readonly createResourceDecoder: () => CandidateResourceDecoder;
  readonly createLocalScene: (graph: SceneGraph) => unknown;
  readonly createSerializer: (
    graph: SceneGraph,
    localScene: unknown,
    textLayoutMetrics: TextLayoutMetricsProvider,
    programs: SerializerPrograms,
  ) => DetachedSerializer;
  readonly createExportChannel: (
    rasterExport: DetachedCore['rasterExport'],
    resolveId: ExportNodeIdResolver,
  ) => ExportChannel;
  readonly createPngComposer: () => DetachedPngComposer;
  readonly prepareCandidateGeometry: (
    graph: SceneGraph,
    provider: TextLayoutMetricsProvider,
  ) => CandidateRenderGeometryResultV1;
  readonly now: () => number;
}

const defaultDependencies: DetachedRenderCoreHostDependencies = {
  createCanvas: () => document.createElement('canvas'),
  loadCore: (canvas, callbacks) => loadRenderCore(canvas, callbacks),
  createResourceDecoder: () => createCandidateResourceDecoder(),
  createLocalScene: (graph) => new LocalScene(graph),
  createSerializer: (graph, localScene, textLayoutMetrics, programs) =>
    new DeltaSerializerV2(
      graph,
      localScene as LocalScene,
      createNativeSceneComponentContext(graph),
      undefined,
      undefined,
      () => textLayoutMetrics,
      MAX_TEXT_MEASUREMENT_BYTES_PER_PASS,
      undefined,
      programs,
    ),
  createExportChannel: (rasterExport, resolveId) =>
    createRenderCoreExportChannel(rasterExport, resolveId),
  createPngComposer: () => createDetachedPngComposer(),
  prepareCandidateGeometry: prepareCandidateRenderGeometryWithMetrics,
  now: () => performance.now(),
};

function abortError(): DOMException {
  return new DOMException(
    'Detached render-core operation aborted.',
    'AbortError',
  );
}

function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

function awaitAbortable<T>(
  promise: Promise<T>,
  signals: readonly AbortSignal[],
  boundaryError: () => Error,
  onLate?: (value: T) => void,
): Promise<T> {
  if (signals.some((signal) => signal.aborted))
    return Promise.reject(boundaryError());
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const onAbort = (): void => finishFailure(boundaryError());
    const cleanup = (): void => {
      for (const signal of signals)
        signal.removeEventListener('abort', onAbort);
    };
    const finishFailure = (error: unknown): void => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };
    const finishSuccess = (value: T): void => {
      if (settled) {
        try {
          onLate?.(value);
        } catch {
          // Late cleanup is best-effort and never escapes as an unhandled rejection.
        }
        return;
      }
      settled = true;
      cleanup();
      resolve(value);
    };
    for (const signal of signals)
      signal.addEventListener('abort', onAbort, { once: true });
    void promise.then(finishSuccess, finishFailure);
    if (signals.some((signal) => signal.aborted))
      finishFailure(boundaryError());
  });
}

function resetCanvas(
  canvas: { width: number; height: number },
  firstError?: unknown,
): unknown {
  let retainedError = firstError;
  try {
    canvas.width = 0;
  } catch (error) {
    retainedError ??= error;
  }
  try {
    canvas.height = 0;
  } catch (error) {
    retainedError ??= error;
  }
  return retainedError;
}

function linkAbortSignals(signals: readonly AbortSignal[]): {
  readonly signal: AbortSignal;
  dispose(): void;
} {
  const controller = new AbortController();
  const onAbort = (): void => controller.abort();
  for (const signal of signals)
    signal.addEventListener('abort', onAbort, { once: true });
  if (signals.some((signal) => signal.aborted)) controller.abort();
  return {
    signal: controller.signal,
    dispose: () => {
      for (const signal of signals)
        signal.removeEventListener('abort', onAbort);
    },
  };
}

function cloneOutcome(outcome: ExportElementOutcome): ExportElementOutcome {
  if (outcome.kind === 'vector') {
    return Object.freeze({ kind: 'vector', nodeId: outcome.nodeId });
  }
  return Object.freeze({
    kind: outcome.kind,
    nodeId: outcome.nodeId,
    reason: Object.freeze({ ...outcome.reason }),
  });
}

function cloneReport(report: ExportReport): ExportReport {
  return Object.freeze({
    outcomes: Object.freeze(report.outcomes.map(cloneOutcome)),
  });
}

function reportsMatch(left: ExportReport, right: ExportReport): boolean {
  if (left.outcomes.length !== right.outcomes.length) return false;
  return left.outcomes.every((outcome, index) => {
    const other = right.outcomes[index];
    if (
      !other ||
      outcome.kind !== other.kind ||
      outcome.nodeId !== other.nodeId
    )
      return false;
    if (outcome.kind === 'vector' || other.kind === 'vector') {
      return outcome.kind === 'vector' && other.kind === 'vector';
    }
    return (
      outcome.reason.code === other.reason.code &&
      outcome.reason.detail === other.reason.detail
    );
  });
}

function viewportsMatch(
  left: SceneRasterizerViewportV1,
  right: SceneRasterizerViewportV1,
): boolean {
  return (
    left.width === right.width &&
    left.height === right.height &&
    left.scale === right.scale &&
    left.contentsOnly === right.contentsOnly &&
    left.maxOutputBytes === right.maxOutputBytes &&
    left.background.kind === right.background.kind &&
    (left.background.kind === 'transparent' ||
      (right.background.kind === 'solid' &&
        left.background.rgba === right.background.rgba))
  );
}

/**
 * Register program definitions with a core and answer one entry per
 * definition it did not take: refused (with the store's reason), or every
 * definition when the core has no program channel.
 */
function refusedPrograms(
  core: Pick<DetachedCore, 'registerProgram' | 'takeProgramDiagnostics'>,
  registrations: readonly SceneProgramRegistration[],
): ProgramNotDrawn[] {
  const refused: ProgramNotDrawn[] = [];
  for (const { programId, payload } of registrations) {
    if (!core.registerProgram) {
      refused.push({ programId, reason: 'this renderer cannot draw programs' });
      continue;
    }
    if (core.registerProgram(payload) === 0) continue;
    const wireId = new DataView(
      payload.buffer,
      payload.byteOffset,
      payload.byteLength,
    ).getUint32(0, true);
    const reason = core
      .takeProgramDiagnostics?.()
      .filter((entry) => entry.wireId === wireId)
      .at(-1)?.message;
    refused.push({
      programId,
      reason: reason ?? 'render-core refused the definition',
    });
  }
  return refused;
}

/**
 * Register a frozen scene's program definitions with its session core, and
 * answer one diagnostic per definition the core did not take. Its usages draw
 * nothing either way.
 */
function registerScenePrograms(
  core: Pick<DetachedCore, 'registerProgram' | 'takeProgramDiagnostics'>,
  registrations: readonly SceneProgramRegistration[],
): readonly CandidateRenderDiagnosticV1[] {
  return Object.freeze(
    refusedPrograms(core, registrations).map(({ programId, reason }) =>
      programNotDrawnDiagnostic(programId, reason),
    ),
  );
}

/**
 * A compile check in a render-core of its own: one 1×1 canvas and core,
 * registered with the definitions, read for refusals, and torn down. It never
 * touches the editor's canvas or a candidate session.
 */
async function compileProgramsInFreshCore(
  dependencies: DetachedRenderCoreHostDependencies,
  registrations: readonly SceneProgramRegistration[],
  signal: AbortSignal,
): Promise<readonly ProgramNotDrawn[]> {
  if (signal.aborted) throw abortError();
  const canvas = dependencies.createCanvas();
  canvas.width = 1;
  canvas.height = 1;
  let core: DetachedCore | undefined;
  let torn = false;
  const teardown = (target: DetachedCore): void => {
    if (torn) return;
    torn = true;
    target.teardown();
  };
  try {
    core = await awaitAbortable(
      Promise.resolve(dependencies.loadCore(canvas, {})),
      [signal],
      abortError,
      (late) => teardown(late),
    );
    if (signal.aborted) throw abortError();
    if (!core.registerProgram)
      throw new Error('This renderer cannot compile programs.');
    // Diagnostics from loading are not this check's.
    core.takeProgramDiagnostics?.();
    return Object.freeze(refusedPrograms(core, registrations));
  } finally {
    let retained: unknown;
    try {
      if (core) teardown(core);
    } catch (error) {
      retained = error;
    }
    resetCanvas(canvas, retained);
  }
}

export function createDetachedRenderCoreHost(
  overrides: Partial<DetachedRenderCoreHostDependencies> = {},
): SceneRasterizerHostFactoryV1 {
  const dependencies = { ...defaultDependencies, ...overrides };

  return Object.freeze({
    compilePrograms: (
      registrations: readonly SceneProgramRegistration[],
      signal: AbortSignal,
    ) => compileProgramsInFreshCore(dependencies, registrations, signal),
    async createSession(
      initialSignal: AbortSignal,
    ): Promise<SceneRasterizerHostSessionV1> {
      if (initialSignal.aborted) throw abortError();
      const canvas = dependencies.createCanvas();
      let decoder: CandidateResourceDecoder | undefined;
      let core: DetachedCore | undefined;
      let decoderDisposed = false;
      let coreTornDown = false;
      let terminal: Error | null = null;
      let disposed = false;
      const lifetime = new AbortController();
      let stage:
        | 'created'
        | 'resources-ready'
        | 'geometry-ready'
        | 'snapshot-applied'
        | 'full' = 'created';
      let settleUsed = false;
      let resources: DecodedCandidateResources | null = null;
      let serializer: DetachedSerializer | null = null;
      /** The candidate scene's program definitions, registered with this session's core. */
      let scenePrograms: ScenePrograms | null = null;
      /** One diagnostic per definition the core refused, carried on the snapshot result. */
      let programsNotDrawn: readonly CandidateRenderDiagnosticV1[] =
        Object.freeze([]);
      let registeredGraph: SceneGraph | null = null;
      let candidateMetrics: TextLayoutMetricsProvider | null = null;
      let selectedRootIds: readonly string[] = Object.freeze([]);
      let appliedViewport: SceneRasterizerViewportV1 | null = null;
      let operationActive = false;
      let composeUsed = false;
      const retainedGeometry = new Map<
        string,
        Readonly<{
          deviceLeft: number;
          deviceTop: number;
          deviceWidth: number;
          deviceHeight: number;
        }>
      >();
      const exportFacts = new Map<
        string,
        Readonly<{
          digest: string;
          report: ExportReport;
        }>
      >();

      const disposeDecoder = (): void => {
        if (decoderDisposed || decoder === undefined) return;
        decoderDisposed = true;
        decoder.dispose();
      };
      const teardownCore = (target = core): void => {
        if (coreTornDown || target === undefined) return;
        coreTornDown = true;
        target.teardown();
      };
      const cleanupOwned = (firstError?: unknown): unknown => {
        let retainedError = firstError;
        for (const cleanup of [disposeDecoder, teardownCore]) {
          try {
            cleanup();
          } catch (error) {
            retainedError ??= error;
          }
        }
        return resetCanvas(canvas, retainedError);
      };
      const markTerminal = (message: string): void => {
        terminal ??= new Error(message);
        lifetime.abort();
      };
      const callbacks: DetachedCoreCallbacks = {
        onContextLost: () =>
          markTerminal('Detached render-core context was lost.'),
        onContextRestored: (ok) => {
          if (!ok) markTerminal('Detached render-core context restore failed.');
        },
      };

      try {
        canvas.width = 1;
        canvas.height = 1;
        decoder = dependencies.createResourceDecoder();
        const pendingCore = Promise.resolve(
          dependencies.loadCore(canvas, callbacks),
        );
        core = await awaitAbortable(
          pendingCore,
          [initialSignal, lifetime.signal],
          () => terminal ?? abortError(),
          (lateCore) => teardownCore(lateCore),
        );
        if (initialSignal.aborted || lifetime.signal.aborted) {
          throw terminal ?? abortError();
        }
        if (!/^[a-f0-9]{64}$/.test(core.rendererBuildId)) {
          throw new Error(
            'Detached render-core build id must be exactly 64 lowercase hex digits.',
          );
        }
      } catch (error) {
        cleanupOwned(error);
        throw error;
      }
      const sessionCore = core;
      const sessionDecoder = decoder!;

      const renderer: CandidateRendererIdentityV1 = Object.freeze({
        rendererId: 'render-core',
        buildId: `sha256:${sessionCore.rendererBuildId}`,
        backend: 'wasm-webgl2',
        colorProfile: 'srgb',
      });
      let pngComposer: DetachedPngComposer;
      try {
        pngComposer = dependencies.createPngComposer();
      } catch (error) {
        cleanupOwned(error);
        throw error;
      }
      let typedExportChannel: ExportChannel | null = null;

      const onInitialAbort = (): void => lifetime.abort();
      initialSignal.addEventListener('abort', onInitialAbort, { once: true });
      if (initialSignal.aborted) {
        lifetime.abort();
        const error = abortError();
        cleanupOwned(error);
        initialSignal.removeEventListener('abort', onInitialAbort);
        throw error;
      }

      const assertLive = (): void => {
        if (disposed)
          throw new Error('Detached render-core session is disposed.');
        if (terminal) throw terminal;
        if (lifetime.signal.aborted) throw abortError();
      };
      const assertSignal = (signal: AbortSignal): void => {
        if (signal.aborted) throw abortError();
      };
      const assertCoreAvailable = (): void => {
        assertLive();
        if (sessionCore.isContextLost()) {
          markTerminal('Detached render-core context is unavailable.');
          throw terminal!;
        }
      };
      const boundaryError = (signal?: AbortSignal): Error => {
        if (disposed)
          return new Error('Detached render-core session is disposed.');
        if (terminal) return terminal;
        if (signal?.aborted || lifetime.signal.aborted) return abortError();
        return new Error('Detached render-core operation was interrupted.');
      };
      const awaitOperation = <T>(
        promise: Promise<T>,
        signal?: AbortSignal,
      ): Promise<T> =>
        awaitAbortable(
          promise,
          signal ? [signal, lifetime.signal] : [lifetime.signal],
          () => boundaryError(signal),
        );
      const beginOperation = (): void => {
        if (operationActive) {
          throw new Error('Another detached render-core operation is active.');
        }
        operationActive = true;
      };

      const assertReadinessReceiver = (receiver: unknown): void => {
        if (receiver !== readiness) {
          throw new Error(
            'Detached render-core readiness method has a foreign receiver.',
          );
        }
      };

      const registerResources = async function (
        this: unknown,
        input: SceneRasterizerRegisterResourcesInputV1,
      ) {
        assertReadinessReceiver(this);
        assertLive();
        assertSignal(input.signal);
        if (stage !== 'created') {
          throw new Error(
            'registerResources is only legal once for a created session.',
          );
        }
        beginOperation();
        try {
          resources = await awaitOperation(
            Promise.resolve(sessionDecoder.decode(input)),
            input.signal,
          );
          assertLive();
          assertSignal(input.signal);
          const localScene = dependencies.createLocalScene(input.graph);
          const textLayoutMetrics = createTextLayoutMetricsChannel(
            sessionCore.textLayoutMetrics,
            (family, weight, italic) =>
              serializer!.resolveFontId(family, weight, italic),
          );
          candidateMetrics = textLayoutMetrics;
          scenePrograms = createScenePrograms(input.source.listPrograms());
          const nextSerializer = dependencies.createSerializer(
            input.graph,
            localScene,
            textLayoutMetrics,
            scenePrograms.serializer,
          );
          serializer = nextSerializer;
          registeredGraph = input.graph;
          for (const font of resources.fonts) {
            assertCoreAvailable();
            assertSignal(input.signal);
            const familyId = nextSerializer.resolveFontId(
              font.family,
              font.weight,
              font.style === 'italic',
            );
            const faceId = nextSerializer.resolveFontFaceId(
              font.family,
              font.weight,
              font.style === 'italic',
              font.subsetTag,
            );
            sessionCore.registerFont(familyId, faceId, font.bytes, {
              weight: font.weight,
              italic: font.style === 'italic',
              ...(font.isFallback ? { isFallback: true } : {}),
            });
          }
          for (const image of resources.images) {
            assertCoreAvailable();
            assertSignal(input.signal);
            sessionCore.registerAssetRgba(
              nextSerializer.resolveAssetId(image.id),
              image.rgba,
              image.width,
              image.height,
            );
          }
          // Before any delta: the snapshot's program usages name these numbers.
          assertCoreAvailable();
          assertSignal(input.signal);
          programsNotDrawn = registerScenePrograms(
            sessionCore,
            scenePrograms.registrations,
          );
          stage = 'resources-ready';
          return resources.acknowledgements;
        } catch (error) {
          terminal = asError(error);
          throw error;
        } finally {
          operationActive = false;
        }
      };

      const prepareGeometry = function (
        this: unknown,
        input: SceneRasterizerPrepareGeometryInputV1,
      ) {
        assertReadinessReceiver(this);
        assertCoreAvailable();
        assertSignal(input.signal);
        if (stage !== 'resources-ready' || serializer === null) {
          throw new Error(
            'prepareGeometry requires registered candidate resources.',
          );
        }
        if (
          'graph' in input &&
          (input as SceneRasterizerPrepareGeometryInputV1 & { graph?: unknown })
            .graph !== registeredGraph
        ) {
          throw new Error('prepareGeometry received a foreign graph.');
        }
        const result = dependencies.prepareCandidateGeometry(
          registeredGraph!,
          candidateMetrics!,
        );
        stage = 'geometry-ready';
        return result;
      };

      const applySnapshot = async function (
        this: unknown,
        input: SceneRasterizerApplySnapshotInputV1,
      ): Promise<SceneRasterizerApplySnapshotResultV1> {
        assertReadinessReceiver(this);
        assertCoreAvailable();
        assertSignal(input.signal);
        if (
          stage !== 'geometry-ready' ||
          resources === null ||
          serializer === null
        ) {
          throw new Error(
            'applySnapshot requires prepared candidate geometry.',
          );
        }
        if (
          'graph' in input &&
          (input as SceneRasterizerApplySnapshotInputV1 & { graph?: unknown })
            .graph !== registeredGraph
        ) {
          throw new Error('applySnapshot received a foreign graph.');
        }
        beginOperation();
        try {
          const nextSerializer = serializer;
          const bulk = nextSerializer.serializeBulk();

          assertCoreAvailable();
          assertSignal(input.signal);
          const width = Math.ceil(input.viewport.width * input.viewport.scale);
          const height = Math.ceil(
            input.viewport.height * input.viewport.scale,
          );
          canvas.width = width;
          canvas.height = height;
          const resizeStatus = sessionCore.resizeSurface(width, height);
          if (resizeStatus !== 0) {
            throw new Error(`resizeSurface returned ${resizeStatus}.`);
          }
          sessionCore.setViewport(
            0,
            0,
            input.viewport.scale,
            input.viewport.width,
            input.viewport.height,
            1,
          );
          sessionCore.setBackground(0, 0, 1);
          const applyStatus = sessionCore.applyDeltas(bulk);
          if (applyStatus !== 0)
            throw new Error(`applyDeltas returned ${applyStatus}.`);

          const rootBounds = input.selection.rootIds.map((rootId) => {
            assertCoreAvailable();
            assertSignal(input.signal);
            const internedId = nextSerializer.internedId(rootId);
            if (internedId === undefined) {
              throw new Error(
                `Selected root ${rootId} is not present in the serialized scene.`,
              );
            }
            if (input.fittedSelection) {
              // No per-root bake: a root may paint any distance outside the shared
              // window. Selection admission validates that window.
              return {
                rootId,
                bounds: {
                  width: input.viewport.width,
                  height: input.viewport.height,
                },
              };
            }
            const geometry = sessionCore.nodeExportGeometry(
              internedId,
              input.viewport.scale,
              input.viewport.contentsOnly,
            );
            if (!geometry) {
              throw new Error(
                `Exact export geometry is unavailable for root ${rootId}.`,
              );
            }
            retainedGeometry.set(
              rootId,
              Object.freeze(
                resolveDetachedRasterPlacement(
                  registeredGraph!,
                  rootId,
                  geometry,
                  input.viewport.scale,
                ),
              ),
            );
            return Object.freeze({
              rootId,
              bounds: Object.freeze({
                width: geometry.deviceWidth / input.viewport.scale,
                height: geometry.deviceHeight / input.viewport.scale,
              }),
            });
          });
          selectedRootIds = Object.freeze([...input.selection.rootIds]);
          appliedViewport = input.viewport;
          stage = 'snapshot-applied';
          return Object.freeze({
            rootBounds: Object.freeze(rootBounds),
            diagnostics: programsNotDrawn,
          });
        } catch (error) {
          terminal = asError(error);
          throw error;
        } finally {
          operationActive = false;
        }
      };

      const settleRender = async function (
        this: unknown,
        input: SceneRasterizerSettleRenderInputV1,
      ) {
        assertReadinessReceiver(this);
        assertCoreAvailable();
        assertSignal(input.signal);
        if (stage !== 'snapshot-applied' || settleUsed) {
          throw new Error(
            'settleRender is legal exactly once after applySnapshot.',
          );
        }
        if (
          !Number.isSafeInteger(input.budget.maxFrames) ||
          input.budget.maxFrames <= 0 ||
          !Number.isFinite(input.budget.maxWallTimeMs) ||
          input.budget.maxWallTimeMs <= 0
        ) {
          throw new Error(
            'Detached render settle budget must be finite and positive.',
          );
        }
        beginOperation();
        settleUsed = true;
        try {
          let previousClock = dependencies.now();
          if (!Number.isFinite(previousClock)) {
            throw new Error('Detached render settle clock must be finite.');
          }
          const start = previousClock;
          const readClock = (): number => {
            const value = dependencies.now();
            if (!Number.isFinite(value) || value < previousClock) {
              throw new Error(
                'Detached render settle clock must be finite and monotonic.',
              );
            }
            previousClock = value;
            return value;
          };
          let frames = 0;
          for (;;) {
            assertCoreAvailable();
            assertSignal(input.signal);
            const beforeFrame = readClock();
            const elapsedBefore = beforeFrame - start;
            if (
              frames >= input.budget.maxFrames ||
              elapsedBefore >= input.budget.maxWallTimeMs
            ) {
              return Object.freeze({
                status: 'exhausted' as const,
                frames,
                elapsedMs: elapsedBefore,
              });
            }
            const remaining = input.budget.maxWallTimeMs - elapsedBefore;
            const status = sessionCore.render(beforeFrame, remaining);
            frames += 1;
            assertCoreAvailable();
            assertSignal(input.signal);
            const elapsedAfter = readClock() - start;
            if (status !== 0 && status !== 1) {
              throw new Error(`render returned invalid status ${status}.`);
            }
            if (elapsedAfter >= input.budget.maxWallTimeMs) {
              return Object.freeze({
                status: 'exhausted' as const,
                frames,
                elapsedMs: elapsedAfter,
              });
            }
            if (status === 0) {
              stage = 'full';
              return Object.freeze({
                status: 'full' as const,
                frames,
                elapsedMs: elapsedAfter,
              });
            }
          }
        } catch (error) {
          terminal = asError(error);
          throw error;
        } finally {
          operationActive = false;
        }
      };

      const assertCaptureReady = (): void => {
        assertCoreAvailable();
        if (stage !== 'full' || appliedViewport === null) {
          throw new Error(
            'Detached render-core capture requires Full readiness.',
          );
        }
        if (operationActive) {
          throw new Error(
            'Another detached render-core capture operation is active.',
          );
        }
      };
      const exportNode = async function (
        this: unknown,
        rootId: string,
        options: ExportNodeOptions,
      ): Promise<ExportResult> {
        if (this !== exportChannel) {
          throw new Error(
            'Detached render-core export method has a foreign receiver.',
          );
        }
        assertCaptureReady();
        const signal = options.format === 'pdf' ? undefined : options.signal;
        if (signal) assertSignal(signal);
        const viewport = appliedViewport!;
        // A PDF is resolution independent: only the viewport's framing applies to it.
        const vector = options.format === 'pdf';
        const geometry = retainedGeometry.get(rootId);
        if (!geometry || !selectedRootIds.includes(rootId)) {
          throw new Error(
            `Root ${rootId} was not selected for detached capture.`,
          );
        }
        if (exportFacts.has(rootId)) {
          throw new Error(
            `Root ${rootId} already has a successful detached export.`,
          );
        }
        if (
          (options.format !== 'pdf' && options.scale !== viewport.scale) ||
          (options.contentsOnly ?? true) !== viewport.contentsOnly
        ) {
          throw new Error(
            'Detached root export options do not match the applied viewport.',
          );
        }
        const alignedBounds = Object.freeze({
          width: geometry.deviceWidth / viewport.scale,
          height: geometry.deviceHeight / viewport.scale,
        });
        if (
          options.format !== 'pdf' &&
          (options.bounds === undefined ||
            options.bounds.width !== alignedBounds.width ||
            options.bounds.height !== alignedBounds.height)
        ) {
          throw new Error(
            'Detached root export bounds do not match exact device geometry.',
          );
        }

        beginOperation();
        try {
          typedExportChannel ??= dependencies.createExportChannel(
            sessionCore.rasterExport,
            (candidateRootId) => {
              const generation = serializer;
              const id = generation?.internedId(candidateRootId);
              return id === undefined
                ? undefined
                : {
                    id,
                    generation,
                    nodeIdsOf: (wireIds: ReadonlySet<number>) =>
                      generation!.nodeIdsOf(wireIds),
                  };
            },
          );
          const result = await awaitOperation(
            Promise.resolve(
              typedExportChannel.exportNode(
                rootId,
                options.format === 'pdf'
                  ? options
                  : { ...options, bounds: alignedBounds },
              ),
            ),
            signal,
          );
          assertCoreAvailable();
          if (signal) assertSignal(signal);
          if (!result.ok) return result;
          if (!vector) {
            if (!result.geometry)
              throw new Error(
                'Detached node export is missing final artifact geometry.',
              );
            retainedGeometry.set(
              rootId,
              Object.freeze(
                resolveDetachedRasterPlacement(
                  registeredGraph!,
                  rootId,
                  result.geometry,
                  viewport.scale,
                ),
              ),
            );
          }
          const bytes = new Uint8Array(result.bytes);
          if (signal) assertSignal(signal);
          const digest = `sha256:${sha256Bytes(bytes)}`;
          if (signal) assertSignal(signal);
          exportFacts.set(
            rootId,
            Object.freeze({
              digest,
              report: cloneReport(result.report),
            }),
          );
          return Object.freeze({ ok: true, bytes, report: result.report });
        } finally {
          operationActive = false;
        }
      };

      const exportSelectionPng = async function (
        this: unknown,
        viewport: SceneRasterizerViewportV1,
        signal: AbortSignal,
        remainingMs: number,
      ) {
        if (this !== capture)
          throw new Error('Detached selection capture has a foreign receiver.');
        assertCaptureReady();
        assertSignal(signal);
        if (composeUsed || exportFacts.size !== 0)
          throw new Error(
            'Detached selection capture is legal once, before individual exports.',
          );
        if (!viewportsMatch(viewport, appliedViewport!))
          throw new Error(
            'Detached selection capture viewport does not match the applied viewport.',
          );
        composeUsed = true;
        beginOperation();
        const linkedSignal = linkAbortSignals([signal, lifetime.signal]);
        try {
          typedExportChannel ??= dependencies.createExportChannel(
            sessionCore.rasterExport,
            (candidateRootId) => {
              const generation = serializer;
              const id = generation?.internedId(candidateRootId);
              return id === undefined
                ? undefined
                : {
                    id,
                    generation,
                    nodeIdsOf: (wireIds: ReadonlySet<number>) =>
                      generation!.nodeIdsOf(wireIds),
                  };
            },
          );
          const result = await awaitOperation(
            capturePreparedScene({
              kind: 'selection',
              channel: typedExportChannel,
              composer: pngComposer,
              rootIds: selectedRootIds,
              viewport,
              signal: linkedSignal.signal,
              remainingMs,
            }),
            signal,
          );
          assertCoreAvailable();
          assertSignal(signal);
          return {
            pngBytes: result.bytes,
            width: result.width,
            height: result.height,
            diagnostics: [
              ...result.diagnostics,
              ...programRenderDiagnostics(
                scenePrograms?.registrations ?? [],
                sessionCore.takeProgramDiagnostics?.() ?? [],
              ),
            ],
          };
        } finally {
          linkedSignal.dispose();
          operationActive = false;
        }
      };

      const composePng = async function (
        this: unknown,
        roots: Parameters<
          SceneRasterizerHostSessionV1['capture']['composePng']
        >[0],
        viewport: SceneRasterizerViewportV1,
        signal: AbortSignal,
      ) {
        if (this !== capture) {
          throw new Error(
            'Detached render-core compose method has a foreign receiver.',
          );
        }
        assertCaptureReady();
        assertSignal(signal);
        if (composeUsed)
          throw new Error('Detached PNG composition is legal exactly once.');
        if (!viewportsMatch(viewport, appliedViewport!)) {
          throw new Error(
            'Detached PNG compose viewport does not match the applied viewport.',
          );
        }
        if (roots.length !== selectedRootIds.length) {
          throw new Error(
            'Detached PNG composition requires every selected root in exact order.',
          );
        }
        const composerRoots = roots.map((root, index) => {
          const selectedRootId = selectedRootIds[index];
          if (root.rootId !== selectedRootId) {
            throw new Error(
              'Detached PNG roots do not match exact selected order.',
            );
          }
          const fact = exportFacts.get(root.rootId);
          const geometry = retainedGeometry.get(root.rootId);
          if (!fact || !geometry) {
            throw new Error(
              `Root ${root.rootId} has no successful export fact.`,
            );
          }
          assertSignal(signal);
          const bytes = new Uint8Array(root.pngBytes);
          const digest = `sha256:${sha256Bytes(bytes)}`;
          assertSignal(signal);
          if (
            fact.report.outcomes.length !== 0 ||
            root.report.outcomes.length !== 0 ||
            digest !== fact.digest ||
            !reportsMatch(root.report, fact.report)
          ) {
            throw new Error(
              `Root ${root.rootId} does not match its successful export fact.`,
            );
          }
          return Object.freeze({
            rootId: root.rootId,
            pngBytes: bytes,
            geometry,
          });
        });

        composeUsed = true;
        beginOperation();
        const linkedSignal = linkAbortSignals([signal, lifetime.signal]);
        try {
          const result = await awaitOperation(
            Promise.resolve(
              pngComposer.compose({
                roots: Object.freeze(composerRoots),
                viewport,
                signal: linkedSignal.signal,
              }),
            ),
            signal,
          );
          assertCoreAvailable();
          assertSignal(signal);
          return {
            ...result,
            diagnostics: [
              ...result.diagnostics,
              ...programRenderDiagnostics(
                scenePrograms?.registrations ?? [],
                sessionCore.takeProgramDiagnostics?.() ?? [],
              ),
            ],
          };
        } finally {
          linkedSignal.dispose();
          operationActive = false;
        }
      };

      const exportChannel = Object.freeze({ exportNode });
      const capture = Object.freeze({
        exportChannel,
        composePng,
        exportSelectionPng,
      });

      const dispose = (): void => {
        if (disposed) return;
        disposed = true;
        initialSignal.removeEventListener('abort', onInitialAbort);
        lifetime.abort();
        let firstError: unknown;
        for (const cleanup of [
          disposeDecoder,
          () => serializer?.dispose(),
          () => scenePrograms?.dispose(),
          teardownCore,
          () => {
            retainedGeometry.clear();
            exportFacts.clear();
            selectedRootIds = Object.freeze([]);
            appliedViewport = null;
            resources = null;
            registeredGraph = null;
          },
        ]) {
          try {
            cleanup();
          } catch (error) {
            firstError ??= error;
          }
        }
        firstError = resetCanvas(canvas, firstError);
        if (firstError !== undefined) throw firstError;
      };

      const readiness = Object.freeze({
        registerResources,
        prepareGeometry,
        applySnapshot,
        settleRender,
      });

      return Object.freeze({
        renderer,
        readiness,
        capture,
        dispose,
      });
    },
  });
}
