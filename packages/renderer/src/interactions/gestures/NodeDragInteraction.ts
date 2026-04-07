/**
 * Handles dragging a node across the canvas.
 *
 * Responsibilities:
 * - Hit-tests the scene on pointer down to claim the gesture when a node is clicked.
 * - Tracks the node's world-space position relative to the initial cursor offset so the
 *   node follows the cursor precisely even after reparenting.
 * - Detects overlapping frames and schedules absorption via FrameEnterDwell, using the
 *   configured dwell delay (FRAME_ENTER_DELAY). Leaving a frame is always immediate;
 *   entering requires deliberate stillness.
 * - Highlights the candidate frame via DropHighlight while the node is hovering over it.
 * - On pointer up, flushes any pending frame entry and releases the escape lock.
 */
import { getWorldTransform, getParentWorldOffset, getNodeWorldBounds } from '@repo/engine/geometry';
import { hasComponent } from '@repo/engine/nodes';
import { hitTest, findDropTargetFrame, isInsideComponent, resolveComponentHitTarget } from '@repo/engine/scene';
import { computeSnap, getSnapTargets, SNAP_THRESHOLD } from '@repo/engine/snapping';
import type { Bounds, Point } from '@repo/engine/geometry';
import type { EngineContext } from '../../core/EnginePlugin';
import type { CanvasInteraction } from '../CanvasInteraction';
import type { SnapRenderer } from '../../rendering/SnapRenderer';
import { FrameEnterDwell } from '../helpers/FrameEnterDwell';
import { DropHighlight } from '../helpers/DropHighlight';
import { duplicateForDrag } from '../helpers/DuplicateOnDrag';
import { FRAME_ENTER_DELAY, DROP_OVERLAP_THRESHOLD } from '../../config';

interface MoveState {
  nodeId: string;
  /** World-space cursor position at drag start */
  cursorStartWorldX: number;
  cursorStartWorldY: number;
  /** World-space node position at drag start — remains stable across reparents */
  nodeStartWorldX: number;
  nodeStartWorldY: number;
  /** Cached at drag start — descendants can't become parents of themselves */
  excludeIds: Set<string>;
}

export class NodeDragInteraction implements CanvasInteraction {
  private moveState: MoveState | null = null;
  private otherStartPositions: Map<string, { x: number; y: number }> | null = null;
  private readonly dropHighlight: DropHighlight;
  private readonly dwell: FrameEnterDwell;

