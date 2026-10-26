import { describe, expectTypeOf, it } from 'vitest';
import type { Paint } from '@repo/paint';
import type { NodeComponents } from '../../src/nodes/types';
import type {
  PropertyTarget,
  PropertyValue,
} from '../../src/nodes/propertySchema/types';
import { NODE_PROPERTY_SCHEMA } from '../../src/nodes/propertySchema/schema';
import { COMPONENT_CONFIG } from '../../src/nodes/typeConfig/componentRegistry';
import type { ComponentConfig } from '../../src/nodes';
import {
  createSetPropertyIntent,
  type SetPropertyIntent,
} from '../../src/operations/editIntents';
import type { TextField } from '../../src/tokens/binding/textFields';
import type { TextFieldValues } from '../../src/nodes/propertySchema/types';

type ComponentConfigKey<Config> =
  Config extends ComponentConfig<infer Key> ? Key : never;

describe('canonical property targets', () => {
  it('selects the exact value type addressed by a typed component path', () => {
    const _width = {
      kind: 'component-field',
      component: 'transform',
      path: ['width'],
    } as const satisfies PropertyTarget;
    const _clipContent = {
      kind: 'component-field',
      component: 'children',
      path: ['clipContent'],
    } as const satisfies PropertyTarget;
    const _componentProperty = {
      kind: 'component-field',
      component: 'componentProperties',
      path: ['values', 'property-definition-id'],
    } as const satisfies PropertyTarget;

    expectTypeOf<PropertyValue<typeof _width>>().toEqualTypeOf<number>();
    expectTypeOf<PropertyValue<typeof _clipContent>>().toEqualTypeOf<
      boolean | undefined
    >();
    expectTypeOf<PropertyValue<typeof _componentProperty>>().toEqualTypeOf<
      string | boolean
    >();
  });

  it('selects exact stable-collection and semantic text values', () => {
    const _fillPaint = {
      kind: 'collection-item-field',
      component: 'fills',
      itemId: 'fill-1',
      field: 'paint',
    } as const satisfies PropertyTarget;
    const _textContent = {
      kind: 'text-field',
      field: 'content',
    } as const satisfies PropertyTarget;

    expectTypeOf<PropertyValue<typeof _fillPaint>>().toEqualTypeOf<Paint>();
    expectTypeOf<PropertyValue<typeof _textContent>>().toEqualTypeOf<string>();
    expectTypeOf<TextField>().toEqualTypeOf<
      Exclude<keyof TextFieldValues, 'textAlign' | 'listStyle' | 'fills'>
    >();
  });

  it('requires every NodeComponents bag to be classified', () => {
    expectTypeOf<keyof typeof NODE_PROPERTY_SCHEMA>().toEqualTypeOf<
      keyof NodeComponents
    >();
  });

  it('keeps each static component config keyed to its exact component bag', () => {
    expectTypeOf<
      ComponentConfigKey<(typeof COMPONENT_CONFIG)['fills']>
    >().toEqualTypeOf<'fills'>();
    expectTypeOf<
      ComponentConfigKey<(typeof COMPONENT_CONFIG)['instance']>
    >().toEqualTypeOf<'instance'>();
  });

  it('rejects invalid component paths and collection fields', () => {
    const invalidPath: PropertyTarget = {
      kind: 'component-field',
      component: 'transform',
      // @ts-expect-error transform has no arbitrary field
      path: ['banana'],
    };
    const invalidCollectionField: PropertyTarget = {
      kind: 'collection-item-field',
      component: 'fills',
      itemId: 'fill-1',
      // @ts-expect-error fills have no arbitrary item field
      field: 'banana',
    };

    expectTypeOf(invalidPath).toEqualTypeOf<PropertyTarget>();
    expectTypeOf(invalidCollectionField).toEqualTypeOf<PropertyTarget>();
  });

  it('couples semantic edit intent values to their addressed property', () => {
    const property = {
      kind: 'component-field',
      component: 'transform',
      path: ['width'],
    } as const;
    const intent: SetPropertyIntent<typeof property> = {
      kind: 'set-property',
      target: { kind: 'node', nodeId: 'rect-1' },
      property,
      value: 240,
    };
    const invalidIntent: SetPropertyIntent<typeof property> = {
      kind: 'set-property',
      target: { kind: 'node', nodeId: 'rect-1' },
      property,
      // @ts-expect-error transform.width requires a number
      value: '240',
    };

    expectTypeOf(intent.value).toEqualTypeOf<number>();
    expectTypeOf(invalidIntent).toEqualTypeOf<
      SetPropertyIntent<typeof property>
    >();
  });

  it('constructs an intent while preserving property and value correlation', () => {
    const intent = createSetPropertyIntent(
      { kind: 'node', nodeId: 'rect-1' },
      {
        kind: 'component-field',
        component: 'appearance',
        path: ['opacity'],
      },
      0.5,
    );

    expectTypeOf(intent.value).toEqualTypeOf<number>();
    createSetPropertyIntent(
      { kind: 'node', nodeId: 'rect-1' },
      {
        kind: 'component-field',
        component: 'appearance',
        path: ['opacity'],
      },
      // @ts-expect-error appearance.opacity requires a number
      '0.5',
    );
  });
});
