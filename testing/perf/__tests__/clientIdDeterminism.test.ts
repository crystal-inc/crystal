import { describe, expect, it } from 'vitest';
import { WorkspaceDoc } from '@repo/workspace';
import { createNode } from '@repo/engine/nodes';
import { withPinnedNonDeterminism } from '../src/env/withPinnedNonDeterminism';

// Isolates the ONE variable this probe tests — the Yjs client id — by pinning
// `generateId()`/`Math.random()` jitter, the other known sources of raw-Yjs-byte
// non-determinism (see `withPinnedNonDeterminism`'s own doc comment).

async function bytesForDoc(clientId: number): Promise<number> {
  return withPinnedNonDeterminism(async () => {
    // Same `workspaceId` for every call: varying it by `clientId` would make the two probe
    // documents differ in content, not just client id. `createEphemeral` is unpooled, so
    // documents sharing this id are still independent instances.
    const doc = await WorkspaceDoc.createEphemeral({
      workspaceId: 'probe',
      workspaceName: 'probe',
      clientId,
    });
    try {
      const page = doc.getPages()[0]!;
      await doc.atomic('probe', () => {
        for (let i = 0; i < 50; i += 1) {
          page.sceneGraph.addNode(
            createNode('rect', {
              transform: { x: i, y: 0, width: 10, height: 10, rotation: 0 },
            }),
          );
        }
      });
      return doc.captureSnapshot().update.byteLength;
    } finally {
      await doc.destroy();
    }
  });
}

describe('Yjs client id', () => {
  it('is pinnable, and identical ids produce identical bytes', async () => {
    expect(await bytesForDoc(1)).toBe(await bytesForDoc(1));
  });

  it('different ids can produce different byte counts', async () => {
    const small = await bytesForDoc(1);
    const large = await bytesForDoc(4_000_000_000);
    // The varint width of the client id, baked into every scalar field write, dominates the delta.
    expect(large).toBeGreaterThan(small);
  });
});
