import { getAutoFitPadding, hasComponent, isAutoFittingContainer } from '@repo/engine/nodes';
import type { SharedEngineContext } from '../core/EnginePlugin';
import type { EngineSystem } from './SystemLayer';

/**
 * Auto-fits a container's bounds to the union of its children.
 *
 * Generalized from the former componentSet-only resizer: it gates on the engine
 * predicate `isAutoFittingContainer(node)`, which ORs the node-type flag
 * (`parenting.autoFitsToChildren` — group) with the auto-fitting component
 * marker (componentSet). So BOTH a group AND a componentSet refit their bounds
 * here — data-driven, no `node.type ===` branch.
 *
 * Padding comes from the engine's `getAutoFitPadding(node)` accessor — a set
 * insets its variants by 20 (the componentSet marker's `autoFitPadding`), while
 * a group hugs its content TIGHT (0). No `hasComponent('componentSet')` branch:
 * the generic accessor unifies the type + component surfaces.
 *
 * Skips work when the scene hasn't changed since the last update. Also
 * performs the origin-shift child-offset compensation so the container's
 * top-left can move to the children's min without visually shifting them.
 */
export class BoundsFitSystem implements EngineSystem {
  readonly name = 'boundsFit';
  private context!: SharedEngineContext;
  private lastVersion = -1;

  init(context: SharedEngineContext): void {
    this.context = context;
  }

  update(): void {
    const graph = this.context.state.getGraph();
    const version = graph.getVersion();
    if (version === this.lastVersion) return;
    this.lastVersion = version;

    // Bounds normalization is derived state, not a second user action. Run the
    // whole pass with the workspace's untracked ephemeral origin so an add/move/
    // undo does not gain a ghost undo item for the compensating parent/child
    // transforms. The graph mutation still notifies the renderer normally.
    const commitDerived = this.context.state.commitEphemeral ?? ((fn: () => void) => fn());
    commitDerived(() => this.fitAll(graph));
  }

  private fitAll(graph: ReturnType<SharedEngineContext['state']['getGraph']>): void {
    for (const [, node] of graph.getAllNodes()) {
      if (!isAutoFittingContainer(node) || !hasComponent(node, 'children')) continue;

      const childrenIds = graph.getChildIds(node.id);
      if (childrenIds.length === 0) continue;

      const localBounds = this.computeChildrenLocalBounds(childrenIds, graph);
      if (!localBounds) continue;

      // A componentSet insets its variants by a fixed pad; a group hugs tight.
      const p = getAutoFitPadding(node);
      const offsetX = localBounds.minX - p;
      const offsetY = localBounds.minY - p;
      const width = (localBounds.maxX - localBounds.minX) + p * 2;
      const height = (localBounds.maxY - localBounds.minY) + p * 2;

      const t = node.components.transform;
      const needsMove = offsetX !== 0 || offsetY !== 0;
      const needsResize = t.width !== width || t.height !== height;
      if (!needsMove && !needsResize) continue;

      const state = this.context.state;
      state.updateComponent(node.id, 'transform', {
        x: t.x + offsetX,
        y: t.y + offsetY,
        width,
        height,
      });

      if (needsMove) {
        for (const childId of childrenIds) {
          const child = graph.getNode(childId);
          if (!child) continue;
          const ct = child.components.transform;
          state.updateComponent(childId, 'transform', {
            x: ct.x - offsetX,
            y: ct.y - offsetY,
          });
        }
      }
    }
  }

  private computeChildrenLocalBounds(
    childrenIds: readonly string[],
    graph: ReturnType<SharedEngineContext['state']['getGraph']>,
  ) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;

    for (const id of childrenIds) {
      const child = graph.getNode(id);
      if (!child) continue;
      const t = child.components.transform;
      minX = Math.min(minX, t.x);
      minY = Math.min(minY, t.y);
      maxX = Math.max(maxX, t.x + t.width);
      maxY = Math.max(maxY, t.y + t.height);
    }

    return isFinite(minX) ? { minX, minY, maxX, maxY } : null;
  }

  destroy(): void {}
}
