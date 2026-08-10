import { describe, expectTypeOf, it } from 'vitest';
import type { CollectionItem, CollectionKey } from '@repo/engine/scene';
import type {
  InsertCollectionItemInput,
  RemoveCollectionItemInput,
  ReplaceCollectionItemsInput,
  UpdateCollectionItemInput,
} from '../../src/operations/types';

type ReplaceFor<K extends CollectionKey> = Extract<
  ReplaceCollectionItemsInput,
  { collection: K }
>;

describe('collection operation types', () => {
  it('uses the Engine collection-key domain for operation inputs', () => {
    expectTypeOf<
      InsertCollectionItemInput['collection']
    >().toEqualTypeOf<CollectionKey>();
    expectTypeOf<
      UpdateCollectionItemInput['collection']
    >().toEqualTypeOf<CollectionKey>();
    expectTypeOf<
      RemoveCollectionItemInput['collection']
    >().toEqualTypeOf<CollectionKey>();
  });

  it('correlates replacement items with their collection', () => {
    expectTypeOf<ReplaceFor<'fills'>['items']>().toEqualTypeOf<
      readonly CollectionItem<'fills'>[]
    >();
    expectTypeOf<ReplaceFor<'strokes'>['items']>().toEqualTypeOf<
      readonly CollectionItem<'strokes'>[]
    >();
    expectTypeOf<ReplaceFor<'effects'>['items']>().toEqualTypeOf<
      readonly CollectionItem<'effects'>[]
    >();
  });
});
