/**
 * Handles marquee (rubber-band) selection on the canvas.
 *
 * Claimed when the user presses empty space with the move tool active — empty
 * of ELEMENTS and outside every drawn selection box, whose interior is a drag
 * surface claimed ahead of this one (see `SelectionHandler`). Under Shift the
 * box is not offered, so a shift-press inside it still rubber-bands from here.
 * Tracks the drag rectangle in world space. Childless nodes need overlap;
 * nodes with children require full enclosure, except coincident parent entry.
 * A whole-frame hit makes other touched frames select as wholes too.
 * Shift-drag preserves the existing selection.
 * The rectangle itself is rendered by RenderLoop via the `marquee` getter
 * on SelectionHandler.
 */
import {
  getIntersectionArea,
  boundsOverlapQuad,
  getNodeStrokeOutsetPerSide,
  getNodeWorldCorners,
  marqueeOverlapsOutline,
  type Bounds,
  type Point,
} from '@repo/engine/geometry';
import { getHitTestConfig, isInertContainer } from '@repo/engine/nodes';
import {
  collectTopLevelSceneTargets,
  nodeSceneTargets,
  sceneTargetKey,
  type SceneTarget,
  type SceneGraphLike,
} from '@repo/engine/scene';
import type { SharedEngineContext } from '../../core/EnginePlugin';
import type { CanvasInteraction } from '../CanvasInteraction';
import { exceedsDragThreshold } from '../helpers/DragTracker';
import { resolveGuardedBodyTarget } from '../helpers/parentEntryGuard';
import { countedResolveSceneTarget } from '../helpers/countedResolveSceneTarget';
import { MarqueeSceneQuery } from '../helpers/MarqueeSceneQuery';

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
  private readonly sceneQuery: MarqueeSceneQuery;

  private readonly context: SharedEngineContext;
  constructor(context: SharedEngineContext) {
    this.context = context;
    this.sceneQuery = new MarqueeSceneQuery(context);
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
    this.sceneQuery.begin();

    if (e.shiftKey) {
      this.previousSelection = [
        ...this.context.state.getSelection().targets.values(),
      ];
    } else {
      this.previousSelection = [];
      this.context.state.clearSelection('preview');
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
    this.sceneQuery.destroy();
  }

  private clear(): void {
    this.sceneQuery.clear();
    if (this.state === null) return;
    this.state = null;
    this.previousSelection = [];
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

    const marqueeBounds: Bounds = { x: mx, y: my, width: mw, height: mh };
    const { graph, candidateIds, nodeBounds } =
      this.sceneQuery.query(marqueeBounds);
    const overlaps = (id: string): boolean => {
      const node = graph.getNode(id);
      if (node?.type === 'frame') {
        const corners = getNodeWorldCorners(
          graph,
          id,
          getNodeStrokeOutsetPerSide(node),
        );
        return corners !== null && boundsOverlapQuad(marqueeBounds, corners);
      }
      return getIntersectionArea(nodeBounds(id), marqueeBounds) > 0;
    };
    // The index is broad phase only; ancestor coverage requires a precise hit.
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
          return marqueeOverlapsOutline(
            nodeBounds(target.nodeId),
            marqueeBounds,
          );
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
        return overlaps(target.nodeId);
      },
    );
    // Only actual top-level marquee hits need the same coincident parent entry
    // as hover; enclosed containers already carry their covered descendants.
    const guardedHits = hits.map((target) => {
      if (target.kind === 'node' && !graph.getNode(target.nodeId)?.parentId)
        return target;
      return resolveGuardedBodyTarget(target, input, prior).target;
    });
    const selected = preferWholeMarqueeFrames(
      graph,
      collectTopLevelSceneTargets(graph, guardedHits, () => true),
      candidateIds,
      overlaps,
    );
    const current = this.context.state.getSelection();
    if (
      this.previousSelection.length > 0 &&
      current.targets.size === selected.length &&
      selected.every((target) => current.targets.has(sceneTargetKey(target)))
    )
      return;
    this.context.state.select(selected, 'preview');
  }
}

/** Apply frame preference only after ordinary, order-independent marquee hits. */
function preferWholeMarqueeFrames(
  graph: SceneGraphLike,
  selected: SceneTarget[],
  candidateIds: readonly string[],
  overlaps: (id: string) => boolean,
): SceneTarget[] {
  const ancestors = new Set<string>();
  const frames = new Set<string>();
  for (const target of selected) {
    const node =
      target.kind === 'node' ? graph.getNode(target.nodeId) : undefined;
    if (node?.type !== 'frame') continue;
    frames.add(node.id);
    // A selected nested frame must not promote itself into its outer frame.
    // Shared ancestor chains are visited once per query.
    let parentId = node.parentId;
    while (parentId !== null && !ancestors.has(parentId)) {
      ancestors.add(parentId);
      parentId = graph.getNode(parentId)?.parentId ?? null;
    }
  }
  if (frames.size === 0) return selected;

  const preferred = [...selected];
  for (const id of candidateIds) {
    if (frames.has(id)) continue;
    const node = graph.getNode(id);
    if (
      node?.type === 'frame' &&
      !isInertContainer(node) &&
      !ancestors.has(id) &&
      overlaps(id)
    ) {
      frames.add(id);
      preferred.push({ kind: 'node', nodeId: id });
    }
  }
  return preferred.length === selected.length
    ? selected
    : collectTopLevelSceneTargets(graph, preferred, () => true);
}
