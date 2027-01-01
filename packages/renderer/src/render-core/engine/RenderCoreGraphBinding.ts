import { CanvasAnimations } from '../animations/CanvasAnimations';
import type { SceneReveal, SceneRevealPort } from '../SceneReveal';
import { screenToWorld } from '@repo/engine/geometry';
import { devTrace, getDevTraceStore } from '@repo/shared';
import type { ExportRegionOptions } from '../readback/ExportChannel';
import {
  LocalScene,
  type SceneGraph,
  type SceneGraphCausalSubscription,
} from '@repo/engine/scene';
import type { DirtyFlags } from '../../types';
import type { SharedEngineContext } from '../../core/EnginePlugin';
import type { GesturePresence } from '../../core/PresenceProvider';
import { getPreparedTranslationTransport } from '../../core/PreparedRootTranslation';
import {
  createAssetPushChannel,
  type AssetPushChannel,
} from '../channels/assetPushChannel';
import { AssetRegistry } from '../channels/assetRegistry';
import { createFontPushChannel } from '../channels/fontPushChannel';
import { createProgramPushChannel } from '../channels/programPushChannel';
import type { ContainerLabelSource } from '../../rendering/helpers/containerLabelPresentation';
import { ChromeProducer } from '../chrome/ChromeProducer';
import type { LabelHit } from '../../interactions/helpers/chromeHitTest';
import { DeltaSerializerV2 } from '../delta/DeltaSerializerV2';
import { WireFontIds } from '../delta/wireFontIds';
import { WireProgramIds } from '../delta/wireProgramIds';
import { applyDeltaWithRecovery } from '../delta/deltaApplyRecovery';
import { DELTA_APPLY_OK } from '../delta/deltaApplyStatus';
import {
  DELTA_V2_VERSION,
  HEADER_OFFSETS,
  HEADER_SIZE,
} from '../generated/deltaLayoutV2';
import { createPresenceModifierBridge } from '../preview/PresenceModifierBridge';
import { createPresenceModifierResolvers } from '../preview/presenceModifierResolvers';
import {
  setActiveTextLayoutSource,
  getActiveTextLayoutSource,
} from '../readback/activeTextLayoutSource';
import { installTextLayoutSource } from '../readback/installTextLayoutSource';
import { installTextLayoutMetricsProvider } from '../readback/installTextLayoutMetricsProvider';
import {
  setActiveTextLayoutMetricsProvider,
  getActiveTextLayoutMetricsProvider,
} from '../../text-metrics/activeTextLayoutMetricsProvider';
import { clearTextIntrinsicMetricsCache } from '../../systems/sceneGeometry/textIntrinsicSize';
import type { RenderCoreHost } from '../RenderCoreHost';
import type { WakeSource } from '../readback/renderCoreFrameMetrics';
import {
  ArrivalStaging,
  type ArrivalAdmission,
} from '../../core/arrivalStaging/ArrivalStaging';
import { componentSourceConsumers } from '../../systems/sceneGeometry/componentSourceConsumers';
import type {
  LandingPort,
  StagedGeometryPort,
} from '../../core/arrivalStaging/types';

export interface RenderCoreGraphBindingHost {
  getCore(): RenderCoreHost | null;
  publishLegacyTextSources?(): boolean;
  isDestroyed(): boolean;
  isReloadRequired(): boolean;
  markDirty(): void;
  requestComposition(): void;
  /**
   * Paint again without invalidating the scene: the core already invalidated
   * the users of the resource it just received.
   */
  requestRender(): void;
  /** `source` attributes the wake; omitted, it is a font arriving. */
  markNodesDirty(nodeIds: readonly string[], source?: WakeSource): void;
  /** Run another frame for a page still streaming in, invalidating nothing. */
  requestSceneStreamFrame(): void;
  resetPushMemory(scope: 'all' | 'chrome'): void;
  signalReloadRequired(code: number, reason: string): void;
  resolveAssetBytes(
    key: string,
  ): Uint8Array | null | Promise<Uint8Array | null>;
  /** Whether scene geometry owes these nodes no deferred work; absent = settled. */
  isGeometrySettled?(ids: ReadonlySet<string>): boolean;
  /** The geometry owner that prepares a landing off-screen, when registered. */
  stagedGeometry?(): StagedGeometryPort | null;
}

