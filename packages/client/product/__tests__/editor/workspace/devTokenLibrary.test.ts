import { describe, expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { TOKEN_DOMAIN, resolveTokenValue } from '@repo/engine/tokens';
import type { TokenType } from '@repo/engine/tokens';
import { seedTokenLibrary } from '@/features/editor/core/workspace/devTokenLibrary';

/**
 * The dev Token library is data, and data with no test rots in silence: a type
 * renamed in the registry, a reference whose target moved, a composite part
 * that stopped being accepted — none of it would raise anything until someone
 * opened the panel and found half a library missing.
 *
 * So this asserts the two things that make it worth seeding at all: every
 * Token WRITES, and every Token RESOLVES. A library that only writes is a list
 * of names.
 */
async function seeded(name: string) {
  const doc = await WorkspaceTesting.open({
    workspaceId: `dev-token-library-${name}-${Math.random().toString(36).slice(2)}`,
  });
  const report = await seedTokenLibrary(doc);
  return { doc, report };
}

describe('the dev Token library', () => {
  it('writes every Token it declares', async () => {
    const { doc, report } = await seeded('writes');

    const stored = [...doc.tokenStore.getSets().values()].reduce(
      (total, set) => total + set.tokens.size,
      0,
    );
    expect(stored).toBe(report.tokens);
    expect(report.sets).toBe(5);
    expect(report.themes).toBe(2);

    doc.destroy();
  });

  it('covers every Token type the registry defines', async () => {
    const { doc } = await seeded('types');

    const seen = new Set<TokenType>();
    for (const set of doc.tokenStore.getSets().values()) {
      for (const token of set.tokens.values()) seen.add(token.type);
    }

    // Against the registry rather than a copied list, so a new type fails here
    // the day it is added instead of being quietly uncovered.
    expect([...seen].sort()).toEqual(
      TOKEN_DOMAIN.types.map((summary) => summary.type).sort(),
    );

    doc.destroy();
  });

  it('resolves every Token, so no reference points at nothing', async () => {
    const { doc } = await seeded('resolves');
    const context = doc.tokenStore.getFlatContext();

    let examined = 0;
    const unresolved: string[] = [];
    for (const set of doc.tokenStore.getSets().values()) {
      for (const token of set.tokens.values()) {
        examined += 1;
        const result = resolveTokenValue(token.value, token.type, context);
        if (result.kind !== 'Resolved') {
          unresolved.push(`${token.path ?? token.name} → ${result.kind}`);
        }
      }
    }

    // An empty list is only good news if the loop had something to walk. This
    // assertion caught its own first draft, which read the Set's token Map as
    // a plain object, examined nothing, and reported everything resolved.
    expect(examined).toBeGreaterThan(100);
    // Named rather than counted: "3 unresolved" sends the reader back to the
    // panel to find out which, and the whole point of a failure is to say.
    expect(unresolved).toEqual([]);

    doc.destroy();
  });

  it('gives the same path a different value under each Theme', async () => {
    const { doc } = await seeded('themes');
    const groups = [...doc.tokenStore.getTokenThemeGroups().values()];
    const group = groups.find((candidate) => candidate.name === 'Mode');
    if (!group) throw new Error('the library did not create its Theme Group');

    const read = (): string => {
      const token = doc.tokenStore.resolve('surface.page');
      if (token?.kind !== 'Resolved') {
        throw new Error(`surface.page did not resolve: ${token?.kind}`);
      }
      return JSON.stringify(token.value);
    };

    const [lightId, darkId] = group.themeIds;
    if (!lightId || !darkId) throw new Error('the Theme Group is not a pair');

    doc.tokenStore.setActiveTokenTheme(group.id, lightId);
    const light = read();
    doc.tokenStore.setActiveTokenTheme(group.id, darkId);
    const dark = read();

    // This is the whole claim a Theme makes: one path, two answers, nothing
    // re-applied in between.
    expect(light).not.toBe(dark);

    doc.destroy();
  });

  it('seeds a scene with something for every part of the library to land on', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `dev-token-library-scene-${Math.random().toString(36).slice(2)}`,
    });
    const page = doc.getPages()[0];
    if (!page) throw new Error('the test workspace has no page');

    const report = await seedTokenLibrary(doc, { scene: page.sceneGraph });
    expect(report.nodes).toBe(page.sceneGraph.getAllNodes().size);

    const nodes = [...page.sceneGraph.getAllNodes().values()];
    const types = new Set(nodes.map((node) => node.type));
    // Each of these answers a different half of the library: text is the only
    // thing typography can reach, a section is the only nesting above a frame,
    // and a frame is the only thing that holds children at all.
    expect(types).toContain('rect');
    expect(types).toContain('frame');
    expect(types).toContain('section');
    expect(types).toContain('text');

    // The gap is what every spacing Token binds to, and only a frame that
    // actually CARRIES a layout has one. `layout: null` is the default every
    // container is born with, so presence of the key proves nothing — this
    // asserts a configured layout, which is the thing with a gap in it.
    const withLayout = nodes.filter(
      (node) => (node.components.children?.layout ?? null) !== null,
    );
    expect(withLayout.map((node) => node.name)).toEqual(['Auto Frame']);

    // Nesting is real rather than four rows at the root.
    expect(nodes.some((node) => node.parentId !== null)).toBe(true);

    doc.destroy();
  });

  it('is replaced rather than duplicated when it is seeded twice', async () => {
    const { doc, report } = await seeded('twice');
    const second = await seedTokenLibrary(doc);

    expect(second.tokens).toBe(report.tokens);
    expect(doc.tokenStore.getSets().size).toBe(report.sets);
    expect(doc.tokenStore.getTokenThemes().size).toBe(report.themes);

    doc.destroy();
  });
});
