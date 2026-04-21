import { describe, it, expect, beforeEach } from 'vitest';
import { VariableStore } from '../../src/variables/VariableStore';
import type {
  Variable,
  VariableSet,
  VariableMode,
  VariableCollection,
  TypographyValue,
} from '../../src/variables/types';

// --- Helpers ---

function dimVar(name: string, value: number): Variable {
  return { name, type: 'dimension', value: { kind: 'raw', value } };
}

function colorVar(name: string, rgba: { r: number; g: number; b: number; a: number }): Variable {
  return { name, type: 'color', value: { kind: 'raw', value: rgba } };
}

function refVar(name: string, type: string, path: string): Variable {
  const t = type as Variable['type'];
  const value = { kind: 'reference' as const, path, expectedType: t } as unknown as Variable['value'];
  return { name, type: t, value };
}

function exprVar(name: string, expr: string): Variable {
  return { name, type: 'dimension', value: { kind: 'expression', expr, expectedType: 'dimension' } };
}

function makeSet(id: string, name: string, variables: Record<string, Variable> = {}): VariableSet {
  return { id, name, variables };
}

function makeMode(id: string, name: string, group: string, selectedSets: VariableMode['selectedSets'] = []): VariableMode {
  return { id, name, group, selectedSets };
}

function makeCollection(id: string, name: string, modeIds: string[] = []): VariableCollection {
  return { id, name, modeIds };
}

// --- Tests ---