function isEmptyIncrementalDelta(buffer: ArrayBuffer): boolean {
  if (buffer.byteLength !== HEADER_SIZE) return false;
  return new DataView(buffer).getUint16(HEADER_OFFSETS.flags, true) === 0;
}

/** Records a delta carries (the header's count). */
function deltaRecordCount(buffer: ArrayBuffer): number {
  return buffer.byteLength < HEADER_SIZE
    ? 0
    : new DataView(buffer).getUint32(HEADER_OFFSETS.count, true);
}

/** Owns the graph-bound render-core serializers, overlays, and resource pushes. */
export class RenderCoreGraphBinding {
  private readonly host: RenderCoreGraphBindingHost;
  /** Large arrivals on the bound page, processed hidden and revealed at once. */
  readonly staging: ArrivalStaging;
  private localScene: LocalScene | null = null;
  private graph: SceneGraph | null = null;
  private context: SharedEngineContext | null = null;
  private serializer: DeltaSerializerV2 | null = null;
  /**
   * The font numbering every page's serializer, the font push channel and the
   * text-metrics provider share. It outlives a page switch because render-core
   * keeps its font table for the life of its context (see `WireFontIds`).
   */
  private readonly fontIds = new WireFontIds();
  /**
   * The program numbering every page's serializer writes usages against. Like
   * `fontIds` it outlives a page switch: render-core keeps the definitions
   * registered under it for the life of its context (see `WireProgramIds`).
   */
  private readonly programIds = new WireProgramIds();
  /** The render-core the current `textLayoutMetrics` provider measures through. */
  private textLayoutMetricsCore: RenderCoreHost | null = null;
  private chromeProducer: ChromeProducer | null = null;
  private reveals: readonly (SceneReveal & {
    growthStartedAt?: number;
    growthElapsedAtSend?: number;
  })[] = [];
  readonly sceneReveal: SceneRevealPort;

  private setSceneReveals(reveals: readonly SceneReveal[]): void {
    const count = Math.min(reveals.length, 160);
    if (
      count === this.reveals.length &&
      this.reveals.every((previous, index) => {
        const next = reveals[index]!;
        return (
          previous.nodeId === next.nodeId &&
          previous.clip === next.clip &&
          previous.opacity === next.opacity &&
          previous.heightTransition?.generation ===
            next.heightTransition?.generation &&
          previous.heightTransition?.previousGeneration ===
            next.heightTransition?.previousGeneration &&
          previous.heightTransition?.fromHeight ===
            next.heightTransition?.fromHeight &&
          previous.heightTransition?.toHeight ===
            next.heightTransition?.toHeight &&
          previous.heightTransition?.durationMs ===
            next.heightTransition?.durationMs
        );
      })
    )
      return;
    const now = performance.now();
    this.reveals = reveals.slice(0, count).map((reveal) => {
      const track = reveal.heightTransition;
      if (!track) return { ...reveal };
      if (!this.sceneReveal.supportsFrameGrowth)
        throw new Error('Renderer does not support frame growth');
      const previous = this.reveals.find(
        (item) => item.nodeId === reveal.nodeId,
      );
      const sameTrack =
        previous?.heightTransition?.generation === track.generation;
      return {
        ...reveal,
        heightTransition: { ...track },
        growthStartedAt: sameTrack
          ? previous.growthStartedAt
          : now - track.elapsedMs,
        growthElapsedAtSend: sameTrack
          ? previous.growthElapsedAtSend
          : undefined,
      };
    });
    this.requestComposition();
  }
  private resolvingChrome = false;
  private requestComposition(): void {
    if (!this.resolvingChrome) this.host.requestComposition();
  }
  private readonly labelListeners = new Set<() => void>();
  readonly containerLabels: ContainerLabelSource = {
    read: (id) => this.chromeProducer?.readContainerLabel(id) ?? null,
    readWorkingIndicator: (id) =>
      this.chromeProducer?.readWorkingIndicator(id) ?? null,
    setWorkingFrames: (ids) => {
      if (this.chromeProducer?.setWorkingFrames(ids)) this.requestComposition();
    },
    subscribe: (listener) => {
      this.labelListeners.add(listener);
      return () => {
        this.labelListeners.delete(listener);
      };
    },
  };
  private bridge: ReturnType<typeof createPresenceModifierBridge> | null = null;
  private needsBulk = true;
  private disposeFontPush: (() => void) | null = null;
  /** Tells staging who added each node (a peer's arrival may stage). */
  private disposeArrivalSources: (() => void) | null = null;
  private disposeAssetPush: (() => void) | null = null;
  private disposeProgramPush: (() => void) | null = null;
  private readonly pendingDeltaApplications = new Set<Promise<void>>();
  /** The bulk an answering host has not taken yet: it goes ahead of the stream. */
  private unansweredBulk: object | null = null;
  private sourceGeneration: object = {};
  private resourceGeneration: object = {};

