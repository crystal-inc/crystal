import { getParentingConfig, type NodeComponents } from '@repo/engine/nodes';
import {
  EditIntentRejectedError,
  editIntentKey,
  planEditIntents,
  type LayoutEditIntent,
} from '@repo/engine/operations';
import type {
  ComponentIndexReader,
  LocalScene,
  OverlayOwner,
  OwnedLocalScene,
  SceneGraphLike,
} from '@repo/engine/scene';
import type { CanvasStateProvider } from '../types';
import type { DirtyFlags } from '../types';
import type { SharedEngineContext } from '../core/EnginePlugin';
import type { EngineSystem } from './SystemLayer';
import {
  LiveEditSession,
  type LiveEditProjection,
} from '../interactions/LiveEditSession';
import { committedConstraintSizeToken } from '../interactions/constraintCommitCoordinator';
import { projectPlannedEditIntents } from '../interactions/projectPlannedEditIntents';
import { DEFAULT_GEOMETRY_STAGES } from './sceneGeometry/defaultStages';
import type { GeometryProjectionEnvironment } from '../geometry-projection/environment';
import {
  collectGeometryInvalidation,
  geometryPlansEqual,
  graphGeometryRead,
  localGeometryRead,
  mergeDesiredGeometry,
  mergeGeometryPlans,
  patchedGeometryRead,
  writeGeometryPlan,
} from './sceneGeometry/readPlan';
import { NO_STAGE_TIMINGS, type StageTiming } from '../core/frameTiming';
import { ZERO_GEOMETRY_FRAME_STATS } from './sceneGeometry/types';
import type {
  GeometryFrameStats,
  GeometryProjectionDiagnostic,
  GeometryProjectionOptions,
  GeometryProjectionResult,
  GeometryReadView,
  GeometrySize,
  GeometryStage,
  SceneGeometryPlan,
} from './sceneGeometry/types';
import {
  MAX_SYNC_TEXT_MEASUREMENT_BYTES,
  TextLayoutMetricsError,
  type TextLayoutMetricsProvider,
  type TextMeasurementAdmission,
} from '../text-metrics/types';
import { getActiveTextLayoutMetricsProvider } from '../text-metrics/activeTextLayoutMetricsProvider';

export { ZERO_GEOMETRY_FRAME_STATS } from './sceneGeometry/types';
export type {
  GeometryFrameStats,
  GeometryProjectionDiagnostic,
  GeometryProjectionOptions,
  GeometryProjectionResult,
  GeometryReadView,
  GeometrySize,
  GeometryStage,
  GeometryStageContext,
  SceneGeometryPlan,
} from './sceneGeometry/types';

const ALL_SENTINEL = '__all__';

/** Freeze an accumulated per-stage map into the result's stage list. */
function collectStageDurations(
  stageMs: ReadonlyMap<string, number> | null,
): readonly StageTiming[] {
  if (!stageMs) return NO_STAGE_TIMINGS;
  return Object.freeze(
    [...stageMs].map(([name, ms]) => Object.freeze({ name, ms })),
  );
}

/** Pure coordinator for geometry derived from an effective scene read. */
export class SceneGeometryProjection {
  private readonly stages: readonly GeometryStage[];
  private readonly maxPasses: number;
  private readonly environment?: GeometryProjectionEnvironment;
  /** `undefined` reads the live binding, `null` explicitly disables sizing. */
  private readonly textLayoutMetrics?: TextLayoutMetricsProvider | null;

  constructor(
    options: {
      readonly stages?: readonly GeometryStage[];
      readonly maxPasses?: number;
      readonly environment?: GeometryProjectionEnvironment;
      readonly textLayoutMetrics?: TextLayoutMetricsProvider | null;
    } = {},
  ) {
    this.environment = options.environment;
    this.textLayoutMetrics = options.textLayoutMetrics !== undefined
      ? options.textLayoutMetrics
      : options.environment
        ? null
        : undefined;
    this.stages = Object.freeze([
      ...(options.stages ??
        (options.environment
          ? options.environment.createStages(options.environment)
          : DEFAULT_GEOMETRY_STAGES)),
    ]);
    this.maxPasses = options.maxPasses ?? 8;
  }

