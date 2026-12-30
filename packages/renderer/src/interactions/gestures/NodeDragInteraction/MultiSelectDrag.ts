import {
  mapAffineBoxBounds,
  mapAffinePoint,
  nodeWorldAffine,
  type Affine2D,
  type Bounds,
  type Point,
} from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';

export interface DragStartBox {
  readonly world: Affine2D;
  readonly width: number;
  readonly height: number;
}

/**
 * Tracks other selected nodes during multi-selection drag.
 * Caches each non-primary node's world-space start position on init; the
 * owning gesture reads them via `getStartPositions()` to build per-node
 * presence translation overrides every frame (overlay model: no graph write).
 */
export class MultiSelectDrag {
  private startPositions = new Map<string, { x: number; y: number }>();
  /** Drawn geometry captured at the grab, replaced at every new drag. */
  private startBoxes = new Map<string, DragStartBox>();
  private cursorStartX = 0;
  private cursorStartY = 0;
  private startBounds: Bounds | null = null;
  private draggedIds: readonly string[] = [];
  private draggedIdSet = new Set<string>();
  private excludedIdSet = new Set<string>();

  /** `rootIds` holds `primaryId` too; the dragged ids keep its order. */
  init(
    primaryId: string,
    cursorStart: Point,
    rootIds: readonly string[],
    graph: SceneGraphLike,
  ): Point {
    this.cursorStartX = cursorStart.x;
    this.cursorStartY = cursorStart.y;
    this.startPositions.clear();
    this.startBoxes.clear();

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const captureBox = (id: string): Point => {
      const node = graph.getNode(id);
      if (!node) return { x: 0, y: 0 };
      const { width, height } = node.components.transform;
      const world = nodeWorldAffine(graph, id);
      this.startBoxes.set(id, { world, width, height });
      // The captured position is the origin of the box before its rotation.
      const center = mapAffinePoint(world, { x: width / 2, y: height / 2 });
      const x = center.x - width / 2;
      const y = center.y - height / 2;
      // Snapping measures the box the layer is DRAWN in, as its targets are
      // measured: a turned layer aligns by the edges the user sees.
      const drawn = mapAffineBoxBounds(world, width, height) ?? {
        x,
        y,
        width,
        height,
      };
      minX = Math.min(minX, drawn.x);
      minY = Math.min(minY, drawn.y);
      maxX = Math.max(maxX, drawn.x + drawn.width);
      maxY = Math.max(maxY, drawn.y + drawn.height);
      return { x, y };
    };
    const primaryStart = captureBox(primaryId);

    for (const id of rootIds) {
      if (id === primaryId) continue;
      this.startPositions.set(id, captureBox(id));
    }
    this.draggedIds = [...rootIds];
    this.draggedIdSet = new Set(rootIds);
    this.excludedIdSet.clear();
    for (const id of rootIds) {
      this.excludedIdSet.add(id);
      for (const descendant of graph.getDescendants(id)) {
        this.excludedIdSet.add(descendant.id);
      }
    }
    this.startBounds =
      minX === Infinity
        ? null
        : { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
    return primaryStart;
  }

  getStartBox(id: string): DragStartBox | undefined {
    return this.startBoxes.get(id);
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

  /** All dragged node IDs, the primary among them, in the order of `init`. */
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
    this.startBoxes.clear();
    this.startBounds = null;
    this.draggedIds = [];
    this.draggedIdSet.clear();
    this.excludedIdSet.clear();
  }
}
