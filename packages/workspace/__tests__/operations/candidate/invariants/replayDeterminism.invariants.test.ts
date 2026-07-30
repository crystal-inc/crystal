import { it } from "@fast-check/vitest";
import { describe, expect } from "vitest";
import {
  candidateBatchArbitrary,
  replayOnceDetailed,
} from "./_replayArbitraries";

describe("candidate replay determinism", () => {
  it.prop([candidateBatchArbitrary()], { numRuns: 40 })(
    "produces the same snapshot hash for two independent replays of one batch",
    async (operations) => {
      // §10.7:2002-2004 — the server replays the cumulative artifact from the
      // frozen source and REQUIRES hash equality with the claimed snapshot. If
      // this property does not hold, that requirement is unsatisfiable and the
      // §28 trust plane is a claim rather than a check.
      //
      // The two replays run INTERLEAVED, which is the stronger probe: shared
      // mutable module state would corrupt two sequential replays identically
      // and yield two equal-but-wrong hashes, while concurrent execution
      // exposes it. Each opens its workspace under a fresh random id, so a
      // digest carrying any part of workspace identity diverges here too.
      const [first, second] = await Promise.all([
        replayOnceDetailed(operations),
        replayOnceDetailed(operations),
      ]);

      const declared = operations.flatMap((operation) =>
        operation.kind === "insertNode" ? [operation.node] : [],
      );

      // Non-vacuity, part 1 — identity. Two replays of a batch that
      // materialized NOTHING would agree trivially, so the snapshot is pinned
      // to the batch's own declared ids. Without this the property survives an
      // executor that silently drops every operation.
      expect([...first.nodeIds].sort()).toEqual(
        declared.map(({ id }) => id).sort(),
      );

      // Non-vacuity, part 2 — hierarchy. `parentId` is this arbitrary's only
      // structural variance, and the id SET is blind to it: an executor that
      // ignored `parentId` and inserted everything flat at the root would keep
      // the same ids and still have both replays agree. Pinning roots to the
      // batch's own parentless nodes is what refuses that.
      expect(first.rootIds).toEqual(
        declared
          .filter(({ parentId }) => parentId === null)
          .map(({ id }) => id),
      );

      // Ids and roots are asserted between the replays as well as against the
      // batch, so a counterexample names the entropy source instead of only
      // reporting two unequal digests.
      expect(first.nodeIds).toEqual(second.nodeIds);
      expect(first.rootIds).toEqual(second.rootIds);
      expect(first.hash).toBe(second.hash);
      expect(first.hash).toMatch(/^sha256:/);
    },
  );
});
