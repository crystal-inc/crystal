/**
 * Handles dragging nodes across the canvas.
 *
 * - Hit-tests and resolves which node to drag (respects component hierarchy)
 * - Supports multi-selection drag (all selected nodes move together)
 * - Snaps to siblings using combined bounds of all dragged nodes
 * - Detects drop target frames with dwell-based absorption
 * - Alt+drag duplicates the node (or creates instance for components)
 *
 * Transform state flow (graph-mutation model):
 * - pointerdown: snapshot pre-drag state of every dragged node
 * - pointermove: mutate the SceneGraph live via `state.commitEphemeral` —
 *   writes use the 'drag' origin, which `Y.UndoManager` does NOT track.
 *   All consumers (canvas, layer tree, property panel, instance renderer)
 *   see the gesture in real time because the graph IS the truth.
 * - pointerup: take a post-drag snapshot, ephemeral-revert to the pre-drag
 *   snapshot, then `state.commit('Move', …)` reapplying the post-drag
 *   snapshot — so the whole gesture lands as a single labeled undo entry.
 * - pointercancel: ephemeral-revert only — no tracked commit, nothing in
 *   the undo stack.
 */
import { getParentWorldOffset, getNodeVisualBounds, screenDistanceToWorld, type Bounds, type Point } from '@repo/engine/geometry';
import { hitTest, findDropTargetContainer, findClickTarget, type SceneGraphLike } from '@repo/engine/scene';
import { hasComponent, type TransformComponent } from '@repo/engine/nodes';
import { maybeAbsorbAfterPlace } from '@repo/engine/operations';
import type { LayoutConfig } from '@repo/engine/layout';
import type { EngineContext } from '../../../core/EnginePlugin';
import type { CanvasStateProvider } from '../../../types';
import type { CanvasInteraction } from '../../CanvasInteraction';
import { FrameEnterDwell } from './FrameEnterDwell';
import { DropHighlight } from './DropHighlight';
import { AltDragDuplicator } from './AltDragDuplicator';
import { MultiSelectDrag } from './MultiSelectDrag';
import { DragSnapHelper } from './DragSnapHelper';
import { DragTracker } from '../../helpers/DragTracker';
import { hasMod } from '@repo/shared';
import { FRAME_ENTER_DELAY, DROP_OVERLAP_THRESHOLD, SLICE_OUTLINE_HIT_PX } from '../../../config';

/**
 * Per-node state captured at pointerdown (and re-captured at pointerup as
 * the post-drag snapshot). Used by `applySnapshot` to revert/reapply.
 */
interface DragNodeSnapshot {
  id: string;
  parentId: string | null;
  transform: TransformComponent;
}

interface MoveState {
  gestureId: string;
  nodeId: string;
  nodeStartWorldX: number;
  nodeStartWorldY: number;
  excludeIds: Set<string>;
  /** Target world x/y computed on the last pointermove. */
  lastTargetX: number;
  lastTargetY: number;
  /** Current preview parent for the primary dragged node (mirrors graph). */
  currentParentId: string | null;
  /** Pre-drag snapshot of every affected node for revert on pointerup/cancel. */
  preDragSnapshot: DragNodeSnapshot[];
  /**
   * Pre-drag sibling order for every parent that contains a dragged node.
   * Auto-layout reorder mutates childrenIds during pointermove; without this
   * the revert-then-reapply pair leaves siblings in their mid-drag order
   * and undo wouldn't actually undo the reorder. Keyed by parent id with
   * `'__root__'` standing in for the page root (null parent).
   */
  preDragSiblingOrder: Map<string, readonly string[]>;
}

const ROOT_PARENT_KEY = '__root__';

function newGestureId(): string {
  return `drag_${Math.random().toString(36).slice(2, 10)}`;
}

function snapshotNode(graph: SceneGraphLike, id: string): DragNodeSnapshot | null {
  const node = graph.getNode(id);
  if (!node) return null;
  return {
    id,
    parentId: node.parentId,
    transform: { ...node.components.transform },
  };
}

/**
 * Capture the current child order of every parent that contains any of
 * `nodeIds`. Used at pointerdown so the pointerup revert can restore the
 * original sibling order — auto-layout reorder mutates this per-tick.
 */