describe('VariableStore', () => {
  let store: VariableStore;

  beforeEach(() => {
    store = new VariableStore();
  });

  // ========================
  // Set CRUD
  // ========================

  describe('Set CRUD', () => {
    it('addSet and getSet', () => {
      const set = makeSet('s1', 'Primitives');
      store.addSet(set);
      expect(store.getSet('s1')).toEqual(set);
    });

    it('getSets returns all sets', () => {
      store.addSet(makeSet('s1', 'A'));
      store.addSet(makeSet('s2', 'B'));
      const sets = store.getSets();
      expect(sets.size).toBe(2);
      expect(sets.has('s1')).toBe(true);
      expect(sets.has('s2')).toBe(true);
    });

    it('getSet returns undefined for unknown id', () => {
      expect(store.getSet('unknown')).toBeUndefined();
    });

    it('removeSet removes a set', () => {
      store.addSet(makeSet('s1', 'A'));
      store.removeSet('s1');
      expect(store.getSet('s1')).toBeUndefined();
      expect(store.getSets().size).toBe(0);
    });

    it('removeSet is a no-op for unknown id', () => {
      const v = store.getVersion();
      store.removeSet('nonexistent');
      expect(store.getVersion()).toBe(v);
    });

    it('updateSet renames a set', () => {
      store.addSet(makeSet('s1', 'Old'));
      store.updateSet('s1', { name: 'New' });
      expect(store.getSet('s1')?.name).toBe('New');
    });

    it('updateSet is a no-op for unknown id', () => {
      const v = store.getVersion();
      store.updateSet('nonexistent', { name: 'X' });
      expect(store.getVersion()).toBe(v);
    });

    it('removeSet clears variables from context', () => {
      const set = makeSet('s1', 'Primitives', { 'spacing.sm': dimVar('spacing.sm', 8) });
      store.addSet(set);

      const mode = makeMode('t1', 'Light', 'g1', [{ setId: 's1', status: 'enabled' }]);
      store.addVariableMode(mode);
      store.addVariableCollection(makeCollection('g1', 'Mode', ['t1']));
      store.setActiveVariableMode('g1', 't1');

      expect(store.resolve('spacing.sm')).toBe(8);

      store.removeSet('s1');
      expect(store.resolve('spacing.sm')).toBeUndefined();
    });
  });

  // ========================
  // Variable CRUD
  // ========================

  describe('Variable CRUD', () => {
    it('setVariable and getVariable', () => {
      store.addSet(makeSet('s1', 'Primitives'));
      const variable = dimVar('spacing', 8);
      store.setVariable('s1', 'spacing.sm', variable);
      expect(store.getVariable('s1', 'spacing.sm')).toEqual(variable);
    });

    it('getVariable returns undefined for unknown set', () => {
      expect(store.getVariable('nonexistent', 'foo')).toBeUndefined();
    });

    it('getVariable returns undefined for unknown path', () => {
      store.addSet(makeSet('s1', 'A'));
      expect(store.getVariable('s1', 'missing')).toBeUndefined();
    });

    it('removeVariable removes a variable', () => {
      store.addSet(makeSet('s1', 'A', { 'x': dimVar('x', 1) }));
      store.removeVariable('s1', 'x');
      expect(store.getVariable('s1', 'x')).toBeUndefined();
    });

    it('removeVariable is a no-op for unknown set', () => {
      const v = store.getVersion();
      store.removeVariable('nonexistent', 'x');
      expect(store.getVersion()).toBe(v);
    });

    it('setVariable triggers context rebuild', () => {
      store.addSet(makeSet('s1', 'A'));
      const mode = makeMode('t1', 'Light', 'g1', [{ setId: 's1', status: 'enabled' }]);
      store.addVariableMode(mode);
      store.addVariableCollection(makeCollection('g1', 'Mode', ['t1']));
      store.setActiveVariableMode('g1', 't1');

      store.setVariable('s1', 'color.primary', colorVar('primary', { r: 1, g: 0, b: 0, a: 1 }));
      expect(store.resolve('color.primary')).toEqual({ r: 1, g: 0, b: 0, a: 1 });
    });
  });

  // ========================
  // Mode CRUD
  // ========================

  describe('Mode CRUD', () => {
    it('addVariableMode and getMode', () => {
      const mode = makeMode('t1', 'Light', 'g1');
      store.addVariableMode(mode);
      expect(store.getVariableMode('t1')).toEqual(mode);
    });

    it('getVariableMode returns undefined for unknown id', () => {
      expect(store.getVariableMode('unknown')).toBeUndefined();
    });

    it('removeVariableMode removes a mode', () => {
      store.addVariableMode(makeMode('t1', 'Light', 'g1'));
      store.removeVariableMode('t1');
      expect(store.getVariableMode('t1')).toBeUndefined();
    });

    it('removeVariableMode is a no-op for unknown id', () => {
      const v = store.getVersion();
      store.removeVariableMode('nonexistent');
      expect(store.getVersion()).toBe(v);
    });

    it('updateVariableMode updates mode fields', () => {
      store.addVariableMode(makeMode('t1', 'Light', 'g1', []));
      store.updateVariableMode('t1', { name: 'Dark', selectedSets: [{ setId: 's1', status: 'enabled' }] });
      const mode = store.getVariableMode('t1');
      expect(mode?.name).toBe('Dark');
      expect(mode?.selectedSets).toEqual([{ setId: 's1', status: 'enabled' }]);
    });

    it('updateVariableMode is a no-op for unknown id', () => {
      const v = store.getVersion();
      store.updateVariableMode('nonexistent', { name: 'X' });
      expect(store.getVersion()).toBe(v);
    });
  });

  // ========================
  // Collection CRUD
  // ========================

  describe('Collection CRUD', () => {
    it('addVariableCollection and getCollection', () => {
      const collection = makeCollection('g1', 'Mode', ['t1', 't2']);
      store.addVariableCollection(collection);
      expect(store.getVariableCollection('g1')).toEqual(collection);
    });

    it('getVariableCollection returns undefined for unknown id', () => {
      expect(store.getVariableCollection('unknown')).toBeUndefined();
    });

    it('removeVariableCollection removes a collection', () => {
      store.addVariableCollection(makeCollection('g1', 'Mode'));
      store.removeVariableCollection('g1');
      expect(store.getVariableCollection('g1')).toBeUndefined();
    });

    it('removeVariableCollection is a no-op for unknown id', () => {
      const v = store.getVersion();
      store.removeVariableCollection('nonexistent');
      expect(store.getVersion()).toBe(v);
    });

    it('updateVariableCollection updates collection fields', () => {
      store.addVariableCollection(makeCollection('g1', 'Mode', ['t1']));
      store.updateVariableCollection('g1', { name: 'Mode', modeIds: ['t1', 't2'] });
      const collection = store.getVariableCollection('g1');
      expect(collection?.name).toBe('Mode');
      expect(collection?.modeIds).toEqual(['t1', 't2']);
    });

    it('updateVariableCollection is a no-op for unknown id', () => {
      const v = store.getVersion();
      store.updateVariableCollection('nonexistent', { name: 'X' });
      expect(store.getVersion()).toBe(v);
    });
  });

  // ========================
  // Active modes
  // ========================

  describe('Active modes', () => {
    it('setActiveMode and getActiveModes', () => {
      store.setActiveVariableMode('g1', 't1');
      const active = store.getActiveVariableModes();
      expect(active.get('g1')).toBe('t1');
    });

    it('setActiveMode triggers context rebuild', () => {
      const setA = makeSet('s1', 'Light colors', { 'color.bg': colorVar('bg', { r: 1, g: 1, b: 1, a: 1 }) });
      const setB = makeSet('s2', 'Dark colors', { 'color.bg': colorVar('bg', { r: 0, g: 0, b: 0, a: 1 }) });
      store.addSet(setA);
      store.addSet(setB);

      const lightMode = makeMode('t1', 'Light', 'g1', [{ setId: 's1', status: 'enabled' }]);
      const darkMode = makeMode('t2', 'Dark', 'g1', [{ setId: 's2', status: 'enabled' }]);
      store.addVariableMode(lightMode);
      store.addVariableMode(darkMode);
      store.addVariableCollection(makeCollection('g1', 'Mode', ['t1', 't2']));

      store.setActiveVariableMode('g1', 't1');
      expect(store.resolve('color.bg')).toEqual({ r: 1, g: 1, b: 1, a: 1 });

      store.setActiveVariableMode('g1', 't2');
      expect(store.resolve('color.bg')).toEqual({ r: 0, g: 0, b: 0, a: 1 });
    });

    it('getActiveModes returns empty map initially', () => {
      expect(store.getActiveVariableModes().size).toBe(0);
    });
  });

  // ========================
  // Flat context
  // ========================

  describe('Flat context', () => {
    it('single set — all variables in context', () => {
      store.addSet(makeSet('s1', 'Primitives', {
        'spacing.sm': dimVar('spacing.sm', 8),
        'spacing.md': dimVar('spacing.md', 16),
      }));
      store.addVariableMode(makeMode('t1', 'Default', 'g1', [{ setId: 's1', status: 'enabled' }]));
      store.addVariableCollection(makeCollection('g1', 'Mode', ['t1']));
      store.setActiveVariableMode('g1', 't1');

      expect(store.resolve('spacing.sm')).toBe(8);
      expect(store.resolve('spacing.md')).toBe(16);
    });

    it('multiple sets — later overrides earlier', () => {
      store.addSet(makeSet('s1', 'Base', { 'spacing.sm': dimVar('spacing.sm', 4) }));
      store.addSet(makeSet('s2', 'Override', { 'spacing.sm': dimVar('spacing.sm', 8) }));

      store.addVariableMode(makeMode('t1', 'Default', 'g1', [
        { setId: 's1', status: 'enabled' },
        { setId: 's2', status: 'enabled' },
      ]));
      store.addVariableCollection(makeCollection('g1', 'Mode', ['t1']));
      store.setActiveVariableMode('g1', 't1');

      expect(store.resolve('spacing.sm')).toBe(8);
    });

    it('only enabled/source sets included, disabled excluded', () => {
      store.addSet(makeSet('s1', 'Enabled', { 'a': dimVar('a', 1) }));
      store.addSet(makeSet('s2', 'Source', { 'b': dimVar('b', 2) }));
      store.addSet(makeSet('s3', 'Disabled', { 'c': dimVar('c', 3) }));

      store.addVariableMode(makeMode('t1', 'Default', 'g1', [
        { setId: 's1', status: 'enabled' },
        { setId: 's2', status: 'source' },
        { setId: 's3', status: 'disabled' },
      ]));
      store.addVariableCollection(makeCollection('g1', 'Mode', ['t1']));
      store.setActiveVariableMode('g1', 't1');

      expect(store.resolve('a')).toBe(1);
      expect(store.resolve('b')).toBe(2);
      expect(store.resolve('c')).toBeUndefined();
    });

    it('mode with no active sets — empty context', () => {
      store.addVariableMode(makeMode('t1', 'Empty', 'g1', []));
      store.addVariableCollection(makeCollection('g1', 'Mode', ['t1']));
      store.setActiveVariableMode('g1', 't1');

      expect(store.resolve('anything')).toBeUndefined();
    });

    it('no active modes — fallback includes all sets', () => {
      store.addSet(makeSet('s1', 'A', { 'x': dimVar('x', 42) }));
      // Without modes, all sets are included in flat context
      expect(store.resolve('x')).toBe(42);
    });
  });

  // ========================
  // Resolution
  // ========================

  describe('Resolution', () => {
    function setupStore(variables: Record<string, Variable>): void {
      store.addSet(makeSet('s1', 'Main', variables));
      store.addVariableMode(makeMode('t1', 'Default', 'g1', [{ setId: 's1', status: 'enabled' }]));
      store.addVariableCollection(makeCollection('g1', 'Mode', ['t1']));
      store.setActiveVariableMode('g1', 't1');
    }

    it('resolves raw variable', () => {
      setupStore({ 'spacing.sm': dimVar('spacing.sm', 8) });
      expect(store.resolve('spacing.sm')).toBe(8);
    });

    it('resolves reference within same set', () => {
      setupStore({
        'spacing.base': dimVar('spacing.base', 8),
        'spacing.sm': refVar('spacing.sm', 'dimension', 'spacing.base'),
      });
      expect(store.resolve('spacing.sm')).toBe(8);
    });

    it('resolves cross-set reference', () => {
      store.addSet(makeSet('s1', 'Primitives', { 'base': dimVar('base', 4) }));
      store.addSet(makeSet('s2', 'Semantic', { 'spacing.sm': refVar('spacing.sm', 'dimension', 'base') }));

      store.addVariableMode(makeMode('t1', 'Default', 'g1', [
        { setId: 's1', status: 'enabled' },
        { setId: 's2', status: 'enabled' },
      ]));
      store.addVariableCollection(makeCollection('g1', 'Mode', ['t1']));
      store.setActiveVariableMode('g1', 't1');

      expect(store.resolve('spacing.sm')).toBe(4);
    });

    it('resolves expression', () => {
      setupStore({
        'base': dimVar('base', 8),
        'double': exprVar('double', '{base} * 2'),
      });
      expect(store.resolve('double')).toBe(16);
    });

    it('resolves composite (typography)', () => {
      const typoValue: TypographyValue = {
        fontFamily: { kind: 'raw', value: 'Inter' },
        fontSize: { kind: 'raw', value: 16 },
        fontWeight: { kind: 'raw', value: 400 },
        lineHeight: { kind: 'raw', value: 24 },
        letterSpacing: { kind: 'raw', value: 0 },
      };

      setupStore({
        'typo.body': {
          name: 'typo.body',
          type: 'typography',
          value: { kind: 'raw', value: typoValue },
        },
      });

      expect(store.resolve('typo.body')).toEqual({
        fontFamily: 'Inter',
        fontSize: 16,
        fontWeight: 400,
        lineHeight: 24,
        letterSpacing: 0,
      });
    });

    it('returns undefined for missing path', () => {
      setupStore({ 'a': dimVar('a', 1) });
      expect(store.resolve('nonexistent')).toBeUndefined();
    });
  });

  // ========================
  // resolveWithOverrides
  // ========================

  describe('resolveWithOverrides', () => {
    it('uses variant context instead of global', () => {
      store.addSet(makeSet('s1', 'Light', { 'color.bg': colorVar('bg', { r: 1, g: 1, b: 1, a: 1 }) }));
      store.addSet(makeSet('s2', 'Dark', { 'color.bg': colorVar('bg', { r: 0, g: 0, b: 0, a: 1 }) }));

      store.addVariableMode(makeMode('t1', 'Light', 'g1', [{ setId: 's1', status: 'enabled' }]));
      store.addVariableMode(makeMode('t2', 'Dark', 'g1', [{ setId: 's2', status: 'enabled' }]));
      store.addVariableCollection(makeCollection('g1', 'Mode', ['t1', 't2']));
      store.setActiveVariableMode('g1', 't1');

      // Global resolves to light
      expect(store.resolve('color.bg')).toEqual({ r: 1, g: 1, b: 1, a: 1 });

      // Override resolves to dark
      expect(store.resolveWithOverrides('color.bg', { g1: 't2' })).toEqual({ r: 0, g: 0, b: 0, a: 1 });
    });

    it('caches contexts for repeated calls', () => {
      store.addSet(makeSet('s1', 'A', { 'x': dimVar('x', 1) }));
      store.addVariableMode(makeMode('t1', 'T', 'g1', [{ setId: 's1', status: 'enabled' }]));
      store.addVariableCollection(makeCollection('g1', 'Mode', ['t1']));
      store.setActiveVariableMode('g1', 't1');

      // Call twice with same overrides — should use cache
      const result1 = store.resolveWithOverrides('x', { g1: 't1' });
      const result2 = store.resolveWithOverrides('x', { g1: 't1' });
      expect(result1).toBe(1);
      expect(result2).toBe(1);
    });

    it('cache is invalidated on mutation', () => {
      store.addSet(makeSet('s1', 'A', { 'x': dimVar('x', 1) }));
      store.addVariableMode(makeMode('t1', 'T', 'g1', [{ setId: 's1', status: 'enabled' }]));
      store.addVariableCollection(makeCollection('g1', 'Mode', ['t1']));
      store.setActiveVariableMode('g1', 't1');

      expect(store.resolveWithOverrides('x', { g1: 't1' })).toBe(1);

      // Mutate variable
      store.setVariable('s1', 'x', dimVar('x', 99));

      // Cache was cleared, new context should reflect change
      expect(store.resolveWithOverrides('x', { g1: 't1' })).toBe(99);
    });
  });

  // ========================
  // Version tracking
  // ========================

  describe('Version tracking', () => {
    it('starts at 0', () => {
      expect(store.getVersion()).toBe(0);
    });

    it('increments on addSet', () => {
      store.addSet(makeSet('s1', 'A'));
      expect(store.getVersion()).toBe(1);
    });

    it('increments on updateSet', () => {
      store.addSet(makeSet('s1', 'A'));
      const v = store.getVersion();
      store.updateSet('s1', { name: 'B' });
      expect(store.getVersion()).toBe(v + 1);
    });

    it('increments on removeSet', () => {
      store.addSet(makeSet('s1', 'A'));
      const v = store.getVersion();
      store.removeSet('s1');
      expect(store.getVersion()).toBe(v + 1);
    });

    it('increments on setVariable', () => {
      store.addSet(makeSet('s1', 'A'));
      const v = store.getVersion();
      store.setVariable('s1', 'x', dimVar('x', 1));
      expect(store.getVersion()).toBe(v + 1);
    });

    it('increments on removeVariable', () => {
      store.addSet(makeSet('s1', 'A', { 'x': dimVar('x', 1) }));
      const v = store.getVersion();
      store.removeVariable('s1', 'x');
      expect(store.getVersion()).toBe(v + 1);
    });

    it('increments on addMode', () => {
      const v = store.getVersion();
      store.addVariableMode(makeMode('t1', 'Light', 'g1'));
      expect(store.getVersion()).toBe(v + 1);
    });

    it('increments on updateMode', () => {
      store.addVariableMode(makeMode('t1', 'Light', 'g1'));
      const v = store.getVersion();
      store.updateVariableMode('t1', { name: 'Dark' });
      expect(store.getVersion()).toBe(v + 1);
    });

    it('increments on removeMode', () => {
      store.addVariableMode(makeMode('t1', 'Light', 'g1'));
      const v = store.getVersion();
      store.removeVariableMode('t1');
      expect(store.getVersion()).toBe(v + 1);
    });

    it('increments on addCollection', () => {
      const v = store.getVersion();
      store.addVariableCollection(makeCollection('g1', 'Mode'));
      expect(store.getVersion()).toBe(v + 1);
    });

    it('increments on updateCollection', () => {
      store.addVariableCollection(makeCollection('g1', 'Mode'));
      const v = store.getVersion();
      store.updateVariableCollection('g1', { name: 'New' });
      expect(store.getVersion()).toBe(v + 1);
    });

    it('increments on removeCollection', () => {
      store.addVariableCollection(makeCollection('g1', 'Mode'));
      const v = store.getVersion();
      store.removeVariableCollection('g1');
      expect(store.getVersion()).toBe(v + 1);
    });

    it('increments on setActiveMode', () => {
      const v = store.getVersion();
      store.setActiveVariableMode('g1', 't1');
      expect(store.getVersion()).toBe(v + 1);
    });

    it('does not increment on reads', () => {
      store.addSet(makeSet('s1', 'A', { 'x': dimVar('x', 1) }));
      const v = store.getVersion();

      store.getSet('s1');
      store.getSets();
      store.getVariable('s1', 'x');
      store.getVariableMode('t1');
      store.getVariableCollection('g1');
      store.getActiveVariableModes();
      store.resolve('x');
      store.getVersion();

      expect(store.getVersion()).toBe(v);
    });
  });

  // ========================
  // Snapshot / Restore
  // ========================

  describe('Snapshot / Restore', () => {
    it('round-trip: snapshot → modify → restore → original state', () => {
      // Setup initial state
      store.addSet(makeSet('s1', 'Primitives', { 'spacing.sm': dimVar('spacing.sm', 8) }));
      store.addVariableMode(makeMode('t1', 'Light', 'g1', [{ setId: 's1', status: 'enabled' }]));
      store.addVariableCollection(makeCollection('g1', 'Mode', ['t1']));
      store.setActiveVariableMode('g1', 't1');

      const snap = store.snapshot();

      // Modify state
      store.setVariable('s1', 'spacing.sm', dimVar('spacing.sm', 999));
      store.addSet(makeSet('s2', 'Extra'));
      store.addVariableMode(makeMode('t2', 'Dark', 'g1'));
      expect(store.resolve('spacing.sm')).toBe(999);

      // Restore
      store.restore(snap);

      // Verify original state restored
      expect(store.resolve('spacing.sm')).toBe(8);
      expect(store.getSet('s2')).toBeUndefined();
      expect(store.getVariableMode('t2')).toBeUndefined();
      expect(store.getSet('s1')?.name).toBe('Primitives');
    });

    it('snapshot is a deep clone — mutations to store do not affect snapshot', () => {
      store.addSet(makeSet('s1', 'A', { 'x': dimVar('x', 1) }));
      const snap = store.snapshot();

      store.setVariable('s1', 'x', dimVar('x', 99));

      // Snapshot should still have original value
      const snapSet = snap.sets.get('s1');
      expect(snapSet?.variables['x']?.value).toEqual({ kind: 'raw', value: 1 });
    });

    it('restore is a deep clone — mutations to snapshot after restore do not affect store', () => {
      store.addSet(makeSet('s1', 'A', { 'x': dimVar('x', 1) }));
      store.addVariableMode(makeMode('t1', 'T', 'g1', [{ setId: 's1', status: 'enabled' }]));
      store.addVariableCollection(makeCollection('g1', 'Mode', ['t1']));
      store.setActiveVariableMode('g1', 't1');

      const snap = store.snapshot();
      store.restore(snap);

      // Mutate the snapshot object directly
      snap.sets.get('s1')!.variables['x'] = dimVar('x', 999);

      // Store should be unaffected
      expect(store.resolve('x')).toBe(1);
    });

    it('restore increments version', () => {
      const snap = store.snapshot();
      const v = store.getVersion();
      store.restore(snap);
      expect(store.getVersion()).toBe(v + 1);
    });

    it('restore rebuilds flat context', () => {
      store.addSet(makeSet('s1', 'A', { 'x': dimVar('x', 10) }));
      store.addVariableMode(makeMode('t1', 'T', 'g1', [{ setId: 's1', status: 'enabled' }]));
      store.addVariableCollection(makeCollection('g1', 'Mode', ['t1']));
      store.setActiveVariableMode('g1', 't1');

      const snap = store.snapshot();

      // Clear everything
      store.removeSet('s1');
      expect(store.resolve('x')).toBeUndefined();

      // Restore and verify context is rebuilt
      store.restore(snap);
      expect(store.resolve('x')).toBe(10);
    });
  });
});

