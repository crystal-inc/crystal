import { hasComponent } from '@repo/engine/nodes';
import type { SharedEngineContext } from '../core/EnginePlugin';
import type { EngineSystem } from './SystemLayer';
import { COMPONENT_SET_PADDING } from '../config';

/**
 * Auto-resizes ComponentSet nodes to fit their variant children with padding.
 * Skips work when the scene hasn't changed since the last update.
 */
export class ComponentSetResizer implements EngineSystem {
  readonly name = 'componentSetResizer';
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

    for (const [, node] of graph.getAllNodes()) {
      if (!hasComponent(node, 'componentSet') || !hasComponent(node, 'children')) continue;

      const childrenIds = graph.getChildIds(node.id);
      if (childrenIds.length === 0) continue;

      const localBounds = this.computeChildrenLocalBounds(childrenIds, graph);
      if (!localBounds) continue;

      const p = COMPONENT_SET_PADDING;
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
