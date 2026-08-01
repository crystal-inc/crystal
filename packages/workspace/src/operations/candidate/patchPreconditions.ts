import type { SceneGraph } from "@repo/engine/scene";
import {
  encodeNativeSceneSnapshot,
  nativeSceneSnapshotIdentityValue,
} from "@repo/engine/serialization";
import { hashCanonicalJsonValue } from "@repo/shared";
import {
  CandidateAuthorityError,
  type NativePatchPreconditionV1,
} from "./candidateAuthority";
import {
  candidateSourceMapEntry,
  type CandidateSourceMapProjectionV1,
} from "./candidateSourceMap";

/**
 * Set equality over two UNTRUSTED id lists. Both sides must be duplicate-free:
 * `expectedNativeNodeIds` arrives from candidate input and `requireStringArray`
 * does not de-duplicate, so without the `expected` guard a batch authoring
 * `["X", "X"]` would satisfy any two-element mapping containing `X` — a
 * duplicate standing in for a member that is actually missing.
 *
 * The two guards are deliberately symmetric even though, given the length check,
 * the `expected` guard alone is already sufficient: if `expected` is
 * duplicate-free and every one of its ids is in `seen`, then
 * `seen.size >= expected.length === actual.length`, so `actual` cannot hold a
 * duplicate either. Stating the invariant on both sides keeps the predicate
 * readable as "both lists are duplicate-free and describe the same set" rather
 * than relying on that argument.
 */
function sameIdSet(
  actual: readonly string[],
  expected: readonly string[],
): boolean {
  if (actual.length !== expected.length) return false;
  const seen = new Set(actual);
  if (seen.size !== actual.length) return false;
  const want = new Set(expected);
  if (want.size !== expected.length) return false;
  return expected.every((id) => seen.has(id));
}

/**
 * The identity projection keeps every node's `id` and drops only gradient stop
 * ids, so it indexes exactly like the raw snapshot. `nativeSceneSnapshotIdentityValue`
 * returns `unknown` deliberately — it exists to be HASHED, not read — so this
 * is the one place that names the shape it needs from it.
 */
type IdentitySnapshot = { readonly nodes: readonly { readonly id: string }[] };

/**
 * §20.3:3369 — "Base/source map hashes and preconditions must match before
 * apply." Every precondition is an equality against the hydrated frozen graph,
 * so a patch authored against a stale parent is refused rather than applied to
 * whatever the target happens to be now.
 *
 * The snapshot is encoded ONCE and indexed, because `node-hash` preconditions
 * arrive in batches and re-encoding per precondition would be O(n * scene).
 *
 * Node digests are taken over `nativeSceneSnapshotIdentityValue`, the engine's
 * documented snapshot identity — gradient stop ids excluded. Hashing the raw
 * node would make a precondition sensitive to a non-semantic id and invent a
 * third hash recipe the producer would have to mirror.
 */
export function assertPatchPreconditions(
  graph: SceneGraph,
  preconditions: readonly NativePatchPreconditionV1[],
  sourceMap: CandidateSourceMapProjectionV1,
): void {
  if (preconditions.length === 0) return;

  let nodeHashes: Map<string, string> | null = null;
  const hashOf = (nodeId: string): string | undefined => {
    if (nodeHashes === null) {
      // Encoding rejects a scene that exceeds the snapshot limits (too many
      // roots/nodes, depth overflow, dangling component reference) with a plain
      // `Error`. That is a scene the precondition pass cannot evaluate, not a
      // failed precondition — surface it as the typed failure the executor
      // already handles rather than letting an opaque Error escape.
      let identity: IdentitySnapshot;
      try {
        identity = nativeSceneSnapshotIdentityValue(
          encodeNativeSceneSnapshot(graph, graph.getRootIds()),
        ) as IdentitySnapshot;
      } catch (cause) {
        throw new CandidateAuthorityError(
          null,
          `Preconditions cannot be evaluated: the frozen scene could not be encoded (${
            cause instanceof Error ? cause.message : String(cause)
          })`,
        );
      }
      nodeHashes = new Map();
      for (const node of identity.nodes) {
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
        const actual = candidateSourceMapEntry(
          sourceMap,
          precondition.sourceNodeId,
        );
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
      default: {
        // A fourth precondition kind must not fall through silently — an
        // unhandled kind in a trust-boundary check is an UNENFORCED
        // precondition. `void` return means TypeScript would not flag it
        // without this.
        const _exhaustive: never = precondition;
        throw new CandidateAuthorityError(
          null,
          `Unknown precondition kind "${String(
            (_exhaustive as { kind?: unknown }).kind,
          )}"`,
        );
      }
    }
  }
}
