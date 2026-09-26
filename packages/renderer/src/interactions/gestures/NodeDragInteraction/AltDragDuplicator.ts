/**
 * Handles alt-drag duplication for NodeDragInteraction.
 *
 * Duplication is deferred until the pointer actually crosses the drag threshold,
 * so a plain alt+click doesn't leave behind stray copies.
 *
 * Supports multi-selection: arm with ALL selected node IDs + the primary
 * (the node under the cursor). On threshold cross, every armed node is
 * duplicated, the copies are selected, and the primary copy's ID is returned
 * so the caller can swap the drag target.
 */
import type { Point } from '@repo/engine/geometry';
import type { OwnedLocalScene, SceneGraphLike } from '@repo/engine/scene';
import type { SharedEngineContext } from '../../../core/EnginePlugin';
import {
  duplicateAllForDrag,
  type StagedDragDuplicate,
} from './DuplicateOnDrag';
import { DragTracker } from '../../helpers/DragTracker';
import { nodeSceneTargets } from '@repo/engine/scene';

export interface AltDragTerminalPlacement {
  readonly finalPrimaryParentId: string | null;
  readonly rootTransforms: ReadonlyMap<string, { x: number; y: number }>;
  readonly primaryIndex?: number;
}

export class AltDragDuplicator {
  private readonly tracker = new DragTracker();
  private sourceNodeIds: string[] = [];
  private primaryId: string | null = null;
  private staged: StagedDragDuplicate | null = null;
  private committed = false;
  private readonly context: SharedEngineContext;

  constructor(context: SharedEngineContext) {
    this.context = context;
  }

  /** Remember the source nodes and begin tracking. Call on pointerdown. */
  arm(sourceNodeIds: string[], primaryId: string, point: Point): void {
    this.clear();
    this.sourceNodeIds = sourceNodeIds;
    this.primaryId = primaryId;
    this.tracker.begin(point);
  }

  /** True while waiting for the pointer to move past the threshold. */
  get isPending(): boolean {
    return this.sourceNodeIds.length > 0;
  }

  /**
   * Call on each pointermove. Once the threshold is crossed, duplicates all
   * armed nodes, selects the copies, and returns the primary copy's ID.
   * Subsequent calls are no-ops (returns null).
   */
  tryConsume(point: Point): string | null {
    if (this.sourceNodeIds.length === 0 || !this.primaryId) return null;
    const info = this.tracker.update(
      point,
      this.context.state.getViewport().scale,
    );
    if (!info || !info.pastThreshold) return null;

    const staged = duplicateAllForDrag(
      this.context,
      this.sourceNodeIds,
      this.primaryId,
    );
    this.clearPending();
    if (!staged) return null;
    this.staged = staged;
    this.committed = false;
    return staged.primaryId;
  }

  get stagedRootIds(): readonly string[] {
    return this.staged?.rootIds ?? [];
  }

  get stagedSourceNodeIds(): readonly string[] {
    return this.staged?.sourceNodeIds ?? [];
  }

  overlayFor(nodeId: string): OwnedLocalScene | null {
    return this.staged?.prepared.nodes.some((node) => node.id === nodeId)
      ? this.staged.overlay
      : null;
  }

  getDescendantIds(rootId: string): string[] {
    const nodes = this.staged?.prepared.nodes ?? [];
    const children = new Map<string, string[]>();
    for (const node of nodes) {
      if (!node.parentId) continue;
      const ids = children.get(node.parentId) ?? [];
      ids.push(node.id);
      children.set(node.parentId, ids);
    }
    const descendants: string[] = [];
    const visit = (parentId: string): void => {
      for (const id of children.get(parentId) ?? []) {
        descendants.push(id);
        visit(id);
      }
    };
    visit(rootId);
    return descendants;
  }

  materialize(
    graph: SceneGraphLike,
    placement: AltDragTerminalPlacement,
  ): void {
    const staged = this.staged;
    if (!staged) return;
    for (const preparedNode of staged.prepared.nodes) {
      let node = preparedNode;
      const transform = placement.rootTransforms.get(node.id);
      if (transform) {
        node = {
          ...node,
          components: {
            ...node.components,
            transform: { ...node.components.transform, ...transform },
          },
        };
      }
      if (node.id === staged.primaryId) {
        node = { ...node, parentId: placement.finalPrimaryParentId };
      }
      graph.addNode(
        node,
        node.parentId,
        node.id === staged.primaryId ? placement.primaryIndex : undefined,
      );
    }
  }

  markCommitted(): void {
    this.committed = true;
  }

  clear(): void {
    this.clearPending();
    const staged = this.staged;
    if (staged && !this.committed) {
      const sources = staged.sourceNodeIds.filter((id) =>
        this.context.state.getGraph().getNode(id),
      );
      this.context.state.select(nodeSceneTargets(sources));
    }
    staged?.overlay.clear();
    this.staged = null;
    this.committed = false;
  }

  private clearPending(): void {
    this.sourceNodeIds = [];
    this.primaryId = null;
    this.tracker.end();
  }
}
