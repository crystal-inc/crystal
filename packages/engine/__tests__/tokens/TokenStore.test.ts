import { describe, it, expect, vi } from 'vitest';
import * as Y from 'yjs';
import { TokenStore } from '../../src/tokens/TokenStore';
import { parseTokenId } from '../../src/tokens/identity';
import type { Token, TokenId } from '../../src/tokens/types';

const ORIGIN = Symbol('test');

function freshStore() {
  const ydoc = new Y.Doc();
  const ySets = ydoc.getMap<Y.Map<unknown>>('tokenSets');
  const yTokenThemes = ydoc.getMap<Y.Map<unknown>>('themes');
  const yTokenThemeGroups = ydoc.getMap<Y.Map<unknown>>('themeGroups');
  const yActiveTokenThemes = ydoc.getMap<string>('activeThemes');
  const ySetStatuses = ydoc.getMap<string>('tokenSetStatuses');
  const store = new TokenStore(
    ydoc,
    ySets,
    yTokenThemes,
    yTokenThemeGroups,
    yActiveTokenThemes,
    ySetStatuses,
    ORIGIN,
  );
  return { ydoc, store, yActiveTokenThemes, ySetStatuses };
}

function putToken(
  store: TokenStore,
  setId: string,
  rawId: string,
  path: string,
  token: Token,
): TokenId {
  const tokenId = parseTokenId(rawId);
  store.setToken(setId, tokenId, {
    ...token,
    id: tokenId,
    setId,
    path,
    name: path,
  });
  return tokenId;
}

