import { describe, expect, it } from 'vitest';
import type { BuiltinEffect } from '@repo/paint';
import type { InstancePropertyOverride } from '../../src/scene';
import {
  componentLayerId,
  getInstancePropertyOverride,
  instanceOverrideKey,
  listInstancePropertyOverridesAtPath,
  materializeInstancePropertyOverrides,
  normalizeInstancePropertyOverrides,
  normalizedInstanceOverridesHash,
  propertyOverrideValuesEqual,
  removeInstancePropertyOverride,
  setInstancePropertyOverride,
  serializePropertyOverrideValue,
} from '../../src/scene';
import { createTestNode } from '../../src/testing';
import { DEFAULT_FLEX_LAYOUT } from '../../src/layout';

const label = componentLayerId('label');
const icon = componentLayerId('icon');

const ROOT_NAME = {
  layerPath: [],
  property: { kind: 'node-field', field: 'name' },
  value: { kind: 'value', value: 'Custom instance' },
} as const satisfies InstancePropertyOverride;

const DESCENDANT_PADDING = {
  layerPath: [label],
  property: {
    kind: 'component-field',
    component: 'children',
    path: ['flexLayout'],
  },
  value: {
    kind: 'value',
    value: {
      ...DEFAULT_FLEX_LAYOUT,
      padding: { ...DEFAULT_FLEX_LAYOUT.padding, top: 24 },
    },
  },
} as const satisfies InstancePropertyOverride;

