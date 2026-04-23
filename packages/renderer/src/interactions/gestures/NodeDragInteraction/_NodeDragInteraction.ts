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
import { getParentWorldOffset, getNodeWorldBounds, type Bounds, type Point } from '@repo/engine/geometry';
import { hitTest, findDropTargetFrame, resolveComponentHitTarget, type SceneGraphLike } from '@repo/engine/scene';
import type { TransformComponent } from '@repo/engine/nodes';
import type { EngineContext } from '../../../core/EnginePlugin';
import type { CanvasStateProvider } from '../../../types';
import type { CanvasInteraction } from '../../CanvasInteraction';
import { FrameEnterDwell } from './FrameEnterDwell';
import { DropHighlight } from './DropHighlight';
import { AltDragDuplicator } from './AltDragDuplicator';
import { MultiSelectDrag } from './MultiSelectDrag';
import { DragSnapHelper } from './DragSnapHelper';
import { DragTracker } from '../../helpers/DragTracker';
import { hasMod } from '../../../shortcuts/matching';
import { FRAME_ENTER_DELAY, DROP_OVERLAP_THRESHOLD } from '../../../config';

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
}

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
 * Apply a drag snapshot back to the graph. Used for both the ephemeral
 * revert (pointerup / pointercancel) and the tracked reapply (pointerup).
 * Reparents only if the current parent differs — avoids spurious moveNode
 * calls that would clobber sibling order when no reparent actually happened.
 */
function applySnapshot(state: CanvasStateProvider, snapshot: readonly DragNodeSnapshot[]): void {
  const graph = state.getGraph();
  for (const entry of snapshot) {
    const current = graph.getNode(entry.id);
    if (!current) continue;
    if (current.parentId !== entry.parentId) {
      state.moveNode(entry.id, entry.parentId);
    }
    state.updateComponent(entry.id, 'transform', entry.transform);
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
    return findDropTargetFrame(
      graph, draggedBounds, excludeIds, DROP_OVERLAP_THRESHOLD, isEscapeLocked, nodeId,
    );
  }

  onPointerDown(e: PointerEvent, worldPoint: Point, _canvasRect: DOMRect): boolean {
    const { activeTool } = this.context.state.getActiveTool();
    if (activeTool !== 'move') return false;

    const state = this.context.state;
    const graph = state.getGraph();

    const rawHitId = hitTest(graph, worldPoint, (id) => getNodeWorldBounds(graph, id));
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

  onPointerUp(e: PointerEvent): void {
    if (!this.moveState) {
      this.cleanup();
      return;
    }

    const state = this.context.state;

    // pointercancel — revert ephemeral-only, no tracked commit. Nothing
    // lands in the undo stack; the scene snaps back to pre-drag.
    if (e.type === 'pointercancel') {
      this.dwell.cancel();
      state.commitEphemeral(() => applySnapshot(state, this.moveState!.preDragSnapshot));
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

    state.commitEphemeral(() => applySnapshot(state, this.moveState!.preDragSnapshot));
    state.commit('Move', () => applySnapshot(state, postDragSnapshot));

    state.tryReleaseLock(this.moveState.nodeId);
    this.cleanup();
  }

  destroy(): void {
    this.dwell.cancel();
    this.cleanup();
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

    // 1. Raw hit already selected → drag it
    // 2. Selected ancestor → drag ancestor (e.g. ComponentSet from layers)
    // 3. Otherwise → bubble up to variant
    let nodeId: string;
    if (selectedIds.has(rawHitId)) {
      nodeId = rawHitId;
    } else {
      const selectedAncestor = graph.getAncestors(rawHitId).find((a) => selectedIds.has(a.id));
      nodeId = selectedAncestor ? selectedAncestor.id : resolveComponentHitTarget(graph, rawHitId);
    }

    if (e.shiftKey) {
      state.toggleSelect(nodeId);
    } else if (!selectedIds.has(nodeId)) {
      state.select([nodeId]);
    }

    return graph.getNode(nodeId) ? nodeId : null;
  }
}
