import { createNode } from "@repo/engine/nodes";
import type { SceneGraph } from "@repo/engine/scene";
import { encodeNativeSceneSnapshot } from "@repo/engine/serialization";
import { hashCanonicalJsonValue } from "@repo/shared";
import { describe, expect, it } from "vitest";
import { WorkspaceTesting } from "../../../src/testing";
import { assertPatchPreconditions } from "../../../src/operations/candidate/patchPreconditions";
import { CandidateAuthorityError } from "../../../src/operations/candidate/candidateAuthority";

async function graphWithParentAndChild() {
  const workspace = await WorkspaceTesting.open({
    workspaceId: `precondition-${crypto.randomUUID()}`,
  });
  const page = workspace.getPages()[0]!;
  const graph = page.sceneGraph;

  const parent = createNode("frame");
  graph.addNode(parent, null);
  const child = createNode("rect");
  graph.addNode(child, parent.id);

  return { workspace, graph, parentId: parent.id, childId: child.id };
}

function nodeHash(graph: SceneGraph, nodeId: string): string {
  const snapshot = encodeNativeSceneSnapshot(graph, graph.getRootIds());
  const node = snapshot.nodes.find((entry) => entry.id === nodeId);
  return hashCanonicalJsonValue(node);
}

describe("assertPatchPreconditions", () => {
  it("passes when a node hash matches", async () => {
    const { workspace, graph, childId } = await graphWithParentAndChild();
    try {
      expect(() =>
        assertPatchPreconditions(
          graph,
          [
            {
              kind: "node-hash",
              nodeId: childId,
              expectedHash: nodeHash(graph, childId),
            },
          ],
          new Map(),
        ),
      ).not.toThrow();
    } finally {
      await workspace.destroy();
    }
  });

  it("fails when a node hash has drifted", async () => {
    const { workspace, graph, childId } = await graphWithParentAndChild();
    try {
      const stale = nodeHash(graph, childId);
      graph.updateComponent(childId, "transform", { x: 99 });

      const run = () =>
        assertPatchPreconditions(
          graph,
          [{ kind: "node-hash", nodeId: childId, expectedHash: stale }],
          new Map(),
        );

      expect(run).toThrow(CandidateAuthorityError);
      expect(run).toThrow(
        new RegExp(`node "${childId}" has changed since the patch was authored`),
      );
    } finally {
      await workspace.destroy();
    }
  });

  it("fails when the node named by a hash precondition is absent", async () => {
    const { workspace, graph } = await graphWithParentAndChild();
    try {
      const run = () =>
        assertPatchPreconditions(
          graph,
          [{ kind: "node-hash", nodeId: "ghost", expectedHash: "sha256:whatever" }],
          new Map(),
        );

      expect(run).toThrow(CandidateAuthorityError);
      expect(run).toThrow(/ghost/);
      expect(run).toThrow(/does not exist in the frozen scene/);
    } finally {
      await workspace.destroy();
    }
  });

  it("passes when a parent precondition matches", async () => {
    const { workspace, graph, parentId, childId } =
      await graphWithParentAndChild();
    try {
      expect(() =>
        assertPatchPreconditions(
          graph,
          [{ kind: "parent", nodeId: childId, expectedParentId: parentId }],
          new Map(),
        ),
      ).not.toThrow();
    } finally {
      await workspace.destroy();
    }
  });

  it("fails when a parent precondition names the wrong parent", async () => {
    const { workspace, graph, childId } = await graphWithParentAndChild();
    try {
      const run = () =>
        assertPatchPreconditions(
          graph,
          [{ kind: "parent", nodeId: childId, expectedParentId: "elsewhere" }],
          new Map(),
        );

      expect(run).toThrow(CandidateAuthorityError);
      expect(run).toThrow(/is no longer parented to "elsewhere"/);

      // A parent precondition on a node that is gone reports absence rather
      // than dereferencing the missing node.
      expect(() =>
        assertPatchPreconditions(
          graph,
          [{ kind: "parent", nodeId: "ghost", expectedParentId: "elsewhere" }],
          new Map(),
        ),
      ).toThrow(
        /Precondition node "ghost" does not exist in the frozen scene/,
      );
    } finally {
      await workspace.destroy();
    }
  });

  it("passes when the source map maps a source node to exactly the expected native ids", async () => {
    const { workspace, graph, childId } = await graphWithParentAndChild();
    try {
      expect(() =>
        assertPatchPreconditions(
          graph,
          [
            {
              kind: "source-map",
              sourceNodeId: "src-1",
              expectedNativeNodeIds: [childId],
            },
          ],
          new Map([["src-1", [childId]]]),
        ),
      ).not.toThrow();
    } finally {
      await workspace.destroy();
    }
  });

  it("fails on a source-map mismatch regardless of ordering", async () => {
    const { workspace, graph, parentId, childId } =
      await graphWithParentAndChild();
    const check = (actual: readonly string[], expected: readonly string[]) =>
      () =>
        assertPatchPreconditions(
          graph,
          [
            {
              kind: "source-map",
              sourceNodeId: "src-1",
              expectedNativeNodeIds: expected,
            },
          ],
          new Map([["src-1", actual]]),
        );

    try {
      // Set-exact, order-insensitive: [child, parent] satisfies [parent, child].
      expect(check([childId, parentId], [parentId, childId])).not.toThrow();

      // A missing member is a mismatch.
      const missing = check([childId], [parentId, childId]);
      expect(missing).toThrow(CandidateAuthorityError);
      expect(missing).toThrow(
        /source node "src-1" no longer maps to the expected native nodes/,
      );

      // Same size, no duplicates, different members — pins the membership
      // pass, which neither the length nor the duplicate check would catch.
      expect(check([childId, "stranger"], [parentId, childId])).toThrow(
        CandidateAuthorityError,
      );

      // An EXTRA member is a mismatch too — pins the length check, which the
      // `expected.every(...)` membership pass alone would wave through.
      expect(check([childId, parentId], [childId])).toThrow(
        CandidateAuthorityError,
      );

      // A duplicated actual id is malformed, not a set-equal match — pins the
      // duplicate rejection, which needs duplicates on BOTH sides to discriminate.
      expect(check([childId, childId], [childId, childId])).toThrow(
        CandidateAuthorityError,
      );
    } finally {
      await workspace.destroy();
    }
  });

  it("fails when the source map has no entry for the named source node", async () => {
    const { workspace, graph, childId } = await graphWithParentAndChild();
    try {
      const run = () =>
        assertPatchPreconditions(
          graph,
          [
            {
              kind: "source-map",
              sourceNodeId: "absent",
              expectedNativeNodeIds: [childId],
            },
          ],
          new Map(),
        );

      expect(run).toThrow(CandidateAuthorityError);
      expect(run).toThrow(/absent/);
      expect(run).toThrow(/the parent source map has no entry for/);
    } finally {
      await workspace.destroy();
    }
  });
});