  /** Includes referenced component definitions that change outside the active graph. */
  exportResourceGeneration(): object {
    return this.resourceGeneration;
  }
  private positionGeneration: object = {};
  private positionBaseline: {
    generation: object;
    source: object;
    core: RenderCoreHost;
    serializer: DeltaSerializerV2;
    graph: SceneGraph;
  } | null = null;

  private invalidatePositionBaseline(): void {
    this.positionGeneration = {};
    this.positionBaseline = null;
  }

  /** Actual receipt + current identity + no outstanding prospective updates. */
  canUsePositionDelta(): boolean {
    const baseline = this.positionBaseline;
    return (
      baseline !== null &&
      baseline.generation === this.positionGeneration &&
      baseline.source === this.sourceGeneration &&
      baseline.core === this.host.getCore() &&
      baseline.serializer === this.serializer &&
      baseline.graph === this.graph &&
      this.graph !== null &&
      this.graph.hasCompleteShadowProjection() &&
      this.localScene?.isBasedOn(this.graph) === true &&
      !this.needsBulk &&
      !this.host.isDestroyed() &&
      !this.host.isReloadRequired() &&
      this.pendingDeltaApplications.size === 0
    );
  }
  textLayoutSource: ReturnType<typeof installTextLayoutSource> = null;
  textLayoutMetrics: ReturnType<typeof installTextLayoutMetricsProvider> = null;

  private readonly fontPushChannel = createFontPushChannel({
    getCore: () => this.host.getCore(),
    getSerializer: () => this.serializer,
    usesFont: (entry) =>
      !this.host.isDestroyed() && this.serializer?.usesFont(entry) === true,
    fontReady: (ready) => {
      if (this.host.isDestroyed()) return;
      this.host.markNodesDirty(
        this.serializer?.fontConsumerNodeIds(ready) ?? [],
      );
    },
    // A measurement taken before this face landed may have been against a
    // fallback, so every cached one is now stale.
    onFontPushed: () => {
      const provider = this.textLayoutMetrics;
      if (provider) clearTextIntrinsicMetricsCache(provider);
    },
  });

  /**
   * The bound document's program definitions, registered under `programIds`.
   * Like fonts, they outlive a page switch; a document switch re-syncs them.
   */
  private readonly programPushChannel = createProgramPushChannel({
    getCore: () => this.host.getCore(),
    getSource: () => this.context?.state.getProgramDefinitions?.() ?? null,
    ids: this.programIds,
    // Render-core repaints a re-registered definition's users itself.
    onPushed: () => {
      if (!this.host.isDestroyed()) this.host.requestRender();
    },
  });

  readonly canvasAnimations: CanvasAnimations;
  private readonly assetRegistry: AssetRegistry;
  private readonly assetPushChannel: AssetPushChannel;

  private readonly recoveryHost = {
    isDestroyed: () => this.host.isDestroyed(),
    isReloadRequired: () => this.host.isReloadRequired(),
    armBulk: () => {
      this.invalidatePositionBaseline();
      this.needsBulk = true;
    },
    beforeBulkApply: () => {
      this.invalidatePositionBaseline();
      this.bridge?.invalidateBaseline();
      // A new wire-ID namespace drops renderer-owned growth tracks. Resend
      // their current age even for an in-frame retry of a rejected delta.
      for (const reveal of this.reveals) reveal.growthElapsedAtSend = undefined;
      this.host.resetPushMemory('chrome');
    },
    captureApplyResult: (isBulk: boolean, wireVersion: number) => {
      const generation = this.positionGeneration;
      const source = this.sourceGeneration;
      const core = this.host.getCore();
      const serializer = this.serializer;
      const graph = this.graph;
      let completed = false;
      return (status: number): void => {
        if (completed) return;
        completed = true;
        if (
          generation !== this.positionGeneration ||
          source !== this.sourceGeneration ||
          core !== this.host.getCore() ||
          serializer !== this.serializer ||
          graph !== this.graph ||
          this.host.isDestroyed() ||
          this.host.isReloadRequired()
        )
          return;
        if (status !== DELTA_APPLY_OK) {
          this.invalidatePositionBaseline();
        } else if (
          isBulk &&
          wireVersion === DELTA_V2_VERSION &&
          core &&
          serializer &&
          graph
        ) {
          this.positionBaseline = {
            generation,
            source,
            core,
            serializer,
            graph,
          };
        }
      };
    },
    wake: () => this.host.markDirty(),
    trackPending: (promise: Promise<void>) => {
      const tracked = promise.finally(() => {
        this.pendingDeltaApplications.delete(tracked);
      });
      this.pendingDeltaApplications.add(tracked);
    },
    signalReloadRequired: (code: number, reason: string) =>
      this.host.signalReloadRequired(code, reason),
  };

