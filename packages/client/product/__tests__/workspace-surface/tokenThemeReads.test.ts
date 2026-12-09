/**
 * What the workspace surface says a Token Theme's Group is.
 *
 * The surface is what a plugin or an agent sees, and it must agree with the
 * domain read the product's own UI uses (`doc.tokenThemeStore`). An ORPHAN — a
 * Token Theme naming a Group that no longer exists — is the case where those
 * two can diverge, so it is the case pinned here: a consumer must never be
 * handed a Token Theme whose Group it cannot then look up.
 *
 * Corruption is reported by `TokenThemeStore.integrityFailure()`, which exists
 * for exactly that job. Leaking it through an ordinary read instead would make
 * every consumer re-derive whether the answer is trustworthy.
 */
import { describe, expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
// The token reads directly, not the whole surface: assembling every read pulls
// in the DOM-backed app theme store, which is unrelated to this contract and
// does not exist under the node environment.
import { createTokenReads } from '@/features/workspace-surface/reads/tokens';

async function openDoc(workspaceId: string) {
  const doc = await WorkspaceTesting.open({ workspaceId });
  return { doc, reads: createTokenReads(doc) };
}

describe('workspace surface — Token Theme reads', () => {
  it('reports each Token Theme with the Group that owns it', async () => {
    const { doc, reads } = await openDoc('surface-themes-happy');

    doc.tokenThemeStore.createGroup({ id: 'g1', name: 'Brand' });
    doc.tokenThemeStore.createTokenTheme({
      id: 't1',
      name: 'Light',
      groupId: 'g1',
      sets: [],
    });

    await expect(reads.getTokenThemes()).resolves.toEqual([
      { id: 't1', themeGroupId: 'g1', name: 'Light' },
    ]);

    doc.destroy();
  });

  it('agrees with the TokenThemeStore about an orphan Token Theme', async () => {
    const { doc, reads } = await openDoc('surface-themes-orphan');

    doc.tokenThemeStore.createGroup({ id: 'g1', name: 'Brand' });
    doc.tokenThemeStore.createTokenTheme({
      id: 't1',
      name: 'Light',
      groupId: 'g1',
      sets: [],
    });
    // Reach past the TokenThemeStore to strand the Token Theme, which is the
    // only way to reach this state — the Group API keeps the two sides
    // consistent.
    doc.tokenStore.removeTokenThemeGroup('g1');

    const domainTokenThemeIds = [
      ...doc.tokenThemeStore.getTokenThemes().keys(),
    ];
    const surfaceTokenThemeIds = (await reads.getTokenThemes()).map(
      (t) => t.id,
    );

    expect(surfaceTokenThemeIds).toEqual(domainTokenThemeIds);
    // …and specifically: neither hands out a Group id that cannot be resolved.
    expect(surfaceTokenThemeIds).toEqual([]);

    doc.destroy();
  });
});
