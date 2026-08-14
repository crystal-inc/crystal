import { describe, expect, it } from "vitest";
import { WorkspaceTesting } from "../../../src/testing";
import { applyCandidateOperations } from "../../../src/operations/candidate/applyCandidateOperations";
import { candidateNode, EMPTY_CONTEXT } from "./_fixtures";

/**
 * Per-item body parsing is expensive: an `applyTextMark` entry alone
 * materializes a throwaway `Y.Doc` plus a ProseMirror round-trip, and a node
 * or collection entry runs a full snapshot parse. A batch whose FIRST entry is
 * already structurally impossible must be rejected on the cheap pass, before
 * any of that work is paid for the remaining entries.
 */
describe("candidate validation order", () => {
  const textMark = (nodeId: string) => ({
    kind: "applyTextMark",
    nodeId,
    range: { paragraphId: "p-1", from: 0, to: 0 },
    mark: { type: "fontFamily", value: "A", variableRef: null },
  });

  it("rejects an undeclared mutation target before parsing any operation body", async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: "candidate-order-cheap-first",
    });
    const page = workspace.getPages()[0]!;

    // Entry 0 targets a node no earlier entry declares — a cheap structural
    // rejection. The LAST entry is only rejectable by the expensive body parse
    // (`nodeId` must be a non-empty string). Whichever diagnostic comes back
    // tells us which pass ran first, deterministically.
    const operations: unknown[] = Array.from({ length: 10_000 }, () =>
      textMark("x"),
    );
    operations[9_999] = { ...textMark(""), nodeId: 42 };

    const startedAt = Date.now();
    const result = await applyCandidateOperations({
      workspace,
      page,
      resources: EMPTY_CONTEXT,
      operations,
    });
    const elapsedMs = Date.now() - startedAt;

    expect(result).toMatchObject({
      ok: false,
      // `authority-violation`, not `invalid-reference`: `assertAuthority` runs
      // first by design and subsumes the undeclared-target rule — under
      // `candidate-create` a batch may only touch ids it created itself, so an
      // undeclared target is definitionally a permission failure. Do not
      // "restore" the older code; that would put the permission gate behind a
      // well-formedness check.
      diagnostics: [{ code: "authority-violation", operationIndex: 0 }],
    });
    // Secondary signal: paying the per-item body cost for 10k text marks is
    // seconds of synchronous work, twice (`validateBatch` also re-runs inside
    // the commit). The cheap pass makes this rejection effectively free.
    expect(elapsedMs).toBeLessThan(1_500);
    await workspace.destroy();
  });

  it("still reports a body parse failure when the batch is structurally sound", async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: "candidate-order-body-still-runs",
    });
    const page = workspace.getPages()[0]!;

    const result = await applyCandidateOperations({
      workspace,
      page,
      resources: EMPTY_CONTEXT,
      operations: [
        { kind: "insertNode", node: candidateNode("t1", "text") },
        { ...textMark("t1"), mark: { type: "fontSize", value: "big" } },
      ],
    });

    expect(result.ok).toBe(false);
    expect(result.diagnostics[0]!.message).toMatch(/operations\[1\]/);
    await workspace.destroy();
  });
});
