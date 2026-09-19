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
 * Neither override reaches production code paths outside this call, and
 * both are undone before this function returns. `Math.random` is restored
 * to the exact function it was. `@repo/shared` exposes no way to read back
 * the id generator it had before this call (no `getIdGenerator`), so it
 * cannot be literally restored — instead it is reset to a FRESH instance of
 * its own documented default (an incrementing counter starting at 0; see
 * `generateId`'s doc comment in `@repo/shared`), which is behaviorally
 * equivalent to what a caller outside this helper would already be relying
 * on before its first `generateId()` call in a given process.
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
    let restoredCounter = 0;
    setIdGenerator(() => `${++restoredCounter}`);
  }
}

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
