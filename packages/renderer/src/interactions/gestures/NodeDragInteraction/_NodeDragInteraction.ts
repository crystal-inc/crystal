/**
 * Handles dragging nodes across the canvas.
 *
 * - Hit-tests and resolves which node to drag (respects component hierarchy)
 * - Supports multi-selection drag (all selected nodes move together)
 * - Snaps to siblings using combined bounds of all dragged nodes
 * - Detects drop target frames with dwell-based absorption
 * - Alt+drag duplicates the node (or creates instance for components)
 *
 * Transform state flow:
 * - pointerdown: capture start transforms, assign gestureId, seed presence
 * - pointermove: recompute targets, update presence (no graph writes)
 * - pointerup: commit one transaction with final transforms + reparent
 * - pointercancel: clear presence, no commit (gesture discarded)
 */
import { getParentWorldOffset, getNodeWorldBounds, type Bounds, type Point } from '@repo/engine/geometry';
import { hitTest, findDropTargetFrame, resolveComponentHitTarget } from '@repo/engine/scene';
import type { EngineContext } from '../../../core/EnginePlugin';
import type { NodeTransformOverride } from '../../../core/PresenceProvider';
import type { CanvasInteraction } from '../../CanvasInteraction';
import { FrameEnterDwell } from './FrameEnterDwell';
import { DropHighlight } from './DropHighlight';
import { AltDragDuplicator } from './AltDragDuplicator';
import { MultiSelectDrag } from './MultiSelectDrag';
import { DragSnapHelper } from './DragSnapHelper';
import { DragTracker } from '../../helpers/DragTracker';
import { hasMod } from '../../../shortcuts/matching';
import { FRAME_ENTER_DELAY, DROP_OVERLAP_THRESHOLD } from '../../../config';

interface MoveState {
  gestureId: string;
  nodeId: string;
  nodeStartWorldX: number;
  nodeStartWorldY: number;
  excludeIds: Set<string>;
  /** Target world x/y computed on the last pointermove. Read on pointerup to commit. */
  lastTargetX: number;
  lastTargetY: number;
  /** Frame we intend to reparent into on pointerup (after dwell fires or on commit). */
  pendingReparentId: string | null;
  /** True once the dwell timer fired, so pointerup should commit the reparent. */
  dwellFired: boolean;
}

