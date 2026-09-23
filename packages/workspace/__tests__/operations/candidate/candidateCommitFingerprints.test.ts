import { DEFAULT_FLEX_LAYOUT } from "@repo/engine/layout";
import { createTestNode as createNode } from "@repo/engine/testing";
import { hashCanonicalJsonValue } from "@repo/shared";
import { describe, expect, it } from "vitest";
import type { WorkspacePage } from "../../../src/doc/WorkspacePage";
import {
  CandidateCommitContractError,
  createCandidatePlacementAuthorization,
  hashCandidateCommitPlacementState,
  hashCandidateCommitRelevantTarget,
  hashCandidateOperations,
  hashCandidatePlacementBinding,
  hashCandidatePlacementOperations,
  observeCandidateCommitPlacementState,
  observeCandidateCommitRelevantTarget,
  parseCandidatePlacementBinding,
  type CandidateOperation,
  type CandidatePlacementAuthorizationV1,
  type CandidatePlacementBindingV1,
  type CandidatePlacementTargetRequestV1,
  type PlaceCandidateRootOperation,
} from "../../../src/operations/candidate";
import { WorkspaceTesting } from "../../../src/testing";
import { candidateNode } from "./_fixtures";

const SHA_A = `sha256:${"a".repeat(64)}`;
const SHA_B = `sha256:${"b".repeat(64)}`;
const SOURCE_HASH = hashCanonicalJsonValue({ source: "commit-fingerprint" });

type Workspace = Awaited<ReturnType<typeof WorkspaceTesting.open>>;

async function withWorkspace(
  workspaceId: string,
  run: (workspace: Workspace, page: WorkspacePage) => void | Promise<void>,
): Promise<void> {
  const workspace = await WorkspaceTesting.open({ workspaceId });
  try {
    await run(workspace, workspace.getPages()[0]!);
  } finally {
    await workspace.destroy();
  }
}

function authorization(
  page: WorkspacePage,
  target: CandidatePlacementTargetRequestV1,
  scope: "extend-screen" | "extend-section" = "extend-screen",
): CandidatePlacementAuthorizationV1 {
  return createCandidatePlacementAuthorization({
    authorizationId: "authorization-1",
    sourceSnapshotHash: SOURCE_HASH,
    scope,
    maxCreatedRoots: 1,
    page,
    target,
  });
}

function placementOperation(
  parentId: string | null,
): PlaceCandidateRootOperation {
  return {
    kind: "placeCandidateRoot",
    nodeId: "candidate-root",
    parentId,
    index: 0,
    position: parentId === null ? { x: 100, y: 50 } : null,
  };
}

function binding(
  authorizationInput: CandidatePlacementAuthorizationV1,
  parentId: string | null,
  overrides: Partial<CandidatePlacementBindingV1> = {},
): CandidatePlacementBindingV1 {
  return parseCandidatePlacementBinding({
    schemaVersion: 1,
    candidateId: "candidate-1",
    authorizationHash: authorizationInput.authorizationHash,
    prePlacementSnapshotHash: SHA_A,
    rootBindings: [
      {
        candidateRootNodeId: "candidate-root",
        ordinal: 0,
        expectedRootHash: SHA_B,
      },
    ],
    placementOperationHash: hashCandidatePlacementOperations([
      placementOperation(parentId),
    ]),
    postPlacementSnapshotHash: SHA_B,
    ...overrides,
  });
}

function operations(parentId: string | null): readonly CandidateOperation[] {
  return [
    { kind: "insertNode", node: candidateNode("candidate-root") },
    placementOperation(parentId),
  ];
}

function placementInput(
  page: WorkspacePage,
  authorizationInput: CandidatePlacementAuthorizationV1,
  bindingInput: CandidatePlacementBindingV1,
  operationsInput: unknown,
) {
  return {
    graph: page.sceneGraph,
    logicalPageId: page.id,
    authorization: authorizationInput,
    placementBinding: bindingInput,
    operations: operationsInput,
  };
}