describe('normalized instance override storage', () => {
  it('addresses the root by an empty path and descendants by their complete logical path', () => {
    const overrides = normalizeInstancePropertyOverrides([
      DESCENDANT_PADDING,
      ROOT_NAME,
    ]);

    expect(
      getInstancePropertyOverride(overrides, [], ROOT_NAME.property),
    ).toEqual(ROOT_NAME);
    expect(
      getInstancePropertyOverride(
        overrides,
        [label],
        DESCENDANT_PADDING.property,
      ),
    ).toEqual(DESCENDANT_PADDING);
    expect(
      getInstancePropertyOverride(
        overrides,
        [icon],
        DESCENDANT_PADDING.property,
      ),
    ).toBeUndefined();
  });

  it('stores current canonical values for every specialized property shape', () => {
    const overrides = normalizeInstancePropertyOverrides([
      {
        layerPath: [],
        property: {
          kind: 'component-field',
          component: 'fills',
          path: ['fills'],
        },
        value: { kind: 'value', value: [] },
      },
      {
        layerPath: [label],
        property: {
          kind: 'collection-item-field',
          component: 'fills',
          itemId: 'fill-primary',
          field: 'opacity',
        },
        value: { kind: 'value', value: 0.5 },
      },
      {
        layerPath: [label],
        property: { kind: 'text-field', field: 'content' },
        value: { kind: 'value', value: 'Continue' },
      },
      {
        layerPath: [icon],
        property: {
          kind: 'component-field',
          component: 'componentProperties',
          path: ['values', 'show-icon'],
        },
        value: { kind: 'value', value: false },
      },
      {
        layerPath: [],
        property: {
          kind: 'component-field',
          component: 'transform',
          path: ['width'],
        },
        value: {
          kind: 'value',
          value: 240,
          valueSource: { source: '{dimensions.buttonWidth}' },
        },
      },
    ]);

    expect(overrides).toHaveLength(5);
    expect(
      getInstancePropertyOverride(overrides, [], {
        kind: 'component-field',
        component: 'fills',
        path: ['fills'],
      })?.value.value,
    ).toEqual([]);
    expect(
      getInstancePropertyOverride(overrides, [], {
        kind: 'component-field',
        component: 'transform',
        path: ['width'],
      })?.value,
    ).toEqual({
      kind: 'value',
      value: 240,
      valueSource: { source: '{dimensions.buttonWidth}' },
    });
  });

  it.each([true, false])(
    'applies item overrides after their collection regardless of input order (%s)',
    (collectionFirst) => {
      const collection = {
        layerPath: [],
        property: {
          kind: 'component-field',
          component: 'effects',
          path: ['effects'],
        },
        value: {
          kind: 'value',
          value: [
            {
              referenceId: 'shadow',
              type: 'dropShadow',
              visible: true,
              color: { r: 1, g: 0, b: 0, a: 0.2 },
              offset: { x: 0, y: 4 },
              radius: 8,
              spread: 0,
            },
          ],
        },
      } as const satisfies InstancePropertyOverride;
      const item = {
        layerPath: [],
        property: {
          kind: 'collection-item-field',
          component: 'effects',
          itemId: 'shadow',
          field: 'color',
        },
        value: {
          kind: 'value',
          value: { r: 1, g: 0, b: 0, a: 0.5 },
          valueSource: { source: '{red}' },
        },
      } as const satisfies InstancePropertyOverride;
      const node = materializeInstancePropertyOverrides(
        createTestNode('rect'),
        [],
        collectionFirst ? [collection, item] : [item, collection],
      );
      expect(
        (node.components.effects!.effects[0] as BuiltinEffect).color,
      ).toEqual({
        r: 1,
        g: 0,
        b: 0,
        a: 0.5,
      });
      expect(
        node.components.valueSources!.sources['effect:shadow:color'],
      ).toEqual({ source: '{red}' });
    },
  );

  it('materializes binding ownership together with its resolved value', () => {
    const node = createTestNode('rect', {
      valueSources: {
        sources: { 'transform:width': { source: '{old.width}' } },
      },
    });
    const property = {
      kind: 'component-field',
      component: 'transform',
      path: ['width'],
    } as const;
    const bound = materializeInstancePropertyOverrides(
      node,
      [],
      [
        {
          layerPath: [],
          property,
          value: {
            kind: 'value',
            value: 240,
            valueSource: { source: '{card.width}' },
          },
        },
      ],
    );

    expect(bound.components.transform.width).toBe(240);
    expect(bound.components.valueSources?.sources['transform:width']).toEqual({
      source: '{card.width}',
    });

    const unbound = materializeInstancePropertyOverrides(
      bound,
      [],
      [
        {
          layerPath: [],
          property,
          value: { kind: 'value', value: 260 },
        },
      ],
    );
    expect(unbound.components.valueSources).toBeUndefined();
  });

  it('keeps independent current Flex and bound leaves as distinct override identities', () => {
    const node = createTestNode('frame', {
      children: { flexLayout: DEFAULT_FLEX_LAYOUT },
      layoutChild: {
        sizing: { horizontal: 'fixed', vertical: 'fixed' },
        participation: 'flow',
        bounds: { horizontal: {}, vertical: {} },
      },
    });
    const overrides = normalizeInstancePropertyOverrides([
      {
        layerPath: [],
        property: {
          kind: 'component-field',
          component: 'children',
          path: ['flexLayout', 'distribution', 'gap'],
        },
        value: {
          kind: 'value',
          value: 12,
          valueSource: { source: '{layout.gap}' },
        },
      },
      {
        layerPath: [],
        property: {
          kind: 'component-field',
          component: 'children',
          path: ['flexLayout', 'padding', 'left'],
        },
        value: {
          kind: 'value',
          value: 8,
          valueSource: { source: '{layout.padding}' },
        },
      },
      {
        layerPath: [],
        property: {
          kind: 'component-field',
          component: 'layoutChild',
          path: ['bounds', 'horizontal', 'min'],
        },
        value: {
          kind: 'value',
          value: 40,
          valueSource: { source: '{size.min}' },
        },
      },
      {
        layerPath: [],
        property: {
          kind: 'component-field',
          component: 'layoutChild',
          path: ['bounds', 'horizontal', 'max'],
        },
        value: {
          kind: 'value',
          value: 120,
          valueSource: { source: '{size.max}' },
        },
      },
    ]);
    const materialized = materializeInstancePropertyOverrides(
      node,
      [],
      overrides,
    );

    expect(overrides).toHaveLength(4);
    expect(materialized.components.children?.flexLayout).toMatchObject({
      distribution: { gap: 12 },
      padding: { left: 8 },
    });
    expect(materialized.components.layoutChild?.bounds.horizontal).toEqual({
      min: 40,
      max: 120,
    });
    expect(materialized.components.valueSources?.sources).toMatchObject({
      'layout:gap': { source: '{layout.gap}' },
      'layout:paddingLeft': { source: '{layout.padding}' },
      'transform:minWidth': { source: '{size.min}' },
      'transform:maxWidth': { source: '{size.max}' },
    });
  });

  it('upserts by logical path plus canonical property identity and keeps normalized current state', () => {
    const first = setInstancePropertyOverride([], ROOT_NAME);
    const replaced = setInstancePropertyOverride(first, {
      ...ROOT_NAME,
      value: { kind: 'value', value: 'Renamed once' },
    });

    expect(replaced).toHaveLength(1);
    expect(replaced[0]?.value).toEqual({
      kind: 'value',
      value: 'Renamed once',
    });
    expect(
      removeInstancePropertyOverride(replaced, [], ROOT_NAME.property),
    ).toEqual([]);
  });

  it('lists a direct path separately from its subtree', () => {
    const nested = {
      ...DESCENDANT_PADDING,
      layerPath: [label, icon],
    } as const satisfies InstancePropertyOverride;
    const overrides = normalizeInstancePropertyOverrides([
      ROOT_NAME,
      DESCENDANT_PADDING,
      nested,
    ]);

    expect(
      listInstancePropertyOverridesAtPath(overrides, [label], 'direct'),
    ).toEqual([DESCENDANT_PADDING]);
    expect(
      listInstancePropertyOverridesAtPath(overrides, [label], 'subtree'),
    ).toEqual([DESCENDANT_PADDING, nested]);
  });

  it('produces one order-independent deterministic hash over normalized current state', () => {
    const a = normalizeInstancePropertyOverrides([
      ROOT_NAME,
      DESCENDANT_PADDING,
    ]);
    const b = normalizeInstancePropertyOverrides([
      DESCENDANT_PADDING,
      ROOT_NAME,
    ]);
    const changed = setInstancePropertyOverride(a, {
      ...ROOT_NAME,
      value: { kind: 'value', value: 'Different' },
    });

    expect(normalizedInstanceOverridesHash(a)).toBe(
      normalizedInstanceOverridesHash(b),
    );
    expect(normalizedInstanceOverridesHash(changed)).not.toBe(
      normalizedInstanceOverridesHash(a),
    );
  });

  it('uses collision-safe keys for ids containing separators', () => {
    const first = instanceOverrideKey(
      [componentLayerId('a/b'), componentLayerId('c')],
      ROOT_NAME.property,
    );
    const second = instanceOverrideKey(
      [componentLayerId('a'), componentLayerId('b/c')],
      ROOT_NAME.property,
    );

    expect(first).not.toBe(second);
  });

  it('serializes and compares values through schema-owned behavior', () => {
    const property = { kind: 'text-field', field: 'lineHeight' } as const;
    const first = serializePropertyOverrideValue(property, {
      unit: 'px',
      value: 20,
    });
    const second = serializePropertyOverrideValue(property, {
      value: 20,
      unit: 'px',
    });

    expect(first).not.toBe(second);
    expect(propertyOverrideValuesEqual(property, first, second)).toBe(true);
  });

  it('rejects a value source for a property the schema does not mark bindable', () => {
    expect(() =>
      serializePropertyOverrideValue(
        {
          kind: 'component-field',
          component: 'children',
          path: ['clipContent'],
        },
        true,
        { source: '{clip}' },
      ),
    ).toThrow(/not bindable/i);
    expect(() =>
      serializePropertyOverrideValue(
        {
          kind: 'component-field',
          component: 'children',
          path: ['flexLayout', 'direction'],
        },
        'vertical',
        { source: '{layout.direction}' },
      ),
    ).toThrow(/not bindable/i);
  });

  it('represents an explicitly absent optional value without an undefined JSON field', () => {
    expect(
      serializePropertyOverrideValue(
        {
          kind: 'component-field',
          component: 'image',
          path: ['adjustments'],
        },
        undefined,
      ),
    ).toEqual({ kind: 'absent' });
  });
});