  project(
    read: GeometryReadView,
    options: GeometryProjectionOptions = {},
  ): GeometryProjectionResult {
    const textLayoutMetrics = this.textLayoutMetrics === undefined
      ? getActiveTextLayoutMetricsProvider()
      : this.textLayoutMetrics;
    const affectedIds = collectGeometryInvalidation(
      read,
      options.invalidatedIds,
      this.environment?.compareCodeUnits,
    );
    const previousContainerSizes = options.previousContainerSizes ?? new Map();
    let patches: SceneGeometryPlan = new Map();
    let passes = 0;
    let changingStages: string[] = [];
    let passDiagnostics: GeometryProjectionDiagnostic[] = [];
    // Per-stage wall time, accumulated across passes. `null` on an unmeasured
    // frame so the loop below takes no clock reading at all.
    const stageMs = options.measureStages ? new Map<string, number>() : null;

    for (let pass = 1; pass <= this.maxPasses; pass += 1) {
      passes = pass;
      passDiagnostics = [];
      let admittedTextBytes = 0;
      let textLimitReported = false;
      // One ledger spans every stage in this fixpoint pass. It resets on the
      // next pass, but deterministic ordering means each pass admits the same
      // prefix; the typed diagnostic exposes that the tail is not ready.
      const textMeasurementAdmission: TextMeasurementAdmission = {
        get exhausted() {
          return textLimitReported;
        },
        admit: (nodeId, encodedBytes) => {
          if (
            textLimitReported ||
            admittedTextBytes + encodedBytes > MAX_SYNC_TEXT_MEASUREMENT_BYTES
          ) {
            if (!textLimitReported) {
              textLimitReported = true;
              passDiagnostics.push({
                kind: 'text-measurement-limit',
                passes: pass,
                stages: ['text-intrinsic'],
                affectedIds: [nodeId],
                maxBytes: MAX_SYNC_TEXT_MEASUREMENT_BYTES,
                admittedBytes: admittedTextBytes,
                firstRejectedNodeId: nodeId,
                firstRejectedBytes: encodedBytes,
              });
            }
            throw new TextLayoutMetricsError(
              `the geometry pass admitted ${admittedTextBytes} document bytes; node ${nodeId} needs ${encodedBytes} more than the ${MAX_SYNC_TEXT_MEASUREMENT_BYTES}-byte synchronous limit`,
              'measurement-limit-exceeded',
            );
          }
          admittedTextBytes += encodedBytes;
        },
      };
      const beforePass = patches;
      changingStages = [];
      for (const stage of this.stages) {
        const beforeStage = patches;
        const start = stageMs ? performance.now() : 0;
        const desired = stage.project({
          baseRead: read,
          read: patchedGeometryRead(read, patches),
          affectedIds,
          previousContainerSizes,
          environment: this.environment,
          textLayoutMetrics,
          activeTextCreationProperties: options.activeTextCreationProperties,
          textMeasurementAdmission,
          reportDiagnostic: (diagnostic) => passDiagnostics.push(diagnostic),
        });
        patches = mergeDesiredGeometry(read, patches, desired);
        if (stageMs) {
          stageMs.set(
            stage.name,
            (stageMs.get(stage.name) ?? 0) + (performance.now() - start),
          );
        }
        if (!geometryPlansEqual(beforeStage, patches))
          changingStages.push(stage.name);
      }
      if (geometryPlansEqual(beforePass, patches)) {
        return {
          patches,
          passes,
          diagnostics: Object.freeze(passDiagnostics),
          stageDurations: collectStageDurations(stageMs),
        };
      }
    }

    return {
      patches,
      passes,
      diagnostics: [
        ...passDiagnostics,
        {
          kind: 'non-convergence',
          passes,
          stages: changingStages,
          affectedIds: [...affectedIds].sort(
            this.environment?.compareCodeUnits,
          ),
        },
      ],
      stageDurations: collectStageDurations(stageMs),
    };
  }
}

/**
 * The registered name of {@link SceneGeometrySystem}. Exported because the
 * engine shell drains its per-frame counters through `getPlugin(name)` and the
 * two must not drift apart in a string literal.
 */
export const SCENE_GEOMETRY_SYSTEM_NAME = 'sceneGeometry';

