import { type BaseNode } from "@repo/engine/nodes";
import { createTestNode as createNode } from "@repo/engine/testing";
import { describe, expect, it } from "vitest";
import { WorkspaceTesting } from "../../../src/testing";
import type { WorkspacePage } from "../../../src/doc/WorkspacePage";
import { applyCandidateOperations } from "../../../src/operations/candidate/applyCandidateOperations";
import {
  hashCandidateSourceMapProjection,
  snapshotCandidateSourceMap,
} from "../../../src/operations/candidate/candidateSourceMap";
import { candidateNode, EMPTY_CONTEXT } from "./_fixtures";

const EMPTY_SOURCE_MAP_HASH = hashCandidateSourceMapProjection(
  snapshotCandidateSourceMap(new Map()),
);

/**
 * Seed a node the batch did NOT declare and the frozen snapshot does NOT list.
 * It stands in for a node the PARENT CANDIDATE created — exactly what
 * `mutableBaseNodeIds` may legally name, and the first kind of parent whose
 * real components live in the graph rather than in the batch.
 */
function seedBaseNode(
  page: WorkspacePage,
  id: string,
  mutate?: (node: BaseNode) => void,
): void {
  const node = createNode("frame");
  node.id = id;
  mutate?.(node);
  page.sceneGraph.addNode(node, null);
}

function patchAuthority(mutableBaseNodeIds: readonly string[]) {
  return {
    mode: "candidate-patch",
    parentSourceMapHash: EMPTY_SOURCE_MAP_HASH,
    mutableBaseNodeIds: [...mutableBaseNodeIds],
    protectedProjectNodeIds: [],
    preconditions: [],
  };
}

