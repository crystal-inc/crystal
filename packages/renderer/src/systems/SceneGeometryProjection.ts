import {
  generateId,
  createCacheScope,
  devTrace,
  measureDevWork,
  PersistentMap,
} from '@repo/shared';
import {
  getAllRegistered,
  type RegisteredFont,
} from '../shapes/text/harfbuzzjs/fontRegistry';
import type {
  PresenceProvider,
  NodeComponentOverride,
} from '../core/PresenceProvider';
import { createAuthoredLocalScenePublisher } from '../core/AuthoredLocalScenePublisher';
import {
  getParentingConfig,
  hasComponent,
  normalizeTransformForWrite,
  type BaseNode,
  isAutoFittingContainer,
  type NodeComponents,
} from '@repo/engine/nodes';
import { constraintFrameOf, isCurrentFlexFlowChild } from '@repo/engine/layout';
import {
  EditIntentRejectedError,
  editIntentKey,
  planEditIntents,
  type LayoutEditIntent,
} from '@repo/engine/operations';
import {
  SceneGraph,
  type ComponentIndexReader,
  type InstanceTreeMemoPass,
  type LocalScene,
  type LocalSceneChange,
  type LocalSceneComponentPatch,
  type OverlayOwner,
  type OwnedLocalScene,
  type SceneGraphLike,
  type SceneGraphCausalSubscription,
  type SceneChangeFact,
  createInstanceTreeWorkBudget,
  isComponentIndexChangeSource,
  readStillInstances,
} from '@repo/engine/scene';
import type { CanvasStateProvider, DirtyFlags } from '../types';
import type { SharedEngineContext } from '../core/EnginePlugin';
import type { EngineSystem } from './SystemLayer';
import {
  LiveEditSession,
  type LiveEditProjection,
} from '../interactions/LiveEditSession';
import { committedConstraintSizeToken } from '../interactions/constraintCommitCoordinator';
import {
  effectiveInstanceRootGraph,
  resolvedInstanceGeometryGraph,
  hasUnprovedInstanceGeometry,
  isInstanceGeometryInput,
  type ResolvedInstanceGeometryGraph,
} from '../rendering/helpers/effectiveSceneGraph';
import { projectPlannedEditIntents } from '../interactions/projectPlannedEditIntents';
import { DEFAULT_GEOMETRY_STAGES } from './sceneGeometry/defaultStages';
import { projectedSceneGraph } from '../rendering/helpers/projectedSceneGraph';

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
  withResizedGeometry,
  resizedGeometryPlan,
  collectGeometryInvalidation,
  createPatchedGeometryViews,
  geometryPlansEqual,
  graphGeometryRead,
  geometryValueEqual,
  mergeDesiredGeometry,
  mergeGeometryPlans,
  orderedGeometryIds,
  patchedGeometryRead,
  resumeGeometryPatch,
  resumeGeometryPlan,
  writeGeometryPlan,
} from './sceneGeometry/readPlan';
import { NO_STAGE_TIMINGS, type StageTiming } from '../core/frameTiming';
import {
  ZERO_GEOMETRY_FRAME_STATS,
  drainSteps,
  isCurrentFlexFractionalTransform,
  markCurrentFlexFractionalTransform,
  type GeometryTransformField,
  type GeometryFrameStats,
  type GeometryProjectionDiagnostic,
  type GeometryProjectionOptions,
  type GeometryProjectionResult,
  type GeometryReadView,
  type GeometrySize,
  type GeometryStage,
  type GeometryStageContext,
  type GeometryStepPause,
  type SceneGeometryPlan,
} from './sceneGeometry/types';
import {
  GEOMETRY_QUANTITIES,
  buildGeometryDependencyGraph,
  buildGeometryDependencyIndex,
  geometryEdgeSignature,
  GeometryDependencyForest,
  PreparedDependencyRoot,
  geometryRootOf,
  indexedFlowParent,
  containerReadsChildren,
  departureInvalidations,
  planGeometryWorklist,
  stableCyclePath,
  touchesPreserveGeometryDependencies,
  type GeometryDependencyEdge,
  type GeometryDependencyGraph,
  type GeometryDependencyIndex,
  type GeometryInvalidationFact,
  type GeometryQuantityRef,
} from './sceneGeometry/dependencyGraph';

import {
  MAX_SYNC_TEXT_MEASUREMENT_BYTES,
  MAX_TEXT_MEASUREMENT_BYTES_PER_PASS,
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
  replacedComponentFields,
  transformFieldLabel,
} from './sceneGeometry/causalGeometry';

export { ZERO_GEOMETRY_FRAME_STATS } from './sceneGeometry/types';
import {
  blockingCommitDiagnostics,
  EditGeometryRejectedError,
  traceUnsettledLayout,
} from './sceneGeometry/editGeometryResult';
import {
  measuredTextBytes,
  measureTextIntrinsic,
  textMetricsResourceVersion,
} from './sceneGeometry/textIntrinsicSize';
import { createInstanceTextLayoutProjection } from './sceneGeometry/instanceTextLayoutProjection';
import { repaintsOnlyFills } from '../core/nodeTouches';
import { componentSourceConsumers } from './sceneGeometry/componentSourceConsumers';
import {
  StagedGeometryRun,
  type StagedRunHost,
} from './sceneGeometry/stagedGeometryRun';
import {
  flexAllocationIsKnown,
  flexFlowParent,
} from './sceneGeometry/flexFlow';
import type {
  LandingPreparer,
  StagedGeometryPort,
  StagedGeometryStep,
} from '../core/arrivalStaging/types';
export { MAX_TEXT_MEASUREMENT_BYTES_PER_PASS } from '../text-metrics/types';
export {
  EditGeometryRejectedError,
  assertEditGeometryAdmissible,
} from './sceneGeometry/editGeometryResult';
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
const EMPTY_LANDINGS: readonly number[] = [];

function instanceResolutionRejection(
  graph: SceneGraphLike,
): string | undefined {
  return 'rejectedInstanceId' in graph
    ? (graph as ResolvedInstanceGeometryGraph).rejectedInstanceId()
    : undefined;
}

/** Keep occurrence admission visible to the same scheduler as physical text. */
function withInstanceTextDiagnostics(
  graph: SceneGraphLike,
  result: GeometryProjectionResult,
): GeometryProjectionResult {
  const text = (graph as Partial<ResolvedInstanceGeometryGraph>).textProjection;
  if (!text) return result;
  const limit = result.diagnostics.find(
    ({ kind }) => kind === 'text-measurement-limit',
  );
  if (
    !limit &&
    text.deferredInstanceIds.size === 0 &&
    text.refusedInstanceIds.size === 0
  )
    return result;
  const ordered = (ids: Iterable<string>) =>
    [...new Set(ids)].sort(compareCodeUnits);
  return {
    ...result,
    diagnostics: [
      ...result.diagnostics.filter(
        ({ kind }) => kind !== 'text-measurement-limit',
      ),
      {
        ...limit,
        kind: 'text-measurement-limit',
        maxBytes: text.maxBytes,
        admittedBytes: text.admittedBytes,
        passes: result.passes,
        stages: [...(limit?.stages ?? []), 'instance-text-intrinsic'],
        affectedIds: ordered([
          ...(limit?.affectedIds ?? []),
          ...text.deferredInstanceIds,
          ...text.refusedInstanceIds,
        ]),
        deferredIds: ordered([
          ...(limit?.deferredIds ?? []),
          ...text.deferredInstanceIds,
        ]),
        admittedIds: ordered([
          ...(limit?.admittedIds ?? []),
          ...text.admittedInstanceIds,
        ]),
      },
    ],
  };
}

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function hasFullTasks(
  graph: GeometryDependencyIndex | GeometryDependencyGraph,
): graph is GeometryDependencyGraph {
  return Array.isArray((graph as Partial<GeometryDependencyGraph>).tasks);
}

function fullTasks(
  graph: GeometryDependencyIndex | GeometryDependencyGraph,
): readonly GeometryQuantityRef[] {
  if (!hasFullTasks(graph)) {
    throw new Error(
      'Full geometry projection requires a full dependency graph',
    );
  }
  return graph.tasks;
}

/** An ID invalidation seeds every quantity of each affected node. If it
 * covers the indexed forest, its closure is the already ordered full graph. */
function worklistForAffectedIds(
  graph: GeometryDependencyIndex,
  affected: ReadonlySet<string>,
  compareIds: (left: string, right: string) => number,
): readonly GeometryQuantityRef[] {
  if (
    hasFullTasks(graph) &&
    affected.size >= graph.depthByNodeId.size &&
    [...graph.depthByNodeId.keys()].every((id) => affected.has(id))
  )
    return graph.tasks;
  return planGeometryWorklist(
    graph,
    [...affected].flatMap((nodeId) =>
      GEOMETRY_QUANTITIES.map((quantity) => ({
        nodeId,
        quantity,
        reason: 'node-change' as const,
      })),
    ),
    compareIds,
  );
}

/** The quantities a text-content edit re-opens. */
const TEXT_CONTENT_QUANTITIES = [
  'intrinsic-inline',
  'intrinsic-block',
  'baseline',
] as const satisfies readonly GeometryQuantityRef['quantity'][];

/**
 * How many owed text nodes one frame reopens. The byte ledger decides how
 * many of them are measured; this bounds what the frame has to plan around
 * them, so a frame costs one slice of the tail rather than the whole of it.
 */
const OWED_TEXT_REOPEN_LIMIT = 128;

/** The page's text whose box follows its measurement, in page order. */
function measurableTextIds(graph: SceneGraphLike): string[] {
  const ids: string[] = [];
  for (const node of graph.getAllNodes().values())
    if (node.components.text && node.components.text.autoResize !== 'fixed')
      ids.push(node.id);
  return ids;
}

/** Re-open text sizing for nodes still owed a measurement, as a text edit would. */
function textContentInvalidations(
  nodeIds: readonly string[],
): readonly GeometryInvalidationFact[] {
  return nodeIds.flatMap((nodeId) =>
    TEXT_CONTENT_QUANTITIES.map((quantity) => ({
      nodeId,
      quantity,
      reason: 'text-content' as const,
    })),
  );
}

const CONTAINER_LAYOUT_QUANTITIES = [
  'intrinsic-inline',
  'intrinsic-block',
  'allocated-inline',
  'allocated-block',
  'final-transform',
] as const satisfies readonly GeometryQuantityRef['quantity'][];

/** Translate renderer dirtiness into the first quantity frontier. */
export function geometryInvalidationsForDirty(
  graph: SceneGraphLike,
  dirty: DirtyFlags | undefined,
  allowTranslation = false,
  /** The node's previous flow container; see `indexedFlowParent`. */
  formerFlowParent?: (nodeId: string) => string | null | undefined,
  siblingOrderOnlyNodes?: ReadonlySet<string>,
): readonly GeometryInvalidationFact[] | undefined {
  if (!dirty || dirty.nodes.has(ALL_SENTINEL)) return undefined;
  if (dirty.nodes.size === 0) return undefined;
  const facts: GeometryInvalidationFact[] = [];
  let reorderedParents: Set<string> | undefined;
  const add = (
    nodeId: string,
    quantities: readonly GeometryQuantityRef['quantity'][],
    reason: GeometryInvalidationFact['reason'],
  ): void => {
    for (const quantity of quantities) facts.push({ nodeId, quantity, reason });
  };
  for (const nodeId of dirty.nodes) {
    const node = graph.getNode(nodeId);
    if (!node) {
      // A deleted node has no quantities left; what changes is the flow of
      // the container it left. A node no index ever placed stays unknown.
      const parentId = formerFlowParent?.(nodeId);
      if (parentId === undefined) {
        // A node removed before its landing joined the index never reserved flow.
        if (formerFlowParent && dirty.removedLandingNodes?.has(nodeId))
          continue;
        return undefined;
      }
      if (parentId !== null && graph.getNode(parentId))
        facts.push(...departureInvalidations(parentId));
      continue;
    }
    // After topology is rebuilt, a moved or newly absolute child no longer
    // has an edge to the container it left. Seed that container from the
    // retained index before following the child's new dependencies.
    const previousParentId = formerFlowParent?.(nodeId);
    const reorderedParent =
      siblingOrderOnlyNodes?.has(nodeId) &&
      previousParentId != null &&
      previousParentId === node.parentId &&
      isCurrentFlexFlowChild(node)
        ? graph.getNode(previousParentId)
        : undefined;
    // Reuse a child's settled size only when its allocation is independent
    // of sibling order. Wrap and main-axis Fill need its authored inputs.
    if (reorderedParent && flexAllocationIsKnown(reorderedParent, node)) {
      (reorderedParents ??= new Set()).add(reorderedParent.id);
      continue;
    }
    if (
      previousParentId != null &&
      (previousParentId !== node.parentId ||
        node.components.layoutChild?.participation === 'absolute') &&
      graph.getNode(previousParentId)
    ) {
      facts.push(
        ...departureInvalidations(
          previousParentId,
          previousParentId !== node.parentId ? 'reparent' : 'participation',
        ),
      );
    }
    const touched = dirty.nodeTouches.get(nodeId);
    if (!touched || touched.size === 0) {
      add(nodeId, GEOMETRY_QUANTITIES, 'node-change');
      continue;
    }
    for (const component of touched) {
      switch (component) {
        case 'text':
          add(nodeId, TEXT_CONTENT_QUANTITIES, 'text-content');
          break;
        case 'children':
          add(nodeId, CONTAINER_LAYOUT_QUANTITIES, 'layout-config');
          break;
        case 'transform':
          if (
            allowTranslation &&
            graph.hasCompleteShadowProjection?.() !== false &&
            touched.size === 1 &&
            dirty.transformPositionOnly?.get(nodeId) === true &&
            graph.getNode(nodeId)?.parentId == null
          ) {
            // Moving a settled root changes world placement, not the local
            // quantities derived by these stages. Its descendants retain their
            // local boxes, including Flex, constraints and auto-fit geometry.
            break;
          }
          add(
            nodeId,
            [
              'intrinsic-inline',
              'intrinsic-block',
              'reservation-inline',
              'reservation-block',
              'final-transform',
            ],
            'child-size',
          );
          break;
        // An instance's box follows the source it resolves, its overrides and
        // its property values, not its own transform: each resizes it like one.
        case 'instance':
        case 'instanceOverrides':
        case 'componentProperties':
          add(
            nodeId,
            [
              'intrinsic-inline',
              'intrinsic-block',
              'reservation-inline',
              'reservation-block',
              'final-transform',
            ],
            'child-size',
          );
          break;
        case 'layoutChild':
        case 'constraints':
        case 'appearance':
          add(
            nodeId,
            ['reservation-inline', 'reservation-block', 'final-transform'],
            'participation',
          );
          break;
        case 'strokes':
          add(
            nodeId,
            [
              'intrinsic-inline',
              'intrinsic-block',
              'reservation-inline',
              'reservation-block',
            ],
            'stroke',
          );
          break;
        case 'points':
        case 'path':
        case 'radialShape':
        case 'image':
          add(
            nodeId,
            [
              'intrinsic-inline',
              'intrinsic-block',
              'reservation-inline',
              'reservation-block',
            ],
            'child-size',
          );
          break;
        default:
          break;
      }
    }
  }
  if (reorderedParents)
    for (const id of reorderedParents)
      add(id, CONTAINER_LAYOUT_QUANTITIES, 'layout-config');
  // Only the returned frontier needs canonical ordering. Sorting input nodes
  // and component keys duplicates that work, including an empty frontier.
  if (facts.length === 0) return facts;
  const unique = new Map<string, GeometryInvalidationFact>();
  for (const fact of facts) {
    unique.set(
      `${fact.nodeId}\u0000${fact.quantity}\u0000${fact.reason}`,
      fact,
    );
  }
  return [...unique.values()].sort(
    (left, right) =>
      compareCodeUnits(left.nodeId, right.nodeId) ||
      compareCodeUnits(left.quantity, right.quantity) ||
      compareCodeUnits(left.reason, right.reason),
  );
}

