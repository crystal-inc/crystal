import { generateId, createCacheScope } from '@repo/shared';
import type { PresenceProvider } from '../core/PresenceProvider';
import { createAuthoredLocalScenePublisher } from '../core/AuthoredLocalScenePublisher';
import {
  changedTransformCyclePath,
  createGeometryPlanCycleDetector,
} from './sceneGeometry/planCycles';
import {
  getParentingConfig,
  normalizeTransformForWrite,
  type BaseNode,
  isAutoFittingContainer,
  type NodeComponents,
} from '@repo/engine/nodes';
import {
  EditIntentRejectedError,
  editIntentKey,
  planEditIntents,
  type LayoutEditIntent,
  type PreparedContainerWrap,
  type PreparedWrapTransform,
} from '@repo/engine/operations';
import {
  SceneGraph,
  type ComponentIndexReader,
  type LocalScene,
  type LocalSceneComponentPatch,
  type OverlayOwner,
  type OwnedLocalScene,
  type SceneGraphLike,
  type SceneGraphCausalSubscription,
  type SceneGraphWriteFact,
} from '@repo/engine/scene';
import type { CanvasStateProvider, DirtyFlags } from '../types';
import { LocalScene as NativeLocalScene } from '@repo/engine/scene';
import type { SharedEngineContext } from '../core/EnginePlugin';
import { ALL_SENTINEL } from '../core/DirtyTracker';
import type { EngineSystem } from './SystemLayer';
import {
  LiveEditSession,
  type LiveEditProjection,
} from '../interactions/LiveEditSession';
import { committedConstraintSizeToken } from '../interactions/constraintCommitCoordinator';
import {
  resolvedInstanceGeometryGraph,
  hasUnprovedInstanceGeometry,
  isInstanceGeometryInput,
  type ResolvedInstanceGeometryGraph,
} from '../rendering/helpers/effectiveSceneGraph';
import { projectPlannedEditIntents } from '../interactions/projectPlannedEditIntents';
import { projectedSceneGraph } from '../rendering/helpers/projectedSceneGraph';
import {
  DEFAULT_GEOMETRY_STAGES,
  prepareDefaultGeometryStageCandidates,
} from './sceneGeometry/defaultStages';
import {
  geometryInvalidationsForDirty,
  prepareWholeScopeGeometryInvalidations,
  textContentInvalidations,
  WholeScopeGeometryInvalidations,
} from './sceneGeometry/invalidation';

