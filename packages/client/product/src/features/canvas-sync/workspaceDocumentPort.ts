/**
 * The workspace half of canvas sync: a `SyncDocumentPort` over a `WorkspaceDoc`.
 *
 * This is the one file where `@repo/canvas-sync` — which knows nothing about Yjs
 * — meets the document. It stays thin on purpose: the session already decided
 * WHAT to do, and this only has to do it the way the document expects, which
 * means through `doc.atomic` so one incoming frame is one step back on undo.
 */

import type { WorkspaceDoc } from '@repo/workspace';
import type {
  SyncDocumentMove,
  SyncDocumentNode,
  SyncDocumentPage,
  SyncDocumentPort,
} from '@repo/canvas-sync/session';

/**
 * Crystal's node types in the neutral vocabulary clients report.
 *
 * A type absent here travels under its own word, so the reconciler cuts it by
 * name rather than mistaking it for something it can carry.
 */
const NEUTRAL_KIND: Record<string, string | undefined> = {
  rect: 'rectangle',
  ellipse: 'ellipse',
  frame: 'frame',
  group: 'group',
  section: 'section',
  text: 'text',
  line: 'line',
  arrow: 'arrow',
  image: 'image',
  path: 'path',
  slice: 'slice',
  polygon: 'polygon',
  star: 'star',
};

export interface WorkspaceDocumentPortOptions {
  readonly doc: WorkspaceDoc;
  /** Which page a pairing binds to. `null` when the editor has none open. */
  readonly currentPageId: () => string | null;
}

export function createWorkspaceDocumentPort(options: WorkspaceDocumentPortOptions): SyncDocumentPort {
  const { doc, currentPageId } = options;

  return {
    activePage(): SyncDocumentPage | null {
      const pageId = currentPageId();
      if (pageId === null) return null;
      const page = doc.getPage(pageId);
      return page === undefined ? null : { id: page.id, name: page.name };
    },

    readPage(pageId): readonly SyncDocumentNode[] {
      const page = doc.getPage(pageId);
      if (page === undefined) return [];
      // Page-level elements only. Depth is a later ticket's breadth, and reading
      // it now would let the reconciler match a node the tracer cannot move.
      return page.sceneGraph.getRootIds().flatMap((id) => {
        const node = page.sceneGraph.getNode(id);
        if (node === undefined) return [];
        return [{
          id: node.id,
          kind: NEUTRAL_KIND[node.type] ?? node.type,
          name: node.name,
          x: node.components.transform.x,
          y: node.components.transform.y,
        }];
      });
    },

    async applyMoves(pageId, label, moves: readonly SyncDocumentMove[]): Promise<void> {
      // ONE atomic for the whole frame: the other side made one edit, so this
      // side grows one undo entry. A loop of atomics would land the same
      // positions and still be wrong.
      await doc.atomic(label, () => {
        const page = doc.getPage(pageId);
        if (page === undefined) return;
        for (const move of moves) {
          if (page.sceneGraph.getNode(move.nodeId) === undefined) continue;
          page.sceneGraph.updateComponent(move.nodeId, 'transform', { x: move.x, y: move.y });
        }
      });
    },
  };
}
