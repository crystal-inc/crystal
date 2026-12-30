/**
 * Handles marquee (rubber-band) selection on the canvas.
 *
 * Claimed when the user presses empty space with the move tool active: empty
 * of ELEMENTS and outside every drawn selection box, whose interior is a drag
 * surface claimed ahead of this one (see `SelectionHandler`). Under Shift the
 * box is not offered, so a shift-press inside it still rubber-bands from here.
 * Tracks the drag rectangle in world space at the default pointing depth.
 * Closed containers need overlap; root workspaces require full enclosure.
 * A whole-frame hit makes other touched frames select as wholes too.
 * Shift-drag preserves the existing selection. Holding Cmd/Ctrl (checked on
 * every move) reaches the deepest layers at any depth instead.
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
import { normalizeCanvasModifiers } from '@repo/shared';
import {
  getHitTestConfig,
  getParentingConfig,
  type BaseNode,
} from '@repo/engine/nodes';
import {
  collectTopLevelSceneTargets,
  inPaintOrder,
  type SceneGraphLike,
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
import { MarqueeSceneQuery } from '../helpers/MarqueeSceneQuery';
import {
  collectDeepestMarqueeHits,
  preferWholeMarqueeContainers,
} from '../helpers/marqueeSelectionPolicy';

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
  /** Cmd/Ctrl held on the latest pointer event: pick layers at any depth. */
  private deep = false;
  private readonly sceneQuery: MarqueeSceneQuery;

  private readonly context: SharedEngineContext;
  constructor(context: SharedEngineContext) {
    this.context = context;
    this.sceneQuery = new MarqueeSceneQuery(context);
  }

  getState(): MarqueeState | null {
    return this.state;
  }

  /**
   * `clickTarget` is what the press selects until the marquee travels: a
   * Cmd/Ctrl press on a top-level frame's background still selects that frame
   * on a click, and becomes a deep marquee once dragged.
   */
  onPointerDown(
    e: PointerEvent,
    worldPoint: Point,
    _canvasRect: DOMRect,
    clickTarget?: SceneTarget,
  ): boolean {
    const { activeTool } = this.context.state.getActiveTool();
    if (activeTool !== 'move') return false;
    this.sceneQuery.begin();
    this.deep = normalizeCanvasModifiers(e).primary;

    if (e.shiftKey) {
      this.previousSelection = [
        ...this.context.state.getSelection().targets.values(),
      ];
    } else {
      this.previousSelection = [];
      if (clickTarget) this.context.state.select([clickTarget], 'preview');
      else this.context.state.clearSelection('preview');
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
    e: PointerEvent,
    worldPoint: Point,
    _canvasRect: DOMRect,
  ): void {
    if (!this.state) return;
    const deep = normalizeCanvasModifiers(e).primary;
    if (
      this.state.currentX === worldPoint.x &&
      this.state.currentY === worldPoint.y &&
      this.deep === deep
    )
      return;
    this.deep = deep;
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
    this.deep = false;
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
    const hitsNode = (
      node: BaseNode,
      mode: 'overlap' | 'enclosure',
    ): boolean => {
      if (getHitTestConfig(node).outlineOnly) {
        return marqueeOverlapsOutline(nodeBounds(node.id), marqueeBounds);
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
      return overlaps(node.id);
    };
    if (this.deep) {
      const deepHits = collectDeepestMarqueeHits(graph, candidateIds, hitsNode);
      this.publish(
        graph,
        this.previousSelection.length === 0
          ? deepHits
          : collectTopLevelSceneTargets(
              graph,
              [...this.previousSelection, ...deepHits],
              () => true,
            ),
      );
      return;
    }
    const hits = collectTopLevelSceneTargets(
      graph,
      nodeSceneTargets(candidateIds),
      (target) => {
        if (target.kind !== 'node') return false;
        const node = graph.getNode(target.nodeId);
        if (node === undefined) return false;
        const mode = selectionMode(node);
        if (mode === null) return false;
        return hitsNode(node, mode);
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
    this.publish(graph, selected);
  }

  private publish(graph: SceneGraphLike, hits: readonly SceneTarget[]): void {
    // Normalize coverage and parent entry first. Surviving Shift targets are
    // the original objects, in the original prefix, including virtual paths.
    // Only the new hits come from the unordered spatial indexes.
    let prefix = 0;
    if (this.previousSelection.length) {
      const previous = new Set(this.previousSelection);
      while (prefix < hits.length && previous.has(hits[prefix]!)) prefix++;
    }
    let selected = hits;
    if (hits.length - prefix > 1) {
      const fresh = inPaintOrder(
        graph,
        prefix ? hits.slice(prefix) : hits,
        (target) =>
          target.kind === 'node' ? target.nodeId : target.instanceId,
      );
      selected = prefix ? hits.slice(0, prefix).concat(fresh) : fresh;
    }
    const current = this.context.state.getSelection();
    const held = current.targets.values();
    if (
      current.targets.size === selected.length &&
      selected.every((target) => {
        const other = held.next().value!;
        return target.kind === 'node' && other.kind === 'node'
          ? target.nodeId === other.nodeId
          : sceneTargetKey(target) === sceneTargetKey(other);
      })
    ) {
      // Nothing to publish, but the members may have changed since they were
      // selected: creation defaults follow them, as `select` would have.
      this.context.state.followCreationProperties?.();
      return;
    }
    this.context.state.select(selected, 'preview');
  }
}
