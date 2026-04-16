import type { SceneGraph } from '../../scene/SceneGraph';
import type { NodeLifecycleHooks } from '../hooks';

export interface BoundNodeRef {
  pageId: string;
  nodeId: string;
}

/**
 * Auto-maintained reverse index: variablePath → which nodes are bound to it.
 * Stays in sync via NodeLifecycleHooks attached to each page's SceneGraph.
 */
export class VariableBindingIndex {
  private index = new Map<string, BoundNodeRef[]>();

  track(variablePath: string, pageId: string, nodeId: string): void {
    let refs = this.index.get(variablePath);
    if (!refs) {
      refs = [];
      this.index.set(variablePath, refs);
    }
    if (!refs.some((r) => r.pageId === pageId && r.nodeId === nodeId)) {
      refs.push({ pageId, nodeId });
    }
  }

  untrack(variablePath: string, pageId: string, nodeId: string): void {
    const refs = this.index.get(variablePath);
    if (!refs) return;
    const idx = refs.findIndex((r) => r.pageId === pageId && r.nodeId === nodeId);
    if (idx !== -1) refs.splice(idx, 1);
    if (refs.length === 0) this.index.delete(variablePath);
  }

  untrackNode(pageId: string, nodeId: string): void {
    for (const [path, refs] of this.index) {
      const filtered = refs.filter((r) => !(r.pageId === pageId && r.nodeId === nodeId));
      if (filtered.length === 0) this.index.delete(path);
      else this.index.set(path, filtered);
    }
  }

  getNodesForVariable(variablePath: string): readonly BoundNodeRef[] {
    return this.index.get(variablePath) ?? [];
  }

  clear(): void {
    this.index.clear();
  }

  /** Full rebuild for a page — scan all nodes in the graph. */
  rebuildPage(pageId: string, graph: SceneGraph): void {
    // Remove all entries for this page first
    for (const [path, refs] of this.index) {
      const filtered = refs.filter((r) => r.pageId !== pageId);
      if (filtered.length === 0) this.index.delete(path);
      else this.index.set(path, filtered);
    }
    // Scan all nodes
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
    for (const [path, refs] of this.index) {
      const filtered = refs.filter((r) => r.pageId !== pageId);
      if (filtered.length === 0) this.index.delete(path);
      else this.index.set(path, filtered);
    }
  }

  /**
   * Create lifecycle hooks that keep the index in sync for a given pageId.
   * @param getGraph — lazy accessor so the hook can inspect the node after mutation.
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
        if (componentKey === 'variableBindings') {
          this.untrackNode(pageId, nodeId);
          const graph = getGraph();
          const currentNode = graph.getNode(nodeId);
          if (currentNode?.components.variableBindings) {
            for (const [, binding] of Object.entries(currentNode.components.variableBindings.bindings)) {
              this.track(binding.variablePath, pageId, nodeId);
            }
          }
        }
      },
    };
  }
}
