import { Container } from 'pixi.js';
import { useSceneStore } from '../../../store/scene';
import { useSelectionStore } from '../../../store/selection';
import { useToolStore } from '../../../store/tools';
import { useViewportStore } from '../../../store/viewport';
import type { DirtyTracker } from '../systems/DirtyTracker';
import type { NodeRegistry } from '../renderers/NodeRegistry';

interface MoveState {
  nodeId: string;
  startX: number;
  startY: number;
  nodeStartX: number;
  nodeStartY: number;
}

interface MarqueeState {
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
}

const MIN_DRAG_THRESHOLD = 2;

export class InteractionHandler {
  contentLayer: Container;
  registry: NodeRegistry;
  dirtyTracker: DirtyTracker;
  moveState: MoveState | null = null;
  marquee: MarqueeState | null = null;
  handleKeyDown: (e: KeyboardEvent) => void;

  constructor(contentLayer: Container, registry: NodeRegistry, dirtyTracker: DirtyTracker) {
    this.contentLayer = contentLayer;
    this.registry = registry;
    this.dirtyTracker = dirtyTracker;

    this.handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Delete' || e.key === 'Backspace') {
        const selectedIds = useSelectionStore.getState().selectedIds;
        if (selectedIds.size > 0) {
          for (const id of selectedIds) {
            useSceneStore.getState().removeNode(id);
          }
          useSelectionStore.getState().clearSelection();
        }
      }
    };

    window.addEventListener('keydown', this.handleKeyDown);
  }

  getWorldPoint(clientX: number, clientY: number, canvasRect: DOMRect): { x: number; y: number } {
    const viewport = useViewportStore.getState();
    return {
      x: (clientX - canvasRect.left - viewport.x) / viewport.scale,
      y: (clientY - canvasRect.top - viewport.y) / viewport.scale,
    };
  }

  hitTestTree(
    id: string,
    worldX: number,
    worldY: number,
    nodes: Map<string, any>,
  ): string | null {
    const node = nodes.get(id);
    if (!node || !node.visible) return null;

    const children = [...node.childrenIds].reverse();
    for (const childId of children) {
      const result = this.hitTestTree(childId, worldX, worldY, nodes);
      if (result) return result;
    }

    if (
      worldX >= node.x &&
      worldX <= node.x + node.width &&
      worldY >= node.y &&
      worldY <= node.y + node.height
    ) {
      return id;
    }
    return null;
  }

  findNodeAtPoint(clientX: number, clientY: number, canvasRect: DOMRect): string | null {
    const worldPoint = this.getWorldPoint(clientX, clientY, canvasRect);
    const nodes = useSceneStore.getState().nodes;

    const rootIds = [...useSceneStore.getState().rootIds].reverse();
    for (const rootId of rootIds) {
      const result = this.hitTestTree(rootId, worldPoint.x, worldPoint.y, nodes);
      if (result) return result;
    }
    return null;
  }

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

      const node = useSceneStore.getState().nodes.get(nodeId);
      if (node) {
        this.moveState = {
          nodeId,
          startX: worldPoint.x,
          startY: worldPoint.y,
          nodeStartX: node.x,
          nodeStartY: node.y,
        };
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
      const dx = worldPoint.x - this.moveState.startX;
      const dy = worldPoint.y - this.moveState.startY;
      useSceneStore.getState().updateNode(this.moveState.nodeId, {
        x: this.moveState.nodeStartX + dx,
        y: this.moveState.nodeStartY + dy,
      });
    }

    if (this.marquee) {
      this.marquee.currentX = worldPoint.x;
      this.marquee.currentY = worldPoint.y;
      this.updateMarqueeSelection();
      this.dirtyTracker.dirtySelection = true;
    }
  }

  onPointerUp(): void {
    this.moveState = null;
    this.marquee = null;
    this.dirtyTracker.dirtySelection = true;
  }

  updateMarqueeSelection(): void {
    if (!this.marquee) return;

    const mx = Math.min(this.marquee.startX, this.marquee.currentX);
    const my = Math.min(this.marquee.startY, this.marquee.currentY);
    const mw = Math.abs(this.marquee.currentX - this.marquee.startX);
    const mh = Math.abs(this.marquee.currentY - this.marquee.startY);

    if (mw < MIN_DRAG_THRESHOLD && mh < MIN_DRAG_THRESHOLD) return;

    const nodes = useSceneStore.getState().nodes;
    const intersecting: string[] = [];

    for (const [id, node] of nodes) {
      if (
        node.x < mx + mw &&
        node.x + node.width > mx &&
        node.y < my + mh &&
        node.y + node.height > my
      ) {
        intersecting.push(id);
      }
    }

    useSelectionStore.getState().selectMultiple(intersecting);
  }

  destroy(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
  }
}
