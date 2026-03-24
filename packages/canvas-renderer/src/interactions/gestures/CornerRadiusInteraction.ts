import { getWorldTransform } from '@repo/engine/geometry';
import type { Point } from '@repo/engine/geometry';
import type { EngineContext } from '../../core/EnginePlugin';
import type { CanvasInteraction } from '../CanvasInteraction';
import type { CornerIndex, CornerRadiusHit } from '../../rendering/CornerRadiusRenderer';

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

  private readonly context: EngineContext;
  constructor(context: EngineContext) { this.context = context; }

  private getCornerRadiusRenderer() {
    return this.context.getRenderer<{ hitTest(x: number, y: number): CornerRadiusHit | null }>('cornerRadiusRenderer');
  }

  private getCursorManager() {
    return this.context.getRenderer<{ setTemporary(cursor: string): void; resetTemporary(): void }>('cursorManager');
  }

  onPointerDown(e: PointerEvent, _worldPoint: Point, canvasRect: DOMRect): boolean {
    const screenX = e.clientX - canvasRect.left;
    const screenY = e.clientY - canvasRect.top;
    const cornerRadiusRenderer = this.getCornerRadiusRenderer();
    if (!cornerRadiusRenderer) return false;
    const hit = cornerRadiusRenderer.hitTest(screenX, screenY);
    if (!hit) return false;

    const { selectedIds } = this.context.state.getSelection();
    const nodeId = selectedIds.values().next().value;
    if (!nodeId) return false;
    const graph = this.context.state.getGraph();
    const node = graph.getNode(nodeId);
    if (!node) return false;

    const viewport = this.context.state.getViewport();
    const world = getWorldTransform(graph, nodeId);
    const rad = (world.rotation * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);

    const t = node.components.transform;
    // Compute corner screen position
    const cx = (world.x + t.width / 2) * viewport.scale + viewport.x;
    const cy = (world.y + t.height / 2) * viewport.scale + viewport.y;
    const frac = CORNER_FRACS[hit.cornerIndex];
    const localX = (frac.x - 0.5) * t.width;
    const localY = (frac.y - 0.5) * t.height;
    const cornerScreenX = cx + (localX * cos - localY * sin) * viewport.scale;
    const cornerScreenY = cy + (localX * sin + localY * cos) * viewport.scale;

    // Diagonal direction (corner → center), normalized
    const dx = cx - cornerScreenX;
    const dy = cy - cornerScreenY;
    const len = Math.sqrt(dx * dx + dy * dy) || 1;

    const currentRadius = node.components.cornerRadius?.cornerRadius ?? 0;
    const perCorner = e.altKey || Array.isArray(currentRadius);

    this.state = {
      nodeId,
      cornerIndex: hit.cornerIndex,
      startRadius: currentRadius,
      cornerScreen: { x: cornerScreenX, y: cornerScreenY },
      diagNorm: { x: dx / len, y: dy / len },
      perCorner,
    };
    this.isActive = true;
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

    const viewport = this.context.state.getViewport();
    const graph = this.context.state.getGraph();
    const node = graph.getNode(nodeId);
    if (!node) return;

    const t = node.components.transform;
    const maxRadius = Math.min(t.width, t.height) / 2;
    const worldRadius = Math.max(0, Math.min(projected / (Math.SQRT2 * viewport.scale), maxRadius));
    const rounded = Math.round(worldRadius);

    if (perCorner) {
      const current = node.components.cornerRadius?.cornerRadius ?? 0;
      const arr: [number, number, number, number] = Array.isArray(current)
        ? [...current]
        : [current, current, current, current];
      arr[cornerIndex] = rounded;
      this.context.state.updateComponent(nodeId, 'cornerRadius', { cornerRadius: arr });
    } else {
      this.context.state.updateComponent(nodeId, 'cornerRadius', { cornerRadius: rounded });
    }
  }

  onPointerUp(): void {
    this.state = null;
    this.isActive = false;
  }

  onHover(e: PointerEvent, canvasRect: DOMRect): void {
    const screenX = e.clientX - canvasRect.left;
    const screenY = e.clientY - canvasRect.top;
    const cornerRadiusRenderer = this.getCornerRadiusRenderer();
    if (!cornerRadiusRenderer) return;
    const hit = cornerRadiusRenderer.hitTest(screenX, screenY);
    const cursorManager = this.getCursorManager();

    if (hit) {
      cursorManager?.setTemporary('default');
      this.cursorSet = true;
    } else if (this.cursorSet) {
      cursorManager?.resetTemporary();
      this.cursorSet = false;
    }
  }

  destroy(): void {
    this.state = null;
    this.isActive = false;
  }
}
