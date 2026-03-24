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
import { useSceneStore } from '@/store/scene';
import { useSelectionStore } from '@/store/selection';
import { useToolStore } from '@/store/tools';
import { tryReleaseFrameLock, useFrameLockStore } from '@/features/editor/locks';
import { getWorldTransform } from '@/utils/worldTransform';
import { getParentWorldOffset } from '@/utils/bounds';
import { hitTestTree } from '@/utils/hitTest';
import { FRAME_ENTER_DELAY } from '@/constants/canvas';
import { FrameEnterDwell } from '../helpers/FrameEnterDwell';
import { DropHighlight } from '../helpers/DropHighlight';
import { findDropTargetFrame } from '@/features/editor/hierarchy/findDropTargetFrame';
import type { CanvasInteraction, HandlerContext } from './CanvasInteraction';
import type { Bounds, Point } from '@repo/engine/geometry';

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
  private readonly dropHighlight = new DropHighlight();
  private readonly dwell = new FrameEnterDwell(
    FRAME_ENTER_DELAY,
    (bounds, excludeIds) => findDropTargetFrame(bounds, excludeIds, this.moveState?.nodeId),
  );

  private readonly ctx: HandlerContext;
  constructor(ctx: HandlerContext) { this.ctx = ctx; }

  onPointerDown(e: PointerEvent, worldPoint: Point, _canvasRect: DOMRect): boolean {
    if (useToolStore.getState().activeTool !== 'move') return false;

    const store = useSceneStore.getState();
    let nodeId: string | null = null;
    for (const rootId of [...store.rootIds].reverse()) {
      const hit = hitTestTree(rootId, worldPoint.x, worldPoint.y, store.nodes);
      if (hit) {
        nodeId = hit;
        break;
      }
    }
    if (!nodeId) return false;

    if (e.shiftKey) {
      useSelectionStore.getState().toggleSelect(nodeId);
    } else if (!useSelectionStore.getState().selectedIds.has(nodeId)) {
      useSelectionStore.getState().select(nodeId);
    }

    const node = store.nodes.get(nodeId);
    if (!node) return false;

    const worldPos = getWorldTransform(store.nodes, nodeId);
    const excludeIds = new Set([nodeId, ...store.getDescendants(nodeId).map((d) => d.id)]);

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

    const store = useSceneStore.getState();
    const node = store.nodes.get(nodeId);
    if (!node) return;

    const draggedBounds: Bounds = { x: targetWorldX, y: targetWorldY, width: node.width, height: node.height };
    const candidateParentId = findDropTargetFrame(draggedBounds, excludeIds, nodeId);
    const currentParentId = node.parentId;

    if (candidateParentId !== null && candidateParentId !== currentParentId) {
      // Hovering over a new frame — reset the dwell timer on every move so only
      // genuine stillness (no onPointerMove calls for FRAME_ENTER_DELAY ms) commits.
      this.dwell.schedule(candidateParentId, { nodeId, excludeIds });

      // Stay in current parent while waiting.
      const parentOffset = getParentWorldOffset(store.nodes, currentParentId);
      store.updateNode(nodeId, { x: targetWorldX - parentOffset.x, y: targetWorldY - parentOffset.y });
    } else {
      // Leaving a frame or moving within the same parent — immediate, no dwell.
      this.dwell.cancel();

      const enterLocked =
        candidateParentId !== currentParentId &&
        currentParentId !== null &&
        useFrameLockStore.getState().isEnterLocked(nodeId, currentParentId);

      // When enter-locked the node stays in currentParentId, so its local position
      // must be computed relative to that frame — not to candidateParentId.
      const effectiveParentId = enterLocked ? currentParentId : candidateParentId;
      const parentOffset = getParentWorldOffset(store.nodes, effectiveParentId);
      store.updateNode(nodeId, { x: targetWorldX - parentOffset.x, y: targetWorldY - parentOffset.y });

      if (candidateParentId !== currentParentId && !enterLocked) {
        store.moveNode(nodeId, candidateParentId);
      }
    }
  }

  onPointerUp(_e: PointerEvent): void {
    if (this.moveState) {
      // Flush any pending frame entry so releasing the mouse still enters the frame.
      this.dwell.flush();
      // Attempt to release the escape lock after each canvas drag.
      tryReleaseFrameLock(this.moveState.nodeId);
    }
    this.cleanup();
    this.ctx.dirtyTracker.dirtySelection = true;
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
