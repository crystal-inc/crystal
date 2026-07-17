import {
  getParentWorldOffset,
  computeCombinedBounds,
  computeResize,
  computeResizeSingle,
  computeScale,
  computeScaleSingle,
  computeRotate,
  collectDescendantSnapshots,
  screenDistanceToWorld,
} from '@repo/engine/geometry';
import type { Point, HandlePosition, TransformSnapshot } from '@repo/engine/geometry';
import { computeResizeSnap, getFreeEdges, getSnapTargets, SNAP_THRESHOLD } from '@repo/engine/snapping';
import { getParentingConfig, hasComponent, roundTransform, type TransformComponent } from '@repo/engine/nodes';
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
import { hitTestHandles, type SelectionHit } from '../helpers/chromeHitTest';
import { buildSelectionHitGeometry } from '../helpers/selectionHitGeometry';
import type { SnapGuideStore } from '../../render-core/SnapGuideStore';
import { hasMod } from '@repo/shared';
import { isModifierKeyEvent } from '../../shortcuts/matching';
import { markConstraintSizesCommitted } from '../constraintCommitCoordinator';

type TransformMode = 'resize' | 'scale' | 'rotate';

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
  startDescendants: Map<string, TransformSnapshot>;
  startBounds: { x: number; y: number; width: number; height: number };
  startCenter: Point;
  startAngle: number;
  /** Final updates map from the last pointermove — committed on pointerup. */
  lastUpdates: Map<string, Partial<TransformSnapshot>>;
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
   * Replaces the old `getPlugin('selection').hitTestHandles(...)` path, which only
   * worked under the PixiJS engine (where `SelectionRenderer` registered the
   * `'selection'` plugin AND stored the handle geometry as a draw side effect).
   * Under the forked render-core engine the `'selection'` plugin is the
   * `SelectionHandler` (no `hitTestHandles`), so handle-grab silently never started.
   * Sourcing the geometry here makes handle-grab work on BOTH backends.
   */
  private hitTestSelectionHandles(screenX: number, screenY: number): SelectionHit {
    const { selectedIds, hoveredId } = this.context.state.getSelection();
    if (selectedIds.size === 0) return null;
    const geometry = buildSelectionHitGeometry({
      selectedIds,
      graph: this.context.state.getGraph(),
      presence: this.context.presence,
      worldTransformCache: this.context.worldTransformCache,
      viewport: this.context.state.getViewport(),
      editingNodeId: this.context.state.getEditingState().nodeId,
      hoveredId,
    });
    return hitTestHandles(screenX, screenY, geometry);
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
    const hit = this.hitTestSelectionHandles(screenX, screenY);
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
      startAngle = Math.atan2(worldPoint.y - startCenter.y, worldPoint.x - startCenter.x);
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

    // A single constraining (frame/section), non-auto-layout container resizes
    // its OWN box but reflows its children by their per-child constraints.
    // Snapshot the subtree at gesture start so `applyTransform` previews that
    // reflow LIVE in presence — the same pure resolver the geometry projection runs
    // post-commit, so preview == commit. A group (forced to `scale` above) and
    // an auto-layout frame are both excluded.
    let constraintFrames: Map<string, ConstraintFrameSnapshot> | undefined;
    if (mode === 'resize' && startNodes.size === 1) {
      const [onlyId] = firstEntry(startNodes);
      const only = graph.getNode(onlyId);
      if (only) {
        const cfg = getParentingConfig(only);
        if (cfg.acceptsChildren && cfg.constrainsChildren && !hasAutoLayout(only)) {
          constraintFrames = captureConstraintFrames(graph, onlyId);
        }
      }
    }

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
      startDescendants,
      startBounds,
      startCenter,
      startAngle,
      lastUpdates: new Map(),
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

    const { mode, handle, startWorldCursor, startNodes, startDescendants, startBounds, startCenter, startAngle } =
      this.state;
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

    let updates: Map<string, Partial<TransformSnapshot>>;

    if ((mode === 'resize' || mode === 'scale') && handle) {
      const isSingle = startNodes.size === 1;
      const [firstId, firstSnap] = isSingle ? firstEntry(startNodes) : [null, null];

      if (mode === 'resize') {
        updates = isSingle
          ? new Map([[firstId!, computeResizeSingle(firstSnap!, handle, delta, { shift, alt })]])
          : computeResize(startNodes, startBounds, handle, delta, {
              shift,
              alt,
            });
      } else {
        updates = isSingle
          ? computeScaleSingle(firstId!, firstSnap!, handle, delta, { shift, alt }, startDescendants)
          : computeScale(startNodes, startCenter, handle, delta, startBounds, startDescendants, { shift, alt });
      }
    } else if (mode === 'rotate') {
      updates = computeRotate(startNodes, startCenter, startAngle, worldPoint, shift);
    } else {
      return;
    }

    // --- Snap logic (resize mode only, unrotated, no shift, no mod bypass) ---
    if (mode === 'resize' && handle && !shift && !snapBypass) {
      const snapRenderer = this.context.getPlugin<SnapGuideStore>('snap');
      const isSingle = startNodes.size === 1;

      if (isSingle) {
        const [firstId] = firstEntry(startNodes);
        const update = updates.get(firstId!)!;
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
          const graph = this.context.state.getGraph();
          const targets = getSnapTargets(graph, [firstId!]);
          const viewport = this.context.state.getViewport();
          const threshold = screenDistanceToWorld(SNAP_THRESHOLD, viewport);
          const snapResult = computeResizeSnap(resizedBounds, freeEdges, targets, threshold);

          updates.set(firstId!, {
            ...update,
            x: snapResult.bounds.x,
            y: snapResult.bounds.y,
            width: snapResult.bounds.width,
            height: snapResult.bounds.height,
          });
          snapRenderer?.setGuides(snapResult.guides);
        } else {
          snapRenderer?.clearGuides();
        }
      } else {
        // Skip snap if any selected node is rotated
        const hasRotated = [...startNodes.values()].some((s) => s.rotation !== 0);
        if (hasRotated) {
          snapRenderer?.clearGuides();
        } else {
          const graph = this.context.state.getGraph();

          // Compute the AABB of the resized result
          let minX = Infinity,
            minY = Infinity,
            maxX = -Infinity,
            maxY = -Infinity;
          for (const [id, partial] of updates) {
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

            for (const [id, partial] of updates) {
              if (!startNodes.has(id)) continue;
              const x = partial.x ?? 0;
              const y = partial.y ?? 0;
              const w = partial.width ?? 0;
              const h = partial.height ?? 0;
              updates.set(id, {
                ...partial,
                x: snapResult.bounds.x + (x - resizedBounds.x) * sx,
                y: snapResult.bounds.y + (y - resizedBounds.y) * sy,
                width: w * sx,
                height: h * sy,
              });
            }
          }

          snapRenderer?.setGuides(snapResult.guides);
        }
      }
    } else if (mode === 'resize') {
      // Shift held, no handle, or Ctrl/Cmd snap-bypass — clear guides (both the
      // Pixi draw and, via getGuides(), the chrome feed).
      this.context.getPlugin<SnapGuideStore>('snap')?.clearGuides();
    }

    // Auto-layout: strip resize on axes the parent's layout owns. Fill
    // sizing is driven by the layout engine, so a manual drag on those
    // axes would be overwritten by the next auto-layout projection.
    const graph = this.context.state.getGraph();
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

    // Round x/y/width/height in lastUpdates so the committed value matches what
    // was displayed during the drag. Rotation is intentionally NOT rounded.
    const roundedUpdates = new Map<string, Partial<TransformSnapshot>>();
    for (const [id, partial] of updates) {
      roundedUpdates.set(id, roundTransform(partial));
    }
    this.state.lastUpdates = roundedUpdates;

    // --- Frame constraint reflow (PREVIEW ONLY) ---
    // Resolve each constraining frame's children against its LIVE override size,
    // cascading into nested constraining frames. The LOCAL patches feed the
    // presence `overrides` map ONLY — never `lastUpdates` — so the commit path
    // is untouched and `SceneGeometrySystem` stays the single post-commit writer
    // (same resolver, same inputs → preview == commit, one write, no double
    // application).
    const constraintPatches = new Map<string, ConstraintPatch>();
    const constraintSizes = new Map<string, { width: number; height: number }>();
    if (this.state.constraintFrames && startNodes.size === 1) {
      const [rootId] = firstEntry(startNodes);
      const frames = this.state.constraintFrames;
      const cascade = (frameId: string, newSize: { width: number; height: number }): void => {
        const snap = frames.get(frameId);
        if (!snap) return;
        constraintSizes.set(frameId, newSize);
        const patches = resolveConstraints(snap.oldSize, newSize, snap.children);
        for (const [childId, patch] of patches) {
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
      const rootUpdate = roundedUpdates.get(rootId);
      const rootSnap = frames.get(rootId);
      if (rootUpdate && rootSnap) {
        cascade(rootId, {
          width: rootUpdate.width ?? rootSnap.oldSize.width,
          height: rootUpdate.height ?? rootSnap.oldSize.height,
        });
      }
    }
    this.state.lastConstraintPatches = constraintPatches;
    this.state.lastConstraintSizes = constraintSizes;

    // Presence source = the frame's own box + any group-scaled descendants
    // (both already rounded, from `roundedUpdates`) PLUS the preview-only
    // constraint child patches. Child patches are LOCAL partials for ids not in
    // `startNodes`, so the world-lift below handles them identically to a scaled
    // group descendant. Constraint children are tracked separately
    // (`constraintChildIds`) because their patches arrive RAW — they still need
    // the engine's write-time rounding applied so the preview equals the commit
    // (see the override loop).
    const presenceSource = new Map<string, Partial<TransformSnapshot>>(roundedUpdates);
    const constraintChildIds = new Set<string>();
    for (const [id, patch] of constraintPatches) {
      if (!presenceSource.has(id)) {
        presenceSource.set(id, patch);
        constraintChildIds.add(id);
      }
    }

    // Write presence overrides. A transform override carries the FULL transform
    // component (replace-semantics — see NodeComponentOverride): its x/y are WORLD,
    // its width/height/rotation LOCAL. The base is the node's COMMITTED transform —
    // WORLD x/y (from the transform cache) + LOCAL width/height/rotation — so any
    // field the gesture doesn't touch resolves to the committed value in the space
    // each reader expects. This matters for a `stretch` constraint child, whose
    // patch carries only `width`: its x/y must still land at the committed WORLD
    // position (the old sparse override achieved this via the reader's
    // `override.x ?? world.x` fallback, which a full transform can't rely on).
    // For the primary `startNodes` the partials are already in world space;
    // DESCENDANT and constraint-child partials are local to their parent so only
    // those lift to world (+ parent offset, an integer in this world model).
    const gesture = this.state.gesture;
    for (const [id, rawPartial] of presenceSource) {
      const node = graph.getNode(id);
      if (!node) continue;

      // A constraint child commits through `SceneGeometrySystem` →
      // `SceneGraph.updateComponent('transform', …)`, which rounds x/y/width/height
      // with the engine's `roundTransform` before storing. Its raw
      // `resolveConstraints` patch must therefore go through the SAME rounding
      // here, or a fractional resolved size (e.g. a `scale` child) would preview
      // at the raw value and snap ≤0.5px to the rounded committed value on
      // release. Rounding the LOCAL patch first, then lifting x/y by the (integer)
      // parent offset, makes the preview WORLD position identical to the committed
      // one by construction. The frame box + group descendants are already rounded.
      const partial = constraintChildIds.has(id) ? roundTransform(rawPartial) : rawPartial;

      const liftToWorld = !startNodes.has(id);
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
      if (partial.x !== undefined) transform.x = Math.round(partial.x + offset.x);
      if (partial.y !== undefined) transform.y = Math.round(partial.y + offset.y);
      if (partial.width !== undefined) transform.width = partial.width;
      if (partial.height !== undefined) transform.height = partial.height;
      if (partial.rotation !== undefined) transform.rotation = partial.rotation;

      // Preview on the presence overlay (the gesture's `kind` stamps the frame).
      // The committed graph is NEVER touched mid-drag; constraint children ride
      // presence too but are excluded from the commit body (see onPointerUp), so
      // SceneGeometrySystem stays their sole post-commit writer — no double-apply.
      gesture.preview({ kind: 'node', id, patch: { transform } });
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

    const { gesture, mode, startNodes, lastUpdates, lastConstraintPatches, lastConstraintSizes } = this.state;
    const label = mode === 'resize' ? 'Resize' : mode === 'rotate' ? 'Rotate' : 'Scale';

    // Wrap commit + cleanup in try/finally: a thrown AtomicError from a failing
    // atomic must not leave a stuck preview overlay or a handler that thinks the
    // gesture is still active. `gesture.cancel()` in the finally clears the
    // overlay whether the commit landed, threw, or was a no-op (no preview →
    // bare handle-click, no undo entry).
    try {
      // The finalize REPLACES the primitive's default `writeOverridesToGraph`:
      // the committed set is `lastUpdates` (the resized nodes) — which EXCLUDES
      // the preview-only constraint children accumulated in presence. Writing
      // only the frame box + group descendants keeps `SceneGeometrySystem` the sole
      // post-commit writer of the children (it reflows them off the parent's new
      // box), so they can't double-apply. `gesture.commit` skips the atomic
      // entirely when nothing was previewed, so a bare click adds no undo entry.
      await gesture.commit(label, (graph) => {
        for (const [id, partial] of lastUpdates) {
          const node = graph.getNode(id);
          if (!node) continue;

          const offset = startNodes.has(id) ? getParentWorldOffset(graph, node.parentId) : { x: 0, y: 0 };

          // Round x/y AFTER the offset subtraction so the persisted local
          // coordinates match the preview overlay's `Math.round(partial.x -
          // offset.x)` exactly. With a fractional parent world offset
          // (e.g. rotated ancestor), the rounded-pre-offset world value
          // minus an integer offset doesn't necessarily round to itself
          // post-subtraction — without this second round the user sees
          // integer x/y during the drag but the commit lands fractional.
          graph.updateComponent(id, 'transform', {
            ...(partial.x !== undefined && {
              x: Math.round(partial.x - offset.x),
            }),
            ...(partial.y !== undefined && {
              y: Math.round(partial.y - offset.y),
            }),
            ...(partial.width !== undefined && { width: partial.width }),
            ...(partial.height !== undefined && { height: partial.height }),
            ...(partial.rotation !== undefined && {
              rotation: partial.rotation,
            }),
          });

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
          if (graph.getNode(id)) graph.updateComponent(id, 'transform', patch);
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
    const hit = this.hitTestSelectionHandles(screenX, screenY);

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
