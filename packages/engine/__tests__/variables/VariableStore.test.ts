import { describe, it, expect, beforeEach } from 'vitest';
import { VariableStore } from '../../src/variables/VariableStore';
import type {
  Variable,
  VariableSet,
  VariableTheme,
  VariableThemeGroup,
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
  return { name, type: type as Variable['type'], value: { kind: 'reference', path, expectedType: type as Variable['type'] } };
}

function exprVar(name: string, expr: string): Variable {
  return { name, type: 'dimension', value: { kind: 'expression', expr, expectedType: 'dimension' } };
}

function makeSet(id: string, name: string, variables: Record<string, Variable> = {}): VariableSet {
  return { id, name, variables };
}

function makeTheme(id: string, name: string, group: string, selectedSets: VariableTheme['selectedSets'] = []): VariableTheme {
  return { id, name, group, selectedSets };
}

function makeGroup(id: string, name: string, themeIds: string[] = []): VariableThemeGroup {
  return { id, name, themeIds };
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

      const theme = makeTheme('t1', 'Light', 'g1', [{ setId: 's1', status: 'enabled' }]);
      store.addVariableTheme(theme);
      store.addVariableThemeGroup(makeGroup('g1', 'Mode', ['t1']));
      store.setActiveVariableTheme('g1', 't1');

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
      const theme = makeTheme('t1', 'Light', 'g1', [{ setId: 's1', status: 'enabled' }]);
      store.addVariableTheme(theme);
      store.addVariableThemeGroup(makeGroup('g1', 'Mode', ['t1']));
      store.setActiveVariableTheme('g1', 't1');

      store.setVariable('s1', 'color.primary', colorVar('primary', { r: 1, g: 0, b: 0, a: 1 }));
      expect(store.resolve('color.primary')).toEqual({ r: 1, g: 0, b: 0, a: 1 });
    });
  });

  // ========================
  // Theme CRUD
  // ========================

  describe('Theme CRUD', () => {
    it('addVariableTheme and getTheme', () => {
      const theme = makeTheme('t1', 'Light', 'g1');
      store.addVariableTheme(theme);
      expect(store.getVariableTheme('t1')).toEqual(theme);
    });

    it('getVariableTheme returns undefined for unknown id', () => {
      expect(store.getVariableTheme('unknown')).toBeUndefined();
    });

    it('removeVariableTheme removes a theme', () => {
      store.addVariableTheme(makeTheme('t1', 'Light', 'g1'));
      store.removeVariableTheme('t1');
      expect(store.getVariableTheme('t1')).toBeUndefined();
    });

    it('removeVariableTheme is a no-op for unknown id', () => {
      const v = store.getVersion();
      store.removeVariableTheme('nonexistent');
      expect(store.getVersion()).toBe(v);
    });

    it('updateVariableTheme updates theme fields', () => {
      store.addVariableTheme(makeTheme('t1', 'Light', 'g1', []));
      store.updateVariableTheme('t1', { name: 'Dark', selectedSets: [{ setId: 's1', status: 'enabled' }] });
      const theme = store.getVariableTheme('t1');
      expect(theme?.name).toBe('Dark');
      expect(theme?.selectedSets).toEqual([{ setId: 's1', status: 'enabled' }]);
    });

    it('updateVariableTheme is a no-op for unknown id', () => {
      const v = store.getVersion();
      store.updateVariableTheme('nonexistent', { name: 'X' });
      expect(store.getVersion()).toBe(v);
    });
  });

  // ========================
  // ThemeGroup CRUD
  // ========================

  describe('ThemeGroup CRUD', () => {
    it('addVariableThemeGroup and getThemeGroup', () => {
      const group = makeGroup('g1', 'Mode', ['t1', 't2']);
      store.addVariableThemeGroup(group);
      expect(store.getVariableThemeGroup('g1')).toEqual(group);
    });

    it('getVariableThemeGroup returns undefined for unknown id', () => {
      expect(store.getVariableThemeGroup('unknown')).toBeUndefined();
    });

    it('removeVariableThemeGroup removes a group', () => {
      store.addVariableThemeGroup(makeGroup('g1', 'Mode'));
      store.removeVariableThemeGroup('g1');
      expect(store.getVariableThemeGroup('g1')).toBeUndefined();
    });

    it('removeVariableThemeGroup is a no-op for unknown id', () => {
      const v = store.getVersion();
      store.removeVariableThemeGroup('nonexistent');
      expect(store.getVersion()).toBe(v);
    });

    it('updateVariableThemeGroup updates group fields', () => {
      store.addVariableThemeGroup(makeGroup('g1', 'Mode', ['t1']));
      store.updateVariableThemeGroup('g1', { name: 'Theme', themeIds: ['t1', 't2'] });
      const group = store.getVariableThemeGroup('g1');
      expect(group?.name).toBe('Theme');
      expect(group?.themeIds).toEqual(['t1', 't2']);
    });

    it('updateVariableThemeGroup is a no-op for unknown id', () => {
      const v = store.getVersion();
      store.updateVariableThemeGroup('nonexistent', { name: 'X' });
      expect(store.getVersion()).toBe(v);
    });
  });

  // ========================
  // Active themes
  // ========================

  describe('Active themes', () => {
    it('setActiveTheme and getActiveThemes', () => {
      store.setActiveVariableTheme('g1', 't1');
      const active = store.getActiveVariableThemes();
      expect(active.get('g1')).toBe('t1');
    });

    it('setActiveTheme triggers context rebuild', () => {
      const setA = makeSet('s1', 'Light colors', { 'color.bg': colorVar('bg', { r: 1, g: 1, b: 1, a: 1 }) });
      const setB = makeSet('s2', 'Dark colors', { 'color.bg': colorVar('bg', { r: 0, g: 0, b: 0, a: 1 }) });
      store.addSet(setA);
      store.addSet(setB);

      const lightTheme = makeTheme('t1', 'Light', 'g1', [{ setId: 's1', status: 'enabled' }]);
      const darkTheme = makeTheme('t2', 'Dark', 'g1', [{ setId: 's2', status: 'enabled' }]);
      store.addVariableTheme(lightTheme);
      store.addVariableTheme(darkTheme);
      store.addVariableThemeGroup(makeGroup('g1', 'Mode', ['t1', 't2']));

      store.setActiveVariableTheme('g1', 't1');
      expect(store.resolve('color.bg')).toEqual({ r: 1, g: 1, b: 1, a: 1 });

      store.setActiveVariableTheme('g1', 't2');
      expect(store.resolve('color.bg')).toEqual({ r: 0, g: 0, b: 0, a: 1 });
    });

    it('getActiveThemes returns empty map initially', () => {
      expect(store.getActiveVariableThemes().size).toBe(0);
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
      store.addVariableTheme(makeTheme('t1', 'Default', 'g1', [{ setId: 's1', status: 'enabled' }]));
      store.addVariableThemeGroup(makeGroup('g1', 'Mode', ['t1']));
      store.setActiveVariableTheme('g1', 't1');

      expect(store.resolve('spacing.sm')).toBe(8);
      expect(store.resolve('spacing.md')).toBe(16);
    });

    it('multiple sets — later overrides earlier', () => {
      store.addSet(makeSet('s1', 'Base', { 'spacing.sm': dimVar('spacing.sm', 4) }));
      store.addSet(makeSet('s2', 'Override', { 'spacing.sm': dimVar('spacing.sm', 8) }));

      store.addVariableTheme(makeTheme('t1', 'Default', 'g1', [
        { setId: 's1', status: 'enabled' },
        { setId: 's2', status: 'enabled' },
      ]));
      store.addVariableThemeGroup(makeGroup('g1', 'Mode', ['t1']));
      store.setActiveVariableTheme('g1', 't1');

      expect(store.resolve('spacing.sm')).toBe(8);
    });

    it('only enabled/source sets included, disabled excluded', () => {
      store.addSet(makeSet('s1', 'Enabled', { 'a': dimVar('a', 1) }));
      store.addSet(makeSet('s2', 'Source', { 'b': dimVar('b', 2) }));
      store.addSet(makeSet('s3', 'Disabled', { 'c': dimVar('c', 3) }));

      store.addVariableTheme(makeTheme('t1', 'Default', 'g1', [
        { setId: 's1', status: 'enabled' },
        { setId: 's2', status: 'source' },
        { setId: 's3', status: 'disabled' },
      ]));
      store.addVariableThemeGroup(makeGroup('g1', 'Mode', ['t1']));
      store.setActiveVariableTheme('g1', 't1');

      expect(store.resolve('a')).toBe(1);
      expect(store.resolve('b')).toBe(2);
      expect(store.resolve('c')).toBeUndefined();
    });

    it('theme with no active sets — empty context', () => {
      store.addVariableTheme(makeTheme('t1', 'Empty', 'g1', []));
      store.addVariableThemeGroup(makeGroup('g1', 'Mode', ['t1']));
      store.setActiveVariableTheme('g1', 't1');

      expect(store.resolve('anything')).toBeUndefined();
    });

    it('no active themes — fallback includes all sets', () => {
      store.addSet(makeSet('s1', 'A', { 'x': dimVar('x', 42) }));
      // Without themes, all sets are included in flat context
      expect(store.resolve('x')).toBe(42);
    });
  });

  // ========================
  // Resolution
  // ========================

  describe('Resolution', () => {
    function setupStore(variables: Record<string, Variable>): void {
      store.addSet(makeSet('s1', 'Main', variables));
      store.addVariableTheme(makeTheme('t1', 'Default', 'g1', [{ setId: 's1', status: 'enabled' }]));
      store.addVariableThemeGroup(makeGroup('g1', 'Mode', ['t1']));
      store.setActiveVariableTheme('g1', 't1');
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

      store.addVariableTheme(makeTheme('t1', 'Default', 'g1', [
        { setId: 's1', status: 'enabled' },
        { setId: 's2', status: 'enabled' },
      ]));
      store.addVariableThemeGroup(makeGroup('g1', 'Mode', ['t1']));
      store.setActiveVariableTheme('g1', 't1');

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

      store.addVariableTheme(makeTheme('t1', 'Light', 'g1', [{ setId: 's1', status: 'enabled' }]));
      store.addVariableTheme(makeTheme('t2', 'Dark', 'g1', [{ setId: 's2', status: 'enabled' }]));
      store.addVariableThemeGroup(makeGroup('g1', 'Mode', ['t1', 't2']));
      store.setActiveVariableTheme('g1', 't1');

      // Global resolves to light
      expect(store.resolve('color.bg')).toEqual({ r: 1, g: 1, b: 1, a: 1 });

      // Override resolves to dark
      expect(store.resolveWithOverrides('color.bg', { g1: 't2' })).toEqual({ r: 0, g: 0, b: 0, a: 1 });
    });

    it('caches contexts for repeated calls', () => {
      store.addSet(makeSet('s1', 'A', { 'x': dimVar('x', 1) }));
      store.addVariableTheme(makeTheme('t1', 'T', 'g1', [{ setId: 's1', status: 'enabled' }]));
      store.addVariableThemeGroup(makeGroup('g1', 'Mode', ['t1']));
      store.setActiveVariableTheme('g1', 't1');

      // Call twice with same overrides — should use cache
      const result1 = store.resolveWithOverrides('x', { g1: 't1' });
      const result2 = store.resolveWithOverrides('x', { g1: 't1' });
      expect(result1).toBe(1);
      expect(result2).toBe(1);
    });

    it('cache is invalidated on mutation', () => {
      store.addSet(makeSet('s1', 'A', { 'x': dimVar('x', 1) }));
      store.addVariableTheme(makeTheme('t1', 'T', 'g1', [{ setId: 's1', status: 'enabled' }]));
      store.addVariableThemeGroup(makeGroup('g1', 'Mode', ['t1']));
      store.setActiveVariableTheme('g1', 't1');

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

    it('increments on addTheme', () => {
      const v = store.getVersion();
      store.addVariableTheme(makeTheme('t1', 'Light', 'g1'));
      expect(store.getVersion()).toBe(v + 1);
    });

    it('increments on updateTheme', () => {
      store.addVariableTheme(makeTheme('t1', 'Light', 'g1'));
      const v = store.getVersion();
      store.updateVariableTheme('t1', { name: 'Dark' });
      expect(store.getVersion()).toBe(v + 1);
    });

    it('increments on removeTheme', () => {
      store.addVariableTheme(makeTheme('t1', 'Light', 'g1'));
      const v = store.getVersion();
      store.removeVariableTheme('t1');
      expect(store.getVersion()).toBe(v + 1);
    });

    it('increments on addThemeGroup', () => {
      const v = store.getVersion();
      store.addVariableThemeGroup(makeGroup('g1', 'Mode'));
      expect(store.getVersion()).toBe(v + 1);
    });

    it('increments on updateThemeGroup', () => {
      store.addVariableThemeGroup(makeGroup('g1', 'Mode'));
      const v = store.getVersion();
      store.updateVariableThemeGroup('g1', { name: 'New' });
      expect(store.getVersion()).toBe(v + 1);
    });

    it('increments on removeThemeGroup', () => {
      store.addVariableThemeGroup(makeGroup('g1', 'Mode'));
      const v = store.getVersion();
      store.removeVariableThemeGroup('g1');
      expect(store.getVersion()).toBe(v + 1);
    });

    it('increments on setActiveTheme', () => {
      const v = store.getVersion();
      store.setActiveVariableTheme('g1', 't1');
      expect(store.getVersion()).toBe(v + 1);
    });

    it('does not increment on reads', () => {
      store.addSet(makeSet('s1', 'A', { 'x': dimVar('x', 1) }));
      const v = store.getVersion();

      store.getSet('s1');
      store.getSets();
      store.getVariable('s1', 'x');
      store.getVariableTheme('t1');
      store.getVariableThemeGroup('g1');
      store.getActiveVariableThemes();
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
      store.addVariableTheme(makeTheme('t1', 'Light', 'g1', [{ setId: 's1', status: 'enabled' }]));
      store.addVariableThemeGroup(makeGroup('g1', 'Mode', ['t1']));
      store.setActiveVariableTheme('g1', 't1');

      const snap = store.snapshot();

      // Modify state
      store.setVariable('s1', 'spacing.sm', dimVar('spacing.sm', 999));
      store.addSet(makeSet('s2', 'Extra'));
      store.addVariableTheme(makeTheme('t2', 'Dark', 'g1'));
      expect(store.resolve('spacing.sm')).toBe(999);

      // Restore
      store.restore(snap);

      // Verify original state restored
      expect(store.resolve('spacing.sm')).toBe(8);
      expect(store.getSet('s2')).toBeUndefined();
      expect(store.getVariableTheme('t2')).toBeUndefined();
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
      store.addVariableTheme(makeTheme('t1', 'T', 'g1', [{ setId: 's1', status: 'enabled' }]));
      store.addVariableThemeGroup(makeGroup('g1', 'Mode', ['t1']));
      store.setActiveVariableTheme('g1', 't1');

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
      store.addVariableTheme(makeTheme('t1', 'T', 'g1', [{ setId: 's1', status: 'enabled' }]));
      store.addVariableThemeGroup(makeGroup('g1', 'Mode', ['t1']));
      store.setActiveVariableTheme('g1', 't1');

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
