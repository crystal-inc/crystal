import { Container } from 'pixi.js';
import { useSceneStore } from '@/store/scene';
import { useSelectionStore } from '@/store/selection';
import { useToolStore } from '@/store/tools';
import { useEscapeLockStore, tryReleaseEscapeLock, clearEscapeLockForNode } from '@/features/editor/locks';
import { getWorldTransform } from '@/utils/worldTransform';
import { getIntersectionArea, getNodeWorldBounds, getParentWorldOffset, overlapsFrame } from '@/utils/bounds';
import { hitTestTree } from '@/utils/hitTest';
import { FRAME_ENTER_DELAY, MIN_DRAG_THRESHOLD } from '@/constants/canvas';
import { FrameEnterDwell } from './helpers/FrameEnterDwell';
import type { DirtyTracker } from '../systems/DirtyTracker';
import type { NodeRegistry } from '../renderers/NodeRegistry';
import type { Bounds } from '@/types/geometry';
import { getWorldPoint } from '@/utils/coordinateTransform';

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

interface MarqueeState {
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
}

// --- Handler ---

export class InteractionHandler {
  contentLayer: Container;
  registry: NodeRegistry;
  dirtyTracker: DirtyTracker;
  moveState: MoveState | null = null;
  marquee: MarqueeState | null = null;
  handleKeyDown: (e: KeyboardEvent) => void;

  /**
   * Manages the 300 ms dwell before a dragged node is absorbed into a frame.
   * Entering is deferred; leaving is always immediate.
   */
  private readonly dwell = new FrameEnterDwell(
    FRAME_ENTER_DELAY,
    (bounds, excludeIds) => this.findDropTargetFrame(bounds, excludeIds),
  );

  private unsubscribeScene: (() => void) | null = null;

