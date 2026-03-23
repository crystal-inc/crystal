import type { CornerRadiusRenderer, CornerIndex } from '../renderers/CornerRadiusRenderer';
import type { DirtyTracker } from '../systems/DirtyTracker';
import type { CursorManager } from '../systems/CursorManager';
import { useSceneStore } from '@/store/scene';
import { useSelectionStore } from '@/store/selection';
import { useViewportStore } from '@/store/viewport';
import { getWorldTransform } from '@/utils/worldTransform';
import type { Point } from '@/types/geometry';

interface CornerRadiusState {
  nodeId: string;
  cornerIndex: CornerIndex;
  startRadius: number | [number, number, number, number];
  cornerScreen: Point;
  diagNorm: Point;
  perCorner: boolean;
}

/** Corner positions as fractions of (width, height): TL, TR, BR, BL */
const CORNER_FRACS: [Point, Point, Point, Point] = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
];

export class CornerRadiusHandler {
  private renderer: CornerRadiusRenderer;
  private dirtyTracker: DirtyTracker;
  private cursorManager: CursorManager;
  private state: CornerRadiusState | null = null;
  private cursorSet = false;

  isActive = false;

  constructor(renderer: CornerRadiusRenderer, dirtyTracker: DirtyTracker, cursorManager: CursorManager) {
    this.renderer = renderer;
    this.dirtyTracker = dirtyTracker;
    this.cursorManager = cursorManager;
  }

  shouldHandle(clientX: number, clientY: number, canvasRect: DOMRect): boolean {
    const screenX = clientX - canvasRect.left;
    const screenY = clientY - canvasRect.top;
    return this.renderer.hitTest(screenX, screenY) !== null;
  }

  updateCursor(clientX: number, clientY: number, canvasRect: DOMRect): void {
    const screenX = clientX - canvasRect.left;
    const screenY = clientY - canvasRect.top;
    const hit = this.renderer.hitTest(screenX, screenY);

    if (hit) {
      this.cursorManager.setTemporary('default');
      this.cursorSet = true;
    } else if (this.cursorSet) {
      this.cursorManager.resetTemporary();
      this.cursorSet = false;
    }
  }

  onPointerDown(e: PointerEvent, canvasRect: DOMRect): void {
    const screenX = e.clientX - canvasRect.left;
    const screenY = e.clientY - canvasRect.top;
    const hit = this.renderer.hitTest(screenX, screenY);
    if (!hit) return;

    const selectedIds = useSelectionStore.getState().selectedIds;
    const nodeId = selectedIds.values().next().value!;
    const nodes = useSceneStore.getState().nodes;
    const node = nodes.get(nodeId);
    if (!node) return;

    const viewport = useViewportStore.getState();
    const world = getWorldTransform(nodes, nodeId);
    const rad = (world.rotation * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);

    // Compute corner screen position
    const cx = (world.x + node.width / 2) * viewport.scale + viewport.x;
    const cy = (world.y + node.height / 2) * viewport.scale + viewport.y;
    const frac = CORNER_FRACS[hit.cornerIndex];
    const localX = (frac.x - 0.5) * node.width;
    const localY = (frac.y - 0.5) * node.height;
    const cornerScreenX = cx + (localX * cos - localY * sin) * viewport.scale;
    const cornerScreenY = cy + (localX * sin + localY * cos) * viewport.scale;

    // Compute center screen position
    const centerScreenX = cx;
    const centerScreenY = cy;

    // Diagonal direction (corner → center), normalized
    const dx = centerScreenX - cornerScreenX;
    const dy = centerScreenY - cornerScreenY;
    const len = Math.sqrt(dx * dx + dy * dy) || 1;

    const perCorner = e.altKey || Array.isArray(node.styles.cornerRadius);

    this.state = {
      nodeId,
      cornerIndex: hit.cornerIndex,
      startRadius: node.styles.cornerRadius,
      cornerScreen: { x: cornerScreenX, y: cornerScreenY },
      diagNorm: { x: dx / len, y: dy / len },
      perCorner,
    };
    this.isActive = true;
  }

  onPointerMove(e: PointerEvent, canvasRect: DOMRect): void {
    if (!this.state) return;

    const screenX = e.clientX - canvasRect.left;
    const screenY = e.clientY - canvasRect.top;

    const { nodeId, cornerIndex, cornerScreen, diagNorm, perCorner } = this.state;

    // Project cursor onto the diagonal
    const cursorDx = screenX - cornerScreen.x;
    const cursorDy = screenY - cornerScreen.y;
    const projected = cursorDx * diagNorm.x + cursorDy * diagNorm.y;

    const viewport = useViewportStore.getState();
    const nodes = useSceneStore.getState().nodes;
    const node = nodes.get(nodeId);
    if (!node) return;

    const maxRadius = Math.min(node.width, node.height) / 2;
    // projected is screen-space distance along diagonal.
    // In local space, handle offset along each axis = r, so diagonal distance = r * sqrt(2).
    // In screen: r * sqrt(2) * viewport.scale. So: r = projected / (sqrt(2) * viewport.scale)
    const worldRadius = Math.max(0, Math.min(projected / (Math.SQRT2 * viewport.scale), maxRadius));
    const rounded = Math.round(worldRadius);

    if (perCorner) {
      const current = node.styles.cornerRadius;
      const arr: [number, number, number, number] = Array.isArray(current)
        ? [...current]
        : [current, current, current, current];
      arr[cornerIndex] = rounded;
      useSceneStore.getState().updateStyles(nodeId, { cornerRadius: arr });
    } else {
      useSceneStore.getState().updateStyles(nodeId, { cornerRadius: rounded });
    }
  }

  onPointerUp(): void {
    this.state = null;
    this.isActive = false;
    this.dirtyTracker.dirtySelection = true;
  }

  destroy(): void {
    this.state = null;
    this.isActive = false;
  }
}
