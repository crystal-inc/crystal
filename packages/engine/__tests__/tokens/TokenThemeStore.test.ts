import { describe, expect, it } from 'vitest';
import {
  TokenThemeStore,
  applyPreparedTokenStoreImport,
  prepareTokenStoreImport,
  serializeTokenStore,
  TokenStore,
} from '@repo/engine/tokens';
import { createStandaloneTokenStore } from '@repo/engine/testing';
import * as Y from 'yjs';

describe('ThemeStore', () => {
  it('creates identity-owned Themes and resolves an order-independent capability union', () => {
    const tokens = createStandaloneTokenStore();
    tokens.addSet({ id: 'core', name: 'Core', tokens: {} });
    tokens.addSet({ id: 'accent', name: 'Accent', tokens: {} });
    tokens.addSet({ id: 'manual', name: 'Manual', tokens: {} });
    tokens.setTokenSetStatus('core', 'reference-only');
    tokens.setTokenSetStatus('accent', 'enabled');
    tokens.setTokenSetStatus('manual', 'reference-only');

    const themes = new TokenThemeStore(tokens);
    expect(themes.createGroup({ id: 'scheme', name: 'Scheme' })).toEqual({
      ok: true,
      groupId: 'scheme',
    });
    expect(themes.createGroup({ id: 'contrast', name: 'Contrast' })).toEqual({
      ok: true,
      groupId: 'contrast',
    });
    expect(
      themes.createTokenTheme({
        id: 'dark',
        name: 'Dark',
        groupId: 'scheme',
        sets: [
          { setId: 'core', status: 'reference-only' },
          { setId: 'accent', status: 'disabled' },
        ],
      }),
    ).toEqual({ ok: true, themeId: 'dark' });
    expect(
      themes.createTokenTheme({
        id: 'high',
        name: 'High',
        groupId: 'contrast',
        sets: [
          { setId: 'accent', status: 'enabled' },
          { setId: 'core', status: 'disabled' },
        ],
      }),
    ).toEqual({ ok: true, themeId: 'high' });

    expect(themes.selectTokenTheme('contrast', 'high')).toEqual({ ok: true });
    expect(themes.selectTokenTheme('scheme', 'dark')).toEqual({ ok: true });

    expect(themes.getActiveTokenThemes()).toEqual(
      new Map([
        ['scheme', 'dark'],
        ['contrast', 'high'],
      ]),
    );
    expect(themes.getEffectiveSetStatuses()).toEqual(
      new Map([
        ['core', 'reference-only'],
        ['accent', 'enabled'],
        ['manual', 'disabled'],
      ]),
    );

    tokens.setTokenSetStatus('core', 'enabled');

    expect(themes.getActiveTokenThemes()).toEqual(new Map());
    expect(themes.getEffectiveSetStatuses()).toEqual(
      new Map([
        ['core', 'enabled'],
        ['accent', 'enabled'],
        ['manual', 'disabled'],
      ]),
    );
  });

  it('replaces only the active Theme in the selected Theme Group', () => {
    const tokens = createStandaloneTokenStore();
    tokens.addSet({ id: 'set', name: 'Set', tokens: {} });
    const themes = new TokenThemeStore(tokens);
    themes.createGroup({ id: 'scheme', name: 'Scheme' });
    themes.createGroup({ id: 'density', name: 'Density' });
    themes.createTokenTheme({
      id: 'light',
      name: 'Light',
      groupId: 'scheme',
      sets: [{ setId: 'set', status: 'enabled' }],
    });
    themes.createTokenTheme({
      id: 'dark',
      name: 'Dark',
      groupId: 'scheme',
      sets: [{ setId: 'set', status: 'reference-only' }],
    });

    expect(themes.selectTokenTheme('scheme', 'light')).toEqual({ ok: true });
    expect(themes.selectTokenTheme('density', 'dark')).toEqual({
      ok: false,
      reason: 'ThemeGroupMismatch',
      ids: ['density', 'dark'],
    });
    expect(themes.selectTokenTheme('scheme', 'dark')).toEqual({ ok: true });

    expect(themes.getActiveTokenThemes()).toEqual(
      new Map([['scheme', 'dark']]),
    );
    expect(themes.getEffectiveSetStatuses().get('set')).toBe('reference-only');
  });

  it('keeps slash-derived Set folders independent from identity-owned Theme Groups', () => {
    const tokens = createStandaloneTokenStore();
    expect(
      tokens.addSet({ id: 'set', name: 'Brand/Dark', tokens: {} }),
    ).toEqual({ ok: true, setId: 'set' });
    const themes = new TokenThemeStore(tokens);
    expect(themes.createGroup({ id: 'brand', name: 'Brand' })).toEqual({
      ok: true,
      groupId: 'brand',
    });
    expect(
      themes.createTokenTheme({
        id: 'theme',
        name: 'Dark',
        groupId: 'brand',
        sets: [{ setId: 'set', status: 'enabled' }],
      }),
    ).toEqual({ ok: true, themeId: 'theme' });

    expect(themes.getGroup('brand')?.id).toBe('brand');
    expect(tokens.getSet('set')?.name).toBe('Brand/Dark');
  });

  it('round-trips Theme identity, selection, configuration, and manual fallback', () => {
    const source = createStandaloneTokenStore();
    source.addSet({ id: 'set', name: 'Brand/Dark', tokens: {} });
    source.setTokenSetStatus('set', 'reference-only');
    const themes = new TokenThemeStore(source);
    themes.createGroup({ id: 'scheme', name: 'Scheme' });
    themes.createTokenTheme({
      id: 'dark',
      name: 'Dark',
      groupId: 'scheme',
      sets: [{ setId: 'set', status: 'enabled' }],
    });
    themes.selectTokenTheme('scheme', 'dark');

    const serialized = JSON.parse(JSON.stringify(serializeTokenStore(source)));
    const restoredTokens = createStandaloneTokenStore();
    const prepared = prepareTokenStoreImport(
      restoredTokens,
      serialized,
      'replace',
    );
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) throw new Error(prepared.diagnostics[0]?.message);
    expect(
      applyPreparedTokenStoreImport(restoredTokens, prepared.value),
    ).toEqual({ ok: true });
    const restored = new TokenThemeStore(restoredTokens);

    expect(restored.getGroups()).toEqual(themes.getGroups());
    expect(restored.getTokenThemes()).toEqual(themes.getTokenThemes());
    expect(restored.getActiveTokenThemes()).toEqual(
      new Map([['scheme', 'dark']]),
    );
    expect(restored.getEffectiveSetStatuses().get('set')).toBe('enabled');
    expect(restored.unselectTokenTheme('scheme')).toEqual({ ok: true });
    expect(restored.getEffectiveSetStatuses().get('set')).toBe(
      'reference-only',
    );
  });

  it('fails closed when legacy storage assigns one Theme to multiple Groups', () => {
    const tokens = createStandaloneTokenStore();
    tokens.addSet({ id: 'set', name: 'Set', tokens: {} });
    const themes = new TokenThemeStore(tokens);
    themes.createGroup({ id: 'scheme', name: 'Scheme' });
    themes.createGroup({ id: 'density', name: 'Density' });
    themes.createTokenTheme({
      id: 'dark',
      name: 'Dark',
      groupId: 'scheme',
      sets: [{ setId: 'set', status: 'enabled' }],
    });
    tokens.updateTokenThemeGroup('density', { themeIds: ['dark'] });

    expect(themes.selectTokenTheme('scheme', 'dark')).toEqual({
      ok: false,
      reason: 'DuplicateThemeMembership',
      ids: ['dark', 'scheme', 'density'],
    });
    expect(themes.getActiveTokenThemes()).toEqual(new Map());
  });

  it('fails closed when persisted active Theme membership names the wrong Group', () => {
    const ydoc = new Y.Doc();
    const activeModes = ydoc.getMap<string>('activeThemes');
    const tokens = new TokenStore(
      ydoc,
      ydoc.getMap('tokenSets'),
      ydoc.getMap('themes'),
      ydoc.getMap('themeGroups'),
      activeModes,
      ydoc.getMap('tokenSetStatuses'),
      { kind: 'test' },
    );
    tokens.addSet({ id: 'set', name: 'Set', tokens: {} });
    tokens.addTokenThemeGroup({ id: 'scheme', name: 'Scheme', themeIds: [] });
    tokens.addTokenThemeGroup({ id: 'density', name: 'Density', themeIds: [] });
    tokens.addTokenTheme({
      id: 'dark',
      name: 'Dark',
      groupId: 'scheme',
      sets: [{ setId: 'set', status: 'enabled' }],
    });
    tokens.updateTokenThemeGroup('scheme', { themeIds: ['dark'] });

    activeModes.set('density', 'dark');

    expect(tokens.getTokenSetStatus('set')).toBe('disabled');
    expect(tokens.getResolutionSnapshot().enabledPaths.size).toBe(0);
  });

  it('does not cache transient Theme projections that reuse candidate identities', () => {
    const tokens = createStandaloneTokenStore();
    tokens.addSet({ id: 'set', name: 'Set', tokens: {} });
    const collection = new Map([
      ['group', { id: 'group', name: 'Group', themeIds: ['theme'] }],
    ]);
    const projection = (status: 'enabled' | 'disabled') => ({
      collections: collection,
      modes: new Map([
        [
          'theme',
          {
            id: 'theme',
            name: 'Theme',
            groupId: 'group',
            sets: [{ setId: 'set', status }],
          },
        ],
      ]),
      activeModes: new Map([['group', 'theme']]),
      additionalSetIds: [],
    });

    expect(
      tokens
        .getResolutionSnapshot({ tokenThemeProjection: projection('disabled') })
        .setStatuses.get('set'),
    ).toBe('disabled');
    expect(
      tokens
        .getResolutionSnapshot({ tokenThemeProjection: projection('enabled') })
        .setStatuses.get('set'),
    ).toBe('enabled');
  });

  /**
   * A Token Theme whose Group is gone is not a Token Theme any more. It cannot be reached
   * by any UI path, and surfacing it resolves its Group name to `undefined`,
   * which turns the next save into a throw. The read filters it out; the
   * mutation lane still fails closed on it, which is what makes it repairable.
   */
  it('hides a Theme whose Theme Group no longer exists', () => {
    const tokens = createStandaloneTokenStore();
    const themes = new TokenThemeStore(tokens);
    tokens.addTokenThemeGroup({
      id: 'scheme',
      name: 'Scheme',
      themeIds: ['dark'],
    });
    tokens.addTokenTheme({
      id: 'dark',
      name: 'Dark',
      groupId: 'scheme',
      sets: [],
    });
    expect(themes.getTokenThemes().size).toBe(1);

    // Remove the Group beneath it, the way a corrupt or partially-merged
    // document can.
    tokens.removeTokenThemeGroup('scheme');

    expect(themes.getTokenThemes().size).toBe(0);
    expect(themes.getTokenTheme('dark')).toBeUndefined();
    // The record is still there — this is a read filter, not a delete.
    expect(tokens.getTokenThemes().has('dark')).toBe(true);
  });

  /**
   * Membership has two sides. A low-level `groupId` write that left the old
   * Group still listing the Token Theme used to violate the integrity invariant that
   * gates EVERY mutation here — including the deletes that would repair it.
   */
  it('keeps both sides of membership together when a Theme changes Group', () => {
    const tokens = createStandaloneTokenStore();
    const themes = new TokenThemeStore(tokens);
    tokens.addTokenThemeGroup({
      id: 'scheme',
      name: 'Scheme',
      themeIds: ['dark'],
    });
    tokens.addTokenThemeGroup({ id: 'density', name: 'Density', themeIds: [] });
    tokens.addTokenTheme({
      id: 'dark',
      name: 'Dark',
      groupId: 'scheme',
      sets: [],
    });

    expect(tokens.updateTokenTheme('dark', { groupId: 'density' }).ok).toBe(
      true,
    );

    expect(tokens.getTokenThemeGroup('scheme')?.themeIds).toEqual([]);
    expect(tokens.getTokenThemeGroup('density')?.themeIds).toEqual(['dark']);
    expect(themes.getTokenTheme('dark')?.groupId).toBe('density');
    // The store is still mutable — the invariant holds, so nothing is wedged.
    // `dark` was the Group's only Token Theme, so the Group goes with it.
    expect(themes.deleteTokenTheme('dark')).toEqual({
      ok: true,
      removedGroupId: 'density',
    });
  });

  /**
   * A Token Theme Group IS the set of alternatives a designer picks between, so a
   * Group holding none is not a neutral leftover — it still stands in the
   * switcher and still owns an active slot nothing can ever fill.
   */
  it('takes an emptied Theme Group with the last Theme, and says which', () => {
    const tokens = createStandaloneTokenStore();
    const themes = new TokenThemeStore(tokens);
    tokens.addTokenThemeGroup({
      id: 'scheme',
      name: 'Scheme',
      themeIds: ['light', 'dark'],
    });
    tokens.addTokenTheme({
      id: 'light',
      name: 'Light',
      groupId: 'scheme',
      sets: [],
    });
    tokens.addTokenTheme({
      id: 'dark',
      name: 'Dark',
      groupId: 'scheme',
      sets: [],
    });

    // One of two: the Group still has an alternative, so it stays.
    expect(themes.deleteTokenTheme('light')).toEqual({
      ok: true,
      removedGroupId: null,
    });
    expect(themes.getGroups().has('scheme')).toBe(true);

    // The last one: nothing left to pick between.
    expect(themes.deleteTokenTheme('dark')).toEqual({
      ok: true,
      removedGroupId: 'scheme',
    });
    expect(themes.getGroups().has('scheme')).toBe(false);
    expect(tokens.getTokenThemeGroup('scheme')).toBeUndefined();
  });

  it('leaves a Group nobody has emptied alone, however empty it starts', () => {
    // Only REMOVAL cascades. A Group created and not yet populated is a Group
    // being authored, and deleting a Token Theme elsewhere must not sweep it away.
    const tokens = createStandaloneTokenStore();
    const themes = new TokenThemeStore(tokens);
    tokens.addTokenThemeGroup({ id: 'fresh', name: 'Fresh', themeIds: [] });
    tokens.addTokenThemeGroup({
      id: 'scheme',
      name: 'Scheme',
      themeIds: ['dark'],
    });
    tokens.addTokenTheme({
      id: 'dark',
      name: 'Dark',
      groupId: 'scheme',
      sets: [],
    });

    expect(themes.deleteTokenTheme('dark')).toEqual({
      ok: true,
      removedGroupId: 'scheme',
    });
    expect(themes.getGroups().has('fresh')).toBe(true);
  });

  it('clears the active slot of a Group it is about to remove', () => {
    const tokens = createStandaloneTokenStore();
    const themes = new TokenThemeStore(tokens);
    tokens.addTokenThemeGroup({
      id: 'scheme',
      name: 'Scheme',
      themeIds: ['dark'],
    });
    tokens.addTokenTheme({
      id: 'dark',
      name: 'Dark',
      groupId: 'scheme',
      sets: [],
    });
    tokens.setActiveTokenTheme('scheme', 'dark');

    expect(themes.deleteTokenTheme('dark').ok).toBe(true);

    // No dangling active entry pointing at a Group that no longer exists.
    expect(tokens.getActiveTokenThemes().has('scheme')).toBe(false);
  });
});
