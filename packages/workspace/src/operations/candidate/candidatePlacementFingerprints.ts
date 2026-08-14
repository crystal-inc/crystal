import {
  encodeNativeSceneSnapshot,
  hashNativeSceneSnapshot,
} from "@repo/engine/serialization";
import type { SceneGraphLike } from "@repo/engine/scene";
import { hashCanonicalJsonValue } from "@repo/shared";
import type { PlaceCandidateRootOperation } from "./candidatePlacementContracts";

function sceneGraphForNativeSnapshot(graph: SceneGraphLike): Parameters<
  typeof encodeNativeSceneSnapshot
>[0] {
  return graph as Parameters<typeof encodeNativeSceneSnapshot>[0];
}

export function hashPlacementPageRoots(
  pageId: string,
  rootIds: readonly string[],
): string {
  return hashCanonicalJsonValue({ pageId, rootIds });
}

export function hashPlacementParentRecord(
  graph: SceneGraphLike,
  parentId: string,
): string {
  if (!graph.getNode(parentId)) throw new Error(`Missing placement parent "${parentId}"`);
  const snapshot = encodeNativeSceneSnapshot(
    sceneGraphForNativeSnapshot(graph),
    graph.getRootIds(),
  );
  const parent = snapshot.nodes.find((node) => node.id === parentId);
  if (!parent) throw new Error(`Missing serialized placement parent "${parentId}"`);
  return hashCanonicalJsonValue(parent);
}

export function hashPlacementSiblingOrder(
  parentId: string,
  childIds: readonly string[],
): string {
  return hashCanonicalJsonValue({ parentId, childIds });
}

export function hashCandidateRootSubtree(
  graph: SceneGraphLike,
  rootId: string,
): string {
  if (!graph.getNode(rootId)) throw new Error(`Missing candidate root "${rootId}"`);
  if (graph.getParent(rootId) !== null) {
    throw new Error(`Candidate root "${rootId}" is not currently a scene root`);
  }
  return hashNativeSceneSnapshot(
    encodeNativeSceneSnapshot(sceneGraphForNativeSnapshot(graph), [rootId]),
  );
}

export function hashCandidatePlacementOperations(
  operations: readonly PlaceCandidateRootOperation[],
): string {
  return hashCanonicalJsonValue(operations);
}
