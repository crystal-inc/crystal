import type { Bounds } from '@repo/engine/geometry';

/** Authenticated checkpoint content and world geometry, never provider presence. */
export type CheckpointActivityNode = Readonly<{
  parentId: string | null;
  contentHash: string;
  bounds: Bounds;
  visible: boolean;
}>;

export type CheckpointActivityTarget = Readonly<{
  nodeId: string;
  bounds: Bounds;
  sequence: number;
}>;

export type CheckpointActivityTargets = Readonly<
  Record<string, CheckpointActivityTarget>
>;

type Checkpoint = Readonly<{
  runId: string;
  sequence: number;
  nodes?: Readonly<Record<string, CheckpointActivityNode>>;
}>;

/** Retain a region's last changed descendant until that region changes again. */
export function advanceCheckpointActivityTargets(
  previous:
    | (Checkpoint & Readonly<{ targets: CheckpointActivityTargets }>)
    | null,
  current: Checkpoint,
): CheckpointActivityTargets {
  const nodes = current.nodes ?? {};
  const sameRun = previous?.runId === current.runId;
  const before = sameRun ? (previous.nodes ?? {}) : {};
  const targets: Record<string, CheckpointActivityTarget> = {};
  if (sameRun) {
    for (const [regionId, target] of Object.entries(previous.targets)) {
      if (!nodes[regionId]?.visible || !nodes[target.nodeId]?.visible) continue;
      let ancestor: string | null = target.nodeId;
      while (ancestor !== null && ancestor !== regionId)
        ancestor = nodes[ancestor]?.parentId ?? null;
      if (ancestor === regionId) targets[regionId] = target;
    }
  }
  for (const [id, node] of Object.entries(nodes)) {
    if (!node.visible) continue;
    const prior = before[id];
    if (
      prior?.visible &&
      prior.contentHash === node.contentHash &&
      prior.bounds.x === node.bounds.x &&
      prior.bounds.y === node.bounds.y &&
      prior.bounds.width === node.bounds.width &&
      prior.bounds.height === node.bounds.height
    )
      continue;
    const target = Object.freeze({
      nodeId: id,
      bounds: node.bounds,
      sequence: current.sequence,
    });
    // Nodes are parent-first; later changed descendants supersede their wrappers.
    let ancestor: string | null = id;
    while (ancestor !== null) {
      const entry: CheckpointActivityNode | undefined = nodes[ancestor];
      if (!entry) break;
      targets[ancestor] = target;
      ancestor = entry.parentId;
    }
  }
  return Object.freeze(targets);
}
