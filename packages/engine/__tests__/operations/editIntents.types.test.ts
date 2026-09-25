import { describe, expectTypeOf, it } from 'vitest';
import {
  createSetPropertyIntent,
  createSetStructureIntent,
  createSwitchComponentIntent,
  type LayoutEditIntent,
  type SetPropertyTarget,
  type SetPropertyIntent,
  type SetStructureIntent,
  type StructurePropertyTarget,
} from '../../src/operations/editIntents';

describe('semantic edit intent types', () => {
  it('limits specialized layout projections to layout properties and bindings', () => {
    const layoutIntent: LayoutEditIntent = createSetPropertyIntent(
      { kind: 'node', nodeId: 'frame-1' },
      {
        kind: 'component-field',
        component: 'children',
        path: ['flexLayout'],
      },
      {
        mode: 'flex',
        direction: 'horizontal',
        sizing: { horizontal: 'fixed', vertical: 'fixed' },
        alignment: { horizontal: 'start', vertical: 'start' },
        distribution: { mode: 'packed', gap: 20 },
        wrap: false,
        counterAxis: { mode: 'auto' },
        stacking: 'last-on-top',
        padding: { top: 0, right: 0, bottom: 0, left: 0 },
        strokesIncludedInLayout: true,
      },
    );
    const _appearanceIntent = createSetPropertyIntent(
      { kind: 'node', nodeId: 'frame-1' },
      {
        kind: 'component-field',
        component: 'appearance',
        path: ['opacity'],
      },
      0.5,
    );

    expectTypeOf(layoutIntent).toMatchTypeOf<LayoutEditIntent>();
    // @ts-expect-error Layout projections cannot accept unrelated properties.
    expectTypeOf<LayoutEditIntent>().toEqualTypeOf<typeof _appearanceIntent>();
  });

  it('keeps authored structure out of ordinary property intents', () => {
    const subPaths = {
      kind: 'component-field',
      component: 'path',
      path: ['subPaths'],
    } as const satisfies StructurePropertyTarget;

    const intent = createSetStructureIntent(
      { kind: 'node', nodeId: 'path-1' },
      subPaths,
      [],
    );

    expectTypeOf(intent).toEqualTypeOf<SetStructureIntent<typeof subPaths>>();

    // @ts-expect-error Authored path geometry requires a structure intent.
    createSetPropertyIntent({ kind: 'node', nodeId: 'path-1' }, subPaths, []);

    // @ts-expect-error Structural targets cannot parameterize property intents.
    type _InvalidPropertyIntent = SetPropertyIntent<typeof subPaths>;
  });

  it('rejects schema-internal and container-only property targets', () => {
    const node = { kind: 'node', nodeId: 'node-1' } as const;

    createSetPropertyIntent(
      node,
      {
        kind: 'component-field',
        // @ts-expect-error Component-set identity is internal, not user-settable.
        component: 'componentSet',
        // @ts-expect-error Internal component-set fields have no settable path.
        path: ['defaultVariantId'],
      },
      'variant-2',
    );
    createSetPropertyIntent(
      node,
      {
        kind: 'collection-item-field',
        component: 'fills',
        itemId: 'fill-1',
        // @ts-expect-error Stable collection identity is internal.
        field: 'referenceId',
      },
      'replacement-id',
    );
    createSetPropertyIntent(
      node,
      {
        kind: 'component-field',
        component: 'componentProperties',
        // @ts-expect-error Dynamic records are set through one exact record key.
        path: ['values'],
      },
      {},
    );

    const _textDocumentTarget: SetPropertyTarget = {
      kind: 'component-field',
      component: 'text',
      // @ts-expect-error Rich-text documents use semantic text-field intents.
      path: ['doc'],
    };
    const _componentSetIdentity: SetPropertyTarget = {
      kind: 'component-field',
      // @ts-expect-error Component identity requires an atomic swap intent.
      component: 'instance',
      // @ts-expect-error Component identity has no ordinary settable path.
      path: ['componentSetId'],
    };
    const _variantIdentity: SetPropertyTarget = {
      kind: 'component-field',
      // @ts-expect-error Variant identity requires semantic switch behavior.
      component: 'instance',
      // @ts-expect-error Variant identity has no ordinary settable path.
      path: ['variantId'],
    };
  });

  it('requires an exact page-qualified component variant address for source swaps', () => {
    const target = { kind: 'node', nodeId: 'instance-1' } as const;
    createSwitchComponentIntent(target, {
      pageId: 'library-page',
      componentSetId: 'button-set',
      variantId: 'button-primary',
    });

    const incompleteSource = {
      componentSetId: 'button-set',
      variantId: 'button-primary',
    };
    // @ts-expect-error Cross-page component choices cannot drop their page.
    createSwitchComponentIntent(target, incompleteSource);
  });
});