  constructor(host: RenderCoreGraphBindingHost) {
    this.host = host;
    this.staging = new ArrivalStaging({
      getGraph: () => this.graph,
      getActivePageId: () => this.context?.state.getActivePageId() ?? null,
      isEmitted: (id) => this.serializer?.isEmitted(id) === true,
      canAdmit: () =>
        this.serializer !== null &&
        !this.needsBulk &&
        !this.serializer.hasDeferredScene(),
      getEditingNodeId: () =>
        this.context?.state.getEditingState().nodeId ?? null,
      isGestureActive: () => this.context?.presence.getLocalPresence() != null,
      isGeometrySettled: (ids) => this.host.isGeometrySettled?.(ids) ?? true,
      getGeometry: () => this.host.stagedGeometry?.() ?? null,
      getComponentConsumers: (setIds) => {
        const graph = this.graph;
        const state = this.context?.state;
        if (!graph || !state) return [];
        return componentSourceConsumers(
          {
            pageId: state.getActivePageId(),
            graph,
            components: state.getComponentIndex(),
          },
          setIds,
        );
      },
      requestFrame: () => {
        if (!this.host.isDestroyed()) this.host.requestSceneStreamFrame();
      },
      markNodesDirty: (ids) => {
        if (!this.host.isDestroyed())
          this.host.markNodesDirty(ids, 'request-render');
      },
    });
    this.sceneReveal = {
      get supportsFrameGrowth() {
        return host.getCore()?.supportsFrameGrowth === true;
      },
      set: (reveals) => this.setSceneReveals(reveals),
    };
    this.assetRegistry = new AssetRegistry((key) =>
      host.resolveAssetBytes(key),
    );
    this.assetPushChannel = createAssetPushChannel({
      assets: this.assetRegistry,
      shouldPush: (src) =>
        !this.canvasAnimations?.isAnimationSource(src) ||
        this.canvasAnimations.needsImage(src) ||
        this.serializer?.referencesAsset(src) === true,
      getCore: () => this.host.getCore(),
      getSerializer: () => this.serializer,
      isDestroyed: () => this.host.isDestroyed(),
      // Resource arrival preserves the core's targeted image invalidation.
      markDirty: () => this.host.requestRender(),
    });
    this.canvasAnimations = new CanvasAnimations({
      channel: this.assetPushChannel,
      getCore: () => this.host.getCore(),
      getSerializer: () => this.serializer,
      markDirty: () => this.requestComposition(),
    });
  }

  initialize(context: SharedEngineContext, graph: SceneGraph): void {
    this.context = context;
    this.localScene = context.localScene;
    this.chromeProducer = new ChromeProducer(context);
    this.bindGraph(graph);
  }

  ensureGraph(graph: SceneGraph): boolean {
    if (graph !== this.graph) {
      this.bindGraph(graph);
      return true;
    }
    this.localScene?.rebind(graph);
    return false;
  }

  /** The product's view of staged arrivals (see `core/arrivalStaging`). */
  get landings(): LandingPort {
    return this.staging.port;
  }

  /**
   * Partition one flushed frame for staged arrivals, before the systems run.
   * Returns the flags the systems and the serializer see.
   */
  admitArrivals(
    dirty: DirtyFlags,
    admission: ArrivalAdmission = 'all',
  ): DirtyFlags {
    if (this.serializer === null) return dirty;
    return this.staging.admit(dirty, admission);
  }

