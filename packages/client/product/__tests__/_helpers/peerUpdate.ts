import * as Y from 'yjs';
import type { SceneGraph } from '@repo/engine/scene';
import type { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';

/**
 * What a peer's edit of `doc`'s page sends: an update to apply to `doc`
 * (`Y.applyUpdate`), which then lands as a remote change, not this
 * document's own.
 */
export async function peerUpdate(
  doc: WorkspaceDoc,
  pageId: string,
  edit: (graph: SceneGraph, peer: WorkspaceDoc) => void | Promise<void>,
): Promise<Uint8Array> {
  const peer = await WorkspaceTesting.openFromUpdate(
    { workspaceId: doc.id },
    Y.encodeStateAsUpdate(doc.ydoc),
  );
  try {
    await edit(peer.getPage(pageId)!.sceneGraph, peer);
    return Y.encodeStateAsUpdate(peer.ydoc, Y.encodeStateVector(doc.ydoc));
  } finally {
    await peer.destroy();
  }
}