function newGestureId(): string {
  return `drag_${Math.random().toString(36).slice(2, 10)}`;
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
      // Dwell fired — mark as eligible for commit and highlight. No graph writes.
      if (!this.moveState) return;
      this.moveState.pendingReparentId = frameId;
      this.moveState.dwellFired = true;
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
    // This is a one-shot side effect (clones nodes, creates instances) that
    // must still hit the graph mid-gesture — presence overrides only cover
    // continuous transform state, not creation.
    if (this.altDuplicate.isPending) {
      const newId = this.altDuplicate.tryConsume(worldPoint);
      if (newId) this.swapDragTarget(newId, worldPoint);
      // If still pending (below threshold), skip move work this frame.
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

    // Snap using combined bounds of all dragged nodes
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
    const currentParentId = node.parentId;

    // Track dwell for frame-entry absorption. Leaving a frame (candidate !==
    // current parent) is not immediate any more — we just mark pendingReparent
    // and let pointerup commit it.
    if (candidateParentId !== null && candidateParentId !== currentParentId) {
      this.dwell.schedule(candidateParentId);
      // Show highlight on pending candidate so users see the target as they hover.
      this.dropHighlight.set(candidateParentId);
      this.moveState.pendingReparentId = candidateParentId;
    } else if (candidateParentId === null && currentParentId !== null) {
      // Leaving current parent to root — commit on up.
      this.dwell.cancel();
      this.dropHighlight.set(null);
      this.moveState.pendingReparentId = null;
      this.moveState.dwellFired = true;
    } else {
      // candidate === current parent — staying put.
      this.dwell.cancel();
      this.dropHighlight.set(null);
      this.moveState.pendingReparentId = currentParentId;
      this.moveState.dwellFired = false;
    }

    this.moveState.lastTargetX = targetWorldX;
    this.moveState.lastTargetY = targetWorldY;

    // Move other selected nodes by the same snap-corrected delta
    const correctedDx = targetWorldX - nodeStartWorldX;
    const correctedDy = targetWorldY - nodeStartWorldY;

    // Presence overrides store LOCAL x/y (replacing node.components.transform.x).
    // During the gesture the node stays under its original parent in the scene
    // graph — we only reparent on commit — so local = worldTarget - parentOffset.
    const primaryParentOffset = getParentWorldOffset(graph, node.parentId);
    const overrides = new Map<string, NodeTransformOverride>();
    overrides.set(nodeId, {
      x: targetWorldX - primaryParentOffset.x,
      y: targetWorldY - primaryParentOffset.y,
    });
    this.multiSelect.collectOverrides(correctedDx, correctedDy, overrides, graph);

    const nodeIds = [nodeId, ...this.multiSelect.getOtherDraggedIds()];
    this.context.presence.setLocalPresence({
      gestureId: this.moveState.gestureId,
      kind: 'drag',
      nodeIds,
      overrides,
    });
  }

  onPointerUp(e: PointerEvent): void {
    if (!this.moveState) {
      this.cleanup();
      return;
    }

    // Pointer cancel — discard gesture, no commit.
    if (e.type === 'pointercancel') {
      this.context.presence.setLocalPresence(null);
      this.dwell.cancel();
      this.cleanup();
      return;
    }

    const { nodeId, nodeStartWorldX, nodeStartWorldY, lastTargetX, lastTargetY, pendingReparentId, dwellFired } = this.moveState;

    // Dwell may still be pending — if so, commit into that frame anyway.
    const flushedFrame = this.dwell.flush();
    const reparentTarget = dwellFired || flushedFrame !== null ? (flushedFrame ?? pendingReparentId) : null;

    const state = this.context.state;
    const graph = state.getGraph();
    const node = graph.getNode(nodeId);

    const dx = lastTargetX - nodeStartWorldX;
    const dy = lastTargetY - nodeStartWorldY;
    const hasMoved = dx !== 0 || dy !== 0;

    if (node && (hasMoved || reparentTarget !== null)) {
      state.commit('Move', () => {
        // Primary node
        if (reparentTarget !== null && node.parentId !== reparentTarget) {
          const parentOffset = getParentWorldOffset(graph, reparentTarget);
          state.updateComponent(nodeId, 'transform', {
            x: lastTargetX - parentOffset.x,
            y: lastTargetY - parentOffset.y,
          });
          state.moveNode(nodeId, reparentTarget);
        } else {
          const parentOffset = getParentWorldOffset(graph, node.parentId);
          state.updateComponent(nodeId, 'transform', {
            x: lastTargetX - parentOffset.x,
            y: lastTargetY - parentOffset.y,
          });
        }

        // Other selected nodes — commit their final world positions.
        this.multiSelect.commitMove(dx, dy, state);
      });
    }

    state.tryReleaseLock(nodeId);
    this.context.presence.setLocalPresence(null);
    this.cleanup();
  }

  destroy(): void {
    this.dwell.cancel();
    this.context.presence.setLocalPresence(null);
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

  /** Set up moveState + helpers for dragging a given node from a pointer position. */
  private beginDrag(nodeId: string, worldPoint: Point): void {
    const graph = this.context.state.getGraph();
    const worldPos = this.context.worldTransformCache.get(graph, nodeId);
    const descendants = graph.getDescendants(nodeId);

    this.moveState = {
      gestureId: newGestureId(),
      nodeId,
      nodeStartWorldX: worldPos.x,
      nodeStartWorldY: worldPos.y,
      excludeIds: new Set([nodeId, ...descendants.map((d) => d.id)]),
      lastTargetX: worldPos.x,
      lastTargetY: worldPos.y,
      pendingReparentId: null,
      dwellFired: false,
    };

    this.cursor.begin(worldPoint);
    this.multiSelect.init(nodeId, worldPoint, this.context.state);
    this.dropHighlight.set(null);

    // Seed presence so the renderer can immediately preview the dragged set
    // (useful when nothing has moved yet but other plugins want the gesture
    // to be visible).
    const nodeIds = [nodeId, ...this.multiSelect.getOtherDraggedIds()];
    this.context.presence.setLocalPresence({
      gestureId: this.moveState.gestureId,
      kind: 'drag',
      nodeIds,
      overrides: new Map(),
    });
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
