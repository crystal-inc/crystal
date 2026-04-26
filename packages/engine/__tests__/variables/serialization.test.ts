import { describe, it, expect } from 'vitest';
import {
  serializeTypedValue,
  parseTypedValue,
  flattenDTCG,
  unflattenToJSON,
  serializeVariableStore,
  deserializeIntoVariableStore,
} from '../../src/variables/serialization';
import type { VariableStore } from '../../src/variables/VariableStore';
import { createStandaloneVariableStore } from '../../src/testing';
import type { Variable, TypedValue, VariableType } from '../../src/variables/types';

// --- serializeTypedValue ---

describe('serializeTypedValue', () => {
  it('raw opaque color → #rrggbb', () => {
    const tv: TypedValue<'color'> = { kind: 'raw', value: { r: 1, g: 0, b: 0, a: 1 } };
    expect(serializeTypedValue(tv, 'color')).toBe('#ff0000');
  });

  it('raw color with alpha → #rrggbbaa', () => {
    const tv: TypedValue<'color'> = { kind: 'raw', value: { r: 0, g: 0, b: 1, a: 0.5 } };
    const result = serializeTypedValue(tv, 'color');
    expect(result).toMatch(/^#[0-9a-f]{8}$/);
    expect(result).toBe('#0000ff80');
  });

  it('raw number → as-is', () => {
    const tv: TypedValue<'dimension'> = { kind: 'raw', value: 16 };
    expect(serializeTypedValue(tv, 'dimension')).toBe(16);
  });

  it('raw boolean → as-is', () => {
    const tv: TypedValue<'boolean'> = { kind: 'raw', value: true };
    expect(serializeTypedValue(tv, 'boolean')).toBe(true);
  });

  it('raw string → as-is', () => {
    const tv: TypedValue<'fontFamily'> = { kind: 'raw', value: 'Inter' };
    expect(serializeTypedValue(tv, 'fontFamily')).toBe('Inter');
  });

  it('raw string array → as-is', () => {
    const tv: TypedValue<'fontFamily'> = { kind: 'raw', value: ['Inter', 'Helvetica'] };
    expect(serializeTypedValue(tv, 'fontFamily')).toEqual(['Inter', 'Helvetica']);
  });

  it('reference → {path}', () => {
    const tv: TypedValue<'color'> = { kind: 'reference', path: 'color.blue.500', expectedType: 'color' };
    expect(serializeTypedValue(tv, 'color')).toBe('{color.blue.500}');
  });

  it('expression → string as-is', () => {
    const tv: TypedValue<'dimension'> = { kind: 'expression', expr: '{spacing.base} * 2', expectedType: 'dimension' };
    expect(serializeTypedValue(tv, 'dimension')).toBe('{spacing.base} * 2');
  });
});

// --- parseTypedValue ---

describe('parseTypedValue', () => {
  it('hex string → raw color RGBA', () => {
    const result = parseTypedValue('#ff0000', 'color');
    expect(result.kind).toBe('raw');
    if (result.kind === 'raw') {
      expect(result.value).toEqual({ r: 1, g: 0, b: 0, a: 1 });
    }
  });

  it('hex8 string → raw color with alpha', () => {
    const result = parseTypedValue('#0000ff80', 'color');
    expect(result.kind).toBe('raw');
    if (result.kind === 'raw') {
      expect(result.value.r).toBeCloseTo(0, 2);
      expect(result.value.g).toBeCloseTo(0, 2);
      expect(result.value.b).toBeCloseTo(1, 2);
      expect(result.value.a).toBeCloseTo(0.502, 1);
    }
  });

  it('number → raw dimension', () => {
    const result = parseTypedValue(16, 'dimension');
    expect(result).toEqual({ kind: 'raw', value: 16 });
  });

  it('boolean → raw', () => {
    const result = parseTypedValue(true, 'boolean');
    expect(result).toEqual({ kind: 'raw', value: true });
  });

  it('string → raw fontFamily', () => {
    const result = parseTypedValue('Inter', 'fontFamily');
    expect(result).toEqual({ kind: 'raw', value: 'Inter' });
  });

  it('{color.blue.500} → reference', () => {
    const result = parseTypedValue('{color.blue.500}', 'color');
    expect(result).toEqual({ kind: 'reference', path: 'color.blue.500', expectedType: 'color' });
  });

  it('{spacing.base} * 2 → expression', () => {
    const result = parseTypedValue('{spacing.base} * 2', 'dimension');
    expect(result).toEqual({ kind: 'expression', expr: '{spacing.base} * 2', expectedType: 'dimension' });
  });

  it('{a} + {b} → expression', () => {
    const result = parseTypedValue('{a} + {b}', 'dimension');
    expect(result).toEqual({ kind: 'expression', expr: '{a} + {b}', expectedType: 'dimension' });
  });

  it('string array → raw fontFamily', () => {
    const result = parseTypedValue(['Inter', 'Helvetica'], 'fontFamily');
    expect(result).toEqual({ kind: 'raw', value: ['Inter', 'Helvetica'] });
  });
});

// --- flattenDTCG ---

describe('flattenDTCG', () => {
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
    expect(blue500?.value.kind).toBe('raw');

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
    expect(lg?.value).toEqual({
      kind: 'expression',
      expr: '{spacing.base} * 2',
      expectedType: 'dimension',
    });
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
    expect(heading?.value.kind).toBe('raw');
    if (heading?.value.kind === 'raw') {
      const val = heading.value.value as unknown as Record<string, TypedValue<VariableType>>;
      expect(val.fontFamily).toEqual({ kind: 'raw', value: 'Inter' });
      expect(val.fontSize).toEqual({ kind: 'raw', value: 24 });
      expect(val.fontWeight).toEqual({ kind: 'raw', value: 700 });
    }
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
    if (body?.value.kind === 'raw') {
      const val = body.value.value as unknown as Record<string, TypedValue<VariableType>>;
      expect(val.fontFamily).toEqual({ kind: 'reference', path: 'fonts.body', expectedType: 'fontFamily' });
      expect(val.fontSize).toEqual({ kind: 'reference', path: 'sizing.body', expectedType: 'dimension' });
      expect(val.fontWeight).toEqual({ kind: 'raw', value: 400 });
      expect(val.lineHeight).toEqual({ kind: 'reference', path: 'sizing.body-lh', expectedType: 'dimension' });
    }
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
    if (md?.value.kind === 'raw') {
      const val = md.value.value as unknown as Record<string, unknown>;
      expect((val.x as TypedValue<'dimension'>)).toEqual({ kind: 'raw', value: 0 });
      expect((val.y as TypedValue<'dimension'>)).toEqual({ kind: 'raw', value: 4 });
      expect((val.color as TypedValue<'color'>).kind).toBe('raw');
      expect(val.type).toBe('dropShadow');
    }
  });

  it('boxShadow with array value (multiple shadows)', () => {
    const json = {
      shadow: {
        complex: {
          $value: [
            { x: 0, y: 2, blur: 4, spread: 0, color: '#00000020', type: 'dropShadow' },
            { x: 0, y: 8, blur: 16, spread: 0, color: '#00000010', type: 'dropShadow' },
          ],
          $type: 'boxShadow',
        },
      },
    };

    const { variables } = flattenDTCG(json);
    const complex = variables['shadow.complex'];
    expect(complex?.value.kind).toBe('raw');
    if (complex?.value.kind === 'raw') {
      const val = complex.value.value;
      expect(Array.isArray(val)).toBe(true);
      expect((val as unknown[]).length).toBe(2);
    }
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
    if (thin?.value.kind === 'raw') {
      const val = thin.value.value as unknown as Record<string, unknown>;
      expect((val.color as TypedValue<'color'>).kind).toBe('raw');
      expect((val.width as TypedValue<'dimension'>)).toEqual({ kind: 'raw', value: 1 });
      expect(val.style).toBe('solid');
    }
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
  it('simple variables to nested JSON', () => {
    const variables: Record<string, Variable> = {
      'color.blue.500': {
        name: '500',
        type: 'color',
        value: { kind: 'raw', value: { r: 0.231, g: 0.51, b: 0.965, a: 1 } },
      },
      'spacing.base': {
        name: 'base',
        type: 'dimension',
        value: { kind: 'raw', value: 8 },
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
        value: { kind: 'reference', path: 'color.blue.500', expectedType: 'color' },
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
        value: { kind: 'expression', expr: '{spacing.base} * 2', expectedType: 'dimension' },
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
        value: { kind: 'raw', value: 8 },
        scopes: ['SPACING', 'GAP'],
      },
    };

    const result = unflattenToJSON(variables) as Record<string, unknown>;
    const spacingGroup = result.spacing as Record<string, unknown>;
    const token = spacingGroup.base as Record<string, unknown>;
    expect(token.$extensions).toEqual({ scopes: ['SPACING', 'GAP'] });
  });

  it('description preserved', () => {
    const variables: Record<string, Variable> = {
      'color.red': {
        name: 'red',
        type: 'color',
        value: { kind: 'raw', value: { r: 1, g: 0, b: 0, a: 1 } },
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
        'color.blue.500': {
          name: 'color.blue.500',
          type: 'color',
          value: { kind: 'raw', value: { r: 0, g: 0.4, b: 1, a: 1 } },
        },
        'spacing.base': {
          name: 'spacing.base',
          type: 'dimension',
          value: { kind: 'raw', value: 8 },
        },
      },
    });

    store.addVariableCollection({ id: 'g1', name: 'Color', modeIds: ['t1'] });
    store.addVariableMode({
      id: 't1', name: 'Light', group: 'g1',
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
    expect((serialized.sets['set1']?.variables as any).color.blue['500'].$type).toBe('color');
    expect(serialized.modes['t1']?.name).toBe('Light');
    expect(serialized.collections['g1']?.name).toBe('Color');
    expect(serialized.activeModes['g1']).toBe('t1');
  });

  it('deserializes back to VariableStore', () => {
    const store = createPopulatedStore();
    const serialized = serializeVariableStore(store);
    const restored = createStandaloneVariableStore();
    deserializeIntoVariableStore(restored, serialized);

    expect(restored.getSet('set1')?.name).toBe('global');
    expect(restored.getVariable('set1', 'color.blue.500')?.type).toBe('color');
    // DTCG generic `dimension` is specialized during deserialize; with no
    // scope tags, it falls back to `spacing`.
    expect(restored.getVariable('set1', 'spacing.base')?.type).toBe('spacing');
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
    expect(resolved).toBe(8);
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

// --- Color modifier ($extensions.studio.tokens.modify) ---

describe('color modifier round-trip', () => {
  it('imports lighten modifier with raw base and numeric amount', () => {
    const json = {
      brand: {
        hover: {
          $type: 'color',
          $value: '{brand.base}',
          $extensions: {
            'studio.tokens': {
              modify: { type: 'lighten', value: '0.2', space: 'srgb' },
            },
          },
        },
      },
    };

    const { variables } = flattenDTCG(json);
    const hover = variables['brand.hover'];
    expect(hover).toBeDefined();
    expect(hover!.value.kind).toBe('modifier');
    if (hover!.value.kind === 'modifier') {
      expect(hover!.value.base).toEqual({
        kind: 'reference',
        path: 'brand.base',
        expectedType: 'color',
      });
      expect(hover!.value.operation.type).toBe('lighten');
      expect(hover!.value.operation.space).toBe('srgb');
      // Plain numeric strings like "0.2" are coerced to raw numbers so the
      // resolver doesn't have to run the expression evaluator for every modifier.
      expect(hover!.value.operation.amount).toEqual({ kind: 'raw', value: 0.2 });
    }
  });

  it('exports lighten modifier back to the same shape', () => {
    const variables: Record<string, Variable> = {
      'brand.hover': {
        name: 'hover',
        type: 'color',
        value: {
          kind: 'modifier',
          base: { kind: 'reference', path: 'brand.base', expectedType: 'color' },
          operation: {
            type: 'lighten',
            amount: { kind: 'raw', value: 0.2 },
            space: 'srgb',
          },
        } as Variable['value'],
      },
    };

    const json = unflattenToJSON(variables) as Record<string, unknown>;
    const hover = (json.brand as Record<string, unknown>).hover as Record<string, unknown>;
    expect(hover.$type).toBe('color');
    expect(hover.$value).toBe('{brand.base}');
    const ext = hover.$extensions as Record<string, unknown>;
    const studio = ext['studio.tokens'] as Record<string, unknown>;
    expect(studio.modify).toEqual({ type: 'lighten', value: 0.2, space: 'srgb' });
  });

  it('round-trips an alpha modifier', () => {
    const original = {
      button: {
        disabled: {
          $type: 'color',
          $value: '{button.base}',
          $extensions: {
            'studio.tokens': {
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
            'studio.tokens': {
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
          'studio.tokens': {
            modify: { type: 'lighten', value: '{motion.hoverShift}', space: 'srgb' },
          },
        },
      },
    };

    const flat = flattenDTCG(original);
    const hover = flat.variables['hover'];
    if (hover!.value.kind === 'modifier') {
      expect(hover!.value.operation.amount).toEqual({
        kind: 'reference',
        path: 'motion.hoverShift',
        expectedType: 'number',
      });
    }

    const back = unflattenToJSON(flat.variables);
    expect(back).toEqual(original);
  });

  it('ignores modify with an unknown operation type', () => {
    const json = {
      weird: {
        $type: 'color',
        $value: '#ff0000',
        $extensions: {
          'studio.tokens': { modify: { type: 'unknown-op', value: 0.1, space: 'srgb' } },
        },
      },
    };
    const flat = flattenDTCG(json);
    // Falls back to the raw base color without modifier wrapping.
    expect(flat.variables['weird']!.value.kind).toBe('raw');
  });

  it('preserves both scopes and modify on the same token', () => {
    const variables: Record<string, Variable> = {
      'brand.hover': {
        name: 'hover',
        type: 'color',
        scopes: ['ALL_FILLS'],
        value: {
          kind: 'modifier',
          base: { kind: 'raw', value: { r: 1, g: 0, b: 0, a: 1 } },
          operation: {
            type: 'darken',
            amount: { kind: 'raw', value: 0.1 },
            space: 'srgb',
          },
        } as Variable['value'],
      },
    };

    const json = unflattenToJSON(variables) as Record<string, unknown>;
    const hover = (json.brand as Record<string, unknown>).hover as Record<string, unknown>;
    const ext = hover.$extensions as Record<string, unknown>;
    expect(ext.scopes).toEqual(['ALL_FILLS']);
    expect(ext['studio.tokens']).toBeDefined();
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
        value: { kind: 'raw' as const, value: 24 },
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
          $value: { x: 0, y: 4, blur: 6, spread: 0, color: '#000000', type: 'dropShadow' },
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
        slow: { $type: 'transition', $value: { duration: 250, timingFunction: [0, 0, 1, 1], delay: 0 } },
        ms: { $type: 'duration', $value: 200 },
        ease: { $type: 'cubicBezier', $value: [0.4, 0, 0.2, 1] },
      },
      bg: {
        sunset: { $type: 'gradient', $value: { type: 'linear', stops: [], angle: 0 } },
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
          $value: { x: 0, y: 4, blur: 6, spread: 0, color: '#000000', type: 'dropShadow' },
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
          $value: { fontSize: 16, padding: 8, backgroundColor: '#fff', borderRadius: 4 },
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
    // Has `color` and `type` (allowed BOX_SHADOW_KEYS) but is missing
    // x / y / blur / spread — migrating would produce a token whose nested
    // TypedValues have `value: undefined`, which the resolver can't handle.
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

  it('aggregates report across sets via deserializeIntoVariableStore', () => {
    const data = {
      sets: {
        's1': {
          name: 'tokens',
          variables: {
            'a': { $type: 'duration', $value: 200 },
            'b': { $type: 'composition', $value: { color: '#000', width: 1, style: 'solid' } },
          },
        },
      },
      collections: {}, modes: {}, activeModes: {},
    };
    const store = createStandaloneVariableStore();
    const report = deserializeIntoVariableStore(store, data as any);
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

// --- deserializeIntoVariableStore — DTCG dimension specialization ---

describe('deserializeIntoVariableStore — DTCG dimension specialization', () => {
  it('falls back to spacing when no scope tags are present', () => {
    const data = {
      sets: {
        's1': {
          name: 'tokens',
          variables: {
            'gap': { $type: 'dimension', $value: 8 },
          },
        },
      },
      collections: {}, modes: {}, activeModes: {},
    };
    const store = createStandaloneVariableStore();
    deserializeIntoVariableStore(store, data as any);
    expect(store.getVariable('s1', 'gap')!.type).toBe('spacing');
  });

  it('specializes via explicit scope tag', () => {
    const data = {
      sets: {
        's1': {
          name: 'tokens',
          variables: {
            'leading': { $type: 'dimension', $value: 24, $extensions: { scopes: ['LINE_HEIGHT'] } },
          },
        },
      },
      collections: {}, modes: {}, activeModes: {},
    };
    const store = createStandaloneVariableStore();
    deserializeIntoVariableStore(store, data as any);
    expect(store.getVariable('s1', 'leading')!.type).toBe('lineHeight');
  });
});
