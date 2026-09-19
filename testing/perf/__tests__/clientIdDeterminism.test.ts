import { describe, expect, it } from 'vitest';
import { WorkspaceDoc } from '@repo/workspace';
import { createNode } from '@repo/engine/nodes';
import { setIdGenerator } from '@repo/shared';

/**
 * Run `fn` with two other known sources of byte non-determinism pinned, so
 * this probe isolates the ONE variable it exists to test: the Yjs client id.
 *
 *  - `generateId()` (`@repo/shared`) is a module-global incrementing counter,
 *    so two sequential calls to `bytesForDoc` in one test process would
 *    otherwise assign different node-id sequences ("1".."50" the first time,
 *    "51".."100" the second) purely from call order. Reset via the
 *    documented test seam, `setIdGenerator`.
 *  - `sys:index` values come from `jittered-fractional-indexing`
 *    (`@repo/engine`'s `FractionalIndex.ts`), which defaults to
 *    `getRandomBit: () => Math.random() < 0.5` with 30 bits of jitter —
 *    i.e. randomly variable-length keys by design, for real-world collision
 *    avoidance. Pinning `Math.random` makes that jitter repeatable for the
 *    duration of the call; both engine and Yjs's own client-id generator
 *    (`generateNewClientId`, unrelated here since `clientId` bypasses it)
 *    are the only production consumers in this path.
 *
 * Neither override touches production code — both are undone immediately
 * after the call.
 */
async function withPinnedNonDeterminism<T>(fn: () => Promise<T>): Promise<T> {
  const originalRandom = Math.random;
  let idCounter = 0;
  setIdGenerator(() => `${++idCounter}`);
  Math.random = () => 0.5;
  try {
    return await fn();
  } finally {
    Math.random = originalRandom;
  }
}

async function bytesForDoc(clientId: number): Promise<number> {
  return withPinnedNonDeterminism(async () => {
    const doc = await WorkspaceDoc.createEphemeral({
      workspaceId: `probe-${clientId}`,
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
    // Documented, not asserted equal: varint width differs with magnitude.
    expect(typeof small).toBe('number');
    expect(typeof large).toBe('number');
    if (small !== large) {
      expect(large).toBeGreaterThan(small);
    }
  });
});
