import { createNode } from "@repo/engine/nodes";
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
 * Materialize one candidate instance from a definition prepared during the
 * immutable validation phase. This operation intentionally performs no live
 * component lookup, so validation and execution cannot observe different
 * component definitions.
 */
export function createCandidateInstance(
  graph: SceneGraph,
  prepared: PreparedCandidateInstance,
): void {
  const instance = createNode("frame", {
    transform: {
      x: 0,
      y: 0,
      width: prepared.width,
      height: prepared.height,
    },
    fills: { fills: [] },
    instance: {
      mainComponentId: prepared.componentSetId,
      activeVariantId: prepared.activeVariantId,
    },
  });
  instance.id = prepared.nodeId;
  instance.name = prepared.componentSetName;
  graph.addNode(instance, null);
}
