import type { BaseNode } from '@repo/engine/nodes';
import { hasComponent } from '@repo/engine/nodes';
import type { NodeLifecycleHooks } from '../hooks/NodeLifecycleHooks';
import type { SceneGraph } from '../scene/SceneGraph';
import { getOrCreateSet } from '../utils/collection';

/**
 * Auto-maintained index of componentSet nodes per page.
 * Stays in sync via NodeLifecycleHooks attached to each page's SceneGraph.
 */
export class ComponentRegistry {
  /** pageId → Set of node IDs that have componentSet component */
  private index = new Map<string, Set<string>>();

  /** Get all componentSet node IDs for a given page. */
  getComponentSetIds(pageId: string): ReadonlySet<string> {
    return this.index.get(pageId) ?? new Set();
  }

  /** Get all componentSet nodes across all pages. */
  getAllComponentSets(
    getGraph: (pageId: string) => SceneGraph | undefined,
  ): Map<string, BaseNode> {
    const result = new Map<string, BaseNode>();
    for (const [pageId, ids] of this.index) {
      const graph = getGraph(pageId);
      if (!graph) continue;
      for (const id of ids) {
        const node = graph.getNode(id);
        if (node) result.set(id, node);
      }
    }
    return result;
  }

  /**
   * Create lifecycle hooks that keep the index in sync for a given pageId.
   * Fed to `SceneGraph.setHooks` by the enclosing WorkspaceDoc.
   */
  createHooksForPage(pageId: string, getGraph: () => SceneGraph): NodeLifecycleHooks {
    return {
      onNodeAdded: (node) => {
        if (hasComponent(node, 'componentSet')) {
          this.addEntry(pageId, node.id);
        }
      },
      onNodeRemoved: (nodeId) => {
        this.removeEntry(pageId, nodeId);
      },
      onComponentChanged: (nodeId, componentKey) => {
        if (componentKey === 'componentSet') {
          const graph = getGraph();
          const node = graph.getNode(nodeId);
          if (node && hasComponent(node, 'componentSet')) {
            this.addEntry(pageId, nodeId);
          } else {
            this.removeEntry(pageId, nodeId);
          }
        }
      },
    };
  }

  /** Full rebuild for a page — scan all nodes in the graph. Used after hydration. */
  rebuildPage(pageId: string, graph: SceneGraph): void {
    // Drop stale entries first; otherwise a rebuild that produces an empty
    // result silently preserves the previous set (the `ids.size === 0`
    // branch below only wins when the assignment below runs against the
    // freshly-cleared slot).
    this.index.delete(pageId);
    const ids = new Set<string>();
    for (const [nodeId, node] of graph.getAllNodes()) {
      if (hasComponent(node, 'componentSet')) {
        ids.add(nodeId);
      }
    }
    if (ids.size > 0) {
      this.index.set(pageId, ids);
    }
  }

  /** Remove all entries for a page (when page is deleted). */
  removePage(pageId: string): void {
    this.index.delete(pageId);
  }

  private addEntry(pageId: string, nodeId: string): void {
    getOrCreateSet(this.index, pageId).add(nodeId);
  }

  private removeEntry(pageId: string, nodeId: string): void {
    const set = this.index.get(pageId);
    if (!set) return;
    set.delete(nodeId);
    if (set.size === 0) this.index.delete(pageId);
  }
}
