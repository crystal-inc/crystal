import { DEFAULT_FLEX_LAYOUT } from "@repo/engine/layout";
import { type BaseNode } from "@repo/engine/nodes";
import { createTestNode as createNode } from "@repo/engine/testing";
import {
  encodeNativeSceneSnapshot,
  hashNativeSceneSnapshot,
} from "@repo/engine/serialization";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import type { WorkspacePage } from "../../../src/doc/WorkspacePage";
import {
  applyCandidateOperations,
  type CandidateApplyResult,
} from "../../../src/operations/candidate/applyCandidateOperations";
import type { CandidateAuthorityV1 } from "../../../src/operations/candidate/candidateAuthority";
import type { CandidateOperation } from "../../../src/operations/candidate/candidateOperation";
import {
  hashCandidatePlacementOperations,
  hashCandidatePlacementAuthorizationPayload,
  hashCandidateRootSubtree,
  type CandidatePlacementAuthorizationV1,
  type CandidatePlacementRootBindingV1,
  type PlaceCandidateRootOperation,
} from "../../../src/operations/candidate";
import { createCandidatePlacementAuthorization } from "../../../src/operations/candidate/createCandidatePlacementAuthorization";
import {
  assertAndApplyCandidateRootPlacement,
  CandidatePlacementError,
} from "../../../src/operations/candidate/candidatePlacementExecution";
import { WorkspaceTesting } from "../../../src/testing";
import { candidateNode, EMPTY_CONTEXT } from "./_fixtures";

type InsertNodeOperation = Extract<CandidateOperation, { kind: "insertNode" }>;
type CandidatePlaceAuthority = Extract<
  CandidateAuthorityV1,
  { mode: "candidate-place" }
>;

const topLevelCases = [
  {
    relation: "right-of" as const,
    gap: 24,
    hostOrigin: { x: 0, y: 0 },
    expectedPositions: [
      { x: 174, y: 40 },
      { x: 248, y: 40 },
    ],
  },
  {
    relation: "below" as const,
    gap: 10,
    hostOrigin: { x: 0, y: 0 },
    expectedPositions: [
      { x: 30, y: 140 },
      { x: 30, y: 170 },
    ],
  },
  {
    relation: "at-host-origin" as const,
    gap: 6,
    hostOrigin: { x: -10, y: 25 },
    expectedPositions: [
      { x: -10, y: 25 },
      { x: 46, y: 25 },
    ],
  },
];

const childCases = [
  {
    relation: "before" as const,
    expected: ["candidate-1", "candidate-2", "first", "second"],
  },
  {
    relation: "after" as const,
    expected: ["first", "candidate-1", "candidate-2", "second"],
  },
  {
    relation: "append" as const,
    expected: ["first", "second", "candidate-1", "candidate-2"],
  },
];

const layoutCases = [
  { kind: "horizontal-auto", mode: "horizontal" as const },
  { kind: "vertical-auto", mode: "vertical" as const },
  { kind: "overlay", mode: null },
] as const;

function candidateInsert(
  id: string,
  type: BaseNode["type"],
  parentId: string | null,
  transform: { x: number; y: number; width: number; height: number },
): InsertNodeOperation {
  const node = candidateNode(id, type, parentId);
  return {
    kind: "insertNode",
    node: {
      ...node,
      components: {
        ...node.components,
        transform: { ...transform, rotation: 0 },
      },
    },
  };
}

function creationOperations(): readonly InsertNodeOperation[] {
  return [
    candidateInsert("candidate-1", "frame", null, {
      x: 5,
      y: 7,
      width: 50,
      height: 20,
    }),
    candidateInsert("candidate-child", "rect", "candidate-1", {
      x: 3,
      y: 4,
      width: 8,
      height: 9,
    }),
    candidateInsert("candidate-2", "frame", null, {
      x: 11,
      y: 13,
      width: 30,
      height: 40,
    }),
  ];
}

async function rootBindings(
  operations: readonly CandidateOperation[],
): Promise<readonly CandidatePlacementRootBindingV1[]> {
  const workspace = await WorkspaceTesting.open({
    workspaceId: `candidate-placement-bindings-${crypto.randomUUID()}`,
  });
  try {
    const page = workspace.getPages()[0]!;
    const result = await applyCandidateOperations({
      workspace,
      page,
      operations,
      resources: EMPTY_CONTEXT,
    });
    expectSuccess(result);
    return result.rootIds.map((candidateRootNodeId, ordinal) => ({
      candidateRootNodeId,
      ordinal,
      expectedRootHash: hashCandidateRootSubtree(
        page.sceneGraph,
        candidateRootNodeId,
      ),
    }));
  } finally {
    await workspace.destroy();
  }
}

