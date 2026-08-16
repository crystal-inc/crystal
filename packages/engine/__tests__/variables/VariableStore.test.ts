import { describe, it, expect, vi } from 'vitest';
import * as Y from 'yjs';
import { VariableStore } from '../../src/variables/VariableStore';
import { parseVariableId } from '../../src/variables/identity';
import type { Variable, VariableId } from '../../src/variables/types';

const ORIGIN = Symbol('test');

function freshStore() {
  const ydoc = new Y.Doc();
  const ySets = ydoc.getMap<Y.Map<unknown>>('tokenSets');
  const yModes = ydoc.getMap<Y.Map<unknown>>('themes');
  const yCollections = ydoc.getMap<Y.Map<unknown>>('themeGroups');
  const yActiveModes = ydoc.getMap<string>('activeThemes');
  const ySetStatuses = ydoc.getMap<string>('tokenSetStatuses');
  const store = new VariableStore(
    ydoc,
    ySets,
    yModes,
    yCollections,
    yActiveModes,
    ySetStatuses,
    ORIGIN,
  );
  return { ydoc, store, yActiveModes, ySetStatuses };
}

function putVariable(
  store: VariableStore,
  setId: string,
  rawId: string,
  path: string,
  variable: Variable,
): VariableId {
  const variableId = parseVariableId(rawId);
  store.setVariable(setId, variableId, {
    ...variable,
    id: variableId,
    setId,
    path,
    name: path,
  });
  return variableId;
}