  /** Show every finished landing with the next push (an export, a capture). */
  completeLandings(): void {
    this.staging.completeAll();
  }

  private bindGraph(graph: SceneGraph): void {
    this.canvasAnimations.retireLeases();
    // Whatever was staged belonged to the previous graph.
    this.staging.reset();
    this.disposeArrivalSources?.();
    this.disposeArrivalSources =
      (graph as Partial<SceneGraphCausalSubscription>).subscribeAll?.(
        (_ids, batch) => this.staging.noteChanges(batch.facts, batch.source),
        { causal: true },
      ) ?? null;
    this.sourceGeneration = {};
    this.resourceGeneration = {};
    this.reveals = [];
    this.invalidatePositionBaseline();
    this.serializer?.dispose();
    this.bridge?.dispose();
    const localScene = this.localScene ?? new LocalScene(graph);
    this.localScene = localScene;
    localScene.rebind(graph);
    // Remembered resolutions read the previous graph: none can stand here.
    this.context?.instanceTrees?.clear();
    const programDefinitions =
      this.context?.state.getProgramDefinitions?.() ?? null;
    const context = this.context;
    const serializer = new DeltaSerializerV2(
      graph,
      localScene,
      context
        ? {
            pageId: context.state.getActivePageId(),
            components: context.state.getComponentIndex(),
            // Each wire batch copies its resolution once: one pass per batch.
            get memo() {
              return context.instanceTrees?.pass();
            },
          }
        : undefined,
      (consumerIds) => {
        this.resourceGeneration = {};
        if (consumerIds?.length)
          this.host.markNodesDirty(consumerIds, 'component-source');
        else this.host.markDirty();
      },
      this.assetRegistry,
      () => this.textLayoutMetrics,
      undefined,
      this.fontIds,
      programDefinitions
        ? {
            definitions: programDefinitions,
            ids: this.programIds,
            // A definition that arrived or changed re-encodes its users
            // through the ordinary dirty path.
            onDefinitionsChange: (nodeIds) => {
              if (!this.host.isDestroyed())
                this.host.markNodesDirty(nodeIds, 'resource-push');
            },
          }
        : undefined,
      (nodeIds) => {
        if (!this.host.isDestroyed())
          this.host.markNodesDirty(nodeIds, 'component-source');
      },
    );
    serializer.setSceneStreamFocus(() => this.nodesNearView());
    serializer.setStagedArrivals(this.staging);
    this.serializer = serializer;
    this.graph = graph;
    this.canvasAnimations.rebind();
    this.needsBulk = true;
    this.host.resetPushMemory('all');

    this.disposeFontPush?.();
    this.disposeFontPush = this.fontPushChannel.install();
    this.disposeAssetPush?.();
    this.disposeAssetPush = this.assetPushChannel.install();
    // Before this binding's first delta: every definition a usage names is
    // registered by the time the bulk reaches render-core.
    this.disposeProgramPush?.();
    this.disposeProgramPush = this.programPushChannel.install();
    this.textLayoutSource = installTextLayoutSource(
      this.host.getCore(),
      serializer,
      this.host.publishLegacyTextSources?.() ?? true,
    );
    // Scene Geometry's text authority. Built once per render-core over the
    // binding's font ids, so the measurements cached against it survive a page
    // switch; cleared in `destroy` beside the read-back source.
    const metricsCore = this.host.getCore();
    if (
      this.textLayoutMetrics === null ||
      metricsCore !== this.textLayoutMetricsCore
    ) {
      this.textLayoutMetricsCore = metricsCore;
      this.textLayoutMetrics = installTextLayoutMetricsProvider(
        metricsCore,
        {
          resolveFontId: (family, weight, italic) =>
            this.fontIds.fontIdFor(family, weight, italic),
          readFontIds: () => this.fontIds.readFontIds(),
        },
        this.host.publishLegacyTextSources?.() ?? true,
      );
    } else if (this.host.publishLegacyTextSources?.() ?? true) {
      setActiveTextLayoutMetricsProvider(this.textLayoutMetrics);
    }

    const core = this.host.getCore();
    const resolvers = createPresenceModifierResolvers(graph, localScene, (id) =>
      serializer.projectedTransform(id),
    );
    this.bridge = core
      ? createPresenceModifierBridge(
          core,
          (id) => serializer.internedId(id),
          resolvers.baseLocalBox,
          resolvers.bodyParentOffset,
          resolvers.baseWorldTransform,
          resolvers.committedParentOffset,
          (presence) =>
            localScene.isEmpty()
              ? getPreparedTranslationTransport(graph, presence)
              : null,
        )
      : null;
    this.canvasAnimations.publishBindingInvalidation();
  }