function authority(
  authorization: CandidatePlacementAuthorizationV1,
  bindings: readonly CandidatePlacementRootBindingV1[],
  placements: readonly PlaceCandidateRootOperation[],
): CandidatePlaceAuthority {
  return {
    mode: "candidate-place",
    authorization,
    guard: {
      authorizationHash: authorization.authorizationHash,
      rootBindings: bindings,
      placementOperationHash: hashCandidatePlacementOperations(placements),
    },
  };
}

function expectSuccess(
  result: CandidateApplyResult,
): asserts result is Extract<CandidateApplyResult, { ok: true }> {
  if (!result.ok) throw new Error(result.diagnostics[0]?.message);
}

function snapshotHash(page: WorkspacePage): string {
  return hashNativeSceneSnapshot(
    encodeNativeSceneSnapshot(page.sceneGraph, page.sceneGraph.getRootIds()),
  );
}

async function childPlacementBatch(page: WorkspacePage) {
  const authorization = createCandidatePlacementAuthorization({
    authorizationId: `authorization-${crypto.randomUUID()}`,
    sourceSnapshotHash: EMPTY_CONTEXT.snapshotHash,
    scope: "extend-section",
    maxCreatedRoots: 2,
    page,
    target: {
      kind: "child-slot",
      parentId: "parent",
      anchorChildId: null,
      relation: "append",
    },
  });
  const prefix = creationOperations();
  const bindings = await rootBindings(prefix);
  const placements = bindings.map(
    ({ candidateRootNodeId }, ordinal): PlaceCandidateRootOperation => ({
      kind: "placeCandidateRoot",
      nodeId: candidateRootNodeId,
      parentId: "parent",
      index: 2 + ordinal,
      position: null,
    }),
  );
  return {
    authorization,
    prefix,
    bindings,
    placements,
    authority: authority(authorization, bindings, placements),
  };
}

function addChildTarget(page: WorkspacePage): void {
  const parent = createNode("frame");
  parent.id = "parent";
  const first = createNode("rect");
  first.id = "first";
  const second = createNode("rect");
  second.id = "second";
  page.sceneGraph.addNode(parent);
  page.sceneGraph.addNode(first, parent.id);
  page.sceneGraph.addNode(second, parent.id);
}

async function expectRejectedWithoutWrites(input: {
  readonly page: WorkspacePage;
  readonly workspace: Awaited<ReturnType<typeof WorkspaceTesting.open>>;
  readonly operations: readonly CandidateOperation[];
  readonly authority: unknown;
  readonly code?: string;
}): Promise<void> {
  const beforeHash = snapshotHash(input.page);
  const beforeUndoDepth = input.workspace.undo.undoStackLength;
  const result = await applyCandidateOperations({
    workspace: input.workspace,
    page: input.page,
    resources: EMPTY_CONTEXT,
    operations: input.operations,
    authority: input.authority,
  });
  expect(result.ok).toBe(false);
  if (input.code) {
    expect(result.diagnostics[0]?.code).toBe(input.code);
  }
  expect(snapshotHash(input.page)).toBe(beforeHash);
  expect(input.workspace.undo.undoStackLength).toBe(beforeUndoDepth);
}

