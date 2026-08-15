import { describe, it, expect } from 'vitest';
import {
  serializeVariableValue,
  parseVariableValue,
  flattenDTCG,
  unflattenToJSON,
  VariableExportConflictError,
  VariableImportConflictError,
  serializeVariableStore,
  serializeVariableStoreToDtcg,
  deserializeIntoVariableStore,
  deserializeDtcgIntoVariableStore,
  replaceVariableStoreFromSerialized,
  COLOR_MODIFY_EXTENSION_KEY as MOD_KEY,
} from '../../src/variables/serialization';
import type { VariableStore } from '../../src/variables/VariableStore';
import { createStandaloneVariableStore } from '../../src/testing';
import type { Variable } from '../../src/variables/types';
import dtcgFixture from './fixtures/dtcg-export-roundtrip.json';

function getVariableAtPath(
  store: VariableStore,
  setId: string,
  path: string,
): Variable | undefined {
  return [...(store.getSet(setId)?.variables.values() ?? [])].find(
    (variable) => variable.path === path,
  );
}

// --- serializeVariableValue ---
//
// serializeVariableValue(token: AnyVariableValue, type) → DTCG $value (unknown)

describe('serializeVariableValue', () => {
  it('color token → hex string', () => {
    expect(serializeVariableValue({ type: 'color', source: '#ff0000' }, 'color')).toBe('#ff0000');
  });

  it('color token with alpha → #rrggbbaa', () => {
    const result = serializeVariableValue({ type: 'color', source: '#0000ff80' }, 'color');
    expect(result).toMatch(/^#[0-9a-f]{8}$/);
    expect(result).toBe('#0000ff80');
  });

  it('dimension token with number source → number', () => {
    expect(serializeVariableValue({ type: 'dimension', source: '16' }, 'dimension')).toBe(16);
  });

  it('boolean token → boolean', () => {
    expect(serializeVariableValue({ type: 'boolean', source: 'true' }, 'boolean')).toBe(true);
  });

  it('fontFamily token → string', () => {
    expect(serializeVariableValue({ type: 'fontFamily', source: 'Inter' }, 'fontFamily')).toBe(
      'Inter',
    );
  });

  it('reference token → {path}', () => {
    expect(serializeVariableValue({ type: 'color', source: '{color.blue.500}' }, 'color')).toBe(
      '{color.blue.500}',
    );
  });

  it('expression token → string as-is', () => {
    expect(
      serializeVariableValue({ type: 'dimension', source: '{spacing.base} * 2' }, 'dimension'),
    ).toBe('{spacing.base} * 2');
  });
});

// --- parseVariableValue ---
//
// parseVariableValue(dtcgValue, type) → AnyVariableValue

describe('parseVariableValue', () => {
  it('hex string → color token with source', () => {
    const result = parseVariableValue('#ff0000', 'color');
    expect(result.type).toBe('color');
    expect((result as any).source).toBe('#ff0000');
  });

  it('hex8 string → color token', () => {
    const result = parseVariableValue('#0000ff80', 'color');
    expect(result.type).toBe('color');
    expect((result as any).source).toBe('#0000ff80');
  });

  it('number → dimension token with source string', () => {
    const result = parseVariableValue(16, 'dimension');
    expect(result.type).toBe('dimension');
    expect((result as any).source).toBe('16');
  });

  it('boolean → boolean token', () => {
    const result = parseVariableValue(true, 'boolean');
    expect(result.type).toBe('boolean');
    expect((result as any).source).toBe('true');
  });

  it('string → fontFamily token', () => {
    const result = parseVariableValue('Inter', 'fontFamily');
    expect(result.type).toBe('fontFamily');
    expect((result as any).source).toBe('Inter');
  });

  it('{color.blue.500} → color token with reference source', () => {
    const result = parseVariableValue('{color.blue.500}', 'color');
    expect(result.type).toBe('color');
    expect((result as any).source).toBe('{color.blue.500}');
  });

  it('{spacing.base} * 2 → dimension token with expression source', () => {
    const result = parseVariableValue('{spacing.base} * 2', 'dimension');
    expect(result.type).toBe('dimension');
    expect((result as any).source).toBe('{spacing.base} * 2');
  });

  it('{a} + {b} → dimension token with expression source', () => {
    const result = parseVariableValue('{a} + {b}', 'dimension');
    expect(result.type).toBe('dimension');
    expect((result as any).source).toBe('{a} + {b}');
  });
});

// --- flattenDTCG ---

describe('flattenDTCG', () => {
  it.each([false, true])(
    'rejects colliding literal and nested projections before materializing (%s)',
    (reverse) => {
      const literal = { $type: 'number', $value: 1 };
      const nested = { a: { b: { $type: 'number', $value: 2 } } };
      const input = reverse ? { ...nested, 'a.b': literal } : { 'a.b': literal, ...nested };

      expect(() => flattenDTCG(input, { setId: 'set-projection' })).toThrow(
        expect.objectContaining({
          code: 'VariableImportConflict',
          kind: 'PathProjectionConflict',
          setId: 'set-projection',
          path: 'a.b',
          sourceProjections: [['a', 'b'], ['a.b']],
        } satisfies Partial<VariableImportConflictError>),
      );
    },
  );
  it('simple nested color tokens', () => {
    const json = {
      color: {
        blue: {
          '500': {
            $value: '#3b82f6',
            $type: 'color',
          },
          '700': {
            $value: '#1d4ed8',
            $type: 'color',
            $description: 'Dark blue',
          },
        },
      },
    };

    const { variables } = flattenDTCG(json);
    expect(Object.keys(variables)).toEqual(['color.blue.500', 'color.blue.700']);

    const blue500 = variables['color.blue.500'];
    expect(blue500?.name).toBe('500');
    expect(blue500?.type).toBe('color');
    expect((blue500?.value as any).source).toBe('#3b82f6');

    const blue700 = variables['color.blue.700'];
    expect(blue700?.description).toBe('Dark blue');
  });

  it('dimension with expression', () => {
    const json = {
      spacing: {
        lg: {
          $value: '{spacing.base} * 2',
          $type: 'dimension',
        },
      },
    };

    const { variables } = flattenDTCG(json);
    const lg = variables['spacing.lg'];
    expect(lg?.type).toBe('dimension');
    expect((lg?.value as any).source).toBe('{spacing.base} * 2');
  });

  it('typography composite with raw sub-fields', () => {
    const json = {
      typography: {
        heading: {
          $value: {
            fontFamily: 'Inter',
            fontSize: 24,
            fontWeight: 700,
            lineHeight: 32,
            letterSpacing: 0,
          },
          $type: 'typography',
        },
      },
    };

    const { variables } = flattenDTCG(json);
    const heading = variables['typography.heading'];
    expect(heading?.type).toBe('typography');
    const val = heading?.value as any;
    expect(val.type).toBe('typography');
    expect(val.parts).toBeDefined();
    expect(val.parts.fontFamily).toBe('Inter');
    expect(val.parts.fontSize).toBe('24');
    expect(val.parts.fontWeight).toBe('700');
  });

  it('typography with references in sub-fields', () => {
    const json = {
      typography: {
        body: {
          $value: {
            fontFamily: '{fonts.body}',
            fontSize: '{sizing.body}',
            fontWeight: 400,
            lineHeight: '{sizing.body-lh}',
            letterSpacing: 0,
          },
          $type: 'typography',
        },
      },
    };

    const { variables } = flattenDTCG(json);
    const body = variables['typography.body'];
    const parts = (body?.value as any).parts;
    expect(parts.fontFamily).toBe('{fonts.body}');
    expect(parts.fontSize).toBe('{sizing.body}');
    expect(parts.fontWeight).toBe('400');
    expect(parts.lineHeight).toBe('{sizing.body-lh}');
  });

  it('boxShadow composite', () => {
    const json = {
      shadow: {
        md: {
          $value: {
            x: 0,
            y: 4,
            blur: 6,
            spread: -1,
            color: '#00000040',
            type: 'dropShadow',
          },
          $type: 'boxShadow',
        },
      },
    };

    const { variables } = flattenDTCG(json);
    const md = variables['shadow.md'];
    expect(md?.type).toBe('boxShadow');
    const parts = (md?.value as any).parts;
    expect(parts.x).toBe('0');
    expect(parts.y).toBe('4');
    expect(parts.color).toBeDefined();
    expect(parts.type).toBe('dropShadow');
  });

  it('boxShadow with array value (multiple shadows)', () => {
    const json = {
      shadow: {
        complex: {
          $value: [
            {
              x: 0,
              y: 2,
              blur: 4,
              spread: 0,
              color: '#00000020',
              type: 'dropShadow',
            },
            {
              x: 0,
              y: 8,
              blur: 16,
              spread: 0,
              color: '#00000010',
              type: 'dropShadow',
            },
          ],
          $type: 'boxShadow',
        },
      },
    };

    const { variables } = flattenDTCG(json);
    const complex = variables['shadow.complex'];
    const parts = (complex?.value as any).parts;
    expect(Array.isArray(parts)).toBe(true);
    expect((parts as unknown[]).length).toBe(2);
  });

  it('border composite', () => {
    const json = {
      border: {
        thin: {
          $value: {
            color: '#000000',
            width: 1,
            style: 'solid',
          },
          $type: 'border',
        },
      },
    };

    const { variables } = flattenDTCG(json);
    const thin = variables['border.thin'];
    expect(thin?.type).toBe('border');
    const parts = (thin?.value as any).parts;
    expect(parts.color).toBeDefined();
    expect(parts.width).toBe('1');
    expect(parts.style).toBe('solid');
  });

  it('scopes from $extensions', () => {
    const json = {
      spacing: {
        base: {
          $value: 8,
          $type: 'dimension',
          $extensions: {
            scopes: ['SPACING', 'GAP', 'PADDING'],
          },
        },
      },
    };

    const { variables } = flattenDTCG(json);
    const base = variables['spacing.base'];
    expect(base?.scopes).toEqual(['SPACING', 'GAP', 'PADDING']);
  });

  it('empty JSON returns empty record', () => {
    expect(flattenDTCG({})).toEqual({
      variables: {},
      report: { skipped: [], migrated: [] },
    });
  });
});

// --- unflattenToJSON ---

describe('unflattenToJSON', () => {
  const stringVariable = (name: string): Variable => ({
    name,
    type: 'string',
    value: { type: 'string', source: name },
  });

  it.each(['__proto__.polluted', 'constructor.prototype'])(
    'exports the hostile path %s without prototype mutation',
    (path) => {
      delete (Object.prototype as Record<string, unknown>).polluted;
      try {
        const result = unflattenToJSON({ [path]: stringVariable(path) });
        expect((Object.prototype as Record<string, unknown>).polluted).toBeUndefined();
        expect(Object.getPrototypeOf(result)).toBeNull();
        expect(() => JSON.parse(JSON.stringify(result))).not.toThrow();
      } finally {
        delete (Object.prototype as Record<string, unknown>).polluted;
      }
    },
  );

  it.each([
    ['token first', ['a', 'a.b']],
    ['group first', ['a.b', 'a']],
  ] as const)(
    'rejects token/group prefix conflict in either insertion order: %s',
    (_label, paths) => {
      const variables: Record<string, Variable> = {};
      for (const path of paths) variables[path] = stringVariable(path);
      expect(() => unflattenToJSON(variables)).toThrow(VariableExportConflictError);
    },
  );

  it('simple variables to nested JSON', () => {
    const variables: Record<string, Variable> = {
      'color.blue.500': {
        name: '500',
        type: 'color',
        value: { type: 'color', source: '#3b82f6' },
      },
      'spacing.base': {
        name: 'base',
        type: 'dimension',
        value: { type: 'dimension', source: '8' },
      },
    };

    const result = unflattenToJSON(variables) as Record<string, unknown>;
    const colorGroup = result.color as Record<string, unknown>;
    const blueGroup = colorGroup.blue as Record<string, unknown>;
    const token = blueGroup['500'] as Record<string, unknown>;
    expect(token.$type).toBe('color');
    expect(typeof token.$value).toBe('string'); // hex string
    expect((token.$value as string).startsWith('#')).toBe(true);

    const spacingGroup = result.spacing as Record<string, unknown>;
    const baseToken = spacingGroup.base as Record<string, unknown>;
    expect(baseToken.$value).toBe(8);
    expect(baseToken.$type).toBe('dimension');
  });

  it('reference variable', () => {
    const variables: Record<string, Variable> = {
      'color.primary': {
        name: 'primary',
        type: 'color',
        value: { type: 'color', source: '{color.blue.500}' },
      },
    };

    const result = unflattenToJSON(variables) as Record<string, unknown>;
    const colorGroup = result.color as Record<string, unknown>;
    const token = colorGroup.primary as Record<string, unknown>;
    expect(token.$value).toBe('{color.blue.500}');
  });

  it('expression variable', () => {
    const variables: Record<string, Variable> = {
      'spacing.lg': {
        name: 'lg',
        type: 'dimension',
        value: { type: 'dimension', source: '{spacing.base} * 2' },
      },
    };

    const result = unflattenToJSON(variables) as Record<string, unknown>;
    const spacingGroup = result.spacing as Record<string, unknown>;
    const token = spacingGroup.lg as Record<string, unknown>;
    expect(token.$value).toBe('{spacing.base} * 2');
  });

  it('scopes in $extensions', () => {
    const variables: Record<string, Variable> = {
      'spacing.base': {
        name: 'base',
        type: 'dimension',
        value: { type: 'dimension', source: '8' },
        scopes: ['WIDTH_HEIGHT', 'GAP'],
      },
    };

    const result = unflattenToJSON(variables) as Record<string, unknown>;
    const spacingGroup = result.spacing as Record<string, unknown>;
    const token = spacingGroup.base as Record<string, unknown>;
    expect(token.$extensions).toEqual({ scopes: ['WIDTH_HEIGHT', 'GAP'] });
  });

  it('exports NONE as the documented empty scope list', () => {
    const result = unflattenToJSON({
      token: {
        name: 'token',
        type: 'number',
        value: { type: 'number', source: '1' },
        scopes: ['NONE'],
      },
    }) as Record<string, unknown>;
    const token = result.token as Record<string, unknown>;
    expect(token.$extensions).toEqual({ scopes: [] });
  });

  it('description preserved', () => {
    const variables: Record<string, Variable> = {
      'color.red': {
        name: 'red',
        type: 'color',
        value: { type: 'color', source: '#ff0000' },
        description: 'Primary red',
      },
    };

    const result = unflattenToJSON(variables) as Record<string, unknown>;
    const colorGroup = result.color as Record<string, unknown>;
    const token = colorGroup.red as Record<string, unknown>;
    expect(token.$description).toBe('Primary red');
  });

  it('round-trip: flattenDTCG → unflattenToJSON preserves structure', () => {
    const originalJson = {
      color: {
        blue: {
          '500': {
            $value: '#3b82f6',
            $type: 'color',
            $description: 'Blue 500',
          },
        },
        primary: {
          $value: '{color.blue.500}',
          $type: 'color',
        },
      },
      spacing: {
        base: {
          $value: 8,
          $type: 'dimension',
          $extensions: { scopes: ['SPACING'] },
        },
        lg: {
          $value: '{spacing.base} * 2',
          $type: 'dimension',
        },
      },
    };

    const { variables } = flattenDTCG(originalJson);
    const roundTripped = unflattenToJSON(variables);

    // Structure should match
    expect(roundTripped).toEqual(originalJson);
  });
});

// --- serializeVariableStore / deserializeVariableStore ---

describe('serializeVariableStore / deserializeVariableStore', () => {
  function createPopulatedStore(): VariableStore {
    const store = createStandaloneVariableStore();

    store.addSet({
      id: 'set1',
      name: 'global',
      variables: {
        'var-blue': {
          id: 'var-blue' as import('../../src/variables/types').VariableId,
          setId: 'set1',
          path: 'color.blue.500',
          name: 'color.blue.500',
          type: 'color',
          value: { type: 'color', source: '#0066ff' },
        },
        'var-spacing': {
          id: 'var-spacing' as import('../../src/variables/types').VariableId,
          setId: 'set1',
          path: 'spacing.base',
          name: 'spacing.base',
          type: 'dimension',
          value: { type: 'dimension', source: '8' },
        },
      },
    });

    store.addVariableCollection({ id: 'g1', name: 'Color', modeIds: ['t1'] });
    store.addVariableMode({
      id: 't1',
      name: 'Light',
      group: 'g1',
      selectedSets: [{ setId: 'set1', status: 'enabled' }],
    });
    store.setActiveVariableMode('g1', 't1');

    return store;
  }

  it('serializes store to JSON-safe format', () => {
    const store = createPopulatedStore();
    const serialized = serializeVariableStore(store);

    expect(serialized.sets['set1']).toBeDefined();
    expect(serialized.sets['set1']?.name).toBe('global');
    expect(serialized.kind).toBe('glaze-variable-store');
    expect(serialized.schemaVersion).toBe(1);
    expect(serialized.sets['set1']?.variables['var-blue']?.type).toBe('color');
    expect(serialized.modes['t1']?.name).toBe('Light');
    expect(serialized.collections['g1']?.name).toBe('Color');
    expect(serialized.activeModes['g1']).toBe('t1');
  });

  it('preserves exact __proto__ set IDs and variable paths as own JSON keys', () => {
    const store = createStandaloneVariableStore();
    const variableId = 'var-hostile' as import('../../src/variables/types').VariableId;
    store.addSet({
      id: '__proto__',
      name: 'hostile',
      variables: {
        [variableId]: {
          id: variableId,
          setId: '__proto__',
          path: '__proto__',
          name: '__proto__',
          type: 'string',
          value: { type: 'string', source: 'safe' },
        },
      },
    });

    const roundTripped = JSON.parse(JSON.stringify(serializeVariableStore(store))) as {
      sets: Record<string, { variables: Record<string, unknown> }>;
    };
    expect(Object.prototype.hasOwnProperty.call(roundTripped.sets, '__proto__')).toBe(true);
    expect(
      Object.prototype.hasOwnProperty.call(roundTripped.sets.__proto__!.variables, variableId),
    ).toBe(true);
    expect((roundTripped.sets.__proto__!.variables[variableId] as { path: string }).path).toBe(
      '__proto__',
    );
  });

  it('deserializes back to VariableStore', () => {
    const store = createPopulatedStore();
    const serialized = serializeVariableStore(store);
    const restored = createStandaloneVariableStore();
    deserializeIntoVariableStore(restored, serialized);

    expect(restored.getSet('set1')?.name).toBe('global');
    expect(getVariableAtPath(restored, 'set1', 'color.blue.500')?.type).toBe('color');
    expect(getVariableAtPath(restored, 'set1', 'spacing.base')?.type).toBe('dimension');
    expect(restored.getVariableMode('t1')?.name).toBe('Light');
    expect(restored.getVariableCollection('g1')?.name).toBe('Color');
    expect(restored.getActiveVariableModes().get('g1')).toBe('t1');
  });

  it('round-trips resolution correctly', () => {
    const store = createPopulatedStore();
    const serialized = serializeVariableStore(store);
    const restored = createStandaloneVariableStore();
    deserializeIntoVariableStore(restored, serialized);

    const resolved = restored.resolve('spacing.base');
    expect(resolved).toEqual({ kind: 'Resolved', value: 8 });
  });

  it('preserves manual Set fallback when appending while a Theme is active', () => {
    const target = createStandaloneVariableStore();
    target.addSet({ id: 'set', name: 'Set', variables: {} });
    target.setTokenSetStatus('set', 'reference-only');
    target.addVariableCollection({ id: 'group', name: 'Group', modeIds: [] });
    target.addVariableMode({
      id: 'theme', name: 'Theme', group: 'group',
      selectedSets: [{ setId: 'set', status: 'enabled' }],
    });
    target.updateVariableCollection('group', { modeIds: ['theme'] });
    target.setActiveVariableMode('group', 'theme');

    deserializeIntoVariableStore(target, serializeVariableStore(createStandaloneVariableStore()));
    target.clearActiveVariableMode('group');

    expect(target.getSetStatus('set')).toBe('source');
  });

  it('rejects orphan and cross-Group duplicate Themes atomically on canonical import', () => {
    const source = createStandaloneVariableStore();
    source.addSet({ id: 'set', name: 'Set', variables: {} });
    source.addVariableCollection({ id: 'group', name: 'Group', modeIds: [] });
    source.addVariableMode({
      id: 'theme', name: 'Theme', group: 'group',
      selectedSets: [{ setId: 'set', status: 'enabled' }],
    });
    source.updateVariableCollection('group', { modeIds: ['theme'] });
    const canonical = serializeVariableStore(source);

    for (const malformed of [
      { ...canonical, collections: {} },
      {
        ...canonical,
        collections: {
          ...canonical.collections,
          other: { id: 'other', name: 'Other', modeIds: ['theme'] },
        },
      },
    ]) {
      const target = createStandaloneVariableStore();
      expect(() => deserializeIntoVariableStore(target, malformed)).toThrow(
        expect.objectContaining({ code: 'VariableImportReferenceFailed' }),
      );
      expect(target.getSets().size).toBe(0);
      expect(target.getVariableModes().size).toBe(0);
    }
  });

  it('preserves stable variable identities in the canonical Glaze round-trip', () => {
    const source = createPopulatedStore();
    const restored = createStandaloneVariableStore();
    deserializeIntoVariableStore(restored, serializeVariableStore(source));

    const sourceIds = new Set(source.getSet('set1')!.variables.keys());
    const restoredIds = [...restored.getSet('set1')!.variables.keys()];
    expect(restoredIds).toHaveLength(sourceIds.size);
    expect(new Set(restoredIds)).toEqual(sourceIds);
  });

  it('rejects a canonical Glaze payload missing an explicit set status', () => {
    const source = createPopulatedStore();
    const canonical = serializeVariableStore(source);
    const serialized = {
      ...canonical,
      setStatuses: Object.fromEntries(
        Object.entries(canonical.setStatuses).filter(([setId]) => setId !== 'set1'),
      ),
    };
    const restored = createStandaloneVariableStore();

    expect(() => deserializeIntoVariableStore(restored, serialized)).toThrow(
      expect.objectContaining({ code: 'VariableImportReferenceFailed' }),
    );
    expect(restored.getSets().size).toBe(0);
  });

  it('atomically replaces old active modes without exposing an intermediate empty store', () => {
    const target = createPopulatedStore();
    const source = createStandaloneVariableStore();
    source.addSet({ id: 'incoming', name: 'Incoming', variables: {} });
    source.setSetStatus('incoming', 'source');
    const snapshots: string[][] = [];
    target.subscribe(() => snapshots.push([...target.getSets().keys()]));

    expect(() =>
      replaceVariableStoreFromSerialized(target, serializeVariableStore(source)),
    ).not.toThrow();

    expect([...target.getSets().keys()]).toEqual(['incoming']);
    expect(target.getSetStatus('incoming')).toBe('source');
    expect(target.getVariableModes().size).toBe(0);
    expect(target.getVariableCollections().size).toBe(0);
    expect(target.getActiveVariableModes().size).toBe(0);
    expect(snapshots.length).toBeGreaterThan(0);
    expect(snapshots.every((snapshot) => snapshot.length === 1 && snapshot[0] === 'incoming')).toBe(
      true,
    );
  });

  it('handles empty store', () => {
    const store = createStandaloneVariableStore();
    const serialized = serializeVariableStore(store);
    expect(serialized.sets).toEqual({});
    expect(serialized.modes).toEqual({});
    expect(serialized.collections).toEqual({});
    expect(serialized.activeModes).toEqual({});

    const restored = createStandaloneVariableStore();
    deserializeIntoVariableStore(restored, serialized);
    expect(restored.getSets().size).toBe(0);
  });
});

// --- Color modifier ($extensions[KEY].modify) ---

describe('color modifier round-trip', () => {
  it('imports lighten modifier with reference base', () => {
    const json = {
      brand: {
        hover: {
          $type: 'color',
          $value: '{brand.base}',
          $extensions: {
            [MOD_KEY]: {
              modify: { type: 'lighten', value: '0.2', space: 'srgb' },
            },
          },
        },
      },
    };

    const { variables } = flattenDTCG(json);
    const hover = variables['brand.hover'];
    expect(hover).toBeDefined();
    // New AnyVariableValue shape: source is the base, modifier holds the operation
    const token = hover!.value as any;
    expect(token.type).toBe('color');
    expect(token.source).toBe('{brand.base}');
    expect(token.modifier).toBeDefined();
    expect(token.modifier.type).toBe('lighten');
    expect(token.modifier.space).toBe('srgb');
    expect(token.modifier.value).toBe('0.2');
  });

  it('exports lighten modifier back to the same shape', () => {
    const variables: Record<string, Variable> = {
      'brand.hover': {
        name: 'hover',
        type: 'color',
        value: {
          type: 'color',
          source: '{brand.base}',
          modifier: { type: 'lighten', value: '0.2', space: 'srgb' },
        },
      },
    };

    const json = unflattenToJSON(variables) as Record<string, unknown>;
    const hover = (json.brand as Record<string, unknown>).hover as Record<string, unknown>;
    expect(hover.$type).toBe('color');
    expect(hover.$value).toBe('{brand.base}');
    const ext = hover.$extensions as Record<string, unknown>;
    const studio = ext[MOD_KEY] as Record<string, unknown>;
    expect(studio.modify).toEqual({
      type: 'lighten',
      value: 0.2,
      space: 'srgb',
    });
  });

  it('round-trips an alpha modifier', () => {
    const original = {
      button: {
        disabled: {
          $type: 'color',
          $value: '{button.base}',
          $extensions: {
            [MOD_KEY]: {
              modify: { type: 'alpha', value: 0.4, space: 'srgb' },
            },
          },
        },
      },
    };

    const back = unflattenToJSON(flattenDTCG(original).variables);
    expect(back).toEqual(original);
  });

  it('round-trips a mix modifier with reference mixWith', () => {
    const original = {
      brand: {
        washedOut: {
          $type: 'color',
          $value: '{brand.base}',
          $extensions: {
            [MOD_KEY]: {
              modify: {
                type: 'mix',
                value: 0.3,
                space: 'lch',
                color: '{brand.background}',
              },
            },
          },
        },
      },
    };

    const back = unflattenToJSON(flattenDTCG(original).variables);
    expect(back).toEqual(original);
  });

  it('modifier amount as a variable reference round-trips', () => {
    const original = {
      hover: {
        $type: 'color',
        $value: '{brand.base}',
        $extensions: {
          [MOD_KEY]: {
            modify: {
              type: 'lighten',
              value: '{motion.hoverShift}',
              space: 'srgb',
            },
          },
        },
      },
    };

    const flat = flattenDTCG(original);
    const hover = flat.variables['hover'];
    const token = hover!.value as any;
    expect(token.modifier.value).toBe('{motion.hoverShift}');

    const back = unflattenToJSON(flat.variables);
    expect(back).toEqual(original);
  });

  it('ignores modify with an unknown operation type', () => {
    const json = {
      weird: {
        $type: 'color',
        $value: '#ff0000',
        $extensions: {
          [MOD_KEY]: {
            modify: { type: 'unknown-op', value: 0.1, space: 'srgb' },
          },
        },
      },
    };
    const flat = flattenDTCG(json);
    // Falls back to the raw base color without modifier.
    const token = flat.variables['weird']!.value as any;
    expect(token.modifier).toBeUndefined();
    expect(token.source).toBe('#ff0000');
  });

  it('preserves both scopes and modify on the same token', () => {
    const variables: Record<string, Variable> = {
      'brand.hover': {
        name: 'hover',
        type: 'color',
        scopes: ['ALL_FILLS'],
        value: {
          type: 'color',
          source: '#ff0000',
          modifier: { type: 'darken', value: '0.1', space: 'srgb' },
        },
      },
    };

    const json = unflattenToJSON(variables) as Record<string, unknown>;
    const hover = (json.brand as Record<string, unknown>).hover as Record<string, unknown>;
    const ext = hover.$extensions as Record<string, unknown>;
    expect(ext.scopes).toEqual(['ALL_FILLS']);
    expect(ext[MOD_KEY]).toBeDefined();
  });
});

// --- DTCG plural↔singular type mapping ---

describe('DTCG plural↔singular type mapping', () => {
  it('reads $type: "fontSizes" as internal "fontSize"', () => {
    const json = { heading: { $type: 'fontSizes', $value: '24px' } };
    const flat = flattenDTCG(json);
    expect(flat.variables['heading']!.type).toBe('fontSize');
  });

  it('reads $type: "lineHeights" as "lineHeight"', () => {
    const json = { x: { $type: 'lineHeights', $value: '1.5' } };
    expect(flattenDTCG(json).variables['x']!.type).toBe('lineHeight');
  });

  it('reads $type: "fontFamilies" as "fontFamily"', () => {
    const json = { x: { $type: 'fontFamilies', $value: 'Inter' } };
    expect(flattenDTCG(json).variables['x']!.type).toBe('fontFamily');
  });

  it('reads $type: "fontWeights" as "fontWeight"', () => {
    const json = { x: { $type: 'fontWeights', $value: 'Bold' } };
    expect(flattenDTCG(json).variables['x']!.type).toBe('fontWeight');
  });

  it('reads TS legacy $type: "text" as internal "string"', () => {
    const json = { x: { $type: 'text', $value: 'hello' } };
    expect(flattenDTCG(json).variables['x']!.type).toBe('string');
  });

  it('emits $type: "fontSizes" on export (plural for TS round-trip)', () => {
    const variables = {
      heading: {
        name: 'heading',
        type: 'fontSize' as const,
        value: { type: 'fontSize' as const, source: '24' },
      },
    };
    const json = unflattenToJSON(variables) as Record<string, { $type?: string }>;
    expect(json.heading?.$type).toBe('fontSizes');
  });

  it('round-trip: import TS plural → internal singular → export TS plural', () => {
    const source = { h: { $type: 'fontSizes', $value: 24 } };
    const flat = flattenDTCG(source);
    const back = unflattenToJSON(flat.variables) as Record<string, { $type?: string }>;
    expect(back.h?.$type).toBe('fontSizes');
  });

  it('aliases $type: "shadow" (DTCG) to internal "boxShadow" and reports the migration', () => {
    const json = {
      shadow: {
        md: {
          $type: 'shadow',
          $value: {
            x: 0,
            y: 4,
            blur: 6,
            spread: 0,
            color: '#000000',
            type: 'dropShadow',
          },
        },
      },
    };
    const result = flattenDTCG(json);
    expect(result.variables['shadow.md']!.type).toBe('boxShadow');
    expect(result.report.migrated).toContainEqual({
      path: 'shadow.md',
      fromType: 'shadow',
      toType: 'boxShadow',
    });
  });
});

// --- Import report: skipped + migrated tokens ---

describe('flattenDTCG — import report', () => {
  it('skips transition / duration / cubicBezier / gradient with reason', () => {
    const json = {
      anim: {
        slow: {
          $type: 'transition',
          $value: { duration: 250, timingFunction: [0, 0, 1, 1], delay: 0 },
        },
        ms: { $type: 'duration', $value: 200 },
        ease: { $type: 'cubicBezier', $value: [0.4, 0, 0.2, 1] },
      },
      bg: {
        sunset: {
          $type: 'gradient',
          $value: { type: 'linear', stops: [], angle: 0 },
        },
      },
    };
    const result = flattenDTCG(json);

    // Nothing imported (all 4 tokens skipped).
    expect(Object.keys(result.variables)).toEqual([]);

    const skippedTypes = result.report.skipped.map((s) => s.type).sort();
    expect(skippedTypes).toEqual(['cubicBezier', 'duration', 'gradient', 'transition']);

    const slow = result.report.skipped.find((s) => s.path === 'anim.slow');
    expect(slow?.reason).toMatch(/transition.+skipped/i);
  });

  it('migrates composition with typography keys to typography', () => {
    const json = {
      cards: {
        title: {
          $type: 'composition',
          $value: {
            fontFamily: 'Inter',
            fontSize: 18,
            fontWeight: 700,
            lineHeight: 24,
            letterSpacing: 0,
          },
        },
      },
    };
    const result = flattenDTCG(json);
    expect(result.variables['cards.title']!.type).toBe('typography');
    expect(result.report.migrated).toContainEqual({
      path: 'cards.title',
      fromType: 'composition',
      toType: 'typography',
    });
  });

  it('migrates composition with border keys to border', () => {
    const json = {
      cards: {
        outline: {
          $type: 'composition',
          $value: { color: '#000000', width: 1, style: 'solid' },
        },
      },
    };
    const result = flattenDTCG(json);
    expect(result.variables['cards.outline']!.type).toBe('border');
    expect(result.report.migrated.find((m) => m.path === 'cards.outline')?.toType).toBe('border');
  });

  it('migrates composition with shadow keys to boxShadow', () => {
    const json = {
      cards: {
        elevation: {
          $type: 'composition',
          $value: {
            x: 0,
            y: 4,
            blur: 6,
            spread: 0,
            color: '#000000',
            type: 'dropShadow',
          },
        },
      },
    };
    const result = flattenDTCG(json);
    expect(result.variables['cards.elevation']!.type).toBe('boxShadow');
  });

  it('skips composition that does not match any current composite shape', () => {
    const json = {
      cards: {
        // Mixed bag — typography + border + boxShadow keys all together.
        kitchen: {
          $type: 'composition',
          $value: {
            fontSize: 16,
            padding: 8,
            backgroundColor: '#fff',
            borderRadius: 4,
          },
        },
      },
    };
    const result = flattenDTCG(json);
    expect(result.variables['cards.kitchen']).toBeUndefined();
    const skip = result.report.skipped.find((s) => s.path === 'cards.kitchen');
    expect(skip).toBeDefined();
    expect(skip!.type).toBe('composition');
    expect(skip!.reason).toMatch(/keys/);
  });

  it('skips boxShadow-shaped composition that is missing required fields', () => {
    const json = {
      cards: {
        elev: {
          $type: 'composition',
          $value: { color: '#000000', type: 'dropShadow' },
        },
      },
    };
    const result = flattenDTCG(json);
    expect(result.variables['cards.elev']).toBeUndefined();
    const skip = result.report.skipped.find((s) => s.path === 'cards.elev');
    expect(skip!.reason).toMatch(/shadow.*missing.*x|y|blur|spread/i);
  });

  it('skips typography-shaped composition that is missing required fields', () => {
    // Only fontSize present — typography needs all five required fields.
    const json = {
      cards: {
        head: {
          $type: 'composition',
          $value: { fontSize: 16 },
        },
      },
    };
    const result = flattenDTCG(json);
    expect(result.variables['cards.head']).toBeUndefined();
    const skip = result.report.skipped.find((s) => s.path === 'cards.head');
    expect(skip!.reason).toMatch(/typography.*missing/i);
  });

  it('skips border-shaped composition that is missing color', () => {
    const json = {
      cards: {
        outline: {
          $type: 'composition',
          // width + style only — color is required.
          $value: { width: 1, style: 'solid' },
        },
      },
    };
    const result = flattenDTCG(json);
    expect(result.variables['cards.outline']).toBeUndefined();
    const skip = result.report.skipped.find((s) => s.path === 'cards.outline');
    expect(skip!.reason).toMatch(/border.*missing.*color/i);
  });

  it('aggregates report across sets via deserializeDtcgIntoVariableStore', () => {
    const data = {
      sets: {
        s1: {
          name: 'tokens',
          variables: {
            a: { $type: 'duration', $value: 200 },
            b: {
              $type: 'composition',
              $value: { color: '#000', width: 1, style: 'solid' },
            },
          },
        },
      },
      collections: {},
      modes: {},
      activeModes: {},
      setStatuses: {},
    };
    const store = createStandaloneVariableStore();
    const report = deserializeDtcgIntoVariableStore(store, data as any);
    expect(report.skipped).toHaveLength(1);
    expect(report.skipped[0]?.type).toBe('duration');
    expect(report.migrated).toHaveLength(1);
    expect(report.migrated[0]).toEqual({
      path: 'b',
      fromType: 'composition',
      toType: 'border',
    });
  });
});

// --- deserializeDtcgIntoVariableStore — DTCG dimension specialization ---

describe('deserializeDtcgIntoVariableStore — DTCG dimension specialization', () => {
  it('falls back to spacing when no scope tags are present', () => {
    const data = {
      sets: {
        s1: {
          name: 'tokens',
          variables: {
            gap: { $type: 'dimension', $value: 8 },
          },
        },
      },
      collections: {},
      modes: {},
      activeModes: {},
      setStatuses: {},
    };
    const store = createStandaloneVariableStore();
    deserializeDtcgIntoVariableStore(store, data as any);
    expect(getVariableAtPath(store, 's1', 'gap')!.type).toBe('spacing');
  });

  it('specializes via explicit scope tag', () => {
    const data = {
      sets: {
        s1: {
          name: 'tokens',
          variables: {
            leading: {
              $type: 'dimension',
              $value: 24,
              $extensions: { scopes: ['LINE_HEIGHT'] },
            },
          },
        },
      },
      collections: {},
      modes: {},
      activeModes: {},
      setStatuses: {},
    };
    const store = createStandaloneVariableStore();
    deserializeDtcgIntoVariableStore(store, data as any);
    expect(getVariableAtPath(store, 's1', 'leading')!.type).toBe('lineHeight');
  });
});

describe('deserializeDtcgIntoVariableStore — name preflight atomicity', () => {
  it('restores duplicate set names losslessly because IDs remain the serialized keys', () => {
    const store = createStandaloneVariableStore();
    const data = {
      sets: {
        first: { name: 'Tokens', variables: {} },
        second: { name: 'Tokens', variables: {} },
      },
      collections: {},
      modes: {},
      activeModes: {},
      setStatuses: {},
    };

    expect(() => deserializeDtcgIntoVariableStore(store, data)).not.toThrow();
    expect(store.getSets().size).toBe(2);
    expect(store.getNameConflicts()).toEqual([
      {
        kind: 'VariableSetNameConflict',
        name: 'Tokens',
        conflictingIds: ['first', 'second'],
      },
    ]);
  });

  it('rejects malformed DTCG path UTF-16 before persisting its set', () => {
    const store = createStandaloneVariableStore();
    const data = {
      sets: {
        first: {
          name: 'Tokens',
          variables: { ['bad\uD800']: { $type: 'number', $value: 1 } },
        },
      },
      collections: {},
      modes: {},
      activeModes: {},
      setStatuses: {},
    };

    let caught: unknown;
    try {
      deserializeDtcgIntoVariableStore(store, data);
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({
      name: 'VariableDataValidationError',
      code: 'VariableDataValidationFailed',
      failure: { reason: 'MalformedUtf16', field: 'DTCG path segment' },
    });
    const typed = caught as Error & { failure: object };
    expect(typed.cause).toBe(typed.failure);
    expect(Object.isFrozen(typed.failure)).toBe(true);
    expect(store.getSets().size).toBe(0);
  });

  it('rejects malformed export path UTF-16 through the same typed boundary', () => {
    let caught: unknown;
    try {
      unflattenToJSON({
        ['bad\uD800']: {
          name: 'bad',
          type: 'number',
          value: { type: 'number', source: '1' },
        },
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({
      name: 'VariableDataValidationError',
      code: 'VariableDataValidationFailed',
      failure: { reason: 'MalformedUtf16', field: 'DTCG path segment' },
    });
    const typed = caught as Error & { failure: object };
    expect(typed.cause).toBe(typed.failure);
    expect(Object.isFrozen(typed.failure)).toBe(true);
  });

  it.each([false, true])(
    'rejects a complete colliding projection plan before any write (%s)',
    (reverse) => {
      const literal = { $type: 'number', $value: 1 };
      const nested = { a: { b: { $type: 'number', $value: 2 } } };
      const variables = reverse ? { ...nested, 'a.b': literal } : { 'a.b': literal, ...nested };
      const store = createStandaloneVariableStore();

      expect(() =>
        deserializeDtcgIntoVariableStore(store, {
          sets: { projection: { name: 'Projection', variables } },
          collections: {},
          modes: {},
          activeModes: {},
          setStatuses: {},
        }),
      ).toThrow(
        expect.objectContaining({
          code: 'VariableImportConflict',
          setId: 'projection',
          path: 'a.b',
        }),
      );
      expect(store.getSets().size).toBe(0);
    },
  );

  it('imports distinct literal a and literal a.b paths even though this exporter cannot nest both', () => {
    const store = createStandaloneVariableStore();
    deserializeDtcgIntoVariableStore(store, {
      sets: {
        projection: {
          name: 'Projection',
          variables: {
            a: { $type: 'number', $value: 1 },
            'a.b': { $type: 'number', $value: 2 },
          },
        },
      },
      collections: {},
      modes: {},
      activeModes: {},
      setStatuses: {},
    });

    expect(getVariableAtPath(store, 'projection', 'a')).toBeDefined();
    expect(getVariableAtPath(store, 'projection', 'a.b')).toBeDefined();
    expect(() => serializeVariableStoreToDtcg(store)).toThrow(
      expect.objectContaining({ kind: 'TokenGroupConflict' }),
    );
  });
});

// --- DTCG fixture round-trip ---
//
// This test uses a real-world-shaped DTCG export fixture and verifies
// that every token type survives a flattenDTCG → unflattenToJSON cycle intact.
//
// NOTE: The round-trip operates on the DTCG JSON layer (flattenDTCG /
// unflattenToJSON), NOT through the VariableStore. The VariableStore path
// specialises generic `dimension` tokens into subtypes (e.g. `spacing`,
// `lineHeight`) as part of import — that is intentional lossy normalisation
// and is NOT expected to be byte-identical on re-export.
//
// The fixture also contains a `$metadata` key (multi-set envelope used by
// some DTCG tooling). `flattenDTCG` skips `$`-prefixed keys, so the
// re-exported JSON omits it. We compare only the token-bearing `global` section.

describe('DTCG fixture round-trip', () => {
  // Strip the `$metadata` envelope so we compare only the token data.
  const { $metadata: _meta, ...tokenSections } = dtcgFixture;

  it('round-trips all token sections (primitives, references, expressions, composites)', () => {
    const { variables } = flattenDTCG(tokenSections);
    const reExported = unflattenToJSON(variables);
    expect(reExported).toEqual(tokenSections);
  });

  it('color primitive survives import + export', () => {
    const { variables } = flattenDTCG(tokenSections);
    const red = variables['global.color.red'];
    expect(red?.type).toBe('color');
    expect((red?.value as any).source).toBe('#ff0000');
  });

  it('color with darken modifier survives import + export', () => {
    const { variables } = flattenDTCG(tokenSections);
    const redDark = variables['global.color.redDark'];
    expect(redDark?.type).toBe('color');
    const tok = redDark?.value as any;
    expect(tok.source).toBe('{color.red}');
    expect(tok.modifier).toEqual({
      type: 'darken',
      value: '0.1',
      space: 'lch',
    });

    // Re-export restores the $extensions[KEY].modify shape.
    const reExported = unflattenToJSON(variables) as any;
    const exported = reExported.global.color.redDark;
    expect(exported.$value).toBe('{color.red}');
    expect(exported.$extensions[MOD_KEY].modify).toEqual({
      type: 'darken',
      value: 0.1,
      space: 'lch',
    });
  });

  it('dimension expression (reference * scalar) survives import + export', () => {
    const { variables } = flattenDTCG(tokenSections);
    const lg = variables['global.space.lg'];
    expect(lg?.type).toBe('dimension');
    expect((lg?.value as any).source).toBe('{space.base} * 2');
  });

  it('typography composite with raw parts survives import + export', () => {
    const { variables } = flattenDTCG(tokenSections);
    const body = variables['global.typo.body'];
    expect(body?.type).toBe('typography');
    const parts = (body?.value as any).parts;
    expect(parts.fontFamily).toBe('Inter');
    expect(parts.fontSize).toBe('16');
    expect(parts.fontWeight).toBe('400');
    expect(parts.lineHeight).toBe('1.5');
    expect(parts.letterSpacing).toBe('0');
  });

  it('typography composite reference survives import + export', () => {
    const { variables } = flattenDTCG(tokenSections);
    const heading = variables['global.typo.heading'];
    expect(heading?.type).toBe('typography');
    expect((heading?.value as any).source).toBe('{typo.body}');
  });

  it('modifier value is stored as string internally, emitted as number on export', () => {
    // DTCG ecosystem tooling stores modifier amounts as numbers in JSON (0.1).
    // Internally we keep them as strings ("0.1") so that variable references
    // (e.g. "{motion.hoverShift}") fit in the same field without boxing.
    // On export we convert numeric strings back to numbers to preserve JSON shape.
    const { variables } = flattenDTCG(tokenSections);
    const tok = variables['global.color.redDark']?.value as any;
    expect(tok.modifier.value).toBe('0.1'); // string internally

    const reExported = unflattenToJSON(variables) as any;
    const modifyValue = reExported.global.color.redDark.$extensions[MOD_KEY].modify.value;
    expect(modifyValue).toBe(0.1); // number in JSON
    expect(typeof modifyValue).toBe('number');
  });
});
