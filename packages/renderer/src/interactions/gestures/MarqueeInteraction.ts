/**
 * Handles marquee (rubber-band) selection on the canvas.
 *
 * Claimed when the user presses empty space with the move tool active — empty
 * of ELEMENTS and outside every drawn selection box, whose interior is a drag
 * surface claimed ahead of this one (see `SelectionHandler`). Under Shift the
 * box is not offered, so a shift-press inside it still rubber-bands from here.
 * Tracks the drag rectangle in world space. Childless nodes need overlap;
 * nodes with children require full enclosure, except coincident parent entry.
 * Shift-click preserves the existing selection.
 * The rectangle itself is rendered by RenderLoop via the `marquee` getter
 * on SelectionHandler.
 */
import {
  getIntersectionArea,
  getNodeVisualBounds,
  getNodeWorldCorners,
  marqueeOverlapsOutline,
  type Bounds,
  type Point,
} from '@repo/engine/geometry';
import { getHitTestConfig } from '@repo/engine/nodes';
import {
  collectTopLevelSceneTargets,
  nodeSceneTargets,
  sceneTargetKey,
  type SceneTarget,
  type SceneTargetKey,
} from '@repo/engine/scene';
import type { SharedEngineContext } from '../../core/EnginePlugin';
import type { CanvasInteraction } from '../CanvasInteraction';
import { exceedsDragThreshold } from '../helpers/DragTracker';
import { resolveGuardedBodyTarget } from '../helpers/parentEntryGuard';
import { countedResolveSceneTarget } from '../helpers/countedResolveSceneTarget';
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
  private previousSelection: readonly SceneTarget[] = [];
  private previousPrimaryKey: SceneTargetKey | null = null;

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

    this.previousPrimaryKey = e.shiftKey
      ? this.context.state.getSelection().primaryKey
      : null;
    if (e.shiftKey) {
      this.previousSelection = [
        ...this.context.state.getSelection().targets.values(),
      ];
    } else {
      this.previousSelection = [];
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
    this.previousSelection = [];
    this.previousPrimaryKey = null;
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

    if (!exceedsDragThreshold(mw, mh, this.context.state.getViewport().scale)) {
      return;
    }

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

    // The index is broad phase only; ancestor coverage requires a precise hit.
    const candidateIds = this.context.spatialIndex.search(marqueeBounds);
    const input = {
      pageId: this.context.state.getActivePageId(),
      graph,
      components: this.context.state.getComponentIndex(),
    };
    // A gesture snapshot can outlive document edits. Keep exact target identity
    // and resolve virtual paths against the live source, just like pruning.
    this.previousSelection = this.previousSelection.filter((target) =>
      target.kind === 'node'
        ? graph.getNode(target.nodeId) !== undefined
        : countedResolveSceneTarget({ ...input, target }) !== undefined,
    );
    const prior = new Set(this.previousSelection.map(sceneTargetKey));
    const hits = collectTopLevelSceneTargets(
      graph,
      [...this.previousSelection, ...nodeSceneTargets(candidateIds)],
      (target) => {
        if (prior.size > 0 && prior.has(sceneTargetKey(target))) return true;
        if (target.kind !== 'node') return false;
        const node = graph.getNode(target.nodeId);
        if (node === undefined) return false;
        if (getHitTestConfig(node).outlineOnly) {
          return marqueeOverlapsOutline(nodeBounds(target.nodeId), marqueeBounds);
        }
        // A partially covered container leaves its children reachable. Its
        // actual corners must all fit, including rotation and ancestor transforms.
        if (graph.getChildIds(node.id).length > 0) {
          const corners = getNodeWorldCorners(graph, node.id);
          return (
            corners !== null &&
            corners.every(
              ({ x, y }) => x >= mx && x <= mx + mw && y >= my && y <= my + mh,
            )
          );
        }
        return getIntersectionArea(nodeBounds(target.nodeId), marqueeBounds) > 0;
      },
    );
    // Only actual top-level marquee hits need the same coincident parent entry
    // as hover; enclosed containers already carry their covered descendants.
    const guardedHits = hits.map((target) => {
      if (target.kind === 'node' && !graph.getNode(target.nodeId)?.parentId)
        return target;
      return resolveGuardedBodyTarget(target, input, prior).target;
    });
    const selected = collectTopLevelSceneTargets(graph, guardedHits, () => true);
    const onlyPriorTargets =
      prior.size > 0 &&
      selected.every((target) => prior.has(sceneTargetKey(target)));
    const preferredPrimary = onlyPriorTargets
      ? this.previousPrimaryKey
      : undefined;
    const current = this.context.state.getSelection();
    if (
      this.previousSelection.length > 0 &&
      current.targets.size === selected.length
    ) {
      const keys = selected.map(sceneTargetKey);
      const primary =
        preferredPrimary != null && keys.includes(preferredPrimary)
          ? preferredPrimary
          : (keys.at(-1) ?? null);
      const currentKeys = current.targets.keys();
      if (
        current.primaryKey === primary &&
        keys.every((key) => currentKeys.next().value === key)
      )
        return;
    }
    this.context.state.select(selected, preferredPrimary);
  }
}
