import {
  getNodeRotatedVisualBounds,
  nodeLocalAffine,
  SpatialIndex,
  type Bounds,
} from '@repo/engine/geometry';
import { isCurrentFlexFlowChild } from '@repo/engine/layout';
import { getParentingConfig, type BaseNode } from '@repo/engine/nodes';
import { visitSceneHierarchy, type SceneGraphLike } from '@repo/engine/scene';
import { collectFlexAllocationBranches } from '../../../render-core/delta/flexAllocationBranches';
import { projectWireAutoLayout } from '../../../render-core/delta/projectWireAutoLayout';
import { projectedSceneGraph } from '../../../rendering/helpers/projectedSceneGraph';

function canHug(node: BaseNode): boolean {
  const sizing = node.components.children?.flexLayout?.sizing;
  return sizing?.horizontal === 'hug' || sizing?.vertical === 'hug';
}

export interface AutoLayoutDepartureProjection {
  readonly graph: SceneGraphLike;
  readonly affects: (id: string) => boolean;
  readonly query: (bounds: Bounds) => readonly string[];
}

/** Use the canvas's flex projection for the branches affected by departures.
 * Skip fixed sources without moving drop targets unless their items can snap. */
export function projectAutoLayoutDeparture(
  graph: SceneGraphLike,
  sourceParents: ReadonlySet<string>,
  { includeFixed = false }: { readonly includeFixed?: boolean } = {},
): AutoLayoutDepartureProjection | null {
  const containers = new Map<string, BaseNode>();
  for (const sourceId of sourceParents) {
    const source = graph.getNode(sourceId);
    if (!source?.components.children?.flexLayout) continue;
    if (
      !includeFixed &&
      !canHug(source) &&
      !graph
        .getChildren(sourceId)
        .some(
          (child) =>
            isCurrentFlexFlowChild(child) &&
            getParentingConfig(child).acceptsChildren,
        )
    )
      continue;
    for (
      let node: BaseNode | null = source;
      node;
      node = graph.getParent(node.id)
    ) {
      if (!node.components.children?.flexLayout || containers.has(node.id))
        break;
      containers.set(node.id, node);
      // Higher flex parents can reposition siblings or reallocate a Fill axis.
      if (!canHug(node) || !isCurrentFlexFlowChild(node)) break;
    }
  }
  if (containers.size === 0) return null;

  try {
    const branches = collectFlexAllocationBranches(containers.values(), (id) =>
      graph.getChildren(id),
    );
    const input = Array.from(branches.values(), ({ container }) => container);
    const projection = projectWireAutoLayout(input, graph, undefined);
    if (!projection.converged) return null;
    const settled = projectedSceneGraph(
      graph,
      (id) => projection.nodes.get(id) ?? graph.getNode(id),
    );
    const changed = new Set<string>();
    const moved: string[] = [];
    const bounds: [string, Bounds][] = [];
    const indexNode = (node: BaseNode) => {
      if (getParentingConfig(node).acceptsChildren) {
        bounds.push([node.id, getNodeRotatedVisualBounds(settled, node.id)]);
      }
    };
    for (const [id, node] of projection.nodes) {
      const previous = graph.getNode(id);
      if (!previous) continue;
      const { x, y, width, height } = node.components.transform;
      const transform = previous.components.transform;
      if (
        x !== transform.x ||
        y !== transform.y ||
        width !== transform.width ||
        height !== transform.height
      ) {
        changed.add(id);
        indexNode(node);
        const before = nodeLocalAffine(previous);
        const after = nodeLocalAffine(node);
        if (before.tx !== after.tx || before.ty !== after.ty) moved.push(id);
      }
    }
    // The main index contains authored bounds. A sibling or its descendant may
    // now be somewhere that index would prune. Descend only when an ancestor
    // moved: resizing around an unchanged origin leaves its children in place.
    const visited = new Set<string>();
    visitSceneHierarchy(moved, (id) => {
      if (visited.has(id)) return;
      visited.add(id);
      const node = settled.getNode(id);
      if (!node) return;
      if (!changed.has(id)) indexNode(node);
      return settled.getChildIds(id);
    });
    const index = new SpatialIndex();
    index.bulkLoad(bounds);
    return {
      graph: settled,
      affects: (id) => changed.has(id) || visited.has(id) || branches.has(id),
      query: (window) => index.search(window),
    };
  } catch {
    // The existing insertion path retains its authored fallback on invalid geometry.
    return null;
  }
}
