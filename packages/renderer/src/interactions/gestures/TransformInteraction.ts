import {
  getParentWorldOffset,
  computeCombinedBounds,
  computeScale,
  computeScaleSingle,
  collectDescendantSnapshots,
  screenDistanceToWorld,
} from '@repo/engine/geometry';
import type { Point, HandlePosition, TransformSnapshot } from '@repo/engine/geometry';
import type { Scope } from '@repo/engine/selection';
import { computeResizeSnap, getFreeEdges, getSnapTargets, SNAP_THRESHOLD } from '@repo/engine/snapping';
import {
  getGeometryConfig,
  getParentingConfig,
  hasComponent,
  normalizeTransformForWrite,
  type PointsComponent,
  type TransformComponent,
} from '@repo/engine/nodes';
import {
  getNodeAutoLayout,
  hasAutoLayout,
  getNodeConstraints,
  resolveConstraints,
  type ConstraintChildInput,
  type ConstraintPatch,
} from '@repo/engine/layout';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { SharedEngineContext } from '../../core/EnginePlugin';
import type { CanvasInteraction } from '../CanvasInteraction';
import { NodeLiveEditSession } from '../NodeLiveEditSession';
import {
  hitTestHandles,
  type SelectionHit,
  type SelectionHitGeometry,
} from '../helpers/chromeHitTest';
import { buildSelectionHitGeometry } from '../helpers/selectionHitGeometry';
import type { SnapGuideStore } from '../../render-core/chrome/SnapGuideStore';
import { hasMod } from '@repo/shared';
import { isModifierKeyEvent } from '../../shortcuts/matching';
import { markConstraintSizesCommitted } from '../constraintCommitCoordinator';
import { resizeSelectionScopes } from './resizeSelectionScopes';
import { rotateSelectionScopes } from './rotateSelectionScopes';

type TransformMode = 'resize' | 'scale' | 'rotate';

/** Nothing selected: no boxes, no handles, no scopes to index into. */
const EMPTY_HIT_GEOMETRY: SelectionHitGeometry = { handles: [], corners: [], scopes: [] };

/** One constraining frame's start-state, keyed by frame id in the reflow map. */
interface ConstraintFrameSnapshot {
  /** The frame's OLD inner size — the reflow basis (immutable, captured at start). */
  oldSize: { width: number; height: number };
  /** Direct children's committed LOCAL transforms + resolved constraints. */
  children: ConstraintChildInput[];
}

interface TransformState {
  /** The live-edit session owns presence previews and the single atomic commit. */
  gesture: NodeLiveEditSession;
  mode: TransformMode;
  handle: HandlePosition | null;
  startWorldCursor: Point;
  startNodes: Map<string, TransformSnapshot>;
  /**
   * The selection split into per-parent scopes, measured ONCE at gesture start.
   * Every frame re-applies the gesture's matrix to this snapshot rather than to
   * the members it is in the middle of moving — see `Scope` for why re-reading
   * mid-drag would make the gesture chase its own output.
   */
  scopes: readonly Scope[];
  /**
   * The scope whose handle the user grabbed.
   *
   * A selection draws one box per scope, so a gesture entered through a control
   * belongs to a PARTICULAR box: a rotation is measured about that box's centre
   * and Shift snaps THAT scope's orientation (probe R3c), the rest following by
   * the same delta. Every scope still receives the gesture — this says which one
   * it is measured against.
   */
  anchorScope: Scope;
  startDescendants: Map<string, TransformSnapshot>;
  /**
   * The whole selection's world union and its centre.
   *
   * ONLY THE SCALE PATH READS THESE. `computeScale` has never been through the
   * scope split — it moves the whole selection as one body about one point — so
   * it keeps measuring the union while resize and rotate measure per scope.
   * Splitting it is a real behaviour change with nothing measured behind it, so
   * it is deliberately not done here.
   */
  startBounds: { x: number; y: number; width: number; height: number };
  startCenter: Point;
  /** The centre of the grabbed scope's box — what a rotation turns about. */
  rotatePivot: Point;
  startAngle: number;
  /**
   * Ids whose `lastUpdates` entry carries WORLD coordinates. Everything else in
   * that map is expressed in its own parent's LOCAL space.
   *
   * The two spaces have always coexisted here — a scaled descendant's patch is
   * local while the dragged node's is world — but the split used to be implied
   * by membership of `startNodes`, which stopped being the right question once
   * the rotation path started composing its matrices in each scope's parent
   * space and getting local patches back. Naming it keeps the presence lift and
   * the commit's world-to-local conversion reading the SAME answer; inferring it
   * twice is how the two would come to disagree.
   */
  worldSpaceIds: Set<string>;
  /**
   * Final updates map from the last pointermove — committed on pointerup.
   *
   * A full transform partial, not a box one: a resize composed in the scope
   * pipeline can shear a member (`skew`) or mirror it (`flipHorizontal`), and a
   * patch that dropped those two fields would render the parallelogram as a
   * rectangle and the reflection as nothing at all.
   */
  lastUpdates: Map<string, Partial<TransformComponent>>;
  /** Point geometry synchronized with the final transform size. */
  lastPointUpdates: Map<string, PointsComponent>;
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
}