function snapshotSiblingOrder(
  graph: SceneGraphLike,
  nodeIds: readonly string[],
): Map<string, readonly string[]> {
  const result = new Map<string, readonly string[]>();
  const seenParents = new Set<string | null>();
  for (const id of nodeIds) {
    const node = graph.getNode(id);
    if (!node) continue;
    if (seenParents.has(node.parentId)) continue;
    seenParents.add(node.parentId);
    if (node.parentId === null) {
      result.set(ROOT_PARENT_KEY, [...graph.getRootIds()]);
    } else {
      result.set(node.parentId, graph.getChildren(node.parentId).map((c) => c.id));
    }
  }
  return result;
}

/**
 * Apply a drag snapshot back to the graph. Used for both the ephemeral
 * revert (pointerup / pointercancel) and the tracked reapply (pointerup).
 * Restores three things: each dragged node's parent, its transform, and
 * — critically for auto-layout — the original sibling order of every
 * affected parent.
 */
function applySnapshot(
  state: CanvasStateProvider,
  snapshot: readonly DragNodeSnapshot[],
  siblingOrder: Map<string, readonly string[]>,
): void {
  const graph = state.getGraph();
  for (const entry of snapshot) {
    const current = graph.getNode(entry.id);
    if (!current) continue;
    if (current.parentId !== entry.parentId) {
      state.moveNode(entry.id, entry.parentId);
    }
    state.updateComponent(entry.id, 'transform', entry.transform);
  }
  // Restore sibling order per affected parent. `reorderChildren` only
  // accepts a non-null parent id; for the root we fall back to explicit
  // `moveNode(id, null, i)` which re-computes each node's sys:index.
  for (const [parentKey, order] of siblingOrder) {
    if (parentKey === ROOT_PARENT_KEY) {
      for (let i = 0; i < order.length; i++) {
        const id = order[i]!;
        if (graph.getNode(id)?.parentId === null) state.moveNode(id, null, i);
      }
    } else {
      state.reorderChildren(parentKey, order);
    }
  }
}

export class NodeDragInteraction implements CanvasInteraction {
  private moveState: MoveState | null = null;
  private readonly dropHighlight: DropHighlight;
  private readonly dwell: FrameEnterDwell;
  private readonly multiSelect: MultiSelectDrag;
  private readonly snap: DragSnapHelper;
  private readonly altDuplicate: AltDragDuplicator;
  private readonly cursor = new DragTracker();

  private readonly context: EngineContext;
  constructor(context: EngineContext) {
    this.context = context;
    this.dropHighlight = new DropHighlight(context);
    this.multiSelect = new MultiSelectDrag();
    this.snap = new DragSnapHelper(context);
    this.altDuplicate = new AltDragDuplicator(context);
    this.dwell = new FrameEnterDwell(FRAME_ENTER_DELAY, (frameId) => {
      // Dwell fired — absorb the primary node into `frameId`. Live graph
      // mutation via ephemeral origin: every downstream consumer
      // (renderer, layer tree, instance cache, property panel) reacts
      // as if the node really moved, but UndoManager sees nothing.
      const ms = this.moveState;
      if (!ms) return;
      this.context.state.commitEphemeral(() => {
        this.context.state.moveNode(ms.nodeId, frameId);
        this.writePrimaryTransform(frameId);
      });
      ms.currentParentId = frameId;
      this.dropHighlight.set(frameId);
    });
  }

  private findDropTarget(draggedBounds: Bounds, excludeIds: Set<string>): string | null {
    const graph = this.context.state.getGraph();
    const { isEscapeLocked } = this.context.state.getLocks();
    const nodeId = this.moveState?.nodeId;
    return findDropTargetContainer(
      graph, draggedBounds, excludeIds, DROP_OVERLAP_THRESHOLD, isEscapeLocked, nodeId,
    );
  }

