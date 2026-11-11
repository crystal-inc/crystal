import * as Y from 'yjs';
import {
  META,
  META_WORKSPACE_ID,
  META_WORKSPACE_NAME,
} from '../design-document/workspaceRoots';

/**
 * Re-address a complete document state to another workspace identity.
 *
 * A document records the id it belongs to in `meta`, and the authoritative
 * store refuses a snapshot whose recorded id is not the document it is being
 * stored as. Content built once can therefore only become several documents by
 * re-addressing it: everything else in the state is kept as it was.
 */
export function retargetWorkspaceSnapshot(
  update: Uint8Array,
  target: { workspaceId: string; workspaceName: string },
): Uint8Array {
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, update);
    const meta = doc.getMap(META);
    doc.transact(() => {
      meta.set(META_WORKSPACE_ID, target.workspaceId);
      meta.set(META_WORKSPACE_NAME, target.workspaceName);
    });
    return Y.encodeStateAsUpdate(doc);
  } finally {
    doc.destroy();
  }
}
