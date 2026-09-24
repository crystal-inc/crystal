import { describe, expect, it } from 'vitest';
import type { InstancePropertyOverride } from '../../src/scene';
import {
  componentLayerId,
  instanceOverrideGroupKey,
  isInstanceRootOverrideProperty,
  listInstanceOverrideGroups,
  propertyOverrideGroup,
  removeInstancePropertyOverrideGroup,
  resetInstancePropertyOverrides,
} from '../../src/scene';

const card = componentLayerId('card');
const label = componentLayerId('label');
const similarlyNamedCard = componentLayerId('card-extra');

const ROOT_NAME = {
  layerPath: [],
  property: { kind: 'node-field', field: 'name' },
  value: { kind: 'value', value: 'Custom instance' },
} as const satisfies InstancePropertyOverride;

const ROOT_WIDTH = {
  layerPath: [],
  property: {
    kind: 'component-field',
    component: 'transform',
    path: ['width'],
  },
  value: { kind: 'value', value: 240 },
} as const satisfies InstancePropertyOverride;

const ROOT_HEIGHT = {
  layerPath: [],
  property: {
    kind: 'component-field',
    component: 'transform',
    path: ['height'],
  },
  value: { kind: 'value', value: 80 },
} as const satisfies InstancePropertyOverride;

const CARD_FILL = {
  layerPath: [card],
  property: {
    kind: 'component-field',
    component: 'fills',
    path: ['fills'],
  },
  value: { kind: 'value', value: [] },
} as const satisfies InstancePropertyOverride;

const CARD_LABEL = {
  layerPath: [card, label],
  property: { kind: 'text-field', field: 'content' },
  value: { kind: 'value', value: 'Continue' },
} as const satisfies InstancePropertyOverride;

const CARD_PROPERTY = {
  layerPath: [card],
  property: {
    kind: 'component-field',
    component: 'componentProperties',
    path: ['values', 'show-icon'],
  },
  value: { kind: 'value', value: false },
} as const satisfies InstancePropertyOverride;

const ROOT_PROPERTY = {
  ...CARD_PROPERTY,
  layerPath: [],
} as const satisfies InstancePropertyOverride;

const SIMILAR_CARD_FILL = {
  ...CARD_FILL,
  layerPath: [similarlyNamedCard],
} as const satisfies InstancePropertyOverride;

const OVERRIDES = [
  ROOT_NAME,
  ROOT_WIDTH,
  ROOT_HEIGHT,
  CARD_FILL,
  CARD_LABEL,
  CARD_PROPERTY,
  SIMILAR_CARD_FILL,
] as const satisfies readonly InstancePropertyOverride[];

describe('instance override groups', () => {
  it('derives exact semantic identities without Product labels', () => {
    expect(propertyOverrideGroup(ROOT_WIDTH.property)).toEqual({
      kind: 'size',
    });
    expect(propertyOverrideGroup(ROOT_HEIGHT.property)).toEqual({
      kind: 'size',
    });
    expect(propertyOverrideGroup(CARD_FILL.property)).toEqual({
      kind: 'collection',
      collection: 'fills',
    });
    expect(propertyOverrideGroup(CARD_PROPERTY.property)).toEqual({
      kind: 'component-property',
      definitionId: 'show-icon',
    });
    expect(propertyOverrideGroup(ROOT_NAME.property)).toEqual({
      kind: 'property',
      property: ROOT_NAME.property,
    });
  });

  it('lists each direct group once and keeps dynamic definition identity', () => {
    expect(listInstanceOverrideGroups(OVERRIDES, [])).toEqual([
      { kind: 'property', property: ROOT_NAME.property },
      { kind: 'size' },
    ]);
    expect(listInstanceOverrideGroups(OVERRIDES, [card])).toEqual([
      { kind: 'collection', collection: 'fills' },
      { kind: 'component-property', definitionId: 'show-icon' },
    ]);
  });

  it('clears the empty root path and its complete subtree', () => {
    expect(
      resetInstancePropertyOverrides(OVERRIDES, {
        kind: 'subtree',
        layerPath: [],
      }),
    ).toEqual([]);
  });

  it('clears one descendant prefix without clearing parents or similar segments', () => {
    expect(
      resetInstancePropertyOverrides(OVERRIDES, {
        kind: 'subtree',
        layerPath: [card],
      }),
    ).toEqual([ROOT_NAME, ROOT_WIDTH, ROOT_HEIGHT, SIMILAR_CARD_FILL]);
  });

  it('clears one direct semantic group without walking into children', () => {
    expect(
      resetInstancePropertyOverrides(OVERRIDES, {
        kind: 'group',
        layerPath: [],
        group: propertyOverrideGroup(ROOT_WIDTH.property),
      }),
    ).toEqual([
      ROOT_NAME,
      CARD_FILL,
      CARD_LABEL,
      CARD_PROPERTY,
      SIMILAR_CARD_FILL,
    ]);

    expect(
      resetInstancePropertyOverrides(OVERRIDES, {
        kind: 'group',
        layerPath: [card],
        group: propertyOverrideGroup(CARD_FILL.property),
      }),
    ).toEqual([
      ROOT_NAME,
      ROOT_WIDTH,
      ROOT_HEIGHT,
      CARD_LABEL,
      CARD_PROPERTY,
      SIMILAR_CARD_FILL,
    ]);
  });

  it('removes one semantic group from every logical layer', () => {
    expect(
      removeInstancePropertyOverrideGroup(
        [...OVERRIDES, ROOT_PROPERTY],
        propertyOverrideGroup(CARD_PROPERTY.property),
      ),
    ).toEqual([
      ROOT_NAME,
      ROOT_WIDTH,
      ROOT_HEIGHT,
      CARD_FILL,
      CARD_LABEL,
      SIMILAR_CARD_FILL,
    ]);
  });

  it('uses collision-safe keys for group equality', () => {
    expect(
      instanceOverrideGroupKey({
        kind: 'component-property',
        definitionId: 'a:b',
      }),
    ).not.toBe(
      instanceOverrideGroupKey({
        kind: 'component-property',
        definitionId: 'a',
      }),
    );
  });

  it('keeps root placement metadata concrete while storing inherited behavior', () => {
    expect(isInstanceRootOverrideProperty(ROOT_WIDTH.property)).toBe(true);
    expect(isInstanceRootOverrideProperty(ROOT_NAME.property)).toBe(true);
    expect(
      isInstanceRootOverrideProperty({
        kind: 'component-field',
        component: 'transform',
        path: ['x'],
      }),
    ).toBe(false);
    expect(
      isInstanceRootOverrideProperty({
        kind: 'component-field',
        component: 'layoutChild',
        path: ['participation'],
      }),
    ).toBe(false);
    expect(
      isInstanceRootOverrideProperty({
        kind: 'component-field',
        component: 'instance',
        path: ['variantId'],
      }),
    ).toBe(false);
  });
});