  onPointerDown(e: PointerEvent, worldPoint: Point, _canvasRect: DOMRect): boolean {
    const { activeTool } = this.context.state.getActiveTool();
    if (activeTool !== 'move') return false;

    const state = this.context.state;
    const graph = state.getGraph();

    const viewport = this.context.state.getViewport();
    const sliceTolerance = screenDistanceToWorld(SLICE_OUTLINE_HIT_PX, viewport);
    // A selected slice should be grabbable from its interior, not just its
    // dashed outline — pass the selection as `fullHitIds`.
    const { selectedIds } = state.getSelection();
    // Only nodes whose AABB contains the point can be the hit — feed the
    // spatial index's result so per-node bounds work stays O(candidates).
    const candidateIds = new Set(
      this.context.spatialIndex.search({ x: worldPoint.x, y: worldPoint.y, width: 0, height: 0 }),
    );
    const rawHitId = hitTest(
      graph,
      worldPoint,
      (id) => getNodeVisualBounds(graph, id),
      sliceTolerance,
      selectedIds,
      candidateIds,
    );
    if (!rawHitId) return false;

    const nodeId = this.resolveDragTarget(e, rawHitId, graph, state);
    if (!nodeId) return false;

    this.beginDrag(nodeId, worldPoint);

    // Alt+drag: arm with ALL selected nodes so the entire selection is
    // duplicated once the pointer crosses the drag threshold.
    if (e.altKey) {
      const { selectedIds } = state.getSelection();
      this.altDuplicate.arm([...selectedIds], nodeId, worldPoint);
    }
    return true;
  }

  onPointerMove(e: PointerEvent, worldPoint: Point, _canvasRect: DOMRect): void {
    if (!this.moveState) return;

    // Resolve pending alt-drag duplication once the pointer crosses threshold.
    // This creates new nodes — has to hit the graph with a normal tracked
    // origin so the duplication itself is undoable independent of the drag.
    if (this.altDuplicate.isPending) {
      const newId = this.altDuplicate.tryConsume(worldPoint);
      if (newId) this.swapDragTarget(newId, worldPoint);
      if (this.altDuplicate.isPending) return;
    }

    const drag = this.cursor.update(worldPoint);
    if (!drag) return;

    const { nodeId, nodeStartWorldX, nodeStartWorldY, excludeIds } = this.moveState;
    let targetWorldX = nodeStartWorldX + drag.dx;
    let targetWorldY = nodeStartWorldY + drag.dy;

    const state = this.context.state;
    const graph = state.getGraph();
    const node = graph.getNode(nodeId);
    if (!node) return;

    // Snap using combined bounds of all dragged nodes.
    if (!hasMod(e)) {
      const combinedBounds = this.multiSelect.computeCombinedBounds(
        { x: nodeStartWorldX, y: nodeStartWorldY }, worldPoint, graph,
      );
      const snapDelta = this.snap.computeSnap(combinedBounds, this.multiSelect.getAllDraggedIds(), graph);
      targetWorldX += snapDelta.dx;
      targetWorldY += snapDelta.dy;
    } else {
      this.snap.clearGuides();
    }

    // Auto-layout fast path: when the node's parent is an auto-layout
    // frame, drag reorders siblings along the layout axis instead of
    // free-positioning. The reorder runs inside `commitEphemeral` so
    // pointermove ticks stay out of the undo stack; pointerup's
    // revert-then-reapply still produces a single undo entry.
    const parentNode = node.parentId ? graph.getNode(node.parentId) : null;
    const parentLayout = parentNode?.components.children?.layout;
    if (parentLayout) {
      state.commitEphemeral(() => {
        this.reorderInAutoLayout(nodeId, targetWorldX, targetWorldY, node.parentId!, parentLayout, graph, state);
      });
      return;
    }
    const t = node.components.transform;
    const draggedBounds: Bounds = { x: targetWorldX, y: targetWorldY, width: t.width, height: t.height };
    const candidateParentId = this.findDropTarget(draggedBounds, excludeIds);

    this.moveState.lastTargetX = targetWorldX;
    this.moveState.lastTargetY = targetWorldY;

    // Dwell state machine — three cases, keyed on the relationship
    // between the pointer's candidate frame and the current graph parent.
    const current = this.moveState.currentParentId;
    if (candidateParentId === null && current !== null) {
      // Leaving the current frame to empty canvas — immediate reparent.
      // Entering takes dwell, leaving is instant (original UX).
      this.dwell.cancel();
      state.commitEphemeral(() => {
        state.moveNode(nodeId, null);
        this.writePrimaryTransform(null);
      });
      this.moveState.currentParentId = null;
      this.dropHighlight.set(null);
    } else if (candidateParentId !== null && candidateParentId !== current) {
      // Over a frame we're not currently inside — start/restart its dwell.
      // `schedule` cancels any prior timer, so the pointer has to sit
      // still for FRAME_ENTER_DELAY ms before the callback fires and
      // flips the parent. Quick pass-throughs never absorb.
      this.dwell.schedule(candidateParentId);
      // Still write live position under the current parent — the node
      // doesn't "enter" the candidate until dwell fires.
      state.commitEphemeral(() => this.writePrimaryTransform(current));
    } else {
      // Hovering within the current frame (or idling at root) — no new
      // candidate. Kill any leftover timer and update position in place.
      this.dwell.cancel();
      state.commitEphemeral(() => this.writePrimaryTransform(current));
    }

    // Secondary selected nodes track the primary's delta. They never
    // reparent; only their transforms move.
    const correctedDx = targetWorldX - nodeStartWorldX;
    const correctedDy = targetWorldY - nodeStartWorldY;
    if (this.multiSelect.getOtherDraggedIds().length > 0) {
      state.commitEphemeral(() => {
        this.multiSelect.commitMove(correctedDx, correctedDy, state);
      });
    }
  }

