import { it } from "@fast-check/vitest";
import { describe, expect } from "vitest";
import {
  candidateBatchArbitrary,
  replayOnce,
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
      const [first, second] = await Promise.all([
        replayOnceDetailed(operations),
        replayOnceDetailed(operations),
      ]);

      // Non-vacuity: two replays of a batch that materialized NOTHING would
      // agree trivially, so the snapshot is first pinned to the batch's own
      // declared ids. Without this the property survives an executor that
      // silently drops every operation.
      expect([...first.nodeIds].sort()).toEqual(
        operations
          .map((operation) =>
            operation.kind === "insertNode" ? operation.node.id : "",
          )
          .sort(),
      );

      // Ids and roots are asserted alongside the hash so a counterexample names
      // the entropy source instead of only reporting two unequal digests.
      expect(first.nodeIds).toEqual(second.nodeIds);
      expect(first.rootIds).toEqual(second.rootIds);
      expect(first.hash).toBe(second.hash);
    },
  );

  it.prop([candidateBatchArbitrary()], { numRuns: 20 })(
    "produces a hash that does not depend on workspace identity",
    async (operations) => {
      // Sequential, and each replay opens a workspace under a fresh random id:
      // if the digest carried any part of the workspace's own identity, or any
      // per-open allocation counter, these two would diverge.
      const first = await replayOnce(operations);
      const second = await replayOnce(operations);
      expect(first).toBe(second);
      expect(first).toMatch(/^sha256:/);
    },
  );
});