/** Pages whose settled geometry {@link SceneGeometrySystem} keeps after leaving them. */
const SETTLED_PAGE_CAPACITY = 8;

/**
 * The same faces registered, in any order. The registry is an LRU that moves a
 * slot to its tail on every lookup, so its order changes with every text read
 * and says nothing about which faces render-core holds.
 */
function sameFonts(
  left: readonly RegisteredFont[],
  right: readonly RegisteredFont[],
): boolean {
  if (left.length !== right.length) return false;
  const current = new Set(right);
  return left.every((font) => current.has(font));
}

interface SettledPage {
  readonly version: number;
  readonly components: ComponentIndexReader;
  /** The faces text was measured with: render-core holds exactly these. */
  readonly fonts: readonly RegisteredFont[];
  readonly textResourceVersion: object | null;
  readonly privatePatches: ReadonlyMap<string, LocalSceneComponentPatch>;
  readonly privateSizing: ReadonlyMap<
    string,
    ReturnType<typeof privateSizingModes>
  >;
}

/** Layout of the visible scene omits incoming Flex children until their reveal frame. */
function visibleFlexRead(
  read: GeometryReadView,
  hiddenChildren: ReadonlyMap<string, ReadonlySet<string>>,
): GeometryReadView {
  if (hiddenChildren.size === 0) return read;
  return {
    ...read,
    getChildIds(parentId) {
      const children = read.getChildIds(parentId);
      const hidden = hiddenChildren.get(parentId);
      return hidden ? children.filter((id) => !hidden.has(id)) : children;
    },
  };
}

/** Widenings after which an incremental projection simply opens every container. */
const MAX_DESCENT_WIDENINGS = 16;

/**
 * Which containers an incremental projection may descend into.
 *
 * A container's children read only its size (their layout is in its local
 * space), its own configuration and each other. So the closure of an edit
 * needs a container's subtree only when the container is itself invalidated,
 * sits above an invalidated node (its allocation among the changed node's
 * siblings moves), or ends up a different size. The first two are known before
 * projecting; the last is observed: {@link openResized} opens every container a
 * converged pass resized, and the projection replans and continues.
 */
function openContainerDescent(
  read: GeometryReadView,
  invalidations: readonly GeometryInvalidationFact[],
): {
  readonly follows: (edge: GeometryDependencyEdge) => boolean;
  /** False for a container its Flex parent only places: it keeps its settled layout. */
  readonly resolves: (id: string) => boolean;
  readonly openResized: (
    read: GeometryReadView,
    affectedIds: ReadonlySet<string>,
    patches: SceneGeometryPlan,
    settled: GeometryProjectionOptions['settledPatches'],
  ) => readonly string[];
} {
  const open = new Set<string>();
  let everything = false;
  let widenings = 0;
  for (const { nodeId } of invalidations) {
    let current: string | null | undefined = nodeId;
    while (current != null && !open.has(current)) {
      open.add(current);
      current = read.getParentId(current);
    }
  }
  return {
    follows: (edge) =>
      everything ||
      open.has(edge.from.nodeId) ||
      read.getParentId(edge.to.nodeId) !== edge.from.nodeId,
    resolves: (id) =>
      everything ||
      open.has(id) ||
      read.getChildIds(id).length === 0 ||
      // A flow child's place is its Flex container's output, not its input.
      flexFlowParent(read, id) === null,
    openResized(base, affectedIds, patches, settled) {
      if (everything) return [];
      const opened: string[] = [];
      for (const id of affectedIds) {
        if (open.has(id) || base.getChildIds(id).length === 0) continue;
        const canonical = base.getNode(id)?.components.transform;
        const previous = settled?.get(id)?.transform;
        const next = patches.get(id)?.transform;
        if (
          (next?.width ?? canonical?.width) !==
            (previous?.width ?? canonical?.width) ||
          (next?.height ?? canonical?.height) !==
            (previous?.height ?? canonical?.height)
        )
          opened.push(id);
      }
      if (opened.length === 0) return opened;
      for (const id of opened) open.add(id);
      widenings += 1;
      if (widenings >= MAX_DESCENT_WIDENINGS) everything = true;
      return opened;
    },
  };
}

/**
 * `read`, except that nodes outside `affectedIds` read at their settled
 * geometry, and an affected container that is not `resolved` keeps its settled
 * size: its parent places it again, but its own layout is not re-solved.
 */
function settledOutsideRead(
  read: GeometryReadView,
  settled: ReadonlyMap<string, LocalSceneComponentPatch>,
  affectedIds: ReadonlySet<string>,
  resolved: (id: string) => boolean,
): GeometryReadView {
  const settledRead = patchedGeometryRead(read, settled);
  const sizes = new Map<string, LocalSceneComponentPatch>();
  const sizedRead = createPatchedGeometryViews(read)(sizes);
  return {
    getNode: (id) => {
      if (!affectedIds.has(id)) return settledRead.getNode(id);
      if (resolved(id)) return read.getNode(id);
      const transform = settled.get(id)?.transform;
      if (transform?.width === undefined && transform?.height === undefined)
        return read.getNode(id);
      if (!sizes.has(id))
        sizes.set(id, {
          transform: {
            ...(transform.width === undefined
              ? {}
              : { width: transform.width }),
            ...(transform.height === undefined
              ? {}
              : { height: transform.height }),
          },
        });
      return sizedRead.getNode(id);
    },
    getParentId: (id) => read.getParentId(id),
    getChildIds: (parentId) => read.getChildIds(parentId),
    getRootIds: () => read.getRootIds(),
    ...(read.getRevision ? { getRevision: () => read.getRevision!() } : {}),
  };
}

function geometryGraphScope(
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
    for (const seed of [...new Set(seedNodeIds)].sort(compareCodeUnits)) {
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
    }
  }
  const pending = [...roots].sort(compareCodeUnits).reverse();
  const visited = new Set<string>();
  while (pending.length > 0) {
    const nodeId = pending.pop()!;
    if (visited.has(nodeId) || !read.getNode(nodeId)) continue;
    visited.add(nodeId);
    if (visited.size > maximumNodes) {
      return {
        rootIds: [...roots].sort(compareCodeUnits),
        overflow: [...visited],
      };
    }
    const childIds = read.getChildIds(nodeId);
    for (let index = childIds.length - 1; index >= 0; index -= 1) {
      pending.push(childIds[index]!);
    }
  }
  return {
    rootIds: [...roots].sort(compareCodeUnits),
    overflow: null,
  };
}