  async onPointerUp(e: PointerEvent): Promise<void> {
    if (!this.moveState) {
      this.cleanup();
      return;
    }

    const state = this.context.state;

    // pointercancel — revert ephemeral-only, no tracked commit. Nothing
    // lands in the undo stack; the scene snaps back to pre-drag.
    if (e.type === 'pointercancel') {
      this.dwell.cancel();
      state.commitEphemeral(() =>
        applySnapshot(state, this.moveState!.preDragSnapshot, this.moveState!.preDragSiblingOrder),
      );
      this.cleanup();
      return;
    }

    // If a dwell is still counting when the pointer lifts, fire it so
    // releasing the mouse inside a frame still absorbs into it.
    const flushedFrame = this.dwell.flush();
    if (flushedFrame !== null) {
      state.commitEphemeral(() => {
        state.moveNode(this.moveState!.nodeId, flushedFrame);
        this.writePrimaryTransform(flushedFrame);
      });
      this.moveState.currentParentId = flushedFrame;
    }

    // Snapshot the post-drag graph, then revert → reapply. The revert is
    // ephemeral (UndoManager ignores it); the reapply is tracked + labeled,
    // so UndoManager captures a single A→B delta representing the whole
    // gesture.
    const draggedIds = this.multiSelect.getAllDraggedIds();
    const graph = state.getGraph();
    const postDragSnapshot = draggedIds
      .map((id) => snapshotNode(graph, id))
      .filter((s): s is DragNodeSnapshot => s !== null);
    // Capture post-drag sibling order for every affected parent (drag may
    // have moved nodes into new frames, so use post-drag parents here).
    const postDragSiblingOrder = snapshotSiblingOrder(graph, draggedIds);

    state.commitEphemeral(() =>
      applySnapshot(state, this.moveState!.preDragSnapshot, this.moveState!.preDragSiblingOrder),
    );
    // Wrap commit + post-commit absorb in try/finally: a thrown AtomicError
    // from the commit must not leave the drag-lock acquired or the gesture
    // state stuck (which would refuse the next pointerdown).
    const nodeId = this.moveState.nodeId;
    try {
      // await ensures the atomic commit lands before maybeAbsorbAfterPlace
      // reads the updated graph — prevents post-gesture flicker.
      await state.commit('Move', () => applySnapshot(state, postDragSnapshot, postDragSiblingOrder));
      maybeAbsorbAfterPlace(state.getGraph(), nodeId);
    } finally {
      state.tryReleaseLock(nodeId);
      this.cleanup();
    }
  }

  destroy(): void {
    this.dwell.cancel();
    this.cleanup();
  }

