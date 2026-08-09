import { describe, expectTypeOf, it } from "vitest";
import type { CollectionItem, CollectionKey } from "@repo/engine/scene";
import type {
  CandidateCollectionItem,
  CandidateCollectionItemPatch,
} from "../../src/operations/candidate/candidateOperation";
import type {
  InsertCollectionItemInput,
  RemoveCollectionItemInput,
  ReplaceCollectionItemsInput,
  UpdateCollectionItemInput,
} from "../../src/operations/types";

type ReplaceFor<K extends CollectionKey> = Extract<
  ReplaceCollectionItemsInput,
  { collection: K }
>;
type CandidateItemFor<K extends CollectionKey> = Extract<
  CandidateCollectionItem,
  { collection: K }
>;
type CandidatePatchFor<K extends CollectionKey> = Extract<
  CandidateCollectionItemPatch,
  { collection: K }
>;

describe("collection type correlation", () => {
  it("uses the Engine collection-key domain for operation inputs", () => {
    expectTypeOf<
      InsertCollectionItemInput["collection"]
    >().toEqualTypeOf<CollectionKey>();
    expectTypeOf<
      UpdateCollectionItemInput["collection"]
    >().toEqualTypeOf<CollectionKey>();
    expectTypeOf<
      RemoveCollectionItemInput["collection"]
    >().toEqualTypeOf<CollectionKey>();
  });

  it("correlates replacement items with their collection", () => {
    expectTypeOf<ReplaceFor<"fills">["items"]>().toEqualTypeOf<
      readonly CollectionItem<"fills">[]
    >();
    expectTypeOf<ReplaceFor<"strokes">["items"]>().toEqualTypeOf<
      readonly CollectionItem<"strokes">[]
    >();
    expectTypeOf<ReplaceFor<"effects">["items"]>().toEqualTypeOf<
      readonly CollectionItem<"effects">[]
    >();
  });

  it("correlates candidate item values with their collection", () => {
    expectTypeOf<CandidateItemFor<"fills">["value"]>().toEqualTypeOf<
      CollectionItem<"fills">
    >();
    expectTypeOf<CandidateItemFor<"strokes">["value"]>().toEqualTypeOf<
      CollectionItem<"strokes">
    >();
    expectTypeOf<CandidateItemFor<"effects">["value"]>().toEqualTypeOf<
      CollectionItem<"effects">
    >();
    expectTypeOf<CandidatePatchFor<"fills">["value"]>().toEqualTypeOf<
      CollectionItem<"fills">
    >();
    expectTypeOf<CandidatePatchFor<"strokes">["value"]>().toEqualTypeOf<
      CollectionItem<"strokes">
    >();
    expectTypeOf<CandidatePatchFor<"effects">["value"]>().toEqualTypeOf<
      CollectionItem<"effects">
    >();
  });
});
