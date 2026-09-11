/**
 * Handles marquee (rubber-band) selection on the canvas.
 *
 * Claimed when the user presses empty space with the move tool active — empty
 * of ELEMENTS and outside every drawn selection box, whose interior is a drag
 * surface claimed ahead of this one (see `SelectionHandler`). Under Shift the
 * box is not offered, so a shift-press inside it still rubber-bands from here.
 * Tracks the drag rectangle in world space and selects every node whose
 * world bounds intersect it. Shift-click preserves the existing selection.
 * The rectangle itself is rendered by RenderLoop via the `marquee` getter
 * on SelectionHandler.
 */
import {
  getIntersectionArea,
  getNodeVisualBounds,
  marqueeOverlapsOutline,
  type Bounds,
  type Point,
} from '@repo/engine/geometry';
import { getHitTestConfig } from '@repo/engine/nodes';
import { nodeSceneTargets } from '@repo/engine/scene';
import type { SharedEngineContext } from '../../core/EnginePlugin';
import type { CanvasInteraction } from '../CanvasInteraction';
import { MIN_DRAG_THRESHOLD } from '../../config';
import { selectedNodeIds } from '../../selection/projectSceneSelection';
import { instanceAwareNodeBounds } from '../../selection/projectSceneSelection';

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

  private readonly context: SharedEngineContext;
  constructor(context: SharedEngineContext) {
    this.context = context;
  }

  getState(): MarqueeState | null {
    return this.state;
  }

  onPointerDown(
    e: PointerEvent,
    worldPoint: Point,
    _canvasRect: DOMRect,
  ): boolean {
    const { activeTool } = this.context.state.getActiveTool();
    if (activeTool !== 'move') return false;

    if (e.shiftKey) {
      this.previousSelection = new Set(
        selectedNodeIds(this.context.state.getSelection()),
      );
    } else {
      this.previousSelection = new Set();
      this.context.state.clearSelection();
    }

    this.state = {
      startX: worldPoint.x,
      startY: worldPoint.y,
      currentX: worldPoint.x,
      currentY: worldPoint.y,
    };
    this.context.requestRender();

    return true;
  }

  onPointerMove(
    _e: PointerEvent,
    worldPoint: Point,
    _canvasRect: DOMRect,
  ): void {
    if (!this.state) return;
    if (
      this.state.currentX === worldPoint.x &&
      this.state.currentY === worldPoint.y
    )
      return;
    this.state.currentX = worldPoint.x;
    this.state.currentY = worldPoint.y;
    this.updateSelection();
    this.context.requestRender();
  }

  onPointerUp(_e: PointerEvent): void {
    this.clear();
  }

  destroy(): void {
    this.clear();
  }

  private clear(): void {
    if (this.state === null) return;
    this.state = null;
    // Gesture-only chrome is not part of document/selection dirty tracking.
    // Publish its mutation through the same invalidation used by snap guides.
    this.context.requestRender();
  }

  private updateSelection(): void {
    if (!this.state) return;

    const mx = Math.min(this.state.startX, this.state.currentX);
    const my = Math.min(this.state.startY, this.state.currentY);
    const mw = Math.abs(this.state.currentX - this.state.startX);
    const mh = Math.abs(this.state.currentY - this.state.startY);

    if (mw < MIN_DRAG_THRESHOLD && mh < MIN_DRAG_THRESHOLD) return;

    const graph = this.context.state.getGraph();
    const nodeBounds = instanceAwareNodeBounds(
      {
        pageId: this.context.state.getActivePageId(),
        graph,
        components: this.context.state.getComponentIndex(),
      },
      (id) => getNodeVisualBounds(graph, id),
    );
    const marqueeBounds: Bounds = { x: mx, y: my, width: mw, height: mh };

    // Candidate pre-filter via the spatial index: search() returns every node
    // whose indexed AABB intersects the marquee rect. The index stores the
    // rotated visual AABB, which is a superset of getNodeVisualBounds(), so the
    // candidate set is a sound superset of the precise predicate below — a node
    // the brute-force scan would select can never be excluded. This turns the
    // per-move cost from O(n) into O(log n + k). (Same pattern as the hit-test
    // candidate filter in SelectionHandler / NodeDragInteraction.)
    const candidateIds = this.context.spatialIndex.search(marqueeBounds);
    const intersecting: string[] = [];

    for (const id of candidateIds) {
      const node = graph.getNode(id);
      if (!node) continue;
      const bounds = nodeBounds(id);
      const selected = getHitTestConfig(node).outlineOnly
        ? marqueeOverlapsOutline(bounds, marqueeBounds)
        : getIntersectionArea(bounds, marqueeBounds) > 0;
      if (selected) intersecting.push(id);
    }

    const merged = new Set(this.previousSelection);
    for (const id of intersecting) merged.add(id);
    this.context.state.select(nodeSceneTargets(merged));
  }
}
