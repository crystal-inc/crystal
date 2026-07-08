import { describe, it, expect } from 'vitest';
import type { BaseNode, ComponentPropertyDef } from '../../src/nodes/types';
import {
  parseVariantName,
  deriveVariantAxes,
  variantValuesFor,
  resolveVariantId,
} from '../../src/scene/componentProperties';

function variant(id: string, name: string): BaseNode {
  return {
    id,
    type: 'frame',
    name,
    parentId: 'set',
    components: {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
      component: { isComponent: true },
    },
  };
}

function childrenOf(variants: BaseNode[]) {
  return (parentId: string): BaseNode[] => (parentId === 'set' ? variants : []);
}

describe('parseVariantName', () => {
  it('parses comma+equals coordinates, trimming both sides', () => {
    expect(parseVariantName('Size=Small, State=Hover')).toEqual({ Size: 'Small', State: 'Hover' });
  });

  it('returns {} for an =-free (opaque) name', () => {
    expect(parseVariantName('Variant 1')).toEqual({});
  });

  it('skips =-free segments but keeps valid ones', () => {
    expect(parseVariantName('Size=Large, broken')).toEqual({ Size: 'Large' });
  });

  it('ignores a segment with an empty key', () => {
    expect(parseVariantName('=Small, State=On')).toEqual({ State: 'On' });
  });
});

describe('deriveVariantAxes', () => {
  const variants = [
    variant('v1', 'Size=Small, State=Default'),
    variant('v2', 'Size=Large, State=Default'),
    variant('v3', 'Size=Small, State=Hover'),
  ];

  it('unions axis names and collects distinct values in child order', () => {
    const axes = deriveVariantAxes('set', childrenOf(variants));
    expect(axes.map((a) => a.name)).toEqual(['Size', 'State']);
    const size = axes.find((a) => a.name === 'Size')!;
    const state = axes.find((a) => a.name === 'State')!;
    expect(size.variantOptions).toEqual(['Small', 'Large']);
    expect(state.variantOptions).toEqual(['Default', 'Hover']);
    expect(size.type).toBe('variant');
    expect(size.id).toBe('variant:Size');
  });

  it('defaultValue comes from the default variant when supplied', () => {
    const axes = deriveVariantAxes('set', childrenOf(variants), 'v2');
    const size = axes.find((a) => a.name === 'Size')!;
    expect(size.defaultValue).toBe('Large');
  });

  it('defaults to the first variant when no defaultVariantId is given', () => {
    const axes = deriveVariantAxes('set', childrenOf(variants));
    expect(axes.find((a) => a.name === 'Size')!.defaultValue).toBe('Small');
  });

  it('FALLBACK: returns [] for an opaque set (=-free names)', () => {
    const opaque = [variant('a', 'Variant 1'), variant('b', 'Variant 2')];
    expect(deriveVariantAxes('set', childrenOf(opaque))).toEqual([]);
  });

  it('returns [] for a set with no variants', () => {
    expect(deriveVariantAxes('set', childrenOf([]))).toEqual([]);
  });
});

describe('variantValuesFor', () => {
  it('projects a variant onto its axis coordinates keyed by def id', () => {
    const variants = [variant('v1', 'Size=Small, State=Hover')];
    const axes = deriveVariantAxes('set', childrenOf(variants));
    expect(variantValuesFor(variants[0]!, axes)).toEqual({
      'variant:Size': 'Small',
      'variant:State': 'Hover',
    });
  });
});

describe('resolveVariantId', () => {
  const variants = [
    variant('v1', 'Size=Small, State=Default'),
    variant('v2', 'Size=Large, State=Default'),
    variant('v3', 'Size=Small, State=Hover'),
  ];
  const axes = deriveVariantAxes('set', childrenOf(variants));

  it('returns the exact match when the combo exists', () => {
    const id = resolveVariantId(
      axes,
      { 'variant:Size': 'Large', 'variant:State': 'Default' },
      variants,
      'v1',
    );
    expect(id).toBe('v2');
  });

  it('closest-match: an unavailable combo resolves to the nearest variant', () => {
    // {Large, Hover} does not exist. Nearest: v2 (Large) or v3 (Hover) both score 1.
    // Tie-break: default variant is v1 (Small, Default); v2 agrees with v1 on State,
    // v3 agrees on Size — both agree on exactly one axis → earliest wins → v2.
    const id = resolveVariantId(
      axes,
      { 'variant:Size': 'Large', 'variant:State': 'Hover' },
      variants,
      'v1',
    );
    expect(['v2', 'v3']).toContain(id);
  });

  it('falls back to the def default for an unspecified axis', () => {
    // Size default (first variant v1) = Small; only State supplied = Hover → v3.
    const id = resolveVariantId(axes, { 'variant:State': 'Hover' }, variants, 'v1');
    expect(id).toBe('v3');
  });

  it('returns defaultVariantId when there are no variants', () => {
    expect(resolveVariantId(axes, {}, [], 'fallback')).toBe('fallback');
  });

  it('ignores non-variant defs in the axis list', () => {
    const mixed: ComponentPropertyDef[] = [
      ...axes,
      { id: 'b1', name: 'Show', type: 'boolean', defaultValue: true },
    ];
    const id = resolveVariantId(
      mixed,
      { 'variant:Size': 'Large', 'variant:State': 'Default', b1: false },
      variants,
      'v1',
    );
    expect(id).toBe('v2');
  });
});
