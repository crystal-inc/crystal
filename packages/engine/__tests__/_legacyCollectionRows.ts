import type * as Y from 'yjs';
import type { SceneGraph } from '../src/scene/SceneGraph';
import type { CollectionKey } from '../src/scene/SceneGraphLike';
import { EFFECTS, FILLS, STROKES } from '../src/scene/keys';

const STORAGE_KEY: Record<CollectionKey, string> = {
  fills: FILLS,
  strokes: STROKES,
  effects: EFFECTS,
};

/**
 * Turn a node's stored collection rows into LEGACY rows — the shape a document
 * persisted before item ids were mandatory has: same values, same order, no
 * `referenceId`. Writes straight into the graph's own Y.Doc (no engine write
 * path would ever drop an id), so the shadow rebuilds exactly as it would on
 * loading such a document. Rows whose id is in `keepIds` stay stamped.
 */
export function stripCollectionItemIds(
  graph: SceneGraph,
  nodeId: string,
  collection: CollectionKey,
  keepIds: ReadonlySet<string> = new Set(),
): void {
  const { ydoc, yNodes } = graph as unknown as {
    ydoc: Y.Doc;
    yNodes: Y.Map<Y.Map<unknown>>;
  };
  const rows = yNodes.get(nodeId)?.get(STORAGE_KEY[collection]) as
    | Y.Array<Y.Map<unknown>>
    | undefined;
  if (!rows) return;
  ydoc.transact(() => {
    for (const row of rows) {
      const id = row.get('referenceId');
      if (typeof id === 'string' && keepIds.has(id)) continue;
      row.delete('referenceId');
    }
  });
}