function changedTransformCyclePath(
  before: SceneGeometryPlan,
  after: SceneGeometryPlan,
  compareIds: (left: string, right: string) => number,
): readonly GeometryQuantityRef[] {
  const changedIds = [...new Set([...before.keys(), ...after.keys()])]
    .filter((id) => !geometryValueEqual(before.get(id), after.get(id)))
    .sort(compareIds);
  if (changedIds.length === 0) return [];
  const path = changedIds.map((nodeId) => ({
    nodeId,
    quantity: 'final-transform' as const,
  }));
  return [...path, { ...path[0]! }];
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

/** What one budget of text measured ahead of a projection came to. */
interface MeasuredAhead {
  /** The texts the budget did not reach, in order. */
  readonly remaining: readonly string[];
  readonly measuredBytes: number;
  /** Whether one budget holds the whole text, remembered or not. */
  readonly fitsOneBudget: boolean;
}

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
  }

  /** A fresh occurrence batch bound to this projection's exact metrics authority. */
  createInstanceTextLayoutProjection(
    maxBytes = this.maxTextMeasurementBytesPerPass,
  ) {
    return createInstanceTextLayoutProjection(
      this.getTextLayoutMetricsProvider(),
      maxBytes,
    );
  }

  private getTextLayoutMetricsProvider(): TextLayoutMetricsProvider | null {
    return this.getTextLayoutMetrics
      ? this.getTextLayoutMetrics()
      : this.textLayoutMetrics === undefined
        ? getActiveTextLayoutMetricsProvider()
        : this.textLayoutMetrics;
  }

  /** Resource identity of this exact view, without requesting any measurement. */
  getTextResourceVersion(): object | null {
    const provider = this.getTextLayoutMetricsProvider();
    return provider ? textMetricsResourceVersion(provider) : null;
  }

  /** Closed authority: names and subclass overrides do not grant default-stage semantics. */
  static hasCanonicalDefaultStages(
    projection: SceneGeometryProjection,
  ): boolean {
    return (
      Object.getPrototypeOf(projection) === SceneGeometryProjection.prototype &&
      Object.getOwnPropertyDescriptor(projection, 'project') === undefined &&
      Object.getOwnPropertyDescriptor(
        SceneGeometryProjection.prototype,
        'project',
      )?.value === CANONICAL_PROJECTION_PROJECT &&
      projection.stages.length === CANONICAL_DEFAULT_STAGE_METHODS.length &&
      projection.stages.every((stage, index) => {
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

  /**
   * The dependency graph `project` builds for a projection seeded by
   * `seedNodeIds`: the page roots above them, whole. `null` when there is
   * nothing to scope.
   */
  prepareScopedGraph(
    read: GeometryReadView,
    seedNodeIds: readonly string[],
  ): GeometryDependencyGraph | null {
    const scope = geometryGraphScope(read, seedNodeIds);
    if (scope.overflow) return null;
    return buildGeometryDependencyGraph(
      read,
      this.environment?.compareCodeUnits ?? compareCodeUnits,
      scope.rootIds,
    );
  }

  /**
   * Measure text ahead of the projection that settles it: each node through
   * the text stage's own `measureTextIntrinsic` call, against the box `read`
   * gives it, within one pass budget of new text. The answers stay in the
   * measurement cache, where that projection reads them back uncharged.
   */
  premeasureText(
    read: GeometryReadView,
    nodeIds: readonly string[],
    maxBytes = this.maxTextMeasurementBytesPerPass,
  ): MeasuredAhead {
    const provider = this.getTextLayoutMetricsProvider();
    if (!provider)
      return { remaining: [], measuredBytes: 0, fitsOneBudget: true };
    let textBytes = 0;
    let admittedBytes = 0;
    let exhausted = false;
    const admission: TextMeasurementAdmission = {
      get exhausted() {
        return exhausted;
      },
      defer: () => {},
      refuse: () => {},
      admit: (nodeId, encodedBytes) => {
        // Too large for any request: the projection reports it, as ever.
        if (encodedBytes > MAX_SYNC_TEXT_MEASUREMENT_BYTES)
          throw new TextLayoutMetricsError(
            `node ${nodeId} needs ${encodedBytes} document bytes`,
            'measurement-limit-exceeded',
          );
        if (admittedBytes + encodedBytes > maxBytes) exhausted = true;
        if (exhausted)
          throw new TextLayoutMetricsError(
            `node ${nodeId} is measured on a later frame`,
            'measurement-limit-exceeded',
          );
        admittedBytes += encodedBytes;
      },
    };
    const remaining: string[] = [];
    for (const id of nodeIds) {
      if (exhausted) {
        remaining.push(id);
        continue;
      }
      const node = read.getNode(id);
      if (!node?.components.text || node.components.text.autoResize === 'fixed')
        continue;
      try {
        measureTextIntrinsic(
          provider,
          id,
          node.components.text,
          node.components.transform,
          undefined,
          admission,
        );
        textBytes += measuredTextBytes(provider, id);
      } catch (error) {
        if (!(error instanceof TextLayoutMetricsError)) throw error;
        if (exhausted) remaining.push(id);
      }
    }
    return {
      remaining,
      measuredBytes: admittedBytes,
      fitsOneBudget: remaining.length === 0 && textBytes <= maxBytes,
    };
  }

  project(
    read: GeometryReadView,
    options: GeometryProjectionOptions = {},
    preparedGraph?: GeometryDependencyGraph | GeometryDependencyIndex,
  ): GeometryProjectionResult {
    return drainSteps(this.projectSteps(read, options, preparedGraph));
  }

  /**
   * `project`, suspendable: with `pause`, it yields at stage and node
   * boundaries whenever `pause()` answers true and resumes where it stopped.
   * The caller owns keeping `read` unchanged across the suspension.
   */
  *projectSteps(
    read: GeometryReadView,
    options: GeometryProjectionOptions = {},
    preparedGraph?: GeometryDependencyGraph | GeometryDependencyIndex,
    pause?: GeometryStepPause,
  ): Generator<void, GeometryProjectionResult, void> {
    const textLayoutMetrics = this.getTextLayoutMetricsProvider();
    const compareIds = this.environment?.compareCodeUnits ?? compareCodeUnits;
    const maxTextBytes =
      options.maxTextMeasurementBytes === undefined
        ? this.maxTextMeasurementBytesPerPass
        : assertTextMeasurementBudget(options.maxTextMeasurementBytes);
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
    const scopeIds =
      options.invalidations === undefined ? options.scopeIds : undefined;
    const seedNodeIds =
      scopeIds !== undefined
        ? undefined
        : options.invalidations !== undefined
          ? options.invalidations.map(({ nodeId }) => nodeId)
          : options.invalidatedIds !== undefined &&
              options.invalidatedIds.length > 0
            ? options.invalidatedIds
            : undefined;
    const reusableGraph =
      options.maxTasks === undefined &&
      (options.invalidations !== undefined ||
        (preparedGraph !== undefined && hasFullTasks(preparedGraph)))
        ? preparedGraph
        : undefined;
    const shouldDiscoverScope =
      scopeIds === undefined &&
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
    // An explicit scope solves exactly its nodes; the graph is only needed to
    // name a cycle, so it is built then.
    let builtGraph:
      GeometryDependencyGraph | GeometryDependencyIndex | undefined =
      scopeIds !== undefined
        ? undefined
        : (reusableGraph ??
          buildGeometryDependencyGraph(read, compareIds, scope?.rootIds));
    const dependencyGraphFor = () =>
      (builtGraph ??= buildGeometryDependencyGraph(read, compareIds, scopeIds));
    // An incremental projection descends into a container's children only once
    // the container can change what they read. A container's children lay out
    // in its local space from its size, so a container that was merely placed
    // somewhere else (a sibling grew, a gap changed) leaves its whole subtree
    // exactly as it was. The static closure follows every parent→child edge and
    // so re-solved the entire page root for one edit (2 290 of 6 879 nodes for
    // a `gap` change). Open containers are the invalidated nodes and their
    // ancestors; any other container joins the moment a pass changes its size,
    // and the fixpoint continues over the grown scope.
    const descent =
      options.invalidations !== undefined
        ? openContainerDescent(read, options.invalidations)
        : null;
    let worklist =
      scopeIds !== undefined
        ? scopeIds.map((nodeId): GeometryQuantityRef => ({
            nodeId,
            quantity: 'final-transform',
          }))
        : options.invalidations !== undefined
          ? planGeometryWorklist(
              dependencyGraphFor(),
              options.invalidations,
              compareIds,
              descent!.follows,
            )
          : options.invalidatedIds === undefined ||
              options.invalidatedIds.length === 0
            ? fullTasks(dependencyGraphFor())
            : (options.plannedWorklist?.tasks ??
              worklistForAffectedIds(
                dependencyGraphFor(),
                collectGeometryInvalidation(
                  read,
                  options.invalidatedIds,
                  compareIds,
                ),
                compareIds,
              ));
    if (
      options.plannedWorklist &&
      options.invalidations === undefined &&
      (options.invalidatedIds?.length ?? 0) > 0
    )
      options.plannedWorklist.tasks = worklist;
    // Nothing off the canvas is laid out, however the plan reached it: a
    // whole-scene projection reaches every node.
    const onCanvas = (tasks: readonly GeometryQuantityRef[]) =>
      options.offCanvas === undefined || scopeIds !== undefined
        ? tasks
        : tasks.filter(({ nodeId }) => !options.offCanvas!(nodeId));
    worklist = onCanvas(worklist);
    const affectedIds = new Set(worklist.map(({ nodeId }) => nodeId));
    // A container its Flex parent only places keeps its own settled layout.
    const resolvedId = (id: string) =>
      affectedIds.has(id) &&
      options.offCanvas?.(id) !== true &&
      (descent === null || descent.resolves(id));
    // What a node this projection does not re-solve reads as: the geometry it
    // was last settled at. The whole closure re-solved every node an edit could
    // reach, so it never looked; a narrowed one must not read a stale canonical
    // box for a sibling or a child it left alone.
    const outsideRead =
      descent !== null && options.settledPatches !== undefined
        ? settledOutsideRead(
            read,
            options.settledPatches,
            affectedIds,
            resolvedId,
          )
        : read;
    // How far an invalidation spread: the work every later stage scales with.
    devTrace('scene-geometry.worklist', () => ({
      invalidations: options.invalidations?.length ?? null,
      tasks: worklist.length,
      nodes: affectedIds.size,
      graphNodes: builtGraph?.depthByNodeId.size ?? affectedIds.size,
    }));
    const previousContainerSizes = options.previousContainerSizes ?? new Map();
    // The hierarchy is fixed for the whole projection, so each order is sorted
    // once and shared by every stage of every pass.
    // A caller holding the worklist between projections holds the orders of
    // its nodes with it: same tasks, same hierarchy, same order.
    const heldWorklist =
      options.invalidations === undefined &&
      options.plannedWorklist?.tasks === worklist
        ? options.plannedWorklist
        : undefined;
    const orders =
      heldWorklist !== undefined
        ? (heldWorklist.orders ??= new Map())
        : new Map<'top-down' | 'bottom-up', readonly string[]>();
    const orderedAffected = (direction: 'top-down' | 'bottom-up') => {
      let order = orders.get(direction);
      if (!order) {
        order = orderedGeometryIds(
          read,
          affectedIds,
          direction,
          this.environment?.compareCodeUnits,
        );
        orders.set(direction, order);
      }
      return order;
    };
    const stageViews = createPatchedGeometryViews(outsideRead);
    const sourceRevision = read.getRevision?.();
    // A narrowed projection reads every other node at its settled geometry, so
    // it resumes, and answers, only the nodes it re-solves.
    const initialPatch =
      options.initialPatch ??
      (options.initialPatches &&
        ((id: string) => options.initialPatches!.get(id)));
    const resumeAffected = (
      plan: SceneGeometryPlan,
      ids: Iterable<string>,
    ): SceneGeometryPlan => {
      let resumed: Map<string, NodeComponentOverride> | undefined;
      for (const id of ids) {
        const patch = plan.has(id) ? undefined : initialPatch!(id);
        if (patch) (resumed ??= new Map(plan)).set(id, patch);
      }
      return resumed ?? plan;
    };
    const narrowed = outsideRead !== read && initialPatch !== undefined;
    let patches: SceneGeometryPlan = narrowed
      ? resumeAffected(new Map(), affectedIds)
      : (options.initialPatches ?? new Map());
    let passes = 0;
    let executedTaskCount = 0;
    let changingStages: string[] = [];
    // Each completed pass owns an immutable plan. Only equal-sized plans
    // can repeat, and unchanged patches share their component objects.
    const priorPlans = new Map<
      number,
      { plan: SceneGeometryPlan; pass: number }[]
    >([[patches.size, [{ plan: patches, pass: 0 }]]]);
    let passDiagnostics: GeometryProjectionDiagnostic[] = [];
    // Per-stage wall time, accumulated across passes. `null` on an unmeasured
    // frame so the loop below takes no clock reading at all.
    const stageMs = options.measureStages ? new Map<string, number>() : null;

    // ONE ledger spans every stage of every fixpoint pass of this projection,
    // so the text a projection measures, and the SkParagraph layouts behind
    // it, is bounded per projection (per frame, for the canvas), not per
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
    const admittedTextIds = new Set<string>();
    const reportTextLimit = (nodeId: string, encodedBytes: number): void => {
      textLimit ??= {
        kind: 'text-measurement-limit',
        passes,
        stages: ['text-intrinsic'],
        affectedIds: [nodeId],
        maxBytes: maxTextBytes,
        admittedBytes: admittedTextBytes,
        firstRejectedNodeId: nodeId,
        firstRejectedBytes: encodedBytes,
      };
    };
    const textMeasurementAdmission: TextMeasurementAdmission = {
      get exhausted() {
        return (
          textExhausted ||
          (options.textMeasurementAdmission?.exhausted ?? false)
        );
      },
      defer: (nodeId) => {
        deferredTextIds.add(nodeId);
      },
      refuse: reportTextLimit,
      admit: (nodeId, encodedBytes) => {
        // One request past the synchronous limit is never measured, whatever
        // the aggregate budget; it is reported, not charged against the rest.
        if (encodedBytes > MAX_SYNC_TEXT_MEASUREMENT_BYTES) {
          reportTextLimit(nodeId, encodedBytes);
          throw new TextLayoutMetricsError(
            `node ${nodeId} needs ${encodedBytes} document bytes, more than the synchronous ${MAX_SYNC_TEXT_MEASUREMENT_BYTES}-byte limit`,
            'measurement-limit-exceeded',
          );
        }
        if (textExhausted || admittedTextBytes + encodedBytes > maxTextBytes) {
          // Within the per-request limit, a fresh projection can admit it.
          deferredTextIds.add(nodeId);
          textExhausted = true;
          reportTextLimit(nodeId, encodedBytes);
          throw new TextLayoutMetricsError(
            `the geometry projection admitted ${admittedTextBytes} document bytes; node ${nodeId} needs ${encodedBytes} more than the ${maxTextBytes}-byte limit`,
            'measurement-limit-exceeded',
          );
        }
        try {
          options.textMeasurementAdmission?.admit(nodeId, encodedBytes);
        } catch (error) {
          if (
            error instanceof TextLayoutMetricsError &&
            error.kind === 'measurement-limit-exceeded'
          ) {
            deferredTextIds.add(nodeId);
            textExhausted = true;
            reportTextLimit(nodeId, encodedBytes);
          }
          throw error;
        }
        admittedTextBytes += encodedBytes;
        admittedTextIds.add(nodeId);
      },
    };

    // Passes spent widening the descent do not count against convergence.
    let descentPasses = 0;
    for (let pass = 1; pass <= this.maxPasses + descentPasses; pass += 1) {
      passes = pass;
      passDiagnostics = [];
      const beforePass = patches;
      changingStages = [];
      for (const stage of this.stages) {
        if (executedTaskCount + worklist.length > maxTasks) {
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
        executedTaskCount += worklist.length;
        options.outputTracking?.beginStage();
        const beforeStage = patches;
        const stageRead = stageViews(patches);
        const start = stageMs ? performance.now() : 0;
        let desired: SceneGeometryPlan;
        const reported = options.outputTracking ? new Set<string>() : undefined;
        try {
          const stageContext: GeometryStageContext = {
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
            read: stageRead,
            affectedIds,
            ...(outsideRead !== read ? { resolves: resolvedId } : {}),
            orderedAffectedIds: orderedAffected,
            previousContainerSizes,
            constraintBaselines: options.constraintBaselines,
            environment: this.environment,
            textLayoutMetrics,
            activeTextCreationProperties: options.activeTextCreationProperties,
            textMeasurementAdmission,
            reportDiagnostic: (diagnostic) => passDiagnostics.push(diagnostic),
          };
          desired =
            pause !== undefined && stage.projectSteps !== undefined
              ? yield* stage.projectSteps(stageContext, pause)
              : measureDevWork(
                  `geometry.stage.${stage.name}`,
                  () => stage.project(stageContext),
                  () => ({ candidates: affectedIds.size, pass }),
                );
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
          const beforeRead =
            outsideRead === read
              ? stageRead
              : patchedGeometryRead(read, patches);
          for (const [id, patch] of desired) {
            const before = beforeRead.getNode(id)?.components.transform;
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
        patches = mergeDesiredGeometry(read, patches, desired);
        if (stageMs) {
          stageMs.set(
            stage.name,
            (stageMs.get(stage.name) ?? 0) + (performance.now() - start),
          );
        }
        if (!geometryPlansEqual(beforeStage, patches))
          changingStages.push(stage.name);
        if (pause?.()) yield;
      }
      // Assigned inside the ledger's closure, which flow analysis cannot see.
      const limit = textLimit as GeometryProjectionDiagnostic | null;
      if (limit !== null) {
        passDiagnostics.unshift({
          ...limit,
          ...(deferredTextIds.size === 0
            ? {}
            : {
                deferredIds: Object.freeze(
                  [...deferredTextIds].sort(compareIds),
                ),
              }),
          ...(admittedTextIds.size === 0
            ? {}
            : {
                admittedIds: Object.freeze(
                  [...admittedTextIds].sort(compareIds),
                ),
              }),
        });
      }
      if (geometryPlansEqual(beforePass, patches)) {
        const opened =
          descent?.openResized(
            read,
            affectedIds,
            patches,
            options.settledPatches,
          ) ?? [];
        if (opened.length > 0) {
          worklist = onCanvas(
            planGeometryWorklist(
              dependencyGraphFor(),
              options.invalidations!,
              compareIds,
              descent!.follows,
            ),
          );
          const grown = worklist
            .map(({ nodeId }) => nodeId)
            .filter((nodeId) => !affectedIds.has(nodeId));
          for (const nodeId of grown) affectedIds.add(nodeId);
          if (narrowed) patches = resumeAffected(patches, grown);
          orders.clear();
          descentPasses += 1;
          continue;
        }
        devTrace('scene-geometry.converged', () => ({
          passes,
          widenings: descentPasses,
          nodes: affectedIds.size,
          resolved: [...affectedIds].filter(resolvedId).length,
        }));
        return {
          patches: resizedGeometryPlan(read, patches),
          passes,
          diagnostics: Object.freeze(passDiagnostics),
          stageDurations: collectStageDurations(stageMs),
          ...(outsideRead !== read
            ? {
                solvedIds: new Set([...affectedIds].filter(resolvedId)),
                canonicalPositionIds: affectedIds,
              }
            : {}),
        };
      }
      const sameSize = priorPlans.get(patches.size);
      const repeatedAtPass = sameSize?.find(({ plan }) =>
        geometryPlansEqual(plan, patches),
      )?.pass;
      if (repeatedAtPass !== undefined) {
        const dependencyCycle = stableCyclePath(
          dependencyGraphFor(),
          worklist,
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
      const completed = { plan: patches, pass };
      if (sameSize) sameSize.push(completed);
      else priorPlans.set(patches.size, [completed]);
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
  outputs: Pick<GeometryOutputCollector, 'canPublish'>,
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
  readonly facts: readonly SceneChangeFact[];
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
const NOTHING_MATERIALIZED: GeometryProjectionResult = {
  patches: new Map(),
  passes: 0,
  diagnostics: [],
  stageDurations: NO_STAGE_TIMINGS,
};

/**
 * What a commit changed: nodes whose subtree and ancestors it re-projects,
 * or exact invalidation facts (a deletion's departures).
 */
export type GeometryCommitChange =
  | readonly string[]
  | { readonly invalidations: readonly GeometryInvalidationFact[] };

function projectCommit(
  graph: SceneGraphLike,
  change: GeometryCommitChange,
  projection: SceneGeometryProjection,
  options: Omit<
    GeometryProjectionOptions,
    'invalidatedIds' | 'invalidations'
  > = {},
): GeometryProjectionResult | null {
  const facts = 'invalidations' in change ? change.invalidations : null;
  // A commit names what it changed. Naming nothing (deleting a page root has
  // no surviving ancestor) changed no surviving geometry; `project` reads an
  // empty list as "everything", which re-projected the whole page in the
  // commit's transaction.
  if ((facts ?? (change as readonly string[])).length === 0) return null;
  return projection.project(
    graphGeometryRead(graph),
    facts
      ? { ...options, invalidations: facts }
      : { ...options, invalidatedIds: change as readonly string[] },
  );
}

export function materializeSceneGeometry(
  graph: SceneGraphLike,
  change: GeometryCommitChange,
  projection?: SceneGeometryProjection,
  previousContainerSizes?: ReadonlyMap<string, GeometrySize>,
): GeometryProjectionResult;
export function materializeSceneGeometry(
  graph: SceneGraphLike,
  change: GeometryCommitChange,
  projection: SceneGeometryProjection | undefined,
  previousContainerSizes: ReadonlyMap<string, GeometrySize> | undefined,
  authoredFacts: readonly SceneChangeFact[],
  beforeWrite?: GeometryMaterializationBeforeWrite,
): GeometryMaterializationResult;
export function materializeSceneGeometry(
  graph: SceneGraphLike,
  change: GeometryCommitChange,
  projection: SceneGeometryProjection = new SceneGeometryProjection(),
  previousContainerSizes?: ReadonlyMap<string, GeometrySize>,
  authoredFacts?: readonly SceneChangeFact[],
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
    const result = projectCommit(graph, change, projection, {
      ...(previousContainerSizes === undefined
        ? {}
        : { previousContainerSizes }),
      // A commit that tracks its outputs may leave a text tail to later
      // frames. One that does not must complete in this transaction, so it
      // measures with the whole-scene budget rather than the interactive
      // frame's: under that ceiling any commit reaching more than 4 KiB of
      // text (a token Theme switch across a page) refused the whole action.
      ...(outputs
        ? { outputTracking: outputs }
        : { maxTextMeasurementBytes: MAX_TEXT_MEASUREMENT_BYTES_PER_PASS }),
    });
    if (!result) return NOTHING_MATERIALIZED;
    // A resize keeps its layout semantics, so an admitted text prefix may
    // continue privately on later frames. Destructive callers require
    // completion, except of a layout that never settles, which keeps its
    // stored geometry rather than refusing the action.
    if (
      blockingCommitDiagnostics(result, { defersText: outputs !== undefined })
        .length > 0
    ) {
      throw new Error('Scene geometry projection did not converge');
    }
    traceUnsettledLayout(result, 'commit');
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
      const retained = withResizedGeometry(node, { transform });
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

/**
 * The invalidations a deletion commits: the containers the deleted nodes
 * left that read their children. Read before the nodes are removed.
 */
export function departedContainerInvalidations(
  graph: SceneGraphLike,
  deletedIds: readonly string[],
): GeometryCommitChange {
  const deleted = new Set(deletedIds);
  const parents = new Set<string>();
  for (const id of deletedIds) {
    const parentId = graph.getNode(id)?.parentId;
    if (!parentId || deleted.has(parentId)) continue;
    if (graph.getAncestors(parentId).some((node) => deleted.has(node.id)))
      continue;
    const parent = graph.getNode(parentId);
    if (parent && containerReadsChildren(parent)) parents.add(parentId);
  }
  return {
    invalidations: [...parents].flatMap((id) => departureInvalidations(id)),
  };
}

/** View-routed mutations reuse the geometry system's bound measurement owner. */
export function materializeEngineGeometry(
  context: SharedEngineContext,
  graph: SceneGraphLike,
  change: GeometryCommitChange,
): GeometryProjectionResult;
export function materializeEngineGeometry(
  context: SharedEngineContext,
  graph: SceneGraphLike,
  change: GeometryCommitChange,
  authored: AuthoredGeometryMaterialization,
): GeometryMaterializationResult;
export function materializeEngineGeometry(
  context: SharedEngineContext,
  graph: SceneGraphLike,
  change: GeometryCommitChange,
  authored?: AuthoredGeometryMaterialization,
): GeometryMaterializationResult {
  const system = context.getPlugin?.<SceneGeometrySystem>(
    SCENE_GEOMETRY_SYSTEM_NAME,
  );
  return system
    ? authored
      ? system.materialize(graph, change, authored)
      : system.materialize(graph, change)
    : authored
      ? materializeSceneGeometry(
          graph,
          change,
          undefined,
          undefined,
          authored.facts,
          authored.beforeWrite,
        )
      : materializeSceneGeometry(graph, change);
}

/** `patches` minus `ids`; the map itself when there is nothing to drop. */
function withoutIds<T>(
  patches: ReadonlyMap<string, T>,
  ids: readonly string[],
): ReadonlyMap<string, T> {
  if (!ids.some((id) => patches.has(id))) return patches;
  const kept = new Map(patches);
  for (const id of ids) kept.delete(id);
  return kept;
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
  projection: SceneGeometryProjection,
  instanceWorkLimit?: number,
  maxTextMeasurementBytes?: number,
  memo?: InstanceTreeMemoPass,
): SceneGraphLike {
  const pageId = state.getActivePageId?.();
  const components = state.getComponentIndex?.();
  return pageId === undefined || components === undefined
    ? graph
    : resolvedInstanceGeometryGraph({
        pageId,
        graph,
        components,
        textProjection: projection.createInstanceTextLayoutProjection(
          maxTextMeasurementBytes,
        ),
        memo,
        ...(instanceWorkLimit === undefined
          ? {}
          : { workBudget: createInstanceTreeWorkBudget(instanceWorkLimit) }),
      });
}

/**
 * A gesture's dependency graph, kept between its previews. Owner: the gesture,
 * which creates one holder when it begins and drops it when it ends. `key`
 * names the structure the gesture reads: the caller changes it whenever the
 * hierarchy it previews over may have changed (a graph or overlay revision).
 * Valid while `key` and the patched ids stand and every patched node still
 * derives the edges it was indexed with; a patch only moves numbers otherwise,
 * and the graph is topology and sizing modes. One graph; no capacity beyond it.
 */
export interface CommitGeometryReuse {
  key: string;
  prepared?: {
    readonly key: string;
    readonly ids: readonly string[];
    readonly graph: GeometryDependencyGraph;
    /** The worklist planned over `graph` for `ids`, once a preview has one. */
    readonly worklist: {
      tasks?: readonly GeometryQuantityRef[];
      orders?: Map<'top-down' | 'bottom-up', readonly string[]>;
    };
  };
}

/**
 * The scoped dependency graph `project` would build for these ids, reused
 * from the gesture's holder while it still describes the same structure. A
 * resize of many frames otherwise rebuilt and re-sorted the graph of every
 * carried subtree on each pointer move.
 */
function commitDependencyGraph(
  projection: SceneGeometryProjection,
  read: GeometryReadView,
  ids: readonly string[],
  reuse: CommitGeometryReuse,
): GeometryDependencyGraph | undefined {
  const held = reuse.prepared;
  if (
    held &&
    held.key === reuse.key &&
    held.ids.length === ids.length &&
    held.ids.every((id, index) => id === ids[index]) &&
    ids.every((id) => {
      const node = read.getNode(id);
      return (
        node !== undefined &&
        node !== null &&
        held.graph.edgeSignatureByNodeId?.get(id) ===
          geometryEdgeSignature(node)
      );
    })
  )
    return held.graph;
  const graph = measureDevWork(
    'geometry.prepare-dependency-graph',
    () => projection.prepareScopedGraph(read, ids),
    () => ({ seeds: ids.length }),
  );
  reuse.prepared = graph
    ? { key: reuse.key, ids, graph, worklist: {} }
    : undefined;
  return graph ?? undefined;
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
  reuse?: CommitGeometryReuse,
): SceneGeometryPlan | null {
  if (sourcePatches.size === 0) return null;
  const readGraph = sceneGeometryReadGraph(state, baselineGraph, projection);
  const read = patchedGeometryRead(graphGeometryRead(readGraph), sourcePatches);
  const editingNodeId = state.getEditingState().nodeId;
  const invalidatedIds = [...sourcePatches.keys()];
  const prepared = reuse
    ? commitDependencyGraph(projection, read, invalidatedIds, reuse)
    : undefined;
  const result = measureDevWork(
    'geometry.project-commit',
    () =>
      withInstanceTextDiagnostics(
        readGraph,
        projection.project(
          read,
          {
            textMeasurementAdmission: (
              readGraph as Partial<ResolvedInstanceGeometryGraph>
            ).textProjection?.admission,
            invalidatedIds,
            previousContainerSizes,
            ...(prepared && reuse?.prepared
              ? { plannedWorklist: reuse.prepared.worklist }
              : {}),
            ...(editingNodeId
              ? {
                  activeTextCreationProperties: {
                    nodeId: editingNodeId,
                    value: state.getCreationProperties('text'),
                  },
                }
              : {}),
          },
          prepared,
        ),
      ),
    () => ({ seeds: invalidatedIds.length }),
  );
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
function committedDirty(dirty: DirtyFlags | undefined): DirtyFlags | undefined {
  const overlayOnly = dirty?.overlayOnlyNodes;
  if (!dirty || !overlayOnly?.size) return dirty;
  const nodes = new Set([...dirty.nodes].filter((id) => !overlayOnly.has(id)));
  return { ...dirty, nodes, isEmpty: dirty.isEmpty && nodes.size === 0 };
}

function containerSize(node: BaseNode): GeometrySize | null {
  if (!getParentingConfig(node).acceptsChildren) return null;
  const { width, height } = node.components.transform;
  return { width, height };
}

function refreshContainerSize(
  sizes: Map<string, GeometrySize>,
  graph: SceneGraphLike,
  id: string,
): void {
  const node = graph.getNode(id);
  const size = node && containerSize(node);
  if (size) sizes.set(id, size);
  else sizes.delete(id);
}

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
  /** Set while this frame's background batch is written and refed into its dirty flags. */
  private refeedingBackground = false;
  private background: OwnedLocalScene | null = null;
  /** Sparse pending effective outputs, bounded by live canonical node fields. */
  /** Writes in place; a projection reads a snapshot, which later writes never reach. */
  private readonly privatePatches = new PersistentMap<
    string,
    LocalSceneComponentPatch
  >();
  private publishing = false;
  private version = -1;
  private geometryDeferred = false;
  /**
   * The page's text a whole-scene projection still has to measure ahead, for
   * the graph and revision it was listed from; `null` when none is owed.
   */
  /** Set while a settle runs; owed text is then measured at the whole-commit budget. */
  private settlingText = false;
  private sceneTextAhead: {
    readonly graph: SceneGraphLike;
    readonly version: number;
    readonly ids: readonly string[];
  } | null = null;
  private readonly cacheScope = createCacheScope();
  /**
   * The settled private geometry of pages this system left, keyed by their
   * graph, so returning to an unchanged page does not project it again.
   * Owner: this system; capacity: the last {@link SETTLED_PAGE_CAPACITY}
   * pages. Valid while the page's graph version, the text resources and the
   * component index are unchanged (any component index change empties it);
   * cleared with the cache scope.
   */
  private readonly settledPages = this.cacheScope.boundedMap<
    SceneGraphLike,
    SettledPage
  >(SETTLED_PAGE_CAPACITY);
  private settledPagesUnsubscribe: (() => void) | null = null;
  /** Live editing and staged arrivals can leave the layout incomplete at this revision. */
  private hasTransientLayout = false;
  // A face can arrive between the last measurement and leaving this page.
  private projectedTextResources: object | null = null;
  /** The version a page was restored at by the last rebind, until its first update. */
  private restoredVersion: number | null = null;
  /** One-shot witness for the sizes captured when binding, consumed on the first update. */
  private initialRevision: number | null = null;
  /** System-owned evidence for private-axis sizing transitions; refreshed on
   * causal writes/settlement, bounded by private nodes, cleared on rebind/destroy. */
  private readonly privateSizing = this.cacheScope.map<
    string,
    ReturnType<typeof privateSizingModes>
  >();
  /**
   * One native graph at a time, cleared on rebind and dispose. After a
   * successful census only subsequently published ids can change the answer.
   * Discard on a missed revision or a backlog exceeding one page.
   */
  private readonly fixedFreeCensus = this.cacheScope.slot<{
    version: number;
    readonly changed: Set<string>;
    readonly capacity: number;
  } | null>(null);
  /** Owner: this system, capacity1 scalar epoch. Certifies a successful zero-patch
   * default sync of an instance/Flex/auto-fit/auto-text-free native scene. Valid only
   * while its complete native non-position epoch is unchanged. Rebind/full retry
   * revoke it; terminal cacheScope.dispose clears it. No document/node refs. */
  private readonly fixedFreeTranslationEpoch = this.cacheScope.slot<
    number | null
  >(null);
  /**
   * The instance-resolved read view `rebind` captured container sizes through,
   * kept for the first update after it. Owner: this system, capacity 1. That
   * capture resolved every instance root of the page; the first frame, a
   * whole-scene resync, would otherwise build a fresh view and resolve every
   * one again, in the same order and under the same budget, for the same
   * answers. Valid only while nothing it read can have moved: the same graph
   * at the same version, the same page, component index and text resource
   * generation, no component index change since. Taken (cleared) by the first
   * update, any component change, rebind and terminal dispose.
   */
  private readonly rebindRead = this.cacheScope.slot<{
    readonly graph: SceneGraphLike;
    readonly version: number;
    readonly pageId: string | undefined;
    readonly components: ComponentIndexReader | undefined;
    readonly textResourceVersion: object | null;
    readonly view: SceneGraphLike;
  } | null>(null);
  private unsubscribeRebindComponents: (() => void) | null = null;
  /** Active-page instances whose source changed since their last projection; their
   * private box came from the old source and is never resumed. Owner: this system;
   * bounded by the page's instances; taken by a projection, cleared on rebind/dispose. */
  private readonly sourceChangedConsumers = this.cacheScope.set<string>();
  private unsubscribeSourceConsumers: (() => void) | null = null;

  private dependencyGraph:
    GeometryDependencyGraph | GeometryDependencyIndex | null = null;
  /** Per-root index an incremental frame updates in place; see the class. */
  private dependencyForest: GeometryDependencyForest | null = null;
  private dependencyStructuralVersion: number | undefined;
  private previousContainerSizes = new Map<string, GeometrySize>();
  /**
   * Every container's size as the geometry read graph had it at the end of
   * the last update, or `null` when unknown. Owner: this system. Sizes are
   * read from the canonical graph (with instance roots resolved), so between
   * updates they change only for that frame's dirty nodes; an incremental
   * frame refreshes those rather than re-reading every container on the page.
   * Unlike `previousContainerSizes`, never rebased by received constraints.
   */
  private containerSizes: Map<string, GeometrySize> | null = null;
  /**
   * Ids where `previousContainerSizes` may differ from `containerSizes`
   * besides a frame's dirty ids: the constraint rebases received between
   * frames. Lets a frame re-sync the two in O(changed) instead of copying.
   */
  private readonly previousDiverged = new Set<string>();
  /** The graph `previousContainerSizes` is a canonical capture of while
   * derived geometry is suspended; `null` otherwise. */
  private suspendedSizesGraph: SceneGraphLike | null = null;
  private readonly previousSizesWriter = {
    get: (id: string) => this.previousContainerSizes.get(id),
    set: (id: string, size: GeometrySize) => {
      this.previousContainerSizes.set(id, size);
      this.previousDiverged.add(id);
    },
  };
  /** Dirty ids since `containerSizes` was last refreshed, early-out frames included. */
  private readonly staleSizeIds = new Set<string>();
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
   * read rather than on write, so a frame in which `update` never ran (the
   * engine skips the systems pass on an empty dirty set) drains zeros instead
   * of the previous frame's numbers.
   */
  private frameStats: GeometryFrameStats = ZERO_GEOMETRY_FRAME_STATS;
  /**
   * Whether to bracket the fixpoint's stages this frame. Set by the engine from
   * "is a profiler sink registered", per frame, so the measurement follows the
   * profiler being open rather than a build flag, and costs nothing when it is
   * not.
   */
  private measureStages = false;

  /** Instance-walk units one projection may spend; the page default when unset. */
  private readonly instanceWorkLimit: number | undefined;
  /** Landings whose geometry is prepared off-screen (`core/arrivalStaging`). */
  private readonly stagedRuns = new Map<number, StagedGeometryRun>();
  /**
   * The dependency subtrees of landings still staged, indexed over the
   * frames before their reveal so the frame that first re-indexes their
   * roots installs them instead of walking every member. Owner: this system;
   * one entry per landing in flight, one subtree per page root of it. Valid
   * while every change to a member (or under one) is checked (`touch`) when
   * installed; consumed by the install, dropped with the landing, on a
   * whole-scene change and on rebind. Cleared with the scope on destroy.
   */
  private readonly preparedDependencies = this.cacheScope.map<
    number,
    Map<string, PreparedDependencyRoot>
  >();
  private unsubscribeDependencyPreparer: (() => void) | null = null;
  private unsubscribeRevealed: (() => void) | null = null;
  private readonly dependencyPreparer: LandingPreparer = {
    prepare: (landingId, roots, _members, deadline) =>
      this.prepareDependencies(landingId, roots, deadline),
    noteChanges: (ids) => {
      if (this.preparedDependencies.size === 0) return;
      for (const id of ids) {
        if (id === ALL_SENTINEL) {
          this.preparedDependencies.clear();
          return;
        }
        const parentId = this.graph?.getNode(id)?.parentId;
        for (const entries of this.preparedDependencies.values())
          for (const entry of entries.values()) entry.touch(id, parentId);
      }
    },
    release: (landingId) => this.preparedDependencies.delete(landingId),
  };
  /** The landing side of `core/arrivalStaging`: geometry in bounded steps. */
  readonly stagedGeometry: StagedGeometryPort = {
    step: (landingId, roots, members, deadline) =>
      this.stepStaged(landingId, roots, members, deadline),
    noteChanges: (ids) => {
      if (this.stagedRuns.size === 0) return EMPTY_LANDINGS;
      let stale: number[] | null = null;
      for (const id of ids)
        for (const [landingId, run] of this.stagedRuns)
          // A whole-scene change may be anything a run read.
          if (id === ALL_SENTINEL || run.reads(id)) {
            // A finished run stays: it still recognises its own echo.
            if (run.done) (stale ??= []).push(landingId);
            else this.stagedRuns.delete(landingId);
          }
      return stale ?? EMPTY_LANDINGS;
    },
    restart: (landingId) => {
      if (this.stagedRuns.get(landingId)?.done === false)
        this.stagedRuns.delete(landingId);
    },
    release: (landingId) => {
      this.stagedRuns.delete(landingId);
    },
    isOwnEcho: (id) => {
      const node = this.graph?.getNode(id);
      for (const run of this.stagedRuns.values())
        if (run.knows(id, node)) return true;
      return false;
    },
  };

  constructor(
    projection: SceneGeometryProjection = new SceneGeometryProjection(),
    options: { readonly instanceWorkLimit?: number } = {},
  ) {
    this.projection = projection;
    this.instanceWorkLimit = options.instanceWorkLimit;
    this.cacheScope.own(() => {
      this.previousContainerSizes.clear();
      this.containerSizes = null;
      this.staleSizeIds.clear();
      this.previousDiverged.clear();
      this.suspendedSizesGraph = null;
      this.constraintTokens.clear();
      this.dependencyGraph = null;
      this.dependencyForest = null;
      this.dependencyStructuralVersion = undefined;
    });
  }

  /** Persist a semantic action using the same projection as this view's frames. */
  /**
   * Like {@link materializeSceneGeometry}, with this view's frame contract
   * for text: a commit whose text exceeds one projection's measurement budget
   * writes the admitted prefix and hands the deferred text to the following
   * frames, rather than failing the user's action.
   */
  materialize(
    graph: SceneGraphLike,
    change: GeometryCommitChange,
  ): GeometryProjectionResult;
  materialize(
    graph: SceneGraphLike,
    change: GeometryCommitChange,
    authored: AuthoredGeometryMaterialization,
  ): GeometryMaterializationResult;
  materialize(
    graph: SceneGraphLike,
    change: GeometryCommitChange,
    authored?: AuthoredGeometryMaterialization,
  ): GeometryMaterializationResult {
    let result: GeometryMaterializationResult;
    if (authored) {
      result = materializeSceneGeometry(
        graph,
        change,
        this.projection,
        undefined,
        authored.facts,
        authored.beforeWrite,
      );
    } else {
      const projected = projectCommit(graph, change, this.projection);
      if (!projected) return NOTHING_MATERIALIZED;
      if (blockingCommitDiagnostics(projected, { defersText: true }).length > 0)
        throw new Error('Scene geometry projection did not converge');
      traceUnsettledLayout(projected, 'commit');
      writeGeometryPlan(graph, projected.patches);
      result = projected;
    }
    const deferred = result.diagnostics.flatMap((diagnostic) =>
      diagnostic.kind === 'text-measurement-limit'
        ? (diagnostic.deferredIds ?? [])
        : [],
    );
    if (deferred.length > 0) {
      this.deferredTextIds = new Set([...this.deferredTextIds, ...deferred]);
      const [first] = [...deferred].sort(compareCodeUnits);
      const tracker = this.context.dirtyTracker;
      if (tracker?.markNodeComponents)
        tracker.markNodeComponents(first!, ['text']);
      else tracker?.markNode(first!);
    }
    return result;
  }

  init(context: SharedEngineContext): void {
    this.context = context;
    this.localUnsubscribe =
      context.localScene?.subscribe((change) => {
        if (
          change.owner === null &&
          (change.kind === 'release' || change.kind === 'rebind')
        ) {
          // The overlay is rebound before this system sees the next page:
          // keep the page being left while its settled geometry still exists.
          if (change.kind === 'rebind') this.rememberSettledPage();
          this.background = null;
          this.privatePatches.clear();
          this.privateSizing.clear();
          this.geometryDeferred = true;
        }
      }) ?? null;
    this.unsubscribeDependencyPreparer =
      context.staging?.addPreparer(this.dependencyPreparer) ?? null;
    this.unsubscribeRevealed =
      context.staging?.onRevealed((rootIds) => this.indexRevealed(rootIds)) ??
      null;
    this.rebind(context.state.getGraph());
  }

  update(frameDirty?: DirtyFlags): void {
    // Projection reads the committed scene (with instance roots resolved),
    // never the overlay, so an id dirty only through a preview has no input
    // here. Reads use the filtered view; refeeds go to the frame's flags.
    const dirty = committedDirty(frameDirty);
    const graph = this.context.state.getGraph();
    if (graph !== this.graph) this.rebind(graph, dirty);
    // Only the first update after a rebind may read through its view.
    const initialRevision = this.initialRevision;
    this.initialRevision = null;
    const rebindRead = this.rebindRead.current;
    this.releaseRebindRead();
    // A page restored settled needs no whole-scene projection for the resync
    // its binding asked for; anything else this frame still projects.
    const restoredVersion = this.restoredVersion;
    this.restoredVersion = null;
    if (
      restoredVersion !== null &&
      restoredVersion === graph.getVersion() &&
      frameDirty !== undefined &&
      // DirtyTracker.markAll also invalidates editing on every page switch.
      // Only a live editor contributes editing geometry here. A snapshot made
      // with one cannot be restored (see rememberSettledPage).
      this.context.state.getEditingState().nodeId === null &&
      [...frameDirty.nodes].every((id) => id === ALL_SENTINEL)
    ) {
      this.frameStats = ZERO_GEOMETRY_FRAME_STATS;
      return;
    }
    // With no solver inputs the bound sizes are already final. Keep the
    // dependency index for the very first edit, including parent constraints.
    if (
      initialRevision !== null &&
      this.version < 0 &&
      dirty?.nodes.size === 1 &&
      dirty.nodes.has(ALL_SENTINEL) &&
      !dirty.stagedNodes?.size &&
      !dirty.revealedFlexParents?.size &&
      this.context.staging?.offLayout === undefined &&
      this.context.state.canProjectDerivedGeometry?.() !== false &&
      this.hasSettledCanonicalContext() &&
      SceneGeometryProjection.hasCanonicalDefaultStages(this.projection) &&
      this.tryIndexFixedOpening(graph, initialRevision)
    ) {
      this.frameStats = ZERO_GEOMETRY_FRAME_STATS;
      return;
    }
    // Recorded before any early return: a frame that skips projection still
    // changed these sizes for the next frame that reads them.
    if (dirty?.nodes.has(ALL_SENTINEL)) this.containerSizes = null;
    else if (dirty) for (const id of dirty.nodes) this.staleSizeIds.add(id);
    if (this.context.state.canProjectDerivedGeometry?.() === false) {
      this.fixedFreeTranslationEpoch.current = null;
      // Remote checkpoints already contain canonical geometry. Remember their
      // current sizes so resuming does not replay a stale parent resize.
      this.captureSuspendedSizes(graph, dirty);
      this.containerSizes = null;
      this.version = graph.getVersion();
      this.geometryDeferred = true;
      return;
    }
    const versionChanged = graph.getVersion() !== this.version;
    // Editing-node transitions carry old/new ids in dirty.nodes. A cursor or
    // range change alone does not change any geometry quantity.
    const hasGeometryDirty = !!dirty && dirty.nodes.size > 0;
    let owedTextIds: readonly string[] = [...this.deferredTextIds]
      .filter((id) => graph.getNode(id))
      .sort(compareCodeUnits);
    let reopenedTextIds = owedTextIds.slice(0, OWED_TEXT_REOPEN_LIMIT);
    if (
      !versionChanged &&
      !hasGeometryDirty &&
      !this.geometryDeferred &&
      owedTextIds.length === 0
    )
      return;

    // Only staged arrivals changed: they join the projection on their own
    // geometry turn (`core/arrivalStaging`), not as an unknown change now.
    if (
      dirty !== undefined &&
      dirty.nodes.size === 0 &&
      (dirty.stagedNodes?.size ?? 0) > 0 &&
      !dirty.editing &&
      !this.geometryDeferred &&
      owedTextIds.length === 0
    ) {
      // Staging is reset on rebind. This revision still owes the incoming nodes a layout.
      this.hasTransientLayout = true;
      this.version = graph.getVersion();
      return;
    }

    // Owed text (a deferred tail, or the text of faces that just arrived)
    // is measured ahead of the projection that settles it, one pass budget
    // per frame. Settled slice by slice instead, each slice's projection
    // re-solved every container above it: N texts in one layout tree cost
    // N / slice whole layouts. Measured ahead, one projection settles them
    // all and reads every answer back uncharged.
    const measureAhead = this.textToMeasureAhead(
      graph,
      frameDirty,
      owedTextIds,
    );
    if (measureAhead !== null) {
      const { remaining, measuredBytes } = this.premeasure(graph, measureAhead);
      // Text that fits this frame's budget is settled now, as it always was.
      // Measured over earlier frames, it is settled on a frame of its own: no
      // frame measures more than one budget of new text.
      const measuredBefore = owedTextIds.length > 0;
      this.deferredTextIds = new Set(measureAhead);
      if (remaining.length > 0 || (measuredBefore && measuredBytes > 0)) {
        this.markOwedText(remaining[0] ?? measureAhead[0]!);
        this.frameStats = ZERO_GEOMETRY_FRAME_STATS;
        return;
      }
      owedTextIds = measureAhead;
      reopenedTextIds = measureAhead;
    }
    const sceneText = this.measureSceneTextAhead(graph, dirty);
    if (sceneText === 'wait') {
      this.frameStats = ZERO_GEOMETRY_FRAME_STATS;
      return;
    }

    const nativeBefore = SceneGraph.readNativeRevision(graph);
    if (
      owedTextIds.length === 0 &&
      this.canSkipFixedFreeTranslation(graph, dirty, nativeBefore)
    ) {
      this.version = graph.getVersion();
      return;
    }

    const geometryDeferredBefore = this.geometryDeferred;
    const projectionStartedAt = performance.now();
    const settledDefaultLayout =
      SceneGeometryProjection.hasCanonicalDefaultStages(this.projection) &&
      !dirty?.editing &&
      !dirty?.viewport &&
      this.diagnostics.length === 0;
    const dirtyInvalidations =
      this.version < 0 || this.geometryDeferred
        ? undefined
        : geometryInvalidationsForDirty(
            graph,
            dirty,
            settledDefaultLayout &&
              this.dependencyStructuralVersion !== undefined &&
              this.dependencyStructuralVersion ===
                graph.getStructuralVersion?.(),
            // The retained index predates this frame's topology changes, so
            // it still places deleted, reparented, or newly absolute children.
            this.dependencyGraph
              ? (nodeId) => indexedFlowParent(this.dependencyGraph!, nodeId)
              : undefined,
            settledDefaultLayout &&
              graph.hasCompleteShadowProjection?.() !== false
              ? dirty?.siblingOrderOnlyNodes
              : undefined,
          );
    // A full projection already covers the owed tail. An incremental one must
    // reopen text quantities before considering a translation-only shortcut.
    const withTail =
      dirtyInvalidations === undefined || owedTextIds.length === 0
        ? dirtyInvalidations
        : [...dirtyInvalidations, ...textContentInvalidations(reopenedTextIds)];
    // A subtree off the canvas (one being removed, or one whose landing
    // prepares its geometry itself) is not laid out here.
    const offLayout = this.context.staging?.offLayout;
    const invalidations =
      withTail === undefined || !offLayout
        ? withTail
        : withTail.filter(({ nodeId }) => !offLayout(nodeId));
    // Geometry dependencies follow topology, text membership, Flex configuration,
    // and child participation. An edit that changes none of those (a drag, a
    // fill, typing into a text) keeps the same graph instead of rebuilding
    // every task and edge for the page. Any imprecise or other component change
    // fails closed to a fresh graph.
    const dependencyIndex = this.dependencyGraph;
    const dependencyFrame =
      dependencyIndex !== null &&
      invalidations !== undefined &&
      this.dependencyStructuralVersion !== undefined &&
      this.dependencyStructuralVersion === graph.getStructuralVersion?.() &&
      !this.geometryDeferred &&
      dirty !== undefined &&
      dirty.nodes.size > 0 &&
      !dirty.nodes.has(ALL_SENTINEL);
    const transformOnly =
      dependencyFrame &&
      [...dirty.nodes].every((id) => {
        const touches = dirty.nodeTouches.get(id);
        return touches?.size === 1 && touches.has('transform');
      });
    const preservesDependencies =
      !dirty?.revealedFlexParents?.size &&
      (transformOnly ||
        (dependencyFrame &&
          [...dirty.nodes].every((id) =>
            touchesPreserveGeometryDependencies(
              dependencyIndex,
              graph.getNode(id),
              dirty.nodeTouches.get(id),
            ),
          )));
    if (
      transformOnly &&
      invalidations?.length === 0 &&
      !dirty?.editing &&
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
    // A whole-scene resync recaptures every container through a fresh view,
    // resolving every instance root. When nothing has moved since `rebind`
    // captured the same sizes through its view, that view already holds
    // exactly those resolutions, budget and refusal included.
    const readGraph =
      rebindRead !== null &&
      dirty?.nodes.has(ALL_SENTINEL) === true &&
      rebindRead.graph === graph &&
      rebindRead.version === graph.getVersion() &&
      rebindRead.pageId === this.context.state.getActivePageId?.() &&
      rebindRead.components === this.context.state.getComponentIndex?.() &&
      rebindRead.textResourceVersion ===
        this.projection.getTextResourceVersion()
        ? rebindRead.view
        : this.geometryReadGraph(
            graph,
            invalidations === undefined || this.settlingText
              ? MAX_TEXT_MEASUREMENT_BYTES_PER_PASS
              : undefined,
          );
    const readVersion = graph.getVersion();
    const hiddenChildren = this.hiddenFlexChildren(graph);
    const canvasRead = visibleFlexRead(
      graphGeometryRead(readGraph),
      hiddenChildren,
    );
    const sizesKnown =
      this.containerSizes !== null &&
      dirty !== undefined &&
      !dirty.nodes.has(ALL_SENTINEL);
    const currentSizes = this.currentContainerSizes(graph, readGraph, dirty);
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
      // The refusal is the answer for this revision: the same graph exhausts
      // the same budget again. Unrecorded, every later frame (a pan, a zoom)
      // walked every instance of the page only to be refused once more.
      this.version = graph.getVersion();
      return;
    }
    // Updated in place: the frame's end re-syncs every id written here.
    const previousSizes = this.previousContainerSizes;
    // A commit mark belongs to a frame the commit itself resized, which is
    // dirty; an incremental frame need not ask every container for one.
    for (const [id, size] of sizesKnown
      ? [...dirty!.nodes].flatMap((id) => {
          const size = currentSizes.get(id);
          return size ? [[id, size] as const] : [];
        })
      : currentSizes) {
      const token = committedConstraintSizeToken(graph, id, size);
      if (token !== undefined && this.constraintTokens.get(id) !== token) {
        this.constraintTokens.set(id, token);
        previousSizes.set(id, size);
        this.previousDiverged.add(id);
      }
    }
    if (!preservesDependencies) {
      if (invalidations === undefined) {
        // Only a whole-scene projection walks the ordered task vector.
        this.dependencyGraph = buildGeometryDependencyGraph(
          canvasRead,
          compareCodeUnits,
        );
        this.dependencyForest = null;
      } else {
        // Edges read structure alone: an instance root's resolved occurrence
        // differs from its effective root only in its box, so the subtrees
        // are indexed without laying every instance out.
        const structure = visibleFlexRead(
          graphGeometryRead(this.dependencyStructureGraph(graph, readGraph)),
          hiddenChildren,
        );
        // The index a whole-scene projection left is this page before the
        // frame's changes: its forest needs only the touched roots re-indexed.
        const forest =
          this.dependencyForest ??
          (this.dependencyGraph &&
          this.dependencyStructuralVersion !== undefined &&
          !this.geometryDeferred
            ? (this.dependencyForest = GeometryDependencyForest.adopt(
                this.dependencyGraph,
              ))
            : null);
        if (forest && dirty && !dirty.nodes.has(ALL_SENTINEL)) {
          // Re-index the page roots the frame's changes left or entered.
          const roots = new Set<string>();
          for (const id of dirty.nodes) {
            const before = forest.rootOf(id);
            if (before !== undefined) roots.add(before);
            const after = geometryRootOf(structure, id);
            if (after !== undefined) roots.add(after);
          }
          forest.replaceRoots(
            structure,
            roots,
            (rootId) => this.takePreparedDependencies(rootId, structure),
            dirty.nodes,
          );
        } else
          this.dependencyForest = GeometryDependencyForest.build(structure);
        this.dependencyGraph = this.dependencyForest!.index;
      }
      this.dependencyStructuralVersion = graph.getStructuralVersion?.();
    }
    const editingNodeId = this.context.state.getEditingState().nodeId;
    this.hasTransientLayout =
      editingNodeId !== null ||
      (dirty?.stagedNodes?.size ?? 0) > 0 ||
      offLayout !== undefined ||
      hiddenChildren.size > 0;
    this.projectedTextResources = this.projection.getTextResourceVersion();
    // Consumers whose source changed after this point are owed to a later frame.
    const sourceChanged = new Set(this.sourceChangedConsumers);
    for (const id of sourceChanged) this.sourceChangedConsumers.delete(id);
    const outputs = new GeometryOutputCollector(
      this.inputLedger,
      graph,
      (id) =>
        hiddenChildren.has(id) || hasUnprovedInstanceGeometry(readGraph, id),
    );
    const settledPatches = this.privatePatches.snapshot();
    const result = withInstanceTextDiagnostics(
      readGraph,
      this.projection.project(
        canvasRead,
        {
          textMeasurementAdmission: (
            readGraph as Partial<ResolvedInstanceGeometryGraph>
          ).textProjection?.admission,
          // A page measured ahead over earlier frames owes this projection
          // only what its layout moved: one budget, the rest a tail.
          ...(invalidations !== undefined ? { invalidations } : {}),
          ...(this.settlingText ||
          (invalidations === undefined && sceneText !== 'ahead')
            ? { maxTextMeasurementBytes: MAX_TEXT_MEASUREMENT_BYTES_PER_PASS }
            : {}),
          previousContainerSizes: previousSizes,
          // Private results are the current geometry, not new authored inputs.
          // Restarting from canonical widths would rewrap the admitted prefix
          // on every frame and starve the deferred tail of its text budget.
          ...(versionChanged
            ? {}
            : invalidations === undefined
              ? {
                  initialPatches: resumeGeometryPlan(
                    canvasRead,
                    withoutIds(settledPatches, [...sourceChanged]),
                  ),
                }
              : {
                  initialPatch: (id: string) =>
                    sourceChanged.has(id)
                      ? undefined
                      : resumeGeometryPatch(
                          canvasRead,
                          id,
                          settledPatches.get(id),
                        ),
                }),
          settledPatches,
          ...(offLayout ? { offCanvas: offLayout } : {}),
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
        },
        this.dependencyGraph ?? undefined,
      ),
    );
    // The full task vector is only needed when projecting an entire scene.
    // Incremental planning uses node/order indexes and edges; retaining a
    // million redundant task objects would cost ~48 MiB on a 100k-node scene.
    if (this.dependencyGraph && hasFullTasks(this.dependencyGraph)) {
      this.dependencyGraph = {
        outgoing: this.dependencyGraph.outgoing,
        depthByNodeId: this.dependencyGraph.depthByNodeId,
        documentOrderByNodeId: this.dependencyGraph.documentOrderByNodeId,
        ...(this.dependencyGraph.edgeSignatureByNodeId
          ? {
              edgeSignatureByNodeId: this.dependencyGraph.edgeSignatureByNodeId,
            }
          : {}),
      };
    }
    this.diagnostics = result.diagnostics;
    devTrace('scene-geometry.projected', () => ({
      scope: invalidations === undefined ? 'full' : 'incremental',
      fullBecause:
        invalidations !== undefined
          ? null
          : this.version < 0
            ? 'first-projection'
            : geometryDeferredBefore
              ? 'resumed-after-deferral'
              : !dirty
                ? 'no-dirty-flags'
                : dirty.nodes.has(ALL_SENTINEL)
                  ? 'all-dirty'
                  : dirty.nodes.size === 0
                    ? 'empty-dirty'
                    : 'dirty-node-missing-or-unclassified',
      dirtyNodes: dirty ? dirty.nodes.size : null,
      // What the first few dirty rows touched: why a frame kept or rebuilt
      // its dependency graph. `null` is a full (unclassified) update.
      dirtyTouches: dirty
        ? [...dirty.nodes].slice(0, 8).map((id) => {
            const touches = dirty.nodeTouches.get(id);
            return touches ? [...touches].sort() : null;
          })
        : null,
      invalidations: invalidations?.length ?? null,
      owedText: owedTextIds.length,
      deferredText:
        result.diagnostics.find(({ kind }) => kind === 'text-measurement-limit')
          ?.deferredIds?.length ?? 0,
      diagnostics: result.diagnostics.map(({ kind }) => kind),
      patches: result.patches.size,
      passes: result.passes,
      rebuiltDependencies: !preservesDependencies,
      durationMs: Math.round(performance.now() - projectionStartedAt),
    }));
    this.settleDeferredText(
      result,
      owedTextIds,
      invalidations === undefined ? owedTextIds : reopenedTextIds,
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
      const examined = this.applyOutputs(graph, result, outputs, frameDirty);
      // A constraint axis can open, move or close only around a private
      // patch or a canonical node that changed this frame.
      // The frame's own flags: they carry this frame's refeeds.
      const candidates =
        examined === null || frameDirty === undefined
          ? undefined
          : new Set<string>();
      if (candidates && frameDirty) {
        for (const id of [...examined!, ...frameDirty.nodes]) {
          candidates.add(id);
          const node = graph.getNode(id);
          if (node?.parentId) candidates.add(node.parentId);
          // A layer inside groups is reflowed by the frame around them.
          const frame =
            node && constraintFrameOf(node, (n) => graph.getNode(n));
          if (frame) candidates.add(frame.frame.id);
        }
      }
      this.pendingConstraints.capture(
        graph,
        patchedGeometryRead(
          graphGeometryRead(readGraph),
          this.privatePatches.snapshot(),
        ),
        this.privatePatches.snapshot(),
        previousSizes,
        candidates,
      );
    }
    // A whole-scene capture taken this frame is still the answer when the
    // frame wrote nothing canonical: a fresh view would resolve every instance
    // root again to the same sizes. Otherwise refresh through a fresh view.
    const refreshed =
      sizesKnown && frameDirty !== undefined
        ? [...this.staleSizeIds, ...frameDirty.nodes]
        : null;
    this.containerSizes =
      !sizesKnown && graph.getVersion() === readVersion
        ? currentSizes
        : this.currentContainerSizes(
            graph,
            this.geometryReadGraph(graph),
            frameDirty,
          );
    this.staleSizeIds.clear();
    this.syncPreviousSizes(refreshed);
    this.version = graph.getVersion();
    this.geometryDeferred = false;
    const nativeAfter = SceneGraph.readNativeRevision(graph);
    if (
      !this.cacheScope.disposed &&
      result.patches.size === 0 &&
      result.diagnostics.length === 0 &&
      nativeBefore?.complete === true &&
      nativeAfter?.complete === true &&
      nativeBefore.version === nativeAfter.version &&
      nativeBefore.nonPositionVersion === nativeAfter.nonPositionVersion &&
      SceneGeometryProjection.hasCanonicalDefaultStages(this.projection) &&
      (this.hasSettledCanonicalContext() ||
        previousFixedFreeEpoch === nativeAfter.nonPositionVersion) &&
      // Resolve no instance trees for this proof: an instance itself
      // disqualifies the scene, and non-instances project to themselves.
      this.certifyFixedFreeScene(graph, nativeAfter.version)
    ) {
      this.fixedFreeTranslationEpoch.current = nativeAfter.nonPositionVersion;
    }
  }

  /** An explicit canonical replacement wins over the prior private result.
   * This grants no derived publication permission, including on receiving peers. */
  private retireReplacedPrivateFields(
    graph: SceneGraphLike,
    facts: readonly SceneChangeFact[],
  ): void {
    const touched = replacedComponentFields(facts);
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
            ((keys.has('children.flexLayout') &&
              previousSizing?.[field].hug &&
              node.components.children?.flexLayout?.sizing[axis] === 'fixed') ||
              (keys.has('layoutChild') &&
                previousSizing?.[field].fill &&
                node.components.layoutChild?.sizing[axis] === 'fixed'));
          if (keys.has(transformFieldLabel(field)) || fixedTransition)
            delete transform[field];
        }
        const next = Object.keys(transform).length ? { transform } : {};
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
  ): ReadonlySet<string> | null {
    const publish = new Map<string, LocalSceneComponentPatch>();
    // What each examined patch was before this frame, for the overlay diff below.
    const previous = this.privatePatches.snapshot();
    const next = this.privatePatches;
    // Everything below can only change a private patch whose canonical node
    // changed this frame or that this projection evaluated. A whole-scene
    // frame examines every patch; an incremental one only those, so its cost
    // follows the edit rather than every derived node on the page.
    const whole = dirty === undefined || dirty.nodes.has(ALL_SENTINEL);
    const examined = new Set<string>(
      whole ? next.keys() : [...dirty.nodes].filter((id) => next.has(id)),
    );
    // Retire canonical catch-up field by field, even outside this worklist.
    for (const id of [...examined]) {
      const patch = next.get(id)!;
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
      examined.add(id);
      // Outside the worklist all fields were read at their settled geometry.
      // Inside it, a child its parent only places retains its settled size,
      // but x/y were read from the canonical node (see settledOutsideRead).
      const canonicalIds =
        field === 'x' || field === 'y'
          ? (result.canonicalPositionIds ?? result.solvedIds)
          : result.solvedIds;
      if (canonicalIds !== undefined && !canonicalIds.has(id)) continue;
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
      examined.add(id);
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
        const ownedPatch = withResizedGeometry(node, { transform: owned });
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
    // A whole-scene frame already hands every node to its later consumers.
    this.refeedingBackground = dirty !== undefined;
    try {
      this.background?.batch(() => {
        for (const id of examined) {
          const node = graph.getNode(id);
          const sourcePatch = next.get(id) ?? {};
          const patch = node
            ? withResizedGeometry(node, sourcePatch)
            : sourcePatch;
          if (next.has(id)) next.set(id, patch);
          if (geometryValueEqual(previous.get(id) ?? {}, patch)) continue;
          this.background!.replaceOverride(id, patch);
          changed.set(id, patch);
        }
      });
    } finally {
      this.refeedingBackground = false;
    }
    if (whole) this.privateSizing.clear();
    for (const id of whole ? next.keys() : examined) {
      const node = next.has(id) ? graph.getNode(id) : undefined;
      if (node) this.privateSizing.set(id, privateSizingModes(node));
      else this.privateSizing.delete(id);
    }
    this.frameStats = {
      ...this.frameStats,
      patches: new Set([...publish.keys(), ...changed.keys()]).size,
    };
    this.refeed(dirty, changed);
    outputs.settle((key) => {
      const [id, field] = key.split('\0') as [string, GeometryTransformField];
      return next.get(id)?.transform?.[field] !== undefined;
    }, this.deferredTextIds);
    // `null`: a whole-scene frame examined every patch.
    return whole ? null : examined;
  }

  /**
   * Whether `change` is this system's own derived-background write, emitted
   * inside a frame whose dirty flags it refeeds with exact touches. The
   * frame's later systems and serializer already see those ids, so a listener
   * forwarding LocalScene changes into the next frame would only echo them
   * back here as unclassified full updates.
   */
  refeedsLocalSceneChange(change: LocalSceneChange): boolean {
    return this.refeedingBackground && change.owner === this.backgroundOwner;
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
   * text already measured from the same unchanged `text` value is free, so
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
    reopenedTextIds: readonly string[],
    tailOnlyFrame: boolean,
  ): void {
    // A frame that could not write (a pending resource, a stale revision)
    // settled nothing: the tail stays owed to whichever frame runs next.
    if (!isWritableGeometry(result)) return;
    const limit = result.diagnostics.find(
      ({ kind }) => kind === 'text-measurement-limit',
    );
    const deferred = new Set(limit?.deferredIds ?? []);
    // Owed text this frame neither reopened nor measured on the way (a layout
    // re-reading the slice's siblings) is still owed, behind its slice.
    const reopened = new Set(reopenedTextIds);
    const admitted = new Set(limit?.admittedIds ?? []);
    for (const id of owedTextIds)
      if (!reopened.has(id) && !admitted.has(id)) deferred.add(id);
    // Progress is any owed node settled, wherever in the tail the budget went.
    const stalled =
      tailOnlyFrame &&
      owedTextIds.length > 0 &&
      owedTextIds.every((id) => deferred.has(id));
    if (stalled) {
      this.deferredTextIds = new Set();
      return;
    }
    this.deferredTextIds = deferred;
    const [first] = [...deferred].sort(compareCodeUnits);
    // Systems run only on a non-empty dirty set, and a frame whose admitted
    // prefix changed no box writes nothing that would wake the next one. The
    // first owed node is the honest mark: its box is exactly what is pending.
    // Its pending quantity is text sizing, so it is marked as a text touch:
    // the frame keeps its dependency graph unless something else changed it.
    if (first !== undefined) this.markOwedText(first);
  }

  /** Wake the next frame for owed text: one owed node, marked as a text touch. */
  private markOwedText(nodeId: string): void {
    const tracker = this.context.dirtyTracker;
    if (tracker?.markNodeComponents)
      tracker.markNodeComponents(nodeId, ['text']);
    else tracker?.markNode(nodeId);
  }

  /**
   * Measure `ids` ahead through the read this frame's projection would make.
   * The text being edited is left to the projection, which measures it with
   * the caret's typing style.
   */
  private premeasure(
    graph: SceneGraphLike,
    ids: readonly string[],
  ): MeasuredAhead {
    const editing = this.context.state.getEditingState().nodeId;
    return this.projection.premeasureText(
      patchedGeometryRead(
        graphGeometryRead(this.geometryReadGraph(graph)),
        this.privatePatches.snapshot(),
      ),
      editing ? ids.filter((id) => id !== editing) : ids,
      this.settlingText ? MAX_TEXT_MEASUREMENT_BYTES_PER_PASS : undefined,
    );
  }

  /**
   * A whole-scene projection (a page opened, switched to or resynced)
   * measures every text of the page. That is done ahead, one budget per frame,
   * while the page shows the geometry it was stored with; the projection then
   * reads every answer back uncharged instead of measuring the whole page in
   * one frame.
   *
   * `wait`: text is still owed, or this frame measured the last of it; the
   * projection runs on a frame of its own, so no frame measures more than
   * one budget; the next frame projects the whole scene. Text changed since
   * the last frame (typing) projects once measured instead of waiting again. `ahead`: measured
   * over earlier frames, the page projects now and owes that projection one
   * budget at most (what its layout moved). `none`: one budget holds all the
   * page's text, or this is no whole-scene projection. A page whose text is
   * merely remembered is `ahead`: its layout may move all of it.
   */
  private measureSceneTextAhead(
    graph: SceneGraphLike,
    dirty: DirtyFlags | undefined,
  ): 'wait' | 'ahead' | 'none' {
    if (!(
      this.version < 0 ||
      this.geometryDeferred ||
      dirty === undefined ||
      dirty.nodes.has(ALL_SENTINEL)
    )) {
      this.sceneTextAhead = null;
      return 'none';
    }
    const owed = this.sceneTextAhead;
    const continuing = owed !== null && owed.graph === graph;
    const changedSince = continuing && owed.version !== graph.getVersion();
    const ids =
      continuing && !changedSince ? owed.ids : measurableTextIds(graph);
    const { remaining, measuredBytes, fitsOneBudget } = this.premeasure(
      graph,
      ids,
    );
    // Text changed since is measured once and projected, or typing never ends the wait.
    if (
      remaining.length === 0 &&
      (measuredBytes === 0 || changedSince || (!continuing && fitsOneBudget))
    ) {
      this.sceneTextAhead = null;
      return continuing || !fitsOneBudget ? 'ahead' : 'none';
    }
    this.sceneTextAhead = {
      graph,
      version: graph.getVersion(),
      ids: remaining,
    };
    this.geometryDeferred = true;
    this.markOwedText(remaining[0] ?? ids[0]!);
    return 'wait';
  }

  /**
   * The text this frame measures ahead instead of projecting, or `null`: a
   * frame whose only geometry input is owed text (the deferred tail, and
   * text whose faces just arrived) over a scene unchanged since the last
   * projection. Anything else projects as it always did.
   */
  private textToMeasureAhead(
    graph: SceneGraphLike,
    frameDirty: DirtyFlags | undefined,
    owedTextIds: readonly string[],
  ): string[] | null {
    if (
      frameDirty === undefined ||
      frameDirty.editing ||
      this.geometryDeferred ||
      graph.getVersion() !== this.version
    )
      return null;
    const ids = new Set(owedTextIds);
    for (const id of frameDirty.nodes) {
      const touches = frameDirty.nodeTouches.get(id);
      if (
        touches?.size !== 1 ||
        !touches.has('text') ||
        (!this.deferredTextIds.has(id) && !frameDirty.fontOnlyNodes?.has(id))
      )
        return null;
      if (graph.getNode(id)) ids.add(id);
    }
    return ids.size === 0 ? null : [...ids].sort(compareCodeUnits);
  }

  /**
   * Bracket the fixpoint's stages on subsequent frames (or stop). The engine
   * mirrors its profiler-sink state here every frame.
   */
  setMeasureStages(measure: boolean): void {
    this.measureStages = measure;
  }

  /**
   * Run `drive` (a settle) measuring owed text with the whole-commit budget, so
   * a text-heavy page settles in a few frames rather than one 4 KiB budget each.
   */
  settleOwedText<T>(drive: () => T): T {
    const outer = this.settlingText;
    this.settlingText = true;
    try {
      return drive();
    } finally {
      this.settlingText = outer;
    }
  }

  /** Whether text quantities are still owed to later frames. */
  hasDeferredWork(): boolean {
    return this.deferredTextIds.size > 0 || this.sceneTextAhead !== null;
  }

  /** Whether text owed to later frames includes any of `ids`; none while view-only. */
  hasDeferredWorkFor(ids: ReadonlySet<string>): boolean {
    if (this.context.state.canProjectDerivedGeometry?.() === false)
      return false;
    for (const id of this.deferredTextIds) if (ids.has(id)) return true;
    return this.sceneTextAhead?.ids.some((id) => ids.has(id)) === true;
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

  /** A landing's page-root subtrees indexed ahead, in deadline-bounded steps. */
  private prepareDependencies(
    landingId: number,
    roots: readonly string[],
    deadline: number,
  ): boolean {
    const graph = this.graph;
    if (graph === null || graph !== this.context.state.getGraph()) return true;
    let entries = this.preparedDependencies.get(landingId);
    if (entries === undefined) {
      entries = new Map();
      // Only a page root is indexed on its own; a landing under a frame is
      // part of that frame's subtree and indexed with it.
      for (const root of roots)
        if (graph.getNode(root)?.parentId === null)
          entries.set(root, new PreparedDependencyRoot(root));
      this.preparedDependencies.set(landingId, entries);
    }
    let structure: GeometryReadView | null = null;
    for (const entry of entries.values()) {
      if (entry.done) continue;
      structure ??= graphGeometryRead(
        this.dependencyStructureGraph(graph, graph),
      );
      if (!entry.step(structure, deadline)) return false;
    }
    return true;
  }

  /** A revealed landing joins the index: no frame saw it arrive, and an unindexed removal projects the page. */
  private indexRevealed(rootIds: readonly string[]): void {
    const graph = this.graph;
    if (
      graph === null ||
      this.dependencyGraph === null ||
      this.geometryDeferred
    )
      return;
    const structure = visibleFlexRead(
      graphGeometryRead(this.dependencyStructureGraph(graph, graph)),
      this.hiddenFlexChildren(graph),
    );
    const roots = new Set<string>();
    for (const id of rootIds) {
      // Flex reveal marks the parent in this frame's dirtiness. The ordinary
      // systems pass indexes the arrival with that parent.
      if (flexFlowParent(graph, id) !== null) continue;
      const root = geometryRootOf(structure, id);
      if (root !== undefined) roots.add(root);
    }
    if (roots.size === 0) return;
    const forest =
      this.dependencyForest ??
      GeometryDependencyForest.adopt(this.dependencyGraph);
    if (forest === null) return;
    forest.replaceRoots(
      structure,
      roots,
      (rootId) => this.takePreparedDependencies(rootId, structure),
      new Set(rootIds),
    );
    this.dependencyForest = forest;
    this.dependencyGraph = forest.index;
  }

  /** Parents with incoming children withheld from the visible layout, by child id. */
  private hiddenFlexChildren(
    graph: SceneGraphLike,
  ): ReadonlyMap<string, ReadonlySet<string>> {
    const children = new Map<string, Set<string>>();
    for (const root of this.context.staging?.stagedRoots() ?? []) {
      const parent = flexFlowParent(graph, root);
      if (parent === null) continue;
      const hidden = children.get(parent) ?? new Set<string>();
      hidden.add(root);
      children.set(parent, hidden);
    }
    return children;
  }

  /** The subtree of `rootId` indexed ahead, when it still stands in `read`. */
  private takePreparedDependencies(
    rootId: string,
    read: GeometryReadView,
  ): PreparedDependencyRoot | undefined {
    for (const entries of this.preparedDependencies.values()) {
      const entry = entries.get(rootId);
      if (entry === undefined) continue;
      entries.delete(rootId);
      return entry.stands(read) ? entry : undefined;
    }
    return undefined;
  }

  private stepStaged(
    landingId: number,
    roots: readonly string[],
    members: ReadonlySet<string>,
    deadline: number,
  ): StagedGeometryStep {
    const graph = this.graph;
    if (
      graph === null ||
      graph !== this.context.state.getGraph() ||
      this.context.state.canProjectDerivedGeometry?.() === false
    )
      return 'fallback';
    let run = this.stagedRuns.get(landingId);
    if (run === undefined) {
      run = new StagedGeometryRun(
        this.stagedRunHost(graph),
        [...members],
        roots,
      );
      this.stagedRuns.set(landingId, run);
    }
    const status = run.step(deadline);
    if (status === 'fallback') this.stagedRuns.delete(landingId);
    return status;
  }

  private stagedRunHost(graph: SceneGraphLike): StagedRunHost {
    return {
      prepare: () => {
        const resolved = this.geometryReadGraph(
          graph,
          MAX_TEXT_MEASUREMENT_BYTES_PER_PASS,
        );
        return {
          read: graphGeometryRead(resolved),
          options: {
            maxTextMeasurementBytes: MAX_TEXT_MEASUREMENT_BYTES_PER_PASS,
            textMeasurementAdmission: (
              resolved as Partial<ResolvedInstanceGeometryGraph>
            ).textProjection?.admission,
            previousContainerSizes: this.previousContainerSizes,
            constraintBaselines: this.pendingConstraints.read(),
          },
          unproved: (id: string) => hasUnprovedInstanceGeometry(resolved, id),
        };
      },
      project: (read, options, pause) =>
        this.projection.projectSteps(read, options, undefined, pause),
      splitWrites: (node, patch, isPrivate) => {
        const owned: NonNullable<LocalSceneComponentPatch['transform']> = {};
        const unowned: NonNullable<LocalSceneComponentPatch['transform']> = {};
        collectGeometryTransformWrites(
          node,
          patch,
          { canPublish: (_id, field) => !isPrivate(field) },
          owned,
          unowned,
        );
        const fractional = isCurrentFlexFractionalTransform(patch);
        const resized = (transform: typeof owned) => {
          const written = withResizedGeometry(node, { transform });
          return fractional
            ? markCurrentFlexFractionalTransform(written)
            : written;
        };
        return {
          owned: Object.keys(owned).length > 0 ? resized(owned) : null,
          unowned: Object.keys(unowned).length > 0 ? resized(unowned) : null,
        };
      },
      owns: (ids, required, answers) =>
        this.inputLedger.ownsPending(ids, required, graph, answers),
      publish: (plan) => {
        // Only the landing's own subtree changes, and its echo is diverted:
        // unrecorded, the next systems frame (a pan) took it for an unknown
        // edit and projected the whole page, staged members included.
        const accounted = this.version === graph.getVersion();
        this.publishing = true;
        try {
          this.context.state.commitEphemeral(() =>
            writeGeometryPlan(graph, plan),
          );
        } finally {
          this.publishing = false;
        }
        if (accounted) this.version = graph.getVersion();
      },
      keepPrivate: (plan) => {
        this.background ??=
          this.context.localScene?.forOwner(this.backgroundOwner, {
            role: 'derived-background',
          }) ?? null;
        const next = this.privatePatches;
        // The landing is not on the wire yet: its slices read these.
        this.refeedingBackground = true;
        try {
          this.background?.batch(() => {
            for (const [id, patch] of plan) {
              next.set(id, patch);
              this.background!.replaceOverride(id, patch);
            }
          });
        } finally {
          this.refeedingBackground = false;
        }
        for (const id of plan.keys()) {
          const node = graph.getNode(id);
          if (node) this.privateSizing.set(id, privateSizingModes(node));
        }
      },
      adopt: (members, retained) => {
        // Their inputs are settled and their sizes are the ones to compare
        // the next edit against, as a projected frame would leave them.
        this.inputLedger.consume(
          [...members].filter((id) => !retained.has(id)),
        );
        readStillInstances(this.context.instanceTrees, () => {
          for (const id of members) {
            if (this.containerSizes)
              refreshContainerSize(this.containerSizes, graph, id);
            refreshContainerSize(this.previousContainerSizes, graph, id);
          }
        });
        this.fixedFreeTranslationEpoch.current = null;
      },
      getNode: (id) => graph.getNode(id),
    };
  }

  destroy(): void {
    this.stagedRuns.clear();
    this.unsubscribeDependencyPreparer?.();
    this.unsubscribeDependencyPreparer = null;
    this.unsubscribeRevealed?.();
    this.unsubscribeRevealed = null;
    this.unsubscribeSourceConsumers?.();
    this.unsubscribeSourceConsumers = null;
    this.settledPagesUnsubscribe?.();
    this.settledPagesUnsubscribe = null;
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
    this.graph = null;
    this.releaseRebindRead();
    this.cacheScope.dispose();
    this.diagnostics = [];
    this.deferredTextIds = new Set();
    this.sceneTextAhead = null;
    this.frameStats = ZERO_GEOMETRY_FRAME_STATS;
    this.measureStages = false;
    this.geometryDeferred = false;
  }

  private rebind(graph: SceneGraphLike, dirty?: DirtyFlags): void {
    this.stagedRuns.clear();
    this.preparedDependencies.clear();
    this.rememberSettledPage();
    this.hasTransientLayout = false;
    this.projectedTextResources = this.projection.getTextResourceVersion();
    this.restoredVersion = null;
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
    this.fixedFreeCensus.current = null;
    this.causalUnsubscribe =
      causal.subscribeAll?.(
        (ids, info) => {
          // Include derived writes and changes between frames, even if a
          // different reader drained its own dirty flags. Never read a
          // possibly in-flight Yjs row during publication.
          const census = this.fixedFreeCensus.current;
          if (census) {
            const version = graph.getVersion();
            if (version !== census.version + 1)
              this.fixedFreeCensus.current = null;
            else {
              for (const id of ids) census.changed.add(id);
              if (census.changed.size > census.capacity)
                this.fixedFreeCensus.current = null;
              else census.version = version;
            }
          }
          if (this.publishing || !info?.facts || !info.source) return;
          const permit =
            this.context.state.getGeometryPublicationPermit?.(info.source) ??
            null;
          this.retireReplacedPrivateFields(graph, info.facts);
          this.inputLedger.record(graph, info.facts, permit);
          this.pendingConstraints.receive(
            graph,
            info.facts,
            permit !== null,
            this.previousSizesWriter,
          );
        },
        { causal: true },
      ) ?? null;
    this.subscribeSourceConsumers(graph);
    this.fixedFreeTranslationEpoch.current = null;
    this.graph = graph;
    this.deferredTextIds = new Set();
    this.sceneTextAhead = null;
    this.dependencyGraph = null;
    this.dependencyForest = null;
    this.dependencyStructuralVersion = undefined;
    this.releaseRebindRead();
    const view = this.geometryReadGraph(
      graph,
      MAX_TEXT_MEASUREMENT_BYTES_PER_PASS,
    );
    this.initialRevision =
      SceneGraph.readNativeRevision(graph)?.version ?? null;
    this.containerSizes = this.captureContainerSizes(view, graph);
    const components = this.context.state.getComponentIndex?.();
    if (components !== undefined && isComponentIndexChangeSource(components)) {
      this.rebindRead.current = {
        graph,
        version: graph.getVersion(),
        pageId: this.context.state.getActivePageId?.(),
        components,
        textResourceVersion: this.projection.getTextResourceVersion(),
        view,
      };
      this.unsubscribeRebindComponents = components.subscribeComponentIndex(
        () => this.releaseRebindRead(),
      );
    }
    this.staleSizeIds.clear();
    this.syncPreviousSizes(null);
    this.constraintTokens.clear();
    this.version = -1;
    this.geometryDeferred = false;
    this.restoreSettledPage(graph, dirty);
  }

  /**
   * Keep the page being left when it is fully settled: no owed text, no
   * deferral, no diagnostic, every revision projected.
   */
  private rememberSettledPage(): void {
    const graph = this.graph;
    if (
      graph === null ||
      this.version !== graph.getVersion() ||
      this.hasTransientLayout ||
      this.sourceChangedConsumers.size > 0 ||
      this.projectedTextResources !==
        this.projection.getTextResourceVersion() ||
      this.geometryDeferred ||
      this.deferredTextIds.size > 0 ||
      this.diagnostics.length > 0 ||
      this.cacheScope.disposed
    )
      return;
    const components = this.context.state.getComponentIndex?.();
    if (components === undefined || !isComponentIndexChangeSource(components))
      return;
    if (this.settledPagesUnsubscribe === null)
      this.settledPagesUnsubscribe = components.subscribeComponentIndex(() =>
        this.settledPages.clear(),
      );
    this.settledPages.set(graph, {
      version: graph.getVersion(),
      components,
      fonts: getAllRegistered(),
      textResourceVersion: this.projectedTextResources,
      privatePatches: this.privatePatches.snapshot(),
      privateSizing: new Map(this.privateSizing),
    });
  }

  /**
   * Put back what {@link rememberSettledPage} kept for `graph`, if it still
   * holds. The restored overrides are this system's own derived-background
   * writes, handed to the frame's later consumers exactly as a projection's
   * outputs are: refed into `dirty` (a no-op on the whole-scene frame a page
   * switch is), never echoed back through the LocalScene listener; an echo
   * re-encoded every restored node in the frame after the bulk that already
   * carried it.
   */
  private restoreSettledPage(graph: SceneGraphLike, dirty?: DirtyFlags): void {
    const settled = this.settledPages.get(graph);
    if (settled === undefined) return;
    this.settledPages.delete(graph);
    if (
      settled.version !== graph.getVersion() ||
      settled.components !== this.context.state.getComponentIndex?.() ||
      settled.textResourceVersion !== this.projectedTextResources ||
      !sameFonts(settled.fonts, getAllRegistered())
    )
      return;
    this.background ??=
      this.context.localScene?.forOwner(this.backgroundOwner, {
        role: 'derived-background',
      }) ?? null;
    this.refeedingBackground = dirty !== undefined;
    try {
      this.background?.batch(() => {
        for (const [id, patch] of settled.privatePatches) {
          this.privatePatches.set(id, patch);
          this.background!.replaceOverride(id, patch);
        }
      });
    } finally {
      this.refeedingBackground = false;
    }
    this.refeed(dirty, settled.privatePatches);
    for (const [id, sizing] of settled.privateSizing)
      this.privateSizing.set(id, sizing);
    this.version = graph.getVersion();
    this.restoredVersion = this.version;
  }

  /** Re-derive, in the next frame, every active-page instance a source change reaches. */
  private subscribeSourceConsumers(graph: SceneGraphLike): void {
    this.unsubscribeSourceConsumers?.();
    this.unsubscribeSourceConsumers = null;
    this.sourceChangedConsumers.clear();
    const pageId = this.context.state.getActivePageId?.();
    const components = this.context.state.getComponentIndex?.();
    if (
      pageId === undefined ||
      components === undefined ||
      !isComponentIndexChangeSource(components)
    )
      return;
    this.unsubscribeSourceConsumers = components.subscribeComponentIndex(
      (change) => {
        if (this.cacheScope.disposed || repaintsOnlyFills(change)) return;
        const consumers = componentSourceConsumers(
          { pageId, graph, components },
          change,
        );
        if (consumers.size === 0) return;
        for (const id of consumers) {
          this.sourceChangedConsumers.add(id);
          this.context.dirtyTracker.markNode(id);
        }
        this.context.requestRender();
      },
    );
  }

  private releaseRebindRead(): void {
    this.unsubscribeRebindComponents?.();
    this.unsubscribeRebindComponents = null;
    this.rebindRead.current = null;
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
  /**
   * What the dependency forest indexes: the canonical graph with instance
   * roots as their effective roots. Resolving an occurrence lays it out, and
   * its layout moves only the root's box, never what an edge reads (children,
   * Flex direction and sizing, participation, text): the same edges as
   * `readGraph`, without laying out every instance under a touched root.
   */
  private dependencyStructureGraph(
    graph: SceneGraphLike,
    readGraph: SceneGraphLike,
  ): SceneGraphLike {
    const pageId = this.context.state.getActivePageId?.();
    const components = this.context.state.getComponentIndex?.();
    return pageId === undefined || components === undefined
      ? readGraph
      : effectiveInstanceRootGraph({ pageId, graph, components });
  }

  private geometryReadGraph(
    graph: SceneGraphLike,
    maxTextMeasurementBytes?: number,
  ): SceneGraphLike {
    return sceneGeometryReadGraph(
      this.context.state,
      graph,
      this.projection,
      this.instanceWorkLimit,
      maxTextMeasurementBytes,
      this.context.instanceTrees?.pass(),
    );
  }

  private captureContainerSizes(
    graph: SceneGraphLike,
    source?: SceneGraphLike,
  ): Map<string, GeometrySize> {
    const result = new Map<string, GeometrySize>();
    // The instance view changes only instance roots. Visit the native rows
    // directly and resolve those roots in the same order, with the same
    // admission ledger. Projected or incomplete sources keep the full read.
    const direct =
      source &&
      source !== graph &&
      SceneGraph.readNativeRevision(source)?.complete;
    readStillInstances(this.context.instanceTrees, () => {
      const nodes = direct ? source.getAllNodes() : graph.getAllNodes();
      for (const [id, raw] of nodes) {
        const node =
          direct && hasComponent(raw, 'instance') ? graph.getNode(id) : raw;
        const size = node && containerSize(node);
        if (size) result.set(id, size);
      }
    });
    return result;
  }

  /**
   * Container sizes now: the last update's, refreshed in place for `dirty`'s
   * nodes (no snapshot of the old sizes is read after this).
   */
  private currentContainerSizes(
    source: SceneGraphLike,
    graph: SceneGraphLike,
    dirty: DirtyFlags | undefined,
  ): Map<string, GeometrySize> {
    if (
      this.containerSizes === null ||
      dirty === undefined ||
      dirty.nodes.has(ALL_SENTINEL)
    )
      return this.captureContainerSizes(graph, source);
    const sizes = this.containerSizes;
    readStillInstances(this.context.instanceTrees, () => {
      for (const id of this.staleSizeIds)
        refreshContainerSize(sizes, graph, id);
      for (const id of dirty.nodes) refreshContainerSize(sizes, graph, id);
    });
    return sizes;
  }

  /**
   * Make `previousContainerSizes` equal `containerSizes` again: through the
   * ids either side changed (`refreshed` plus the rebases), or by copying
   * when the sizes were captured whole.
   */
  private syncPreviousSizes(refreshed: readonly string[] | null): void {
    const current = this.containerSizes!;
    if (refreshed === null || this.suspendedSizesGraph !== null) {
      this.previousContainerSizes = new Map(current);
    } else {
      const sync = (id: string) => {
        const size = current.get(id);
        if (size) this.previousContainerSizes.set(id, size);
        else this.previousContainerSizes.delete(id);
      };
      for (const id of refreshed) sync(id);
      for (const id of this.previousDiverged) sync(id);
    }
    this.previousDiverged.clear();
    this.suspendedSizesGraph = null;
  }

  /**
   * While derived geometry is suspended, the canonical sizes: refreshed for
   * `dirty`'s nodes over the last suspended frame's capture, else captured.
   */
  private captureSuspendedSizes(
    graph: SceneGraphLike,
    dirty: DirtyFlags | undefined,
  ): void {
    if (
      this.suspendedSizesGraph === graph &&
      dirty !== undefined &&
      !dirty.nodes.has(ALL_SENTINEL)
    ) {
      const sizes = this.previousContainerSizes;
      for (const id of dirty.nodes) refreshContainerSize(sizes, graph, id);
      for (const id of this.previousDiverged)
        refreshContainerSize(sizes, graph, id);
    } else this.previousContainerSizes = this.captureContainerSizes(graph);
    this.previousDiverged.clear();
    this.suspendedSizesGraph = graph;
  }

  /** Index the bound sizes as final, unless the scene moved since it was bound. */
  private tryIndexFixedOpening(
    graph: SceneGraphLike,
    revision: number,
  ): boolean {
    const native = SceneGraph.readNativeRevision(graph);
    if (
      native?.complete !== true ||
      native.version !== revision ||
      !this.isFixedFreeScene(graph, true)
    )
      return false;
    const index = buildGeometryDependencyIndex(graphGeometryRead(graph));
    const after = SceneGraph.readNativeRevision(graph);
    if (after?.complete !== true || after.version !== revision) return false;
    this.dependencyGraph = index;
    this.dependencyStructuralVersion = graph.getStructuralVersion?.();
    this.fixedFreeTranslationEpoch.current = after.nonPositionVersion;
    this.version = revision;
    return true;
  }

  private certifyFixedFreeScene(
    graph: SceneGraphLike,
    version: number,
  ): boolean {
    const census = this.fixedFreeCensus.current;
    if (census?.version === version) {
      for (const id of census.changed) {
        const node = graph.getNode(id);
        if (node && !this.isFixedFreeNode(node)) {
          this.fixedFreeCensus.current = null;
          return false;
        }
      }
      census.changed.clear();
      return true;
    }
    this.fixedFreeCensus.current = null;
    if (!this.isFixedFreeScene(graph)) return false;
    this.fixedFreeCensus.current = {
      version,
      changed: new Set(),
      capacity: graph.getNodeCount?.() ?? 0,
    };
    return true;
  }

  /** At opening even fixed-size text still needs its first measurement. */
  private isFixedFreeScene(graph: SceneGraphLike, opening = false): boolean {
    for (const node of graph.getAllNodes().values())
      if (
        (opening && node.components.text !== undefined) ||
        !this.isFixedFreeNode(node)
      )
        return false;
    return true;
  }

  /** No node whose geometry a fixed-free translation could leave stale. */
  private isFixedFreeNode(node: BaseNode): boolean {
    return (
      node.components.instance === undefined &&
      node.components.instanceOverrides === undefined &&
      node.components.children?.flexLayout === undefined &&
      !isAutoFittingContainer(node) &&
      (node.components.text === undefined ||
        node.components.text.autoResize === 'fixed')
    );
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

  private hasSettledFixedFreeContext(dirty: DirtyFlags | undefined): boolean {
    return (
      !dirty?.editing && !dirty?.viewport && this.hasSettledCanonicalContext()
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
    if (!dirty) return;
    for (const [id, patch] of patches) {
      dirty.siblingOrderOnlyNodes?.delete(id);
      dirty.fontOnlyNodes?.delete(id);
      if (dirty.nodes.has(ALL_SENTINEL)) continue;
      // A full update stays full: touches would narrow it to the patch's keys.
      const full = dirty.nodes.has(id) && !dirty.nodeTouches.has(id);
      dirty.nodes.add(id);
      if (!full) {
        let touched = dirty.nodeTouches.get(id);
        if (!touched) {
          touched = new Set<keyof NodeComponents>();
          dirty.nodeTouches.set(id, touched);
        }
        for (const key of Object.keys(patch) as (keyof NodeComponents)[])
          touched.add(key);
      }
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

export function projectEditGeometry(
  projection: SceneGeometryProjection,
  read: LayoutEditRead,
  sourcePatches: ReadonlyMap<string, LocalSceneComponentPatch>,
  invalidatedIds: readonly string[],
): GeometryProjectionResult {
  const source = patchedGeometryRead(
    graphGeometryRead(read.graph),
    sourcePatches,
  );
  const graph = projectedSceneGraph(read.graph, (id) => source.getNode(id));
  const resolved = resolvedInstanceGeometryGraph({
    ...read,
    graph,
    textProjection: projection.createInstanceTextLayoutProjection(),
  });
  const result = withInstanceTextDiagnostics(
    resolved,
    projection.project(graphGeometryRead(resolved), {
      invalidatedIds,
      textMeasurementAdmission: resolved.textProjection?.admission,
    }),
  );
  if (instanceResolutionRejection(resolved) !== undefined) {
    throw new EditGeometryRejectedError(
      'Instance geometry projection did not converge',
    );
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
      const derived = projectEditGeometry(
        this.geometry,
        latest,
        source.patches,
        source.affectedNodeIds,
      );
      if (blockingCommitDiagnostics(derived, { defersText: true }).length > 0) {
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
    const geometry = projectEditGeometry(
      this.geometry,
      latest,
      source.patches,
      source.affectedNodeIds,
    );
    // The commit's own writes invalidate this layout in SceneGeometrySystem,
    // which measures the text this pass could not admit on later frames.
    const blocking = blockingCommitDiagnostics(geometry, { defersText: true });
    if (blocking.length > 0) {
      throw new Error(
        `Scene geometry projection did not converge: ${blocking
          .map((diagnostic) => {
            const inputs = diagnostic.inputDiagnostics
              ?.map(({ code, path }) => `${code}@${path}`)
              .join('|');
            return inputs ? `${diagnostic.kind}(${inputs})` : diagnostic.kind;
          })
          .join(', ')}`,
      );
    }
    traceUnsettledLayout(geometry, 'commit');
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
