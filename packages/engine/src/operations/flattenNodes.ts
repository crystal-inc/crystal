import type { SceneGraphLike } from '../scene/SceneGraphLike';
import type { BaseNode, PathVertex, SubPath } from '../nodes/types';
import { createNode } from '../nodes/factory';
import { clonePaint } from '../nodes/clone';
import { getWorldTransform, getParentWorldOffset } from '../geometry';
import { booleanUnion, nodeToSubPaths, computeSubPathsBounds, normalizeSubPaths } from '../paths';

/**
 * Position a node's local-space subpaths into WORLD space.
 *
 * `nodeToSubPaths(node)` returns geometry in the node's OWN local frame (origin
 * at the node's top-left, i.e. `{x:0, y:0, width, height}`). To compose
 * operands in a common space we rotate each vertex about the node's local
 * center by its WORLD rotation, then translate by the node's WORLD `(x, y)`.
 *
 * This mirrors the renderer's `BooleanOperationShape.positionChildSubPaths`,
 * but uses `getWorldTransform` (the accumulated `{x, y, rotation}` through
 * ancestors) instead of the node's own immediate transform — so flatten works
 * for operands nested under (and offset by) different parents. It follows the
 * engine's additive world-transform model (ancestor rotations sum; child
 * positions are NOT rotated by ancestor rotation; scale fixed at 1).
 */
function positionNodeSubPathsToWorld(graph: SceneGraphLike, node: BaseNode): SubPath[] {
  const subPaths = nodeToSubPaths(node);
  if (subPaths.length === 0) return [];

  const world = getWorldTransform(graph, node.id);
  const t = node.components.transform;
  const rot = world.rotation ?? 0;
  const cx = t.width / 2;
  const cy = t.height / 2;
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);

  const place = (v: PathVertex): PathVertex => {
    let lx = v.x;
    let ly = v.y;
    if (rot !== 0) {
      const dx = v.x - cx;
      const dy = v.y - cy;
      lx = cx + dx * cos - dy * sin;
      ly = cy + dx * sin + dy * cos;
    }
    const rotateOffset = (h: { x: number; y: number } | null): { x: number; y: number } | null =>
      h === null ? null : { x: h.x * cos - h.y * sin, y: h.x * sin + h.y * cos };
    return {
      x: lx + world.x,
      y: ly + world.y,
      handleIn: rot !== 0 ? rotateOffset(v.handleIn) : v.handleIn,
      handleOut: rot !== 0 ? rotateOffset(v.handleOut) : v.handleOut,
      vertexType: v.vertexType,
    };
  };

  return subPaths.map((sp) => ({ closed: sp.closed, vertices: sp.vertices.map(place) }));
}

/**
 * Flatten `ids` into ONE `path` node — the boolean UNION of their geometry,
 * removing the source nodes.
 *
 * Behaviour:
 * 1. Each node's geometry is gathered as WORLD-positioned subPaths (via
 *    `positionNodeSubPathsToWorld`).
 * 2. `booleanUnion` merges all operands into a single silhouette.
 * 3. ONE `path` node is created at the union's world bounds origin (subPaths
 *    normalized to node-local), carrying the FIRST source node's fills/strokes
 *    (Figma keeps the top/first node's paint — mirrors the reference's
 *    `_flattenPlaceholder`, which copies `nodes[0].fills`), parented under the
 *    first node's parent.
 * 4. The source nodes are removed. Returns the new node id, or `null` when
 *    there is no geometry / no valid input.
 *
 * Fidelity caveat: `booleanUnion` (`paths/boolean.ts`) LINEARIZES bezier curves
 * at 16 samples/curve before the polygon clip, so a flattened ellipse/curved
 * path becomes a polygonal approximation — acceptable for a flattened
 * silhouette, but NOT a lossless vector merge.
 */
export function flattenNodes(graph: SceneGraphLike, ids: string[]): string | null {
  if (ids.length === 0) return null;

  const nodes: BaseNode[] = [];
  for (const id of ids) {
    const node = graph.getNode(id);
    if (!node) return null;
    nodes.push(node);
  }

  // Gather world-positioned operand geometry. Each entry is one node's
  // (possibly multi-) subPaths; drop nodes that contribute no geometry.
  const operands = nodes
    .map((node) => positionNodeSubPathsToWorld(graph, node))
    .filter((sp) => sp.length > 0);
  if (operands.length === 0) return null;

  const flat = operands.flat();
  // A single operand has nothing to union with — its positioned geometry IS the
  // result. `booleanUnion` also returns its input unchanged for < 2 subPaths.
  const merged = flat.length >= 2 ? booleanUnion(flat) : flat;
  if (merged.length === 0) return null;

  // Union world bounds → the path node's world origin. Normalize the subPaths
  // to node-local space (origin at 0,0).
  const bounds = computeSubPathsBounds(merged);
  const localSubPaths = merged.map((sp) => ({
    closed: sp.closed,
    vertices: sp.vertices.map((v) => ({ ...v })),
  }));
  normalizeSubPaths(localSubPaths, bounds);

  // Carry the FIRST source node's paint (Figma keeps the top node's fills/strokes).
  const first = nodes[0]!;
  const fills = first.components.fills
    ? { fills: first.components.fills.fills.map((f) => ({ ...f, paint: clonePaint(f.paint) })) }
    : undefined;
  const strokes = first.components.strokes
    ? { strokes: first.components.strokes.strokes.map((s) => ({ ...s, paint: clonePaint(s.paint) })) }
    : undefined;

  const parentId = first.parentId ?? null;
  const parentOffset = getParentWorldOffset(graph, parentId);

  const created = createNode('path', {
    transform: {
      x: bounds.minX - parentOffset.x,
      y: bounds.minY - parentOffset.y,
      width: bounds.maxX - bounds.minX,
      height: bounds.maxY - bounds.minY,
    },
    path: { subPaths: localSubPaths, fillRule: 'nonzero' },
    ...(fills && { fills }),
    ...(strokes && { strokes }),
  });
  created.name = 'Flatten';

  graph.batchUpdate(() => {
    graph.addNode(created, parentId);
    for (const node of nodes) {
      graph.removeNode(node.id);
    }
  });

  return created.id;
}
