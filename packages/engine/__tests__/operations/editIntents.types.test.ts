import { describe, expectTypeOf, it } from 'vitest';
import {
  createSetPropertyIntent,
  createSetStructureIntent,
  type LayoutEditIntent,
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
        path: ['layout', 'gap'],
      },
      20,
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
});