  /**
   * Ids of nodes whose painted bounds meet the canvas, widened by half a view
   * on every side: what a streamed page brings in first (`sceneStream.ts`).
   * `null` while the canvas has no size: nothing is then deferred.
   */
  private nodesNearView(): readonly string[] | null {
    const context = this.context;
    if (!context) return null;
    const { width, height } = context.canvas.getBoundingClientRect();
    if (!(width > 0 && height > 0)) return null;
    const viewport = context.state.getViewport();
    const topLeft = screenToWorld(-width / 2, -height / 2, viewport);
    const bottomRight = screenToWorld(width * 1.5, height * 1.5, viewport);
    return context.spatialIndex.search({
      x: topLeft.x,
      y: topLeft.y,
      width: bottomRight.x - topLeft.x,
      height: bottomRight.y - topLeft.y,
    });
  }

  /** Page roots are still owed to render-core. */
  hasDeferredScene(): boolean {
    return this.serializer?.hasDeferredScene() === true;
  }

  /**
   * `streamRoots`: whether this frame may stream more of a large page in
   * (see `DeltaSerializerV2.serializeIncremental`).
   */
  pushDelta(
    changedNodeIds?: ReadonlySet<string>,
    dirty?: DirtyFlags,
    streamRoots: boolean | 'all' = true,
  ): void {
    const core = this.host.getCore();
    const serializer = this.serializer;
    if (!core || !serializer || this.host.isReloadRequired()) return;
    const timed = this.staging.hasLandings();
    const started = timed ? performance.now() : 0;
    let records = 0;
    try {
      records = this.pushDeltaOnce(
        core,
        serializer,
        changedNodeIds,
        dirty,
        streamRoots,
      );
    } finally {
      if (timed)
        this.staging.noteSliceCost(performance.now() - started, records);
      if (this.staging.needsFrames()) this.host.requestSceneStreamFrame();
      // Instance occurrence text past one batch's measurement budget went out
      // with source boxes. Marking those instances dirty wakes the next frame
      // AND puts them in its changed set, so each frame re-encodes the rest
      // until every occurrence is measured.
      const owed = serializer.pendingInstanceTextIds();
      if (owed.length > 0) this.host.markNodesDirty(owed, 'request-render');
      if (serializer.pendingDefinitionTextIds().length > 0)
        this.host.requestSceneStreamFrame();
      // A page streaming in owes its remaining roots: the next frame streams more.
      this.continueSceneStream();
    }
  }

  /** Ask for the frame that streams more, unless the bulk is still under way. */
  private continueSceneStream(): void {
    if (this.unansweredBulk === null && this.hasDeferredScene())
      this.host.requestSceneStreamFrame();
  }

  /**
   * Hold the stream until the host has answered the bulk just pushed. A host
   * behind a transport takes the resources and the frame of the first picture
   * in calls of their own, each answered on this thread, and the parts of a
   * large page would take that thread between them.
   */
  private holdSceneStreamForBulk(): void {
    this.unansweredBulk = null;
    if (this.pendingDeltaApplications.size === 0) return;
    const bulk = (this.unansweredBulk = {});
    void Promise.all(this.pendingDeltaApplications).then(() => {
      if (this.unansweredBulk !== bulk) return;
      this.unansweredBulk = null;
      if (!this.host.isDestroyed()) this.continueSceneStream();
    });
  }

