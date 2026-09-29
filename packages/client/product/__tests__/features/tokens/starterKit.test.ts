import { describe, expect, it } from 'vitest';
import { prepareTokenStoreImport } from '@repo/engine/tokens';
import { createStandaloneTokenStore } from '@repo/engine/testing';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  buildStarterKit,
  insertStarterKit,
} from '@/features/tokens/shared/operations/starterKit';

describe('buildStarterKit', () => {
  it('is a valid append into an empty store', () => {
    const prepared = prepareTokenStoreImport(
      createStandaloneTokenStore(),
      buildStarterKit(),
      'append',
    );
    expect(prepared.ok).toBe(true);
  });

  it('holds the palette, scales, two typography tokens and a Mode group with Light/Dark', () => {
    const kit = buildStarterKit();
    const types = Object.values(kit.tokens).map((token) => token.type);
    expect(types.filter((type) => type === 'typography')).toHaveLength(2);
    for (const type of ['color', 'spacing', 'borderRadius', 'fontSize'] as const) {
      expect(types).toContain(type);
    }
    const [group] = Object.values(kit.themeGroups);
    expect(group!.name).toBe('Mode');
    expect(group!.themeIds.map((id) => kit.themes[id]!.name)).toEqual([
      'Light',
      'Dark',
    ]);
    expect(kit.activeThemes[group!.id]).toBe(group!.themeIds[0]);
  });

  it('mints fresh ids every time, so it can be inserted twice', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'starter-kit-twice' });
    try {
      expect(await insertStarterKit(doc)).toEqual({ ok: true });
      const tokensAfterFirst = [...doc.tokenStore.getSets().values()].reduce(
        (sum, set) => sum + set.tokens.size,
        0,
      );
      expect(tokensAfterFirst).toBeGreaterThan(10);

      expect(
        prepareTokenStoreImport(doc.tokenStore, buildStarterKit(), 'append').ok,
      ).toBe(true);
      expect(await insertStarterKit(doc)).toEqual({ ok: true });
      const tokensAfterSecond = [...doc.tokenStore.getSets().values()].reduce(
        (sum, set) => sum + set.tokens.size,
        0,
      );
      expect(tokensAfterSecond).toBe(tokensAfterFirst * 2);
    } finally {
      doc.destroy();
    }
  });
});
