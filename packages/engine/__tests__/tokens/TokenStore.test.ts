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
    it('publishes an added set, renames it and removes its explicit status', () => {
      const { store, ySetStatuses } = freshStore();
      const listener = vi.fn();
      store.subscribe(listener);

      store.addSet({ id: 's1', name: 'Base', tokens: {} });
      expect(store.getSet('s1')?.name).toBe('Base');
      expect(listener).toHaveBeenCalled();

      store.updateSet('s1', { name: 'Renamed' });
      expect(store.getSet('s1')?.name).toBe('Renamed');

      store.setTokenSetStatus('s1', 'reference-only');
      expect(ySetStatuses.get('s1')).toBe('reference-only');
      store.removeSet('s1');
      expect(store.getSet('s1')).toBeUndefined();
      expect(ySetStatuses.get('s1')).toBeUndefined();
    });

    it('returns its fractional-sorted set IDs in a frozen array', () => {
      const { store } = freshStore();
      store.addSet({ id: 'a', name: 'A', tokens: {} });
      store.addSet({ id: 'b', name: 'B', tokens: {} });
      store.addSet({ id: 'c', name: 'C', tokens: {} });

      const order = store.getSetOrder();
      expect(order).toEqual(['a', 'b', 'c']);
      expect(Object.isFrozen(order)).toBe(true);
      expect(() => (order as string[]).splice(0, 1)).toThrow();
      expect(store.getSetOrder()).toEqual(['a', 'b', 'c']);
    });
  });

  describe('tokens CRUD', () => {
    it('publishes the stored color in a set with implicit enabled status', () => {
      const { store } = freshStore();
      store.addSet({ id: 's', name: 'S', tokens: {} });
      const tokenId = putToken(store, 's', 'var-primary', 'color.primary', {
        name: 'color.primary',
        type: 'color',
        value: { type: 'color', source: '#ff0000' },
      });
      const token = store.getToken(tokenId);
      expect(token).toMatchObject({
        type: 'color',
        value: { type: 'color', source: '#ff0000' },
      });
      expect(store.getFlatContext().get('color.primary')).toMatchObject({
        id: tokenId,
        type: 'color',
      });
    });

    it('rejects a stale expected path before renaming the same token', () => {
      const { store } = freshStore();
      store.addSet({ id: 's', name: 'S', tokens: {} });
      const tokenId = putToken(store, 's', 'var-number', 'old.path', {
        name: 'old.path',
        type: 'number',
        value: { type: 'number', source: '10' },
      });
      expect(store.renameToken(tokenId, 'stale', 'new.path')).toEqual({
        ok: false,
        reason: 'StaleSource',
      });
      expect(store.getToken(tokenId)?.path).toBe('old.path');

      expect(store.renameToken(tokenId, 'old.path', 'new.path')).toEqual({
        ok: true,
      });
      expect(store.getToken(tokenId)?.path).toBe('new.path');
      expect(store.getToken(tokenId)?.type).toBe('number');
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
    it('reads the new mode and collection, publishes activation and removes its active mode entry', () => {
      const { store, yActiveTokenThemes } = freshStore();
      const listener = vi.fn();
      store.subscribe(listener);

      store.addTokenThemeGroup({ id: 'c1', name: 'Color', themeIds: ['m1'] });
      expect(store.getTokenThemeGroup('c1')?.themeIds).toEqual(['m1']);
      store.addTokenTheme({
        id: 'm1',
        name: 'Dark',
        groupId: 'Color',
        sets: [],
      });
      expect(store.getTokenTheme('m1')?.name).toBe('Dark');

      listener.mockClear();
      store.setActiveTokenTheme('c1', 'm1');
      expect(yActiveTokenThemes.get('c1')).toBe('m1');
      expect(listener).toHaveBeenCalled();

      store.removeTokenThemeGroup('c1');
      expect(yActiveTokenThemes.get('c1')).toBeUndefined();
    });
  });

  describe('active modes + derived statuses', () => {
    it('derives statuses from persisted activation and restores the manual fallback on clearing', () => {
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

      store.clearAllActiveTokenThemes();
      expect(yActiveTokenThemes.size).toBe(0);
      // The implicit manual status for a Set with no row is enabled, even
      // when the Theme that was just cleared had disabled that Set.
      expect(store.getTokenSetStatus('base')).toBe('enabled');
      expect(store.getTokenSetStatus('dark')).toBe('enabled');
      expect(ySetStatuses.size).toBe(0);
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

    it('only seeds manual status on new sets without disturbing the active mode', () => {
      const { store, yActiveTokenThemes, ySetStatuses } = freshStore();
      store.addSet({ id: 's', name: 'S', tokens: {} });
      expect(ySetStatuses.get('s')).toBeUndefined();
      expect(store.getManualTokenSetStatus('s')).toBe('enabled');

      store.addTokenTheme({
        id: 'm',
        name: 'M',
        groupId: 'G',
        sets: [{ setId: 's', status: 'enabled' }],
      });
      store.addTokenThemeGroup({ id: 'c', name: 'C', themeIds: ['m'] });
      store.setActiveTokenTheme('c', 'm');
      expect(yActiveTokenThemes.get('c')).toBe('m');

      // Re-adding an existing Set cannot turn its creation option into a
      // manual override, which would clear the active mode.
      const existing = store.addSet(
        { id: 's', name: 'Renamed', tokens: {} },
        { status: 'disabled' },
      );
      expect(existing).toEqual({ ok: true, setId: 's' });
      expect(ySetStatuses.get('s')).toBeUndefined();
      expect(store.getManualTokenSetStatus('s')).toBe('enabled');
      expect(store.getSet('s')?.name).toBe('S');
      expect(yActiveTokenThemes.get('c')).toBe('m');
      expect(yActiveTokenThemes.size).toBe(1);

      store.addSet(
        { id: 'copy', name: 'Copy', tokens: {} },
        { status: 'reference-only' },
      );
      expect(yActiveTokenThemes.get('c')).toBe('m');
      expect(yActiveTokenThemes.size).toBe(1);
      expect(ySetStatuses.get('copy')).toBeDefined();
      expect(store.getManualTokenSetStatus('copy')).toBe('reference-only');
      // The mode never mentioned the new Set, so its seeded manual status
      // remains inactive until the mode is cleared.
      expect(store.getTokenSetStatus('copy')).toBe('disabled');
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
      expect(store.resolve('bg')).toMatchObject({
        kind: 'Resolved',
        value: { r: 1 },
      });

      // With Dark override → dark-set wins.
      const scoped = store.getContextWithOverrides({ col: 'dark' });
      const v = scoped.flatContext.get('bg');
      expect(v).toBeDefined();
      // Dark set has bg = #000000; source should reflect that.
      expect((v!.value as any).source).toBe('#000000');
      expect(scoped.enabledPaths.has('bg')).toBe(true);
    });
  });

  describe('base font size', () => {
    it('round-trips into the cold resolution contexts and rejects invalid sizes', () => {
      const { store } = freshStore();
      store.setBaseFontSize(20);
      expect(store.getResolutionContext().baseFontSize).toBe(20);
      expect(store.getFlatResolutionContext().baseFontSize).toBe(20);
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
    it('resolves literal, referenced and arithmetic values at the document base size', () => {
      const { store } = freshStore();
      store.addSet({ id: 's1', name: 'Base', tokens: {} });
      store.setBaseFontSize(20);

      const probes = [
        ['literal', '1rem', 20],
        ['reference', '{base.rem}', 20],
        ['arithmetic', '1rem * 2', 40],
        ['reference-arithmetic', '{base.rem} * 2', 40],
        ['absolute', '16px', 16],
      ] as const;
      putToken(store, 's1', 'tok_rem', 'base.rem', {
        name: 'rem',
        type: 'dimension',
        value: { type: 'dimension', source: '1rem' },
      });
      for (const [path, source] of probes) {
        putToken(store, 's1', `tok_${path}`, path, {
          name: path,
          type: 'dimension',
          value: { type: 'dimension', source },
        });
      }
      for (const [path, , expected] of probes) {
        expect(store.resolve(path), path).toMatchObject({
          kind: 'Resolved',
          value: expected,
        });
      }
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
  });
});