/** The sole production writer for derived scene geometry. */
export class SceneGeometrySystem implements EngineSystem {
  readonly name = SCENE_GEOMETRY_SYSTEM_NAME;
  private context!: SharedEngineContext;
  private readonly projection: SceneGeometryProjection;
  private graph: SceneGraphLike | null = null;
  private version = -1;
  private geometryDeferred = false;
  private previousContainerSizes = new Map<string, GeometrySize>();
  private constraintTokens = new Map<string, number>();
  private diagnostics: readonly GeometryProjectionDiagnostic[] = [];
  /**
   * What the fixpoint did since the last {@link takeFrameStats} drain. Reset on
   * read rather than on write, so a frame in which `update` never ran — the
   * engine skips the systems pass on an empty dirty set — drains zeros instead
   * of the previous frame's numbers.
   */
  private frameStats: GeometryFrameStats = ZERO_GEOMETRY_FRAME_STATS;
  /**
   * Whether to bracket the fixpoint's stages this frame. Set by the engine from
   * "is a profiler sink registered", per frame — so the measurement follows the
   * profiler being open rather than a build flag, and costs nothing when it is
   * not.
   */
  private measureStages = false;

  constructor(
    projection: SceneGeometryProjection = new SceneGeometryProjection(),
  ) {
    this.projection = projection;
  }

  init(context: SharedEngineContext): void {
    this.context = context;
    this.rebind(context.state.getGraph());
  }

  update(dirty?: DirtyFlags): void {
    const graph = this.context.state.getGraph();
    if (graph !== this.graph) this.rebind(graph);
    if (this.context.state.canCommitDerivedGeometry?.() === false) {
      // Remote checkpoints already contain canonical geometry. Remember their
      // current sizes so resuming does not replay a stale parent resize.
      this.previousContainerSizes = this.captureContainerSizes(graph);
      this.version = graph.getVersion();
      this.geometryDeferred = true;
      return;
    }
    const versionChanged = graph.getVersion() !== this.version;
    const hasGeometryDirty = !!dirty && (dirty.nodes.size > 0 || dirty.editing);
    if (!versionChanged && !hasGeometryDirty && !this.geometryDeferred) return;

    const currentSizes = this.captureContainerSizes(graph);
    const previousSizes = new Map(this.previousContainerSizes);
    for (const [id, size] of currentSizes) {
      const token = committedConstraintSizeToken(graph, id, size);
      if (token !== undefined && this.constraintTokens.get(id) !== token) {
        this.constraintTokens.set(id, token);
        previousSizes.set(id, size);
      }
    }
    const invalidatedIds =
      this.geometryDeferred || !dirty || dirty.nodes.has(ALL_SENTINEL)
        ? undefined
        : [...dirty.nodes];
    const editingNodeId = this.context.state.getEditingState().nodeId;
    const result = this.projection.project(graphGeometryRead(graph), {
      invalidatedIds,
      previousContainerSizes: previousSizes,
      measureStages: this.measureStages,
      ...(editingNodeId
        ? {
            activeTextCreationProperties: {
              nodeId: editingNodeId,
              value: this.context.state.getCreationProperties('text'),
            },
          }
        : {}),
    });
    this.diagnostics = result.diagnostics;
    this.frameStats = {
      patches: result.patches.size,
      passes: result.passes,
      nonConvergence: result.diagnostics.filter(
        (diagnostic) => diagnostic.kind === 'non-convergence',
      ).length,
      stages: result.stageDurations,
    };

    if (
      !result.diagnostics.some(
        (diagnostic) => diagnostic.kind === 'non-convergence',
      ) &&
      result.patches.size > 0
    ) {
      this.context.state.commitEphemeral(() =>
        writeGeometryPlan(graph, result.patches),
      );
      this.refeed(dirty, result.patches);
    }
    this.previousContainerSizes = this.captureContainerSizes(graph);
    this.version = graph.getVersion();
    this.geometryDeferred = false;
  }

  getDiagnostics(): readonly GeometryProjectionDiagnostic[] {
    return this.diagnostics;
  }

  /**
   * Bracket the fixpoint's stages on subsequent frames (or stop). The engine
   * mirrors its profiler-sink state here every frame.
   */
  setMeasureStages(measure: boolean): void {
    this.measureStages = measure;
  }

  /**
   * Drain what the fixpoint did since the last call. DRAINING, not peeking: the
   * caller is the per-frame profiler sample, and a frame the systems pass sat
   * out must report zeros rather than repeating the last frame that ran.
   */
  takeFrameStats(): GeometryFrameStats {
    const stats = this.frameStats;
    this.frameStats = ZERO_GEOMETRY_FRAME_STATS;
    return stats;
  }

