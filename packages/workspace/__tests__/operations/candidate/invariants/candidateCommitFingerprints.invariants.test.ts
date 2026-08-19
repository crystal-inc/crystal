import { createTestNode as createNode } from "@repo/engine/testing";
import { hashCanonicalJsonValue } from "@repo/shared";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { WorkspacePage } from "../../../../src/doc/WorkspacePage";
import {
  createCandidatePlacementAuthorization,
  hashCandidateCommitPlacementState,
  hashCandidateCommitRelevantTarget,
  hashCandidatePlacementOperations,
  parseCandidatePlacementBinding,
  type CandidateOperation,
} from "../../../../src/operations/candidate";
import { WorkspaceTesting } from "../../../../src/testing";
import { candidateNode } from "../_fixtures";

const GEOMETRY_SEED = 84_103_201;
const ROOT_ORDER_SEED = 84_103_202;
const OPERATION_SEED = 84_103_203;
const PROPERTY_RUNS = 60;
const SHA_A = `sha256:${"a".repeat(64)}`;
const SHA_B = `sha256:${"b".repeat(64)}`;
const SOURCE_HASH = hashCanonicalJsonValue({ source: "commit-property" });

let workspaceOrdinal = 0;

async function withPage<T>(
  prefix: string,
  run: (page: WorkspacePage) => T | Promise<T>,
): Promise<T> {
  const workspace = await WorkspaceTesting.open({
    workspaceId: `${prefix}-${workspaceOrdinal++}`,
  });
  try {
    return await run(workspace.getPages()[0]!);
  } finally {
    await workspace.destroy();
  }
}

function topLevelAuthorization(
  page: WorkspacePage,
  anchorRootId: string | null,
) {
  return createCandidatePlacementAuthorization({
    authorizationId: "authorization-property",
    sourceSnapshotHash: SOURCE_HASH,
    scope: "extend-screen",
    maxCreatedRoots: 1,
    page,
    target:
      anchorRootId === null
        ? {
            kind: "top-level-canvas",
            anchorRootId: null,
            relation: "at-host-origin",
            hostOrigin: { x: 0, y: 0 },
            gap: 0,
          }
        : {
            kind: "top-level-canvas",
            anchorRootId,
            relation: "right-of",
            hostOrigin: { x: 0, y: 0 },
            gap: 16,
          },
  });
}

function operations(width: number): readonly CandidateOperation[] {
  const node = candidateNode("candidate-root");
  return [
    {
      kind: "insertNode",
      node: {
        ...node,
        components: {
          ...node.components,
          transform: {
            ...node.components.transform,
            width,
          },
        },
      },
    },
    {
      kind: "placeCandidateRoot",
      nodeId: "candidate-root",
      parentId: null,
      index: 0,
      position: { x: 0, y: 0 },
    },
  ];
}

describe("candidate commit fingerprint properties", () => {
  it("changes for every non-zero finite anchor translation", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.record({
          x: fc.integer({ min: -100_000, max: 100_000 }),
          y: fc.integer({ min: -100_000, max: 100_000 }),
          width: fc.integer({ min: 1, max: 4_096 }),
          height: fc.integer({ min: 1, max: 4_096 }),
          dx: fc.integer({ min: 1, max: 1_000 }),
        }),
        async ({ x, y, width, height, dx }) =>
          withPage("commit-property-geometry", (page) => {
            const anchor = createNode("frame");
            anchor.id = "anchor";
            anchor.components.transform = {
              x,
              y,
              width,
              height,
              rotation: 0,
            };
            page.sceneGraph.addNode(anchor);
            const authorization = topLevelAuthorization(page, anchor.id);
            const input = {
              graph: page.sceneGraph,
              logicalPageId: page.id,
              authorization,
            };
            const before = hashCandidateCommitRelevantTarget(input);
            page.sceneGraph.updateComponent(anchor.id, "transform", {
              x: x + dx,
            });
            expect(hashCandidateCommitRelevantTarget(input)).not.toBe(before);
          }),
      ),
      { seed: GEOMETRY_SEED, numRuns: PROPERTY_RUNS },
    );
  });

  it("changes for every non-identity permutation of ordered page roots", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc
          .shuffledSubarray(["root-a", "root-b", "root-c"], {
            minLength: 3,
            maxLength: 3,
          })
          .filter((ids) => ids.join(",") !== "root-a,root-b,root-c"),
        async (permutation) =>
          withPage("commit-property-root-order", (page) => {
            for (const id of ["root-a", "root-b", "root-c"]) {
              const node = createNode("rect");
              node.id = id;
              page.sceneGraph.addNode(node);
            }
            const authorization = topLevelAuthorization(page, null);
            const input = {
              graph: page.sceneGraph,
              logicalPageId: page.id,
              authorization,
            };
            const before = hashCandidateCommitRelevantTarget(input);
            permutation.forEach((id, index) =>
              page.sceneGraph.moveNode(id, null, index),
            );
            expect(page.sceneGraph.getChildIdsLive(null)).toEqual(permutation);
            expect(hashCandidateCommitRelevantTarget(input)).not.toBe(before);
          }),
      ),
      { seed: ROOT_ORDER_SEED, numRuns: PROPERTY_RUNS },
    );
  });

  it("changes placement state for every cumulative operation mutation", async () => {
    await withPage("commit-property-operations", async (page) => {
      const authorization = topLevelAuthorization(page, null);
      const placement = operations(1)[1] as Extract<
        CandidateOperation,
        { kind: "placeCandidateRoot" }
      >;
      const placementBinding = parseCandidatePlacementBinding({
        schemaVersion: 1,
        candidateId: "candidate-property",
        authorizationHash: authorization.authorizationHash,
        prePlacementSnapshotHash: SHA_A,
        rootBindings: [
          {
            candidateRootNodeId: "candidate-root",
            ordinal: 0,
            expectedRootHash: SHA_B,
          },
        ],
        placementOperationHash: hashCandidatePlacementOperations([placement]),
        postPlacementSnapshotHash: SHA_B,
      });
      const baselineInput = {
        graph: page.sceneGraph,
        logicalPageId: page.id,
        authorization,
        placementBinding,
        operations: operations(1),
      };
      const baseline = hashCandidateCommitPlacementState(baselineInput);

      fc.assert(
        fc.property(fc.integer({ min: 2, max: 100_000 }), (width) => {
          expect(
            hashCandidateCommitPlacementState({
              ...baselineInput,
              operations: operations(width),
            }),
          ).not.toBe(baseline);
        }),
        { seed: OPERATION_SEED, numRuns: PROPERTY_RUNS },
      );
    });
  });
});
