/**
 * The workspace half of canvas sync: a `SyncDocumentPort` over a `WorkspaceDoc`.
 *
 * This is the one file where `@repo/canvas-sync` — which knows nothing about Yjs
 * — meets the document. It stays thin on purpose: the session already decided
 * WHAT to do, and this only has to do it the way the document expects, which
 * means through `doc.atomic` so one incoming frame is one step back on undo.
 */

import { applyEditIntents, WorkspaceActionRunner, type WorkspaceDoc } from '@repo/workspace';
import { componentPatchEditIntents, type EditIntent } from '@repo/engine/operations';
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
  const runner = new WorkspaceActionRunner(doc);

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
      const page = doc.getPage(pageId);
      if (page === undefined) return;

      const intents: EditIntent[] = [];
      for (const move of moves) {
        if (page.sceneGraph.getNode(move.nodeId) === undefined) continue;
        const projected = componentPatchEditIntents(
          { kind: 'node', nodeId: move.nodeId },
          'transform',
          { x: move.x, y: move.y },
        );
        // A transform patch always projects; a refusal would mean the property
        // model moved underneath us, and guessing past that is worse than stopping.
        if (!projected.ok) {
          throw new Error(`canvas sync cannot move a node through ${projected.path.join('.')}`);
        }
        intents.push(...projected.intents);
      }
      if (intents.length === 0) return;

      // ONE labeled action for the whole frame: the other side made one edit, so
      // this side grows one undo entry. A loop of actions would land the same
      // positions and still be wrong. `WorkspaceActionRunner` is the repository's
      // single public labeled-action boundary — an architecture invariant in
      // `@repo/workspace` fails any writer that opens `doc.atomic` directly.
      const result = await runner.run(label, (mutation) => {
        applyEditIntents(doc, mutation, { pageId, intents });
      });
      if (!result.ok) throw new Error(`canvas sync could not apply a move: ${result.error.message}`);
    },

    observe(pageId, onChanged): () => void {
      const page = doc.getPage(pageId);
      if (page === undefined) return () => undefined;
      // Every batch, including the ones `applyMoves` above just produced. The
      // session needs to hear its own writes — they are what moves the baseline
      // it decides everything else against — and it recognises them by value
      // rather than by being told who made them.
      //
      // `subscribeAll` fans out INSIDE the observer batch, and a scene mutation
      // from there is refused by design. The session only schedules work here,
      // so the read and the write both land after the batch has closed.
      return page.sceneGraph.subscribeAll(() => onChanged());
    },
  };
}