  private readonly context: EngineContext;
  constructor(context: EngineContext) {
    this.context = context;
    this.dropHighlight = new DropHighlight(context);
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
      graph,
      draggedBounds,
      excludeIds,
      DROP_OVERLAP_THRESHOLD,
      isEscapeLocked,
      nodeId,
    );
  }

  onPointerDown(e: PointerEvent, worldPoint: Point, _canvasRect: DOMRect): boolean {
    const { activeTool } = this.context.state.getActiveTool();
    if (activeTool !== 'move') return false;

    const graph = this.context.state.getGraph();
    const rawHitId = hitTest(graph, worldPoint, (id) => getNodeWorldBounds(graph, id));
    if (!rawHitId) return false;

    const state = this.context.state;
    const { selectedIds } = state.getSelection();

    // Resolve which node to drag:
    // 1. If the raw hit is already selected → drag it directly
    // 2. If a selected node is an ancestor of the raw hit → drag the selected ancestor
    //    (e.g. ComponentSet selected via layers, click on variant drags the set)
    // 3. Otherwise → bubble up to nearest variant via resolveComponentHitTarget
    let nodeId = rawHitId;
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

    // Alt+drag: duplicate the node and drag the duplicate instead
    let dragNodeId = nodeId;
    const dragNode = graph.getNode(nodeId);
    if (e.altKey && dragNode && !hasComponent(dragNode, 'instance')) {
      const newId = duplicateForDrag(this.context, nodeId);
      if (newId) dragNodeId = newId;
    }

    const activeGraph = state.getGraph();
    const activeNode = activeGraph.getNode(dragNodeId);
    if (!activeNode) return false;

    const worldPos = getWorldTransform(activeGraph, dragNodeId);
    const descendants = activeGraph.getDescendants(dragNodeId);
    const excludeIds = new Set([dragNodeId, ...descendants.map((d) => d.id)]);

    this.moveState = {
      nodeId: dragNodeId,
      cursorStartWorldX: worldPoint.x,
      cursorStartWorldY: worldPoint.y,
      nodeStartWorldX: worldPos.x,
      nodeStartWorldY: worldPos.y,
      excludeIds,
    };

    // Cache world positions of other selected nodes for multi-selection drag
    const { selectedIds: currentSelected } = state.getSelection();
    this.otherStartPositions = new Map();
    for (const id of currentSelected) {
      if (id === dragNodeId) continue;
      const wp = getWorldTransform(activeGraph, id);
      this.otherStartPositions.set(id, { x: wp.x, y: wp.y });
    }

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

    const snapRenderer = this.context.getPlugin<SnapRenderer>('snap');
    const disableSnap = e.metaKey || e.ctrlKey;

    if (!disableSnap) {
      const { width, height } = node.components.transform;
      const movingBounds = { x: targetWorldX, y: targetWorldY, width, height };
      const siblings = getSnapTargets(graph, [nodeId]);
      const viewport = this.context.state.getViewport();
      const threshold = SNAP_THRESHOLD / viewport.scale;
      const snapResult = computeSnap(movingBounds, siblings, threshold);
      targetWorldX = snapResult.x;
      targetWorldY = snapResult.y;
      snapRenderer?.setGuides(snapResult.guides);
    } else {
      snapRenderer?.clearGuides();
    }

    const t = node.components.transform;
    const draggedBounds: Bounds = { x: targetWorldX, y: targetWorldY, width: t.width, height: t.height };
    const candidateParentId = this.findDropTarget(draggedBounds, excludeIds);
    const currentParentId = node.parentId;

    if (candidateParentId !== null && candidateParentId !== currentParentId) {
      // Hovering over a new frame — reset the dwell timer on every move so only
      // genuine stillness (no onPointerMove calls for FRAME_ENTER_DELAY ms) commits.
      this.dwell.schedule(candidateParentId, { nodeId, excludeIds });

      // Stay in current parent while waiting.
      const parentOffset = getParentWorldOffset(graph, currentParentId);
      state.updateComponent(nodeId, 'transform', { x: targetWorldX - parentOffset.x, y: targetWorldY - parentOffset.y });
      this.moveOtherSelected(state, graph, nodeId, worldPoint);
    } else {
      // Leaving a frame or moving within the same parent — immediate, no dwell.
      this.dwell.cancel();

      const { isEnterLocked } = state.getLocks();
      const enterLocked =
        candidateParentId !== currentParentId &&
        currentParentId !== null &&
        isEnterLocked(nodeId, currentParentId);

      // When enter-locked the node stays in currentParentId, so its local position
      // must be computed relative to that frame — not to candidateParentId.
      const effectiveParentId = enterLocked ? currentParentId : candidateParentId;
      const parentOffset = getParentWorldOffset(graph, effectiveParentId);
      state.updateComponent(nodeId, 'transform', { x: targetWorldX - parentOffset.x, y: targetWorldY - parentOffset.y });
      this.moveOtherSelected(state, graph, nodeId, worldPoint);

      if (candidateParentId !== currentParentId && !enterLocked) {
        state.moveNode(nodeId, candidateParentId);
      }
    }
  }

  /** Move all other selected nodes by the same cursor delta as the primary node. */
  private moveOtherSelected(
    state: EngineContext['state'],
    graph: ReturnType<EngineContext['state']['getGraph']>,
    primaryId: string,
    worldPoint: Point,
  ): void {
    if (!this.moveState) return;
    const { cursorStartWorldX, cursorStartWorldY } = this.moveState;
    const dx = worldPoint.x - cursorStartWorldX;
    const dy = worldPoint.y - cursorStartWorldY;
    const { selectedIds } = state.getSelection();

    for (const id of selectedIds) {
      if (id === primaryId) continue;
      const node = graph.getNode(id);
      if (!node) continue;
      const startWorld = this.otherStartPositions?.get(id);
      if (!startWorld) continue;
      const parentOffset = getParentWorldOffset(graph, node.parentId);
      state.updateComponent(id, 'transform', {
        x: startWorld.x + dx - parentOffset.x,
        y: startWorld.y + dy - parentOffset.y,
      });
    }
  }

  onPointerUp(_e: PointerEvent): void {
    if (this.moveState) {
      // Flush any pending frame entry so releasing the mouse still enters the frame.
      this.dwell.flush();
      // Conditionally release lock: escape lock clears only when node no longer
      // overlaps the frame, enter lock clears only when node overlaps the frame.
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
    this.context.getPlugin<SnapRenderer>('snap')?.clearGuides();
    this.moveState = null;
    this.otherStartPositions = null;
  }
}
