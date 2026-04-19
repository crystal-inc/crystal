/**
 * Handles dragging nodes across the canvas.
 *
 * - Hit-tests and resolves which node to drag (respects component hierarchy)
 * - Supports multi-selection drag (all selected nodes move together)
 * - Snaps to siblings using combined bounds of all dragged nodes
 * - Detects drop target frames with dwell-based absorption
 * - Alt+drag duplicates the node (or creates instance for components)
 */
import { getParentWorldOffset, getNodeWorldBounds, type Bounds, type Point } from '@repo/engine/geometry';
import { hitTest, findDropTargetFrame, resolveComponentHitTarget } from '@repo/engine/scene';
import { hasComponent } from '@repo/engine/nodes';
import type { LayoutConfig } from '@repo/engine/layout';
import type { EngineContext } from '../../../core/EnginePlugin';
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
  nodeId: string;
  nodeStartWorldX: number;
  nodeStartWorldY: number;
  excludeIds: Set<string>;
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
    this.dwell = new FrameEnterDwell(
      context,
      FRAME_ENTER_DELAY,
      (bounds, excludeIds) => this.findDropTarget(bounds, excludeIds),
    );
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

    // Inside auto-layout: reorder instead of free-position
    const parentNode = node.parentId ? graph.getNode(node.parentId) : null;
    const parentLayout = parentNode?.components.children?.layout;
    if (parentLayout) {
      this.reorderInAutoLayout(nodeId, targetWorldX, targetWorldY, node.parentId!, parentLayout, graph, state);
      return;
    }

    // Apply position to primary node + handle drop target / reparent
    const t = node.components.transform;
    const draggedBounds: Bounds = { x: targetWorldX, y: targetWorldY, width: t.width, height: t.height };
    const candidateParentId = this.findDropTarget(draggedBounds, excludeIds);
    const currentParentId = node.parentId;

    if (candidateParentId !== null && candidateParentId !== currentParentId) {
      this.dwell.schedule(candidateParentId, { nodeId, excludeIds });
      const parentOffset = getParentWorldOffset(graph, currentParentId);
      state.updateComponent(nodeId, 'transform', { x: targetWorldX - parentOffset.x, y: targetWorldY - parentOffset.y });
    } else {
      this.dwell.cancel();
      const { isEnterLocked } = state.getLocks();
      const enterLocked = candidateParentId !== currentParentId
        && currentParentId !== null
        && isEnterLocked(nodeId, currentParentId);
      const effectiveParentId = enterLocked ? currentParentId : candidateParentId;
      const parentOffset = getParentWorldOffset(graph, effectiveParentId);
      state.updateComponent(nodeId, 'transform', { x: targetWorldX - parentOffset.x, y: targetWorldY - parentOffset.y });
      if (candidateParentId !== currentParentId && !enterLocked) {
        state.moveNode(nodeId, candidateParentId);
      }
    }

    // Move other selected nodes by the same snap-corrected delta
    const correctedDx = targetWorldX - nodeStartWorldX;
    const correctedDy = targetWorldY - nodeStartWorldY;
    this.multiSelect.move(correctedDx, correctedDy, state);
  }

  onPointerUp(_e: PointerEvent): void {
    if (this.moveState) {
      this.dwell.flush();
      this.context.state.tryReleaseLock(this.moveState.nodeId);
    }
    this.cleanup();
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

    const siblings = parent.components.children.childrenIds;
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
    this.dropHighlight.stop();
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
      nodeId,
      nodeStartWorldX: worldPos.x,
      nodeStartWorldY: worldPos.y,
      excludeIds: new Set([nodeId, ...descendants.map((d) => d.id)]),
    };

    this.cursor.begin(worldPoint);
    this.multiSelect.init(nodeId, worldPoint, this.context.state);
    this.dropHighlight.start(nodeId);
  }

  /** Swap the dragged node mid-gesture (used after alt-drag duplication). */
  private swapDragTarget(newNodeId: string, worldPoint: Point): void {
    this.dropHighlight.stop();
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
