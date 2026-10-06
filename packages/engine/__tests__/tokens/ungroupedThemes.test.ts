import { describe, expect, it } from 'vitest';
import { it as property, fc } from '@fast-check/vitest';
import * as Y from 'yjs';
import {
  TokenStore,
  TokenThemeStore,
  UNGROUPED_TOKEN_THEME_GROUP_ID as UNGROUPED,
  applyPreparedTokenStoreImport,
  prepareTokenStoreImport,
  serializeTokenStore,
} from '@repo/engine/tokens';

function client(doc = new Y.Doc()) {
  const tokens = new TokenStore(
    doc,
    doc.getMap('tokenSets'),
    doc.getMap('themes'),
    doc.getMap('themeGroups'),
    doc.getMap('activeThemes'),
    doc.getMap('tokenSetStatuses'),
    'test',
  );
  return { doc, tokens, themes: new TokenThemeStore(tokens) };
}

function addTheme(
  state: ReturnType<typeof client>,
  id: string,
  name: string,
  setId: string,
) {
  if (!state.tokens.getTokenThemeGroup(UNGROUPED)) {
    expect(state.themes.createGroup({ id: UNGROUPED, name: 'Themes' }).ok).toBe(
      true,
    );
  }
  expect(
    state.themes.createTokenTheme({
      id,
      name,
      groupId: UNGROUPED,
      sets: [{ setId, status: 'enabled' }],
    }),
  ).toEqual({ ok: true, themeId: id });
}

function sync(left: Y.Doc, right: Y.Doc) {
  const leftUpdate = Y.encodeStateAsUpdate(left);
  const rightUpdate = Y.encodeStateAsUpdate(right);
  Y.applyUpdate(left, rightUpdate);
  Y.applyUpdate(right, leftUpdate);
}