describe("candidate-patch placement", () => {
  it("refuses a child under a pre-existing read-only instance", async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: `patch-placement-instance-${crypto.randomUUID()}`,
    });
    try {
      const page = workspace.getPages()[0]!;
      // The `instance` component is what makes the node read-only
      // (`COMPONENT_CONFIG.instance.acceptsChildren === 'none'`), so a child
      // under it must be refused even though authority permits touching it.
      seedBaseNode(page, "base-instance", (node) => {
        node.components.instance = {
          componentSetId: "some-set",
          variantId: "some-variant",
        };
      });

      const result = await applyCandidateOperations({
        workspace,
        page,
        resources: EMPTY_CONTEXT,
        authority: patchAuthority(["base-instance"]),
        operations: [
          {
            kind: "insertNode",
            node: candidateNode("child", "rect", "base-instance"),
          },
        ],
      });

      expect(result).toMatchObject({
        ok: false,
        diagnostics: [{ code: "incompatible-target", operationIndex: 0 }],
      });
      expect(result.diagnostics[0]!.message).toBe(
        'Node "child" (rect) may not be placed under "base-instance" (frame)',
      );
      // The refusal has to be a refusal to WRITE, not just a falsy return: the
      // child must be absent from the committed graph and from its would-be
      // parent's child list.
      expect(page.sceneGraph.getNode("child")).toBeUndefined();
      expect(page.sceneGraph.getChildIds("base-instance")).toEqual([]);
    } finally {
      await workspace.destroy();
    }
  });

  it("refuses a section under a pre-existing frame", async () => {
    // The type-static layer of `canAcceptChild` (`section.allowedParentTypes`),
    // read off the pre-existing parent's real type rather than a batch entry.
    const workspace = await WorkspaceTesting.open({
      workspaceId: `patch-placement-section-${crypto.randomUUID()}`,
    });
    try {
      const page = workspace.getPages()[0]!;
      seedBaseNode(page, "base-frame");

      const result = await applyCandidateOperations({
        workspace,
        page,
        resources: EMPTY_CONTEXT,
        authority: patchAuthority(["base-frame"]),
        operations: [
          {
            kind: "insertNode",
            node: candidateNode("child", "section", "base-frame"),
          },
        ],
      });

      expect(result).toMatchObject({
        ok: false,
        diagnostics: [{ code: "incompatible-target", operationIndex: 0 }],
      });
      expect(result.diagnostics[0]!.message).toBe(
        'Node "child" (section) may not be placed under "base-frame" (frame)',
      );
      expect(page.sceneGraph.getNode("child")).toBeUndefined();
      expect(page.sceneGraph.getChildIds("base-frame")).toEqual([]);
    } finally {
      await workspace.destroy();
    }
  });

  it("allows a child under a pre-existing plain frame", async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: `patch-placement-ok-${crypto.randomUUID()}`,
    });
    try {
      const page = workspace.getPages()[0]!;
      seedBaseNode(page, "base-frame");

      const result = await applyCandidateOperations({
        workspace,
        page,
        resources: EMPTY_CONTEXT,
        authority: patchAuthority(["base-frame"]),
        operations: [
          {
            kind: "insertNode",
            node: candidateNode("child", "rect", "base-frame"),
          },
        ],
      });

      expect(result.ok).toBe(true);
      expect(result.diagnostics).toEqual([]);
      expect(page.sceneGraph.getNode("child")?.parentId).toBe("base-frame");
      expect(page.sceneGraph.getChildIds("base-frame")).toEqual(["child"]);
    } finally {
      await workspace.destroy();
    }
  });

  it("resolves a nested insert whose ancestor chain leaves the batch", async () => {
    // Exercises the ancestor walk across the batch/graph seam: `mid`'s parent is
    // the pre-existing `base-frame`, so validating `leaf` starts the chain in
    // the batch (`mid` is batch-declared) and must continue into
    // `graph.getAncestors` to see `base-frame` and `outer` above it.
    //
    // Honest scope: this asserts the traversal RUNS and the batch commits, not
    // that a truncated chain is refused. It kills no mutant of the chaining —
    // `instance.validate` is the only validator that reads the chain, and no
    // `insertNode` payload can reach it (see the note on `requireLegalPlacement`).
    const workspace = await WorkspaceTesting.open({
      workspaceId: `patch-placement-nested-${crypto.randomUUID()}`,
    });
    try {
      const page = workspace.getPages()[0]!;
      seedBaseNode(page, "outer");
      const inner = createNode("frame");
      inner.id = "base-frame";
      page.sceneGraph.addNode(inner, "outer");

      const result = await applyCandidateOperations({
        workspace,
        page,
        resources: EMPTY_CONTEXT,
        authority: patchAuthority(["base-frame"]),
        operations: [
          {
            kind: "insertNode",
            node: candidateNode("mid", "frame", "base-frame"),
          },
          { kind: "insertNode", node: candidateNode("leaf", "rect", "mid") },
        ],
      });

      expect(result.ok).toBe(true);
      expect(page.sceneGraph.getNode("leaf")?.parentId).toBe("mid");
      expect(page.sceneGraph.getAncestors("leaf").map(({ id }) => id)).toEqual([
        "mid",
        "base-frame",
        "outer",
      ]);
    } finally {
      await workspace.destroy();
    }
  });

  it("still refuses a pre-existing parent under candidate-create", async () => {
    // Non-widening guard. Resolving a parent from the graph must stay a
    // RESOLUTION step, never a grant: a create batch has an empty mutable
    // region, so the same insert is an authority violation and nothing is
    // written. If this ever reports `invalid-reference` instead, the authority
    // gate stopped covering the parent slot and the graph fallback became the
    // batch's own way in.
    const workspace = await WorkspaceTesting.open({
      workspaceId: `patch-placement-create-${crypto.randomUUID()}`,
    });
    try {
      const page = workspace.getPages()[0]!;
      seedBaseNode(page, "base-frame");

      const result = await applyCandidateOperations({
        workspace,
        page,
        resources: EMPTY_CONTEXT,
        authority: { mode: "candidate-create" },
        operations: [
          {
            kind: "insertNode",
            node: candidateNode("child", "rect", "base-frame"),
          },
        ],
      });

      expect(result).toMatchObject({
        ok: false,
        diagnostics: [{ code: "authority-violation", operationIndex: 0 }],
      });
      expect(result.diagnostics[0]!.message).toContain(
        'Operation parent "base-frame" was not created by this batch and is not authorized under candidate-create',
      );
      expect(page.sceneGraph.getNode("child")).toBeUndefined();
    } finally {
      await workspace.destroy();
    }
  });
});