describe('VariableStore set order + status', () => {
  const makeStore = () => {
    const s = new VariableStore();
    s.addSet({ id: 'a', name: 'A', variables: {} });
    s.addSet({ id: 'b', name: 'B', variables: {} });
    s.addSet({ id: 'c', name: 'C', variables: {} });
    return s;
  };

  it('getSetOrder returns insertion order by default', () => {
    expect(makeStore().getSetOrder()).toEqual(['a', 'b', 'c']);
  });

  it('reorderSets updates the order', () => {
    const s = makeStore();
    s.reorderSets(['c', 'a', 'b']);
    expect(s.getSetOrder()).toEqual(['c', 'a', 'b']);
  });

  it('reorderSets rejects when length differs', () => {
    const s = makeStore();
    expect(() => s.reorderSets(['a', 'b'])).toThrow();
    expect(() => s.reorderSets(['a', 'b', 'c', 'd'])).toThrow();
  });

  it('reorderSets rejects duplicate IDs', () => {
    const s = makeStore();
    expect(() => s.reorderSets(['a', 'a', 'b'])).toThrow();
  });

  it('reorderSets rejects unknown IDs', () => {
    const s = makeStore();
    expect(() => s.reorderSets(['a', 'b', 'z'])).toThrow();
  });

  it('addSet appends to setOrder', () => {
    const s = makeStore();
    s.addSet({ id: 'd', name: 'D', variables: {} });
    expect(s.getSetOrder()).toEqual(['a', 'b', 'c', 'd']);
  });

  it('removeSet removes from setOrder', () => {
    const s = makeStore();
    s.removeSet('b');
    expect(s.getSetOrder()).toEqual(['a', 'c']);
  });

  it('getSetStatus defaults to enabled', () => {
    expect(makeStore().getSetStatus('a')).toBe('enabled');
  });

  it('setSetStatus persists', () => {
    const s = makeStore();
    s.setSetStatus('a', 'source');
    expect(s.getSetStatus('a')).toBe('source');
    s.setSetStatus('a', 'disabled');
    expect(s.getSetStatus('a')).toBe('disabled');
  });

  it('setSetStatus on unknown set is a no-op (no throw)', () => {
    const s = makeStore();
    expect(() => s.setSetStatus('unknown', 'source')).not.toThrow();
  });

  it('removeSet clears its status entry', () => {
    const s = makeStore();
    s.setSetStatus('a', 'source');
    s.removeSet('a');
    expect(s.getSetStatus('a')).toBe('enabled'); // default after removal
  });

  it('snapshot/restore round-trips setOrder + statuses', () => {
    const s = makeStore();
    s.reorderSets(['b', 'a', 'c']);
    s.setSetStatus('a', 'disabled');
    s.setSetStatus('c', 'source');

    const snap = s.snapshot();
    const s2 = new VariableStore();
    // s2 needs the sets too (snapshot.sets handles this)
    s2.restore(snap);

    expect(s2.getSetOrder()).toEqual(['b', 'a', 'c']);
    expect(s2.getSetStatus('a')).toBe('disabled');
    expect(s2.getSetStatus('c')).toBe('source');
    expect(s2.getSetStatus('b')).toBe('enabled');
  });

  it('bumps version on reorder + status change', () => {
    const s = makeStore();
    const v0 = s.getVersion();
    s.reorderSets(['c', 'b', 'a']);
    expect(s.getVersion()).toBeGreaterThan(v0);
    const v1 = s.getVersion();
    s.setSetStatus('a', 'source');
    expect(s.getVersion()).toBeGreaterThan(v1);
  });
});

