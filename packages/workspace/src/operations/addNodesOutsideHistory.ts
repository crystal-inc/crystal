/**
 * Nodes that exist in the document but never in its undo history: real
 * content peers and agents see, edited like any other node, yet no write to
 * them — adding, the user's own moves or deletion, removing — enters an undo
 * entry, so undo and redo can neither take them back nor bring them back.
 * For stand-ins that only something running in the background owns (the
 * frame an import holds its place with).
 */
import type { BaseNode } from '@repo/engine/nodes';
import type { WorkspaceDoc } from '../design-document/WorkspaceDoc';
import { removeOwnedNodes } from './removeOwnedNodes';

export interface NodesOutsideHistory {
  /** The nodes added so far, first to last. */
  ids(): readonly string[];
  /** Add more nodes as roots of the page, outside history. */
  add(nodes: readonly BaseNode[]): void;
  /** Write as the user without an undo entry (to these nodes or around them). */
  write(fn: () => void): void;
  /**
   * Remove those still present on any page, outside history, and stop
   * keeping them out.
   * Only these nodes go: anything else inside them moves out first.
   */
  remove(): void;
}

export function addNodesOutsideHistory(
  doc: WorkspaceDoc,
  pageId: string,
  nodes: readonly BaseNode[],
): NodesOutsideHistory {
  const page = doc.getPage(pageId);
  if (!page) throw new Error(`No page ${pageId}`);
  const graph = page.sceneGraph;
  const ids: string[] = [];
  const releases: (() => void)[] = [];
  const add = (more: readonly BaseNode[]) => {
    // Kept out before the write lands, so not even its creation is recorded.
    const release = doc.keepNodesOutOfHistory(more.map((node) => node.id));
    try {
      doc.writeOutsideHistory(() => {
        for (const node of more) graph.addNode(node, null);
      });
    } catch (error) {
      release();
      throw error;
    }
    releases.push(release);
    ids.push(...more.map((node) => node.id));
  };
  add(nodes);
  return {
    ids: () => ids,
    add,
    write: (fn) => doc.writeOutsideHistory(fn),
    remove: () => {
      try {
        // Wherever they are now: a node can move to another page meanwhile.
        const owned = new Set(ids);
        doc.writeOutsideHistory(() => {
          for (const { sceneGraph } of doc.getPages())
            if (ids.some((id) => sceneGraph.getNode(id)))
              removeOwnedNodes(sceneGraph, owned);
        });
      } finally {
        for (const release of releases.splice(0)) release();
      }
    },
  };
}