describe("candidate commit fingerprints", () => {
  it("observes a top-level target from ordered roots and current anchor world bounds", async () => {
    await withWorkspace("commit-fingerprint-top-level", (_workspace, page) => {
      const anchor = createNode("frame");
      anchor.id = "anchor";
      anchor.components.transform = {
        x: 30,
        y: 40,
        width: 120,
        height: 90,
        rotation: 0,
      };
      const other = createNode("rect");
      other.id = "other";
      page.sceneGraph.addNode(anchor);
      page.sceneGraph.addNode(other);
      const auth = authorization(page, {
        kind: "top-level-canvas",
        anchorRootId: "anchor",
        relation: "right-of",
        hostOrigin: { x: 0, y: 0 },
        gap: 24,
      });

      const observed = observeCandidateCommitRelevantTarget({
        graph: page.sceneGraph,
        logicalPageId: page.id,
        authorization: auth,
      });

      expect(observed).toEqual({
        schemaVersion: 1,
        kind: "top-level-canvas",
        logicalPageId: page.id,
        rootIds: ["anchor", "other"],
        relation: "right-of",
        anchorRootId: "anchor",
        anchorWorldBounds: { x: 30, y: 40, width: 120, height: 90 },
        hostOrigin: { x: 0, y: 0 },
        gap: 24,
      });
      expect(Object.isFrozen(observed)).toBe(true);
      if (observed.kind !== "top-level-canvas") expect.unreachable();
      expect(Object.isFrozen(observed.rootIds)).toBe(true);
      expect(hashCandidateCommitRelevantTarget({
        graph: page.sceneGraph,
        logicalPageId: page.id,
        authorization: auth,
      })).toBe(
        hashCanonicalJsonValue({
          domain: "frontier-candidate-commit-relevant-target-v1",
          value: observed,
        }),
      );

      const below = authorization(page, {
        kind: "top-level-canvas",
        anchorRootId: "anchor",
        relation: "below",
        hostOrigin: { x: 0, y: 0 },
        gap: 24,
      });
      expect(hashCandidateCommitRelevantTarget({
        graph: page.sceneGraph,
        logicalPageId: page.id,
        authorization: below,
      })).not.toBe(hashCandidateCommitRelevantTarget({
        graph: page.sceneGraph,
        logicalPageId: page.id,
        authorization: auth,
      }));
    });
  });

  it("changes for anchor geometry and root order but ignores an unrelated root's content", async () => {
    await withWorkspace("commit-fingerprint-top-level-mutations", (_workspace, page) => {
      const anchor = createNode("frame");
      anchor.id = "anchor";
      const other = createNode("frame");
      other.id = "other";
      const unrelatedChild = createNode("rect");
      unrelatedChild.id = "unrelated-child";
      page.sceneGraph.addNode(anchor);
      page.sceneGraph.addNode(other);
      page.sceneGraph.addNode(unrelatedChild, other.id);
      const auth = authorization(page, {
        kind: "top-level-canvas",
        anchorRootId: "anchor",
        relation: "below",
        hostOrigin: { x: 0, y: 0 },
        gap: 8,
      });
      const input = {
        graph: page.sceneGraph,
        logicalPageId: page.id,
        authorization: auth,
      };
      const initial = hashCandidateCommitRelevantTarget(input);

      page.sceneGraph.updateNode(unrelatedChild.id, { name: "changed elsewhere" });
      expect(hashCandidateCommitRelevantTarget(input)).toBe(initial);

      page.sceneGraph.updateComponent(anchor.id, "transform", { x: 25 });
      const moved = hashCandidateCommitRelevantTarget(input);
      expect(moved).not.toBe(initial);

      page.sceneGraph.updateComponent(anchor.id, "transform", { x: 0 });
      page.sceneGraph.moveNode(other.id, null, 0);
      expect(hashCandidateCommitRelevantTarget(input)).not.toBe(initial);
    });
  });

  it("observes child-slot parent record, sibling order, layout, relation, and anchor", async () => {
    await withWorkspace("commit-fingerprint-child", (_workspace, page) => {
      const parent = createNode("frame", {
        children: { flexLayout: { ...DEFAULT_FLEX_LAYOUT, direction: "horizontal" } },
      });
      parent.id = "parent";
      const first = createNode("rect");
      first.id = "first";
      const second = createNode("rect");
      second.id = "second";
      page.sceneGraph.addNode(parent);
      page.sceneGraph.addNode(first, parent.id);
      page.sceneGraph.addNode(second, parent.id);
      const auth = authorization(
        page,
        {
          kind: "child-slot",
          parentId: parent.id,
          anchorChildId: second.id,
          relation: "after",
        },
        "extend-section",
      );

      const observed = observeCandidateCommitRelevantTarget({
        graph: page.sceneGraph,
        logicalPageId: page.id,
        authorization: auth,
      });

      expect(observed).toMatchObject({
        schemaVersion: 1,
        kind: "child-slot",
        logicalPageId: page.id,
        parentId: "parent",
        childIds: ["first", "second"],
        layoutKind: "horizontal-auto",
        relation: "after",
        anchorChildId: "second",
      });
      if (observed.kind !== "child-slot") expect.unreachable();
      expect(observed.parentRecordHash).toMatch(/^sha256:/);
    });
  });

  it("changes for child parent/order/layout mutations and ignores nodes outside that parent", async () => {
    await withWorkspace("commit-fingerprint-child-mutations", (_workspace, page) => {
      const parent = createNode("frame");
      parent.id = "parent";
      const first = createNode("rect");
      first.id = "first";
      const second = createNode("rect");
      second.id = "second";
      const outside = createNode("rect");
      outside.id = "outside";
      page.sceneGraph.addNode(parent);
      page.sceneGraph.addNode(first, parent.id);
      page.sceneGraph.addNode(second, parent.id);
      page.sceneGraph.addNode(outside);
      const auth = authorization(
        page,
        {
          kind: "child-slot",
          parentId: parent.id,
          anchorChildId: null,
          relation: "append",
        },
        "extend-section",
      );
      const input = {
        graph: page.sceneGraph,
        logicalPageId: page.id,
        authorization: auth,
      };
      const initial = hashCandidateCommitRelevantTarget(input);

      page.sceneGraph.updateNode(outside.id, { name: "outside changed" });
      expect(hashCandidateCommitRelevantTarget(input)).toBe(initial);

      page.sceneGraph.updateNode(parent.id, { name: "parent changed" });
      const parentChanged = hashCandidateCommitRelevantTarget(input);
      expect(parentChanged).not.toBe(initial);

      page.sceneGraph.updateNode(parent.id, { name: "Frame" });
      page.sceneGraph.reorderChildren(parent.id, [second.id, first.id]);
      expect(hashCandidateCommitRelevantTarget(input)).not.toBe(initial);

      page.sceneGraph.reorderChildren(parent.id, [first.id, second.id]);
      page.sceneGraph.updateComponent(parent.id, "children", {
        flexLayout: { ...DEFAULT_FLEX_LAYOUT, direction: "vertical" },
      });
      expect(hashCandidateCommitRelevantTarget(input)).not.toBe(initial);
    });
  });

  it("binds operation, authorization, binding, relevant target, and live root presence", async () => {
    await withWorkspace("commit-fingerprint-placement", (_workspace, page) => {
      const auth = authorization(page, {
        kind: "top-level-canvas",
        anchorRootId: null,
        relation: "at-host-origin",
        hostOrigin: { x: 100, y: 50 },
        gap: 0,
      });
      const placementBinding = binding(auth, null);
      const candidateOperations = operations(null);
      const input = placementInput(
        page,
        auth,
        placementBinding,
        candidateOperations,
      );

      const observed = observeCandidateCommitPlacementState(input);
      expect(observed).toEqual({
        schemaVersion: 1,
        logicalPageId: page.id,
        authorizationHash: auth.authorizationHash,
        placementBindingHash: hashCandidatePlacementBinding(placementBinding),
        operationHash: hashCandidateOperations(candidateOperations),
        placementOperationHash: placementBinding.placementOperationHash,
        relevantTargetHash: hashCandidateCommitRelevantTarget({
          graph: page.sceneGraph,
          logicalPageId: page.id,
          authorization: auth,
        }),
        rootBindings: [
          {
            candidateRootNodeId: "candidate-root",
            ordinal: 0,
            expectedRootHash: SHA_B,
            exists: false,
          },
        ],
      });
      expect(hashCandidateCommitPlacementState(input)).toBe(
        hashCanonicalJsonValue({
          domain: "frontier-candidate-commit-placement-state-v1",
          value: observed,
        }),
      );

      const collision = createNode("rect");
      collision.id = "candidate-root";
      page.sceneGraph.addNode(collision);
      const collided = observeCandidateCommitPlacementState(input);
      expect(collided.rootBindings[0]?.exists).toBe(true);
      expect(hashCandidateCommitPlacementState(input)).not.toBe(
        hashCanonicalJsonValue({
          domain: "frontier-candidate-commit-placement-state-v1",
          value: observed,
        }),
      );
    });
  });

  it.each([
    ["candidate", { candidateId: "candidate-2" }],
    ["pre snapshot", { prePlacementSnapshotHash: SHA_B }],
    ["root hash", { rootBindings: [{ candidateRootNodeId: "candidate-root", ordinal: 0, expectedRootHash: SHA_A }] }],
    ["placement operation", { placementOperationHash: SHA_A }],
    ["post snapshot", { postPlacementSnapshotHash: SHA_A }],
  ])("changes placement state when the binding %s changes", async (_label, patch) => {
    await withWorkspace(`commit-fingerprint-binding-${_label}`, (_workspace, page) => {
      const auth = authorization(page, {
        kind: "top-level-canvas",
        anchorRootId: null,
        relation: "at-host-origin",
        hostOrigin: { x: 0, y: 0 },
        gap: 0,
      });
      const baselineBinding = binding(auth, null);
      const changedBinding = binding(auth, null, patch);
      expect(hashCandidateCommitPlacementState(
        placementInput(page, auth, changedBinding, operations(null)),
      )).not.toBe(hashCandidateCommitPlacementState(
        placementInput(page, auth, baselineBinding, operations(null)),
      ));
    });
  });

  it("rejects a binding for another authorization and unavailable target identities", async () => {
    await withWorkspace("commit-fingerprint-invalid", (_workspace, page) => {
      const anchor = createNode("rect");
      anchor.id = "anchor";
      page.sceneGraph.addNode(anchor);
      const auth = authorization(page, {
        kind: "top-level-canvas",
        anchorRootId: "anchor",
        relation: "right-of",
        hostOrigin: { x: 0, y: 0 },
        gap: 0,
      });
      const mismatched = binding(auth, null, { authorizationHash: SHA_A });

      expect(() =>
        observeCandidateCommitPlacementState(
          placementInput(page, auth, mismatched, operations(null)),
        ),
      ).toThrow(CandidateCommitContractError);

      page.sceneGraph.removeNode(anchor.id);
      expect(() =>
        observeCandidateCommitRelevantTarget({
          graph: page.sceneGraph,
          logicalPageId: page.id,
          authorization: auth,
        }),
      ).toThrow(CandidateCommitContractError);
    });
  });
});