describe('TokenStore', () => {
  describe('sets CRUD', () => {
    it('addSet → getSet round-trip', () => {
      const { store } = freshStore();
      store.addSet({ id: 's1', name: 'Base', tokens: {} });
      expect(store.getSet('s1')?.name).toBe('Base');
    });

    it('updateSet renames', () => {
      const { store } = freshStore();
      store.addSet({ id: 's1', name: 'Base', tokens: {} });
      store.updateSet('s1', { name: 'Renamed' });
      expect(store.getSet('s1')?.name).toBe('Renamed');
    });

    it('removeSet drops from shadow and clears its status', () => {
      const { store, ySetStatuses } = freshStore();
      store.addSet({ id: 's1', name: 'Base', tokens: {} });
      store.setTokenSetStatus('s1', 'reference-only');
      expect(ySetStatuses.get('s1')).toBe('reference-only');
      store.removeSet('s1');
      expect(store.getSet('s1')).toBeUndefined();
      expect(ySetStatuses.get('s1')).toBeUndefined();
    });

    it('getSetOrder returns fractional-sorted ids', () => {
      const { store } = freshStore();
      store.addSet({ id: 'a', name: 'A', tokens: {} });
      store.addSet({ id: 'b', name: 'B', tokens: {} });
      store.addSet({ id: 'c', name: 'C', tokens: {} });
      expect(store.getSetOrder()).toEqual(['a', 'b', 'c']);
    });
  });

  describe('tokens CRUD', () => {
    it('setToken → getToken round-trip', () => {
      const { store } = freshStore();
      store.addSet({ id: 's', name: 'S', tokens: {} });
      const tokenId = putToken(store, 's', 'var-primary', 'color.primary', {
        name: 'color.primary',
        type: 'color',
        value: { type: 'color', source: '#ff0000' },
      });
      const v = store.getToken(tokenId);
      expect(v?.type).toBe('color');
    });

    it('renameToken moves the entry', () => {
      const { store } = freshStore();
      store.addSet({ id: 's', name: 'S', tokens: {} });
      const tokenId = putToken(store, 's', 'var-number', 'old.path', {
        name: 'old.path',
        type: 'number',
        value: { type: 'number', source: '10' },
      });
      const r = store.renameToken(tokenId, 'old.path', 'new.path');
      expect(r).toEqual({ ok: true });
      expect(store.getToken(tokenId)?.path).toBe('new.path');
      expect(store.getToken(tokenId)?.type).toBe('number');
    });

    it('renameToken rejects a stale expected path', () => {
      const { store } = freshStore();
      store.addSet({ id: 's', name: 'S', tokens: {} });
      const v = {
        name: 'x',
        type: 'number' as const,
        value: { type: 'number' as const, source: '1' },
      };
      const tokenId = putToken(store, 's', 'var-a', 'a', v);
      const r = store.renameToken(tokenId, 'stale', 'b');
      expect(r).toEqual({ ok: false, reason: 'StaleSource' });
      expect(store.getToken(tokenId)?.path).toBe('a');
    });

    it('batch rename preflights every destination and changes nothing on conflict', () => {
      const { store } = freshStore();
      store.addSet({ id: 's', name: 'S', tokens: {} });
      const v = {
        name: 'x',
        type: 'number' as const,
        value: { type: 'number' as const, source: '1' },
      };
      const a = putToken(store, 's', 'var-a', 'group.a', v);
      const b = putToken(store, 's', 'var-b', 'group.b', v);
      putToken(store, 's', 'var-conflict', 'next.b', v);

      const result = store.renameTokensBatch('s', [
        { tokenId: a, expectedPath: 'group.a', newPath: 'next.a' },
        { tokenId: b, expectedPath: 'group.b', newPath: 'next.b' },
      ]);

      expect(result.ok).toBe(false);
      expect(store.getToken(a)?.path).toBe('group.a');
      expect(store.getToken(b)?.path).toBe('group.b');
    });

    it('batch rename permits destinations vacated by the same complete plan', () => {
      const { store } = freshStore();
      store.addSet({ id: 's', name: 'S', tokens: {} });
      const v = {
        name: 'x',
        type: 'number' as const,
        value: { type: 'number' as const, source: '1' },
      };
      const a = putToken(store, 's', 'var-a', 'a', v);
      const b = putToken(store, 's', 'var-b', 'b', v);

      expect(
        store.renameTokensBatch('s', [
          { tokenId: a, expectedPath: 'a', newPath: 'b' },
          { tokenId: b, expectedPath: 'b', newPath: 'a' },
        ]),
      ).toEqual({ ok: true });
      expect(store.getToken(a)?.path).toBe('b');
      expect(store.getToken(b)?.path).toBe('a');
    });
  });

  describe('modes + collections', () => {
    it('addTheme + getTheme', () => {
      const { store } = freshStore();
      store.addTokenTheme({
        id: 'm1',
        name: 'Dark',
        groupId: 'Color',
        sets: [],
      });
      expect(store.getTokenTheme('m1')?.name).toBe('Dark');
    });

    it('addThemeGroup + getThemeGroup', () => {
      const { store } = freshStore();
      store.addTokenThemeGroup({ id: 'c1', name: 'Color', themeIds: ['m1'] });
      expect(store.getTokenThemeGroup('c1')?.themeIds).toEqual(['m1']);
    });

    it('removeThemeGroup also clears its active mode entry', () => {
      const { store, yActiveTokenThemes } = freshStore();
      store.addTokenThemeGroup({ id: 'c1', name: 'Color', themeIds: ['m1'] });
      store.addTokenTheme({
        id: 'm1',
        name: 'Dark',
        groupId: 'Color',
        sets: [],
      });
      store.setActiveTokenTheme('c1', 'm1');
      expect(yActiveTokenThemes.get('c1')).toBe('m1');
      store.removeTokenThemeGroup('c1');
      expect(yActiveTokenThemes.get('c1')).toBeUndefined();
    });
  });

  describe('active modes + derived statuses', () => {
    it('setActiveTheme writes to Y.Doc and derives statuses without replacing manual fallback', () => {
      const { store, yActiveTokenThemes, ySetStatuses } = freshStore();
      store.addSet({ id: 'base', name: 'Base', tokens: {} });
      store.addSet({ id: 'dark', name: 'Dark', tokens: {} });
      store.addTokenTheme({
        id: 'light-mode',
        name: 'Light',
        groupId: 'Color',
        sets: [
          { setId: 'base', status: 'enabled' },
          { setId: 'dark', status: 'disabled' },
        ],
      });
      store.addTokenThemeGroup({
        id: 'col',
        name: 'Color',
        themeIds: ['light-mode'],
      });
      store.setActiveTokenTheme('col', 'light-mode');
      expect(yActiveTokenThemes.get('col')).toBe('light-mode');
      expect(store.getTokenSetStatus('base')).toBe('enabled');
      expect(store.getTokenSetStatus('dark')).toBe('disabled');
      expect(ySetStatuses.size).toBe(0);
    });

    it('clearAllActiveThemes restores manual statuses', () => {
      const { store, yActiveTokenThemes } = freshStore();
      store.addSet({ id: 'base', name: 'Base', tokens: {} });
      store.addTokenTheme({
        id: 'm',
        name: 'M',
        groupId: 'Color',
        sets: [{ setId: 'base', status: 'enabled' }],
      });
      store.addTokenThemeGroup({ id: 'c', name: 'Color', themeIds: ['m'] });
      store.setActiveTokenTheme('c', 'm');
      store.clearAllActiveTokenThemes();
      expect(yActiveTokenThemes.size).toBe(0);
      // The implicit manual status for a Set with no row is enabled.
      expect(store.getTokenSetStatus('base')).toBe('enabled');
    });

    it('setTokenSetStatus (manual override) clears active modes', () => {
      const { store, yActiveTokenThemes } = freshStore();
      store.addSet({ id: 's', name: 'S', tokens: {} });
      store.addTokenTheme({
        id: 'm',
        name: 'M',
        groupId: 'G',
        sets: [{ setId: 's', status: 'enabled' }],
      });
      store.addTokenThemeGroup({ id: 'c', name: 'C', themeIds: ['m'] });
      store.setActiveTokenTheme('c', 'm');
      expect(yActiveTokenThemes.size).toBe(1);
      store.setTokenSetStatus('s', 'reference-only');
      expect(yActiveTokenThemes.size).toBe(0);
      expect(store.getTokenSetStatus('s')).toBe('reference-only');
    });

    /**
     * Seeding a NEW Set's status is not the same act as overriding an existing
     * one, and only the second means "stop deriving statuses from a Token
     * Theme". A Set being created has no status to override and is in no mode,
     * so its fallback can be established without disturbing the active
     * selection — which is what lets a Set be duplicated without wiping the
     * user's Token Themes.
     */
    it('addSet seeds a status WITHOUT clearing active modes', () => {
      const { store, yActiveTokenThemes, ySetStatuses } = freshStore();
      store.addSet({ id: 's', name: 'S', tokens: {} });
      store.addTokenTheme({
        id: 'm',
        name: 'M',
        groupId: 'G',
        sets: [{ setId: 's', status: 'enabled' }],
      });
      store.addTokenThemeGroup({ id: 'c', name: 'C', themeIds: ['m'] });
      store.setActiveTokenTheme('c', 'm');
      expect(yActiveTokenThemes.size).toBe(1);

      store.addSet({ id: 'copy', name: 'Copy', tokens: {} }, { status: 'reference-only' });

      expect(yActiveTokenThemes.size).toBe(1);
      expect(ySetStatuses.get('copy')).toBeDefined();
      expect(store.getManualTokenSetStatus('copy')).toBe('reference-only');
      // The active mode still decides the EFFECTIVE status, and it never
      // mentioned the new Set — so the seeded fallback stays inert under it.
      expect(store.getTokenSetStatus('copy')).toBe('disabled');
    });

    it('addSet without a status writes no status row at all', () => {
      const { store, ySetStatuses } = freshStore();
      store.addSet({ id: 's', name: 'S', tokens: {} });

      expect(ySetStatuses.get('s')).toBeUndefined();
      expect(store.getManualTokenSetStatus('s')).toBe('enabled');
    });

    /**
     * The option is CREATION-only, and that is enforced structurally rather
     * than stated: `addSet` returns before the status write when the Set is
     * already live. Without this, the option would be a second way to assert a
     * manual status — the one thing it must never become, because that write
     * is what clears the active Token Themes.
     */
    it('addSet ignores a status option for a Set that already exists', () => {
      const { store, yActiveTokenThemes, ySetStatuses } = freshStore();
      store.addSet({ id: 's', name: 'S', tokens: {} });
      store.addTokenTheme({
        id: 'm',
        name: 'M',
        groupId: 'G',
        sets: [{ setId: 's', status: 'enabled' }],
      });
      store.addTokenThemeGroup({ id: 'c', name: 'C', themeIds: ['m'] });
      store.setActiveTokenTheme('c', 'm');

      const result = store.addSet(
        { id: 's', name: 'Renamed', tokens: {} },
        { status: 'disabled' },
      );

      expect(result).toEqual({ ok: true, setId: 's' });
      expect(ySetStatuses.get('s')).toBeUndefined();
      expect(store.getManualTokenSetStatus('s')).toBe('enabled');
      expect(store.getSet('s')?.name).toBe('S');
      expect(yActiveTokenThemes.size).toBe(1);
    });

    it('getContextWithOverrides substitutes per-collection mode for status derivation', () => {
      const { store } = freshStore();
      // Two sets: one per mode.
      store.addSet({ id: 'light-set', name: 'Light', tokens: {} });
      store.addSet({ id: 'dark-set', name: 'Dark', tokens: {} });
      putToken(store, 'light-set', 'var-light-bg', 'bg', {
        name: 'bg',
        type: 'color',
        value: { type: 'color', source: '#ffffff' },
      });
      putToken(store, 'dark-set', 'var-dark-bg', 'bg', {
        name: 'bg',
        type: 'color',
        value: { type: 'color', source: '#000000' },
      });
      // Two modes: Light enables light-set, Dark enables dark-set.
      store.addTokenTheme({
        id: 'light',
        name: 'Light',
        groupId: 'Color',
        sets: [
          { setId: 'light-set', status: 'enabled' },
          { setId: 'dark-set', status: 'disabled' },
        ],
      });
      store.addTokenTheme({
        id: 'dark',
        name: 'Dark',
        groupId: 'Color',
        sets: [
          { setId: 'dark-set', status: 'enabled' },
          { setId: 'light-set', status: 'disabled' },
        ],
      });
      store.addTokenThemeGroup({
        id: 'col',
        name: 'Color',
        themeIds: ['light', 'dark'],
      });
      store.setActiveTokenTheme('col', 'light');

      // Global: Light is active, light-set 'bg' resolves white.
      expect(store.resolve('bg')).toMatchObject({ kind: 'Resolved', value: { r: 1 } });

      // With Dark override → dark-set wins.
      const scoped = store.getContextWithOverrides({ col: 'dark' });
      const v = scoped.flatContext.get('bg');
      expect(v).toBeDefined();
      // Dark set has bg = #000000; source should reflect that.
      expect((v!.value as any).source).toBe('#000000');
      expect(scoped.enabledPaths.has('bg')).toBe(true);
    });

    it('flatContext reflects enabled sets', () => {
      const { store } = freshStore();
      store.addSet({ id: 's', name: 'S', tokens: {} });
      putToken(store, 's', 'var-a', 'a', {
        name: 'a',
        type: 'number',
        value: { type: 'number', source: '5' },
      });
      // New sets default to status 'enabled' (no status row written yet).
      const ctx = store.getFlatContext();
      expect(ctx.get('a')?.type).toBe('number');
    });
  });

  describe('subscribe', () => {
    it('fires on mutations', () => {
      const { store } = freshStore();
      const cb = vi.fn();
      store.subscribe(cb);
      store.addSet({ id: 's', name: 'S', tokens: {} });
      expect(cb).toHaveBeenCalled();
    });

    it('fires on activeModes write via Y observer', () => {
      const { store } = freshStore();
      const cb = vi.fn();
      store.subscribe(cb);
      store.addTokenThemeGroup({ id: 'c', name: 'C', themeIds: ['m'] });
      store.addTokenTheme({
        id: 'm',
        name: 'M',
        groupId: 'G',
        sets: [],
      });
      cb.mockClear();
      store.setActiveTokenTheme('c', 'm');
      expect(cb).toHaveBeenCalled();
    });
  });

  describe('base font size', () => {
    it('round-trips and rejects invalid', () => {
      const { store } = freshStore();
      store.setBaseFontSize(20);
      expect(store.getBaseFontSize()).toBe(20);
      store.setBaseFontSize(-5);
      expect(store.getBaseFontSize()).toBe(20);
    });

    /**
     * The setting is only a setting if reading a value through the store
     * honours it. It did not: `setBaseFontSize(20)` moved what the canvas
     * wrote and left `resolve()` measuring every `rem` against 16, so the
     * Tokens panel and the canvas disagreed about the same Token.
     */
    it.each([
      ['a literal rem', '1rem', 20],
      ['a rem behind a reference', '{base.rem}', 20],
      ['a rem inside arithmetic', '1rem * 2', 40],
      ['a referenced rem inside arithmetic', '{base.rem} * 2', 40],
      ['a px, which the setting does not move', '16px', 16],
    ])('resolves %s against the document setting', (_label, source, expected) => {
      const { store } = freshStore();
      store.addSet({ id: 's1', name: 'Base', tokens: {} });
      store.setBaseFontSize(20);
      putToken(store, 's1', 'tok_rem', 'base.rem', {
        name: 'rem',
        type: 'dimension',
        value: { type: 'dimension', source: '1rem' },
      });
      putToken(store, 's1', 'tok_probe', 'probe', {
        name: 'probe',
        type: 'dimension',
        value: { type: 'dimension', source },
      });

      expect(store.resolve('probe')).toMatchObject({
        kind: 'Resolved',
        value: expected,
      });
    });

    it('carries the setting into a composite part', () => {
      const { store } = freshStore();
      store.addSet({ id: 's1', name: 'Base', tokens: {} });
      store.setBaseFontSize(20);
      putToken(store, 's1', 'tok_type', 'heading', {
        name: 'heading',
        type: 'typography',
        value: {
          type: 'typography',
          parts: {
            fontFamily: 'Inter',
            fontSize: '1rem',
            fontWeight: '400',
            lineHeight: '1.5',
            letterSpacing: '0',
          },
        },
      } as unknown as Token);

      expect(store.resolve('heading')).toMatchObject({
        kind: 'Resolved',
        value: { fontSize: 20 },
      });
    });

    it('exposes the setting on the resolution contexts it hands out', () => {
      // The two contexts are the seam the fix hangs off: anything resolving
      // through one of them gets the document's setting without the caller
      // having to remember a trailing argument.
      const { store } = freshStore();
      store.setBaseFontSize(20);

      expect(store.getResolutionContext().baseFontSize).toBe(20);
      expect(store.getFlatResolutionContext().baseFontSize).toBe(20);
    });
  });
});
