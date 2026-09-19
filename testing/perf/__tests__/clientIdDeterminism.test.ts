import { describe, expect, it } from 'vitest';
import { WorkspaceDoc } from '@repo/workspace';
import { createNode } from '@repo/engine/nodes';
import { withPinnedNonDeterminism } from '../src/env/withPinnedNonDeterminism';

// `withPinnedNonDeterminism` isolates the ONE variable this probe exists to
// test — the Yjs client id — by pinning `generateId()` and `Math.random()`
// jitter, the two other known sources of raw-Yjs-byte non-determinism. See
// its doc comment (`src/env/withPinnedNonDeterminism.ts`) for why each
// matters and why restoring them afterward doesn't literally undo either.
// Shared with `cli/generateScenes.ts`, which pins the exact same two sources
// for the same reason: a byte-identical committed scene snapshot.

async function bytesForDoc(clientId: number): Promise<number> {
  return withPinnedNonDeterminism(async () => {
    // Same `workspaceId` for every call: `seedFreshWorkspace` writes it into
    // `META_WORKSPACE_ID`, so varying it by `clientId` would make the two
    // probe documents differ in content, not just in client id.
    // `WorkspaceDoc.createEphemeral` is unpooled, so two documents sharing
    // this id are independent instances — safe to construct concurrently
    // across calls.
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
            createNode('rect', { transform: { x: i, y: 0, width: 10, height: 10, rotation: 0 } }),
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
    // Measured (2026-09-19, same workspaceId for both calls): small = 33522,
    // large = 38954 — the varint width of the client id, baked into every
    // scalar field write inside a nested Y.Map, dominates the delta.
    expect(large).toBeGreaterThan(small);
  });
});
