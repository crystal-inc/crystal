import { describe, expect, it } from 'vitest';
import {
  prepareTokenStoreImport,
  serializeTokenStore,
} from '@repo/engine/tokens';
import { createStandaloneTokenStore } from '@repo/engine/testing';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  buildStarterKit,
  insertStarterKit,
} from '@/features/tokens/shared/operations/starterKit';

describe('buildStarterKit', () => {
  it.each([
    ['radix', 'color.gray.1', '#111111'],
    ['shadcn', 'color.base.background', 'oklch(0.145 0 0)'],
  ] as const)(
    'resolves %s after switching to Dark',
    async (preset, path, source) => {
      const doc = await WorkspaceTesting.open({
        workspaceId: `preset-dark-${preset}`,
      });
      try {
        expect(await insertStarterKit(doc, preset)).toEqual({ ok: true });
        const store = serializeTokenStore(doc.tokenStore);
        const [group] = Object.values(store.themeGroups);
        const darkId = group!.themeIds.find(
          (id) => store.themes[id]!.name === 'Dark',
        )!;
        doc.tokenStore.setActiveTokenTheme(group!.id, darkId);
        expect(doc.tokenStore.getFlatContext().get(path)?.value).toEqual({
          type: 'color',
          source,
        });
        const unresolved = [...doc.tokenStore.getEnabledPaths()].flatMap(
          (path) => {
            const result = doc.tokenStore.resolve(path);
            return result.kind === 'Resolved' ? [] : [{ path, result }];
          },
        );
        expect(unresolved).toEqual([]);
      } finally {
        doc.destroy();
      }
    },
  );

  it.each([
    ['tailwind', 'color.blue.500', 'oklch(62.3% 0.214 259.815)'],
    ['radix', 'color.blue.9', '#0090ff'],
    ['shadcn', 'color.primary.background', 'oklch(0.205 0 0)'],
  ] as const)(
    'inserts %s source values as one undoable action',
    async (preset, path, source) => {
      const doc = await WorkspaceTesting.open({
        workspaceId: `preset-${preset}`,
      });
      try {
        expect(await insertStarterKit(doc, preset)).toEqual({ ok: true });
        const inserted = serializeTokenStore(doc.tokenStore);
        expect(
          Object.values(inserted.tokens).some(
            (token) =>
              token.path === path &&
              'source' in token.value &&
              token.value.source === source,
          ),
        ).toBe(true);
        expect(
          prepareTokenStoreImport(
            createStandaloneTokenStore(),
            inserted,
            'append',
          ).ok,
        ).toBe(true);
        const unresolved = [...doc.tokenStore.getEnabledPaths()].flatMap(
          (path) => {
            const result = doc.tokenStore.resolve(path);
            return result.kind === 'Resolved' ? [] : [{ path, result }];
          },
        );
        expect(unresolved).toEqual([]);
        if (preset === 'shadcn') {
          expect(doc.tokenStore.resolve('radius.sm')).toEqual({
            kind: 'Resolved',
            value: 6,
          });
        }
        doc.undo.undo();
        expect(doc.tokenStore.getSets().size).toBe(0);
        expect(doc.tokenStore.getTokenThemeGroups().size).toBe(0);
      } finally {
        doc.destroy();
      }
    },
  );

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
    for (const type of [
      'color',
      'spacing',
      'borderRadius',
      'fontSize',
    ] as const) {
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
    const doc = await WorkspaceTesting.open({
      workspaceId: 'starter-kit-twice',
    });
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
