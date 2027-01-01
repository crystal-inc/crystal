import { capturePreparedScene } from '@repo/renderer/render-core/capture';
import { devTrace, devTraceId } from '@repo/shared';
import { MAX_TEXT_MEASUREMENT_BYTES_PER_PASS } from '@repo/renderer/geometry-projection';
import { createNativeSceneComponentContext } from '@repo/engine/serialization';
import { invoke as tauriInvoke } from '../invokeCommand';
import { LocalScene, type SceneGraph } from '@repo/engine/scene';
import type {
  ExportElementOutcome,
  ExportReport,
  ExportResult,
  RasterExportGeometry,
} from '@repo/engine/export';
import {
  type CandidateRenderDiagnosticV1,
  type CandidateRenderGeometryResultV1,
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
import {
  createExportChannel,
  type ExportRequest,
  type ExportTicket,
  type ExportTransport,
  type TransportOutcome,
  decodeNativePdfExportFrame,
} from '@repo/renderer/render-core/readback/ExportChannel';
import {
  createCandidateResourceDecoder,
  createDetachedPngComposer,
  resolveDetachedRasterPlacement,
  type CandidateResourceDecoder,
  type DecodedCandidateResources,
  type DetachedPngComposer,
} from '@repo/renderer/render-core/browserCandidateRuntime';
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
import { encodeTextFallbackFontFlag } from '@repo/renderer/render-core/channels/registerFont';
import { createTextLayoutMetricsChannel } from '@repo/renderer/render-core/readback/TextLayoutMetricsChannel';
import {
  createNativeTextMeasurementCore,
  type NativeTextMeasurementCore,
} from '../render-core/textMeasurementCore';
import { createCacheScope, sha256Bytes } from '@repo/shared';
import {
  buildBackgroundRequest,
  buildCreateSessionRequest,
  buildExportRequest,
  buildPdfExportRequest,
  buildSelectionExportRequest,
  buildGeometryRequest,
  buildResizeSurfaceRequest,
  buildSessionRequest,
  buildViewportRequest,
  detachedViewportDeviceSize,
  buildWaitRequest,
  DETACHED_RENDERER_COMMANDS,
  extractDetachedSessionId,
  packApplyDeltas,
  packRegisterAssetRgba,
  packRegisterProgram,
  parseDetachedProgramRegistration,
  packRegisterFont,
  parseDetachedCreateResponse,
  parseDetachedExportResponse,
  parseDetachedGeometryResponse,
  parseDetachedSettleResponse,
  validateDetachedApplyStatus,
  validateDetachedDestroyResponse,
  validateDetachedUnitResponse,
} from './detachedRendererWire';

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

type NativeInvoke = (command: string, args?: unknown) => Promise<unknown>;

export interface DetachedRenderCoreExport {
  exportSelection?(
    nodeIds: readonly number[],
    scale: number,
    format: number,
    quality: number,
    contentsOnly: boolean,
  ): Promise<{
    readonly bytes: Uint8Array;
    readonly geometry: RasterExportGeometry;
  }>;
  exportNode(
    id: number,
    scale: number,
    format: number,
    quality: number,
    contentsOnly: boolean,
  ): Promise<{
    readonly bytes: Uint8Array;
    readonly geometry: RasterExportGeometry;
  }>;
  /** The node as a vector PDF; the native frame decoded to its transport outcome. */
  exportNodePdf?(id: number, contentsOnly: boolean): Promise<TransportOutcome>;
}

function detachedExportTransport(
  host: DetachedRenderCoreExport,
): ExportTransport {
  let nextId = 0;
  let disposed = false;
  return Object.freeze({
    submit(request: ExportRequest): ExportTicket {
      if (disposed) {
        throw new Error('Detached native export transport is disposed.');
      }
      const id = nextId++;
      if (request.kind === 'pdf') {
        const result: Promise<TransportOutcome> = host.exportNodePdf
          ? host
              .exportNodePdf(request.nodeId, request.contentsOnly)
              .catch((error: unknown) => ({
                kind: 'failed' as const,
                detail: `Detached native PDF export failed: ${error instanceof Error ? error.message : String(error)}`,
              }))
          : Promise.resolve({
              kind: 'failed' as const,
              detail: 'Detached native capture cannot export PDF.',
            });
        return Object.freeze({ id, result, cancel() {} });
      }
      const result: Promise<TransportOutcome> =
        request.kind === 'node' ||
        (request.kind === 'selection' && host.exportSelection)
          ? (request.kind === 'node'
              ? host.exportNode(
                  request.nodeId,
                  request.scale,
                  request.format,
                  request.quality,
                  request.contentsOnly,
                )
              : host.exportSelection!(
                  request.nodeIds,
                  request.scale,
                  request.format,
                  request.quality,
                  request.contentsOnly,
                )
            )
              .then((artifact) =>
                artifact.bytes.length > 0
                  ? { kind: 'completed' as const, ...artifact }
                  : {
                      kind: 'failed' as const,
                      detail: 'Detached native host produced no export bytes.',
                    },
              )
              .catch((error: unknown) => ({
                kind: 'failed' as const,
                detail: `Detached native export failed: ${error instanceof Error ? error.message : String(error)}`,
              }))
          : Promise.resolve({
              kind: 'failed',
              detail:
                'Detached native capture supports node, selection or PDF export only.',
            });
      return Object.freeze({ id, result, cancel() {} });
    },
    dispose(): void {
      disposed = true;
    },
  });
}

export function createDetachedRenderCoreExportChannel(
  host: DetachedRenderCoreExport,
  resolveId: ExportNodeIdResolver,
): ExportChannel {
  return createExportChannel(detachedExportTransport(host), resolveId);
}

export interface DetachedRenderCoreHostNativeDependencies {
  readonly invoke: NativeInvoke;
  readonly createResourceDecoder: () => CandidateResourceDecoder;
  readonly createLocalScene: (graph: SceneGraph) => unknown;
  readonly createSerializer: (
    graph: SceneGraph,
    localScene: unknown,
    textLayoutMetrics: TextLayoutMetricsProvider,
    programs: SerializerPrograms,
  ) => DetachedSerializer;
  readonly createExportChannel: (
    host: DetachedRenderCoreExport,
    resolveId: ExportNodeIdResolver,
  ) => ExportChannel;
  readonly createPngComposer: () => DetachedPngComposer;
  readonly createScenePrograms: typeof createScenePrograms;
  readonly createTextMeasurementCore: () => NativeTextMeasurementCore;
  readonly prepareCandidateGeometry: (
    graph: SceneGraph,
    provider: TextLayoutMetricsProvider,
  ) => CandidateRenderGeometryResultV1;
  readonly now: () => number;
}

const defaultDependencies: DetachedRenderCoreHostNativeDependencies = {
  invoke: (command, args) =>
    tauriInvoke(command, args as Parameters<typeof tauriInvoke>[1]),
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
  createExportChannel: createDetachedRenderCoreExportChannel,
  createPngComposer: () => createDetachedPngComposer(),
  createScenePrograms,
  createTextMeasurementCore: () => createNativeTextMeasurementCore(),
  prepareCandidateGeometry: prepareCandidateRenderGeometryWithMetrics,
  now: () => performance.now(),
};

const SETTLE_TRANSPORT_GRACE_MS = 1_000;

function abortError(): DOMException {
  return new DOMException(
    'Detached native render operation aborted.',
    'AbortError',
  );
}

function deadlineError(): Error {
  return new Error('Detached native render operation exceeded its deadline.');
}

function finiteNow(now: () => number, previous?: number): number {
  const value = now();
  if (!Number.isFinite(value) || (previous !== undefined && value < previous)) {
    throw new Error(
      'Detached native render clock must be finite and monotonic.',
    );
  }
  return value;
}

function awaitAbortable<T>(
  promise: Promise<T>,
  signals: readonly AbortSignal[],
  timeoutMs?: number,
  onLate?: (value: T) => void,
): Promise<T> {
  if (signals.some((signal) => signal.aborted))
    return Promise.reject(abortError());
  if (
    timeoutMs !== undefined &&
    (!Number.isFinite(timeoutMs) || timeoutMs <= 0)
  ) {
    return Promise.reject(deadlineError());
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onAbort = (): void => finishFailure(abortError());
    const cleanup = (): void => {
      for (const signal of signals)
        signal.removeEventListener('abort', onAbort);
      if (timer !== undefined) clearTimeout(timer);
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
          // Late native-session cleanup must not create an unhandled rejection.
        }
        return;
      }
      settled = true;
      cleanup();
      resolve(value);
    };
    for (const signal of signals)
      signal.addEventListener('abort', onAbort, { once: true });
    if (timeoutMs !== undefined) {
      timer = setTimeout(() => finishFailure(deadlineError()), timeoutMs);
    }
    void promise.then(finishSuccess, finishFailure);
    if (signals.some((signal) => signal.aborted)) finishFailure(abortError());
  });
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

