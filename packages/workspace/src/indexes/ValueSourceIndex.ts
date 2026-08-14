import type { NodeLifecycleHooks } from '@repo/engine/scene';
import type { SceneGraph } from '@repo/engine/scene';
import { getOrCreateSet } from '@repo/engine/scene';
import { findReferences } from '@repo/engine/variables';

export interface BoundNodeRef {
  pageId: string;
  nodeId: string;
}

/**
 * Auto-maintained reverse index: variablePath → which nodes reference it.
 * Stays in sync via NodeLifecycleHooks attached to each page's SceneGraph.
 *
 * A node carries a `valueSources.sources` bag where each entry holds a source
 * STRING that may reference 0..n variables: a pure binding references exactly
 * one (`{spacing.base}`), an expression references several (`{a} * {b}`), and
 * a literal references none (`1rem`). Every referenced path is extracted from
 * each source via `findReferences` and tracked independently.
 *
 * Maintains two maps:
 *   - `index`: `variablePath → BoundNodeRef[]` (forward lookup)
 *   - `pathsByNode`: `"pageId:nodeId" → Set<variablePath>` (reverse lookup
 *      so `untrackNode` is O(paths-on-this-node), not O(all-paths)).
 */
export class ValueSourceIndex {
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
      if (node.components.valueSources) {
        for (const path of this.referencedPaths(node.components.valueSources.sources)) {
          this.track(path, pageId, node.id);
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
        if (node.components.valueSources) {
          for (const path of this.referencedPaths(node.components.valueSources.sources)) {
            this.track(path, pageId, node.id);
          }
        }
      },
      onNodeRemoved: (nodeId) => {
        this.untrackNode(pageId, nodeId);
      },
      onComponentChanged: (nodeId, componentKey) => {
        if (componentKey !== 'valueSources') return;
        // Diff-based update — wipe-and-rebuild would briefly leave the index
        // in a broken state visible to any synchronous observer running in
        // the same fan-out. Compute (oldPaths, newPaths) and apply only the
        // delta.
        const key = this.nodeKey(pageId, nodeId);
        const oldPaths = this.pathsByNode.get(key) ?? new Set<string>();
        const graph = getGraph();
        const currentNode = graph.getNode(nodeId);
        const newPaths = currentNode?.components.valueSources
          ? this.referencedPaths(currentNode.components.valueSources.sources)
          : new Set<string>();
        for (const path of oldPaths) {
          if (!newPaths.has(path)) this.untrack(path, pageId, nodeId);
        }
        for (const path of newPaths) {
          if (!oldPaths.has(path)) this.track(path, pageId, nodeId);
        }
      },
    };
  }

  /**
   * Every variable path referenced by any source in the bag, deduplicated.
   * A source that mentions the same path twice (`{a} + {a}`) yields it once;
   * a reference-free source (`1rem`, `25 + 3`) contributes nothing.
   */
  private referencedPaths(
    sources: Record<
      string,
      {
        source: string;
        modifier?: { value: string; color?: string };
      }
    >,
  ): Set<string> {
    const paths = new Set<string>();
    for (const entry of Object.values(sources)) {
      for (const path of findReferences(entry.source)) {
        paths.add(path);
      }
      if (entry.modifier !== undefined) {
        for (const path of findReferences(entry.modifier.value)) paths.add(path);
        if (entry.modifier.color !== undefined) {
          for (const path of findReferences(entry.modifier.color)) paths.add(path);
        }
      }
    }
    return paths;
  }
}