describe('VariableStore cascade via setOrder', () => {
  it('later set in setOrder overrides earlier on same path', () => {
    const s = new VariableStore();
    s.addSet({ id: 'primitives', name: 'P', variables: {
      'x': { name: 'x', type: 'number', value: { kind: 'raw', value: 1 } },
    }});
    s.addSet({ id: 'theme', name: 'T', variables: {
      'x': { name: 'x', type: 'number', value: { kind: 'raw', value: 2 } },
    }});
    // Primitives first, theme second → theme wins.
    const ctx = s.getFlatContext();
    expect(ctx.get('x')?.value).toEqual({ kind: 'raw', value: 2 });

    // Reorder: primitives last → primitives wins.
    s.reorderSets(['theme', 'primitives']);
    const ctx2 = s.getFlatContext();
    expect(ctx2.get('x')?.value).toEqual({ kind: 'raw', value: 1 });
  });

  it('disabled set is skipped in cascade', () => {
    const s = new VariableStore();
    s.addSet({ id: 'a', name: 'A', variables: {
      'x': { name: 'x', type: 'number', value: { kind: 'raw', value: 1 } },
    }});
    s.addSet({ id: 'b', name: 'B', variables: {
      'x': { name: 'x', type: 'number', value: { kind: 'raw', value: 2 } },
    }});
    s.setSetStatus('b', 'disabled');
    const ctx = s.getFlatContext();
    expect(ctx.get('x')?.value).toEqual({ kind: 'raw', value: 1 });
  });

  it('source set contributes values to the cascade', () => {
    // With no explicit distinction yet, `source` behaves like `enabled` for
    // cascade purposes. (The semantic split — reference-only — is a later feature.)
    const s = new VariableStore();
    s.addSet({ id: 'src', name: 'S', variables: {
      'brand': { name: 'brand', type: 'number', value: { kind: 'raw', value: 42 } },
    }});
    s.setSetStatus('src', 'source');
    expect(s.getFlatContext().get('brand')?.value).toEqual({ kind: 'raw', value: 42 });
  });
});

