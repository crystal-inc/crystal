import type { CornerIndex } from '../../renderers/CornerRadiusRenderer';
import { useSceneStore } from '@/store/scene';
import { useSelectionStore } from '@/store/selection';
import { useViewportStore } from '@/store/viewport';
import { getWorldTransform } from '@/utils/worldTransform';
import type { Point } from '@repo/engine/geometry';
import type { CanvasInteraction, HandlerContext } from './CanvasInteraction';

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

export class CornerRadiusInteraction implements CanvasInteraction {
  private state: CornerRadiusState | null = null;
  private cursorSet = false;
  isActive = false;

  private readonly ctx: HandlerContext;
  constructor(ctx: HandlerContext) { this.ctx = ctx; }

  onPointerDown(e: PointerEvent, _worldPoint: Point, canvasRect: DOMRect): boolean {
    const screenX = e.clientX - canvasRect.left;
    const screenY = e.clientY - canvasRect.top;
    const hit = this.ctx.cornerRadiusRenderer.hitTest(screenX, screenY);
    if (!hit) return false;

    const selectedIds = useSelectionStore.getState().selectedIds;
    const nodeId = selectedIds.values().next().value!;
    const nodes = useSceneStore.getState().nodes;
    const node = nodes.get(nodeId);
    if (!node) return false;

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

    // Diagonal direction (corner → center), normalized
    const dx = cx - cornerScreenX;
    const dy = cy - cornerScreenY;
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
    this.ctx.dirtyTracker.dirtySelection = true;
    return true;
  }

  onPointerMove(e: PointerEvent, _worldPoint: Point, canvasRect: DOMRect): void {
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
    this.ctx.dirtyTracker.dirtySelection = true;
  }

  onHover(e: PointerEvent, canvasRect: DOMRect): void {
    const screenX = e.clientX - canvasRect.left;
    const screenY = e.clientY - canvasRect.top;
    const hit = this.ctx.cornerRadiusRenderer.hitTest(screenX, screenY);

    if (hit) {
      this.ctx.cursorManager.setTemporary('default');
      this.cursorSet = true;
    } else if (this.cursorSet) {
      this.ctx.cursorManager.resetTemporary();
      this.cursorSet = false;
    }
  }

  destroy(): void {
    this.state = null;
    this.isActive = false;
  }
}
