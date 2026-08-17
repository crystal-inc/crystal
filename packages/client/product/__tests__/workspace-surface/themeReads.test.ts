/**
 * What the workspace surface says a Theme's Group is.
 *
 * The surface is what a plugin or an agent sees, and it must agree with the
 * domain read the product's own UI uses (`doc.themeStore`). An ORPHAN — a
 * Theme naming a Group that no longer exists — is the case where those two can
 * diverge, so it is the case pinned here: a consumer must never be handed a
 * Theme whose Group it cannot then look up.
 *
 * Corruption is reported by `ThemeStore.integrityFailure()`, which exists for
 * exactly that job. Leaking it through an ordinary read instead would make
 * every consumer re-derive whether the answer is trustworthy.
 */
import { describe, expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
// The token reads directly, not the whole surface: assembling every read pulls
// in the DOM-backed light/dark theme store, which is unrelated to this
// contract and does not exist under the node environment.
import { createTokenReads } from '@/features/workspace-surface/reads/tokens';

async function openDoc(workspaceId: string) {
  const doc = await WorkspaceTesting.open({ workspaceId });
  return { doc, reads: createTokenReads(doc) };
}

describe('workspace surface — Theme reads', () => {
  it('reports each Theme with the Group that owns it', async () => {
    const { doc, reads } = await openDoc('surface-themes-happy');

    doc.themeStore.createGroup({ id: 'g1', name: 'Brand' });
    doc.themeStore.createTheme({ id: 't1', name: 'Light', groupId: 'g1', sets: [] });

    await expect(reads.getThemes()).resolves.toEqual([
      { id: 't1', themeGroupId: 'g1', name: 'Light' },
    ]);

    doc.destroy();
  });

  it('agrees with the ThemeStore about an orphan Theme', async () => {
    const { doc, reads } = await openDoc('surface-themes-orphan');

    doc.themeStore.createGroup({ id: 'g1', name: 'Brand' });
    doc.themeStore.createTheme({ id: 't1', name: 'Light', groupId: 'g1', sets: [] });
    // Reach past the ThemeStore to strand the Theme, which is the only way to
    // reach this state — the Group API keeps the two sides consistent.
    doc.tokenStore.removeThemeGroup('g1');

    const domainThemeIds = [...doc.themeStore.getThemes().keys()];
    const surfaceThemeIds = (await reads.getThemes()).map((t) => t.id);

    expect(surfaceThemeIds).toEqual(domainThemeIds);
    // …and specifically: neither hands out a Group id that cannot be resolved.
    expect(surfaceThemeIds).toEqual([]);

    doc.destroy();
  });
});
