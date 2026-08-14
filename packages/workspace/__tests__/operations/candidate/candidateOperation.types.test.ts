import { describe, expectTypeOf, it } from 'vitest';
import type { CollectionItem, CollectionKey } from '@repo/engine/scene';
import type {
  CandidateCollectionItem,
  CandidateCollectionItemPatch,
} from '../../../src/operations/candidate/candidateOperation';

type CandidateItemFor<K extends CollectionKey> = Extract<
  CandidateCollectionItem,
  { collection: K }
>;
type CandidatePatchFor<K extends CollectionKey> = Extract<
  CandidateCollectionItemPatch,
  { collection: K }
>;

describe('candidate collection operation types', () => {
  it('correlates candidate item values with their collection', () => {
    expectTypeOf<CandidateItemFor<'fills'>['value']>().toEqualTypeOf<
      CollectionItem<'fills'>
    >();
    expectTypeOf<CandidateItemFor<'strokes'>['value']>().toEqualTypeOf<
      CollectionItem<'strokes'>
    >();
    expectTypeOf<CandidateItemFor<'effects'>['value']>().toEqualTypeOf<
      CollectionItem<'effects'>
    >();
    expectTypeOf<CandidatePatchFor<'fills'>['value']>().toEqualTypeOf<
      CollectionItem<'fills'>
    >();
    expectTypeOf<CandidatePatchFor<'strokes'>['value']>().toEqualTypeOf<
      CollectionItem<'strokes'>
    >();
    expectTypeOf<CandidatePatchFor<'effects'>['value']>().toEqualTypeOf<
      CollectionItem<'effects'>
    >();
  });
});