describe('VariableStore.migrateLegacyDimensions', () => {
  it('promotes dimension variables based on binding hints', () => {
    const store = new VariableStore();
    store.addSet({
      id: 'set-1',
      name: 'tokens',
      variables: {
        'spacing.md': { name: 'spacing.md', type: 'dimension', value: { kind: 'raw', value: 16 } },
        'radius.sm': { name: 'radius.sm', type: 'dimension', value: { kind: 'raw', value: 4 } },
      },
    });

    store.migrateLegacyDimensions((path) => {
      if (path === 'radius.sm') return [{ kind: 'cornerRadius', field: 'all' }];
      return [];
    });

    expect(store.getVariable('set-1', 'spacing.md')!.type).toBe('spacing');
    expect(store.getVariable('set-1', 'radius.sm')!.type).toBe('borderRadius');
  });

  it('preserves non-dimension variables', () => {
    const store = new VariableStore();
    store.addSet({
      id: 'c',
      name: 'colors',
      variables: {
        'red': { name: 'red', type: 'color', value: { kind: 'raw', value: { r: 1, g: 0, b: 0, a: 1 } } },
      },
    });
    store.migrateLegacyDimensions(() => []);
    expect(store.getVariable('c', 'red')!.type).toBe('color');
  });

  it('bumps version when variables were mutated', () => {
    const store = new VariableStore();
    store.addSet({
      id: 's',
      name: 't',
      variables: { 'g': { name: 'g', type: 'dimension', value: { kind: 'raw', value: 8 } } },
    });
    const before = store.getVersion();
    store.migrateLegacyDimensions(() => []);
    expect(store.getVersion()).toBeGreaterThan(before);
  });
});