  private pushDeltaOnce(
    core: RenderCoreHost,
    serializer: DeltaSerializerV2,
    changedNodeIds: ReadonlySet<string> | undefined,
    dirty: DirtyFlags | undefined,
    streamRoots: boolean | 'all',
  ): number {
    if (this.needsBulk) {
      const bulk = serializer.serializeBulk();
      const status = applyDeltaWithRecovery(
        this.recoveryHost,
        core,
        serializer,
        bulk,
      );
      this.needsBulk = status !== DELTA_APPLY_OK;
      this.holdSceneStreamForBulk();
      return deltaRecordCount(bulk);
    }

    const precision = this.canUsePositionDelta() ? dirty : undefined;
    const buffer = serializer.serializeIncremental(
      changedNodeIds,
      precision,
      streamRoots === 'all'
        ? streamRoots
        : streamRoots && this.unansweredBulk === null,
      dirty?.overlayOnlyNodes,
    );
    if (isEmptyIncrementalDelta(buffer)) return 0;
    const status = applyDeltaWithRecovery(
      this.recoveryHost,
      core,
      serializer,
      buffer,
    );
    if (status !== DELTA_APPLY_OK && !this.host.isReloadRequired()) {
      this.needsBulk = true;
    }
    return deltaRecordCount(buffer);
  }

  hasChromeAnimations(): boolean {
    return this.chromeProducer?.isAnimating() ?? false;
  }

  /**
   * Whether render-core holds any of the bound document's program
   * definitions. Without one, no program can read the pointer.
   */
  hasRegisteredPrograms(): boolean {
    return this.programPushChannel.hasRegistered();
  }

  serializeChrome(dirty?: DirtyFlags): Uint8Array | null {
    const started = getDevTraceStore() ? performance.now() : undefined;
    let encoded = 0;
    const chrome =
      this.chromeProducer?.serialize(dirty, () => {
        this.resolvingChrome = true;
        try {
          for (const listener of this.labelListeners) listener();
          const sceneReveals = this.reveals.flatMap((reveal) => {
            const id = this.serializer?.internedId(reveal.nodeId);
            if (id === undefined) return [];
            const base = { id, clip: reveal.clip, opacity: reveal.opacity };
            if (
              !reveal.heightTransition ||
              reveal.growthStartedAt === undefined
            )
              return [base];
            // Freeze admission elapsed for this binding; unrelated camera updates
            // must not change the chrome wire while the native clock advances.
            reveal.growthElapsedAtSend ??= Math.max(
              0,
              performance.now() - reveal.growthStartedAt,
            );
            return [
              {
                ...base,
                heightTransition: {
                  ...reveal.heightTransition,
                  elapsedMs: reveal.growthElapsedAtSend,
                },
              },
            ];
          });
          encoded = sceneReveals.length;
          const instances = this.canvasAnimations.snapshot();
          const follows = this.host.getCore()?.supportsAnimationFollow === true;
          const animations = instances.some(
            (item) => item.growthNodeId || (follows && item.followNodeId),
          )
            ? instances.map((item) => {
                const followWireId =
                  follows &&
                  item.followNodeId &&
                  this.serializer?.isEmitted(item.followNodeId)
                    ? this.serializer.internedId(item.followNodeId)
                    : undefined;
                return {
                  ...item,
                  ...(item.growthNodeId && {
                    growthWireId: this.serializer?.internedId(
                      item.growthNodeId,
                    ),
                  }),
                  // A node the mirror never saw draws at the sent quad.
                  ...(followWireId !== undefined && { followWireId }),
                };
              })
            : instances;
          return { sceneReveals, animations };
        } finally {
          this.resolvingChrome = false;
        }
      }) ?? null;
    if (started !== undefined && this.reveals.length > 0) {
      const durationMs = performance.now() - started;
      devTrace('design-agent.renderer-reveal', () => ({
        requested: this.reveals.length,
        encoded,
        chromeBytes: chrome?.byteLength ?? 0,
        durationMs,
      }));
    }
    return chrome;
  }

  applyPresence(presence: GesturePresence | null): void {
    this.bridge?.apply(presence);
  }

  hitTestLabel(x: number, y: number): LabelHit | null {
    return this.chromeProducer?.hitTestLabel(x, y) ?? null;
  }

  hitTestWorkingIndicator(x: number, y: number): string | null {
    return this.chromeProducer?.hitTestWorkingIndicator(x, y) ?? null;
  }

  internedId(id: string): number | undefined {
    return this.serializer?.internedId(id);
  }

  /**
   * Bring the rest of a page still streaming in into render-core now: what
   * reads the mirror beyond the visible canvas (an export) needs all of it.
   */
  completeSceneStream(): void {
    // A pending bulk re-seeds first; the next call completes what it defers.
    if (this.needsBulk || this.serializer === null) return;
    if (this.serializer.hasDeferredScene() !== true) return;
    this.pushDelta(new Set(), undefined, 'all');
  }

