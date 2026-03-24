/**
 * Handles marquee (rubber-band) selection on the canvas.
 *
 * Claimed when the user clicks on empty space with the move tool active.
 * Tracks the drag rectangle in world space and selects every node whose
 * world bounds intersect it. Shift-click preserves the existing selection.
 * The rectangle itself is rendered by RenderLoop via the `marquee` getter
 * on InteractionHandler.
 */
import { useSceneStore } from '@/store/scene';
import { useSelectionStore } from '@/store/selection';
import { useToolStore } from '@/store/tools';
import { getIntersectionArea, getNodeWorldBounds } from '@repo/engine/geometry';
import { MIN_DRAG_THRESHOLD } from '@/constants/canvas';
import type { CanvasInteraction, HandlerContext } from './CanvasInteraction';
import type { Bounds, Point } from '@repo/engine/geometry';

export interface MarqueeState {
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
}

export class MarqueeInteraction implements CanvasInteraction {
  private state: MarqueeState | null = null;
  /** Selection snapshot from before the marquee started (for shift-drag union). */
  private previousSelection: Set<string> = new Set();

  getState(): MarqueeState | null {
    return this.state;
  }

  private readonly ctx: HandlerContext;
  constructor(ctx: HandlerContext) { this.ctx = ctx; }

  onPointerDown(e: PointerEvent, worldPoint: Point, _canvasRect: DOMRect): boolean {
    if (useToolStore.getState().activeTool !== 'move') return false;

    if (e.shiftKey) {
      this.previousSelection = new Set(useSelectionStore.getState().selectedIds);
    } else {
      this.previousSelection = new Set();
      useSelectionStore.getState().clearSelection();
    }

    this.state = {
      startX: worldPoint.x,
      startY: worldPoint.y,
      currentX: worldPoint.x,
      currentY: worldPoint.y,
    };

    return true;
  }

  onPointerMove(_e: PointerEvent, worldPoint: Point, _canvasRect: DOMRect): void {
    if (!this.state) return;
    this.state.currentX = worldPoint.x;
    this.state.currentY = worldPoint.y;
    this.updateSelection();
    this.ctx.dirtyTracker.dirtySelection = true;
  }

  onPointerUp(_e: PointerEvent): void {
    this.state = null;
    this.ctx.dirtyTracker.dirtySelection = true;
  }

  destroy(): void {
    this.state = null;
  }

  private updateSelection(): void {
    if (!this.state) return;

    const mx = Math.min(this.state.startX, this.state.currentX);
    const my = Math.min(this.state.startY, this.state.currentY);
    const mw = Math.abs(this.state.currentX - this.state.startX);
    const mh = Math.abs(this.state.currentY - this.state.startY);

    if (mw < MIN_DRAG_THRESHOLD && mh < MIN_DRAG_THRESHOLD) return;

    const graph = useSceneStore.getState().graph;
    const allNodes = graph.getAllNodes();
    const marqueeBounds: Bounds = { x: mx, y: my, width: mw, height: mh };
    const intersecting: string[] = [];

    for (const [id] of allNodes) {
      if (getIntersectionArea(getNodeWorldBounds(graph, id), marqueeBounds) > 0) {
        intersecting.push(id);
      }
    }

    const merged = new Set(this.previousSelection);
    for (const id of intersecting) merged.add(id);
    useSelectionStore.getState().setSelection(merged);
  }
}