describe('Reference-set semantics — enabledPaths vs flatContext', () => {
  function makeStore() {
    const s = new VariableStore();
    s.addSet({
      id: 'ref',
      name: 'primitives',
      variables: {
        'brand.primary': { name: 'brand.primary', type: 'color', value: { kind: 'raw', value: { r: 1, g: 0, b: 0, a: 1 } } },
      },
    });
    s.addSet({
      id: 'active',
      name: 'semantic',
      variables: {
        'semantic.link': { name: 'semantic.link', type: 'color', value: { kind: 'reference', path: 'brand.primary', expectedType: 'color' } },
      },
    });
    return s;
  }

  it('Reference set paths are in flatContext but NOT in enabledPaths', () => {
    const s = makeStore();
    s.setSetStatus('ref', 'source');
    expect(s.getFlatContext().has('brand.primary')).toBe(true);
    expect(s.getEnabledPaths().has('brand.primary')).toBe(false);
    // Active-set variables remain in both
    expect(s.getEnabledPaths().has('semantic.link')).toBe(true);
  });

  it('reference from an Active set to a Reference-set path resolves', () => {
    const s = makeStore();
    s.setSetStatus('ref', 'source');
    const resolved = s.resolve('semantic.link');
    expect(resolved).toEqual({ r: 1, g: 0, b: 0, a: 1 });
  });

  it('Inactive set paths are neither in flatContext nor enabledPaths', () => {
    const s = makeStore();
    s.setSetStatus('ref', 'disabled');
    expect(s.getFlatContext().has('brand.primary')).toBe(false);
    expect(s.getEnabledPaths().has('brand.primary')).toBe(false);
  });

  it('when Reference later overrides Active, path is removed from enabledPaths', () => {
    const s = new VariableStore();
    s.addSet({
      id: 'a',
      name: 'A',
      variables: { 'x': { name: 'x', type: 'number', value: { kind: 'raw', value: 1 } } },
    });
    s.addSet({
      id: 'b',
      name: 'B',
      variables: { 'x': { name: 'x', type: 'number', value: { kind: 'raw', value: 2 } } },
    });
    expect(s.getEnabledPaths().has('x')).toBe(true);

    s.setSetStatus('b', 'source');
    expect(s.getFlatContext().has('x')).toBe(true);
    expect(s.getEnabledPaths().has('x')).toBe(false);
  });
});