// Module-owned canonical identities; later exported stage/vector mutation cannot grant authority.
const CANONICAL_DEFAULT_STAGE_METHODS = DEFAULT_GEOMETRY_STAGES.map(
  (stage) => ({
    stage,
    name: Object.getOwnPropertyDescriptor(stage, 'name')?.value,
    project: Object.getOwnPropertyDescriptor(stage, 'project')?.value,
  }),
);
import {
  GeometryInvalidInputError,
  GeometryMissingBoundsError,
  GeometryResourcePendingError,
  type GeometryProjectionEnvironment,
} from '../geometry-projection/environment';
import {
  collectGeometryInvalidation,
  geometryPlansEqual,
  geometryValueEqual,
  graphGeometryRead,
  mergeDesiredGeometry,
  mergeGeometryPlans,
  patchedGeometryRead,
  ownedTransformGeometryRead,
  resumeGeometryPlan,
  writeGeometryPlan,
} from './sceneGeometry/readPlan';
import { NO_STAGE_TIMINGS, type StageTiming } from '../core/frameTiming';
import type { NodeComponentOverride } from '../core/PresenceProvider';
import {
  ZERO_GEOMETRY_FRAME_STATS,
  isCurrentFlexFractionalTransform,
  markCurrentFlexFractionalTransform,
  type GeometryTransformField,
} from './sceneGeometry/types';
import {
  GEOMETRY_QUANTITIES,
  buildGeometryDependencies,
  buildCompactGeometryDependencies,
  materializeGeometryDependencies,
  buildGeometryNodeOrder,
  orderedGeometryTasks,
  orderedGeometryNodes,
  coversGeometryScope,
  hasGeometryDependencies,
  planGeometryWorklist,
  planGeometryAffectedIds,
  stableCyclePath,
  type GeometryDependencyGraph,
  type GeometryDependencyIndex,
  type GeometryTaskOrder,
  type GeometryNodeOrder,
  type GeometryInvalidationFact,
  type GeometryQuantityRef,
} from './sceneGeometry/dependencyGraph';
import type {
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
import {
  MAX_SYNC_TEXT_MEASUREMENT_BYTES,
  TextLayoutMetricsError,
  type TextLayoutMetricsProvider,
  type TextMeasurementAdmission,
} from '../text-metrics/types';
import { getActiveTextLayoutMetricsProvider } from '../text-metrics/activeTextLayoutMetricsProvider';
import { PendingConstraintBaselines } from './sceneGeometry/constraintBaselines';
import {
  GeometryInputLedger,
  GeometryOutputCollector,
  outputKey,
} from './sceneGeometry/causalGeometry';
import {
  projectPreparedFixedRootFlex,
  type PreparedFixedRootFlexProjection,
} from './sceneGeometry/projectPreparedFixedRootFlex';
import {
  readSettledFixedRoot,
  revokeSettledFixedRoot,
  settledFixedRootMember,
} from './sceneGeometry/settledFixedRoot';
import { NativeGeometryAncestry } from './sceneGeometry/nativeGeometryAncestry';

export { ZERO_GEOMETRY_FRAME_STATS } from './sceneGeometry/types';
export {
  geometryInvalidationsForDirty,
  prepareWholeScopeGeometryInvalidations,
} from './sceneGeometry/invalidation';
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

function instanceResolutionRejection(
  graph: SceneGraphLike,
): string | undefined {
  return 'rejectedInstanceId' in graph
    ? (graph as ResolvedInstanceGeometryGraph).rejectedInstanceId()
    : undefined;
}

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function hasFullTasks(
  graph: GeometryDependencyIndex | GeometryNodeOrder,
): graph is GeometryTaskOrder {
  return Array.isArray((graph as Partial<GeometryTaskOrder>).tasks);
}

function fullTasks(
  graph: GeometryDependencyIndex | GeometryNodeOrder,
  compareIds: (left: string, right: string) => number,
): readonly GeometryQuantityRef[] {
  return hasFullTasks(graph)
    ? graph.tasks
    : orderedGeometryTasks(graph, compareIds);
}

function factsForAffectedIds(
  affectedIds: ReadonlySet<string>,
): readonly GeometryInvalidationFact[] {
  return [...affectedIds].flatMap((nodeId) =>
    [
      'intrinsic-inline',
      'intrinsic-block',
      'baseline',
      'allocated-inline',
      'allocated-block',
      'position-inline',
      'position-block',
      'reservation-inline',
      'reservation-block',
      'final-transform',
    ].map((quantity) => ({
      nodeId,
      quantity: quantity as GeometryQuantityRef['quantity'],
      reason: 'node-change' as const,
    })),
  );
}

// Provenance of the existing dependency index, not a second geometry cache.
// Foreign projections keep their original whole-document prepared view.
const rootScopedGeometryOrders = new WeakSet<GeometryNodeOrder>();
function retainGeometryOrderScope<T extends GeometryNodeOrder>(
  previous: GeometryNodeOrder,
  next: T,
): T {
  if (rootScopedGeometryOrders.has(previous))
    rootScopedGeometryOrders.add(next);
  return next;
}

function geometryGraphRoots(
  read: GeometryReadView,
  seedNodeIds?: readonly string[],
  maxTasks?: number,
): {
  readonly rootIds: readonly string[];
  readonly overflow: readonly string[] | null;
} {
  const maximumNodes =
    maxTasks === undefined
      ? Number.MAX_SAFE_INTEGER
      : Math.floor(maxTasks / GEOMETRY_QUANTITIES.length);
  const roots = new Set<string>();
  if (seedNodeIds === undefined) {
    for (const rootId of read.getRootIds()) roots.add(rootId);
  } else {
    const seeds = [...new Set(seedNodeIds)].sort(compareCodeUnits);
    // Explicit budgets retain the exact scalar overflow/read prefix.
    const ancestry =
      maxTasks === undefined ? NativeGeometryAncestry.create(read) : undefined;
    try {
      for (const seed of seeds) {
        const known = ancestry?.walk(seed);
        if (known !== undefined) {
          if (known) roots.add(known);
          continue;
        }
        let currentId: string | null | undefined = seed;
        let rootId: string | null = null;
        const ancestors = new Set<string>();
        while (currentId && !ancestors.has(currentId)) {
          ancestors.add(currentId);
          if (!read.getNode(currentId)) {
            rootId = null;
            break;
          }
          if (ancestors.size > maximumNodes) {
            return {
              rootIds: [...roots],
              overflow: [...ancestors],
            };
          }
          rootId = currentId;
          currentId = read.getParentId(currentId);
        }
        if (rootId) {
          roots.add(rootId);
          if (roots.size > maximumNodes) {
            return {
              rootIds: [...roots].sort(compareCodeUnits),
              overflow: [...roots],
            };
          }
        }
        // A declined raw header/cycle keeps the scalar semantics, then renews
        // the source before another seed can consult an earlier completed tail.
        ancestry?.sync();
      }
    } finally {
      ancestry?.dispose();
    }
  }
  return { rootIds: [...roots].sort(compareCodeUnits), overflow: null };
}

function geometryGraphScope(
  read: GeometryReadView,
  seedNodeIds?: readonly string[],
  maxTasks?: number,
): {
  readonly rootIds: readonly string[];
  readonly overflow: readonly string[] | null;
} {
  const discovered = geometryGraphRoots(read, seedNodeIds, maxTasks);
  if (discovered.overflow !== null) return discovered;
  const rootIds = discovered.rootIds;
  const maximumNodes =
    maxTasks === undefined
      ? Number.MAX_SAFE_INTEGER
      : Math.floor(maxTasks / GEOMETRY_QUANTITIES.length);
  const pending = [...rootIds].reverse();
  const visited = new Set<string>();
  while (pending.length > 0) {
    const nodeId = pending.pop()!;
    if (visited.has(nodeId) || !read.getNode(nodeId)) continue;
    visited.add(nodeId);
    if (visited.size > maximumNodes) {
      return {
        rootIds,
        overflow: [...visited],
      };
    }
    const childIds = read.getChildIds(nodeId);
    for (let index = childIds.length - 1; index >= 0; index -= 1) {
      pending.push(childIds[index]!);
    }
  }
  return {
    rootIds,
    overflow: null,
  };
}

/** Collect an accumulated per-stage map into the result's stage list. */
function collectStageDurations(
  stageMs: ReadonlyMap<string, number> | null,
): readonly StageTiming[] {
  if (!stageMs) return NO_STAGE_TIMINGS;
  return Object.freeze(
    [...stageMs].map(([name, ms]) => Object.freeze({ name, ms })),
  );
}

/** Closed default stages create private, transform-only Maps. Reuse their
 * wrappers and transfer the first non-empty Map instead of copying every row.
 * The coordinator revokes this ownership after any non-canonical invocation.
 */
function mergeCanonicalTransformPlans(
  baseRead: GeometryReadView,
  current: SceneGeometryPlan,
  desired: SceneGeometryPlan,
): SceneGeometryPlan {
  if (desired.size === 0) return current;
  if (current.size === 0) {
    // No previous plan or cycle-history entry can own this fresh stage Map.
    const result = desired as Map<string, NodeComponentOverride>;
    for (const [id, patch] of desired) {
      const base = baseRead.getNode(id);
      if (
        !base ||
        geometryValueEqual(patch.transform, base.components.transform)
      )
        result.delete(id);
    }
    return result.size === 0 ? current : result;
  }
  let result: Map<string, NodeComponentOverride> | undefined;
  for (const [id, patch] of desired) {
    const base = baseRead.getNode(id);
    if (!base) continue;
    const previous = (result ?? current).get(id);
    if (geometryValueEqual(patch.transform, base.components.transform)) {
      if (previous !== undefined) {
        result ??= new Map(current);
        result.delete(id);
      }
      continue;
    }
    if (
      previous !== undefined &&
      geometryValueEqual(previous.transform, patch.transform) &&
      isCurrentFlexFractionalTransform(previous) ===
        isCurrentFlexFractionalTransform(patch)
    )
      continue;
    result ??= new Map(current);
    result.set(id, patch);
  }
  return result ?? current;
}

/**
 * Hard ceiling on a raised per-pass text budget: 4 MiB of encoded text is far
 * past any page a person or an agent writes, and still bounds one pass.
 */
export const MAX_TEXT_MEASUREMENT_BYTES_PER_PASS = 4 * 1024 * 1024;

function assertTextMeasurementBudget(bytes: number): number {
  if (
    !Number.isSafeInteger(bytes) ||
    bytes < MAX_SYNC_TEXT_MEASUREMENT_BYTES ||
    bytes > MAX_TEXT_MEASUREMENT_BYTES_PER_PASS
  ) {
    throw new RangeError(
      `maxTextMeasurementBytesPerPass must be an integer in ${MAX_SYNC_TEXT_MEASUREMENT_BYTES}..${MAX_TEXT_MEASUREMENT_BYTES_PER_PASS}`,
    );
  }
  return bytes;
}

// Construction provenance, without retaining projection instances.
const nativeGeometryProjections = new WeakSet<SceneGeometryProjection>();

/** Pure coordinator for geometry derived from an effective scene read. */
export class SceneGeometryProjection {
  private readonly stages: readonly GeometryStage[];
  private readonly maxPasses: number;
  private readonly environment?: GeometryProjectionEnvironment;
  /** `undefined` reads the live binding, `null` explicitly disables sizing. */
  private readonly textLayoutMetrics?: TextLayoutMetricsProvider | null;
  private readonly getTextLayoutMetrics?: () => TextLayoutMetricsProvider | null;
  /**
   * Aggregate encoded text one projection may measure, across all of its
   * fixpoint passes (the option keeps its original name). Defaults to the
   * synchronous ceiling, which exists to keep an interactive frame responsive;
   * an off-thread caller that must settle a whole page (a server raster or
   * lint) may raise it, bounded by {@link MAX_TEXT_MEASUREMENT_BYTES_PER_PASS}.
   */
  private readonly maxTextMeasurementBytesPerPass: number;

  constructor(
    options: {
      readonly stages?: readonly GeometryStage[];
      readonly maxPasses?: number;
      readonly environment?: GeometryProjectionEnvironment;
      readonly textLayoutMetrics?: TextLayoutMetricsProvider | null;
      readonly getTextLayoutMetrics?: () => TextLayoutMetricsProvider | null;
      readonly maxTextMeasurementBytesPerPass?: number;
    } = {},
  ) {
    this.environment = options.environment;
    this.getTextLayoutMetrics = options.getTextLayoutMetrics;
    this.textLayoutMetrics =
      options.textLayoutMetrics !== undefined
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
    this.maxTextMeasurementBytesPerPass = assertTextMeasurementBudget(
      options.maxTextMeasurementBytesPerPass ?? MAX_SYNC_TEXT_MEASUREMENT_BYTES,
    );
    if (new.target === SceneGeometryProjection)
      nativeGeometryProjections.add(this);
  }

  /** Closed authority: names and subclass overrides do not grant default-stage semantics. */
  static hasCanonicalDefaultStages(
    projection: SceneGeometryProjection,
  ): boolean {
    if (!nativeGeometryProjections.has(projection)) return false;
    const stages: unknown = Object.getOwnPropertyDescriptor(
      projection,
      'stages',
    )?.value;
    if (!Array.isArray(stages)) return false;
    return (
      Object.getPrototypeOf(projection) === SceneGeometryProjection.prototype &&
      Object.getOwnPropertyDescriptor(projection, 'project') === undefined &&
      Object.getOwnPropertyDescriptor(
        SceneGeometryProjection.prototype,
        'project',
      )?.value === CANONICAL_PROJECTION_PROJECT &&
      stages.length === CANONICAL_DEFAULT_STAGE_METHODS.length &&
      stages.every((stage, index) => {
        const canonical = CANONICAL_DEFAULT_STAGE_METHODS[index];
        return (
          canonical !== undefined &&
          stage === canonical.stage &&
          typeof canonical.project === 'function' &&
          typeof canonical.name === 'string' &&
          Object.getOwnPropertyDescriptor(stage, 'project')?.value ===
            canonical.project &&
          Object.getOwnPropertyDescriptor(stage, 'name')?.value ===
            canonical.name
        );
      })
    );
  }

  /** Owned root-wrap input, canonical stages, and no external measurement/environment callbacks. */
  static projectPreparedWrap(
    projection: SceneGeometryProjection,
    prepared: PreparedContainerWrap,
    container: BaseNode,
  ): GeometryProjectionResult | undefined {
    const owned = projectOwnedPreparedWrap(projection, prepared, container);
    try {
      return owned?.result;
    } finally {
      owned?.release();
    }
  }

  project(
    read: GeometryReadView,
    options: GeometryProjectionOptions = {},
    preparedGraph?: GeometryDependencyIndex | GeometryNodeOrder,
    wholeScopeSeed?: WholeScopeGeometryInvalidations,
  ): GeometryProjectionResult {
    const textLayoutMetrics = this.getTextLayoutMetrics
      ? this.getTextLayoutMetrics()
      : this.textLayoutMetrics === undefined
        ? getActiveTextLayoutMetricsProvider()
        : this.textLayoutMetrics;
    const compareIds = this.environment?.compareCodeUnits ?? compareCodeUnits;
    const maxTasks = options.maxTasks ?? Number.MAX_SAFE_INTEGER;
    if (!Number.isSafeInteger(maxTasks) || maxTasks <= 0) {
      throw new RangeError('maxTasks must be a positive safe integer');
    }
    if (this.stages.length === 0) {
      return {
        patches: new Map(),
        passes: 1,
        diagnostics: [],
        stageDurations: NO_STAGE_TIMINGS,
      };
    }
    const canUseNodeFrontier =
      options.maxTasks === undefined &&
      read.getRevision !== undefined &&
      SceneGeometryProjection.hasCanonicalDefaultStages(this);
    // The measurement provider above may replace a canonical stage. A root-
    // scoped index is valid only for the built-in dependency semantics.
    if (
      preparedGraph !== undefined &&
      rootScopedGeometryOrders.has(preparedGraph) &&
      !canUseNodeFrontier
    ) {
      preparedGraph = buildGeometryNodeOrder(read);
    }
    const preparedSeed =
      options.invalidations === undefined &&
      options.invalidatedIds === undefined &&
      wholeScopeSeed !== undefined
        ? WholeScopeGeometryInvalidations.read(wholeScopeSeed)
        : undefined;
    // Validate membership against the actual effective read/order as well as
    // the raw native scene. Same revision alone proves no geometry invariant.
    const canUsePreparedSeed =
      canUseNodeFrontier &&
      preparedSeed !== undefined &&
      preparedGraph !== undefined &&
      read.getRevision?.() === preparedSeed.revision &&
      preparedGraph.depthByNodeId.size === preparedSeed.rows.size &&
      [...preparedGraph.depthByNodeId.keys()].every((id) =>
        preparedSeed.rows.has(id),
      );
    const invalidations =
      options.invalidations ??
      (canUsePreparedSeed || preparedSeed === undefined
        ? undefined
        : wholeScopeSeed!.resolve());
    const seedNodeIds =
      invalidations !== undefined
        ? invalidations.map(({ nodeId }) => nodeId)
        : options.invalidatedIds !== undefined &&
            options.invalidatedIds.length > 0
          ? options.invalidatedIds
          : undefined;
    const reusableGraph =
      options.maxTasks === undefined &&
      (invalidations !== undefined ||
        canUsePreparedSeed ||
        (preparedGraph !== undefined &&
          (hasFullTasks(preparedGraph) ||
            !hasGeometryDependencies(preparedGraph))))
        ? preparedGraph
        : undefined;
    const shouldDiscoverScope =
      reusableGraph === undefined &&
      (seedNodeIds !== undefined || options.maxTasks !== undefined);
    const scope = shouldDiscoverScope
      ? geometryGraphScope(read, seedNodeIds, options.maxTasks)
      : undefined;
    if (scope?.overflow) {
      return {
        patches: new Map(),
        passes: 1,
        diagnostics: [
          {
            kind: 'budget-exceeded',
            passes: 1,
            stages: [this.stages[0]!.name],
            affectedIds: [...scope.overflow].sort(compareIds),
            executedTaskCount: 0,
            taskCap: maxTasks,
          },
        ],
        stageDurations: NO_STAGE_TIMINGS,
      };
    }
    const taskOrder =
      reusableGraph ?? buildGeometryNodeOrder(read, scope?.rootIds);
    let dependencyGraph =
      reusableGraph && hasGeometryDependencies(reusableGraph)
        ? reusableGraph
        : undefined;
    const dependencies = (): GeometryDependencyIndex => {
      if (dependencyGraph === undefined) {
        dependencyGraph = canUseNodeFrontier
          ? buildCompactGeometryDependencies(read, taskOrder)
          : buildGeometryDependencies(read, taskOrder);
      }
      return dependencyGraph;
    };
    // Canonical stages consume the affected node set, not quantity ordering.
    // With every node already seeded, reachability cannot enlarge that set.
    // Explicit task budgets and custom stages still use the exact worklist;
    // cycle diagnostics resolve that same worklist lazily if needed.
    const invalidatedNodes =
      invalidations === undefined &&
      options.invalidatedIds !== undefined &&
      options.invalidatedIds.length > 0
        ? collectGeometryInvalidation(read, options.invalidatedIds, compareIds)
        : undefined;
    const coversScope =
      invalidatedNodes === undefined ||
      (invalidatedNodes.size === taskOrder.depthByNodeId.size &&
        [...invalidatedNodes].every((id) => taskOrder.depthByNodeId.has(id)));
    const wholeFrontier =
      canUseNodeFrontier &&
      (invalidations === undefined
        ? coversScope
        : coversGeometryScope(taskOrder, invalidations));
    const resolveWorklist = (): readonly GeometryQuantityRef[] => {
      const exactInvalidations =
        invalidations ??
        (preparedSeed === undefined ? undefined : wholeScopeSeed!.resolve());
      if (exactInvalidations !== undefined) {
        return planGeometryWorklist(
          dependencies(),
          exactInvalidations,
          compareIds,
        );
      }
      if (
        options.invalidatedIds === undefined ||
        options.invalidatedIds.length === 0
      ) {
        return fullTasks(taskOrder, compareIds);
      }
      return coversScope
        ? fullTasks(taskOrder, compareIds)
        : planGeometryWorklist(
            dependencies(),
            factsForAffectedIds(invalidatedNodes!),
            compareIds,
          );
    };
    const worklist = canUseNodeFrontier ? null : resolveWorklist();
    const affectedIds =
      worklist !== null
        ? new Set(worklist.map(({ nodeId }) => nodeId))
        : wholeFrontier
          ? orderedGeometryNodes(taskOrder, compareIds)
          : planGeometryAffectedIds(
              dependencies(),
              invalidations ?? factsForAffectedIds(invalidatedNodes!),
              compareIds,
            );
    const previousContainerSizes = options.previousContainerSizes ?? new Map();
    const sourceRevision = read.getRevision?.();
    let defaultStageCandidates:
      | ReturnType<typeof prepareDefaultGeometryStageCandidates>
      | undefined;
    // Discover only when a canonical stage asks, inside its diagnostic boundary.
    const getDefaultStageCandidates =
      canUseNodeFrontier && options.initialPatches === undefined
        ? () =>
            (defaultStageCandidates ??= prepareDefaultGeometryStageCandidates(
              read,
              affectedIds,
              this.environment,
            ))
        : undefined;
    let patches: SceneGeometryPlan = options.initialPatches ?? new Map();
    // A caller-owned initial plan can contain components beyond transforms.
    let ownsTransformPlan =
      canUseNodeFrontier && options.initialPatches === undefined;
    let passes = 0;
    let executedTaskCount = 0;
    let changingStages: string[] = [];
    const repeatedPlanAtPass = createGeometryPlanCycleDetector(
      compareIds,
      ownsTransformPlan,
    );
    repeatedPlanAtPass(patches, 0);
    let passDiagnostics: GeometryProjectionDiagnostic[] = [];
    // Per-stage wall time, accumulated across passes. `null` on an unmeasured
    // frame so the loop below takes no clock reading at all.
    const stageMs = options.measureStages ? new Map<string, number>() : null;

    // ONE ledger spans every stage of every fixpoint pass of this projection,
    // so the text a projection measures — and the SkParagraph layouts behind
    // it — is bounded per projection (per frame, for the canvas), not per
    // pass times `maxPasses`. A later pass re-reading text an earlier pass
    // already measured is free (the same-pass and settled-node hits in
    // `measureTextIntrinsic` do no work), which is what lets the fixpoint
    // converge over the admitted prefix. The diagnostic names the deferred
    // tail so a caller that settles across frames (SceneGeometrySystem)
    // projects exactly that next.
    let admittedTextBytes = 0;
    let textExhausted = false;
    let textLimit: GeometryProjectionDiagnostic | null = null;
    const deferredTextIds = new Set<string>();
    const reportTextLimit = (nodeId: string, encodedBytes: number): void => {
      textLimit ??= {
        kind: 'text-measurement-limit',
        passes,
        stages: ['text-intrinsic'],
        affectedIds: [nodeId],
        maxBytes: this.maxTextMeasurementBytesPerPass,
        admittedBytes: admittedTextBytes,
        firstRejectedNodeId: nodeId,
        firstRejectedBytes: encodedBytes,
      };
    };
    const textMeasurementAdmission: TextMeasurementAdmission = {
      get exhausted() {
        return textExhausted;
      },
      defer: (nodeId) => {
        deferredTextIds.add(nodeId);
      },
      refuse: reportTextLimit,
      admit: (nodeId, encodedBytes) => {
        if (
          textExhausted ||
          admittedTextBytes + encodedBytes > this.maxTextMeasurementBytesPerPass
        ) {
          // A request within the per-request limit could be admitted by a
          // fresh projection; one beyond it never can, and is not owed.
          if (encodedBytes <= MAX_SYNC_TEXT_MEASUREMENT_BYTES) {
            deferredTextIds.add(nodeId);
          }
          textExhausted = true;
          reportTextLimit(nodeId, encodedBytes);
          throw new TextLayoutMetricsError(
            `the geometry projection admitted ${admittedTextBytes} document bytes; node ${nodeId} needs ${encodedBytes} more than the ${this.maxTextMeasurementBytesPerPass}-byte limit`,
            'measurement-limit-exceeded',
          );
        }
        admittedTextBytes += encodedBytes;
      },
    };

    for (let pass = 1; pass <= this.maxPasses; pass += 1) {
      passes = pass;
      passDiagnostics = [];
      const beforePass = patches;
      changingStages = [];
      for (const [stageIndex, stage] of this.stages.entries()) {
        if (
          worklist !== null &&
          executedTaskCount + worklist.length > maxTasks
        ) {
          return {
            patches: new Map(),
            passes,
            diagnostics: [
              {
                kind: 'budget-exceeded',
                passes,
                stages: [stage.name],
                affectedIds: [...affectedIds].sort(compareIds),
                executedTaskCount,
                taskCap: maxTasks,
              },
            ],
            stageDurations: collectStageDurations(stageMs),
          };
        }
        executedTaskCount += worklist?.length ?? 0;
        options.outputTracking?.beginStage();
        const beforeStage = patches;
        const start = stageMs ? performance.now() : 0;
        let desired: SceneGeometryPlan;
        const reported = options.outputTracking ? new Set<string>() : undefined;
        try {
          const project = stage.project;
          // Providers can replace exported stage methods during this call.
          // Once foreign patches enter the plan, later default stages cannot
          // regain transform-only ownership by restoring those methods.
          ownsTransformPlan &&=
            project === CANONICAL_DEFAULT_STAGE_METHODS[stageIndex]?.project;
          desired = Reflect.apply(project, stage, [
            {
              ...(options.outputTracking
                ? {
                    baselineResource: (id, version) =>
                      options.outputTracking!.baselineResource(id, version),
                    deferOutput: (id) => options.outputTracking!.defer(id),
                    reportOutput: (scope) => {
                      reported!.add(outputKey(scope.nodeId, scope.field));
                      options.outputTracking!.report(scope);
                    },
                  }
                : {}),
              baseRead: read,
              read: ownsTransformPlan
                ? ownedTransformGeometryRead(read, patches)
                : patchedGeometryRead(read, patches),
              affectedIds,
              ...(getDefaultStageCandidates === undefined
                ? {}
                : { getDefaultStageCandidates }),
              previousContainerSizes,
              constraintBaselines: options.constraintBaselines,
              environment: this.environment,
              textLayoutMetrics,
              activeTextCreationProperties:
                options.activeTextCreationProperties,
              textMeasurementAdmission,
              reportDiagnostic: (diagnostic) =>
                passDiagnostics.push(diagnostic),
            } satisfies GeometryStageContext,
          ]);
        } catch (error) {
          if (error instanceof GeometryInvalidInputError) {
            return {
              patches: new Map(),
              passes,
              diagnostics: [
                {
                  kind: 'invalid-input',
                  passes,
                  stages: [stage.name],
                  affectedIds: [...affectedIds].sort(compareIds),
                  inputDiagnostics: [...error.diagnostics]
                    .sort(
                      (left, right) =>
                        compareIds(left.path, right.path) ||
                        compareIds(left.code, right.code),
                    )
                    .slice(0, 64),
                },
              ],
              stageDurations: collectStageDurations(stageMs),
            };
          }
          if (error instanceof GeometryMissingBoundsError) {
            return {
              patches: new Map(),
              passes,
              diagnostics: [
                {
                  kind: 'missing-bounds',
                  passes,
                  stages: [stage.name],
                  affectedIds: [
                    ...new Set([...affectedIds, error.nodeId]),
                  ].sort(compareIds),
                },
              ],
              stageDurations: collectStageDurations(stageMs),
            };
          }
          if (!(error instanceof GeometryResourcePendingError)) throw error;
          return {
            patches: new Map(),
            passes,
            diagnostics: [
              {
                kind: 'resource-pending',
                passes,
                stages: [stage.name],
                affectedIds: [...affectedIds].sort(compareIds),
                resourceKeys: [error.resourceKey],
              },
            ],
            stageDurations: collectStageDurations(stageMs),
          };
        }
        if (
          sourceRevision !== undefined &&
          read.getRevision?.() !== sourceRevision
        ) {
          return {
            patches: new Map(),
            passes,
            diagnostics: [
              {
                kind: 'stale-revision',
                passes,
                stages: [stage.name],
                affectedIds: [...affectedIds].sort(compareIds),
              },
            ],
            stageDurations: collectStageDurations(stageMs),
          };
        }
        if (options.outputTracking) {
          for (const [id, patch] of desired) {
            const before = patchedGeometryRead(read, patches).getNode(id)
              ?.components.transform;
            for (const field of ['x', 'y', 'width', 'height'] as const) {
              if (
                patch.transform?.[field] !== undefined &&
                patch.transform[field] !== before?.[field] &&
                !reported!.has(outputKey(id, field))
              )
                options.outputTracking.unknown(id, field);
            }
          }
        }
        patches = ownsTransformPlan
          ? mergeCanonicalTransformPlans(read, patches, desired)
          : mergeDesiredGeometry(read, patches, desired);
        if (stageMs) {
          stageMs.set(
            stage.name,
            (stageMs.get(stage.name) ?? 0) + (performance.now() - start),
          );
        }
        if (!geometryPlansEqual(beforeStage, patches))
          changingStages.push(stage.name);
      }
      // Assigned inside the ledger's closure, which flow analysis cannot see.
      const limit = textLimit as GeometryProjectionDiagnostic | null;
      if (limit !== null) {
        passDiagnostics.unshift(
          deferredTextIds.size === 0
            ? limit
            : {
                ...limit,
                deferredIds: Object.freeze(
                  [...deferredTextIds].sort(compareIds),
                ),
              },
        );
      }
      if (geometryPlansEqual(beforePass, patches)) {
        return {
          patches,
          passes,
          diagnostics: Object.freeze(passDiagnostics),
          stageDurations: collectStageDurations(stageMs),
        };
      }
      const repeatedAtPass = repeatedPlanAtPass(patches, pass);
      if (repeatedAtPass !== undefined) {
        const dependencyCycle = stableCyclePath(
          dependencies(),
          worklist ?? resolveWorklist(),
          compareIds,
        );
        return {
          patches: new Map(),
          passes,
          diagnostics: [
            {
              kind: 'cycle',
              passes,
              stages: changingStages,
              affectedIds: [...affectedIds].sort(compareIds),
              period: passes - repeatedAtPass,
              repeatedAtPass,
              cyclePath:
                dependencyCycle.length > 0
                  ? dependencyCycle
                  : changedTransformCyclePath(beforePass, patches, compareIds),
            },
          ],
          stageDurations: collectStageDurations(stageMs),
        };
      }
    }

    return {
      patches: new Map(),
      passes,
      diagnostics: [
        ...passDiagnostics,
        {
          kind: 'non-convergence',
          passes,
          stages: changingStages,
          affectedIds: [...affectedIds].sort(compareIds),
        },
      ],
      stageDurations: collectStageDurations(stageMs),
    };
  }
}

/** Partition current geometry writes through the shared precision and causal policy. */
function collectGeometryTransformWrites(
  node: BaseNode,
  patch: NodeComponentOverride,
  outputs: GeometryOutputCollector,
  owned: NonNullable<LocalSceneComponentPatch['transform']>,
  privateTransform?: NonNullable<LocalSceneComponentPatch['transform']>,
): void {
  const desired =
    patch.transform &&
    (isCurrentFlexFractionalTransform(patch)
      ? patch.transform
      : normalizeTransformForWrite(node.type, patch.transform));
  for (const [field, value] of Object.entries(desired ?? {})) {
    if (
      geometryValueEqual(
        value,
        node.components.transform[
          field as keyof typeof node.components.transform
        ],
      )
    )
      continue;
    if (
      ['x', 'y', 'width', 'height'].includes(field) &&
      outputs.canPublish(node.id, field as GeometryTransformField)
    ) {
      Object.assign(owned, { [field]: value });
      if (privateTransform)
        delete privateTransform[field as keyof typeof privateTransform];
    } else if (privateTransform)
      Object.assign(privateTransform, { [field]: value });
  }
}

export type GeometryMaterializationBeforeWrite = (
  graph: Pick<SceneGraphLike, 'getNode'>,
  writes: ReadonlyMap<string, LocalSceneComponentPatch>,
) => void;

export interface AuthoredGeometryMaterialization {
  readonly facts: readonly SceneGraphWriteFact[];
  readonly beforeWrite?: GeometryMaterializationBeforeWrite;
}

type GeometryMaterializationResult = Omit<
  GeometryProjectionResult,
  'patches'
> & {
  readonly patches: ReadonlyMap<string, LocalSceneComponentPatch>;
};

/**
 * Materialize one validated fixpoint plan inside an existing atomic semantic
 * action. Destructive transitions such as removing layout call this before
 * stripping the source semantics, keeping every derived write on this seam.
 */
export function materializeSceneGeometry(
  graph: SceneGraphLike,
  invalidatedIds: readonly string[],
  projection?: SceneGeometryProjection,
  previousContainerSizes?: ReadonlyMap<string, GeometrySize>,
): GeometryProjectionResult;
export function materializeSceneGeometry(
  graph: SceneGraphLike,
  invalidatedIds: readonly string[],
  projection: SceneGeometryProjection | undefined,
  previousContainerSizes: ReadonlyMap<string, GeometrySize> | undefined,
  authoredFacts: readonly SceneGraphWriteFact[],
  beforeWrite?: GeometryMaterializationBeforeWrite,
): GeometryMaterializationResult;
export function materializeSceneGeometry(
  graph: SceneGraphLike,
  invalidatedIds: readonly string[],
  projection: SceneGeometryProjection = new SceneGeometryProjection(),
  previousContainerSizes?: ReadonlyMap<string, GeometrySize>,
  authoredFacts?: readonly SceneGraphWriteFact[],
  beforeWrite?: GeometryMaterializationBeforeWrite,
): GeometryMaterializationResult {
  // A gesture may request only outputs caused by its actual canonical writes.
  // No whole-scene bind: callers carry only their actual action input facts.
  const ledger =
    authoredFacts === undefined ? undefined : new GeometryInputLedger();
  const outputs = ledger
    ? new GeometryOutputCollector(ledger, graph, (id) =>
        isInstanceGeometryInput(graph, id),
      )
    : undefined;
  try {
    if (ledger && authoredFacts)
      ledger.record(graph, authoredFacts, () => true);
    const result = projection.project(graphGeometryRead(graph), {
      invalidatedIds,
      ...(previousContainerSizes === undefined
        ? {}
        : { previousContainerSizes }),
      ...(outputs ? { outputTracking: outputs } : {}),
    });
    // A resize keeps its layout semantics, so an admitted text prefix may
    // continue privately on later frames. Destructive callers require completion.
    if (
      result.diagnostics.length > 0 &&
      (!outputs || !isWritableGeometry(result))
    ) {
      throw new Error('Scene geometry projection did not converge');
    }
    if (!outputs) {
      writeGeometryPlan(graph, result.patches);
      return result;
    }
    const owned = new Map<string, LocalSceneComponentPatch>();
    for (const [id, patch] of result.patches) {
      const node = graph.getNode(id);
      if (!node || !patch.transform) continue;
      const transform: NonNullable<LocalSceneComponentPatch['transform']> = {};
      collectGeometryTransformWrites(node, patch, outputs, transform);
      if (!Object.keys(transform).length) continue;
      const retained = { transform };
      owned.set(
        id,
        isCurrentFlexFractionalTransform(patch)
          ? markCurrentFlexFractionalTransform(retained)
          : retained,
      );
    }
    beforeWrite?.(graph, owned);
    writeGeometryPlan(graph, owned);
    return { ...result, patches: owned };
  } finally {
    ledger?.dispose();
  }
}

const CANONICAL_DEFAULT_STAGE_READER =
  SceneGeometryProjection.hasCanonicalDefaultStages;
const CANONICAL_EMPTY_LOCAL_BASE = NativeLocalScene.readNativeEmptyBase;

function projectOwnedPreparedWrap(
  projection: SceneGeometryProjection,
  prepared: PreparedContainerWrap,
  container: BaseNode,
): PreparedFixedRootFlexProjection | undefined {
  if (!canProjectFixedRoot(projection)) return undefined;
  return projectPreparedFixedRootFlex(prepared, container);
}

function canProjectFixedRoot(projection: SceneGeometryProjection): boolean {
  if (!CANONICAL_DEFAULT_STAGE_READER(projection)) return false;
  const options = [
    'environment',
    'getTextLayoutMetrics',
    'maxPasses',
    'textLayoutMetrics',
    'maxTextMeasurementBytesPerPass',
  ].map((key) => Object.getOwnPropertyDescriptor(projection, key));
  if (
    options.some((descriptor) => !descriptor || !('value' in descriptor)) ||
    options[0]!.value !== undefined ||
    options[1]!.value !== undefined ||
    !Number.isSafeInteger(options[2]!.value) ||
    options[2]!.value < 2 ||
    !Number.isSafeInteger(options[4]!.value) ||
    options[4]!.value < MAX_SYNC_TEXT_MEASUREMENT_BYTES ||
    options[4]!.value > MAX_TEXT_MEASUREMENT_BYTES_PER_PASS
  )
    return false;
  return true;
}

/**
 * Project a prepared structural operation before publishing its geometry and
 * parent links together. The engine owns placement, normalization and authored
 * position writes; this seam uses the same canonical stages as materialization.
 */
export function materializePreparedContainerWrap(
  prepared: PreparedContainerWrap,
  container: BaseNode,
  projection: SceneGeometryProjection = new SceneGeometryProjection(),
): GeometryProjectionResult {
  if (!SceneGeometryProjection.hasCanonicalDefaultStages(projection)) {
    throw new Error('Prepared wrapping requires canonical geometry stages');
  }
  const owned = projectOwnedPreparedWrap(projection, prepared, container);
  try {
    const result =
      owned?.result ??
      projection.project(prepared.project(container), {
        invalidatedIds: [container.id],
      });
    if (result.diagnostics.length > 0) {
      throw new Error('Scene geometry projection did not converge');
    }
    const transforms = new Map<string, PreparedWrapTransform>();
    for (const [id, patch] of result.patches) {
      if (Object.keys(patch).some((key) => key !== 'transform')) {
        throw new Error('Prepared wrapping requires transform geometry');
      }
      if (patch.transform !== undefined) {
        transforms.set(id, {
          transform: patch.transform,
          preserveFractionalTransform: isCurrentFlexFractionalTransform(patch),
        });
      }
    }
    prepared.materialize(container, transforms);
    owned?.completeCommit();
    return result;
  } finally {
    owned?.release();
  }
}

/** View-routed mutations reuse the geometry system's bound measurement owner. */
export function materializeEngineGeometry(
  context: SharedEngineContext,
  graph: SceneGraphLike,
  invalidatedIds: readonly string[],
): GeometryProjectionResult;
export function materializeEngineGeometry(
  context: SharedEngineContext,
  graph: SceneGraphLike,
  invalidatedIds: readonly string[],
  authored: AuthoredGeometryMaterialization,
): GeometryMaterializationResult;
export function materializeEngineGeometry(
  context: SharedEngineContext,
  graph: SceneGraphLike,
  invalidatedIds: readonly string[],
  authored?: AuthoredGeometryMaterialization,
): GeometryMaterializationResult {
  const system = context.getPlugin?.<SceneGeometrySystem>(
    SCENE_GEOMETRY_SYSTEM_NAME,
  );
  return system
    ? authored
      ? system.materialize(graph, invalidatedIds, authored)
      : system.materialize(graph, invalidatedIds)
    : authored
      ? materializeSceneGeometry(
          graph,
          invalidatedIds,
          undefined,
          undefined,
          authored.facts,
          authored.beforeWrite,
        )
      : materializeSceneGeometry(graph, invalidatedIds);
}

/** Whether {@link SceneGeometrySystem} writes this result (an admitted text prefix included). */
function isWritableGeometry(result: GeometryProjectionResult): boolean {
  return result.diagnostics.every(
    ({ kind }) => kind === 'text-measurement-limit',
  );
}

/**
 * The graph geometry is projected over: instance roots resolved to the effective
 * box that rendering, hit testing and selection expose. Narrow unit-test
 * contexts without component resolution read the raw graph.
 */
function sceneGeometryReadGraph(
  state: CanvasStateProvider,
  graph: SceneGraphLike,
): SceneGraphLike {
  const pageId = state.getActivePageId?.();
  const components = state.getComponentIndex?.();
  return pageId === undefined || components === undefined
    ? graph
    : resolvedInstanceGeometryGraph({ pageId, graph, components });
}

/**
 * Geometry that settles once `sourcePatches` commit (privately or canonically),
 * so a gesture can preview it over its rendered baseline. This read-only plan
 * grants no publication authority; `null` means no derived geometry.
 */
export function projectCommitGeometry(
  projection: SceneGeometryProjection,
  state: CanvasStateProvider,
  sourcePatches: SceneGeometryPlan,
  previousContainerSizes: ReadonlyMap<string, GeometrySize>,
  baselineGraph: SceneGraphLike = state.getGraph(),
): SceneGeometryPlan | null {
  if (sourcePatches.size === 0) return null;
  const readGraph = sceneGeometryReadGraph(state, baselineGraph);
  const read = patchedGeometryRead(graphGeometryRead(readGraph), sourcePatches);
  const editingNodeId = state.getEditingState().nodeId;
  const result = projection.project(read, {
    invalidatedIds: [...sourcePatches.keys()],
    previousContainerSizes,
    ...(editingNodeId
      ? {
          activeTextCreationProperties: {
            nodeId: editingNodeId,
            value: state.getCreationProperties('text'),
          },
        }
      : {}),
  });
  // Instances resolve lazily, so a rejection is only known once the scope is read.
  if (instanceResolutionRejection(readGraph) !== undefined) return null;
  return isWritableGeometry(result) ? result.patches : null;
}

/**
 * The registered name of {@link SceneGeometrySystem}. Exported because the
 * engine shell drains its per-frame counters through `getPlugin(name)` and the
 * two must not drift apart in a string literal.
 */
export const SCENE_GEOMETRY_SYSTEM_NAME = 'sceneGeometry';

/** Only finite sizing modes are retained, never nodes or observer events. */
function privateSizingModes(node: BaseNode) {
  const layout = node.components.children?.flexLayout?.sizing;
  const item = node.components.layoutChild?.sizing;
  return {
    width: {
      hug: layout?.horizontal === 'hug',
      fill: item?.horizontal === 'fill',
    },
    height: {
      hug: layout?.vertical === 'hug',
      fill: item?.vertical === 'fill',
    },
  };
}
const CANONICAL_PROJECTION_PROJECT = Object.getOwnPropertyDescriptor(
  SceneGeometryProjection.prototype,
  'project',
)?.value;

/** The sole production writer for derived scene geometry. */
export class SceneGeometrySystem implements EngineSystem {
  readonly name = SCENE_GEOMETRY_SYSTEM_NAME;
  private context!: SharedEngineContext;
  private readonly projection: SceneGeometryProjection;
  private graph: SceneGraphLike | null = null;
  private readonly inputLedger = new GeometryInputLedger();
  private readonly pendingConstraints = new PendingConstraintBaselines();
  private causalUnsubscribe: (() => void) | null = null;
  private localUnsubscribe: (() => void) | null = null;
  private readonly backgroundOwner = Symbol('derived-geometry-background');
  private background: OwnedLocalScene | null = null;
  /** Sparse pending effective outputs, bounded by live canonical node fields. */
  private privatePatches = new Map<string, LocalSceneComponentPatch>();
  private publishing = false;
  private version = -1;
  private geometryDeferred = false;
  private readonly cacheScope = createCacheScope();
  /** System-owned evidence for private-axis sizing transitions; refreshed on
   * causal writes/settlement, bounded by private nodes, cleared on rebind/destroy. */
  private readonly privateSizing = this.cacheScope.map<
    string,
    ReturnType<typeof privateSizingModes>
  >();
  /** Owner: this system, capacity1 scalar epoch. Certifies a successful zero-patch
   * default sync of an instance/Flex/auto-fit/auto-text-free native scene. Valid only
   * while its complete native non-position epoch is unchanged. Rebind/full retry
   * revoke it; terminal cacheScope.dispose clears it. No document/node refs. */
  private readonly fixedFreeTranslationEpoch = this.cacheScope.slot<
    number | null
  >(null);

  private dependencyGraph:
    | GeometryDependencyGraph
    | GeometryDependencyIndex
    | GeometryNodeOrder
    | null = null;
  private dependencyStructuralVersion: number | undefined;
  private previousContainerSizes = new Map<string, GeometrySize>();
  private constraintTokens = new Map<string, number>();
  private diagnostics: readonly GeometryProjectionDiagnostic[] = [];
  /**
   * Text nodes the last frame's measurement ledger deferred. A frame
   * measures at most one budget of new text, so a large update (an agent
   * writing hundreds of text nodes at once) settles across frames: each frame
   * re-projects exactly this tail, admits the next deterministic prefix of
   * it, and hands on what is left. Empty once the scene is settled.
   */
  private deferredTextIds: ReadonlySet<string> = new Set();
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
    this.cacheScope.own(() => {
      this.previousContainerSizes.clear();
      this.constraintTokens.clear();
      this.dependencyGraph = null;
      this.dependencyStructuralVersion = undefined;
    });
  }

  /** Persist a semantic action using the same projection as this view's frames. */
  materialize(
    graph: SceneGraphLike,
    invalidatedIds: readonly string[],
  ): GeometryProjectionResult;
  materialize(
    graph: SceneGraphLike,
    invalidatedIds: readonly string[],
    authored: AuthoredGeometryMaterialization,
  ): GeometryMaterializationResult;
  materialize(
    graph: SceneGraphLike,
    invalidatedIds: readonly string[],
    authored?: AuthoredGeometryMaterialization,
  ): GeometryMaterializationResult {
    return authored
      ? materializeSceneGeometry(
          graph,
          invalidatedIds,
          this.projection,
          undefined,
          authored.facts,
          authored.beforeWrite,
        )
      : materializeSceneGeometry(graph, invalidatedIds, this.projection);
  }

  init(context: SharedEngineContext): void {
    this.context = context;
    this.localUnsubscribe =
      context.localScene?.subscribe((change) => {
        if (
          change.owner === null &&
          (change.kind === 'release' || change.kind === 'rebind')
        ) {
          this.background = null;
          this.privatePatches.clear();
          this.privateSizing.clear();
          this.geometryDeferred = true;
        }
      }) ?? null;
    this.rebind(context.state.getGraph());
  }

  update(dirty?: DirtyFlags): void {
    const graph = this.context.state.getGraph();
    if (graph !== this.graph) this.rebind(graph);
    if (this.context.state.canProjectDerivedGeometry?.() === false) {
      this.fixedFreeTranslationEpoch.current = null;
      // Remote checkpoints already contain canonical geometry. Remember their
      // current sizes so resuming does not replay a stale parent resize.
      this.previousContainerSizes = this.captureContainerSizes(graph);
      this.version = graph.getVersion();
      this.geometryDeferred = true;
      return;
    }
    const versionChanged = graph.getVersion() !== this.version;
    // Editing-node transitions carry old/new ids in dirty.nodes. A cursor or
    // range change alone does not change any geometry quantity.
    const hasGeometryDirty = !!dirty && dirty.nodes.size > 0;
    const owedTextIds = [...this.deferredTextIds].filter((id) =>
      graph.getNode(id),
    );
    if (
      !versionChanged &&
      !hasGeometryDirty &&
      !this.geometryDeferred &&
      owedTextIds.length === 0
    )
      return;

    const nativeBefore = SceneGraph.readNativeRevision(graph);
    if (
      owedTextIds.length === 0 &&
      this.canSkipFixedFreeTranslation(graph, dirty, nativeBefore)
    ) {
      this.version = graph.getVersion();
      return;
    }

    const canonicalStages = SceneGeometryProjection.hasCanonicalDefaultStages(
      this.projection,
    );
    const allowTranslation =
      canonicalStages &&
      !dirty?.editing &&
      !dirty?.tokens &&
      !dirty?.viewport &&
      this.diagnostics.length === 0 &&
      this.dependencyStructuralVersion !== undefined &&
      this.dependencyStructuralVersion === graph.getStructuralVersion?.();
    const wholeScopeSeed =
      this.version >= 0 &&
      !this.geometryDeferred &&
      owedTextIds.length === 0 &&
      canonicalStages &&
      dirty !== undefined &&
      this.dependencyGraph !== null &&
      dirty.nodes.size >= this.dependencyGraph.depthByNodeId.size
        ? prepareWholeScopeGeometryInvalidations(graph, dirty, allowTranslation)
        : undefined;
    // A budget continuation is not a new input. Retain its known topology and
    // seed only the owed text quantities. Genuine/unknown changes, resource
    // wakes and incomplete source views still take the existing invalidation.
    const textContinuation =
      owedTextIds.length > 0 &&
      !versionChanged &&
      !this.geometryDeferred &&
      graph.hasCompleteShadowProjection?.() !== false &&
      dirty?.geometryPending === true &&
      dirty.nodes.size === 0 &&
      !dirty.editing &&
      !dirty.tokens &&
      !dirty.viewport;
    const dirtyInvalidations =
      this.version < 0 || this.geometryDeferred
        ? undefined
        : textContinuation
          ? []
          : wholeScopeSeed !== undefined
            ? undefined
            : geometryInvalidationsForDirty(graph, dirty, allowTranslation);
    // A full projection already covers the owed tail. An incremental one must
    // reopen text quantities before considering a translation-only shortcut.
    const invalidations =
      dirtyInvalidations === undefined || owedTextIds.length === 0
        ? dirtyInvalidations
        : [
            ...dirtyInvalidations,
            ...textContentInvalidations(owedTextIds.sort(compareCodeUnits)),
          ];
    // Geometry dependencies follow topology, text membership, Flex configuration,
    // and child participation. A transform-only edit changes none of those, so
    // keep the same graph across drag commits instead of rebuilding every task
    // and edge for the entire scene. Any imprecise or other component change
    // fails closed to a fresh graph.
    const preservesDependencies =
      this.dependencyGraph !== null &&
      (canonicalStages ||
        !rootScopedGeometryOrders.has(this.dependencyGraph)) &&
      (invalidations !== undefined || wholeScopeSeed !== undefined) &&
      this.dependencyStructuralVersion !== undefined &&
      this.dependencyStructuralVersion === graph.getStructuralVersion?.() &&
      !this.geometryDeferred &&
      (wholeScopeSeed === undefined ||
        WholeScopeGeometryInvalidations.read(wholeScopeSeed)?.rows.size ===
          this.dependencyGraph.depthByNodeId.size) &&
      (invalidations === undefined ||
        invalidations.every(({ nodeId }) =>
          this.dependencyGraph!.depthByNodeId.has(nodeId),
        )) &&
      dirty !== undefined &&
      (dirty.nodes.size > 0 || textContinuation) &&
      !dirty.nodes.has(ALL_SENTINEL) &&
      [...dirty.nodes].every((id) => {
        const touches = dirty.nodeTouches.get(id);
        return touches?.size === 1 && touches.has('transform');
      });
    if (
      preservesDependencies &&
      invalidations?.length === 0 &&
      !dirty?.editing &&
      !dirty?.tokens &&
      !dirty?.viewport &&
      this.diagnostics.length === 0
    ) {
      // An empty semantic frontier needs neither a whole-scene container-size
      // snapshot nor a fixpoint. These edits preserve the remembered sizes and
      // topology; record the revision so an idle update does not replay them.
      this.version = graph.getVersion();
      return;
    }

    const previousFixedFreeEpoch = this.fixedFreeTranslationEpoch.current;
    this.fixedFreeTranslationEpoch.current = null;
    const readGraph = this.geometryReadGraph(graph);
    const currentSizes = this.captureContainerSizes(readGraph);
    const rejectedInstanceId = instanceResolutionRejection(readGraph);
    if (rejectedInstanceId !== undefined) {
      this.diagnostics = [
        {
          kind: 'budget-exceeded',
          passes: 1,
          stages: ['instance-occurrence-projection'],
          affectedIds: [rejectedInstanceId],
        },
      ];
      this.frameStats = {
        patches: 0,
        passes: 1,
        nonConvergence: 0,
        stages: NO_STAGE_TIMINGS,
      };
      return;
    }
    const previousSizes = new Map(this.previousContainerSizes);
    for (const [id, size] of currentSizes) {
      const token = committedConstraintSizeToken(graph, id, size);
      if (token !== undefined && this.constraintTokens.get(id) !== token) {
        this.constraintTokens.set(id, token);
        previousSizes.set(id, size);
      }
    }
    if (!preservesDependencies) {
      const read = graphGeometryRead(readGraph);
      // A precise canonical frontier cannot cross a topological root. Build
      // complete affected trees, preserving document order between them;
      // unrelated settled trees need no dependency edges. Unknown inputs and
      // foreign stages retain the whole-document plan. Later reuse above
      // requires every new seed to belong to this captured order.
      const scope =
        SceneGeometryProjection.hasCanonicalDefaultStages(this.projection) &&
        invalidations !== undefined
          ? geometryGraphRoots(
              read,
              invalidations.map(({ nodeId }) => nodeId),
            )
          : undefined;
      const roots = scope === undefined ? undefined : new Set(scope.rootIds);
      const allRoots = read.getRootIds();
      const scopeRoots =
        roots === undefined ? allRoots : allRoots.filter((id) => roots.has(id));
      let order = buildGeometryNodeOrder(read, scopeRoots);
      if (
        invalidations?.some(({ nodeId }) => !order.depthByNodeId.has(nodeId))
      ) {
        order = buildGeometryNodeOrder(read);
      } else if (scopeRoots.length < allRoots.length) {
        rootScopedGeometryOrders.add(order);
      }
      this.dependencyGraph = order;
      this.dependencyStructuralVersion = graph.getStructuralVersion?.();
    }
    const canUseWholeScope =
      SceneGeometryProjection.hasCanonicalDefaultStages(this.projection) &&
      (invalidations === undefined ||
        coversGeometryScope(this.dependencyGraph!, invalidations));
    if (!canUseWholeScope && !hasGeometryDependencies(this.dependencyGraph!)) {
      const dependencies =
        canonicalStages && invalidations !== undefined
          ? buildCompactGeometryDependencies(
              graphGeometryRead(readGraph),
              this.dependencyGraph!,
            )
          : buildGeometryDependencies(
              graphGeometryRead(readGraph),
              this.dependencyGraph!,
            );
      this.dependencyGraph = retainGeometryOrderScope(
        this.dependencyGraph!,
        invalidations === undefined
          ? {
              ...dependencies,
              tasks: orderedGeometryTasks(dependencies, compareCodeUnits),
            }
          : dependencies,
      );
    }
    const editingNodeId = this.context.state.getEditingState().nodeId;
    const outputs = new GeometryOutputCollector(this.inputLedger, graph, (id) =>
      hasUnprovedInstanceGeometry(readGraph, id),
    );
    const project = this.projection.project;
    const projectionRead = graphGeometryRead(readGraph);
    const projectionOptions = {
      ...(invalidations === undefined ? {} : { invalidations }),
      previousContainerSizes: previousSizes,
      // Continue the last private derived boxes on the same canonical revision;
      // otherwise admitted text would rewrap and starve the deferred tail.
      initialPatches:
        versionChanged || this.privatePatches.size === 0
          ? undefined
          : resumeGeometryPlan(projectionRead, this.privatePatches),
      outputTracking: outputs,
      constraintBaselines: this.pendingConstraints.read(),
      measureStages: this.measureStages,
      ...(editingNodeId
        ? {
            activeTextCreationProperties: {
              nodeId: editingNodeId,
              value: this.context.state.getCreationProperties('text'),
            },
          }
        : {}),
    };
    // State/graph callbacks above can revoke default-stage authority after
    // the scoped order was captured. Foreign stages must still receive the
    // original whole-document dependency view.
    if (
      this.dependencyGraph !== null &&
      rootScopedGeometryOrders.has(this.dependencyGraph) &&
      (project !== CANONICAL_PROJECTION_PROJECT ||
        !SceneGeometryProjection.hasCanonicalDefaultStages(this.projection))
    ) {
      this.dependencyGraph = buildGeometryDependencies(
        projectionRead,
        buildGeometryNodeOrder(projectionRead),
      );
    }
    if (project !== CANONICAL_PROJECTION_PROJECT && this.dependencyGraph)
      this.dependencyGraph = materializeGeometryDependencies(
        this.dependencyGraph,
      );
    const projectionArguments: Parameters<typeof project> = [
      projectionRead,
      projectionOptions,
      this.dependencyGraph ?? undefined,
      wholeScopeSeed,
    ];
    // Keep the existing context reads, effective graph, container sizes,
    // constraint tokens and dependency maintenance before reusing a completion.
    const result: ReturnType<typeof project> =
      owedTextIds.length === 0 &&
      this.canReuseSettledFixedRoot(graph, dirty, nativeBefore)
        ? {
            patches: new Map(),
            passes: 0,
            diagnostics: [],
            stageDurations: NO_STAGE_TIMINGS,
          }
        : Reflect.apply(project, this.projection, projectionArguments);
    // The full task vector is only needed when projecting an entire scene.
    // Incremental planning uses node/order indexes and edges; retaining a
    // million redundant task objects would cost ~48 MiB on a 100k-node scene.
    if (
      this.dependencyGraph &&
      hasGeometryDependencies(this.dependencyGraph) &&
      'edges' in this.dependencyGraph
    ) {
      this.dependencyGraph = retainGeometryOrderScope(this.dependencyGraph, {
        outgoing: this.dependencyGraph.outgoing,
        depthByNodeId: this.dependencyGraph.depthByNodeId,
        documentOrderByNodeId: this.dependencyGraph.documentOrderByNodeId,
      });
    }
    this.diagnostics = result.diagnostics;
    this.settleDeferredText(
      result,
      owedTextIds,
      invalidations !== undefined &&
        !!dirty &&
        [...dirty.nodes].every((id) => this.deferredTextIds.has(id)),
    );
    this.frameStats = {
      patches: result.patches.size,
      passes: result.passes,
      nonConvergence: result.diagnostics.filter(
        ({ kind }) => kind === 'non-convergence' || kind === 'cycle',
      ).length,
      stages: result.stageDurations,
    };

    if (isWritableGeometry(result)) {
      this.applyOutputs(graph, result, outputs, dirty);
      this.pendingConstraints.capture(
        graph,
        patchedGeometryRead(graphGeometryRead(readGraph), this.privatePatches),
        this.privatePatches,
        previousSizes,
      );
    }
    const census = { simple: true };
    this.previousContainerSizes = this.captureContainerSizes(
      this.geometryReadGraph(graph),
      census,
    );
    this.version = graph.getVersion();
    this.geometryDeferred = false;
    const nativeAfter = SceneGraph.readNativeRevision(graph);
    if (
      !this.cacheScope.disposed &&
      census.simple &&
      result.patches.size === 0 &&
      result.diagnostics.length === 0 &&
      nativeBefore?.complete === true &&
      nativeAfter?.complete === true &&
      nativeBefore.version === nativeAfter.version &&
      nativeBefore.nonPositionVersion === nativeAfter.nonPositionVersion &&
      SceneGeometryProjection.hasCanonicalDefaultStages(this.projection) &&
      (this.hasSettledCanonicalContext() ||
        previousFixedFreeEpoch === nativeAfter.nonPositionVersion)
    ) {
      this.fixedFreeTranslationEpoch.current = nativeAfter.nonPositionVersion;
    }
  }

  /** An explicit canonical replacement wins over the prior private result.
   * This grants no derived publication permission, including on receiving peers. */
  private retireReplacedPrivateFields(
    graph: SceneGraphLike,
    facts: readonly SceneGraphWriteFact[],
  ): void {
    if (this.privatePatches.size === 0) return;
    const touched = new Map<string, Set<string>>();
    for (const fact of facts) {
      if (fact.kind !== 'map' || fact.path.length !== 0) continue;
      const keys = touched.get(fact.nodeId) ?? new Set<string>();
      for (const { key } of fact.keys) keys.add(key);
      touched.set(fact.nodeId, keys);
    }
    this.background?.batch(() => {
      for (const [id, keys] of touched) {
        const patch = this.privatePatches.get(id);
        const node = graph.getNode(id);
        if (!patch?.transform || !node) continue;
        const previousSizing = this.privateSizing.get(id);
        const sizing = privateSizingModes(node);
        const transform = { ...patch.transform };
        for (const field of Object.keys(
          transform,
        ) as (keyof typeof transform)[]) {
          const axis = field === 'width' ? 'horizontal' : 'vertical';
          const fixedTransition =
            (field === 'width' || field === 'height') &&
            ((keys.has('children:flexLayout') &&
              previousSizing?.[field].hug &&
              node.components.children?.flexLayout?.sizing[axis] === 'fixed') ||
              (keys.has('layoutChild') &&
                previousSizing?.[field].fill &&
                node.components.layoutChild?.sizing[axis] === 'fixed'));
          if (keys.has(`transform:${field}`) || fixedTransition)
            delete transform[field];
        }
        const next = Object.keys(transform).length
          ? isCurrentFlexFractionalTransform(patch)
            ? markCurrentFlexFractionalTransform({ transform })
            : { transform }
          : {};
        if (!geometryValueEqual(patch, next)) {
          if (Object.keys(transform).length) this.privatePatches.set(id, next);
          else this.privatePatches.delete(id);
          this.background!.replaceOverride(id, next);
        }
        if (this.privatePatches.has(id)) this.privateSizing.set(id, sizing);
        else this.privateSizing.delete(id);
      }
    });
  }

  private applyOutputs(
    graph: SceneGraphLike,
    result: GeometryProjectionResult,
    outputs: GeometryOutputCollector,
    dirty: DirtyFlags | undefined,
  ): void {
    const publish = new Map<string, LocalSceneComponentPatch>();
    const next = new Map(this.privatePatches);
    // Retire canonical catch-up field by field, even outside this worklist.
    for (const [id, patch] of next) {
      const canonical = graph.getNode(id);
      if (!canonical) {
        next.delete(id);
        continue;
      }
      const transform = { ...patch.transform };
      for (const field of Object.keys(
        transform,
      ) as (keyof typeof transform)[]) {
        if (
          geometryValueEqual(
            transform[field],
            canonical.components.transform[field],
          )
        ) {
          delete transform[field];
          if (
            field === 'x' ||
            field === 'y' ||
            field === 'width' ||
            field === 'height'
          )
            this.inputLedger.acknowledge(id, field);
        }
      }
      if (Object.keys(transform).length) {
        const retained = { transform };
        next.set(
          id,
          isCurrentFlexFractionalTransform(patch)
            ? markCurrentFlexFractionalTransform(retained)
            : retained,
        );
      } else next.delete(id);
    }
    // An evaluated zero-diff field also supersedes the previous private value.
    for (const key of outputs.evaluatedFields()) {
      const [id, field] = key.split('\0') as [string, GeometryTransformField];
      const previous = next.get(id);
      if (!previous?.transform) continue;
      const transform = { ...previous.transform };
      delete transform[field];
      if (Object.keys(transform).length) {
        const retained = { transform };
        next.set(
          id,
          isCurrentFlexFractionalTransform(previous)
            ? markCurrentFlexFractionalTransform(retained)
            : retained,
        );
      } else next.delete(id);
    }
    for (const [id, patch] of result.patches) {
      const node = graph.getNode(id);
      if (!node) continue;
      const owned: NonNullable<LocalSceneComponentPatch['transform']> = {};
      const privateTransform = { ...next.get(id)?.transform };
      collectGeometryTransformWrites(
        node,
        patch,
        outputs,
        owned,
        privateTransform,
      );
      if (Object.keys(owned).length) {
        const ownedPatch = { transform: owned };
        publish.set(
          id,
          isCurrentFlexFractionalTransform(patch)
            ? markCurrentFlexFractionalTransform(ownedPatch)
            : ownedPatch,
        );
      }
      if (Object.keys(privateTransform).length) {
        const retained = { transform: privateTransform };
        next.set(
          id,
          isCurrentFlexFractionalTransform(patch)
            ? markCurrentFlexFractionalTransform(retained)
            : retained,
        );
      } else next.delete(id);
    }
    if (publish.size) {
      this.publishing = true;
      try {
        this.context.state.commitEphemeral(() =>
          writeGeometryPlan(graph, publish),
        );
      } finally {
        this.publishing = false;
      }
      this.refeed(dirty, publish);
    }
    const changed = new Map<string, LocalSceneComponentPatch>();
    this.background ??=
      this.context.localScene?.forOwner(this.backgroundOwner, {
        role: 'derived-background',
      }) ?? null;
    this.background?.batch(() => {
      for (const id of new Set([
        ...this.privatePatches.keys(),
        ...next.keys(),
      ])) {
        const patch = next.get(id) ?? {};
        if (geometryValueEqual(this.privatePatches.get(id) ?? {}, patch))
          continue;
        this.background!.replaceOverride(id, patch);
        changed.set(id, patch);
      }
    });
    this.privatePatches = next;
    this.privateSizing.clear();
    for (const id of next.keys()) {
      const node = graph.getNode(id);
      if (node) this.privateSizing.set(id, privateSizingModes(node));
    }
    this.frameStats = {
      ...this.frameStats,
      patches: new Set([...publish.keys(), ...changed.keys()]).size,
    };
    this.refeed(dirty, changed);
    outputs.settle(
      new Set(
        [...next].flatMap(([id, patch]) =>
          Object.keys(patch.transform ?? {}).map((field) =>
            outputKey(id, field),
          ),
        ),
      ),
      this.deferredTextIds,
    );
  }

  getDiagnostics(): readonly GeometryProjectionDiagnostic[] {
    return this.diagnostics;
  }

  /**
   * Carry the deferred text tail to the next frame and keep the loop awake
   * for it, while every frame makes progress.
   *
   * Progress comes from the ledger: an empty one admits any request within
   * the per-request limit, a request beyond it is never deferred (and, once
   * refused, is re-reported without being charged again), and re-reading
   * text already measured from the same unchanged `text` value is free — so
   * the boxes the previous frame wrote, echoed back as dirty, and the
   * siblings a layout re-reads beside the tail do not consume the budget.
   *
   * The stall rule is the backstop for whatever could still charge ahead of
   * the tail on every frame (a wrap constraint that moves each frame, a read
   * view that rebuilds a node's `text` value): a frame that projected only
   * the tail and still defers as many nodes as it was handed made no net
   * progress, so the tail is dropped rather than spinning, and the
   * diagnostic stays as the record of what never settled.
   */
  private settleDeferredText(
    result: GeometryProjectionResult,
    owedTextIds: readonly string[],
    tailOnlyFrame: boolean,
  ): void {
    // A frame that could not write (a pending resource, a stale revision)
    // settled nothing: the tail stays owed to whichever frame runs next.
    if (!isWritableGeometry(result)) return;
    const deferred =
      result.diagnostics.find(({ kind }) => kind === 'text-measurement-limit')
        ?.deferredIds ?? [];
    const stalled =
      tailOnlyFrame &&
      owedTextIds.length > 0 &&
      deferred.length >= owedTextIds.length;
    this.deferredTextIds = stalled ? new Set() : new Set(deferred);
    // Wake once for the next admitted prefix without inventing a source edit.
    // Pending resources do not reach this point, so they still sleep until a
    // resource signal rather than spinning over the same owed queue.
    if (!stalled && deferred.length > 0) {
      this.context.dirtyTracker?.markGeometryPending();
    }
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
    this.localUnsubscribe?.();
    this.localUnsubscribe = null;
    this.causalUnsubscribe?.();
    this.causalUnsubscribe = null;
    this.inputLedger.dispose();
    this.pendingConstraints.clear();
    this.context.localScene?.releaseOwner(this.backgroundOwner);
    this.background = null;
    this.privatePatches.clear();
    this.privateSizing.clear();
    if (this.graph) revokeSettledFixedRoot(this.graph);
    this.graph = null;
    this.cacheScope.dispose();
    this.diagnostics = [];
    this.deferredTextIds = new Set();
    this.frameStats = ZERO_GEOMETRY_FRAME_STATS;
    this.measureStages = false;
    this.geometryDeferred = false;
  }

  private rebind(graph: SceneGraphLike): void {
    this.causalUnsubscribe?.();
    this.inputLedger.clear();
    this.pendingConstraints.clear();
    this.context.localScene?.releaseOwner(this.backgroundOwner);
    this.privatePatches.clear();
    this.privateSizing.clear();
    this.background =
      this.context.localScene?.forOwner(this.backgroundOwner, {
        role: 'derived-background',
      }) ?? null;
    const causal = graph as SceneGraphLike &
      Partial<SceneGraphCausalSubscription>;
    this.inputLedger.bind(graph);
    this.causalUnsubscribe =
      causal.subscribeAll?.(
        (_ids, info) => {
          if (this.publishing || !info?.facts || !info.source) return;
          const permit =
            this.context.state.getGeometryPublicationPermit?.(info.source) ??
            null;
          this.retireReplacedPrivateFields(graph, info.facts);
          const hasContainerExtentWrite = this.inputLedger.record(
            graph,
            info.facts,
            permit,
          );
          this.pendingConstraints.receive(
            graph,
            info.facts,
            permit !== null,
            this.previousContainerSizes,
            hasContainerExtentWrite,
          );
        },
        { causal: true },
      ) ?? null;
    if (this.graph) revokeSettledFixedRoot(this.graph);
    this.fixedFreeTranslationEpoch.current = null;
    this.graph = graph;
    this.deferredTextIds = new Set();
    this.dependencyGraph = null;
    this.dependencyStructuralVersion = undefined;
    this.previousContainerSizes = this.captureContainerSizes(
      this.geometryReadGraph(graph),
    );
    this.constraintTokens.clear();
    this.version = -1;
    this.geometryDeferred = false;
  }

  /**
   * Instance-root overrides can change the box an enclosing Flex container
   * reserves without changing the instance's persisted transform. Geometry
   * projection therefore reads the same effective root that rendering, hit
   * testing, and selection expose, then writes only the enclosing physical
   * placement/fill consequences back to the document graph.
   *
   * A few narrow unit-test contexts predate the full CanvasStateProvider and
   * intentionally omit component resolution. Their raw-graph fallback keeps
   * those tests about the stage they construct; production always supplies
   * both methods through CanvasStateProvider.
   */
  private geometryReadGraph(graph: SceneGraphLike): SceneGraphLike {
    return sceneGeometryReadGraph(this.context.state, graph);
  }

  private captureContainerSizes(
    graph: SceneGraphLike,
    census?: { simple: boolean },
  ): Map<string, GeometrySize> {
    const result = new Map<string, GeometrySize>();
    for (const [id, node] of graph.getAllNodes()) {
      if (
        census &&
        (node.components.instance !== undefined ||
          node.components.instanceOverrides !== undefined ||
          node.components.children?.flexLayout !== undefined ||
          isAutoFittingContainer(node) ||
          (node.components.text !== undefined &&
            node.components.text.autoResize !== 'fixed'))
      )
        census.simple = false;
      if (!getParentingConfig(node).acceptsChildren) continue;
      const { width, height } = node.components.transform;
      result.set(id, { width, height });
    }
    return result;
  }

  private hasSettledCanonicalContext(): boolean {
    return (
      !this.geometryDeferred &&
      this.diagnostics.length === 0 &&
      this.context.state.getEditingState().nodeId === null &&
      this.context.localScene?.isEmpty() === true &&
      this.context.presence?.getLocalPresence() === null &&
      this.context.presence?.getRemotePresences().size === 0
    );
  }

  private canReuseSettledFixedRoot(
    graph: SceneGraphLike,
    dirty: DirtyFlags | undefined,
    nativeBefore: ReturnType<typeof SceneGraph.readNativeRevision>,
  ): boolean {
    const rootId = readSettledFixedRoot(graph);
    if (rootId === undefined) return false;
    if (
      this.cacheScope.disposed ||
      this.version < 0 ||
      this.geometryDeferred ||
      this.diagnostics.length !== 0 ||
      nativeBefore?.version !== this.version + 1 ||
      !dirty ||
      dirty.nodes.size === 0 ||
      dirty.nodes.has(ALL_SENTINEL) ||
      dirty.editing ||
      dirty.tokens ||
      dirty.viewport ||
      !canProjectFixedRoot(this.projection) ||
      !this.context.localScene ||
      !CANONICAL_EMPTY_LOCAL_BASE(this.context.localScene, graph)
    )
      return false;
    // Full/imprecise invalidations may visit other islands, including hosts
    // losing selected children. This first reuse scope is the complete fixed
    // root scene; a scalar census also rejects missing old-parent dirty facts.
    if (graph.getAllNodes().size !== graph.getChildIds(rootId).length + 1)
      return false;
    if (!dirty.nodes.has(rootId)) return false;
    for (const id of dirty.nodes)
      if (!settledFixedRootMember(graph, id, rootId)) return false;
    if (readSettledFixedRoot(graph) !== rootId) return false;
    return true;
  }

  private hasSettledFixedFreeContext(dirty: DirtyFlags | undefined): boolean {
    return (
      !dirty?.editing &&
      !dirty?.tokens &&
      !dirty?.viewport &&
      this.hasSettledCanonicalContext()
    );
  }

  private canSkipFixedFreeTranslation(
    graph: SceneGraphLike,
    dirty: DirtyFlags | undefined,
    native: ReturnType<typeof SceneGraph.readNativeRevision>,
  ): boolean {
    const epoch = this.fixedFreeTranslationEpoch.current;
    if (
      this.cacheScope.disposed ||
      epoch === null ||
      native?.complete !== true ||
      native.nonPositionVersion !== epoch ||
      !dirty ||
      dirty.nodes.size === 0 ||
      dirty.nodes.has(ALL_SENTINEL) ||
      !SceneGeometryProjection.hasCanonicalDefaultStages(this.projection) ||
      !this.hasSettledFixedFreeContext(dirty)
    )
      return false;
    // Call-local only; one parent read for a flat cohort, no retained membership cache.
    const parents = new Map<string, ReturnType<SceneGraphLike['getNode']>>();
    for (const id of dirty.nodes) {
      const touched = dirty.nodeTouches.get(id);
      if (
        touched?.size !== 1 ||
        !touched.has('transform') ||
        dirty.transformPositionOnly?.get(id) !== true
      )
        return false;
      const node = graph.getNode(id);
      // Roots keep the original shortcut/fallback. Mixed root/child sets decline.
      if (
        !node ||
        node.parentId === null ||
        node.parentId === undefined ||
        isAutoFittingContainer(node)
      )
        return false;
      let parent = parents.get(node.parentId);
      if (!parents.has(node.parentId)) {
        parent = graph.getNode(node.parentId);
        parents.set(node.parentId, parent);
      }
      if (
        !parent ||
        !getParentingConfig(parent).acceptsChildren ||
        parent.components.children?.flexLayout !== undefined ||
        isAutoFittingContainer(parent)
      )
        return false;
    }
    const current = SceneGraph.readNativeRevision(graph);
    return (
      !this.cacheScope.disposed &&
      current?.complete === true &&
      current.version === native.version &&
      current.nonPositionVersion === native.nonPositionVersion
    );
  }

  private refeed(
    dirty: DirtyFlags | undefined,
    patches: ReadonlyMap<string, LocalSceneComponentPatch>,
  ): void {
    if (!dirty || dirty.nodes.has(ALL_SENTINEL)) return;
    for (const [id, patch] of patches) {
      dirty.hierarchyOnly?.delete(id);
      dirty.nodes.add(id);
      let touched = dirty.nodeTouches.get(id);
      if (!touched) {
        touched = new Set<keyof NodeComponents>();
        dirty.nodeTouches.set(id, touched);
      }
      for (const key of Object.keys(patch) as (keyof NodeComponents)[])
        touched.add(key);
      // This flush may already certify an authored XY write. Geometry can
      // subsequently resize that same node; narrow the witness alongside its
      // component touches before the serializer consumes the final frame.
      if (
        patch.transform &&
        Object.keys(patch.transform).some((key) => key !== 'x' && key !== 'y')
      ) {
        dirty.transformPositionOnly?.set(id, false);
      }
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

function projectLayoutGeometry(
  projection: SceneGeometryProjection,
  read: LayoutEditRead,
  sourcePatches: SceneGeometryPlan,
  invalidatedIds: readonly string[],
): GeometryProjectionResult {
  const source = patchedGeometryRead(
    graphGeometryRead(read.graph),
    sourcePatches,
  );
  const graph = projectedSceneGraph(read.graph, (id) => source.getNode(id));
  const resolved = resolvedInstanceGeometryGraph({ ...read, graph });
  const result = projection.project(graphGeometryRead(resolved), {
    invalidatedIds,
  });
  if (instanceResolutionRejection(resolved) !== undefined) {
    throw new Error('Instance geometry projection did not converge');
  }
  return result;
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
  private readonly previewMode: 'merge' | 'replace';
  private readonly geometryOwner = Symbol('scene-geometry-projection');
  private readonly geometry: SceneGeometryProjection;
  private sourceOwner: OverlayOwner | null = null;
  private source: OwnedLocalScene | null = null;
  private derived: OwnedLocalScene | null = null;
  private readonly intentsByKey = new Map<string, LayoutEditIntent>();
  private sourceIds = new Set<string>();
  private derivedIds = new Set<string>();

  private readonly authoredScene?: ReturnType<
    typeof createAuthoredLocalScenePublisher
  >;

  constructor(
    localScene: LocalScene,
    readLatest: () => LayoutEditRead,
    previewMode: 'merge' | 'replace',
    geometry: SceneGeometryProjection,
    authoredScene?: ReturnType<typeof createAuthoredLocalScenePublisher>,
  ) {
    this.geometry = geometry;
    this.localScene = localScene;
    this.readLatest = readLatest;
    this.previewMode = previewMode;
    this.authoredScene = authoredScene;
  }

  capture(): undefined {
    return undefined;
  }

  begin(owner: OverlayOwner): void {
    this.sourceOwner = owner;
    const source = this.localScene.forOwner(owner);
    const derived = this.localScene.forOwner(this.geometryOwner);
    this.source = this.authoredScene?.wrap(source) ?? source;
    this.derived = this.authoredScene?.wrap(derived) ?? derived;
  }

  preview(_owner: OverlayOwner, intents: readonly LayoutEditIntent[]): void {
    const next = new Map<string, LayoutEditIntent>(
      this.previewMode === 'replace' ? [] : this.intentsByKey,
    );
    for (const intent of intents) {
      next.set(editIntentKey(intent), intent);
    }
    this.buildSourcePlan(this.readLatest(), [...next.values()]);
    this.intentsByKey.clear();
    for (const [key, intent] of next) this.intentsByKey.set(key, intent);
    if (next.size === 0) {
      this.source?.clear();
      this.derived?.clear();
      this.sourceIds.clear();
      this.derivedIds.clear();
      return;
    }
    this.refresh(true);
  }

  /** Re-derives the preview from the latest canonical state; `false` only
   * when it can no longer be applied. No preview yet is nothing to invalidate:
   * a gesture waits past a drag threshold before its first sample. */
  refresh(rejectInvalid = false): boolean {
    if (!this.sourceOwner || !this.source || !this.derived) return false;
    if (this.intentsByKey.size === 0) return true;
    const latest = this.readLatest();
    let source: ReturnType<LayoutLiveEditProjection['buildSourcePlan']>;
    try {
      source = this.buildSourcePlan(latest);
    } catch (error) {
      if (rejectInvalid || !(error instanceof EditIntentRejectedError)) {
        throw error;
      }
      return false;
    }
    let valid = true;
    this.source.batch(() => {
      this.applyPreview(this.source!, this.sourceIds, source.patches);
      // Authored geometry depends on canonical data plus this edit's source.
      // Private AI/plugin owners must not influence the exported derived frame.
      const derived = projectLayoutGeometry(
        this.geometry,
        latest,
        source.patches,
        source.affectedNodeIds,
      );
      if (derived.diagnostics.length > 0) {
        valid = false;
        return;
      }
      this.applyPreview(this.derived!, this.derivedIds, derived.patches);
    });
    if (!valid) return false;
    return true;
  }

  prepareCommit(
    _intent: readonly LayoutEditIntent[],
    _snapshot: undefined,
    latest: LayoutEditRead,
  ): LayoutCommitPlan {
    const source = this.buildSourcePlan(latest);
    const geometry = projectLayoutGeometry(
      this.geometry,
      latest,
      source.patches,
      source.affectedNodeIds,
    );
    if (geometry.diagnostics.length > 0) {
      throw new Error(
        `Scene geometry projection did not converge: ${geometry.diagnostics
          .map((diagnostic) => {
            const inputs = diagnostic.inputDiagnostics
              ?.map(({ code, path }) => `${code}@${path}`)
              .join('|');
            return inputs ? `${diagnostic.kind}(${inputs})` : diagnostic.kind;
          })
          .join(', ')}`,
      );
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
        if (this.previewMode === 'replace' || !plan.has(id))
          owner.releaseOverride(id);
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
    readonly presence?: PresenceProvider;
    readonly previewId?: string;
    readonly localScene: LocalScene;
    /** Preview and commit share the same view-bound geometry authority. */
    readonly projection?: SceneGeometryProjection;
    readonly owner?: OverlayOwner;
    /** Merge supports successive panel fields; replace treats each gesture sample as complete. */
    readonly previewMode?: 'merge' | 'replace';
  }) {
    this.state = options.state;
    const previewId = options.previewId ?? generateId();
    const authoredScene = options.presence
      ? createAuthoredLocalScenePublisher(options.presence, previewId)
      : undefined;
    const readLatest = (): LayoutEditRead => ({
      pageId: options.state.getActivePageId(),
      graph: options.state.getGraph(),
      components: options.state.getComponentIndex(),
    });
    this.projection = new LayoutLiveEditProjection(
      options.localScene,
      readLatest,
      options.previewMode ?? 'merge',
      options.projection ?? new SceneGeometryProjection(),
      authoredScene,
    );
    this.session = new LiveEditSession({
      owner: options.owner ?? Symbol('layout-live-edit'),
      projection: this.projection,
      readLatest,
      getCommitIdentity: () => options.state.getGraph(),
      runAction: async (label, action) => {
        const end = options.presence?.beginAuthoredCommit?.(previewId);
        try {
          await options.state.commit(label, action);
        } finally {
          end?.();
        }
      },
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