/**
 * Walk a constraining frame subtree from `rootFrameId`, capturing each
 * constraining (frame/section), non-auto-layout frame's OLD inner size + its
 * direct children's committed LOCAL transforms + constraints. Keyed by frame
 * id; the root plus every nested constraining frame are recorded so the gesture
 * can cascade the reflow into grandchildren. A child that is itself a
 * constraining frame is recorded BOTH as its parent's `ConstraintChildInput`
 * AND as its own map entry; a group / auto-layout / leaf child is only an input
 * (no map entry → the cascade stops there). Data-driven — reads
 * `getParentingConfig`, never `node.type ===`.
 */
function captureConstraintFrames(graph: SceneGraphLike, rootFrameId: string): Map<string, ConstraintFrameSnapshot> {
  const frames = new Map<string, ConstraintFrameSnapshot>();

  const visit = (frameId: string): void => {
    const node = graph.getNode(frameId);
    if (!node) return;
    const cfg = getParentingConfig(node);
    // Only a constraining, non-auto-layout container reflows children by
    // per-child constraints. A group (constrainsChildren === false) scales; an
    // auto-layout frame's children are owned by the auto-layout projection stage.
    if (!cfg.acceptsChildren || !cfg.constrainsChildren || hasAutoLayout(node)) return;

    const children: ConstraintChildInput[] = [];
    for (const childId of graph.getChildIds(frameId)) {
      const child = graph.getNode(childId);
      if (!child) continue;
      const t = child.components.transform;
      children.push({
        id: childId,
        transform: { x: t.x, y: t.y, width: t.width, height: t.height },
        constraints: getNodeConstraints(child),
      });
      visit(childId); // recurse — records nested constraining frames
    }

    frames.set(frameId, {
      oldSize: {
        width: node.components.transform.width,
        height: node.components.transform.height,
      },
      children,
    });
  };

  visit(rootFrameId);
  return frames;
}

const HANDLE_CURSORS: Record<HandlePosition, string> = {
  nw: 'nwse-resize',
  n: 'ns-resize',
  ne: 'nesw-resize',
  e: 'ew-resize',
  se: 'nwse-resize',
  s: 'ns-resize',
  sw: 'nesw-resize',
  w: 'ew-resize',
};

/** Returns the first entry. Caller must ensure map is non-empty. */
function firstEntry<K, V>(map: Map<K, V>): [K, V] {
  const entry = map.entries().next();
  if (entry.done) throw new Error('firstEntry called on empty map');
  return entry.value;
}

/**
 * Move a transform partial's POSITION between a parent's space and world space.
 *
 * `sign` is `+1` to lift into world and `-1` to put it back. Only `x`/`y` are
 * touched — a size, an angle, a shear and a reflection are the same number in
 * either space. A field the patch does not carry stays absent, so a width-only
 * patch is never given a position it never had.
 */
function liftPosition(
  partial: Partial<TransformComponent>,
  offset: Point,
  sign: 1 | -1,
): Partial<TransformComponent> {
  return {
    ...partial,
    ...(partial.x !== undefined && { x: partial.x + sign * offset.x }),
    ...(partial.y !== undefined && { y: partial.y + sign * offset.y }),
  };
}

function pointUpdateForTransform(
  node: NonNullable<ReturnType<SceneGraphLike['getNode']>>,
  partial: Partial<TransformSnapshot>,
): PointsComponent | undefined {
  if (
    getGeometryConfig(node).primitive !== 'polyline' ||
    !hasComponent(node, 'points')
  ) {
    return undefined;
  }
  const current = node.components.transform;
  const nextWidth = partial.width ?? current.width;
  const nextHeight = partial.height ?? current.height;
  if (nextWidth === current.width && nextHeight === current.height) {
    return undefined;
  }
  const scaleX = current.width === 0 ? 1 : nextWidth / current.width;
  const scaleY = current.height === 0 ? 1 : nextHeight / current.height;
  return {
    points: node.components.points.points.map(
      ([x, y]) => [x * scaleX, y * scaleY] as [number, number],
    ),
  };
}

export class TransformInteraction implements CanvasInteraction {
  private state: TransformState | null = null;
  private cursorSet = false;
  private lastWorldPoint: Point = { x: 0, y: 0 };
  private unsubKeyDown?: () => void;
  private unsubKeyUp?: () => void;
  isActive = false;

  private readonly onKeyChange = (e: KeyboardEvent) => {
    // shift/alt drive the transform math; mod (Ctrl/Cmd) toggles the snap
    // bypass — all three must re-run applyTransform so the live preview + snap
    // guides update the instant the user presses or releases the modifier.
    // Keyed on the physical modifier KEY (press AND release) rather than the
    // held state: on a Shift/Alt keyUP the matching e.shiftKey/e.altKey flag is
    // already false, so a held-state check would miss the release and the
    // constraint would stick on. Recompute from the LAST pointer position so the
    // preview snaps without the pointer moving.
    if (!isModifierKeyEvent(e)) return;
    this.applyTransform(e);
  };