describe('VariableStore', () => {
  describe('sets CRUD', () => {
    it('addSet → getSet round-trip', () => {
      const { store } = freshStore();
      store.addSet({ id: 's1', name: 'Base', variables: {} });
      expect(store.getSet('s1')?.name).toBe('Base');
    });

    it('updateSet renames', () => {
      const { store } = freshStore();
      store.addSet({ id: 's1', name: 'Base', variables: {} });
      store.updateSet('s1', { name: 'Renamed' });
      expect(store.getSet('s1')?.name).toBe('Renamed');
    });

    it('removeSet drops from shadow and clears its status', () => {
      const { store, ySetStatuses } = freshStore();
      store.addSet({ id: 's1', name: 'Base', variables: {} });
      store.setTokenSetStatus('s1', 'reference-only');
      expect(ySetStatuses.get('s1')).toBe('reference-only');
      store.removeSet('s1');
      expect(store.getSet('s1')).toBeUndefined();
      expect(ySetStatuses.get('s1')).toBeUndefined();
    });

    it('getSetOrder returns fractional-sorted ids', () => {
      const { store } = freshStore();
      store.addSet({ id: 'a', name: 'A', variables: {} });
      store.addSet({ id: 'b', name: 'B', variables: {} });
      store.addSet({ id: 'c', name: 'C', variables: {} });
      expect(store.getSetOrder()).toEqual(['a', 'b', 'c']);
    });
  });

  describe('variables CRUD', () => {
    it('setVariable → getVariable round-trip', () => {
      const { store } = freshStore();
      store.addSet({ id: 's', name: 'S', variables: {} });
      const variableId = putVariable(store, 's', 'var-primary', 'color.primary', {
        name: 'color.primary',
        type: 'color',
        value: { type: 'color', source: '#ff0000' },
      });
      const v = store.getVariable(variableId);
      expect(v?.type).toBe('color');
    });

    it('renameVariable moves the entry', () => {
      const { store } = freshStore();
      store.addSet({ id: 's', name: 'S', variables: {} });
      const variableId = putVariable(store, 's', 'var-number', 'old.path', {
        name: 'old.path',
        type: 'number',
        value: { type: 'number', source: '10' },
      });
      const r = store.renameVariable(variableId, 'old.path', 'new.path');
      expect(r).toEqual({ ok: true });
      expect(store.getVariable(variableId)?.path).toBe('new.path');
      expect(store.getVariable(variableId)?.type).toBe('number');
    });

    it('renameVariable rejects a stale expected path', () => {
      const { store } = freshStore();
      store.addSet({ id: 's', name: 'S', variables: {} });
      const v = {
        name: 'x',
        type: 'number' as const,
        value: { type: 'number' as const, source: '1' },
      };
      const variableId = putVariable(store, 's', 'var-a', 'a', v);
      const r = store.renameVariable(variableId, 'stale', 'b');
      expect(r).toEqual({ ok: false, reason: 'StaleSource' });
      expect(store.getVariable(variableId)?.path).toBe('a');
    });

    it('batch rename preflights every destination and changes nothing on conflict', () => {
      const { store } = freshStore();
      store.addSet({ id: 's', name: 'S', variables: {} });
      const v = {
        name: 'x',
        type: 'number' as const,
        value: { type: 'number' as const, source: '1' },
      };
      const a = putVariable(store, 's', 'var-a', 'group.a', v);
      const b = putVariable(store, 's', 'var-b', 'group.b', v);
      putVariable(store, 's', 'var-conflict', 'next.b', v);

      const result = store.renameVariablesBatch('s', [
        { variableId: a, expectedPath: 'group.a', newPath: 'next.a' },
        { variableId: b, expectedPath: 'group.b', newPath: 'next.b' },
      ]);

      expect(result.ok).toBe(false);
      expect(store.getVariable(a)?.path).toBe('group.a');
      expect(store.getVariable(b)?.path).toBe('group.b');
    });

    it('batch rename permits destinations vacated by the same complete plan', () => {
      const { store } = freshStore();
      store.addSet({ id: 's', name: 'S', variables: {} });
      const v = {
        name: 'x',
        type: 'number' as const,
        value: { type: 'number' as const, source: '1' },
      };
      const a = putVariable(store, 's', 'var-a', 'a', v);
      const b = putVariable(store, 's', 'var-b', 'b', v);

      expect(
        store.renameVariablesBatch('s', [
          { variableId: a, expectedPath: 'a', newPath: 'b' },
          { variableId: b, expectedPath: 'b', newPath: 'a' },
        ]),
      ).toEqual({ ok: true });
      expect(store.getVariable(a)?.path).toBe('b');
      expect(store.getVariable(b)?.path).toBe('a');
    });
  });

  describe('modes + collections', () => {
    it('addVariableMode + getVariableMode', () => {
      const { store } = freshStore();
      store.addVariableMode({
        id: 'm1',
        name: 'Dark',
        group: 'Color',
        selectedSets: [],
      });
      expect(store.getVariableMode('m1')?.name).toBe('Dark');
    });

    it('addVariableCollection + getVariableCollection', () => {
      const { store } = freshStore();
      store.addVariableCollection({ id: 'c1', name: 'Color', modeIds: ['m1'] });
      expect(store.getVariableCollection('c1')?.modeIds).toEqual(['m1']);
    });

    it('removeVariableCollection also clears its active mode entry', () => {
      const { store, yActiveModes } = freshStore();
      store.addVariableCollection({ id: 'c1', name: 'Color', modeIds: ['m1'] });
      store.addVariableMode({
        id: 'm1',
        name: 'Dark',
        group: 'Color',
        selectedSets: [],
      });
      store.setActiveVariableMode('c1', 'm1');
      expect(yActiveModes.get('c1')).toBe('m1');
      store.removeVariableCollection('c1');
      expect(yActiveModes.get('c1')).toBeUndefined();
    });
  });

  describe('active modes + derived statuses', () => {
    it('setActiveVariableMode writes to Y.Doc and derives statuses without replacing manual fallback', () => {
      const { store, yActiveModes, ySetStatuses } = freshStore();
      store.addSet({ id: 'base', name: 'Base', variables: {} });
      store.addSet({ id: 'dark', name: 'Dark', variables: {} });
      store.addVariableMode({
        id: 'light-mode',
        name: 'Light',
        group: 'Color',
        selectedSets: [
          { setId: 'base', status: 'enabled' },
          { setId: 'dark', status: 'disabled' },
        ],
      });
      store.addVariableCollection({
        id: 'col',
        name: 'Color',
        modeIds: ['light-mode'],
      });
      store.setActiveVariableMode('col', 'light-mode');
      expect(yActiveModes.get('col')).toBe('light-mode');
      expect(store.getTokenSetStatus('base')).toBe('enabled');
      expect(store.getTokenSetStatus('dark')).toBe('disabled');
      expect(ySetStatuses.size).toBe(0);
    });

    it('clearAllActiveVariableModes restores manual statuses', () => {
      const { store, yActiveModes } = freshStore();
      store.addSet({ id: 'base', name: 'Base', variables: {} });
      store.addVariableMode({
        id: 'm',
        name: 'M',
        group: 'Color',
        selectedSets: [{ setId: 'base', status: 'enabled' }],
      });
      store.addVariableCollection({ id: 'c', name: 'Color', modeIds: ['m'] });
      store.setActiveVariableMode('c', 'm');
      store.clearAllActiveVariableModes();
      expect(yActiveModes.size).toBe(0);
      // The implicit manual status for a Set with no row is enabled.
      expect(store.getTokenSetStatus('base')).toBe('enabled');
    });

    it('setTokenSetStatus (manual override) clears active modes', () => {
      const { store, yActiveModes } = freshStore();
      store.addSet({ id: 's', name: 'S', variables: {} });
      store.addVariableMode({
        id: 'm',
        name: 'M',
        group: 'G',
        selectedSets: [{ setId: 's', status: 'enabled' }],
      });
      store.addVariableCollection({ id: 'c', name: 'C', modeIds: ['m'] });
      store.setActiveVariableMode('c', 'm');
      expect(yActiveModes.size).toBe(1);
      store.setTokenSetStatus('s', 'reference-only');
      expect(yActiveModes.size).toBe(0);
      expect(store.getTokenSetStatus('s')).toBe('reference-only');
    });

    /**
     * Seeding a NEW Set's status is not the same act as overriding an existing
     * one, and only the second means "stop deriving statuses from a Theme". A
     * Set being created has no status to override and is in no mode, so its
     * fallback can be established without disturbing the active selection —
     * which is what lets a Set be duplicated without wiping the user's Themes.
     */
    it('addSet seeds a status WITHOUT clearing active modes', () => {
      const { store, yActiveModes, ySetStatuses } = freshStore();
      store.addSet({ id: 's', name: 'S', variables: {} });
      store.addVariableMode({
        id: 'm',
        name: 'M',
        group: 'G',
        selectedSets: [{ setId: 's', status: 'enabled' }],
      });
      store.addVariableCollection({ id: 'c', name: 'C', modeIds: ['m'] });
      store.setActiveVariableMode('c', 'm');
      expect(yActiveModes.size).toBe(1);

      store.addSet({ id: 'copy', name: 'Copy', variables: {} }, { status: 'reference-only' });

      expect(yActiveModes.size).toBe(1);
      expect(ySetStatuses.get('copy')).toBeDefined();
      expect(store.getManualTokenSetStatus('copy')).toBe('reference-only');
      // The active mode still decides the EFFECTIVE status, and it never
      // mentioned the new Set — so the seeded fallback stays inert under it.
      expect(store.getTokenSetStatus('copy')).toBe('disabled');
    });

    it('addSet without a status writes no status row at all', () => {
      const { store, ySetStatuses } = freshStore();
      store.addSet({ id: 's', name: 'S', variables: {} });

      expect(ySetStatuses.get('s')).toBeUndefined();
      expect(store.getManualTokenSetStatus('s')).toBe('enabled');
    });

    /**
     * The option is CREATION-only, and that is enforced structurally rather
     * than stated: `addSet` returns before the status write when the Set is
     * already live. Without this, the option would be a second way to assert a
     * manual status — the one thing it must never become, because that write
     * is what clears the active Themes.
     */
    it('addSet ignores a status option for a Set that already exists', () => {
      const { store, yActiveModes, ySetStatuses } = freshStore();
      store.addSet({ id: 's', name: 'S', variables: {} });
      store.addVariableMode({
        id: 'm',
        name: 'M',
        group: 'G',
        selectedSets: [{ setId: 's', status: 'enabled' }],
      });
      store.addVariableCollection({ id: 'c', name: 'C', modeIds: ['m'] });
      store.setActiveVariableMode('c', 'm');

      const result = store.addSet(
        { id: 's', name: 'Renamed', variables: {} },
        { status: 'disabled' },
      );

      expect(result).toEqual({ ok: true, setId: 's' });
      expect(ySetStatuses.get('s')).toBeUndefined();
      expect(store.getManualTokenSetStatus('s')).toBe('enabled');
      expect(store.getSet('s')?.name).toBe('S');
      expect(yActiveModes.size).toBe(1);
    });

    it('getContextWithOverrides substitutes per-collection mode for status derivation', () => {
      const { store } = freshStore();
      // Two sets: one per mode.
      store.addSet({ id: 'light-set', name: 'Light', variables: {} });
      store.addSet({ id: 'dark-set', name: 'Dark', variables: {} });
      putVariable(store, 'light-set', 'var-light-bg', 'bg', {
        name: 'bg',
        type: 'color',
        value: { type: 'color', source: '#ffffff' },
      });
      putVariable(store, 'dark-set', 'var-dark-bg', 'bg', {
        name: 'bg',
        type: 'color',
        value: { type: 'color', source: '#000000' },
      });
      // Two modes: Light enables light-set, Dark enables dark-set.
      store.addVariableMode({
        id: 'light',
        name: 'Light',
        group: 'Color',
        selectedSets: [
          { setId: 'light-set', status: 'enabled' },
          { setId: 'dark-set', status: 'disabled' },
        ],
      });
      store.addVariableMode({
        id: 'dark',
        name: 'Dark',
        group: 'Color',
        selectedSets: [
          { setId: 'dark-set', status: 'enabled' },
          { setId: 'light-set', status: 'disabled' },
        ],
      });
      store.addVariableCollection({
        id: 'col',
        name: 'Color',
        modeIds: ['light', 'dark'],
      });
      store.setActiveVariableMode('col', 'light');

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
      store.addSet({ id: 's', name: 'S', variables: {} });
      putVariable(store, 's', 'var-a', 'a', {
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
      store.addSet({ id: 's', name: 'S', variables: {} });
      expect(cb).toHaveBeenCalled();
    });

    it('fires on activeModes write via Y observer', () => {
      const { store } = freshStore();
      const cb = vi.fn();
      store.subscribe(cb);
      store.addVariableCollection({ id: 'c', name: 'C', modeIds: ['m'] });
      store.addVariableMode({
        id: 'm',
        name: 'M',
        group: 'G',
        selectedSets: [],
      });
      cb.mockClear();
      store.setActiveVariableMode('c', 'm');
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
  });
});
