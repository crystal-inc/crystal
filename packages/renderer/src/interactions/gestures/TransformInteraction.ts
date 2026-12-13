import { withStagedRoots } from '../../core/arrivalStaging/snapExclusions';
import { withoutStaged } from '../../core/arrivalStaging/withoutStaged';
import { holdsStaged } from '../../core/arrivalStaging/holdsStaged';
import { drawnSceneRead } from '../helpers/drawnSceneRead';
import { LinearSegmentEndpointInteraction } from './LinearSegmentEndpointInteraction';
import type { CursorManager } from '../../systems/CursorManager';
import { canonicalTransformWriteFacts } from '../../systems/sceneGeometry/causalGeometry';
import { buildSelectionSummaryHitGeometry } from '../helpers/selectionHitGeometry';
import {
  resizeControlDistance,
  rotationControlScreenPoint,
} from '../helpers/chromeHitTest';
import {
  getParentWorldOffset,
  boundsFromPoints,
  resizeNodeGeometry,
  type NodeGeometryResize,
} from '@repo/engine/geometry';
import type { Point, HandlePosition } from '@repo/engine/geometry';
import {
  carrySubtrees,
  isSingleElementSelection,
  resolveScopes,
} from '@repo/engine/selection';
import {
  getSnapTargets,
  getObjectSnapThreshold,
  measureSnapWriteError,
  reconcileSnapGuides,
  type SnapLine,
  type SnapWriteError,
} from '@repo/engine/snapping';
import {
  componentFieldTarget,
  getParentingConfig,
  hasComponent,
  isAutoFittingContainer,
  normalizeTransformForWrite,
  type BaseNode,
  type TransformComponent,
} from '@repo/engine/nodes';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  autoLayoutFillExtent,
  clampLayoutChildSize,
  getNodeAutoLayout,
  hasAutoLayout,
  collectConstraintParticipants,
  isCurrentFlexFlowChild,
  manualResizeSizing,
  resolveFrameConstraints,
  textAutoResizeHugging,
  scaleFlexItemBounds,
  scaleFlexItemWrapBasis,
  scaleFlexLayoutLengths,
  type ConstraintParticipant,
  type ConstraintPatch,
  type FlexItemLayout,
  type FlexLayout,
} from '@repo/engine/layout';
import {
  FLEX_ITEM_BOUND_BINDING_TARGETS,
  FLEX_LAYOUT_LENGTH_BINDING_TARGETS,
  bindingTargetKey,
  clearValueSourceEntries,
} from '@repo/engine/tokens';
import {
  visitSceneHierarchy,
  nodeSceneTargets,
  type SceneGraphLike,
  type SceneChangeFact,
  type SceneTarget,
  type OwnedLocalScene,
} from '@repo/engine/scene';
import {
  createSetPropertyIntent,
  type EditIntent,
} from '@repo/engine/operations';
import { autoLayoutSizingIntents } from '../helpers/autoLayoutSizingIntents';
import { countedResolveSceneTarget } from '../helpers/countedResolveSceneTarget';
import type { SharedEngineContext } from '../../core/EnginePlugin';
import type { CanvasInteraction } from '../CanvasInteraction';
import { NodeLiveEditSession } from '../NodeLiveEditSession';
import {
  hitTestHandles,
  type SelectionHit,
  type SelectionHitGeometry,
} from '../helpers/chromeHitTest';
import { buildSelectionHitGeometry } from '../helpers/selectionHitGeometry';
import {
  ENDPOINT_CURSOR,
  resizeCursorForWorldBox,
  rotateCursorAngleForWorldBox,
  rotateCursorForWorldBox,
  rotateCursorValue,
} from '../cursors';
import type { SelectionScopeBox } from '../../rendering/helpers/selectionScopeBoxes';
import type { SnapGuideStore } from '../../render-core/chrome/SnapGuideStore';
import { measureDevWork, normalizeCanvasModifiers } from '@repo/shared';
import { isModifierKeyEvent } from '../../shortcuts/matching';
import { markConstraintSizesCommitted } from '../constraintCommitCoordinator';
import { resizeSelectionScopes } from './resizeSelectionScopes';
import { rotateSelectionScopes } from './rotateSelectionScopes';
import {
  SelectionRotationSession,
  type RotationCommitReceipt,
  type RotationCommitToken,
  type RotationScopePlacement,
} from '../SelectionRotationSession';
import {
  hoveredNodeId,
  projectSelectedTargets,
  resolvedInstanceRootTargets,
  selectedNodeIds,
} from '../../selection/projectSceneSelection';
import { effectiveSceneGraph } from '../../rendering/helpers/effectiveSceneGraph';
import { projectedSceneGraph } from '../../rendering/helpers/projectedSceneGraph';
import { DOUBLE_CLICK_THRESHOLD, SELECTION_HANDLE_SIZE } from '../../config';
import type { NodeComponentOverride } from '../../core/PresenceProvider';
import {
  SceneGeometryProjection,
  projectCommitGeometry,
  type CommitGeometryReuse,
  materializeSceneGeometry,
  type GeometrySize,
  type SceneGeometryPlan,
} from '../../systems/SceneGeometryProjection';
import { isCurrentFlexFractionalTransform } from '../../systems/sceneGeometry/types';

type TransformMode = 'resize' | 'scale' | 'rotate';

function semanticScaleFactor(
  original: TransformComponent,
  update: Partial<TransformComponent>,
): number | null {
  const candidates = [
    original.width !== 0 && update.width !== undefined
      ? update.width / original.width
      : null,
    original.height !== 0 && update.height !== undefined
      ? update.height / original.height
      : null,
  ];
  const factor = candidates.find(
    (candidate): candidate is number =>
      candidate !== null && Number.isFinite(candidate) && candidate > 0,
  );
  return factor !== undefined && factor !== 1 ? factor : null;
}

const FLEX_LAYOUT_SCALE_BINDING_KEYS =
  FLEX_LAYOUT_LENGTH_BINDING_TARGETS.map(bindingTargetKey);

const FLEX_ITEM_BOUND_SCALE_BINDING_KEYS =
  FLEX_ITEM_BOUND_BINDING_TARGETS.map(bindingTargetKey);

/** Nothing selected: no boxes, no handles, no scopes to index into. */
const EMPTY_HIT_GEOMETRY: SelectionHitGeometry = {
  outline: null,
  handles: [],
  corners: [],
  scopes: [],
};

/** One constraining frame's start-state, keyed by frame id in the reflow map. */
interface ConstraintFrameSnapshot {
  /** The frame's OLD inner size: the reflow basis (immutable, captured at start). */
  oldSize: { width: number; height: number };
  /**
   * What the frame reflows: its children, and through each group passing
   * constraints through, that group's children (committed boxes in the
   * frame's space + resolved constraints).
   */
  children: ConstraintParticipant[];
}

interface TransformState {
  /** The live-edit session owns presence previews and the single atomic commit. */
  gesture: NodeLiveEditSession;
  previewScene: OwnedLocalScene;
  /** Capture bound to the product document/page/graph active at pointer-down. */
  creationPropertyCapture: ((targets: readonly SceneTarget[]) => void) | null;
  mode: TransformMode;
  handle: HandlePosition | null;
  startWorldCursor: Point;
  /**
   * What was selected when the gesture began, minus anything the graph did not
   * have. It is the SAME set as the scopes' members, kept flat because the
   * questions it answers (which subtrees to snapshot for constraints, which
   * children a reflow must not touch, which nodes a snap may not use as targets)
   * are all membership questions and none of them cares which parent a node
   * sits under.
   */
  selectedIds: ReadonlySet<string>;
  /**
   * The selection split into per-parent scopes, measured ONCE at gesture start.
   * Every frame re-applies the gesture's matrix to this snapshot rather than to
   * the members it is in the middle of moving; see `Scope` for why re-reading
   * mid-drag would make the gesture chase its own output.
   *
   * A SCALE gesture's scopes also carry each member's subtree, which is the
   * whole of what makes a scale different from a resize besides coupling the
   * axes. Both go through the same matrix and the same composition.
   */
  scopeBoxes: readonly SelectionScopeBox[];
  /**
   * Stable per-scope placements captured by the selection-owned session. A
   * rotation is measured about the grabbed placement and Shift snaps that
   * scope's orientation (probe R3c), while every placement receives the same
   * delta about its own pivot.
   */
  rotationPlacements: readonly RotationScopePlacement[];
  /** Which placement supplied the handle that anchors cursor angle and snap. */
  rotationAnchorIndex: number;
  /** Cursor direction at grab time; the gesture's snapped delta turns it live. */
  rotationCursorStartAngle: number | null;
  /** The stable world pivot of the grabbed scope, absent for non-rotation modes. */
  rotatePivot: Point | null;
  /** Selection epoch captured at rotate pointerdown, absent for other modes. */
  rotationEpoch: number | null;
  /** Start geometry used to validate the eventual queued rotation commit. */
  rotationCommitToken: RotationCommitToken | null;
  /** Gesture-local reference; durable ownership remains in SelectionHandler. */
  rotationSession: SelectionRotationSession;
  /** Directly-instantiated tests get a one-gesture fallback, never a durable cache. */
  ownsRotationSession: boolean;
  startAngle: number;
  /**
   * Final updates map from the last pointermove: committed on pointerup.
   *
   * A full transform partial, not a box one: a resize composed in the scope
   * pipeline can shear a member (`skew`) or mirror it (`flipHorizontal`), and a
   * patch that dropped those two fields would render the parallelogram as a
   * rectangle and the reflection as nothing at all.
   */
  lastUpdates: Map<string, Partial<TransformComponent>>;
  /** Baked point/path geometry synchronized with the final transform size. */
  lastGeometryUpdates: Map<string, NodeGeometryResize>;
  /**
   * Constraint-reflow snapshot for a single constraining, non-auto-layout
   * container (frame/section) resize. Keyed by frame id: the root PLUS every
   * nested constraining frame, so `applyTransform` can cascade the live reflow.
   * Absent for every other gesture (group scale, multi-select, auto-layout,
   * rotate).
   */
  constraintFrames?: Map<string, ConstraintFrameSnapshot>;
  /** Final resolved child patches + frame sizes from the last pointermove. */
  lastConstraintPatches: Map<string, ConstraintPatch>;
  lastConstraintSizes: Map<string, { width: number; height: number }>;
  /** Ids the last frame previewed only because the layout reflow moved them. */
  reflowIds: ReadonlySet<string>;
  /** This gesture's dependency graph, kept between its previews. */
  geometryReuse: CommitGeometryReuse;
  /** Stable identity of a handle click that may begin a double-click. */
  sizingHandleClickKey: string | null;
  /** A lone auto-layout child's Fill extents, measured at resize start. */
  fillExtents: FillExtents | null;
}

