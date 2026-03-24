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
import { hitTest, findDropTargetFrame } from '@repo/engine/scene';
import type { Bounds, Point } from '@repo/engine/geometry';
import type { EngineContext } from '../../core/EnginePlugin';
import type { CanvasInteraction } from '../CanvasInteraction';
import { FrameEnterDwell } from '../helpers/FrameEnterDwell';
import { DropHighlight } from '../helpers/DropHighlight';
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
    const nodeId = hitTest(graph, worldPoint, (id) => getNodeWorldBounds(graph, id));
    if (!nodeId) return false;

    const state = this.context.state;
    if (e.shiftKey) {
      state.toggleSelect(nodeId);
    } else if (!state.getSelection().selectedIds.has(nodeId)) {
      state.select([nodeId]);
    }

    const node = graph.getNode(nodeId);
    if (!node) return false;

    const worldPos = getWorldTransform(graph, nodeId);
    const descendants = graph.getDescendants(nodeId);
    const excludeIds = new Set([nodeId, ...descendants.map((d) => d.id)]);

    this.moveState = {
      nodeId,
      cursorStartWorldX: worldPoint.x,
      cursorStartWorldY: worldPoint.y,
      nodeStartWorldX: worldPos.x,
      nodeStartWorldY: worldPos.y,
      excludeIds,
    };

    this.dropHighlight.start(nodeId);
    return true;
  }

  onPointerMove(_e: PointerEvent, worldPoint: Point, _canvasRect: DOMRect): void {
    if (!this.moveState) return;

    const { nodeId, cursorStartWorldX, cursorStartWorldY, nodeStartWorldX, nodeStartWorldY, excludeIds } =
      this.moveState;

    const targetWorldX = nodeStartWorldX + (worldPoint.x - cursorStartWorldX);
    const targetWorldY = nodeStartWorldY + (worldPoint.y - cursorStartWorldY);

    const state = this.context.state;
    const graph = state.getGraph();
    const node = graph.getNode(nodeId);
    if (!node) return;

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

      if (candidateParentId !== currentParentId && !enterLocked) {
        state.moveNode(nodeId, candidateParentId);
      }
    }
  }

  onPointerUp(_e: PointerEvent): void {
    if (this.moveState) {
      // Flush any pending frame entry so releasing the mouse still enters the frame.
      this.dwell.flush();
      // Attempt to release the escape lock after each canvas drag.
      const { nodeId } = this.moveState;
      const graph = this.context.state.getGraph();
      const node = graph.getNode(nodeId);
      if (node?.parentId) {
        // Clear enter lock now that drag is complete
        this.context.state.clearLock(nodeId);
      }
    }
    this.cleanup();
  }

  destroy(): void {
    this.dwell.cancel();
    this.cleanup();
  }

  private cleanup(): void {
    this.dropHighlight.stop();
    this.moveState = null;
  }
}