  /** Whether a landing is in flight (its members are not on the canvas yet). */
  hasLandings(): boolean {
    return this.staging.hasLandings();
  }

  /** Complete the landing staging `id`, if its writer is done. */
  completeLandingHolding(id: string): void {
    this.staging.completeHolding(id);
  }

  /** Whether the landing staging `id` would come in now. */
  hasCompletableLandingHolding(id: string): boolean {
    return this.staging.hasCompletableHolding(id);
  }

  /** The export's wire id; none while a landing keeps the node off the canvas. */
  resolvedExportNode(id: string):
    | {
        id: number;
        generation: object;
        nodeIdsOf(wireIds: ReadonlySet<number>): ReadonlyMap<number, string>;
      }
    | undefined {
    if (this.staging.isStaged(id)) return undefined;
    const serializer = this.serializer;
    const internedId = serializer?.internedId(id);
    return internedId === undefined || !serializer
      ? undefined
      : {
          id: internedId,
          generation: this.sourceGeneration,
          nodeIdsOf: (wireIds) => serializer.nodeIdsOf(wireIds),
        };
  }

  isReady(): boolean {
    return this.serializer !== null;
  }

  hasPendingBulk(): boolean {
    return this.needsBulk;
  }

  armRestore(): void {
    this.sourceGeneration = {};
    this.resourceGeneration = {};
    this.invalidatePositionBaseline();
    this.needsBulk = true;
    this.fontPushChannel.pushAll();
    this.assetPushChannel.pushAll();
    this.programPushChannel.pushAll();
    // Start clip readiness after pushAll invalidates the old resource generation.
    this.canvasAnimations.rebind();
  }

  /** Null means this renderer already holds the asset. */
  waitForImageAsset(src: string): Promise<boolean> | null {
    return this.assetPushChannel.isPushed(src)
      ? null
      : this.assetPushChannel.ensurePushed(src);
  }

  registerAsset(src: string, bytes: Uint8Array): void {
    this.assetRegistry.register(src, bytes);
  }

  getLoadedImageBytes(src: string): Uint8Array | undefined {
    return this.assetRegistry.get(src)?.slice();
  }

  async awaitPendingResourcePushes(
    nodeId?: string,
    region?: ExportRegionOptions,
  ): Promise<void> {
    const topLeft = region ? screenToWorld(0, 0, region.viewport) : undefined;
    const crop =
      region && topLeft
        ? {
            ...topLeft,
            width: region.width / region.viewport.scale,
            height: region.height / region.viewport.scale,
          }
        : undefined;
    if (
      !(await this.serializer?.awaitReferencedAssets(
        (src) => this.assetPushChannel.ensurePushed(src),
        nodeId,
        crop,
      ))
    )
      throw new Error('SCENE_ASSET_UNAVAILABLE');
  }

  async awaitPendingDeltaApplications(): Promise<void> {
    while (this.pendingDeltaApplications.size > 0) {
      await Promise.allSettled([...this.pendingDeltaApplications]);
    }
  }

  destroy(): void {
    this.disposeArrivalSources?.();
    this.disposeArrivalSources = null;
    this.staging.dispose();
    this.canvasAnimations.dispose();
    this.assetPushChannel.dispose();
    this.reveals = [];
    this.invalidatePositionBaseline();
    this.disposeFontPush?.();
    this.disposeFontPush = null;
    this.disposeAssetPush?.();
    this.disposeAssetPush = null;
    this.programPushChannel.dispose();
    this.disposeProgramPush = null;
    if (this.host.publishLegacyTextSources?.() ?? true) {
      if (getActiveTextLayoutSource() === this.textLayoutSource)
        setActiveTextLayoutSource(null);
      if (getActiveTextLayoutMetricsProvider() === this.textLayoutMetrics)
        setActiveTextLayoutMetricsProvider(null);
    }
    this.textLayoutSource = null;
    this.textLayoutMetrics = null;
    this.textLayoutMetricsCore = null;
    this.fontIds.dispose();
    this.programIds.dispose();
    this.serializer?.dispose();
    this.serializer = null;
    this.bridge?.dispose();
    this.bridge = null;
    this.chromeProducer?.dispose();
    this.chromeProducer = null;
    for (const listener of this.labelListeners) listener();
    this.labelListeners.clear();
    this.graph = null;
    this.localScene = null;
    this.assetRegistry.dispose();
  }
}