/**
 * Walk a constraining frame subtree from `rootFrameId`, capturing each
 * constraining (frame/section), non-auto-layout frame's OLD inner size + the
 * participants its resize reflows (`collectConstraintParticipants`: its
 * children, and the children of any group passing constraints through, in the
 * frame's space). Keyed by frame id; the root plus every nested constraining
 * frame are recorded so the gesture can cascade the reflow into grandchildren.
 * A participant that is itself a constraining frame is recorded BOTH as its
 * frame's participant AND as its own map entry; an auto-layout frame or a leaf
 * is only a participant (no map entry: the cascade stops there). Data-driven:
 * reads `getParentingConfig`, never `node.type ===`.
 */
function captureConstraintFrames(
  graph: SceneGraphLike,
  rootFrameId: string,
): Map<string, ConstraintFrameSnapshot> {
  const frames = new Map<string, ConstraintFrameSnapshot>();

  visitSceneHierarchy([rootFrameId], (frameId) => {
    const node = graph.getNode(frameId);
    if (!node) return;
    const cfg = getParentingConfig(node);
    // Only a constraining, non-auto-layout container reflows children by
    // per-child constraints. A group (constrainsChildren === false) scales; an
    // auto-layout frame's children are owned by the auto-layout projection stage.
    if (!cfg.acceptsChildren || !cfg.constrainsChildren || hasAutoLayout(node))
      return;

    const children = collectConstraintParticipants(graph, frameId);
    frames.set(frameId, {
      oldSize: {
        width: node.components.transform.width,
        height: node.components.transform.height,
      },
      children,
    });
    return children.map((child) => child.id);
  });
  return frames;
}

function canonicalTransformPatch(
  graph: SceneGraphLike,
  id: string,
  partial: Partial<TransformComponent>,
): Partial<TransformComponent> | null {
  const node = graph.getNode(id);
  return node ? normalizeTransformForWrite(node.type, partial) : null;
}

