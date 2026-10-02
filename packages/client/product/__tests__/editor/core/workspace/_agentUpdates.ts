import * as Y from 'yjs';
import { createNode } from '@repo/engine/nodes';
import { WorkspaceDoc } from '@repo/workspace';

/** The bytes a peer produces by adding one rect with `id` to `doc`'s first page. */
export async function peerRectUpdate(
  doc: WorkspaceDoc,
  id: string,
): Promise<Uint8Array> {
  const peer = await WorkspaceDoc.createEphemeralFromSnapshot(
    doc.captureSnapshot(),
  );
  const before = Y.encodeStateVector(peer.ydoc);
  peer.ydoc.transact(() => {
    peer
      .getPages()[0]!
      .sceneGraph.addNode({
        ...createNode('rect', { transform: { x: 10, y: 10 } }),
        id,
      });
  }, 'peer');
  const update = Y.encodeStateAsUpdate(peer.ydoc, before);
  await peer.destroy();
  return update;
}