describe('Ungrouped themes', () => {
  it('invalidates its projection when membership changes and releases it on destroy', () => {
    const state = client();
    state.tokens.addSet({ id: 'core', name: 'Core', tokens: {} });
    addTheme(state, 'alpha', 'Alpha', 'core');
    const first = state.tokens.getTokenThemeGroups();
    expect(state.tokens.getTokenThemeGroups()).toBe(first);
    addTheme(state, 'bravo', 'Bravo', 'core');
    const updated = state.tokens.getTokenThemeGroups();
    expect(updated).not.toBe(first);
    expect(updated.get(UNGROUPED)?.themeIds).toEqual(['alpha', 'bravo']);
    expect(state.tokens.getTokenThemeGroups()).toBe(updated);

    state.tokens.destroy();
    const afterDestroy = state.tokens.getTokenThemeGroups();
    expect(afterDestroy).not.toBe(updated);
    expect(afterDestroy.get(UNGROUPED)?.themeIds).toEqual(['alpha', 'bravo']);
    expect(state.tokens.getTokenThemeGroups()).not.toBe(afterDestroy);
    state.doc.destroy();
  });

  property.prop([
    fc.uniqueArray(fc.nat({ max: 1000 }), { minLength: 2, maxLength: 8 }),
  ])(
    'round-trips every independently merged theme after concurrent creation',
    (identities) => {
      const left = client();
      left.tokens.addSet({ id: 'core', name: 'Core', tokens: {} });
      const right = client();
      sync(left.doc, right.doc);
      identities.forEach((identity, index) => {
        addTheme(
          index % 2 === 0 ? left : right,
          `theme-${identity}`,
          `Theme ${identity}`,
          'core',
        );
      });
      sync(left.doc, right.doc);
      const expectedIds = identities.map((id) => `theme-${id}`).sort();
      expect(left.tokens.getTokenThemeGroup(UNGROUPED)?.themeIds).toEqual(
        expectedIds,
      );
      expect(right.tokens.getTokenThemeGroup(UNGROUPED)?.themeIds).toEqual(
        expectedIds,
      );
      const serialized = serializeTokenStore(left.tokens);
      const restored = client();
      const prepared = prepareTokenStoreImport(
        restored.tokens,
        JSON.parse(JSON.stringify(serialized)),
        'replace',
      );
      expect(prepared.ok).toBe(true);
      if (!prepared.ok) throw new Error('Round-trip failed');
      expect(
        applyPreparedTokenStoreImport(restored.tokens, prepared.value).ok,
      ).toBe(true);
      expect(serializeTokenStore(restored.tokens)).toEqual(serialized);
      left.tokens.destroy();
      right.tokens.destroy();
      restored.tokens.destroy();
      left.doc.destroy();
      right.doc.destroy();
      restored.doc.destroy();
    },
  );

  it('keeps both first themes after concurrent creation and remains editable after reopening', () => {
    const left = client();
    left.tokens.addSet({ id: 'core', name: 'Core', tokens: {} });
    const right = client();
    sync(left.doc, right.doc);
    addTheme(left, 'alpha', 'Alpha', 'core');
    addTheme(right, 'bravo', 'Bravo', 'core');
    sync(left.doc, right.doc);

    for (const state of [left, right]) {
      expect(state.tokens.getTokenThemeGroup(UNGROUPED)?.themeIds).toEqual([
        'alpha',
        'bravo',
      ]);
      expect(state.tokens.getTokenThemeGroups()).toBe(
        state.tokens.getTokenThemeGroups(),
      );
      expect(
        state.themes.editTokenTheme('bravo', { name: 'Bravo renamed' }),
      ).toEqual({ ok: true });
      expect(state.themes.selectTokenTheme(UNGROUPED, 'bravo')).toEqual({
        ok: true,
      });
      expect(state.tokens.getTokenSetStatus('core')).toBe('enabled');
    }
    const reopenedDoc = new Y.Doc();
    Y.applyUpdate(reopenedDoc, Y.encodeStateAsUpdate(left.doc));
    const reopened = client(reopenedDoc);
    expect(reopened.tokens.getTokenThemeGroup(UNGROUPED)?.themeIds).toEqual([
      'alpha',
      'bravo',
    ]);
    expect(reopened.themes.selectTokenTheme(UNGROUPED, 'alpha').ok).toBe(true);
    const restored = client();
    const prepared = prepareTokenStoreImport(
      restored.tokens,
      serializeTokenStore(left.tokens),
      'replace',
    );
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) throw new Error('Import failed');
    expect(
      applyPreparedTokenStoreImport(restored.tokens, prepared.value).ok,
    ).toBe(true);
    expect(restored.tokens.getTokenThemeGroup(UNGROUPED)?.themeIds).toEqual([
      'alpha',
      'bravo',
    ]);
  });

  it('recovers a surviving theme when deletion of the last theme races with creation', () => {
    const left = client();
    left.tokens.addSet({ id: 'core', name: 'Core', tokens: {} });
    addTheme(left, 'alpha', 'Alpha', 'core');
    const right = client();
    sync(left.doc, right.doc);
    expect(left.themes.deleteTokenTheme('alpha').ok).toBe(true);
    addTheme(right, 'bravo', 'Bravo', 'core');
    sync(left.doc, right.doc);
    expect(left.doc.getMap('themeGroups').has(UNGROUPED)).toBe(false);

    for (const state of [left, right]) {
      expect(state.tokens.getTokenThemeGroup(UNGROUPED)?.themeIds).toEqual([
        'bravo',
      ]);
      expect(state.themes.getTokenThemes().has('bravo')).toBe(true);
      addTheme(state, 'charlie', 'Charlie', 'core');
      expect(state.themes.selectTokenTheme(UNGROUPED, 'charlie').ok).toBe(true);
      expect(state.tokens.getTokenSetStatus('core')).toBe('enabled');
    }
  });

  it('appends themes from another document while preserving the existing selection', () => {
    const existing = client();
    existing.tokens.addSet({ id: 'core-a', name: 'Core A', tokens: {} });
    addTheme(existing, 'alpha', 'Alpha', 'core-a');
    existing.themes.selectTokenTheme(UNGROUPED, 'alpha');
    const incoming = client();
    incoming.tokens.addSet({ id: 'core-b', name: 'Core B', tokens: {} });
    addTheme(incoming, 'bravo', 'Bravo', 'core-b');
    incoming.themes.selectTokenTheme(UNGROUPED, 'bravo');

    const prepared = prepareTokenStoreImport(
      existing.tokens,
      serializeTokenStore(incoming.tokens),
      'append',
    );
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) throw new Error('Append failed');
    expect(
      applyPreparedTokenStoreImport(existing.tokens, prepared.value),
    ).toEqual({ ok: true });
    expect(existing.tokens.getTokenThemeGroup(UNGROUPED)?.themeIds).toEqual([
      'alpha',
      'bravo',
    ]);
    expect(existing.tokens.getActiveTokenThemes().get(UNGROUPED)).toBe('alpha');
    expect(existing.themes.selectTokenTheme(UNGROUPED, 'bravo').ok).toBe(true);
    expect(existing.tokens.getTokenSetStatus('core-b')).toBe('enabled');
    addTheme(existing, 'charlie', 'Charlie', 'core-b');
  });

  it('rejects an appended theme with the same ungrouped name without making writes', () => {
    const existing = client();
    existing.tokens.addSet({ id: 'core-a', name: 'Core A', tokens: {} });
    addTheme(existing, 'alpha', 'Light', 'core-a');
    const incoming = client();
    incoming.tokens.addSet({ id: 'core-b', name: 'Core B', tokens: {} });
    addTheme(incoming, 'bravo', 'Light', 'core-b');
    const before = serializeTokenStore(existing.tokens);

    const prepared = prepareTokenStoreImport(
      existing.tokens,
      serializeTokenStore(incoming.tokens),
      'append',
    );
    expect(prepared.ok).toBe(false);
    if (prepared.ok) throw new Error('Expected name conflict');
    expect(
      prepared.diagnostics.some(
        (issue) =>
          issue.code === 'collision' &&
          issue.path.join('.') === 'themes.bravo.name',
      ),
    ).toBe(true);
    expect(serializeTokenStore(existing.tokens)).toEqual(before);
  });

  it('does not reserve a user-facing group name for the implicit group', () => {
    const state = client();
    state.tokens.addSet({ id: 'core', name: 'Core', tokens: {} });
    addTheme(state, 'alpha', 'Alpha', 'core');
    expect(state.themes.createGroup({ id: 'custom', name: 'Themes' })).toEqual({
      ok: true,
      groupId: 'custom',
    });
    expect(state.tokens.getNameConflicts()).toEqual([]);
    const reopenedDoc = new Y.Doc();
    Y.applyUpdate(reopenedDoc, Y.encodeStateAsUpdate(state.doc));
    expect(client(reopenedDoc).tokens.getNameConflicts()).toEqual([]);
  });

  it('creates ungrouped themes when a user-defined group is already named Themes', () => {
    const state = client();
    state.tokens.addSet({ id: 'core', name: 'Core', tokens: {} });
    expect(state.themes.createGroup({ id: 'custom', name: 'Themes' }).ok).toBe(
      true,
    );
    addTheme(state, 'alpha', 'Alpha', 'core');
    expect(state.tokens.getNameConflicts()).toEqual([]);
  });
});
