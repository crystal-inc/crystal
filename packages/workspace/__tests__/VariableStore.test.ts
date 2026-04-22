import { describe, it, expect, vi } from 'vitest';
import * as Y from 'yjs';
import { VariableStore } from '../src/VariableStore';
import type { VariableUIProvider } from '../src/types';
import type { SetStatus } from '@repo/engine/variables';

const ORIGIN = Symbol('test');

function makeProvider(): VariableUIProvider & {
  _active: Map<string, string>;
  _statuses: Map<string, SetStatus>;
} {
  const active = new Map<string, string>();
  const statuses = new Map<string, SetStatus>();
  const listeners = new Set<() => void>();
  return {
    _active: active,
    _statuses: statuses,
    getActiveModes: () => active,
    setActiveMode(collectionId, modeId) {
      if (modeId === null) active.delete(collectionId);
      else active.set(collectionId, modeId);
      listeners.forEach((l) => l());
    },
    clearAllActiveModes() {
      active.clear();
      listeners.forEach((l) => l());
    },
    setSetStatuses(next) {
      statuses.clear();
      next.forEach((v, k) => statuses.set(k, v));
    },
    getSetStatus: (id) => statuses.get(id) ?? 'enabled',
    subscribe(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  };
}

function freshStore() {
  const ydoc = new Y.Doc();
  const ySets = ydoc.getMap<Y.Map<unknown>>('sets');
  const yModes = ydoc.getMap<Y.Map<unknown>>('modes');
  const yCollections = ydoc.getMap<Y.Map<unknown>>('collections');
  const provider = makeProvider();
  const store = new VariableStore(ydoc, ySets, yModes, yCollections, ORIGIN, provider);
  return { ydoc, store, provider };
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

    it('removeSet drops from shadow', () => {
      const { store } = freshStore();
      store.addSet({ id: 's1', name: 'Base', variables: {} });
      store.removeSet('s1');
      expect(store.getSet('s1')).toBeUndefined();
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
        value: { kind: 'raw', value: { r: 1, g: 0, b: 0, a: 1 } },
      });
      const v = store.getVariable('s', 'color.primary');
      expect(v?.type).toBe('color');
    });

    it('renameVariable moves the entry', () => {
      const { store } = freshStore();
      store.addSet({ id: 's', name: 'S', variables: {} });
      store.setVariable('s', 'old.path', {
        name: 'old.path', type: 'number',
        value: { kind: 'raw', value: 10 },
      });
      const r = store.renameVariable('s', 'old.path', 'new.path');
      expect(r.conflict).toBe(false);
      expect(store.getVariable('s', 'old.path')).toBeUndefined();
      expect(store.getVariable('s', 'new.path')?.type).toBe('number');
    });

    it('renameVariable detects conflict', () => {
      const { store } = freshStore();
      store.addSet({ id: 's', name: 'S', variables: {} });
      const v = { name: 'x', type: 'number' as const, value: { kind: 'raw' as const, value: 1 } };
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
  });

  describe('active modes + derived statuses', () => {
    it('setActiveVariableMode triggers setStatuses derivation', () => {
      const { store, provider } = freshStore();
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
      expect(provider._statuses.get('base')).toBe('enabled');
      expect(provider._statuses.get('dark')).toBe('disabled');
    });

    it('flatContext reflects enabled sets', () => {
      const { store } = freshStore();
      store.addSet({ id: 's', name: 'S', variables: {} });
      store.setVariable('s', 'a', {
        name: 'a', type: 'number',
        value: { kind: 'raw', value: 5 },
      });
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