function selectedSizeChangesGraph(
  graph: SceneGraphLike,
  selectedIds: ReadonlySet<string>,
  updates: ReadonlyMap<string, Partial<TransformComponent>>,
): boolean {
  for (const id of selectedIds) {
    const node = graph.getNode(id);
    const partial = updates.get(id);
    if (!node || !partial) continue;
    const canonical = canonicalTransformPatch(graph, id, partial);
    if (!canonical) continue;
    if (
      (canonical.width !== undefined &&
        canonical.width !== node.components.transform.width) ||
      (canonical.height !== undefined &&
        canonical.height !== node.components.transform.height)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * What a box gesture writes BESIDE the transform: the sizing it takes over, the
 * text resize mode it locks, and the lengths a semantic scale rescales. Shared
 * by the live reflow preview and the commit so the two cannot disagree.
 */
interface GestureOwnershipWrites {
  readonly children?: { flexLayout: FlexLayout };
  readonly layoutChild?: Partial<FlexItemLayout>;
  readonly text?: { autoResize: 'fixed' };
  /** Value sources the rescaled lengths replace. */
  readonly clearedBindingKeys: readonly string[];
}

/**
 * The space a lone auto-layout child can fill on each axis, measured once at
 * gesture start (engine `autoLayoutFillExtent`). A resize that lands on it
 * turns that axis to Fill; the drag snaps onto it within the object snap
 * threshold so the size is reachable by hand.
 */
interface FillExtents {
  readonly id: string;
  readonly horizontal: number | null;
  readonly vertical: number | null;
}

const SIZE_AXES = [
  ['width', 'horizontal'],
  ['height', 'vertical'],
] as const;

function captureFillExtents(
  graph: SceneGraphLike,
  id: string,
): FillExtents | null {
  const node = graph.getNode(id);
  const parent = node ? graph.getParent(id) : null;
  const layout = parent ? getNodeAutoLayout(parent) : null;
  if (!node || !parent || !layout) return null;
  const flow = graph.getChildren(parent.id).filter(isCurrentFlexFlowChild);
  const horizontal = autoLayoutFillExtent(
    parent,
    layout,
    node,
    flow,
    'horizontal',
  );
  const vertical = autoLayoutFillExtent(parent, layout, node, flow, 'vertical');
  return horizontal === null && vertical === null
    ? null
    : { id, horizontal, vertical };
}

/** Whether `size` is what writing `extent` would store, after the per-type
 * write precision (a rect rounds to whole pixels). */
function writtenSizeEquals(
  node: BaseNode,
  field: 'width' | 'height',
  extent: number,
  size: number,
): boolean {
  return (
    normalizeTransformForWrite(node.type, { [field]: extent })[field] ===
    normalizeTransformForWrite(node.type, { [field]: size })[field]
  );
}

/**
 * Snap a resized lone auto-layout child onto its Fill extent on each axis the
 * grabbed handle moves, keeping the anchored edge (or the centre, under Alt)
 * where it was. Only an upright, unsheared, unmirrored box: its size along the
 * parent's axes is then its own width / height. A coupled (Shift) resize is
 * left alone, since snapping one axis would break the aspect it holds.
 */
function snapToFillExtents(
  node: BaseNode,
  partial: Partial<TransformComponent>,
  extents: FillExtents,
  handle: HandlePosition,
  centered: boolean,
  threshold: number,
): Partial<TransformComponent> {
  const committed = node.components.transform;
  if (
    (partial.rotation ?? committed.rotation) !== 0 ||
    (partial.skew ?? committed.skew ?? 0) !== 0 ||
    (partial.flipHorizontal ?? committed.flipHorizontal ?? false)
  )
    return partial;
  const next = { ...partial };
  for (const [field, axis, position, lead, trail] of [
    ['width', 'horizontal', 'x', 'w', 'e'],
    ['height', 'vertical', 'y', 'n', 's'],
  ] as const) {
    const extent = extents[axis];
    const size = partial[field];
    if (
      extent === null ||
      size === undefined ||
      (!handle.includes(lead) && !handle.includes(trail)) ||
      Math.abs(size - extent) > threshold
    )
      continue;
    const growth = extent - size;
    const at = partial[position] ?? committed[position];
    next[field] = extent;
    if (centered) next[position] = at - growth / 2;
    else if (handle.includes(lead)) next[position] = at - growth;
  }
  return next;
}

function gestureOwnershipWrites(
  graph: SceneGraphLike,
  node: BaseNode,
  partial: Partial<TransformComponent>,
  mode: TransformMode,
  fillExtents: FillExtents | null,
): GestureOwnershipWrites {
  // Only a constraint-less container's (group's) box drag scales now.
  const scaleFactor =
    mode === 'scale'
      ? semanticScaleFactor(node.components.transform, partial)
      : null;
  let children: GestureOwnershipWrites['children'];
  let layoutChild: GestureOwnershipWrites['layoutChild'];
  const clearedBindingKeys: string[] = [];
  // A scope patch carries the full box, so ownership follows the axes it moved.
  const changed = (field: 'width' | 'height'): boolean =>
    partial[field] !== undefined &&
    partial[field] !== node.components.transform[field];

  const layout = getNodeAutoLayout(node);
  const item = node.components.layoutChild;
  if (scaleFactor !== null) {
    if (layout) {
      children = { flexLayout: scaleFlexLayoutLengths(layout, scaleFactor) };
      clearedBindingKeys.push(...FLEX_LAYOUT_SCALE_BINDING_KEYS);
    }
    if (item) {
      layoutChild = {
        bounds: scaleFlexItemBounds(item, scaleFactor),
        ...(item.wrapBasis === undefined
          ? {}
          : { wrapBasis: scaleFlexItemWrapBasis(item, scaleFactor) }),
      };
      clearedBindingKeys.push(...FLEX_ITEM_BOUND_SCALE_BINDING_KEYS);
    }
  } else if (mode === 'resize') {
    // A manual resize takes ownership of the axes it changed (engine
    // `manualResizeSizing`): a Hug container axis and a Fill child axis become
    // Fixed, or projection would size them straight back, unless the child
    // landed on exactly the space its parent offers, which makes it Fill.
    // Semantic Scale keeps the sizing modes and scales lengths instead.
    const parent = graph.getParent(node.id);
    const parentLayout = parent ? getNodeAutoLayout(parent) : null;
    const baseItem = item ?? (parentLayout ? DEFAULT_FLEX_ITEM_LAYOUT : null);
    const containerSizing = layout ? { ...layout.sizing } : null;
    const itemSizing = baseItem ? { ...baseItem.sizing } : null;
    for (const [field, axis] of SIZE_AXES) {
      if (!changed(field)) continue;
      const extent = fillExtents?.id === node.id ? fillExtents[axis] : null;
      const next = manualResizeSizing(
        node,
        parentLayout,
        axis,
        extent !== null &&
          writtenSizeEquals(node, field, extent, partial[field]!),
      );
      if (next.container && containerSizing)
        containerSizing[axis] = next.container;
      if (next.item && itemSizing) itemSizing[axis] = next.item;
    }
    if (
      layout &&
      containerSizing &&
      (containerSizing.horizontal !== layout.sizing.horizontal ||
        containerSizing.vertical !== layout.sizing.vertical)
    ) {
      children = { flexLayout: { ...layout, sizing: containerSizing } };
    }
    if (
      baseItem &&
      itemSizing &&
      (itemSizing.horizontal !== baseItem.sizing.horizontal ||
        itemSizing.vertical !== baseItem.sizing.vertical)
    ) {
      layoutChild = item
        ? { sizing: itemSizing }
        : { ...DEFAULT_FLEX_ITEM_LAYOUT, sizing: itemSizing };
    }
  }

  // Any manual dimension change on a text node locks autoResize to 'fixed'.
  const text =
    mode === 'resize' &&
    hasComponent(node, 'text') &&
    (changed('width') || changed('height')) &&
    node.components.text.autoResize !== 'fixed'
      ? { autoResize: 'fixed' as const }
      : undefined;

  return {
    ...(children && { children }),
    ...(layoutChild && { layoutChild }),
    ...(text && { text }),
    clearedBindingKeys,
  };
}

interface TransformModifiers {
  readonly shiftKey: boolean;
  readonly altKey: boolean;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
}

export class TransformInteraction implements CanvasInteraction {
  private state: TransformState | null = null;
  private readonly geometry: SceneGeometryProjection;
  private lastCompletedSizingHandleClick: { key: string; at: number } | null =
    null;
  private cursorSet = false;
  private lastWorldPoint: Point = { x: 0, y: 0 };
  private unsubKeyDown?: () => void;
  private unsubKeyUp?: () => void;
  private readonly endpointInteraction: LinearSegmentEndpointInteraction;
  get isActive(): boolean {
    return this.state !== null || this.endpointInteraction.isActive;
  }

  private readonly onKeyChange = (e: KeyboardEvent) => {
    // Shift/Alt drive the transform math, physical Control bypasses snapping
    // and the primary modifier ignores constraints: each must re-run
    // applyTransform so the preview and guides update on press AND release.
    // Keyed on the physical modifier KEY (press AND release) rather than the
    // held state: on a Shift/Alt keyUP the matching e.shiftKey/e.altKey flag is
    // already false, so a held-state check would miss the release and the
    // constraint would stick on. Recompute from the LAST pointer position so the
    // preview snaps without the pointer moving.
    if (!isModifierKeyEvent(e)) return;
    this.applyTransform(e);
  };

  private readonly context: SharedEngineContext;
  private readonly sharedRotationSession?: SelectionRotationSession;
  constructor(
    context: SharedEngineContext,
    sharedRotationSession?: SelectionRotationSession,
  ) {
    this.context = context;
    this.endpointInteraction = new LinearSegmentEndpointInteraction(context);
    this.geometry = new SceneGeometryProjection({
      getTextLayoutMetrics: context.getTextLayoutMetricsProvider,
    });
    this.sharedRotationSession = sharedRotationSession;
  }

  /**
   * Render-AGNOSTIC handle hit-test: build the selection's screen-space handle +
   * rotate-corner geometry from the engine context (the SAME effective transforms
   * the chrome pass draws) and pick the handle / rotate arc under the screen point.
   *
   * Geometry is sourced directly from scene and viewport state, keeping handle
   * hit-testing independent from renderer-owned draw state.
   */
  private hitTestSelectionHandles(
    screenX: number,
    screenY: number,
  ): { hit: SelectionHit; geometry: SelectionHitGeometry } {
    const selection = this.context.state.getSelection();
    const selectedIds = withoutStaged(
      selectedNodeIds(selection),
      this.context.staging,
    );
    const hoveredId = hoveredNodeId(selection);
    if (selectedIds.size === 0)
      return { hit: null, geometry: EMPTY_HIT_GEOMETRY };
    const graph = effectiveSceneGraph(
      this.context.state.getGraph(),
      this.context.localScene,
    );
    const projection = projectSelectedTargets(selection, {
      pageId: this.context.state.getActivePageId(),
      graph,
      components: this.context.state.getComponentIndex(),
    });
    const staging = this.context.staging;
    const geometry = buildSelectionHitGeometry({
      selectedIds,
      graph,
      presence: this.context.presence,
      worldTransformCache: this.context.worldTransformCache,
      viewport: this.context.state.getViewport(),
      editingNodeId: this.context.state.getEditingState().nodeId,
      hoveredId,
      targetContexts: holdsStaged(staging)
        ? projection.contexts.filter(
            ({ target }) =>
              !staging.isStaged(
                target.kind === 'node' ? target.nodeId : target.instanceId,
              ),
          )
        : projection.contexts,
      resolvedNodeTargets: resolvedInstanceRootTargets(
        projection.resolvedInstances,
      ),
    });
    // The geometry travels WITH the hit: it carries the scopes the boxes were
    // measured from, and `hit.scopeIndex` points into exactly that array.
    return { hit: hitTestHandles(screenX, screenY, geometry), geometry };
  }

  hitDistance(screenX: number, screenY: number): number | null {
    // Pointer arbitration shares the cursor's fixed-size current geometry.
    // Rebuild member geometry only when the summary owner cannot supply it.
    const summary = this.context.readSelectionWorldSummary?.();
    const geometry =
      summary === undefined
        ? this.hitTestSelectionHandles(screenX, screenY).geometry
        : summary === null
          ? EMPTY_HIT_GEOMETRY
          : buildSelectionSummaryHitGeometry(
              summary,
              this.context.state.getViewport(),
            );
    const hit = hitTestHandles(screenX, screenY, geometry);
    if (!hit) return null;
    if (hit.type === 'endpoint') {
      const p = geometry.segment!.points[hit.index];
      return Math.max(
        0,
        Math.hypot(screenX - p.x, screenY - p.y) - SELECTION_HANDLE_SIZE / 2,
      );
    }
    if (hit.type === 'handle') {
      const handle = geometry.handles.find(
        (item) =>
          item.position === hit.position && item.scopeIndex === hit.scopeIndex,
      )!;
      return resizeControlDistance(screenX, screenY, handle);
    }
    return Math.min(
      ...geometry.corners
        .filter((corner) => corner.scopeIndex === hit.scopeIndex)
        .map((corner) => {
          const point = rotationControlScreenPoint(corner);
          return Math.hypot(screenX - point.x, screenY - point.y);
        }),
    );
  }

  private getCursorManager() {
    return this.context.getPlugin<CursorManager>('cursorManager');
  }

  /**
   * A double-click on a selection handle sets the axes that handle resizes
   * (one for an edge, both for a corner) to Hug, or with Alt to Fill, as ONE
   * undoable edit. Hug is an auto-layout container's own sizing; on text it is
   * the auto-size mode (engine `textAutoResizeHugging`). Fill needs an
   * auto-layout parent whose flow can give it. Returns false when the node has
   * no Hug to return to, so the press starts an ordinary resize instead.
   */
  private commitHandleSizing(
    id: string,
    position: HandlePosition,
    fill: boolean,
  ): boolean {
    const axes = [
      ...(/[ew]/.test(position) ? (['horizontal'] as const) : []),
      ...(/[ns]/.test(position) ? (['vertical'] as const) : []),
    ];
    const read = drawnSceneRead(this.context);
    const graph = read.graph;
    const resolved = countedResolveSceneTarget({
      ...read,
      target: { kind: 'node', nodeId: id },
    });
    if (!resolved) return false;
    const node = resolved.node;
    const layout = getNodeAutoLayout(node);
    const text = hasComponent(node, 'text') ? node.components.text : null;
    // Alt+double-click always belongs to Fill, even where Fill is unavailable.
    if (!fill && !layout && !text) return false;
    if (
      [node, ...graph.getAncestors(id)].some(
        (n) =>
          n.components.appearance.locked || !n.components.appearance.visible,
      )
    )
      return true;
    const item = node.components.layoutChild;
    const parent = graph.getParent(id);
    const inFlow = !!parent && !!getNodeAutoLayout(parent);
    const intents: EditIntent[] = [];
    const add = (next: readonly EditIntent[] | null) => {
      if (next) intents.push(...next);
    };
    for (const axis of axes) {
      if (fill) {
        add(
          autoLayoutSizingIntents(read, resolved, {
            kind: 'child-sizing',
            axis,
            value: 'fill',
          }),
        );
        continue;
      }
      if (layout) {
        if (layout.sizing[axis] !== 'hug')
          add(
            autoLayoutSizingIntents(read, resolved, {
              kind: 'container-sizing',
              axis,
              value: 'hug',
            }),
          );
        // A child that hugs is its own frame hugging, as the W/H menu writes.
        if (inFlow && item && item.sizing[axis] !== 'hug')
          add(
            autoLayoutSizingIntents(read, resolved, {
              kind: 'child-sizing',
              axis,
              value: 'hug',
            }),
          );
      } else if (inFlow && item?.sizing[axis] === 'fill') {
        // Text content cannot size an axis its parent fills.
        add(
          autoLayoutSizingIntents(read, resolved, {
            kind: 'child-sizing',
            axis,
            value: 'fixed',
          }),
        );
      }
    }
    if (!fill && !layout && text) {
      const autoResize = textAutoResizeHugging(text.autoResize, axes);
      if (autoResize !== text.autoResize)
        intents.push(
          createSetPropertyIntent(
            resolved.target,
            componentFieldTarget('text', ['autoResize'] as const),
            autoResize,
          ),
        );
    }
    if (intents.length > 0)
      void this.context.state.commitEditIntents(
        fill ? 'Resize to Fill' : 'Resize to Hug',
        intents,
      );
    return true;
  }

  onPointerDown(
    e: PointerEvent,
    worldPoint: Point,
    canvasRect: DOMRect,
  ): boolean {
    if (this.isActive) return false;
    const selectedIds = withoutStaged(
      selectedNodeIds(this.context.state.getSelection()),
      this.context.staging,
    );
    if (selectedIds.size === 0) return false;

    const screenX = e.clientX - canvasRect.left;
    const screenY = e.clientY - canvasRect.top;
    const { hit, geometry } = this.hitTestSelectionHandles(screenX, screenY);
    if (!hit) return false;
    if (hit.type === 'endpoint') {
      const started = this.endpointInteraction.begin(
        hit.index,
        geometry.scopes[0]!.segment!,
        worldPoint,
      );
      if (started) {
        this.lastWorldPoint = worldPoint;
        this.listenForModifiers();
      }
      return started;
    }

    const graph = this.readTransformSource();
    const sizingHandleClickKey =
      hit.type === 'handle' && selectedIds.size === 1
        ? `${[...selectedIds][0]!}:${hit.position}`
        : null;
    const now = Date.now();
    const isRepeatedCompletedSizingHandleClick =
      sizingHandleClickKey !== null &&
      this.lastCompletedSizingHandleClick?.key === sizingHandleClickKey &&
      now - this.lastCompletedSizingHandleClick.at < DOUBLE_CLICK_THRESHOLD;
    // A completed click is consumed by the next press. Pointerup will arm a
    // fresh one when this press also completes without resizing.
    this.lastCompletedSizingHandleClick = null;

    // A double-click on a handle sets the axes it resizes to Hug (Alt: Fill).
    if (
      (e.detail >= 2 || isRepeatedCompletedSizingHandleClick) &&
      hit.type === 'handle' &&
      selectedIds.size === 1 &&
      this.commitHandleSizing([...selectedIds][0]!, hit.position, e.altKey)
    )
      return true;

    // The gesture's start snapshot, in each parent's own space. It comes from
    // the geometry the hit was taken against, so `hit.scopeIndex` indexes the
    // very array the boxes were measured from: resolving the scopes a second
    // time here would read the graph at a different instant and leave that index
    // only probably right.
    const resolved = geometry.scopes.map((entry) => entry.scope);
    // ONE start snapshot, and the scopes ARE it. A second one in world space
    // used to sit beside them, describing the same instant in a different
    // coordinate system so that the scale path and the snap rewrite could work
    // out there; both are gone, and with them the question of which of the two
    // any given consumer meant.
    const startSelectedIds = new Set(
      resolved.flatMap((scope) => scope.members.map((member) => member.id)),
    );
    const rotationSession =
      this.sharedRotationSession ?? new SelectionRotationSession();
    const ownsRotationSession = this.sharedRotationSession === undefined;
    if (ownsRotationSession) {
      rotationSession.observeSelection(
        this.context.state.getGraph(),
        selectedIds,
      );
    }
    let rotationPlacements: readonly RotationScopePlacement[] = [];
    let rotationAnchorIndex = -1;
    let rotationCursorStartAngle: number | null = null;
    let rotatePivot: Point | null = null;
    let rotationEpoch: number | null = null;
    let rotationCommitToken: RotationCommitToken | null = null;

    let mode: TransformMode;
    let handle: HandlePosition | null = null;
    let startAngle = 0;

    if (hit.type === 'rotate') {
      mode = 'rotate';
      const rotationStart = rotationSession.beginRotation(
        geometry.scopes,
        hit.scopeIndex,
      );
      if (!rotationStart) {
        if (ownsRotationSession) rotationSession.destroy();
        return false;
      }
      rotationPlacements = rotationStart.placements;
      rotationAnchorIndex = hit.scopeIndex;
      rotationCursorStartAngle = rotateCursorAngleForWorldBox(
        hit.position,
        geometry.scopes[hit.scopeIndex]!.box,
        this.context.state.getViewport(),
      );
      rotatePivot = rotationStart.anchorWorldPivot;
      rotationEpoch = rotationStart.epoch;
      rotationCommitToken = rotationStart.commitToken;
      startAngle = Math.atan2(
        worldPoint.y - rotatePivot.y,
        worldPoint.x - rotatePivot.x,
      );
    } else {
      mode = 'resize';
      // A single container whose resize means "scale the whole subtree" (a
      // group) SCALES its contents on a plain box-drag. Data-driven: reads the
      // flag, never `node.type ===`.
      if (mode === 'resize' && isSingleElementSelection(resolved)) {
        const only = graph.getNode(resolved[0]!.members[0]!.id);
        if (only && getParentingConfig(only).resizeScalesContents)
          mode = 'scale';
      }
      handle = hit.position;
    }

    // A SCALE CARRIES THE SUBTREE; a resize does not. That is one of the two
    // things separating the gestures (the other is coupling the axes) and
    // both are parameters of the same pipeline, which is why there is no second
    // geometry here to keep in step. Which members ride along is decided by the
    // engine's own `scalesDescendants` flag, so a section keeps its contents put
    // while a frame takes them with it.
    const carried =
      mode === 'scale' ? carrySubtrees(resolved, graph) : resolved;
    // Retain the exact chrome boxes hit-tested on pointerdown. A scale replaces
    // only a scope's carried members; it does not re-measure the grabbed box.
    const scopeBoxes =
      mode === 'scale'
        ? geometry.scopes.map((entry, index) => ({
            ...entry,
            scope: carried[index]!,
          }))
        : geometry.scopes;
    const scopes = scopeBoxes.map((entry) => entry.scope);

    // EVERY constraining (frame/section), non-auto-layout container in the
    // selection resizes its OWN box and reflows its children by their per-child
    // constraints. Snapshot each subtree at gesture start so `applyTransform`
    // previews that reflow LIVE in presence: the same pure resolver the geometry
    // projection runs post-commit, so preview == commit.
    //
    // NOT GATED ON THE SELECTION SIZE. Whether a child moves is decided by its
    // parent's size change and its own constraint; a frame that reflows when
    // dragged alone must reflow identically when something else happens to be
    // selected too. `captureConstraintFrames` is the eligibility test as well as
    // the capture (a group (`constrainsChildren: false`), an auto-layout frame
    // and a leaf all return nothing) so a selection of mixed kinds needs no
    // per-kind branch here.
    const constraintFrameEntries = new Map<string, ConstraintFrameSnapshot>();
    if (mode === 'resize') {
      for (const id of startSelectedIds) {
        for (const [frameId, snapshot] of captureConstraintFrames(graph, id)) {
          constraintFrameEntries.set(frameId, snapshot);
        }
      }
    }
    const constraintFrames =
      constraintFrameEntries.size > 0 ? constraintFrameEntries : undefined;

    // Presence covers the selection, any carried descendants, AND every captured
    // constraint child (a Set dedupes the frame case where the carried subtree
    // already lists them; a section (`scalesDescendants: false`) relies on
    // this union).
    const nodeIdSet = new Set<string>(startSelectedIds);
    for (const scope of scopes) {
      for (const member of scope.carried) nodeIdSet.add(member.id);
    }
    if (constraintFrames) {
      for (const snap of constraintFrames.values()) {
        for (const child of snap.children) {
          nodeIdSet.add(child.id);
          for (const content of child.contents ?? []) nodeIdSet.add(content.id);
        }
      }
    }
    const nodeIds = [...nodeIdSet];

    // The gesture's `kind` (resize / scale / rotate) is fixed for its life and
    // drives render-core's presence-modifier dispatch (resize/rotate → box,
    // scale → box, translate for drag), so it's set HERE from the active handle.
    // `overlay: 'presence'` forces the presence backend (transform overrides
    // carry WORLD coords the presence render path converts). `begin(nodeIds)`
    // seeds the in-flight presence frame so a handle-grab is observable before
    // the first pointermove (matching the old hand-rolled seed).
    const creationPropertyCapture =
      mode === 'rotate'
        ? null
        : (this.context.state.createCreationPropertyCapture?.() ?? null);
    const previewScene = this.context.localScene.forOwner(Symbol('transform'));
    const gesture = new NodeLiveEditSession({
      presence: this.context.presence,
      state: this.context.state,
      localScene: previewScene,
      overlay: 'presence',
      kind: mode,
    });
    gesture.begin(nodeIds);

    this.state = {
      gesture,
      previewScene,
      creationPropertyCapture,
      mode,
      handle,
      startWorldCursor: worldPoint,
      selectedIds: startSelectedIds,
      scopeBoxes,
      rotationPlacements,
      rotationAnchorIndex,
      rotationCursorStartAngle,
      rotatePivot,
      rotationEpoch,
      rotationCommitToken,
      rotationSession,
      ownsRotationSession,
      startAngle,
      lastUpdates: new Map(),
      lastGeometryUpdates: new Map(),
      constraintFrames,
      lastConstraintPatches: new Map(),
      lastConstraintSizes: new Map(),
      reflowIds: new Set(),
      geometryReuse: { key: '' },
      sizingHandleClickKey,
      fillExtents:
        mode === 'resize' && startSelectedIds.size === 1
          ? captureFillExtents(graph, [...startSelectedIds][0]!)
          : null,
    };
    this.lastWorldPoint = worldPoint;
    if (rotationCursorStartAngle !== null) {
      this.getCursorManager()?.setTemporary(
        rotateCursorValue(rotationCursorStartAngle),
      );
      this.cursorSet = true;
    } else if (handle !== null) {
      this.getCursorManager()?.setTemporary(
        resizeCursorForWorldBox(
          handle,
          geometry.scopes[hit.scopeIndex]!.box,
          this.context.state.getViewport(),
        ),
      );
      this.cursorSet = true;
    }
    this.listenForModifiers();
    return true;
  }

  onPointerMove(
    e: PointerEvent,
    worldPoint: Point,
    _canvasRect: DOMRect,
  ): void {
    if (!this.isActive) return;
    this.lastWorldPoint = worldPoint;
    this.applyTransform(e);
  }

  /** The modifiers of the last sample, so a refresh repeats it exactly. */
  private lastModifiers: TransformModifiers | null = null;

  /**
   * Handed to the snap guide store with each guide: when what a guide was
   * measured from moves under a still pointer (a collaborator's edit, a
   * reflow), the resize samples again, so the snapped size and its guides stay
   * one decision instead of the guide being dropped.
   */
  private readonly refreshSnap = (): void => {
    if (this.isActive && this.lastModifiers)
      this.applyTransform(this.lastModifiers);
  };

  private applyTransform(e: TransformModifiers): void {
    this.lastModifiers = {
      shiftKey: e.shiftKey,
      altKey: e.altKey,
      metaKey: e.metaKey,
      ctrlKey: e.ctrlKey,
    };
    if (this.endpointInteraction.isActive) {
      this.endpointInteraction.move(this.lastWorldPoint, e.shiftKey);
      if (!this.endpointInteraction.isActive) this.removeKeyListeners();
      return;
    }
    if (!this.state) return;

    const {
      mode,
      handle,
      startWorldCursor,
      selectedIds,
      scopeBoxes,
      rotationPlacements,
      rotationAnchorIndex,
      rotationCursorStartAngle,
      rotatePivot,
      startAngle,
    } = this.state;
    const worldPoint = this.lastWorldPoint;
    const shift = e.shiftKey;
    const alt = e.altKey;
    const modifiers = normalizeCanvasModifiers(e);
    // Physical Control skips snapping, as in a move; Cmd (Ctrl elsewhere)
    // resizes a frame without reflowing its children by their constraints.
    const snapBypass = modifiers.snapBypass;
    const ignoreConstraints = modifiers.primary;

    const delta: Point = {
      x: worldPoint.x - startWorldCursor.x,
      y: worldPoint.y - startWorldCursor.y,
    };

    const graph = this.readTransformSource();
    let updates: Map<string, Partial<TransformComponent>>;
    let snapFeedback: SnapLine[] = [];

    if ((mode === 'resize' || mode === 'scale') && handle) {
      // Snapping is a correction composed onto the gesture's matrix. Under Shift
      // it stays proportional; the Control bypass and a scale skip it.
      const snapping = mode === 'resize' && !snapBypass;
      const result = measureDevWork('transform.resize-scopes', () =>
        resizeSelectionScopes(
          scopeBoxes,
          handle,
          delta,
          { shift, alt, scale: mode === 'scale' },
          snapping
            ? {
                targets: getSnapTargets(
                  graph,
                  [...selectedIds],
                  withStagedRoots(this.context, [...selectedIds]),
                ),
                threshold: getObjectSnapThreshold(
                  this.context.state.getViewport(),
                ),
              }
            : null,
        ),
      );
      updates = result.updates;
      snapFeedback = result.guides;
    } else if (
      mode === 'rotate' &&
      rotatePivot !== null &&
      rotationAnchorIndex >= 0
    ) {
      const anchorPlacement = rotationPlacements[rotationAnchorIndex];
      if (!anchorPlacement) return;
      const rotation = rotateSelectionScopes(
        rotationPlacements,
        anchorPlacement.scope,
        rotatePivot,
        startAngle,
        worldPoint,
        shift,
      );
      updates = rotation.updates;
      if (rotationCursorStartAngle !== null) {
        this.getCursorManager()?.setTemporary(
          rotateCursorValue(
            rotationCursorStartAngle + (rotation.deltaDeg * Math.PI) / 180,
          ),
        );
        this.cursorSet = true;
      }
    } else {
      return;
    }

    // Normalize through the engine-owned per-type write policy so the preview
    // and the persisted transform use the same precision.
    const normalizedUpdates = new Map<string, Partial<TransformComponent>>();
    // The same boxes before the whole-pixel write: a snap guide may be short
    // by what that write moved an edge, and by nothing else.
    const exactUpdates = new Map<string, Partial<TransformComponent>>();
    const fillExtents = this.state.fillExtents;
    for (const [id, update] of updates) {
      const node = graph.getNode(id);
      // A lone auto-layout child snaps onto the size that fills its parent.
      const partial =
        node &&
        handle &&
        mode === 'resize' &&
        !snapBypass &&
        !shift &&
        fillExtents?.id === id
          ? snapToFillExtents(
              node,
              update,
              fillExtents,
              handle,
              alt,
              getObjectSnapThreshold(this.context.state.getViewport()),
            )
          : update;
      const bounded =
        node && mode === 'resize'
          ? {
              ...partial,
              ...(partial.width !== undefined && {
                width: clampLayoutChildSize(
                  node.components.layoutChild,
                  'width',
                  partial.width,
                ),
              }),
              ...(partial.height !== undefined && {
                height: clampLayoutChildSize(
                  node.components.layoutChild,
                  'height',
                  partial.height,
                ),
              }),
            }
          : partial;
      exactUpdates.set(id, bounded);
      normalizedUpdates.set(
        id,
        node ? normalizeTransformForWrite(node.type, bounded) : bounded,
      );
    }
    this.state.lastUpdates = normalizedUpdates;

    // --- Frame constraint reflow ---
    // Resolve each constraining frame's children against its LIVE override size,
    // cascading into nested constraining frames. The LOCAL patches are kept
    // apart from `lastUpdates` because the two sets are written differently
    // (these carry no world coordinates to convert) but both land in the SAME
    // atomic on release (see onPointerUp), so a gesture stays one undo item.
    // `SceneGeometrySystem` runs the same resolver on the same inputs after the
    // commit, and `markConstraintSizesCommitted` advances its baseline so it
    // agrees rather than reflowing them again.
    //
    // ONE CASCADE PER SELECTED CONTAINER, off ITS OWN new size. A frame does not
    // reflow differently for being dragged next to something else, so the number
    // of selected nodes decides nothing here.
    const constraintPatches = new Map<string, ConstraintPatch>();
    const constraintSizes = new Map<
      string,
      { width: number; height: number }
    >();
    // Children previously reflowed this gesture go back to their committed box.
    const constraintResetIds = new Set<string>();
    if (this.state.constraintFrames && ignoreConstraints) {
      for (const rootId of selectedIds) {
        const rootUpdate = normalizedUpdates.get(rootId);
        const rootSnap = this.state.constraintFrames.get(rootId);
        if (!rootUpdate || !rootSnap) continue;
        constraintSizes.set(rootId, {
          width: rootUpdate.width ?? rootSnap.oldSize.width,
          height: rootUpdate.height ?? rootSnap.oldSize.height,
        });
        for (const child of rootSnap.children) {
          if (!selectedIds.has(child.id)) constraintResetIds.add(child.id);
          for (const content of child.contents ?? [])
            if (!selectedIds.has(content.id))
              constraintResetIds.add(content.id);
        }
      }
    } else if (this.state.constraintFrames) {
      const frames = this.state.constraintFrames;
      type Resize = {
        frameId: string;
        newSize: { width: number; height: number };
      };
      const resizedChildren = ({
        frameId,
        newSize,
      }: Resize): Resize[] | void => {
        const snap = frames.get(frameId);
        if (!snap) return;
        constraintSizes.set(frameId, newSize);
        const patches = resolveFrameConstraints(
          snap.oldSize,
          newSize,
          snap.children,
        );
        const children: Resize[] = [];
        for (const [childId, patch] of patches) {
          // A child the gesture is ALSO transforming owns its own box: it has a
          // scope patch of its own, and letting an ancestor's reflow land on it
          // too would apply two answers to one node; the reflow's, because it
          // is written last.
          if (selectedIds.has(childId)) continue;
          constraintPatches.set(childId, patch);
          // A nested constraining frame whose SIZE changed reflows its own
          // children off its new box (mirrors the constraint projection stage).
          const childSnap = frames.get(childId);
          if (
            childSnap &&
            (patch.width !== undefined || patch.height !== undefined)
          ) {
            children.push({
              frameId: childId,
              newSize: {
                width: patch.width ?? childSnap.oldSize.width,
                height: patch.height ?? childSnap.oldSize.height,
              },
            });
          }
        }
        return children;
      };
      for (const rootId of selectedIds) {
        const rootUpdate = normalizedUpdates.get(rootId);
        const rootSnap = frames.get(rootId);
        if (!rootUpdate || !rootSnap) continue;
        visitSceneHierarchy(
          [
            {
              frameId: rootId,
              newSize: {
                width: rootUpdate.width ?? rootSnap.oldSize.width,
                height: rootUpdate.height ?? rootSnap.oldSize.height,
              },
            },
          ],
          resizedChildren,
        );
      }
    }
    this.state.lastConstraintPatches = constraintPatches;
    this.state.lastConstraintSizes = constraintSizes;

    // Presence source = every transformed node's own box + any carried
    // descendants (both already normalized, from `normalizedUpdates`) PLUS the
    // constraint child patches. Child patches are LOCAL partials for ids the
    // gesture is not itself transforming, the cascade skips those, so the
    // world-lift below handles them identically to a carried descendant. Constraint children are tracked separately
    // (`constraintChildIds`) because their patches arrive RAW: they still need
    // the engine's write-time precision policy applied so preview equals commit
    // (see the override loop).
    const presenceSource = new Map<string, Partial<TransformComponent>>(
      normalizedUpdates,
    );
    const constraintChildIds = new Set<string>();
    for (const [id, patch] of constraintPatches) {
      if (!presenceSource.has(id)) {
        presenceSource.set(id, patch);
        constraintChildIds.add(id);
      }
    }
    for (const id of constraintResetIds) {
      if (!presenceSource.has(id)) presenceSource.set(id, {});
    }

    // --- Layout reflow ---
    // Preview what `SceneGeometrySystem` writes after the commit; a derived box
    // supersedes the gesture patch here as it does in the document.
    const ownership = new Map<string, NodeComponentOverride>();
    for (const [id, partial] of mode === 'rotate' ? [] : normalizedUpdates) {
      const node = graph.getNode(id);
      if (!node) continue;
      const { clearedBindingKeys: _cleared, ...writes } =
        gestureOwnershipWrites(
          graph,
          node,
          partial,
          mode,
          this.state.fillExtents,
        );
      if (Object.keys(writes).length)
        ownership.set(id, {
          ...(writes.children && {
            children: { ...node.components.children!, ...writes.children },
          }),
          ...(writes.layoutChild && {
            layoutChild: {
              ...(node.components.layoutChild ?? DEFAULT_FLEX_ITEM_LAYOUT),
              ...writes.layoutChild,
            },
          }),
          ...(writes.text && {
            text: { ...node.components.text!, ...writes.text },
          }),
        });
    }
    const reflow = measureDevWork('transform.project-layout', () =>
      this.projectLayoutReflow(
        graph,
        mode,
        normalizedUpdates,
        constraintPatches,
        constraintSizes,
        ownership,
      ),
    );
    const previewIds = new Set<string>(presenceSource.keys());
    const reflowIds = new Set<string>();
    for (const id of reflow?.keys() ?? []) {
      if (!previewIds.has(id)) reflowIds.add(id);
      previewIds.add(id);
    }
    // A node the reflow no longer moves is reset to its committed box.
    for (const id of this.state.reflowIds) previewIds.add(id);
    this.state.reflowIds = reflowIds;

    const geometryUpdates = new Map<string, NodeGeometryResize>();
    this.state.lastGeometryUpdates = geometryUpdates;

    // Write presence overrides. A transform override carries the FULL transform
    // component (replace-semantics: see NodeComponentOverride). For these box
    // gestures x/y are a reversible transport slot: target LOCAL + the committed
    // parent offset. Rotation carries the established world/local delta; size,
    // skew and reflection stay local. A reader subtracts the SAME offset and
    // wraps the rotation delta to recover exactly what pointerup writes.
    //
    // The base must therefore be committed LOCAL + offset, never committedWorld.
    // This matters for a `stretch` constraint child whose patch carries only
    // `width`: under a rotated/skewed ancestor, committedWorld.x/y are not the
    // child's local x/y plus the transport offset.
    // EVERY partial is parent-LOCAL (a selected member, a carried descendant
    // and a constraint child alike) so each one lifts by its own parent's world
    // offset. That was not always so: the scale path used to measure its result
    // in world space and needed a per-id exception here and a conversion back on
    // commit, both of which are gone now that a scale composes its matrix in the
    // scope's parent space like everything else.
    //
    // The offset is TRANSPORT metadata, not world placement. Live consumers
    // decode back to local and apply the complete parent affine; the commit keeps
    // writing the original parent-local patch without conversion.
    const gesture = this.state.gesture;
    const feedbackPoints: Point[] = [];
    let writeError: SnapWriteError = { x: 0, y: 0 };
    const overrides = new Map<string, NodeComponentOverride>();
    for (const id of previewIds) {
      const node = graph.getNode(id);
      if (!node) continue;

      // Constraint children and reflowed boxes commit through the precision
      // policy (flex fractions excepted); normalize them so preview == commit.
      const derived = reflow?.get(id);
      const rawPartial: Partial<TransformComponent> =
        derived?.transform ?? presenceSource.get(id) ?? {};
      const partial =
        derived?.transform !== undefined
          ? isCurrentFlexFractionalTransform(derived)
            ? rawPartial
            : normalizeTransformForWrite(node.type, rawPartial)
          : constraintChildIds.has(id)
            ? normalizeTransformForWrite(node.type, rawPartial)
            : rawPartial;

      const geometry = resizeNodeGeometry(node, partial);
      if (geometry) geometryUpdates.set(id, geometry);

      const canonicalGraph = this.context.state.getGraph();
      const canonicalNode = canonicalGraph.getNode(id) ?? node;
      const offset = getParentWorldOffset(
        canonicalGraph,
        canonicalNode.parentId,
      );

      // Base: committed LOCAL fields, with x/y lifted only into their reversible
      // transport slots and rotation lifted into its world-delta slot.
      const committed = node.components.transform;
      const world = this.context.worldTransformCache.get(canonicalGraph, id);
      const transform: TransformComponent = {
        ...committed,
        x: committed.x + offset.x,
        y: committed.y + offset.y,
        rotation:
          world.rotation -
          canonicalNode.components.transform.rotation +
          committed.rotation,
      };
      if (partial.x !== undefined) transform.x = partial.x + offset.x;
      if (partial.y !== undefined) transform.y = partial.y + offset.y;
      if (partial.width !== undefined) transform.width = partial.width;
      if (partial.height !== undefined) transform.height = partial.height;
      if (partial.rotation !== undefined) {
        // This hybrid slot holds a WORLD-facing angle while the partial carries
        // the node's OWN angle. Preserve the established committed world/local
        // delta as transport metadata for the preview; it is not a second affine
        // composition formula (`getWorldTransform` composes the real matrices).
        transform.rotation =
          world.rotation -
          canonicalNode.components.transform.rotation +
          partial.rotation;
      }
      // A stretched selection turns a member sitting at an angle into a
      // parallelogram and a drag past the anchor mirrors it. Both are fields of
      // the transform, so a preview that dropped them would show a rectangle
      // that squares up on release and a reflection that only appears then.
      if (partial.skew !== undefined) transform.skew = partial.skew;
      if (partial.flipHorizontal !== undefined) {
        transform.flipHorizontal = partial.flipHorizontal;
      }

      if (selectedIds.has(id)) {
        feedbackPoints.push(
          { x: transform.x, y: transform.y },
          {
            x: transform.x + transform.width,
            y: transform.y + transform.height,
          },
        );
        const exact = exactUpdates.get(id);
        if (exact) {
          writeError = measureSnapWriteError(
            {
              x: (exact.x ?? committed.x) + offset.x,
              y: (exact.y ?? committed.y) + offset.y,
              width: exact.width ?? committed.width,
              height: exact.height ?? committed.height,
            },
            transform,
            writeError,
          );
        }
      }

      // Preview on the presence overlay (the gesture's `kind` stamps the frame).
      // The committed graph is NEVER touched mid-drag. Constraint children ride
      // presence alongside the transformed nodes and are committed with them, in
      // the same atomic (see onPointerUp); `markConstraintSizesCommitted` then
      // advances SceneGeometrySystem's baseline so its next poll does not reflow
      // them a second time.
      overrides.set(id, {
        ...ownership.get(id),
        transform,
        ...geometryUpdates.get(id),
      });
    }
    // A pointer sample replaces the complete frame: components no longer
    // overridden (including a contour back at its baseline) must disappear.
    gesture.previewPresenceFrame({
      nodeIds: [...overrides.keys()],
      overrides,
      transformSpace: 'world',
      semanticOverrides: ownership,
    });
    const store = this.context.getPlugin<SnapGuideStore>('snap');
    const guides = feedbackPoints.length
      ? reconcileSnapGuides(
          boundsFromPoints(feedbackPoints),
          snapFeedback,
          writeError,
        )
      : [];
    if (guides.length) store?.setGuides(guides, { refresh: this.refreshSnap });
    else store?.clearGuides();
  }

  /** Other owners remain visible, but a sample must never read its own semantic result. */
  private readTransformSource(): SceneGraphLike {
    const { localScene, state } = this.context;
    const graph = effectiveSceneGraph(state.getGraph(), localScene);
    const preview = this.state?.previewScene;
    if (!preview || preview.isEmpty()) return graph;
    // One immutable source view per sample; memoization ends with that view.
    const nodes = new Map<string, BaseNode | undefined>();
    return projectedSceneGraph(graph, (id) => {
      if (nodes.has(id)) return nodes.get(id);
      const node = localScene.getEffectiveNodeExcluding(id, preview.owner);
      const parentId = localScene.getEffectiveParent(id);
      const source =
        !node || parentId === undefined || parentId === node.parentId
          ? node
          : { ...node, parentId };
      nodes.set(id, source);
      return source;
    });
  }

  /**
   * The commit's writes run through the system's projection. Per pointermove:
   * one fixpoint over the patched subtrees + ancestors, within their top-level trees.
   */
  private projectLayoutReflow(
    graph: SceneGraphLike,
    mode: TransformMode,
    updates: ReadonlyMap<string, Partial<TransformComponent>>,
    constraintPatches: ReadonlyMap<string, ConstraintPatch>,
    constraintSizes: ReadonlyMap<string, GeometrySize>,
    ownership: ReadonlyMap<string, NodeComponentOverride>,
  ): SceneGeometryPlan | null {
    // Rotation changes the space reserved by its parent, not its own children's
    // local layout. Free/root rotations need no layout walk, even at large selections.
    if (mode === 'rotate') {
      let affectsLayout = false;
      for (const id of updates.keys()) {
        const parent = graph.getParent(id);
        if (
          parent &&
          (hasAutoLayout(parent) || isAutoFittingContainer(parent))
        ) {
          affectsLayout = true;
          break;
        }
      }
      if (!affectsLayout) return null;
    }
    const source = new Map<string, NodeComponentOverride>();
    // The system reflows constraint children from the pre-commit size, unless
    // the commit already wrote that reflow.
    const previousSizes = new Map<string, GeometrySize>();
    const add = (
      node: BaseNode,
      partial: Partial<TransformComponent>,
      writes: NodeComponentOverride = {},
    ): void => {
      const committed = node.components.transform;
      // Partial components; geometry reads merge them like `updateComponent`.
      source.set(node.id, {
        ...writes,
        transform: { ...committed, ...partial },
      });
      if (getParentingConfig(node).acceptsChildren) {
        previousSizes.set(
          node.id,
          constraintSizes.get(node.id) ?? {
            width: committed.width,
            height: committed.height,
          },
        );
      }
    };
    for (const [id, partial] of updates) {
      const node = graph.getNode(id);
      if (!node) continue;
      add(node, partial, ownership.get(id));
    }
    for (const [id, patch] of constraintPatches) {
      const node = graph.getNode(id);
      if (!node || updates.has(id)) continue;
      add(node, normalizeTransformForWrite(node.type, patch));
    }
    // The gesture previews over one structure: the dependency graph of what
    // it resizes is built once and kept until that structure moves.
    const reuse = this.state?.geometryReuse;
    if (reuse) {
      const committed = this.context.state.getGraph();
      reuse.key = `${committed.getStructuralVersion?.() ?? committed.getVersion()}:${this.context.localScene.getRevision()}`;
    }
    return projectCommitGeometry(
      this.geometry,
      this.context.state,
      source,
      previousSizes,
      graph,
      reuse,
    );
  }

  async onPointerUp(e: PointerEvent): Promise<void> {
    if (this.endpointInteraction.isActive) {
      try {
        await this.endpointInteraction.finish(e.type === 'pointercancel');
      } finally {
        this.removeKeyListeners();
      }
      return;
    }
    const terminalState = this.state;
    if (!terminalState) {
      this.cleanupListeners();
      return;
    }

    // Pointer cancel: discard gesture, no commit.
    if (e.type === 'pointercancel') {
      terminalState.gesture.cancel();
      this.cleanupState(terminalState);
      return;
    }

    const {
      gesture,
      mode,
      lastUpdates,
      lastGeometryUpdates,
      lastConstraintPatches,
      lastConstraintSizes,
      selectedIds,
      rotationEpoch,
      rotationCommitToken,
      rotationSession,
      creationPropertyCapture,
      sizingHandleClickKey,
      fillExtents,
    } = terminalState;
    const label =
      mode === 'resize' ? 'Resize' : mode === 'rotate' ? 'Rotate' : 'Scale';

    // Wrap commit + cleanup in try/finally: a thrown AtomicError from a failing
    // atomic must not leave a stuck preview overlay or a handler that thinks the
    // gesture is still active. `gesture.cancel()` in the finally clears the
    // overlay whether the commit landed, threw, or was a no-op (no preview →
    // bare handle-click, no undo entry).
    let rotationCommitReceipt: RotationCommitReceipt | null = null;
    const committedConstraintSizes = new Map(lastConstraintSizes);
    try {
      const committedGraph = this.context.state.getGraph();
      const baselineGraph = this.readTransformSource();
      const completedSizingHandleClick =
        mode === 'resize' &&
        sizingHandleClickKey !== null &&
        !selectedSizeChangesGraph(baselineGraph, selectedIds, lastUpdates);
      const shouldCaptureCreationProperties =
        mode !== 'rotate' &&
        creationPropertyCapture !== null &&
        selectedSizeChangesGraph(baselineGraph, selectedIds, lastUpdates);

      // The explicit finalize writes TWO sets, in this order: `lastUpdates`
      // (the transformed nodes)
      // and then `lastConstraintPatches` (the children their containers
      // reflowed). Both land in ONE atomic, so a gesture stays one undo item,
      // and `markConstraintSizesCommitted` below advances `SceneGeometrySystem`'s
      // baseline afterwards so its next poll does not reflow them a second time.
      // `gesture.commit` skips the atomic entirely when nothing was previewed,
      // so a bare click adds no undo entry.
      await gesture.commit(label, (graph) => {
        if (
          mode === 'rotate' &&
          lastUpdates.size > 0 &&
          rotationCommitToken !== null
        ) {
          rotationCommitReceipt = rotationSession.prepareRotationCommit(
            rotationCommitToken,
            resolveScopes([...selectedIds], graph),
            lastUpdates,
          );
        }
        // A transform and its dependent children are one document edit.
        // Publish the complete geometry once to scene and sync observers.
        graph.batchUpdate(() => {
          const previousContainerSizes = new Map(lastConstraintSizes);
          const authoredFacts: SceneChangeFact[] = [];
          const recordTransform = (node: BaseNode) => {
            if (mode !== 'resize') return;
            authoredFacts.push(
              ...canonicalTransformWriteFacts(node, graph.getNode(node.id)),
            );
          };
          for (const [id, partial] of lastUpdates) {
            const node = graph.getNode(id);
            if (!node) continue;
            if (
              mode === 'resize' &&
              getParentingConfig(node).constrainsChildren &&
              !previousContainerSizes.has(id)
            ) {
              const { width, height } = node.components.transform;
              previousContainerSizes.set(id, { width, height });
            }

            // EVERY patch is already parent-local: the scope pipeline composes its
            // matrix in the scope's parent space and decomposes the result there,
            // so there is nothing to convert and no id for which the answer
            // differs. Normalizing again is not a no-op: `lastUpdates` was
            // normalized once for the preview, and running the same per-type write
            // policy here keeps a rounded type from jumping on release.
            const localPartial = normalizeTransformForWrite(node.type, {
              ...(partial.x !== undefined && { x: partial.x }),
              ...(partial.y !== undefined && { y: partial.y }),
              ...(partial.width !== undefined && { width: partial.width }),
              ...(partial.height !== undefined && { height: partial.height }),
              ...(partial.rotation !== undefined && {
                rotation: partial.rotation,
              }),
              // The shear and the reflection a resize can produce. Omitting a
              // field leaves the stored one alone, so dropping these would strand
              // the previous shear on a member the new matrix has straightened.
              ...(partial.skew !== undefined && { skew: partial.skew }),
              ...(partial.flipHorizontal !== undefined && {
                flipHorizontal: partial.flipHorizontal,
              }),
            });
            const changedBindingKeys = (
              ['x', 'y', 'width', 'height', 'rotation'] as const
            ).flatMap((field) =>
              localPartial[field] !== undefined &&
              localPartial[field] !== node.components.transform[field]
                ? [bindingTargetKey({ kind: 'transform', field })]
                : [],
            );
            // Geometry compares against the rendered box; durable sizing and
            // binding metadata still comes from the canonical authored node.
            const baselineNode = baselineGraph.getNode(id);
            const writes = gestureOwnershipWrites(
              graph,
              {
                ...node,
                components: {
                  ...node.components,
                  transform:
                    baselineNode?.components.transform ??
                    node.components.transform,
                },
              },
              localPartial,
              mode,
              fillExtents,
            );
            graph.updateComponent(id, 'transform', localPartial);
            recordTransform(node);
            clearValueSourceEntries(graph, id, changedBindingKeys);
            // The sizing ownership, text mode lock and rescaled lengths the
            // preview already projected, in this gesture's single atomic.
            if (writes.children) {
              graph.updateComponent(id, 'children', writes.children);
            }
            if (writes.layoutChild) {
              graph.updateComponent(id, 'layoutChild', writes.layoutChild);
            }
            if (writes.text) graph.updateComponent(id, 'text', writes.text);
            clearValueSourceEntries(graph, id, writes.clearedBindingKeys);
          }

          // Constraint children previewed during the drag land in the SAME atomic
          // as the frame. This preserves one gesture = one undo item. The system
          // baseline marker prevents its next poll from resolving them twice.
          for (const [id, patch] of lastConstraintPatches) {
            const node = graph.getNode(id);
            if (!node) continue;
            graph.updateComponent(id, 'transform', patch);
            recordTransform(node);
          }
          for (const [id, geometry] of lastGeometryUpdates) {
            if (geometry.points)
              graph.updateComponent(id, 'points', geometry.points);
            if (geometry.path) graph.updateComponent(id, 'path', geometry.path);
          }
          if (mode === 'resize') {
            // Only consequences of this admitted resize may join its atomic.
            // View text metrics and their dependents retain private ownership.
            const result = materializeSceneGeometry(
              graph,
              [...lastUpdates.keys()],
              this.geometry,
              previousContainerSizes,
              authoredFacts,
            );
            for (const id of new Set([
              ...previousContainerSizes.keys(),
              ...result.patches.keys(),
            ])) {
              const node = graph.getNode(id);
              if (!node || !getParentingConfig(node).constrainsChildren)
                continue;
              const { width, height } = node.components.transform;
              committedConstraintSizes.set(id, { width, height });
            }
          }
        });
      });
      if (shouldCaptureCreationProperties) {
        creationPropertyCapture(nodeSceneTargets(selectedIds));
      }
      // Publish coordination only AFTER the atomic succeeded. Publishing inside
      // finalize would leave a stale marker if WorkspaceDoc rolled the action
      // back, causing a later resize to the same dimensions to skip reflow.
      markConstraintSizesCommitted(committedGraph, committedConstraintSizes);
      if (
        mode === 'rotate' &&
        lastUpdates.size > 0 &&
        rotationEpoch !== null &&
        rotationCommitReceipt !== null
      ) {
        const committedScopes = resolveScopes([...selectedIds], committedGraph);
        rotationSession.commitRotation(rotationCommitReceipt, committedScopes);
      }
      this.lastCompletedSizingHandleClick = completedSizingHandleClick
        ? { key: sizingHandleClickKey, at: Date.now() }
        : null;
    } finally {
      if (rotationCommitReceipt !== null) {
        rotationSession.abortRotationCommit(rotationCommitReceipt);
      }
      gesture.cancel();
      this.cleanupState(terminalState);
    }
  }

  private cleanupListeners(): void {
    this.removeKeyListeners();
    this.context.getPlugin<SnapGuideStore>('snap')?.clearGuides();
    this.getCursorManager()?.resetTemporary();
    this.cursorSet = false;
  }

  private cleanupState(
    expectedState: TransformState | null = this.state,
  ): void {
    if (expectedState?.ownsRotationSession) {
      expectedState.rotationSession.destroy();
    }
    if (this.state !== expectedState) return;
    this.cleanupListeners();
    this.state = null;
  }

  onHover(e: PointerEvent, canvasRect: DOMRect): void {
    const readSummary = this.context.readSelectionWorldSummary;
    let summary = readSummary?.();
    if (summary === undefined) {
      this.onHoverLegacy(e, canvasRect);
      return;
    }
    const cursorManager = this.getCursorManager();
    // Plugin lookup may lazily initialize external state. The final source
    // read follows it, as the legacy geometry derivation did.
    summary = readSummary!();
    if (summary === undefined) {
      this.onHoverLegacy(e, canvasRect, cursorManager, true);
      return;
    }
    if (summary === null) {
      if (this.cursorSet) {
        cursorManager?.setHoverCursor(null);
        this.cursorSet = false;
      }
      return;
    }
    const viewport = this.context.state.getViewport();
    const geometry = buildSelectionSummaryHitGeometry(summary, viewport);
    const hit = hitTestHandles(
      e.clientX - canvasRect.left,
      e.clientY - canvasRect.top,
      geometry,
    );
    if (hit?.type === 'endpoint') {
      cursorManager?.setHoverCursor(ENDPOINT_CURSOR);
      this.cursorSet = true;
    } else if (hit?.type === 'handle') {
      cursorManager?.setHoverCursor(
        resizeCursorForWorldBox(hit.position, summary.box, viewport),
      );
      this.cursorSet = true;
    } else if (hit?.type === 'rotate') {
      cursorManager?.setHoverCursor(
        rotateCursorForWorldBox(hit.position, summary.box, viewport),
      );
      this.cursorSet = true;
    } else if (this.cursorSet) {
      cursorManager?.setHoverCursor(null);
      this.cursorSet = false;
    }
  }

  private onHoverLegacy(
    e: PointerEvent,
    canvasRect: DOMRect,
    providedCursor?: CursorManager,
    hasProvidedCursor = false,
  ): void {
    const selectedIds = selectedNodeIds(this.context.state.getSelection());
    const cursorManager = hasProvidedCursor
      ? providedCursor
      : this.getCursorManager();
    if (selectedIds.size === 0) {
      if (this.cursorSet) {
        cursorManager?.setHoverCursor(null);
        this.cursorSet = false;
      }
      return;
    }

    const screenX = e.clientX - canvasRect.left;
    const screenY = e.clientY - canvasRect.top;
    const { hit, geometry } = this.hitTestSelectionHandles(screenX, screenY);

    if (hit?.type === 'endpoint') {
      cursorManager?.setHoverCursor(ENDPOINT_CURSOR);
      this.cursorSet = true;
    } else if (hit?.type === 'handle') {
      // The arrow points the way this handle actually pulls. The box it belongs
      // to is the one the hit was taken against (the handle carries the index
      // of the scope it was placed from, into the array built in that same pass)
      // so the cursor and the resize that follows read one measurement of one
      // box. `resizeCursorForWorldBox` owns the choice of frame within it.
      const { box } = geometry.scopes[hit.scopeIndex]!;
      cursorManager?.setHoverCursor(
        resizeCursorForWorldBox(
          hit.position,
          box,
          this.context.state.getViewport(),
        ),
      );
      this.cursorSet = true;
    } else if (hit?.type === 'rotate') {
      const { box } = geometry.scopes[hit.scopeIndex]!;
      cursorManager?.setHoverCursor(
        rotateCursorForWorldBox(
          hit.position,
          box,
          this.context.state.getViewport(),
        ),
      );
      this.cursorSet = true;
    } else if (this.cursorSet) {
      cursorManager?.setHoverCursor(null);
      this.cursorSet = false;
    }
  }

  destroy(): void {
    this.endpointInteraction.cancel();
    const state = this.state;
    state?.gesture.cancel();
    this.cleanupState(state);
  }

  private listenForModifiers(): void {
    this.unsubKeyDown = this.context.keyboard.onKeydown(this.onKeyChange);
    this.unsubKeyUp = this.context.keyboard.onKeyup(this.onKeyChange);
  }

  private removeKeyListeners(): void {
    this.unsubKeyDown?.();
    this.unsubKeyUp?.();
    this.unsubKeyDown = undefined;
    this.unsubKeyUp = undefined;
  }
}
