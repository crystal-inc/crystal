/**
 * Handles dragging nodes across the canvas.
 *
 * - Hit-tests and resolves which node to drag (respects component hierarchy)
 * - Supports multi-selection drag (all selected nodes move together)
 * - Snaps to siblings using combined bounds of all dragged nodes
 * - Detects drop target frames with dwell-based absorption
 * - Alt+drag duplicates the node (or creates instance for components)
 */
import { getWorldTransform, getParentWorldOffset, getNodeWorldBounds } from '@repo/engine/geometry';
import { hasComponent } from '@repo/engine/nodes';
import { hitTest, findDropTargetFrame, resolveComponentHitTarget } from '@repo/engine/scene';
import type { Bounds, Point } from '@repo/engine/geometry';
import type { EngineContext } from '../../core/EnginePlugin';
import type { CanvasInteraction } from '../CanvasInteraction';
import { FrameEnterDwell } from '../helpers/FrameEnterDwell';
import { DropHighlight } from '../helpers/DropHighlight';
import { duplicateForDrag } from '../helpers/DuplicateOnDrag';
import { MultiSelectDrag } from '../helpers/MultiSelectDrag';
import { DragSnapHelper } from '../helpers/DragSnapHelper';
import { FRAME_ENTER_DELAY, DROP_OVERLAP_THRESHOLD } from '../../config';

interface MoveState {
  nodeId: string;
  cursorStartWorldX: number;
  cursorStartWorldY: number;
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

  private readonly context: EngineContext;
  constructor(context: EngineContext) {
    this.context = context;
    this.dropHighlight = new DropHighlight(context);
    this.multiSelect = new MultiSelectDrag();
    this.snap = new DragSnapHelper(context);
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

    const dragNodeId = this.resolveDragTarget(e, rawHitId, graph, state, worldPoint);
    if (!dragNodeId) return false;

    const activeGraph = state.getGraph();
    const worldPos = getWorldTransform(activeGraph, dragNodeId);
    const descendants = activeGraph.getDescendants(dragNodeId);

    this.moveState = {
      nodeId: dragNodeId,
      cursorStartWorldX: worldPoint.x,
      cursorStartWorldY: worldPoint.y,
      nodeStartWorldX: worldPos.x,
      nodeStartWorldY: worldPos.y,
      excludeIds: new Set([dragNodeId, ...descendants.map((d) => d.id)]),
    };

    this.multiSelect.init(dragNodeId, worldPoint, state);
    this.dropHighlight.start(dragNodeId);
    return true;
  }

  onPointerMove(e: PointerEvent, worldPoint: Point, _canvasRect: DOMRect): void {
    if (!this.moveState) return;

    const { nodeId, cursorStartWorldX, cursorStartWorldY, nodeStartWorldX, nodeStartWorldY, excludeIds } =
      this.moveState;

    let targetWorldX = nodeStartWorldX + (worldPoint.x - cursorStartWorldX);
    let targetWorldY = nodeStartWorldY + (worldPoint.y - cursorStartWorldY);

    const state = this.context.state;
    const graph = state.getGraph();
    const node = graph.getNode(nodeId);
    if (!node) return;

    // Snap using combined bounds of all dragged nodes
    if (!(e.metaKey || e.ctrlKey)) {
      const combinedBounds = this.multiSelect.computeCombinedBounds(
        { x: nodeStartWorldX, y: nodeStartWorldY }, worldPoint, graph,
      );
      const snapDelta = this.snap.computeSnap(combinedBounds, this.multiSelect.getAllDraggedIds(), graph);
      targetWorldX += snapDelta.dx;
      targetWorldY += snapDelta.dy;
    } else {
      this.snap.clearGuides();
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

  private cleanup(): void {
    this.dropHighlight.stop();
    this.snap.clearGuides();
    this.multiSelect.clear();
    this.moveState = null;
  }

  /** Resolve which node to drag, handle selection and alt+drag duplication. */
  private resolveDragTarget(
    e: PointerEvent, rawHitId: string,
    graph: ReturnType<EngineContext['state']['getGraph']>,
    state: EngineContext['state'],
    worldPoint: Point,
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

    // Alt+drag: duplicate
    let dragNodeId = nodeId;
    const dragNode = graph.getNode(nodeId);
    if (e.altKey && dragNode && !hasComponent(dragNode, 'instance')) {
      const newId = duplicateForDrag(this.context, nodeId);
      if (newId) dragNodeId = newId;
    }

    return graph.getNode(dragNodeId) ? dragNodeId : null;
  }
}