describe("candidate-place executor", () => {
  it.each(topLevelCases)(
    "places multiple top-level roots $relation and preserves existing root order",
    async ({ relation, gap, hostOrigin, expectedPositions }) => {
      const workspace = await WorkspaceTesting.open({
        workspaceId: `candidate-place-top-${relation}`,
      });
      try {
        const page = workspace.getPages()[0]!;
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

        const authorization = createCandidatePlacementAuthorization({
          authorizationId: `authorization-${relation}`,
          sourceSnapshotHash: EMPTY_CONTEXT.snapshotHash,
          scope:
            relation === "at-host-origin"
              ? "greenfield-screen"
              : "extend-screen",
          maxCreatedRoots: 2,
          page,
          target: {
            kind: "top-level-canvas",
            anchorRootId: relation === "at-host-origin" ? null : anchor.id,
            relation,
            hostOrigin,
            gap,
          },
        });
        const prefix = creationOperations();
        const bindings = await rootBindings(prefix);
        const placements = bindings.map(
          ({ candidateRootNodeId }, ordinal): PlaceCandidateRootOperation => ({
            kind: "placeCandidateRoot",
            nodeId: candidateRootNodeId,
            parentId: null,
            index: 2 + ordinal,
            position: expectedPositions[ordinal]!,
          }),
        );

        const result = await applyCandidateOperations({
          workspace,
          page,
          logicalPageId: page.id,
          resources: EMPTY_CONTEXT,
          operations: [...prefix, ...placements],
          authority: authority(authorization, bindings, placements),
        });

        expectSuccess(result);
        expect(result.rootIds).toEqual(["candidate-1", "candidate-2"]);
        expect(result.operationNativeIds.slice(-2)).toEqual([
          ["candidate-1"],
          ["candidate-2"],
        ]);
        expect(page.sceneGraph.getRootIds()).toEqual([
          "anchor",
          "other",
          "candidate-1",
          "candidate-2",
        ]);
        expect(
          page.sceneGraph.getNode("candidate-1")!.components.transform,
        ).toEqual({
          ...expectedPositions[0],
          width: 50,
          height: 20,
          rotation: 0,
        });
        expect(
          page.sceneGraph.getNode("candidate-2")!.components.transform,
        ).toEqual({
          ...expectedPositions[1],
          width: 30,
          height: 40,
          rotation: 0,
        });
        expect(
          page.sceneGraph.getNode("candidate-child")!.components.transform,
        ).toEqual({ x: 3, y: 4, width: 8, height: 9, rotation: 0 });
      } finally {
        await workspace.destroy();
      }
    },
  );

  it.each(topLevelCases)(
    "places one top-level root $relation",
    async ({ relation, gap, hostOrigin, expectedPositions }) => {
      const workspace = await WorkspaceTesting.open({
        workspaceId: `candidate-place-single-top-${relation}`,
      });
      try {
        const page = workspace.getPages()[0]!;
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
        const authorization = createCandidatePlacementAuthorization({
          authorizationId: `single-authorization-${relation}`,
          sourceSnapshotHash: EMPTY_CONTEXT.snapshotHash,
          scope:
            relation === "at-host-origin"
              ? "greenfield-screen"
              : "extend-screen",
          maxCreatedRoots: 1,
          page,
          target: {
            kind: "top-level-canvas",
            anchorRootId: relation === "at-host-origin" ? null : anchor.id,
            relation,
            hostOrigin,
            gap,
          },
        });
        const allCreation = creationOperations();
        const prefix = [allCreation[0]!, allCreation[1]!];
        const bindings = await rootBindings(prefix);
        const placements: readonly PlaceCandidateRootOperation[] = [
          {
            kind: "placeCandidateRoot",
            nodeId: "candidate-1",
            parentId: null,
            index: 2,
            position: expectedPositions[0]!,
          },
        ];

        const result = await applyCandidateOperations({
          workspace,
          page,
          logicalPageId: page.id,
          resources: EMPTY_CONTEXT,
          operations: [...prefix, ...placements],
          authority: authority(authorization, bindings, placements),
        });

        expectSuccess(result);
        expect(result.rootIds).toEqual(["candidate-1"]);
        expect(page.sceneGraph.getRootIds()).toEqual([
          "anchor",
          "other",
          "candidate-1",
        ]);
        expect(
          page.sceneGraph.getNode("candidate-1")!.components.transform,
        ).toEqual({
          ...expectedPositions[0],
          width: 50,
          height: 20,
          rotation: 0,
        });
      } finally {
        await workspace.destroy();
      }
    },
  );

  it("places child roots before, after, and append under every layout kind while retaining local transforms", async () => {
    for (const layout of layoutCases) {
      for (const childCase of childCases) {
        const workspace = await WorkspaceTesting.open({
          workspaceId: `candidate-place-child-${layout.kind}-${childCase.relation}`,
        });
        try {
          const page = workspace.getPages()[0]!;
          const parent = createNode("frame");
          parent.id = "parent";
          if (layout.mode !== null) {
            parent.components.children = {
              flexLayout: { ...DEFAULT_FLEX_LAYOUT, direction: layout.mode },
            };
          }
          const first = createNode("rect");
          first.id = "first";
          const second = createNode("rect");
          second.id = "second";
          page.sceneGraph.addNode(parent);
          page.sceneGraph.addNode(first, parent.id);
          page.sceneGraph.addNode(second, parent.id);

          const authorization = createCandidatePlacementAuthorization({
            authorizationId: `authorization-${layout.kind}-${childCase.relation}`,
            sourceSnapshotHash: EMPTY_CONTEXT.snapshotHash,
            scope: "extend-section",
            maxCreatedRoots: 2,
            page,
            target: {
              kind: "child-slot",
              parentId: parent.id,
              anchorChildId: childCase.relation === "append" ? null : first.id,
              relation: childCase.relation,
            },
          });
          const prefix = creationOperations();
          const bindings = await rootBindings(prefix);
          const baseIndex =
            childCase.relation === "before"
              ? 0
              : childCase.relation === "after"
                ? 1
                : 2;
          const placements = bindings.map(
            (
              { candidateRootNodeId },
              ordinal,
            ): PlaceCandidateRootOperation => ({
              kind: "placeCandidateRoot",
              nodeId: candidateRootNodeId,
              parentId: parent.id,
              index: baseIndex + ordinal,
              position: null,
            }),
          );

          const beforeParent = encodeNativeSceneSnapshot(page.sceneGraph, [
            parent.id,
          ]).nodes.find(({ id }) => id === parent.id)!;
          const result = await applyCandidateOperations({
            workspace,
            page,
            resources: EMPTY_CONTEXT,
            operations: [...prefix, ...placements],
            authority: authority(authorization, bindings, placements),
          });

          expectSuccess(result);
          expect(page.sceneGraph.getChildIds(parent.id)).toEqual(
            childCase.expected,
          );
          expect(
            page.sceneGraph.getNode("candidate-1")!.components.transform,
          ).toEqual({
            x: 5,
            y: 7,
            width: 50,
            height: 20,
            rotation: 0,
          });
          expect(
            page.sceneGraph.getNode("candidate-2")!.components.transform,
          ).toEqual({
            x: 11,
            y: 13,
            width: 30,
            height: 40,
            rotation: 0,
          });
          expect(
            encodeNativeSceneSnapshot(page.sceneGraph, [parent.id]).nodes.find(
              ({ id }) => id === parent.id,
            ),
          ).toEqual(beforeParent);
        } finally {
          await workspace.destroy();
        }
      }
    }
  });

  it("commits one undo item and restores exact child-placement snapshots on undo and redo", async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: "candidate-place-undo-redo",
    });
    try {
      const page = workspace.getPages()[0]!;
      const parent = createNode("frame");
      parent.id = "parent";
      const existing = createNode("rect");
      existing.id = "existing";
      page.sceneGraph.addNode(parent);
      page.sceneGraph.addNode(existing, parent.id);
      workspace.undo.clear();
      const beforeHash = snapshotHash(page);
      const authorization = createCandidatePlacementAuthorization({
        authorizationId: "authorization-undo-redo",
        sourceSnapshotHash: EMPTY_CONTEXT.snapshotHash,
        scope: "extend-section",
        maxCreatedRoots: 2,
        page,
        target: {
          kind: "child-slot",
          parentId: parent.id,
          anchorChildId: null,
          relation: "append",
        },
      });
      const prefix = creationOperations();
      const bindings = await rootBindings(prefix);
      const placements = bindings.map(
        ({ candidateRootNodeId }, ordinal): PlaceCandidateRootOperation => ({
          kind: "placeCandidateRoot",
          nodeId: candidateRootNodeId,
          parentId: parent.id,
          index: 1 + ordinal,
          position: null,
        }),
      );

      const result = await applyCandidateOperations({
        workspace,
        page,
        resources: EMPTY_CONTEXT,
        operations: [...prefix, ...placements],
        authority: authority(authorization, bindings, placements),
      });
      expectSuccess(result);
      const afterHash = snapshotHash(page);

      expect(workspace.undo.peekUndoLabel()).toBe("Apply candidate");
      expect(workspace.undo.undoStackLength).toBe(1);
      await workspace.undo.undo();
      expect(snapshotHash(page)).toBe(beforeHash);
      await workspace.undo.redo();
      expect(snapshotHash(page)).toBe(afterHash);
    } finally {
      await workspace.destroy();
    }
  });

  it("rejects a stale top-level page-root target and requires its logical page id", async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: "candidate-place-stale-page-roots",
    });
    try {
      const page = workspace.getPages()[0]!;
      const anchor = createNode("frame");
      anchor.id = "anchor";
      page.sceneGraph.addNode(anchor);
      const authorization = createCandidatePlacementAuthorization({
        authorizationId: "authorization-stale-roots",
        sourceSnapshotHash: EMPTY_CONTEXT.snapshotHash,
        scope: "extend-screen",
        maxCreatedRoots: 2,
        page,
        target: {
          kind: "top-level-canvas",
          anchorRootId: anchor.id,
          relation: "right-of",
          hostOrigin: { x: 0, y: 0 },
          gap: 10,
        },
      });
      const prefix = creationOperations();
      const bindings = await rootBindings(prefix);
      const placements = bindings.map(
        ({ candidateRootNodeId }, ordinal): PlaceCandidateRootOperation => ({
          kind: "placeCandidateRoot",
          nodeId: candidateRootNodeId,
          parentId: null,
          index: 1 + ordinal,
          position: ordinal === 0 ? { x: 110, y: 0 } : { x: 170, y: 0 },
        }),
      );
      const placementAuthority = authority(authorization, bindings, placements);

      const missingLogicalId = await applyCandidateOperations({
        workspace,
        page,
        resources: EMPTY_CONTEXT,
        operations: [...prefix, ...placements],
        authority: placementAuthority,
      });
      expect(missingLogicalId).toMatchObject({
        ok: false,
        diagnostics: [{ code: "invalid-placement-contract" }],
      });

      const drift = createNode("rect");
      drift.id = "drift";
      page.sceneGraph.addNode(drift);
      const beforeHash = snapshotHash(page);
      const stale = await applyCandidateOperations({
        workspace,
        page,
        logicalPageId: page.id,
        resources: EMPTY_CONTEXT,
        operations: [...prefix, ...placements],
        authority: placementAuthority,
      });
      expect(stale).toMatchObject({
        ok: false,
        diagnostics: [{ code: "stale-placement-target" }],
      });
      expect(snapshotHash(page)).toBe(beforeHash);
    } finally {
      await workspace.destroy();
    }
  });

  it.each([
    {
      reason: "parent component",
      mutate(page: WorkspacePage) {
        page.sceneGraph.updateNode("parent", { name: "changed" });
      },
    },
    {
      reason: "sibling order",
      mutate(page: WorkspacePage) {
        page.sceneGraph.reorderChildren("parent", ["second", "first"]);
      },
    },
    {
      reason: "layout kind",
      mutate(page: WorkspacePage) {
        page.sceneGraph.updateComponent("parent", "children", {
          flexLayout: { ...DEFAULT_FLEX_LAYOUT, direction: "horizontal" },
        });
      },
    },
  ])(
    "rejects stale child-slot $reason before creation",
    async ({ reason, mutate }) => {
      const workspace = await WorkspaceTesting.open({
        workspaceId: `candidate-place-stale-${reason.replaceAll(" ", "-")}`,
      });
      try {
        const page = workspace.getPages()[0]!;
        addChildTarget(page);
        const batch = await childPlacementBatch(page);
        mutate(page);
        await expectRejectedWithoutWrites({
          workspace,
          page,
          operations: [...batch.prefix, ...batch.placements],
          authority: batch.authority,
          code: "stale-placement-target",
        });
      } finally {
        await workspace.destroy();
      }
    },
  );

  it("rejects an authorization whose layout kind does not match the unchanged parent", async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: "candidate-place-wrong-authorized-layout-kind",
    });
    try {
      const page = workspace.getPages()[0]!;
      addChildTarget(page);
      const batch = await childPlacementBatch(page);
      if (batch.authorization.target.kind !== "child-slot") {
        expect.unreachable("expected child-slot authorization");
      }
      const { authorizationHash: _authorizationHash, ...payload } =
        batch.authorization;
      const wrongPayload = {
        ...payload,
        target: {
          ...batch.authorization.target,
          expectedLayoutKind: "horizontal-auto" as const,
        },
      };
      const wrongAuthorization = {
        ...wrongPayload,
        authorizationHash:
          hashCandidatePlacementAuthorizationPayload(wrongPayload),
      };
      await expectRejectedWithoutWrites({
        workspace,
        page,
        operations: [...batch.prefix, ...batch.placements],
        authority: authority(
          wrongAuthorization,
          batch.bindings,
          batch.placements,
        ),
        code: "stale-placement-target",
      });
    } finally {
      await workspace.destroy();
    }
  });

  it("rejects wrong authorization and bound subtree hashes", async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: "candidate-place-wrong-hashes",
    });
    try {
      const page = workspace.getPages()[0]!;
      addChildTarget(page);
      const batch = await childPlacementBatch(page);
      const wrongDigest = `sha256:${"f".repeat(64)}`;

      await expectRejectedWithoutWrites({
        workspace,
        page,
        operations: [...batch.prefix, ...batch.placements],
        authority: {
          ...batch.authority,
          authorization: {
            ...batch.authorization,
            authorizationHash: wrongDigest,
          },
          guard: {
            ...batch.authority.guard,
            authorizationHash: wrongDigest,
          },
        },
        code: "invalid-placement-contract",
      });

      const wrongBindings = batch.bindings.map((binding, ordinal) =>
        ordinal === 1 ? { ...binding, expectedRootHash: wrongDigest } : binding,
      );
      await expectRejectedWithoutWrites({
        workspace,
        page,
        operations: [...batch.prefix, ...batch.placements],
        authority: authority(
          batch.authorization,
          wrongBindings,
          batch.placements,
        ),
        code: "invalid-root-binding",
      });
    } finally {
      await workspace.destroy();
    }
  });

  it("maps malformed placement contracts separately from authority grammar failures", async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: "candidate-place-contract-diagnostic",
    });
    try {
      const page = workspace.getPages()[0]!;
      addChildTarget(page);
      const batch = await childPlacementBatch(page);
      const wrongDigest = `sha256:${"d".repeat(64)}`;
      const malformedContract = {
        ...batch.authority,
        authorization: {
          ...batch.authorization,
          authorizationHash: wrongDigest,
        },
        guard: {
          ...batch.authority.guard,
          authorizationHash: wrongDigest,
        },
      };

      await expectRejectedWithoutWrites({
        workspace,
        page,
        operations: [...batch.prefix, ...batch.placements],
        authority: malformedContract,
        code: "invalid-placement-contract",
      });
      await expectRejectedWithoutWrites({
        workspace,
        page,
        operations: [...batch.prefix, ...batch.placements],
        authority: { ...batch.authority, unexpectedAuthorityKey: true },
        code: "authority-violation",
      });
    } finally {
      await workspace.destroy();
    }
  });

  it.each(["index", "position", "parent"] as const)(
    "rejects a placement with the wrong $s",
    async (field) => {
      const workspace = await WorkspaceTesting.open({
        workspaceId: `candidate-place-wrong-${field}`,
      });
      try {
        const page = workspace.getPages()[0]!;
        addChildTarget(page);
        const otherParent = createNode("frame");
        otherParent.id = "other-parent";
        page.sceneGraph.addNode(otherParent);
        const batch = await childPlacementBatch(page);
        const wrongPlacements = batch.placements.map((placement, ordinal) =>
          ordinal === 0
            ? {
                ...placement,
                ...(field === "index" ? { index: placement.index + 1 } : {}),
                ...(field === "position" ? { position: { x: 10, y: 20 } } : {}),
                ...(field === "parent" ? { parentId: otherParent.id } : {}),
              }
            : placement,
        );
        await expectRejectedWithoutWrites({
          workspace,
          page,
          operations: [...batch.prefix, ...wrongPlacements],
          authority: authority(
            batch.authorization,
            batch.bindings,
            wrongPlacements,
          ),
        });
      } finally {
        await workspace.destroy();
      }
    },
  );

  it("rejects duplicate and non-terminal placement suffixes", async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: "candidate-place-invalid-suffix",
    });
    try {
      const page = workspace.getPages()[0]!;
      addChildTarget(page);
      const batch = await childPlacementBatch(page);
      const duplicatePlacements = [batch.placements[0]!, batch.placements[0]!];
      await expectRejectedWithoutWrites({
        workspace,
        page,
        operations: [...batch.prefix, ...duplicatePlacements],
        authority: authority(
          batch.authorization,
          batch.bindings,
          duplicatePlacements,
        ),
      });
      await expectRejectedWithoutWrites({
        workspace,
        page,
        operations: [
          ...batch.prefix,
          batch.placements[0]!,
          {
            kind: "updateComponent",
            nodeId: "candidate-2",
            patch: {
              component: "transform",
              value: { x: 0, y: 0, width: 30, height: 40, rotation: 0 },
            },
          },
          batch.placements[1]!,
        ],
        authority: batch.authority,
      });
    } finally {
      await workspace.destroy();
    }
  });

  it("rejects placement of existing nodes, nested candidate nodes, and existing-node prefix mutation", async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: "candidate-place-protected-nodes",
    });
    try {
      const page = workspace.getPages()[0]!;
      addChildTarget(page);
      const batch = await childPlacementBatch(page);
      const wrongDigest = `sha256:${"e".repeat(64)}`;
      const existingBinding = [
        {
          candidateRootNodeId: "first",
          ordinal: 0,
          expectedRootHash: wrongDigest,
        },
      ];
      const existingPlacement: PlaceCandidateRootOperation = {
        kind: "placeCandidateRoot",
        nodeId: "first",
        parentId: "parent",
        index: 2,
        position: null,
      };
      await expectRejectedWithoutWrites({
        workspace,
        page,
        operations: [existingPlacement],
        authority: authority(
          { ...batch.authorization, maxCreatedRoots: 2 },
          existingBinding,
          [existingPlacement],
        ),
      });

      const nestedBinding = [
        {
          candidateRootNodeId: "candidate-child",
          ordinal: 0,
          expectedRootHash: wrongDigest,
        },
      ];
      const nestedPlacement: PlaceCandidateRootOperation = {
        kind: "placeCandidateRoot",
        nodeId: "candidate-child",
        parentId: "parent",
        index: 2,
        position: null,
      };
      await expectRejectedWithoutWrites({
        workspace,
        page,
        operations: [...batch.prefix, nestedPlacement],
        authority: authority(batch.authorization, nestedBinding, [
          nestedPlacement,
        ]),
        code: "invalid-root-binding",
      });

      await expectRejectedWithoutWrites({
        workspace,
        page,
        operations: [
          {
            kind: "updateComponent",
            nodeId: "parent",
            patch: {
              component: "transform",
              value: { x: 9, y: 9, width: 100, height: 100, rotation: 0 },
            },
          },
          ...batch.prefix,
          ...batch.placements,
        ],
        authority: batch.authority,
      });
    } finally {
      await workspace.destroy();
    }
  });

  it("rechecks graph-aware child capability for every bound root", async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: "candidate-place-child-capability",
    });
    try {
      const page = workspace.getPages()[0]!;
      addChildTarget(page);
      const authorization = createCandidatePlacementAuthorization({
        authorizationId: "authorization-child-capability",
        sourceSnapshotHash: EMPTY_CONTEXT.snapshotHash,
        scope: "extend-section",
        maxCreatedRoots: 1,
        page,
        target: {
          kind: "child-slot",
          parentId: "parent",
          anchorChildId: null,
          relation: "append",
        },
      });
      const prefix = [
        candidateInsert("root-only-section", "section", null, {
          x: 0,
          y: 0,
          width: 100,
          height: 100,
        }),
      ];
      const bindings = await rootBindings(prefix);
      const placements: readonly PlaceCandidateRootOperation[] = [
        {
          kind: "placeCandidateRoot",
          nodeId: "root-only-section",
          parentId: "parent",
          index: 2,
          position: null,
        },
      ];
      await expectRejectedWithoutWrites({
        workspace,
        page,
        operations: [...prefix, ...placements],
        authority: authority(authorization, bindings, placements),
        code: "placement-authority-violation",
      });
    } finally {
      await workspace.destroy();
    }
  });

  it("rolls back the first placement when the final bound-root guard fails", async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: "candidate-place-late-rollback",
    });
    try {
      const page = workspace.getPages()[0]!;
      addChildTarget(page);
      workspace.undo.clear();
      const batch = await childPlacementBatch(page);
      const beforeHash = snapshotHash(page);
      const beforeUndoDepth = workspace.undo.undoStackLength;
      let targetWrites = 0;
      let firstPlacementObserved = false;

      const result = await applyCandidateOperations(
        {
          workspace,
          page,
          resources: EMPTY_CONTEXT,
          operations: [...batch.prefix, ...batch.placements],
          authority: batch.authority,
        },
        {
          afterTargetOperationApplied(operationIndex) {
            targetWrites += 1;
            if (operationIndex === batch.prefix.length) {
              firstPlacementObserved = page.sceneGraph
                .getChildIdsLive("parent")
                .includes("candidate-1");
              page.sceneGraph.updateComponent("candidate-2", "transform", {
                x: 12,
              });
            }
          },
        },
      );

      expect(result).toMatchObject({
        ok: false,
        diagnostics: [{ code: "invalid-root-binding" }],
      });
      expect(firstPlacementObserved).toBe(true);
      expect(targetWrites).toBe(batch.prefix.length + 1);
      expect(snapshotHash(page)).toBe(beforeHash);
      expect(workspace.undo.undoStackLength).toBe(beforeUndoDepth);
    } finally {
      await workspace.destroy();
    }
  });

  it("treats an exact already-placed child root as a retry-safe no-op", async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: "candidate-place-exact-state-retry",
    });
    try {
      const page = workspace.getPages()[0]!;
      addChildTarget(page);
      const batch = await childPlacementBatch(page);
      const creation = await applyCandidateOperations({
        workspace,
        page,
        resources: EMPTY_CONTEXT,
        operations: batch.prefix,
      });
      expectSuccess(creation);
      const operation = batch.placements[0]!;

      assertAndApplyCandidateRootPlacement({
        graph: page.sceneGraph,
        operation,
        authority: batch.authority,
        expectedOrdinal: 0,
      });
      const once = snapshotHash(page);
      const stateVector = Y.encodeStateVector(workspace.ydoc);
      const emptyUpdate = Y.encodeStateAsUpdate(workspace.ydoc, stateVector);
      assertAndApplyCandidateRootPlacement({
        graph: page.sceneGraph,
        operation,
        authority: batch.authority,
        expectedOrdinal: 0,
      });

      expect(snapshotHash(page)).toBe(once);
      expect(Y.encodeStateAsUpdate(workspace.ydoc, stateVector)).toEqual(
        emptyUpdate,
      );
      expect(page.sceneGraph.getChildIds("parent")).toEqual([
        "first",
        "second",
        "candidate-1",
      ]);
    } finally {
      await workspace.destroy();
    }
  });

  it("fails closed when replaying top-level placement with the old detached-root binding", async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: "candidate-place-top-level-old-binding-replay",
    });
    try {
      const page = workspace.getPages()[0]!;
      const anchor = createNode("frame");
      anchor.id = "anchor";
      anchor.components.transform = {
        x: 30,
        y: 40,
        width: 120,
        height: 90,
        rotation: 0,
      };
      page.sceneGraph.addNode(anchor);
      const authorization = createCandidatePlacementAuthorization({
        authorizationId: "authorization-old-top-binding",
        sourceSnapshotHash: EMPTY_CONTEXT.snapshotHash,
        scope: "extend-screen",
        maxCreatedRoots: 1,
        page,
        target: {
          kind: "top-level-canvas",
          anchorRootId: anchor.id,
          relation: "right-of",
          hostOrigin: { x: 0, y: 0 },
          gap: 24,
        },
      });
      const allCreation = creationOperations();
      const prefix = [allCreation[0]!, allCreation[1]!];
      const bindings = await rootBindings(prefix);
      const operation: PlaceCandidateRootOperation = {
        kind: "placeCandidateRoot",
        nodeId: "candidate-1",
        parentId: null,
        index: 1,
        position: { x: 174, y: 40 },
      };
      const placementAuthority = authority(authorization, bindings, [
        operation,
      ]);
      const creation = await applyCandidateOperations({
        workspace,
        page,
        resources: EMPTY_CONTEXT,
        operations: prefix,
      });
      expectSuccess(creation);

      assertAndApplyCandidateRootPlacement({
        graph: page.sceneGraph,
        operation,
        authority: placementAuthority,
        expectedOrdinal: 0,
      });
      const once = snapshotHash(page);
      let replayFailure: unknown;
      try {
        assertAndApplyCandidateRootPlacement({
          graph: page.sceneGraph,
          operation,
          authority: placementAuthority,
          expectedOrdinal: 0,
        });
      } catch (cause) {
        replayFailure = cause;
      }

      expect(replayFailure).toBeInstanceOf(CandidatePlacementError);
      expect(replayFailure).toMatchObject({ code: "invalid-root-binding" });
      expect(snapshotHash(page)).toBe(once);
    } finally {
      await workspace.destroy();
    }
  });
});
