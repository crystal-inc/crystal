import {
  getWorldTransform,
  type Bounds,
  type Point,
} from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { CanvasStateProvider } from '../../../types';
import { selectedNodeIds } from '../../../selection/projectSceneSelection';

/**
 * Tracks other selected nodes during multi-selection drag.
 * Caches each non-primary node's world-space start position on init; the
 * owning gesture reads them via `getStartPositions()` to build per-node
 * presence translation overrides every frame (overlay model — no graph write).
 */
export class MultiSelectDrag {
  private startPositions = new Map<string, { x: number; y: number }>();
  private cursorStartX = 0;
  private cursorStartY = 0;
  private startBounds: Bounds | null = null;
  private draggedIds: readonly string[] = [];
  private draggedIdSet = new Set<string>();
  private excludedIdSet = new Set<string>();

  init(
    primaryId: string,
    cursorStart: Point,
    state: CanvasStateProvider,
    graph: SceneGraphLike = state.getGraph(),
    primaryStartWorld = getWorldTransform(graph, primaryId),
  ): void {
    this.cursorStartX = cursorStart.x;
    this.cursorStartY = cursorStart.y;
    this.startPositions.clear();
    const draggedIds = [primaryId];

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const includeBounds = (
      id: string,
      worldPosition: { x: number; y: number },
    ): void => {
      const node = graph.getNode(id);
      if (!node) return;
      const transform = node.components.transform;
      minX = Math.min(minX, worldPosition.x);
      minY = Math.min(minY, worldPosition.y);
      maxX = Math.max(maxX, worldPosition.x + transform.width);
      maxY = Math.max(maxY, worldPosition.y + transform.height);
    };
    includeBounds(primaryId, primaryStartWorld);

    const selectedIds = selectedNodeIds(state.getSelection());
    for (const id of selectedIds) {
      if (id === primaryId) continue;
      const wp = getWorldTransform(graph, id);
      this.startPositions.set(id, { x: wp.x, y: wp.y });
      draggedIds.push(id);
      includeBounds(id, wp);
    }
    this.draggedIds = draggedIds;
    this.draggedIdSet = new Set(draggedIds);
    this.excludedIdSet.clear();
    for (const id of draggedIds) {
      this.excludedIdSet.add(id);
      for (const descendant of graph.getDescendants(id)) {
        this.excludedIdSet.add(descendant.id);
      }
    }
    this.startBounds =
      minX === Infinity
        ? null
        : { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
  }

  /**
   * Non-primary dragged nodes' cached world-space start positions. The gesture
   * reads these to build per-node presence translation overrides each frame.
   */
  getStartPositions(): ReadonlyMap<string, { x: number; y: number }> {
    return this.startPositions;
  }

  /** Compute combined world-space bounds of all dragged nodes at target positions. */
  computeCombinedBounds(cursor: Point): {
    x: number;
    y: number;
    width: number;
    height: number;
  } {
    if (!this.startBounds) {
      throw new Error(
        'MultiSelectDrag must be initialized before reading bounds',
      );
    }
    const dx = cursor.x - this.cursorStartX;
    const dy = cursor.y - this.cursorStartY;
    return {
      x: this.startBounds.x + dx,
      y: this.startBounds.y + dy,
      width: this.startBounds.width,
      height: this.startBounds.height,
    };
  }

  /** All dragged node IDs (primary + others). */
  getAllDraggedIds(): readonly string[] {
    return this.draggedIds;
  }

  hasDraggedId(id: string): boolean {
    return this.draggedIdSet.has(id);
  }

  /** Every dragged root and descendant; none may become a drop target. */
  getExcludedIds(): ReadonlySet<string> {
    return this.excludedIdSet;
  }

  clear(): void {
    this.startPositions.clear();
    this.startBounds = null;
    this.draggedIds = [];
    this.draggedIdSet.clear();
    this.excludedIdSet.clear();
  }
}