  destroy(): void {
    this.graph = null;
    this.previousContainerSizes.clear();
    this.constraintTokens.clear();
    this.diagnostics = [];
    this.frameStats = ZERO_GEOMETRY_FRAME_STATS;
    this.measureStages = false;
    this.geometryDeferred = false;
  }

  private rebind(graph: SceneGraphLike): void {
    this.graph = graph;
    this.previousContainerSizes = this.captureContainerSizes(graph);
    this.constraintTokens.clear();
    this.version = -1;
    this.geometryDeferred = false;
  }

  private captureContainerSizes(
    graph: SceneGraphLike,
  ): Map<string, GeometrySize> {
    const result = new Map<string, GeometrySize>();
    for (const [id, node] of graph.getAllNodes()) {
      if (!getParentingConfig(node).acceptsChildren) continue;
      const { width, height } = node.components.transform;
      result.set(id, { width, height });
    }
    return result;
  }

  private refeed(
    dirty: DirtyFlags | undefined,
    patches: SceneGeometryPlan,
  ): void {
    if (!dirty || dirty.nodes.has(ALL_SENTINEL)) return;
    for (const [id, patch] of patches) {
      dirty.nodes.add(id);
      let touched = dirty.nodeTouches.get(id);
      if (!touched) {
        touched = new Set<keyof NodeComponents>();
        dirty.nodeTouches.set(id, touched);
      }
      for (const key of Object.keys(patch) as (keyof NodeComponents)[])
        touched.add(key);
    }
  }
}

interface LayoutEditRead {
  readonly pageId: string;
  readonly graph: SceneGraphLike;
  readonly components: ComponentIndexReader;
}

interface LayoutCommitPlan {
  readonly overrides: SceneGeometryPlan;
  readonly sourcePlanCount: number;
}

class LayoutLiveEditProjection implements LiveEditProjection<
  readonly LayoutEditIntent[],
  undefined,
  LayoutEditRead,
  LayoutCommitPlan,
  SceneGraphLike
