import { describe, expectTypeOf, it } from 'vitest';
import {
  createSetPropertyIntent,
  createSetStructureIntent,
  type SetPropertyIntent,
  type SetStructureIntent,
  type StructurePropertyTarget,
} from '../../src/operations/editIntents';

describe('semantic edit intent types', () => {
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
