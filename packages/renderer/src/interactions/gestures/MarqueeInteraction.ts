/**
 * Handles marquee (rubber-band) selection on the canvas.
 *
 * Claimed when the user presses empty space with the move tool active — empty
 * of ELEMENTS and outside every drawn selection box, whose interior is a drag
 * surface claimed ahead of this one (see `SelectionHandler`). Under Shift the
 * box is not offered, so a shift-press inside it still rubber-bands from here.
 * Tracks the drag rectangle in world space at the default pointing depth.
 * Closed containers need overlap; root workspaces require full enclosure.
 * A whole-frame hit makes other touched frames select as wholes too.
 * Shift-drag preserves the existing selection.
 * The rectangle itself is rendered by RenderLoop via the `marquee` getter
 * on SelectionHandler.
 */
import {
  getIntersectionArea,
  boundsOverlapQuad,
  getNodeWorldCorners,
  marqueeOverlapsOutline,
  type Bounds,
  type Point,
} from '@repo/engine/geometry';
import { getHitTestConfig, getParentingConfig } from '@repo/engine/nodes';
import {
  collectTopLevelSceneTargets,
  nodeSceneTargets,
  sceneTargetKey,
  type SceneGraphLike,
  type SceneTarget,
  type SceneTargetKey,
} from '@repo/engine/scene';
import type { SharedEngineContext } from '../../core/EnginePlugin';
import type { CanvasInteraction } from '../CanvasInteraction';
import { exceedsDragThreshold } from '../helpers/DragTracker';
import { resolveGuardedBodyTarget } from '../helpers/parentEntryGuard';
import { countedResolveSceneTarget } from '../helpers/countedResolveSceneTarget';
import { MarqueeSceneQuery } from '../helpers/MarqueeSceneQuery';
import { preferWholeMarqueeContainers } from '../helpers/marqueeSelectionPolicy';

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
  /** Authored revision last offered to the selection provider during this gesture. */
  private lastSelectionSource: {
    readonly graph: SceneGraphLike;
    readonly version: number;
  } | null = null;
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
    this.lastSelectionSource = null;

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
    this.lastSelectionSource = null;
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
    const {
      source,
      sourceVersion,
      graph,
      projectLayoutNode,
      candidateIds,
      nodeBounds,
      nodeCorners,
      selectionMode,
    } = this.sceneQuery.query(marqueeBounds);
    const overlaps = (id: string): boolean => {
      const node = graph.getNode(id);
      if (node && getParentingConfig(node).acceptsChildren) {
        const corners = nodeCorners(id);
        return corners !== null && boundsOverlapQuad(marqueeBounds, corners);
      }
      return getIntersectionArea(nodeBounds(id), marqueeBounds) > 0;
    };
    // The index is broad phase only; ancestor coverage requires a precise hit.
    const input = {
      projectLayoutNode,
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
    const hits = collectTopLevelSceneTargets(
      graph,
      nodeSceneTargets(candidateIds),
      (target) => {
        if (target.kind !== 'node') return false;
        const node = graph.getNode(target.nodeId);
        if (node === undefined) return false;
        const mode = selectionMode(node);
        if (mode === null) return false;
        if (getHitTestConfig(node).outlineOnly) {
          return marqueeOverlapsOutline(
            nodeBounds(target.nodeId),
            marqueeBounds,
          );
        }
        // Root workspaces retain full enclosure. Closed containers use overlap
        // at their own box; a deeper child's overflow cannot select its parent.
        if (mode === 'enclosure') {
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
    // Only actual top-level hits need coincident parent entry; enclosed
    // containers already carry their covered descendants.
    const defaultSelection: ReadonlySet<SceneTargetKey> = new Set();
    let guardChangedTargets = false;
    const guardedHits = hits.map((target) => {
      if (target.kind === 'node' && !graph.getNode(target.nodeId)?.parentId)
        return target;
      const guarded = resolveGuardedBodyTarget(
        target,
        input,
        defaultSelection,
        'marquee',
      ).target;
      guardChangedTargets ||= guarded !== target;
      return guarded;
    });
    const selected = preferWholeMarqueeContainers(
      graph,
      // Hits are already top-level. Repeat normalization only when a guard
      // changed their ancestry or an additive selection introduces other targets.
      this.previousSelection.length === 0 && !guardChangedTargets
        ? hits
        : collectTopLevelSceneTargets(
            graph,
            [...this.previousSelection, ...guardedHits],
            () => true,
          ),
      candidateIds,
      overlaps,
      selectionMode,
    );
    const current = this.context.state.getSelection();
    const lastSource = this.lastSelectionSource;
    const authoredSourceChanged =
      lastSource !== null &&
      (lastSource.graph !== source || lastSource.version !== sourceVersion);
    // An ordinary preview also lets the provider sample selected authored
    // values. Repeat that read after a document edit while keeping unchanged
    // pointer moves and additive selection on the duplicate-skip path.
    if (
      (this.previousSelection.length > 0 || !authoredSourceChanged) &&
      current.targets.size === selected.length &&
      selected.every((target) => current.targets.has(sceneTargetKey(target)))
    )
      return;
    this.context.state.select(selected, 'preview');
    this.lastSelectionSource = { graph: source, version: sourceVersion };
  }
}
