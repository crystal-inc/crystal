import type { SceneGraph } from "@repo/engine/scene";
import { encodeNativeSceneSnapshot } from "@repo/engine/serialization";
import { hashCanonicalJsonValue } from "@repo/shared";
import {
  CandidateAuthorityError,
  type NativePatchPreconditionV1,
} from "./candidateAuthority";

function sameIdSet(
  actual: readonly string[],
  expected: readonly string[],
): boolean {
  if (actual.length !== expected.length) return false;
  const seen = new Set(actual);
  if (seen.size !== actual.length) return false;
  return expected.every((id) => seen.has(id));
}

/**
 * §20.3:3369 — "Base/source map hashes and preconditions must match before
 * apply." Every precondition is an equality against the hydrated frozen graph,
 * so a patch authored against a stale parent is refused rather than applied to
 * whatever the target happens to be now.
 *
 * The snapshot is encoded ONCE and indexed, because `node-hash` preconditions
 * arrive in batches and re-encoding per precondition would be O(n * scene).
 */
export function assertPatchPreconditions(
  graph: SceneGraph,
  preconditions: readonly NativePatchPreconditionV1[],
  sourceMap: ReadonlyMap<string, readonly string[]>,
): void {
  if (preconditions.length === 0) return;

  let nodeHashes: Map<string, string> | null = null;
  const hashOf = (nodeId: string): string | undefined => {
    if (nodeHashes === null) {
      nodeHashes = new Map();
      for (const node of encodeNativeSceneSnapshot(graph, graph.getRootIds())
        .nodes) {
        nodeHashes.set(node.id, hashCanonicalJsonValue(node));
      }
    }
    return nodeHashes.get(nodeId);
  };

  for (const precondition of preconditions) {
    switch (precondition.kind) {
      case "node-hash": {
        const actual = hashOf(precondition.nodeId);
        if (actual === undefined) {
          throw new CandidateAuthorityError(
            null,
            `Precondition node "${precondition.nodeId}" does not exist in the frozen scene`,
          );
        }
        if (actual !== precondition.expectedHash) {
          throw new CandidateAuthorityError(
            null,
            `Precondition failed: node "${precondition.nodeId}" has changed since the patch was authored`,
          );
        }
        break;
      }
      case "parent": {
        const node = graph.getNode(precondition.nodeId);
        if (!node) {
          throw new CandidateAuthorityError(
            null,
            `Precondition node "${precondition.nodeId}" does not exist in the frozen scene`,
          );
        }
        if (node.parentId !== precondition.expectedParentId) {
          throw new CandidateAuthorityError(
            null,
            `Precondition failed: node "${precondition.nodeId}" is no longer parented to "${precondition.expectedParentId}"`,
          );
        }
        break;
      }
      case "source-map": {
        const actual = sourceMap.get(precondition.sourceNodeId);
        if (actual === undefined) {
          throw new CandidateAuthorityError(
            null,
            `Precondition failed: the parent source map has no entry for "${precondition.sourceNodeId}"`,
          );
        }
        if (!sameIdSet(actual, precondition.expectedNativeNodeIds)) {
          throw new CandidateAuthorityError(
            null,
            `Precondition failed: source node "${precondition.sourceNodeId}" no longer maps to the expected native nodes`,
          );
        }
        break;
      }
    }
  }
}