  constructor(contentLayer: Container, registry: NodeRegistry, dirtyTracker: DirtyTracker) {
    this.contentLayer = contentLayer;
    this.registry = registry;
    this.dirtyTracker = dirtyTracker;

    this.handleKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.key === 'Delete' || e.key === 'Backspace') {
        const selectedIds = useSelectionStore.getState().selectedIds;
        if (selectedIds.size > 0) {
          for (const id of selectedIds) {
            useSceneStore.getState().removeNode(id);
            clearEscapeLockForNode(id);
          }
          useSelectionStore.getState().clearSelection();
        }
      }
    };

    window.addEventListener('keydown', this.handleKeyDown);
  }

  // --- Coordinate helpers ---

  getWorldPoint(clientX: number, clientY: number, canvasRect: DOMRect): { x: number; y: number } {
    return getWorldPoint(clientX, clientY, canvasRect);
  }

  // --- Hit testing ---

  findNodeAtPoint(clientX: number, clientY: number, canvasRect: DOMRect): string | null {
    const { x, y } = this.getWorldPoint(clientX, clientY, canvasRect);
    const { nodes, rootIds } = useSceneStore.getState();

    for (const rootId of [...rootIds].reverse()) {
      const hit = hitTestTree(rootId, x, y, nodes);
      if (hit) return hit;
    }
    return null;
  }

  // --- Drop target resolution ---

  /**
   * Returns the deepest frame that overlaps the dragged bounds by >= DROP_OVERLAP_THRESHOLD.
   * Only frames are valid drop targets — regular shapes never become parents.
   */
  findDropTargetFrame(draggedBounds: Bounds, excludeIds: Set<string>): string | null {
    const { nodes, rootIds } = useSceneStore.getState();
    const draggedArea = draggedBounds.width * draggedBounds.height;
    if (draggedArea <= 0) return null;

    // Escape lock: a node that was dragged out of a frame via the layers panel gets a lock
    // on that frame. While the lock is active, we treat the frame as a non-target so the
    // node can't accidentally re-enter the frame just by moving near it on the canvas.
    // The lock is released in onPointerUp once the node is far enough outside the frame.
    const nodeId = this.moveState?.nodeId;
    const lockStore = useEscapeLockStore.getState();

    const search = (id: string, parentWorldX: number, parentWorldY: number): string | null => {
      const node = nodes.get(id);
      if (!node || !node.visible || excludeIds.has(id)) return null;
      if (nodeId && lockStore.isBlocked(nodeId, id)) return null; // skip the locked frame

      const nodeWorldX = parentWorldX + node.x;
      const nodeWorldY = parentWorldY + node.y;

      for (const childId of [...node.childrenIds].reverse()) {
        const result = search(childId, nodeWorldX, nodeWorldY);
        if (result) return result;
      }

      if (node.type !== 'frame') return null;

      const frameBounds = { x: nodeWorldX, y: nodeWorldY, width: node.width, height: node.height };
      return overlapsFrame(draggedBounds, frameBounds) ? id : null;
    };

    for (const rootId of [...rootIds].reverse()) {
      const result = search(rootId, 0, 0);
      if (result) return result;
    }
    return null;
  }

  // --- Pointer events ---

  onPointerDown(e: PointerEvent, canvasRect: DOMRect): void {
    const tool = useToolStore.getState().activeTool;
    if (tool !== 'move') return;

    const worldPoint = this.getWorldPoint(e.clientX, e.clientY, canvasRect);
    const nodeId = this.findNodeAtPoint(e.clientX, e.clientY, canvasRect);

    if (nodeId) {
      if (e.shiftKey) {
        useSelectionStore.getState().toggleSelect(nodeId);
      } else if (!useSelectionStore.getState().selectedIds.has(nodeId)) {
        useSelectionStore.getState().select(nodeId);
      }

      const store = useSceneStore.getState();
      const node = store.nodes.get(nodeId);
      if (node) {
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

        this.unsubscribeScene?.();
        this.unsubscribeScene = useSceneStore.subscribe((state, prevState) => {
          const curr = state.nodes.get(nodeId);
          const prev = prevState.nodes.get(nodeId);
          if (!curr || curr.parentId === prev?.parentId) return;
          const parentNode = curr.parentId ? state.nodes.get(curr.parentId) : null;
          useSelectionStore.getState().setDropTargetFrame(
            parentNode?.type === 'frame' ? curr.parentId : null,
          );
        });
      }
    } else {
      if (!e.shiftKey) {
        useSelectionStore.getState().clearSelection();
      }
      this.marquee = {
        startX: worldPoint.x,
        startY: worldPoint.y,
        currentX: worldPoint.x,
        currentY: worldPoint.y,
      };
    }
  }

  onPointerMove(e: PointerEvent, canvasRect: DOMRect): void {
    const worldPoint = this.getWorldPoint(e.clientX, e.clientY, canvasRect);

    if (this.moveState) {
      const { nodeId, cursorStartWorldX, cursorStartWorldY, nodeStartWorldX, nodeStartWorldY, excludeIds } =
        this.moveState;

      const targetWorldX = nodeStartWorldX + (worldPoint.x - cursorStartWorldX);
      const targetWorldY = nodeStartWorldY + (worldPoint.y - cursorStartWorldY);

      const store = useSceneStore.getState();
      const node = store.nodes.get(nodeId);
      if (!node) return;

      const draggedBounds: Bounds = { x: targetWorldX, y: targetWorldY, width: node.width, height: node.height };
      const candidateParentId = this.findDropTargetFrame(draggedBounds, excludeIds);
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

        const parentOffset = getParentWorldOffset(store.nodes, candidateParentId);
        store.updateNode(nodeId, { x: targetWorldX - parentOffset.x, y: targetWorldY - parentOffset.y });
        if (candidateParentId !== currentParentId) store.moveNode(nodeId, candidateParentId);
      }
    }

    if (this.marquee) {
      this.marquee.currentX = worldPoint.x;
      this.marquee.currentY = worldPoint.y;
      this.updateMarqueeSelection();
      this.dirtyTracker.dirtySelection = true;
    }
  }

  onPointerUp(): void {
    if (this.moveState) {
      // Flush any pending frame entry so releasing the mouse still enters the frame.
      this.dwell.flush();
      // Attempt to release the escape lock after each canvas drag.
      // All overlap math lives in tryReleaseEscapeLock — see store/escapeLock.ts.
      tryReleaseEscapeLock(this.moveState.nodeId);
    }

    this.unsubscribeScene?.();
    this.unsubscribeScene = null;
    useSelectionStore.getState().setDropTargetFrame(null);
    this.moveState = null;
    this.marquee = null;
    this.dirtyTracker.dirtySelection = true;
  }

  // --- Marquee selection ---

  updateMarqueeSelection(): void {
    if (!this.marquee) return;

    const mx = Math.min(this.marquee.startX, this.marquee.currentX);
    const my = Math.min(this.marquee.startY, this.marquee.currentY);
    const mw = Math.abs(this.marquee.currentX - this.marquee.startX);
    const mh = Math.abs(this.marquee.currentY - this.marquee.startY);

    if (mw < MIN_DRAG_THRESHOLD && mh < MIN_DRAG_THRESHOLD) return;

    const { nodes } = useSceneStore.getState();
    const marqueeBounds: Bounds = { x: mx, y: my, width: mw, height: mh };
    const intersecting: string[] = [];

    for (const [id] of nodes) {
      if (getIntersectionArea(getNodeWorldBounds(nodes, id), marqueeBounds) > 0) {
        intersecting.push(id);
      }
    }

    useSelectionStore.getState().selectMultiple(intersecting);
  }

  // --- Lifecycle ---

  destroy(): void {
    this.dwell.cancel();
    this.unsubscribeScene?.();
    useSelectionStore.getState().setDropTargetFrame(null);
    window.removeEventListener('keydown', this.handleKeyDown);
  }
}