  private readonly context: SharedEngineContext;
  constructor(context: SharedEngineContext) {
    this.context = context;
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
    const { selectedIds, hoveredId } = this.context.state.getSelection();
    if (selectedIds.size === 0) return { hit: null, geometry: EMPTY_HIT_GEOMETRY };
    const geometry = buildSelectionHitGeometry({
      selectedIds,
      graph: this.context.state.getGraph(),
      presence: this.context.presence,
      worldTransformCache: this.context.worldTransformCache,
      viewport: this.context.state.getViewport(),
      editingNodeId: this.context.state.getEditingState().nodeId,
      hoveredId,
    });
    // The geometry travels WITH the hit: it carries the scopes the boxes were
    // measured from, and `hit.scopeIndex` points into exactly that array.
    return { hit: hitTestHandles(screenX, screenY, geometry), geometry };
  }

  private getCursorManager() {
    return this.context.getPlugin<{
      setTemporary(cursor: string): void;
      resetTemporary(): void;
    }>('cursorManager');
  }

  onPointerDown(e: PointerEvent, worldPoint: Point, canvasRect: DOMRect): boolean {
    const { selectedIds } = this.context.state.getSelection();
    if (selectedIds.size === 0) return false;

    const screenX = e.clientX - canvasRect.left;
    const screenY = e.clientY - canvasRect.top;
    const { hit, geometry } = this.hitTestSelectionHandles(screenX, screenY);
    if (!hit) return false;

    const graph = this.context.state.getGraph();

    const startNodes = new Map<string, TransformSnapshot>();
    for (const id of selectedIds) {
      const node = graph.getNode(id);
      if (!node) continue;
      const world = this.context.worldTransformCache.get(graph, id);
      startNodes.set(id, {
        x: world.x,
        y: world.y,
        width: node.components.transform.width,
        height: node.components.transform.height,
        rotation: world.rotation,
      });
    }

    // The gesture's OTHER start snapshot, in each parent's own space. It comes
    // from the geometry the hit was taken against, so `hit.scopeIndex` indexes
    // the very array the boxes were measured from — resolving the scopes a
    // second time here would read the graph at a different instant and leave
    // that index only probably right.
    const scopes = geometry.scopes.map((entry) => entry.scope);
    const grabbed = geometry.scopes[hit.scopeIndex]!;
    const anchorScope = grabbed.scope;
    // A rotation turns each scope about its own centre and is MEASURED about the
    // box whose control was grabbed — the drawn box the user is dragging, not a
    // union of boxes that is drawn nowhere.
    const rotatePivot: Point = {
      x: grabbed.box.x + grabbed.box.width / 2,
      y: grabbed.box.y + grabbed.box.height / 2,
    };

    const startDescendants = collectDescendantSnapshots(graph, selectedIds);
    const startBounds = computeCombinedBounds(graph, selectedIds);
    const startCenter: Point = {
      x: startBounds.x + startBounds.width / 2,
      y: startBounds.y + startBounds.height / 2,
    };

    let mode: TransformMode;
    let handle: HandlePosition | null = null;
    let startAngle = 0;

    if (hit.type === 'rotate') {
      mode = 'rotate';
      startAngle = Math.atan2(worldPoint.y - rotatePivot.y, worldPoint.x - rotatePivot.x);
    } else {
      mode = hasMod(e) ? 'scale' : 'resize';
      // A single constraint-less container (group) SCALES its contents on a
      // plain box-drag: it has no per-child constraints, so a "resize" of its
      // box means "scale the whole subtree". Force scale so `computeScaleSingle`
      // (which scales `startDescendants`, collected via `scalesDescendants` —
      // true for a group) drives the descendants live in presence. Data-driven:
      // reads the flag, never `node.type ===`.
      if (mode === 'resize' && startNodes.size === 1) {
        const [onlyId] = firstEntry(startNodes);
        const only = graph.getNode(onlyId);
        if (only && !getParentingConfig(only).constrainsChildren) mode = 'scale';
      }
      handle = hit.position;
    }

    // EVERY constraining (frame/section), non-auto-layout container in the
    // selection resizes its OWN box and reflows its children by their per-child
    // constraints. Snapshot each subtree at gesture start so `applyTransform`
    // previews that reflow LIVE in presence — the same pure resolver the geometry
    // projection runs post-commit, so preview == commit.
    //
    // NOT GATED ON THE SELECTION SIZE. Whether a child moves is decided by its
    // parent's size change and its own constraint; a frame that reflows when
    // dragged alone must reflow identically when something else happens to be
    // selected too. `captureConstraintFrames` is the eligibility test as well as
    // the capture — a group (`constrainsChildren: false`), an auto-layout frame
    // and a leaf all return nothing — so a selection of mixed kinds needs no
    // per-kind branch here.
    const constraintFrameEntries = new Map<string, ConstraintFrameSnapshot>();
    if (mode === 'resize') {
      for (const id of startNodes.keys()) {
        for (const [frameId, snapshot] of captureConstraintFrames(graph, id)) {
          constraintFrameEntries.set(frameId, snapshot);
        }
      }
    }
    const constraintFrames =
      constraintFrameEntries.size > 0 ? constraintFrameEntries : undefined;

    // Presence covers the selection, any scaled descendants, AND every captured
    // constraint child (a Set dedupes the frame case where descendants already
    // list them; a section — `scalesDescendants: false` — relies on this union).
    const nodeIdSet = new Set<string>([...startNodes.keys(), ...startDescendants.keys()]);
    if (constraintFrames) {
      for (const snap of constraintFrames.values()) {
        for (const child of snap.children) nodeIdSet.add(child.id);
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
    const gesture = new NodeLiveEditSession({
      presence: this.context.presence,
      state: this.context.state,
      localScene: this.context.localScene.forOwner(Symbol('transform')),
      overlay: 'presence',
      kind: mode,
    });
    gesture.begin(nodeIds);

    this.state = {
      gesture,
      mode,
      handle,
      startWorldCursor: worldPoint,
      startNodes,
      scopes,
      anchorScope,
      startDescendants,
      startBounds,
      startCenter,
      rotatePivot,
      startAngle,
      // Only the SCALE path still measures its result in world space, because
      // its start snapshots are world boxes. Resize and rotate both compose one
      // matrix per scope in that scope's parent space, so their patches come
      // back local and nothing in the map is world.
      worldSpaceIds: mode === 'scale' ? new Set(startNodes.keys()) : new Set(),
      lastUpdates: new Map(),
      lastPointUpdates: new Map(),
      constraintFrames,
      lastConstraintPatches: new Map(),
      lastConstraintSizes: new Map(),
    };
    this.lastWorldPoint = worldPoint;
    this.isActive = true;
    this.unsubKeyDown = this.context.keyboard.onKeydown(this.onKeyChange);
    this.unsubKeyUp = this.context.keyboard.onKeyup(this.onKeyChange);
    return true;
  }

  onPointerMove(e: PointerEvent, worldPoint: Point, _canvasRect: DOMRect): void {
    if (!this.state) return;
    this.lastWorldPoint = worldPoint;
    this.applyTransform(e);
  }

  private applyTransform(e: { shiftKey: boolean; altKey: boolean; metaKey: boolean; ctrlKey: boolean }): void {
    if (!this.state) return;

    const {
      mode,
      handle,
      startWorldCursor,
      startNodes,
      scopes,
      anchorScope,
      startDescendants,
      startBounds,
      startCenter,
      rotatePivot,
      startAngle,
      worldSpaceIds,
    } = this.state;
    const worldPoint = this.lastWorldPoint;
    const shift = e.shiftKey;
    const alt = e.altKey;
    // Ctrl (Cmd on macOS) temporarily disables snapping for this frame — the
    // resize math runs un-snapped and the guides are cleared. Mirrors the drag
    // path's `!hasMod(e)` bypass in NodeDragInteraction.
    const snapBypass = hasMod(e);

    const delta: Point = {
      x: worldPoint.x - startWorldCursor.x,
      y: worldPoint.y - startWorldCursor.y,
    };

    const graph = this.context.state.getGraph();
    let updates: Map<string, Partial<TransformComponent>>;

    if ((mode === 'resize' || mode === 'scale') && handle) {
      if (mode === 'resize') {
        // One matrix per scope, in that scope's parent space. A lone element is
        // a one-member scope and goes through exactly this path, so the two can
        // never drift apart on shear or on mirroring.
        updates = resizeSelectionScopes(scopes, handle, delta, { shift, alt });
      } else {
        const isSingle = startNodes.size === 1;
        const [firstId, firstSnap] = isSingle ? firstEntry(startNodes) : [null, null];
        updates = isSingle
          ? computeScaleSingle(firstId!, firstSnap!, handle, delta, { shift, alt }, startDescendants)
          : computeScale(startNodes, startCenter, handle, delta, startBounds, startDescendants, { shift, alt });
      }
    } else if (mode === 'rotate') {
      updates = rotateSelectionScopes(
        scopes,
        anchorScope,
        rotatePivot,
        startAngle,
        worldPoint,
        shift,
      );
    } else {
      return;
    }

    // --- Snap logic (resize mode only, unrotated, no shift, no mod bypass) ---
    //
    // Snap targets are WORLD boxes while a resize patch is PARENT-LOCAL, so the
    // patches are lifted, snapped, and put back. That conversion is a pure
    // translation and is therefore EXACT wherever the snap is allowed to run at
    // all: both branches below are gated on every involved node having WORLD
    // rotation 0, and an ancestor that leaves its child unrotated contributes no
    // rotation for a translation to fail to undo.
    if (mode === 'resize' && handle && !shift && !snapBypass) {
      const snapGuideStore = this.context.getPlugin<SnapGuideStore>('snap');
      const isSingle = startNodes.size === 1;
      const offsets = new Map<string, Point>();
      const world = new Map<string, Partial<TransformComponent>>();
      for (const [id, partial] of updates) {
        const node = graph.getNode(id);
        const offset = node ? getParentWorldOffset(graph, node.parentId) : { x: 0, y: 0 };
        offsets.set(id, offset);
        world.set(id, liftPosition(partial, offset, 1));
      }

      if (isSingle) {
        const [firstId] = firstEntry(startNodes);
        const update = world.get(firstId!)!;
        const startSnap = startNodes.get(firstId!)!;

        if (
          startSnap.rotation === 0 &&
          update.x !== undefined &&
          update.y !== undefined &&
          update.width !== undefined &&
          update.height !== undefined
        ) {
          const resizedBounds = {
            x: update.x,
            y: update.y,
            width: update.width,
            height: update.height,
          };
          const freeEdges = getFreeEdges(handle, alt);
          const targets = getSnapTargets(graph, [firstId!]);
          const viewport = this.context.state.getViewport();
          const threshold = screenDistanceToWorld(SNAP_THRESHOLD, viewport);
          const snapResult = computeResizeSnap(resizedBounds, freeEdges, targets, threshold);

          world.set(firstId!, {
            ...update,
            x: snapResult.bounds.x,
            y: snapResult.bounds.y,
            width: snapResult.bounds.width,
            height: snapResult.bounds.height,
          });
          snapGuideStore?.setGuides(snapResult.guides);
        } else {
          snapGuideStore?.clearGuides();
        }
      } else {
        // Skip snap if any selected node is rotated
        const hasRotated = [...startNodes.values()].some((s) => s.rotation !== 0);
        if (hasRotated) {
          snapGuideStore?.clearGuides();
        } else {
          // Compute the AABB of the resized result
          let minX = Infinity,
            minY = Infinity,
            maxX = -Infinity,
            maxY = -Infinity;
          for (const [id, partial] of world) {
            if (!startNodes.has(id)) continue;
            const x = partial.x ?? 0;
            const y = partial.y ?? 0;
            const w = partial.width ?? 0;
            const h = partial.height ?? 0;
            minX = Math.min(minX, x);
            minY = Math.min(minY, y);
            maxX = Math.max(maxX, x + w);
            maxY = Math.max(maxY, y + h);
          }
          const resizedBounds = {
            x: minX,
            y: minY,
            width: maxX - minX,
            height: maxY - minY,
          };

          const freeEdges = getFreeEdges(handle, alt);
          const selectedIds = [...startNodes.keys()];
          const targets = getSnapTargets(graph, selectedIds);
          const viewport = this.context.state.getViewport();
          const threshold = screenDistanceToWorld(SNAP_THRESHOLD, viewport);
          const snapResult = computeResizeSnap(resizedBounds, freeEdges, targets, threshold);

          // Recompute proportional positions if snap adjusted the AABB
          if (
            snapResult.bounds.x !== resizedBounds.x ||
            snapResult.bounds.y !== resizedBounds.y ||
            snapResult.bounds.width !== resizedBounds.width ||
            snapResult.bounds.height !== resizedBounds.height
          ) {
            const sx = resizedBounds.width > 0 ? snapResult.bounds.width / resizedBounds.width : 1;
            const sy = resizedBounds.height > 0 ? snapResult.bounds.height / resizedBounds.height : 1;

            for (const [id, partial] of world) {
              if (!startNodes.has(id)) continue;
              const x = partial.x ?? 0;
              const y = partial.y ?? 0;
              const w = partial.width ?? 0;
              const h = partial.height ?? 0;
              world.set(id, {
                ...partial,
                x: snapResult.bounds.x + (x - resizedBounds.x) * sx,
                y: snapResult.bounds.y + (y - resizedBounds.y) * sy,
                width: w * sx,
                height: h * sy,
              });
            }
          }

          snapGuideStore?.setGuides(snapResult.guides);
        }
      }

      for (const [id, partial] of world) {
        updates.set(id, liftPosition(partial, offsets.get(id)!, -1));
      }
    } else if (mode === 'resize') {
      // Shift held, no handle, or Ctrl/Cmd snap-bypass — clear the chrome guide feed.
      this.context.getPlugin<SnapGuideStore>('snap')?.clearGuides();
    }

    // Auto-layout: strip resize on axes the parent's layout owns. Fill
    // sizing is driven by the layout engine, so a manual drag on those
    // axes would be overwritten by the next auto-layout projection.
    for (const [id, partial] of updates) {
      const node = graph.getNode(id);
      if (!node) continue;
      const parentNode = node.parentId ? graph.getNode(node.parentId) : null;
      const parentLayout = parentNode ? getNodeAutoLayout(parentNode) : null;
      if (!parentLayout) continue;
      const lc = node.components.layoutChild;
      if (!lc) continue;
      const isHorizontal = parentLayout.mode === 'horizontal';
      if (lc.sizingAlongPrimary === 'fill') {
        if (isHorizontal) delete partial.width;
        else delete partial.height;
      }
      if (lc.sizingAlongCross === 'fill') {
        if (isHorizontal) delete partial.height;
        else delete partial.width;
      }
    }

    // Normalize through the engine-owned per-type write policy so the preview
    // and the persisted transform use the same precision.
    const normalizedUpdates = new Map<string, Partial<TransformComponent>>();
    for (const [id, partial] of updates) {
      const node = graph.getNode(id);
      normalizedUpdates.set(
        id,
        node ? normalizeTransformForWrite(node.type, partial) : partial,
      );
    }
    this.state.lastUpdates = normalizedUpdates;

    // --- Frame constraint reflow ---
    // Resolve each constraining frame's children against its LIVE override size,
    // cascading into nested constraining frames. The LOCAL patches are kept
    // apart from `lastUpdates` because the two sets are written differently —
    // these carry no world coordinates to convert — but both land in the SAME
    // atomic on release (see onPointerUp), so a gesture stays one undo item.
    // `SceneGeometrySystem` runs the same resolver on the same inputs after the
    // commit, and `markConstraintSizesCommitted` advances its baseline so it
    // agrees rather than reflowing them again.
    //
    // ONE CASCADE PER SELECTED CONTAINER, off ITS OWN new size. A frame does not
    // reflow differently for being dragged next to something else, so the number
    // of selected nodes decides nothing here.
    const constraintPatches = new Map<string, ConstraintPatch>();
    const constraintSizes = new Map<string, { width: number; height: number }>();
    if (this.state.constraintFrames) {
      const frames = this.state.constraintFrames;
      const cascade = (frameId: string, newSize: { width: number; height: number }): void => {
        const snap = frames.get(frameId);
        if (!snap) return;
        constraintSizes.set(frameId, newSize);
        const patches = resolveConstraints(snap.oldSize, newSize, snap.children);
        for (const [childId, patch] of patches) {
          // A child the gesture is ALSO transforming owns its own box: it has a
          // scope patch of its own, and letting an ancestor's reflow land on it
          // too would apply two answers to one node — the reflow's, because it
          // is written last.
          if (startNodes.has(childId)) continue;
          constraintPatches.set(childId, patch);
          // A nested constraining frame whose SIZE changed reflows its own
          // children off its new box (mirrors the constraint projection stage).
          const childSnap = frames.get(childId);
          if (childSnap && (patch.width !== undefined || patch.height !== undefined)) {
            cascade(childId, {
              width: patch.width ?? childSnap.oldSize.width,
              height: patch.height ?? childSnap.oldSize.height,
            });
          }
        }
      };
      for (const rootId of startNodes.keys()) {
        const rootUpdate = normalizedUpdates.get(rootId);
        const rootSnap = frames.get(rootId);
        if (!rootUpdate || !rootSnap) continue;
        cascade(rootId, {
          width: rootUpdate.width ?? rootSnap.oldSize.width,
          height: rootUpdate.height ?? rootSnap.oldSize.height,
        });
      }
    }
    this.state.lastConstraintPatches = constraintPatches;
    this.state.lastConstraintSizes = constraintSizes;

    // Presence source = every transformed node's own box + any group-scaled
    // descendants (both already normalized, from `normalizedUpdates`) PLUS the
    // constraint child patches. Child patches are LOCAL partials for ids not in
    // `startNodes` — the cascade skips a child the gesture is already
    // transforming — so the world-lift below handles them identically to a
    // scaled group descendant. Constraint children are tracked separately
    // (`constraintChildIds`) because their patches arrive RAW: they still need
    // the engine's write-time precision policy applied so preview equals commit
    // (see the override loop).
    const presenceSource = new Map<string, Partial<TransformComponent>>(normalizedUpdates);
    const constraintChildIds = new Set<string>();
    for (const [id, patch] of constraintPatches) {
      if (!presenceSource.has(id)) {
        presenceSource.set(id, patch);
        constraintChildIds.add(id);
      }
    }

    const pointUpdates = new Map<string, PointsComponent>();
    for (const [id, partial] of presenceSource) {
      const node = graph.getNode(id);
      if (!node) continue;
      const points = pointUpdateForTransform(node, partial);
      if (points) pointUpdates.set(id, points);
    }
    this.state.lastPointUpdates = pointUpdates;

    // Write presence overrides. A transform override carries the FULL transform
    // component (replace-semantics — see NodeComponentOverride): its x/y are WORLD,
    // its width/height/rotation LOCAL. The base is the node's COMMITTED transform —
    // WORLD x/y (from the transform cache) + LOCAL width/height/rotation — so any
    // field the gesture doesn't touch resolves to the committed value in the space
    // each reader expects. This matters for a `stretch` constraint child, whose
    // patch carries only `width`: its x/y must still land at the committed WORLD
    // position (the old sparse override achieved this via the reader's
    // `override.x ?? world.x` fallback, which a full transform can't rely on).
    // `worldSpaceIds` says which partials are already in world space; every other
    // one — a scaled DESCENDANT, a constraint child, and every member of a
    // rotation gesture — is local to its parent and lifts by that parent's world
    // offset.
    //
    // That lift is a TRANSLATION, so it is exact only while the ancestors are
    // unrotated; under a rotated ancestor a child orbits and no offset can say
    // where. Every local partial in this file has always been previewed that way
    // (see `getParentWorldOffset`, which names the limitation and the fix), and
    // the rotation path now joins them. Only the PREVIEW is affected: the commit
    // writes the parent-local patch the engine produced without converting it at
    // all, so what lands in the document is unaffected by this approximation.
    const gesture = this.state.gesture;
    for (const [id, rawPartial] of presenceSource) {
      const node = graph.getNode(id);
      if (!node) continue;

      // A constraint child commits through `SceneGeometrySystem` →
      // `SceneGraph.updateComponent('transform', …)`, which applies the node's
      // transform precision policy. Its raw `resolveConstraints` patch must go
      // through that same policy here, or a fractional resolved size could jump
      // on release. Normalizing the LOCAL patch before lifting x/y makes preview
      // and commit identical. The frame box + group descendants are normalized.
      const partial = constraintChildIds.has(id)
        ? normalizeTransformForWrite(node.type, rawPartial)
        : rawPartial;

      const liftToWorld = !worldSpaceIds.has(id);
      const offset = liftToWorld ? getParentWorldOffset(graph, node.parentId) : { x: 0, y: 0 };

      // Base: committed WORLD x/y (transform cache) + committed LOCAL
      // width/height/rotation/flipHorizontal (spread from the node). The gesture's
      // changed fields overlay this base.
      const committed = node.components.transform;
      const world = this.context.worldTransformCache.get(graph, id);
      const transform: TransformComponent = {
        ...committed,
        x: world.x,
        y: world.y,
        rotation: world.rotation,
      };
      if (partial.x !== undefined) transform.x = partial.x + offset.x;
      if (partial.y !== undefined) transform.y = partial.y + offset.y;
      if (partial.width !== undefined) transform.width = partial.width;
      if (partial.height !== undefined) transform.height = partial.height;
      if (partial.rotation !== undefined) {
        // This slot holds the WORLD angle, and a local partial carries the
        // node's OWN. The ancestors' share is the difference between the two
        // committed values, and `getWorldTransform` sums ancestor rotations
        // additively — so carrying it across is exact, not an approximation
        // like the offset lift above. Under an unrotated ancestor the two
        // angles are the same number and this changes nothing, which is why a
        // patch written straight into the slot went unnoticed until a resize
        // could reach a turned frame.
        transform.rotation = liftToWorld
          ? world.rotation - committed.rotation + partial.rotation
          : partial.rotation;
      }
      // A stretched selection turns a member sitting at an angle into a
      // parallelogram and a drag past the anchor mirrors it. Both are fields of
      // the transform, so a preview that dropped them would show a rectangle
      // that squares up on release and a reflection that only appears then.
      if (partial.skew !== undefined) transform.skew = partial.skew;
      if (partial.flipHorizontal !== undefined) {
        transform.flipHorizontal = partial.flipHorizontal;
      }

      // Preview on the presence overlay (the gesture's `kind` stamps the frame).
      // The committed graph is NEVER touched mid-drag. Constraint children ride
      // presence alongside the transformed nodes and are committed with them, in
      // the same atomic (see onPointerUp); `markConstraintSizesCommitted` then
      // advances SceneGeometrySystem's baseline so its next poll does not reflow
      // them a second time.
      gesture.preview({
        kind: 'node',
        id,
        patch: {
          transform,
          ...(pointUpdates.has(id) && { points: pointUpdates.get(id)! }),
        },
      });
    }
  }

  async onPointerUp(e: PointerEvent): Promise<void> {
    if (!this.state) {
      this.cleanupListeners();
      return;
    }

    // Pointer cancel — discard gesture, no commit.
    if (e.type === 'pointercancel') {
      this.state.gesture.cancel();
      this.cleanupState();
      return;
    }

    const {
      gesture,
      mode,
      worldSpaceIds,
      lastUpdates,
      lastPointUpdates,
      lastConstraintPatches,
      lastConstraintSizes,
    } = this.state;
    const label = mode === 'resize' ? 'Resize' : mode === 'rotate' ? 'Rotate' : 'Scale';

    // Wrap commit + cleanup in try/finally: a thrown AtomicError from a failing
    // atomic must not leave a stuck preview overlay or a handler that thinks the
    // gesture is still active. `gesture.cancel()` in the finally clears the
    // overlay whether the commit landed, threw, or was a no-op (no preview →
    // bare handle-click, no undo entry).
    try {
      // The finalize REPLACES the primitive's default `writeOverridesToGraph`.
      // It writes TWO sets, in this order: `lastUpdates` (the transformed nodes)
      // and then `lastConstraintPatches` (the children their containers
      // reflowed). Both land in ONE atomic, so a gesture stays one undo item,
      // and `markConstraintSizesCommitted` below advances `SceneGeometrySystem`'s
      // baseline afterwards so its next poll does not reflow them a second time.
      // `gesture.commit` skips the atomic entirely when nothing was previewed,
      // so a bare click adds no undo entry.
      await gesture.commit(label, (graph) => {
        for (const [id, partial] of lastUpdates) {
          const node = graph.getNode(id);
          if (!node) continue;

          // Only a WORLD partial has to come back to its parent's space; a patch
          // that was measured there already is written as it stands.
          const offset = worldSpaceIds.has(id)
            ? getParentWorldOffset(graph, node.parentId)
            : { x: 0, y: 0 };

          // Normalize after offset subtraction too: rounded node types persist
          // integer local values, while exact node types retain raw geometry.
          // Applying the same policy before preview and after world→local
          // conversion prevents a release-time precision jump.
          const localPartial = normalizeTransformForWrite(node.type, {
            ...(partial.x !== undefined && {
              x: partial.x - offset.x,
            }),
            ...(partial.y !== undefined && {
              y: partial.y - offset.y,
            }),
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
          graph.updateComponent(id, 'transform', localPartial);
          const points = lastPointUpdates.get(id);
          if (points) graph.updateComponent(id, 'points', points);

          // Manual resize of an auto-layout frame switches the affected
          // axes to 'fixed' — otherwise the next auto-layout projection
          // would hug the size back and ignore the user's drag.
          const layout = getNodeAutoLayout(node);
          if (layout) {
            const patch: Partial<typeof layout> = {};
            if (partial.width !== undefined && layout.widthSizing !== 'fixed') {
              patch.widthSizing = 'fixed';
            }
            if (partial.height !== undefined && layout.heightSizing !== 'fixed') {
              patch.heightSizing = 'fixed';
            }
            if (Object.keys(patch).length > 0) {
              graph.updateComponent(id, 'children', {
                layout: { ...layout, ...patch },
              });
            }
          }

          // Manual edge drag on a text node forces autoResize to 'fixed' —
          // matches the rule that any manual dimension change locks the
          // resize mode. Applies whenever the dimensions actually moved
          // (width/height in the partial) and the node isn't already
          // fixed. Lands inside the same atomic as the transform write so
          // one undo step reverts both.
          if (
            hasComponent(node, 'text') &&
            (partial.width !== undefined || partial.height !== undefined) &&
            node.components.text.autoResize !== 'fixed'
          ) {
            graph.updateComponent(id, 'text', { autoResize: 'fixed' });
          }
        }
        // Constraint children previewed during the drag land in the SAME atomic
        // as the frame. This preserves one gesture = one undo item. The system
        // baseline marker prevents its next poll from resolving them twice.
        for (const [id, patch] of lastConstraintPatches) {
          if (!graph.getNode(id)) continue;
          graph.updateComponent(id, 'transform', patch);
          const points = lastPointUpdates.get(id);
          if (points) graph.updateComponent(id, 'points', points);
        }
      });
      // Publish coordination only AFTER the atomic succeeded. Publishing inside
      // finalize would leave a stale marker if WorkspaceDoc rolled the action
      // back, causing a later resize to the same dimensions to skip reflow.
      markConstraintSizesCommitted(this.context.state.getGraph(), lastConstraintSizes);
    } finally {
      gesture.cancel();
      this.cleanupState();
    }
  }

  private cleanupListeners(): void {
    this.removeKeyListeners();
    this.context.getPlugin<SnapGuideStore>('snap')?.clearGuides();
    this.getCursorManager()?.resetTemporary();
    this.cursorSet = false;
  }

  private cleanupState(): void {
    this.cleanupListeners();
    this.state = null;
    this.isActive = false;
  }

  onHover(e: PointerEvent, canvasRect: DOMRect): void {
    const { selectedIds } = this.context.state.getSelection();
    const cursorManager = this.getCursorManager();
    if (selectedIds.size === 0) {
      if (this.cursorSet) {
        cursorManager?.resetTemporary();
        this.cursorSet = false;
      }
      return;
    }

    const screenX = e.clientX - canvasRect.left;
    const screenY = e.clientY - canvasRect.top;
    const { hit } = this.hitTestSelectionHandles(screenX, screenY);

    if (hit?.type === 'handle') {
      cursorManager?.setTemporary(HANDLE_CURSORS[hit.position]);
      this.cursorSet = true;
    } else if (hit?.type === 'rotate') {
      cursorManager?.setTemporary('alias');
      this.cursorSet = true;
    } else if (this.cursorSet) {
      cursorManager?.resetTemporary();
      this.cursorSet = false;
    }
  }

  destroy(): void {
    this.state?.gesture.cancel();
    this.cleanupState();
  }

  private removeKeyListeners(): void {
    this.unsubKeyDown?.();
    this.unsubKeyUp?.();
    this.unsubKeyDown = undefined;
    this.unsubKeyUp = undefined;
  }
}
