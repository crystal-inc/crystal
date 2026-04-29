import { describe, it, expect, vi } from 'vitest';
import * as Y from 'yjs';
import { VariableStore } from '../../src/variables/VariableStore';

const ORIGIN = Symbol('test');

function freshStore() {
  const ydoc = new Y.Doc();
  const ySets = ydoc.getMap<Y.Map<unknown>>('sets');
  const yModes = ydoc.getMap<Y.Map<unknown>>('modes');
  const yCollections = ydoc.getMap<Y.Map<unknown>>('collections');
  const yActiveModes = ydoc.getMap<string>('activeModes');
  const ySetStatuses = ydoc.getMap<string>('setStatuses');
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
      store.setSetStatus('s1', 'source');
      expect(ySetStatuses.get('s1')).toBe('source');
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
      store.setVariable('s', 'color.primary', {
        name: 'color.primary',
        type: 'color',
        value: { type: 'color', source: '#ff0000' },
      });
      const v = store.getVariable('s', 'color.primary');
      expect(v?.type).toBe('color');
    });

    it('renameVariable moves the entry', () => {
      const { store } = freshStore();
      store.addSet({ id: 's', name: 'S', variables: {} });
      store.setVariable('s', 'old.path', {
        name: 'old.path', type: 'number',
        value: { type: 'number', source: '10' },
      });
      const r = store.renameVariable('s', 'old.path', 'new.path');
      expect(r.conflict).toBe(false);
      expect(store.getVariable('s', 'old.path')).toBeUndefined();
      expect(store.getVariable('s', 'new.path')?.type).toBe('number');
    });

    it('renameVariable detects conflict', () => {
      const { store } = freshStore();
      store.addSet({ id: 's', name: 'S', variables: {} });
      const v = { name: 'x', type: 'number' as const, value: { type: 'number' as const, source: '1' } };
      store.setVariable('s', 'a', v);
      store.setVariable('s', 'b', v);
      const r = store.renameVariable('s', 'a', 'b');
      expect(r.conflict).toBe(true);
    });
  });

  describe('modes + collections', () => {
    it('addVariableMode + getVariableMode', () => {
      const { store } = freshStore();
      store.addVariableMode({
        id: 'm1', name: 'Dark', group: 'Color', selectedSets: [],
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
      store.addVariableMode({ id: 'm1', name: 'Dark', group: 'Color', selectedSets: [] });
      store.setActiveVariableMode('c1', 'm1');
      expect(yActiveModes.get('c1')).toBe('m1');
      store.removeVariableCollection('c1');
      expect(yActiveModes.get('c1')).toBeUndefined();
    });
  });

  describe('active modes + derived statuses', () => {
    it('setActiveVariableMode writes to Y.Doc and derives statuses', () => {
      const { store, yActiveModes, ySetStatuses } = freshStore();
      store.addSet({ id: 'base', name: 'Base', variables: {} });
      store.addSet({ id: 'dark', name: 'Dark', variables: {} });
      store.addVariableMode({
        id: 'light-mode', name: 'Light', group: 'Color',
        selectedSets: [
          { setId: 'base', status: 'enabled' },
          { setId: 'dark', status: 'disabled' },
        ],
      });
      store.addVariableCollection({ id: 'col', name: 'Color', modeIds: ['light-mode'] });
      store.setActiveVariableMode('col', 'light-mode');
      expect(yActiveModes.get('col')).toBe('light-mode');
      expect(ySetStatuses.get('base')).toBe('enabled');
      expect(ySetStatuses.get('dark')).toBe('disabled');
    });

    it('clearAllActiveVariableModes wipes both active modes and derived statuses', () => {
      const { store, yActiveModes } = freshStore();
      store.addSet({ id: 'base', name: 'Base', variables: {} });
      store.addVariableMode({
        id: 'm', name: 'M', group: 'Color',
        selectedSets: [{ setId: 'base', status: 'enabled' }],
      });
      store.addVariableCollection({ id: 'c', name: 'Color', modeIds: ['m'] });
      store.setActiveVariableMode('c', 'm');
      store.clearAllActiveVariableModes();
      expect(yActiveModes.size).toBe(0);
      // With no active modes, all sets fall back to 'disabled'.
      expect(store.getSetStatus('base')).toBe('disabled');
    });

    it('setSetStatus (manual override) clears active modes', () => {
      const { store, yActiveModes } = freshStore();
      store.addSet({ id: 's', name: 'S', variables: {} });
      store.addVariableMode({
        id: 'm', name: 'M', group: 'G',
        selectedSets: [{ setId: 's', status: 'enabled' }],
      });
      store.addVariableCollection({ id: 'c', name: 'C', modeIds: ['m'] });
      store.setActiveVariableMode('c', 'm');
      expect(yActiveModes.size).toBe(1);
      store.setSetStatus('s', 'source');
      expect(yActiveModes.size).toBe(0);
      expect(store.getSetStatus('s')).toBe('source');
    });

    it('getContextWithOverrides substitutes per-collection mode for status derivation', () => {
      const { store } = freshStore();
      // Two sets: one per mode.
      store.addSet({ id: 'light-set', name: 'Light', variables: {} });
      store.addSet({ id: 'dark-set', name: 'Dark', variables: {} });
      store.setVariable('light-set', 'bg', { name: 'bg', type: 'color', value: { type: 'color', source: '#ffffff' } });
      store.setVariable('dark-set', 'bg', { name: 'bg', type: 'color', value: { type: 'color', source: '#000000' } });
      // Two modes: Light enables light-set, Dark enables dark-set.
      store.addVariableMode({
        id: 'light', name: 'Light', group: 'Color',
        selectedSets: [{ setId: 'light-set', status: 'enabled' }, { setId: 'dark-set', status: 'disabled' }],
      });
      store.addVariableMode({
        id: 'dark', name: 'Dark', group: 'Color',
        selectedSets: [{ setId: 'dark-set', status: 'enabled' }, { setId: 'light-set', status: 'disabled' }],
      });
      store.addVariableCollection({ id: 'col', name: 'Color', modeIds: ['light', 'dark'] });
      store.setActiveVariableMode('col', 'light');

      // Global: Light is active, light-set 'bg' resolves white.
      expect((store.resolve('bg') as { r: number }).r).toBe(1);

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
      store.setVariable('s', 'a', {
        name: 'a', type: 'number',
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
      store.addVariableCollection({ id: 'c', name: 'C', modeIds: [] });
      store.addVariableMode({ id: 'm', name: 'M', group: 'G', selectedSets: [] });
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