export function createDetachedRenderCoreHostNative(
  overrides: Partial<DetachedRenderCoreHostNativeDependencies> = {},
): SceneRasterizerHostFactoryV1 {
  const dependencies = { ...defaultDependencies, ...overrides };

  return Object.freeze({
    /**
     * A compile check in a detached native session of its own: created,
     * handed each definition (the session answers `registered` or `refused`
     * with the store's reason), and destroyed. Nothing is drawn and the
     * editor's own canvas is never touched.
     */
    async compilePrograms(
      registrations: readonly SceneProgramRegistration[],
      signal: AbortSignal,
    ): Promise<readonly ProgramNotDrawn[]> {
      if (signal.aborted) throw abortError();
      const lateDestroy = (response: unknown): void => {
        const sessionId = extractDetachedSessionId(response);
        if (sessionId === null) return;
        void dependencies
          .invoke(
            DETACHED_RENDERER_COMMANDS.destroySession,
            buildSessionRequest(sessionId),
          )
          .catch(() => undefined);
      };
      const rawResponse = await awaitAbortable(
        dependencies.invoke(
          DETACHED_RENDERER_COMMANDS.createSession,
          buildCreateSessionRequest(),
        ),
        [signal],
        undefined,
        lateDestroy,
      );
      const sessionId = extractDetachedSessionId(rawResponse);
      if (sessionId === null)
        throw new Error('Detached native session answered no session id.');
      try {
        const refused: ProgramNotDrawn[] = [];
        for (const { programId, payload } of registrations) {
          const registration = parseDetachedProgramRegistration(
            await awaitAbortable(
              dependencies.invoke(
                DETACHED_RENDERER_COMMANDS.registerProgram,
                packRegisterProgram(sessionId, payload),
              ),
              [signal],
            ),
          );
          if (registration.status === 'refused')
            refused.push({ programId, reason: registration.reason });
        }
        return Object.freeze(refused);
      } finally {
        await dependencies
          .invoke(
            DETACHED_RENDERER_COMMANDS.destroySession,
            buildSessionRequest(sessionId),
          )
          .catch(() => undefined);
      }
    },
    async createSession(
      initialSignal: AbortSignal,
    ): Promise<SceneRasterizerHostSessionV1> {
      if (initialSignal.aborted) throw abortError();

      const lateDestroy = (response: unknown): void => {
        const sessionId = extractDetachedSessionId(response);
        if (sessionId === null) return;
        void dependencies
          .invoke(
            DETACHED_RENDERER_COMMANDS.destroySession,
            buildSessionRequest(sessionId),
          )
          .catch(() => undefined);
      };
      const rawResponse = await awaitAbortable(
        dependencies.invoke(
          DETACHED_RENDERER_COMMANDS.createSession,
          buildCreateSessionRequest(),
        ),
        [initialSignal],
        undefined,
        lateDestroy,
      );
      const possibleSessionId = extractDetachedSessionId(rawResponse);
      let createResponse: ReturnType<typeof parseDetachedCreateResponse>;
      try {
        createResponse = parseDetachedCreateResponse(rawResponse);
      } catch (error) {
        if (possibleSessionId !== null) {
          await dependencies
            .invoke(
              DETACHED_RENDERER_COMMANDS.destroySession,
              buildSessionRequest(possibleSessionId),
            )
            .catch(() => undefined);
        }
        throw error;
      }

      const { sessionId, renderer } = createResponse;
      let destroyPromise: Promise<void> | null = null;
      const destroyDirect = (): Promise<void> => {
        destroyPromise ??= dependencies
          .invoke(
            DETACHED_RENDERER_COMMANDS.destroySession,
            buildSessionRequest(sessionId),
          )
          .then(validateDetachedDestroyResponse);
        return destroyPromise;
      };

      let decoder: CandidateResourceDecoder | undefined;
      let pngComposer: DetachedPngComposer | undefined;
      let measurementCore: NativeTextMeasurementCore | undefined;
      const cleanupPartialConstruction = async (): Promise<void> => {
        try {
          decoder?.dispose();
        } catch {
          // Construction/validation failure remains the first error.
        }
        try {
          measurementCore?.teardown();
        } catch {
          // Construction/validation failure remains the first error.
        }
        await destroyDirect().catch(() => undefined);
      };
      try {
        decoder = dependencies.createResourceDecoder();
        pngComposer = dependencies.createPngComposer();
        measurementCore = dependencies.createTextMeasurementCore();
      } catch (error) {
        await cleanupPartialConstruction();
        throw error;
      }
      if (!decoder || !pngComposer || !measurementCore) {
        const error = new Error(
          'Detached native session owners are unavailable.',
        );
        await cleanupPartialConstruction();
        throw error;
      }
      const sessionMeasurementCore = measurementCore;

      const lifetime = new AbortController();
      let disposed = false;
      let decoderDisposed = false;
      let serializerDisposed = false;
      let disposePromise: Promise<void> | null = null;
      let ownedCleanupPromise: Promise<void> | null = null;
      let terminal: Error | null = null;
      let stage:
        | 'created'
        | 'resources-ready'
        | 'geometry-ready'
        | 'snapshot-applied'
        | 'full'
        | 'exhausted'
        | 'terminal' = 'created';
      let operationActive = false;
      let settleUsed = false;
      let composeUsed = false;
      let resources: DecodedCandidateResources | null = null;
      let serializer: DetachedSerializer | null = null;
      let registeredGraph: SceneGraph | null = null;
      /** The candidate scene's program definitions, registered with this session's host. */
      let scenePrograms: ScenePrograms | null = null;
      /**
       * One diagnostic per definition render-core refused (its usages draw
       * nothing), carried on the snapshot result to the look.
       */
      let programsNotDrawn: readonly CandidateRenderDiagnosticV1[] =
        Object.freeze([]);
      let candidateMetrics: TextLayoutMetricsProvider | null = null;
      let selectedRootIds: readonly string[] = Object.freeze([]);
      let appliedViewport: SceneRasterizerViewportV1 | null = null;
      const cacheScope = createCacheScope();
      // This session owns the warnings its exports produced. Valid until PNG composition, bounded
      // to the core's 64-entry diagnostic capacity, and released by terminal session cleanup.
      const painterDiagnostics = cacheScope.slot<
        readonly CandidateRenderDiagnosticV1[]
      >([]);
      const retainedGeometry = cacheScope.map<
        string,
        Exclude<ReturnType<typeof parseDetachedGeometryResponse>, null>
      >();
      const exportFacts = cacheScope.map<
        string,
        Readonly<{ digest: string; report: ExportReport }>
      >();

      const disposeDecoder = (): void => {
        if (decoderDisposed) return;
        decoderDisposed = true;
        decoder.dispose();
      };
      const disposeSerializer = (): void => {
        const ownedPrograms = scenePrograms;
        scenePrograms = null;
        ownedPrograms?.dispose();
        if (serializerDisposed || serializer === null) return;
        serializerDisposed = true;
        const ownedSerializer = serializer;
        serializer = null;
        ownedSerializer.dispose();
      };
      const clearOwnedFacts = (): void => {
        cacheScope.dispose();
        selectedRootIds = Object.freeze([]);
        appliedViewport = null;
        programsNotDrawn = Object.freeze([]);
        resources = null;
        registeredGraph = null;
      };
      const ensureOwnedCleanup = (): Promise<void> => {
        ownedCleanupPromise ??= (async () => {
          const destroy = destroyDirect();
          let firstError: unknown;
          for (const cleanup of [
            disposeDecoder,
            disposeSerializer,
            () => sessionMeasurementCore.teardown(),
            clearOwnedFacts,
            () => initialSignal.removeEventListener('abort', onInitialAbort),
          ]) {
            try {
              cleanup();
            } catch (error) {
              firstError ??= error;
            }
          }
          try {
            await destroy;
          } catch (error) {
            firstError ??= error;
          }
          if (firstError !== undefined) throw firstError;
        })();
        return ownedCleanupPromise;
      };
      const onInitialAbort = (): void => {
        terminal ??= abortError();
        stage = 'terminal';
        lifetime.abort();
        void ensureOwnedCleanup().catch(() => undefined);
      };
      initialSignal.addEventListener('abort', onInitialAbort, { once: true });
      if (initialSignal.aborted) {
        onInitialAbort();
        await ensureOwnedCleanup().catch(() => undefined);
        throw terminal!;
      }

      const assertLive = (): void => {
        if (disposed)
          throw new Error('Detached native render session is disposed.');
        if (terminal) throw terminal;
        if (lifetime.signal.aborted) throw abortError();
      };
      const assertSignal = (signal: AbortSignal): void => {
        if (signal.aborted) throw abortError();
      };
      const beginOperation = (): void => {
        if (operationActive) {
          throw new Error(
            'Another detached native render operation is active.',
          );
        }
        operationActive = true;
      };
      const terminalize = async (error: unknown): Promise<never> => {
        terminal ??= error instanceof Error ? error : new Error(String(error));
        stage = 'terminal';
        lifetime.abort();
        await ensureOwnedCleanup().catch(() => undefined);
        throw error;
      };
      const retire = async (error: Error): Promise<void> => {
        terminal ??= error;
        stage = 'terminal';
        lifetime.abort();
        await ensureOwnedCleanup().catch(() => undefined);
      };
      const invokeBounded = async (
        command: string,
        args: unknown,
        signal: AbortSignal,
        deadline: number,
      ): Promise<unknown> => {
        assertLive();
        assertSignal(signal);
        const now = finiteNow(dependencies.now);
        const remaining = deadline - now;
        const response = await awaitAbortable(
          dependencies.invoke(command, args),
          [signal, lifetime.signal],
          remaining,
        );
        assertLive();
        assertSignal(signal);
        if (finiteNow(dependencies.now, now) >= deadline) throw deadlineError();
        return response;
      };

      const assertReadinessReceiver = (receiver: unknown): void => {
        if (receiver !== readiness) {
          throw new Error(
            'Detached native readiness method has a foreign receiver.',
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
        const traceId = devTraceId('native-register');
        const traceStartedAt = performance.now();
        let phaseStartedAt = traceStartedAt;
        let traceOperation = 'resource-decode';
        const tracePhase = (status = 'value'): void => {
          const at = performance.now();
          try {
            devTrace('design-agent.native-register-phase', {
              requestId: traceId,
              operation: traceOperation,
              status,
              elapsedMs: at - phaseStartedAt,
              requestElapsedMs: at - traceStartedAt,
              fontCount: resources?.fonts.length ?? 0,
              imageCount: resources?.images.length ?? 0,
              sumFontBytes:
                resources?.fonts.reduce(
                  (sum, font) => sum + font.bytes.byteLength,
                  0,
                ) ?? 0,
              sumRgbaBytes:
                resources?.images.reduce(
                  (sum, image) => sum + image.rgba.byteLength,
                  0,
                ) ?? 0,
            });
          } catch {
            /* Diagnostics cannot fail registration. */
          }
          phaseStartedAt = at;
        };
        try {
          const start = finiteNow(dependencies.now);
          const deadline = start + input.remainingMs;
          if (!Number.isFinite(deadline)) throw deadlineError();
          resources = await awaitAbortable(
            Promise.resolve(decoder.decode(input)),
            [input.signal, lifetime.signal],
            input.remainingMs,
          );
          assertLive();
          assertSignal(input.signal);
          tracePhase();
          traceOperation = 'serializer-create';
          const localScene = dependencies.createLocalScene(input.graph);
          const textLayoutMetrics = createTextLayoutMetricsChannel(
            sessionMeasurementCore.textLayoutMetrics,
            (family, weight, italic) =>
              serializer!.resolveFontId(family, weight, italic),
          );
          candidateMetrics = textLayoutMetrics;
          const nextPrograms = dependencies.createScenePrograms(
            input.source.listPrograms(),
          );
          scenePrograms = nextPrograms;
          const nextSerializer = dependencies.createSerializer(
            input.graph,
            localScene,
            textLayoutMetrics,
            nextPrograms.serializer,
          );
          serializer = nextSerializer;
          registeredGraph = input.graph;
          tracePhase();
          traceOperation = 'font-upload';
          for (const font of resources.fonts) {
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
            const fontOptions = {
              weight: font.weight,
              italic: font.style === 'italic',
              ...(font.isFallback ? { isFallback: true } : {}),
            };
            sessionMeasurementCore.registerFont(
              familyId,
              faceId,
              font.bytes,
              fontOptions,
            );
            validateDetachedUnitResponse(
              await invokeBounded(
                DETACHED_RENDERER_COMMANDS.registerFont,
                packRegisterFont({
                  sessionId,
                  familyId,
                  faceId,
                  weight: font.weight,
                  style: font.style === 'italic' ? 1 : 0,
                  flags: encodeTextFallbackFontFlag(font),
                  bytes: font.bytes,
                }),
                input.signal,
                deadline,
              ),
              'font registration',
            );
          }
          tracePhase();
          traceOperation = 'image-upload';
          for (const image of resources.images) {
            validateDetachedUnitResponse(
              await invokeBounded(
                DETACHED_RENDERER_COMMANDS.registerAssetRgba,
                packRegisterAssetRgba({
                  sessionId,
                  id: nextSerializer.resolveAssetId(image.id),
                  width: image.width,
                  height: image.height,
                  rgba: image.rgba,
                }),
                input.signal,
                deadline,
              ),
              'RGBA registration',
            );
          }
          tracePhase();
          traceOperation = 'program-upload';
          // Before any delta: the snapshot's program usages name these numbers.
          const notDrawn: CandidateRenderDiagnosticV1[] = [];
          for (const { programId, payload } of nextPrograms.registrations) {
            const registration = parseDetachedProgramRegistration(
              await invokeBounded(
                DETACHED_RENDERER_COMMANDS.registerProgram,
                packRegisterProgram(sessionId, payload),
                input.signal,
                deadline,
              ),
            );
            if (registration.status === 'refused') {
              notDrawn.push(
                programNotDrawnDiagnostic(programId, registration.reason),
              );
            }
          }
          programsNotDrawn = Object.freeze(notDrawn);
          tracePhase();
          traceOperation = 'resource-seal';
          validateDetachedUnitResponse(
            await invokeBounded(
              DETACHED_RENDERER_COMMANDS.sealResources,
              buildSessionRequest(sessionId),
              input.signal,
              deadline,
            ),
            'resource seal',
          );
          tracePhase();
          traceOperation = 'measurement-ready';
          await awaitAbortable(
            sessionMeasurementCore.whenReady(),
            [input.signal, lifetime.signal],
            deadline - finiteNow(dependencies.now),
          );
          tracePhase();
          stage = 'resources-ready';
          return resources.acknowledgements;
        } catch (error) {
          tracePhase('failed');
          return await terminalize(error);
        } finally {
          operationActive = false;
        }
      };

      const prepareGeometry = function (
        this: unknown,
        input: SceneRasterizerPrepareGeometryInputV1,
      ) {
        assertReadinessReceiver(this);
        assertLive();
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
        assertLive();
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
        if (!Number.isFinite(input.remainingMs) || input.remainingMs <= 0) {
          return await terminalize(deadlineError());
        }
        beginOperation();
        try {
          const start = finiteNow(dependencies.now);
          const deadline = start + input.remainingMs;
          if (!Number.isFinite(deadline)) throw deadlineError();
          const nextSerializer = serializer;
          const bulk = new Uint8Array(nextSerializer.serializeBulk());
          const { width, height } = detachedViewportDeviceSize(input.viewport);
          if (
            !Number.isSafeInteger(width) ||
            !Number.isSafeInteger(height) ||
            width <= 0 ||
            height <= 0
          ) {
            throw new Error(
              'Detached native viewport has invalid device dimensions.',
            );
          }
          validateDetachedUnitResponse(
            await invokeBounded(
              DETACHED_RENDERER_COMMANDS.resizeSurface,
              buildResizeSurfaceRequest(sessionId, width, height),
              input.signal,
              deadline,
            ),
            'surface resize',
          );
          validateDetachedUnitResponse(
            await invokeBounded(
              DETACHED_RENDERER_COMMANDS.setViewport,
              buildViewportRequest({
                sessionId,
                x: 0,
                y: 0,
                scale: input.viewport.scale,
                width: input.viewport.width,
                height: input.viewport.height,
                dpr: 1,
              }),
              input.signal,
              deadline,
            ),
            'viewport',
          );
          validateDetachedUnitResponse(
            await invokeBounded(
              DETACHED_RENDERER_COMMANDS.setBackground,
              buildBackgroundRequest(sessionId, 0, 0, 1),
              input.signal,
              deadline,
            ),
            'background',
          );
          const applyStatus = await invokeBounded(
            DETACHED_RENDERER_COMMANDS.applyDeltas,
            packApplyDeltas(sessionId, bulk),
            input.signal,
            deadline,
          );
          validateDetachedApplyStatus(applyStatus);

          const rootBounds = [];
          for (const rootId of input.selection.rootIds) {
            const internedId = nextSerializer.internedId(rootId);
            if (internedId === undefined) {
              throw new Error(
                `Selected root ${rootId} is not present in the serialized scene.`,
              );
            }
            if (input.fittedSelection) {
              // No per-root bake: a root may paint any distance outside the shared
              // window. Selection admission validates that window.
              rootBounds.push({
                rootId,
                bounds: {
                  width: input.viewport.width,
                  height: input.viewport.height,
                },
              });
              continue;
            }
            const rawGeometry = await invokeBounded(
              DETACHED_RENDERER_COMMANDS.nodeExportGeometry,
              buildGeometryRequest({
                sessionId,
                id: internedId,
                scale: input.viewport.scale,
                contentsOnly: input.viewport.contentsOnly,
              }),
              input.signal,
              deadline,
            );
            const geometry = parseDetachedGeometryResponse(rawGeometry);
            if (geometry === null) {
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
            rootBounds.push(
              Object.freeze({
                rootId,
                bounds: Object.freeze({
                  width: geometry.deviceWidth / input.viewport.scale,
                  height: geometry.deviceHeight / input.viewport.scale,
                }),
              }),
            );
          }
          selectedRootIds = Object.freeze([...input.selection.rootIds]);
          appliedViewport = input.viewport;
          stage = 'snapshot-applied';
          return Object.freeze({
            rootBounds: Object.freeze(rootBounds),
            diagnostics: programsNotDrawn,
          });
        } catch (error) {
          return await terminalize(error);
        } finally {
          operationActive = false;
        }
      };

      const settleRender = async function (
        this: unknown,
        input: SceneRasterizerSettleRenderInputV1,
      ) {
        assertReadinessReceiver(this);
        assertLive();
        assertSignal(input.signal);
        if (stage !== 'snapshot-applied' || settleUsed) {
          throw new Error(
            'settleRender is legal exactly once after applySnapshot.',
          );
        }
        if (
          !Number.isSafeInteger(input.budget.maxFrames) ||
          input.budget.maxFrames <= 0 ||
          input.budget.maxFrames > 240 ||
          !Number.isFinite(input.budget.maxWallTimeMs) ||
          input.budget.maxWallTimeMs <= 0 ||
          input.budget.maxWallTimeMs > 30_000
        ) {
          throw new Error('Detached native settle budget is invalid.');
        }
        beginOperation();
        settleUsed = true;
        try {
          const start = finiteNow(dependencies.now);
          const response = await awaitAbortable(
            dependencies.invoke(
              DETACHED_RENDERER_COMMANDS.waitUntilFull,
              buildWaitRequest(
                sessionId,
                input.budget.maxFrames,
                input.budget.maxWallTimeMs,
              ),
            ),
            [input.signal, lifetime.signal],
            input.budget.maxWallTimeMs + SETTLE_TRANSPORT_GRACE_MS,
          );
          assertLive();
          assertSignal(input.signal);
          finiteNow(dependencies.now, start);
          const result = parseDetachedSettleResponse(
            response,
            input.budget.maxFrames,
            input.budget.maxWallTimeMs,
          );
          if (result.status === 'full') {
            stage = 'full';
          } else {
            stage = 'exhausted';
            void destroyDirect().catch(() => undefined);
          }
          return result;
        } catch (error) {
          return await terminalize(error);
        } finally {
          operationActive = false;
        }
      };

      const assertCaptureReady = (): void => {
        assertLive();
        if (stage !== 'full' || appliedViewport === null) {
          throw new Error('Detached native capture requires Full readiness.');
        }
        if (operationActive) {
          throw new Error(
            'Another detached native capture operation is active.',
          );
        }
      };

      let typedExportChannel: ExportChannel | null = null;
      const nativeExport: DetachedRenderCoreExport = Object.freeze({
        async exportNodePdf(id: number, contentsOnly: boolean) {
          return decodeNativePdfExportFrame(
            await dependencies.invoke(
              DETACHED_RENDERER_COMMANDS.exportNodePdf,
              buildPdfExportRequest({ sessionId, id, contentsOnly }),
            ),
          );
        },
        async exportSelection(
          nodeIds: readonly number[],
          scale: number,
          format: number,
          quality: number,
          contentsOnly: boolean,
        ) {
          const diagnosticGeneration = cacheScope.capture();
          const raw = await dependencies.invoke(
            DETACHED_RENDERER_COMMANDS.exportSelection,
            buildSelectionExportRequest({
              sessionId,
              nodeIds,
              scale,
              format,
              quality,
              contentsOnly,
            }),
          );
          const exported = parseDetachedExportResponse(raw);
          if (cacheScope.isCurrent(diagnosticGeneration))
            painterDiagnostics.current = [
              ...painterDiagnostics.current,
              ...programRenderDiagnostics(
                scenePrograms?.registrations ?? [],
                exported.programDiagnostics ?? [],
              ),
            ].slice(0, 64);
          return exported;
        },
        async exportNode(
          id: number,
          scale: number,
          format: number,
          quality: number,
          contentsOnly: boolean,
        ) {
          const diagnosticGeneration = cacheScope.capture();
          const raw = await dependencies.invoke(
            DETACHED_RENDERER_COMMANDS.exportNode,
            buildExportRequest({
              sessionId,
              id,
              scale,
              format,
              quality,
              contentsOnly,
            }),
          );
          const exported = parseDetachedExportResponse(raw);
          if (cacheScope.isCurrent(diagnosticGeneration))
            painterDiagnostics.current = [
              ...painterDiagnostics.current,
              ...programRenderDiagnostics(
                scenePrograms?.registrations ?? [],
                exported.programDiagnostics ?? [],
              ),
            ].slice(0, 64);
          return exported;
        },
      });

      const exportNode = async function (
        this: unknown,
        rootId: string,
        options: ExportNodeOptions,
      ): Promise<ExportResult> {
        if (this !== exportChannel) {
          throw new Error(
            'Detached native export method has a foreign receiver.',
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
            'Detached native root export options do not match the viewport.',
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
            'Detached native root export bounds do not match geometry.',
          );
        }

        beginOperation();
        const onAbort = (): void => {
          terminal ??= abortError();
          stage = 'terminal';
          lifetime.abort();
          void ensureOwnedCleanup().catch(() => undefined);
        };
        signal?.addEventListener('abort', onAbort, { once: true });
        try {
          typedExportChannel ??= dependencies.createExportChannel(
            nativeExport,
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
          const result = await Promise.resolve(
            typedExportChannel.exportNode(
              rootId,
              options.format === 'pdf'
                ? options
                : { ...options, bounds: alignedBounds },
            ),
          );
          if (signal) assertSignal(signal);
          assertLive();
          if (!result.ok) {
            if (
              result.error.kind === 'failed' ||
              result.error.kind === 'cancelled' ||
              (result.error.kind === 'resource-limit' &&
                result.error.limit === 'time')
            ) {
              void retire(
                new Error(
                  `Detached native export terminated: ${result.error.kind}.`,
                ),
              ).catch(() => undefined);
            }
            return result;
          }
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
          const digest = `sha256:${sha256Bytes(bytes)}`;
          exportFacts.set(
            rootId,
            Object.freeze({ digest, report: cloneReport(result.report) }),
          );
          return Object.freeze({ ok: true, bytes, report: result.report });
        } finally {
          signal?.removeEventListener('abort', onAbort);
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
        const onAbort = (): void => {
          terminal ??= abortError();
          stage = 'terminal';
          lifetime.abort();
          void ensureOwnedCleanup().catch(() => undefined);
        };
        signal.addEventListener('abort', onAbort, { once: true });
        try {
          typedExportChannel ??= dependencies.createExportChannel(
            nativeExport,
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
          const result = await capturePreparedScene({
            kind: 'selection',
            channel: typedExportChannel,
            composer: pngComposer,
            rootIds: selectedRootIds,
            viewport,
            signal,
            remainingMs,
          });
          assertLive();
          assertSignal(signal);
          return {
            pngBytes: result.bytes,
            width: result.width,
            height: result.height,
            diagnostics: [...result.diagnostics, ...painterDiagnostics.current],
          };
        } catch (error) {
          return await terminalize(error);
        } finally {
          signal.removeEventListener('abort', onAbort);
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
            'Detached native compose method has a foreign receiver.',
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
          if (root.rootId !== selectedRootIds[index]) {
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
          const bytes = new Uint8Array(root.pngBytes);
          const digest = `sha256:${sha256Bytes(bytes)}`;
          if (
            fact.report.outcomes.length !== 0 ||
            root.report.outcomes.length !== 0 ||
            digest !== fact.digest ||
            !reportsMatch(root.report, fact.report)
          ) {
            throw new Error(
              `Root ${root.rootId} does not match its export fact.`,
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
        const onAbort = (): void => {
          terminal ??= abortError();
          stage = 'terminal';
          lifetime.abort();
          void ensureOwnedCleanup().catch(() => undefined);
        };
        signal.addEventListener('abort', onAbort, { once: true });
        try {
          const result = await pngComposer.compose({
            roots: Object.freeze(composerRoots),
            viewport,
            signal,
          });
          assertLive();
          assertSignal(signal);
          return {
            ...result,
            diagnostics: [...result.diagnostics, ...painterDiagnostics.current],
          };
        } catch (error) {
          return await terminalize(error);
        } finally {
          signal.removeEventListener('abort', onAbort);
          operationActive = false;
        }
      };

      const exportChannel: SceneRasterizerHostSessionV1['capture']['exportChannel'] =
        Object.freeze({ exportNode });
      const capture: SceneRasterizerHostSessionV1['capture'] = Object.freeze({
        exportChannel,
        composePng,
        exportSelectionPng,
      });
      const readiness: SceneRasterizerHostSessionV1['readiness'] =
        Object.freeze({
          registerResources,
          prepareGeometry,
          applySnapshot,
          settleRender,
        });

      const dispose = (): Promise<void> => {
        disposePromise ??= (async () => {
          if (disposed) return;
          disposed = true;
          lifetime.abort();
          await ensureOwnedCleanup();
        })();
        return disposePromise;
      };

      return Object.freeze({ renderer, readiness, capture, dispose });
    },
  });
}
