import type { NodeLifecycleHooks } from '../hooks/NodeLifecycleHooks';
import type { SceneGraph } from '../scene/SceneGraph';
import { getOrCreateSet } from '../utils/collection';

export interface BoundNodeRef {
  pageId: string;
  nodeId: string;
}

/**
 * Auto-maintained reverse index: variablePath → which nodes are bound to it.
 * Stays in sync via NodeLifecycleHooks attached to each page's SceneGraph.
 *
 * Maintains two maps:
 *   - `index`: `variablePath → BoundNodeRef[]` (forward lookup)
 *   - `pathsByNode`: `"pageId:nodeId" → Set<variablePath>` (reverse lookup
 *      so `untrackNode` is O(paths-on-this-node), not O(all-paths)).
 */
export class VariableBindingIndex {
  private index = new Map<string, BoundNodeRef[]>();
  private pathsByNode = new Map<string, Set<string>>();

  private nodeKey(pageId: string, nodeId: string): string {
    return `${pageId}:${nodeId}`;
  }

  track(variablePath: string, pageId: string, nodeId: string): void {
    let refs = this.index.get(variablePath);
    if (!refs) {
      refs = [];
      this.index.set(variablePath, refs);
    }
    if (!refs.some((r) => r.pageId === pageId && r.nodeId === nodeId)) {
      refs.push({ pageId, nodeId });
    }
    const key = this.nodeKey(pageId, nodeId);
    getOrCreateSet(this.pathsByNode, key).add(variablePath);
  }

  untrack(variablePath: string, pageId: string, nodeId: string): void {
    const refs = this.index.get(variablePath);
    if (!refs) return;
    const idx = refs.findIndex((r) => r.pageId === pageId && r.nodeId === nodeId);
    if (idx !== -1) refs.splice(idx, 1);
    if (refs.length === 0) this.index.delete(variablePath);
    const key = this.nodeKey(pageId, nodeId);
    const paths = this.pathsByNode.get(key);
    if (paths) {
      paths.delete(variablePath);
      if (paths.size === 0) this.pathsByNode.delete(key);
    }
  }

  untrackNode(pageId: string, nodeId: string): void {
    const key = this.nodeKey(pageId, nodeId);
    const paths = this.pathsByNode.get(key);
    if (!paths) return;
    for (const path of paths) {
      const refs = this.index.get(path);
      if (!refs) continue;
      const idx = refs.findIndex((r) => r.pageId === pageId && r.nodeId === nodeId);
      if (idx !== -1) refs.splice(idx, 1);
      if (refs.length === 0) this.index.delete(path);
    }
    this.pathsByNode.delete(key);
  }

  getNodesForVariable(variablePath: string): readonly BoundNodeRef[] {
    return this.index.get(variablePath) ?? [];
  }

  clear(): void {
    this.index.clear();
    this.pathsByNode.clear();
  }

  /** Full rebuild for a page — scan all nodes in the graph. */
  rebuildPage(pageId: string, graph: SceneGraph): void {
    this.removePage(pageId);
    for (const [, node] of graph.getAllNodes()) {
      if (node.components.variableBindings) {
        for (const [, binding] of Object.entries(node.components.variableBindings.bindings)) {
          this.track(binding.variablePath, pageId, node.id);
        }
      }
    }
  }

  /** Remove all entries for a page (when page is deleted). */
  removePage(pageId: string): void {
    const prefix = `${pageId}:`;
    for (const key of [...this.pathsByNode.keys()]) {
      if (!key.startsWith(prefix)) continue;
      const nodeId = key.slice(prefix.length);
      this.untrackNode(pageId, nodeId);
    }
  }

  /**
   * Create lifecycle hooks that keep the index in sync for a given pageId.
   * Fed to `SceneGraph.setHooks` by the enclosing WorkspaceDoc.
   */
  createHooksForPage(pageId: string, getGraph: () => SceneGraph): NodeLifecycleHooks {
    return {
      onNodeAdded: (node) => {
        if (node.components.variableBindings) {
          for (const [, binding] of Object.entries(node.components.variableBindings.bindings)) {
            this.track(binding.variablePath, pageId, node.id);
          }
        }
      },
      onNodeRemoved: (nodeId) => {
        this.untrackNode(pageId, nodeId);
      },
      onComponentChanged: (nodeId, componentKey) => {
        if (componentKey !== 'variableBindings') return;
        // Diff-based update — wipe-and-rebuild would briefly leave the index
        // in a broken state visible to any synchronous observer running in
        // the same fan-out. Compute (oldPaths, newPaths) and apply only the
        // delta.
        const key = this.nodeKey(pageId, nodeId);
        const oldPaths = this.pathsByNode.get(key) ?? new Set<string>();
        const graph = getGraph();
        const currentNode = graph.getNode(nodeId);
        const newPaths = new Set<string>();
        if (currentNode?.components.variableBindings) {
          for (const [, binding] of Object.entries(currentNode.components.variableBindings.bindings)) {
            newPaths.add(binding.variablePath);
          }
        }
        for (const path of oldPaths) {
          if (!newPaths.has(path)) this.untrack(path, pageId, nodeId);
        }
        for (const path of newPaths) {
          if (!oldPaths.has(path)) this.track(path, pageId, nodeId);
        }
      },
    };
  }
}
