import { fc } from "@fast-check/vitest";
import {
  encodeNativeSceneSnapshot,
  hashNativeSceneSnapshot,
} from "@repo/engine/serialization";
import type { CandidateOperation } from "../../../../src/operations/candidate/candidateOperation";
import {
  applyCandidateOperations,
  createCandidateImmutableResourceContext,
} from "../../../../src/operations/candidate/applyCandidateOperations";
import { WorkspaceTesting } from "../../../../src/testing";
import { candidateNode, EMPTY_RESOURCE_BUNDLE } from "../_fixtures";

const EMPTY_SNAPSHOT = { schemaVersion: 1 as const, nodes: [], rootIds: [] };

/**
 * A forest of insertNode operations, parents always before children. Ids are
 * drawn from the generated shape so the SAME batch is replayable — an arbitrary
 * that minted ids at generation time would make every replay trivially equal.
 */
export function candidateBatchArbitrary(): fc.Arbitrary<
  readonly CandidateOperation[]
> {
  return fc
    .array(
      fc.record({
        type: fc.constantFrom(
          "rect" as const,
          "frame" as const,
          "ellipse" as const,
        ),
        attachToPrevious: fc.boolean(),
      }),
      { minLength: 1, maxLength: 8 },
    )
    .map((entries) => {
      const operations: CandidateOperation[] = [];
      const frameIds: string[] = [];
      entries.forEach((entry, position) => {
        const id = `n-${position}`;
        const parentId =
          entry.attachToPrevious && frameIds.length > 0
            ? frameIds[frameIds.length - 1]!
            : null;
        operations.push({
          kind: "insertNode",
          node: candidateNode(id, entry.type, parentId),
        });
        if (entry.type === "frame") frameIds.push(id);
      });
      return operations;
    });
}

/** The scene a replay produced: the snapshot itself plus its content hash. */
export interface ReplayOutcome {
  readonly hash: string;
  readonly nodeIds: readonly string[];
  readonly rootIds: readonly string[];
}

/** Apply a batch to a fresh isolated workspace and return the resulting snapshot hash. */
export async function replayOnce(
  operations: readonly CandidateOperation[],
): Promise<string> {
  return (await replayOnceDetailed(operations)).hash;
}

/**
 * The same replay, but keeping the ids the snapshot carried. Determinism
 * failures are almost always an id or an ordering difference, and a bare hash
 * cannot say which — so the diagnostic detail is produced by the SAME code path
 * the assertion runs on rather than by a separate debug helper.
 */
export async function replayOnceDetailed(
  operations: readonly CandidateOperation[],
): Promise<ReplayOutcome> {
  const workspace = await WorkspaceTesting.open({
    workspaceId: `replay-${crypto.randomUUID()}`,
  });
  try {
    const page = workspace.getPages()[0]!;
    const result = await applyCandidateOperations({
      workspace,
      page,
      resources: createCandidateImmutableResourceContext({
        snapshot: EMPTY_SNAPSHOT,
        resources: EMPTY_RESOURCE_BUNDLE,
      }),
      operations,
    });
    if (!result.ok) {
      throw new Error(
        `replay failed: ${result.diagnostics.map((d) => d.message).join("; ")}`,
      );
    }
    // Roots are read back from the GRAPH, not from the plan's declared roots:
    // sibling order lives in the jittered `sys:index`, and reading it back is
    // what would expose an ordering difference that a batch-derived root list
    // would hide.
    const snapshot = encodeNativeSceneSnapshot(
      page.sceneGraph,
      page.sceneGraph.getRootIds(),
    );
    return {
      hash: hashNativeSceneSnapshot(snapshot),
      nodeIds: snapshot.nodes.map(({ id }) => id),
      rootIds: [...snapshot.rootIds],
    };
  } finally {
    await workspace.destroy();
  }
}
