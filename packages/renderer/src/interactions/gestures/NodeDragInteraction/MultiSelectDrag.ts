import { getWorldTransform, getParentWorldOffset, type Point } from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { CanvasStateProvider } from '../../../types';
import type { NodeTransformOverride } from '../../../core/PresenceProvider';

/**
 * Tracks and moves other selected nodes during multi-selection drag.
 * Caches world-space start positions on init, applies cursor delta on move.
 *
 * During an in-flight gesture positions are written to presence overrides;
 * only on commit (pointerup) are they flushed to the SceneGraphLike.
 */
export class MultiSelectDrag {
  private startPositions = new Map<string, { x: number; y: number }>();
  private primaryId: string = '';
  private cursorStartX = 0;
  private cursorStartY = 0;

  init(primaryId: string, cursorStart: Point, state: CanvasStateProvider): void {
    this.primaryId = primaryId;
    this.cursorStartX = cursorStart.x;
    this.cursorStartY = cursorStart.y;
    this.startPositions.clear();

    const graph = state.getGraph();
    const { selectedIds } = state.getSelection();
    for (const id of selectedIds) {
      if (id === primaryId) continue;
      const wp = getWorldTransform(graph, id);
      this.startPositions.set(id, { x: wp.x, y: wp.y });
    }
  }

  /**
   * Write presence overrides (local x/y — presence overrides replace
   * node.components.transform.x which is parent-relative) for every
   * non-primary dragged node. The caller handles the primary node separately.
   */
  collectOverrides(
    dx: number,
    dy: number,
    overrides: Map<string, NodeTransformOverride>,
    graph: SceneGraphLike,
  ): void {
    for (const [id, startWorld] of this.startPositions) {
      const node = graph.getNode(id);
      if (!node) continue;
      const parentOffset = getParentWorldOffset(graph, node.parentId);
      overrides.set(id, {
        x: startWorld.x + dx - parentOffset.x,
        y: startWorld.y + dy - parentOffset.y,
      });
    }
  }

  /**
   * Flush the final drag delta to the graph. Call inside a commit() for all
   * non-primary dragged nodes (primary is handled by the caller).
   */
  commitMove(dx: number, dy: number, state: CanvasStateProvider): void {
    const graph = state.getGraph();

    for (const [id, startWorld] of this.startPositions) {
      const node = graph.getNode(id);
      if (!node) continue;
      const parentOffset = getParentWorldOffset(graph, node.parentId);
      state.updateComponent(id, 'transform', {
        x: startWorld.x + dx - parentOffset.x,
        y: startWorld.y + dy - parentOffset.y,
      });
    }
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

  /** Non-primary dragged IDs. */
  getOtherDraggedIds(): string[] {
    return [...this.startPositions.keys()];
  }

  clear(): void {
    this.startPositions.clear();
  }
}