> {
  private readonly localScene: LocalScene;
  private readonly readLatest: () => LayoutEditRead;
  private readonly geometryOwner = Symbol('scene-geometry-projection');
  private readonly geometry = new SceneGeometryProjection();
  private sourceOwner: OverlayOwner | null = null;
  private source: OwnedLocalScene | null = null;
  private derived: OwnedLocalScene | null = null;
  private readonly intentsByKey = new Map<string, LayoutEditIntent>();
  private sourceIds = new Set<string>();
  private derivedIds = new Set<string>();

  constructor(localScene: LocalScene, readLatest: () => LayoutEditRead) {
    this.localScene = localScene;
    this.readLatest = readLatest;
  }

  capture(): undefined {
    return undefined;
  }

  begin(owner: OverlayOwner): void {
    this.sourceOwner = owner;
    this.source = this.localScene.forOwner(owner);
    this.derived = this.localScene.forOwner(this.geometryOwner);
  }

  preview(_owner: OverlayOwner, intents: readonly LayoutEditIntent[]): void {
    const next = new Map(this.intentsByKey);
    for (const intent of intents) {
      next.set(editIntentKey(intent), intent);
    }
    this.buildSourcePlan(this.readLatest(), [...next.values()]);
    this.intentsByKey.clear();
    for (const [key, intent] of next) this.intentsByKey.set(key, intent);
    this.refresh(true);
  }

  refresh(rejectInvalid = false): boolean {
    if (
      !this.sourceOwner ||
      !this.source ||
      !this.derived ||
      this.intentsByKey.size === 0
    )
      return false;
    let source: ReturnType<LayoutLiveEditProjection['buildSourcePlan']>;
    try {
      source = this.buildSourcePlan(this.readLatest());
    } catch (error) {
      if (rejectInvalid || !(error instanceof EditIntentRejectedError)) {
        throw error;
      }
      return false;
    }
    this.applyPreview(this.source, this.sourceIds, source.patches);
    const derived = this.geometry.project(
      localGeometryRead(this.localScene, this.geometryOwner),
      { invalidatedIds: source.affectedNodeIds },
    );
    if (derived.diagnostics.length > 0) return false;
    this.applyPreview(this.derived, this.derivedIds, derived.patches);
    return source.planCount > 0;
  }

  prepareCommit(
    _intent: readonly LayoutEditIntent[],
    _snapshot: undefined,
    latest: LayoutEditRead,
  ): LayoutCommitPlan {
    const source = this.buildSourcePlan(latest);
    const geometry = this.geometry.project(
      patchedGeometryRead(graphGeometryRead(latest.graph), source.patches),
      { invalidatedIds: source.affectedNodeIds },
    );
    if (geometry.diagnostics.length > 0) {
      throw new Error('Scene geometry projection did not converge');
    }
    return {
      overrides: mergeGeometryPlans(source.patches, geometry.patches),
      sourcePlanCount: source.planCount,
    };
  }

  shouldCommit(plan: LayoutCommitPlan): boolean {
    return plan.sourcePlanCount > 0;
  }

  applyCommit(plan: LayoutCommitPlan, graph: SceneGraphLike): void {
    writeGeometryPlan(graph, plan.overrides);
  }

  release(): void {
    this.source?.clear();
    this.derived?.clear();
    this.source = null;
    this.derived = null;
    this.sourceOwner = null;
    this.sourceIds.clear();
    this.derivedIds.clear();
    this.intentsByKey.clear();
  }

  private buildSourcePlan(
    read: LayoutEditRead,
    intents: readonly LayoutEditIntent[] = [...this.intentsByKey.values()],
  ): {
    readonly patches: SceneGeometryPlan;
    readonly affectedNodeIds: readonly string[];
    readonly planCount: number;
  } {
    const result = planEditIntents(read, intents);
    if (!result.ok) {
      throw new EditIntentRejectedError(result.intent, result.decision);
    }
    const affectedNodeIds = new Set<string>();
    for (const plan of result.plans) {
      if ('nodeId' in plan.write) affectedNodeIds.add(plan.write.nodeId);
      if ('instanceId' in plan.write)
        affectedNodeIds.add(plan.write.instanceId);
    }
    return {
      patches: projectPlannedEditIntents(result.plans),
      affectedNodeIds: [...affectedNodeIds],
      planCount: result.plans.length,
    };
  }

  private applyPreview(
    owner: OwnedLocalScene,
    previousIds: Set<string>,
    plan: SceneGeometryPlan,
  ): void {
    owner.batch(() => {
      for (const id of previousIds)
        if (!plan.has(id)) owner.releaseOverride(id);
      for (const [id, patch] of plan) owner.overrideNode(id, patch);
    });
    previousIds.clear();
    for (const id of plan.keys()) previousIds.add(id);
  }
}

/** Owner-scoped semantic layout gesture with one final workspace action. */
export class LayoutLiveEditSession {
  private readonly projection: LayoutLiveEditProjection;
  private readonly state: CanvasStateProvider;
  private unsubscribe: (() => void) | null = null;
  private readonly session: LiveEditSession<
    readonly LayoutEditIntent[],
    undefined,
    LayoutEditRead,
    LayoutCommitPlan,
    SceneGraphLike
  >;

  constructor(options: {
    readonly state: CanvasStateProvider;
    readonly localScene: LocalScene;
    readonly owner?: OverlayOwner;
  }) {
    this.state = options.state;
    const readLatest = (): LayoutEditRead => ({
      pageId: options.state.getActivePageId(),
      graph: options.state.getGraph(),
      components: options.state.getComponentIndex(),
    });
    this.projection = new LayoutLiveEditProjection(
      options.localScene,
      readLatest,
    );
    this.session = new LiveEditSession({
      owner: options.owner ?? Symbol('layout-live-edit'),
      projection: this.projection,
      readLatest,
      getCommitIdentity: () => options.state.getGraph(),
      runAction: (label, action) => options.state.commit(label, action),
    });
  }

  begin(): void {
    this.session.begin();
    this.unsubscribe =
      this.state.subscribe?.(() => {
        if (!this.projection.refresh()) this.cancel();
      }) ?? null;
  }
  preview(intents: readonly LayoutEditIntent[]): void {
    this.session.preview(intents);
  }
  commit(label: string): Promise<void> {
    this.stopObserving();
    return this.session.commit(label);
  }
  cancel(): void {
    this.stopObserving();
    this.session.cancel();
  }

  private stopObserving(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
  }
}
