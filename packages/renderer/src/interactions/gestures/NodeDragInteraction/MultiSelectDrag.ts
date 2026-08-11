import { getWorldTransform, type Point } from '@repo/engine/geometry';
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
  private primaryId: string = '';
  private cursorStartX = 0;
  private cursorStartY = 0;

  init(
    primaryId: string,
    cursorStart: Point,
    state: CanvasStateProvider,
    graph: SceneGraphLike = state.getGraph(),
  ): void {
    this.primaryId = primaryId;
    this.cursorStartX = cursorStart.x;
    this.cursorStartY = cursorStart.y;
    this.startPositions.clear();

    const selectedIds = selectedNodeIds(state.getSelection());
    for (const id of selectedIds) {
      if (id === primaryId) continue;
      const wp = getWorldTransform(graph, id);
      this.startPositions.set(id, { x: wp.x, y: wp.y });
    }
  }

  /**
   * Non-primary dragged nodes' cached world-space start positions. The gesture
   * reads these to build per-node presence translation overrides each frame.
   */
  getStartPositions(): ReadonlyMap<string, { x: number; y: number }> {
    return this.startPositions;
  }

  /** Compute combined world-space bounds of all dragged nodes at target positions. */
  computeCombinedBounds(
    primaryStartWorld: { x: number; y: number },
    cursor: Point,
    graph: SceneGraphLike,
  ): { x: number; y: number; width: number; height: number } {
    const dx = cursor.x - this.cursorStartX;
    const dy = cursor.y - this.cursorStartY;

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;

    // Primary node
    const primaryNode = graph.getNode(this.primaryId);
    if (primaryNode) {
      const tx = primaryStartWorld.x + dx;
      const ty = primaryStartWorld.y + dy;
      minX = Math.min(minX, tx);
      minY = Math.min(minY, ty);
      maxX = Math.max(maxX, tx + primaryNode.components.transform.width);
      maxY = Math.max(maxY, ty + primaryNode.components.transform.height);
    }

    // Other selected nodes
    for (const [id, startWorld] of this.startPositions) {
      const node = graph.getNode(id);
      if (!node) continue;
      const tx = startWorld.x + dx;
      const ty = startWorld.y + dy;
      minX = Math.min(minX, tx);
      minY = Math.min(minY, ty);
      maxX = Math.max(maxX, tx + node.components.transform.width);
      maxY = Math.max(maxY, ty + node.components.transform.height);
    }

    return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
  }

  /** All dragged node IDs (primary + others). */
  getAllDraggedIds(): string[] {
    return [this.primaryId, ...this.startPositions.keys()];
  }

  clear(): void {
    this.startPositions.clear();
  }
}
