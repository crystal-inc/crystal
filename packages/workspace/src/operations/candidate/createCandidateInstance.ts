import { createNode, type BaseNode } from "@repo/engine/nodes";
import type { SceneGraph } from "@repo/engine/scene";

export interface PreparedCandidateInstance {
  readonly nodeId: string;
  readonly componentSetId: string;
  readonly componentSetName: string;
  readonly activeVariantId: string;
  readonly width: number;
  readonly height: number;
}

/**
 * Build the node one candidate instance materializes to, WITHOUT touching a
 * graph. Validation reads it to answer structural questions about the instance
 * (what it may hold, what may be placed under it) against exactly the node the
 * commit will insert — one builder, so the two passes cannot diverge.
 */
export function buildCandidateInstanceNode(
  prepared: PreparedCandidateInstance,
): BaseNode {
  const instance = createNode("frame", {
    transform: {
      x: 0,
      y: 0,
      width: prepared.width,
      height: prepared.height,
      rotation: 0,
    },
    fills: { fills: [] },
    instance: {
      mainComponentId: prepared.componentSetId,
      activeVariantId: prepared.activeVariantId,
    },
  });
  instance.id = prepared.nodeId;
  instance.name = prepared.componentSetName;
  return instance;
}

/**
 * Materialize one candidate instance from a definition prepared during the
 * immutable validation phase. This operation intentionally performs no live
 * component lookup, so validation and execution cannot observe different
 * component definitions.
 */
export function createCandidateInstance(
  graph: SceneGraph,
  prepared: PreparedCandidateInstance,
): void {
  graph.addNode(buildCandidateInstanceNode(prepared), null);
}
