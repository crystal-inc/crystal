import { createTestNode as createNode } from "@repo/engine/testing";
import type { SceneGraph } from "@repo/engine/scene";
import {
  encodeNativeSceneSnapshot,
  nativeSceneSnapshotIdentityValue,
} from "@repo/engine/serialization";
import { hashCanonicalJsonValue } from "@repo/shared";
import { describe, expect, it } from "vitest";
import { WorkspaceTesting } from "../../../src/testing";
import { assertPatchPreconditions } from "../../../src/operations/candidate/patchPreconditions";
import { CandidateAuthorityError } from "../../../src/operations/candidate/candidateAuthority";
import { snapshotCandidateSourceMap } from "../../../src/operations/candidate/candidateSourceMap";

function sourceMap(
  entries: readonly (readonly [string, readonly string[]])[] = [],
) {
  return snapshotCandidateSourceMap(new Map(entries));
}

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
  const identity = nativeSceneSnapshotIdentityValue(
    encodeNativeSceneSnapshot(graph, graph.getRootIds()),
  ) as { readonly nodes: readonly { readonly id: string }[] };
  const node = identity.nodes.find((entry) => entry.id === nodeId);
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
          sourceMap(),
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
          sourceMap(),
        );

      expect(run).toThrow(CandidateAuthorityError);
      expect(run).toThrow(
        new RegExp(
          `node "${childId}" has changed since the patch was authored`,
        ),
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
          [
            {
              kind: "node-hash",
              nodeId: "ghost",
              expectedHash: "sha256:whatever",
            },
          ],
          sourceMap(),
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
          sourceMap(),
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
          sourceMap(),
        );

      expect(run).toThrow(CandidateAuthorityError);
      expect(run).toThrow(/is no longer parented to "elsewhere"/);

      // A parent precondition on a node that is gone reports absence rather
      // than dereferencing the missing node.
      expect(() =>
        assertPatchPreconditions(
          graph,
          [{ kind: "parent", nodeId: "ghost", expectedParentId: "elsewhere" }],
          sourceMap(),
        ),
      ).toThrow(/Precondition node "ghost" does not exist in the frozen scene/);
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
          sourceMap([["src-1", [childId]]]),
        ),
      ).not.toThrow();
    } finally {
      await workspace.destroy();
    }
  });

  it("fails on a source-map mismatch regardless of ordering", async () => {
    const { workspace, graph, parentId, childId } =
      await graphWithParentAndChild();
    const check =
      (actual: readonly string[], expected: readonly string[]) => () =>
        assertPatchPreconditions(
          graph,
          [
            {
              kind: "source-map",
              sourceNodeId: "src-1",
              expectedNativeNodeIds: expected,
            },
          ],
          sourceMap([["src-1", actual]]),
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

      // A duplicate on the EXPECTED side must not stand in for a missing
      // member. `expectedNativeNodeIds` is untrusted candidate input and is not
      // de-duplicated upstream, so without the `expected` guard this authoring
      // of ["child","child"] would satisfy the {child, parent} mapping.
      expect(check([childId, parentId], [childId, childId])).toThrow(
        CandidateAuthorityError,
      );
    } finally {
      await workspace.destroy();
    }
  });

  it("ignores gradient stop ids, which are not part of snapshot identity", async () => {
    const { workspace, graph, childId } = await graphWithParentAndChild();
    try {
      const gradient = (stopIds: readonly [string, string]) => ({
        paint: {
          type: "linear-gradient" as const,
          angle: 0,
          stops: [
            {
              id: stopIds[0],
              position: 0,
              color: { r: 0, g: 0, b: 0, a: 1 },
            },
            {
              id: stopIds[1],
              position: 1,
              color: { r: 1, g: 1, b: 1, a: 1 },
            },
          ],
        },
        opacity: 1,
        visible: true,
      });

      graph.replaceCollectionItems(childId, "fills", [gradient(["s1", "s2"])]);
      const before = nodeHash(graph, childId);

      // Re-mint the stop ids only — the gradient is visually identical, so the
      // precondition must still hold. Hashing the raw snapshot node instead of
      // the identity projection would spuriously refuse the patch here.
      graph.replaceCollectionItems(childId, "fills", [
        gradient(["fresh-1", "fresh-2"]),
      ]);

      expect(nodeHash(graph, childId)).toBe(before);
      expect(() =>
        assertPatchPreconditions(
          graph,
          [{ kind: "node-hash", nodeId: childId, expectedHash: before }],
          sourceMap(),
        ),
      ).not.toThrow();
    } finally {
      await workspace.destroy();
    }
  });

  it("reports a scene it cannot encode as a typed authority failure", async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: `precondition-${crypto.randomUUID()}`,
    });
    try {
      const graph = workspace.getPages()[0]!.sceneGraph;
      // One past NATIVE_SCENE_SNAPSHOT_LIMITS.maxRoots (256). Encoding throws a
      // plain Error; the caller must see CandidateAuthorityError instead.
      let firstId = "";
      for (let i = 0; i < 257; i += 1) {
        const node = createNode("rect");
        graph.addNode(node, null);
        if (i === 0) firstId = node.id;
      }

      const run = () =>
        assertPatchPreconditions(
          graph,
          [
            {
              kind: "node-hash",
              nodeId: firstId,
              expectedHash: "sha256:whatever",
            },
          ],
          sourceMap(),
        );

      expect(run).toThrow(CandidateAuthorityError);
      expect(run).toThrow(/the frozen scene could not be encoded/);
      expect(run).toThrow(/Too many snapshot roots/);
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
          sourceMap(),
        );

      expect(run).toThrow(CandidateAuthorityError);
      expect(run).toThrow(/absent/);
      expect(run).toThrow(/the parent source map has no entry for/);
    } finally {
      await workspace.destroy();
    }
  });
});