  private reorderInAutoLayout(
    nodeId: string,
    worldX: number,
    worldY: number,
    parentId: string,
    layout: LayoutConfig,
    graph: ReturnType<EngineContext['state']['getGraph']>,
    state: EngineContext['state'],
  ): void {
    const parent = graph.getNode(parentId);
    if (!parent || !hasComponent(parent, 'children')) return;

    const siblings = graph.getChildIds(parentId);
    const isHorizontal = layout.mode === 'horizontal';
    const parentOffset = getParentWorldOffset(graph, parentId);

    // Convert world position to parent-local
    const localPos = isHorizontal
      ? worldX - parentOffset.x
      : worldY - parentOffset.y;

    // Find insertion index based on sibling midpoints
    let newIndex = siblings.length;
    for (let i = 0; i < siblings.length; i++) {
      const sibId = siblings[i]!;
      if (sibId === nodeId) continue;
      const sib = graph.getNode(sibId);
      if (!sib) continue;
      const t = sib.components.transform;
      const mid = isHorizontal ? t.x + t.width / 2 : t.y + t.height / 2;
      if (localPos < mid) {
        newIndex = i;
        break;
      }
    }

    // Reorder if position changed
    const currentIndex = siblings.indexOf(nodeId);
    if (currentIndex !== newIndex && currentIndex !== newIndex - 1) {
      const newOrder = siblings.filter((id) => id !== nodeId);
      const insertAt = Math.min(newIndex, newOrder.length);
      newOrder.splice(insertAt, 0, nodeId);
      state.reorderChildren(parentId, newOrder);
    }
  }

  private cleanup(): void {
    this.dropHighlight.set(null);
    this.snap.clearGuides();
    this.multiSelect.clear();
    this.altDuplicate.clear();
    this.cursor.end();
    this.moveState = null;
  }

  /**
   * Write the primary node's live transform under the given parent. The
   * local coords are computed against that parent's world offset so the
   * node lands at the cursor-target world position regardless of where
   * it currently sits in the hierarchy. Called from inside an ephemeral
   * transact (caller wraps).
   */
  private writePrimaryTransform(parentId: string | null): void {
    const ms = this.moveState;
    if (!ms) return;
    const graph = this.context.state.getGraph();
    const offset = getParentWorldOffset(graph, parentId);
    this.context.state.updateComponent(ms.nodeId, 'transform', {
      x: ms.lastTargetX - offset.x,
      y: ms.lastTargetY - offset.y,
    });
  }

  /** Set up moveState + helpers for dragging a given node from a pointer position. */
  private beginDrag(nodeId: string, worldPoint: Point): void {
    const graph = this.context.state.getGraph();
    const node = graph.getNode(nodeId);
    const worldPos = this.context.worldTransformCache.get(graph, nodeId);
    const descendants = graph.getDescendants(nodeId);

    this.multiSelect.init(nodeId, worldPoint, this.context.state);
    const draggedIds = [nodeId, ...this.multiSelect.getOtherDraggedIds()];
    const preDragSnapshot = draggedIds
      .map((id) => snapshotNode(graph, id))
      .filter((s): s is DragNodeSnapshot => s !== null);
    const preDragSiblingOrder = snapshotSiblingOrder(graph, draggedIds);

    this.moveState = {
      gestureId: newGestureId(),
      nodeId,
      nodeStartWorldX: worldPos.x,
      nodeStartWorldY: worldPos.y,
      excludeIds: new Set([nodeId, ...descendants.map((d) => d.id)]),
      lastTargetX: worldPos.x,
      lastTargetY: worldPos.y,
      currentParentId: node?.parentId ?? null,
      preDragSnapshot,
      preDragSiblingOrder,
    };

    this.cursor.begin(worldPoint);
    this.dropHighlight.set(null);
  }

  /** Swap the dragged node mid-gesture (used after alt-drag duplication). */
  private swapDragTarget(newNodeId: string, worldPoint: Point): void {
    this.dropHighlight.set(null);
    this.beginDrag(newNodeId, worldPoint);
  }

  /** Resolve which node to drag and update selection. */
  private resolveDragTarget(
    e: PointerEvent, rawHitId: string,
    graph: ReturnType<EngineContext['state']['getGraph']>,
    state: EngineContext['state'],
  ): string | null {
    const { selectedIds } = state.getSelection();

    // An already-selected node is grabbable from anywhere inside its bounds —
    // gives the user an obvious "drag the thing I just selected" affordance.
    // This also covers the case where a top-level frame is selected via its
    // label: the next pointerdown on its body grabs the frame for drag.
    const nodeId: string | null = selectedIds.has(rawHitId)
      ? rawHitId
      : findClickTarget(graph, rawHitId, selectedIds);

    if (!nodeId) return null;

    if (e.shiftKey) {
      state.toggleSelect(nodeId);
    } else if (!selectedIds.has(nodeId)) {
      state.select([nodeId]);
    }

    return graph.getNode(nodeId) ? nodeId : null;
  }
}
