import { assignNumberedNodeNames } from './assignNumberedNodeNames';
import { nodeWorldAffine, mapAffinePoint, invertAffine } from '../geometry';
import type { Affine2D } from '../geometry';
import { createNode } from '../nodes/factory';
import { cloneNode } from '../nodes/clone';
import { canAcceptChildInGraph } from '../nodes/typeConfig/accessors';
import type { PathVertex, SubPath } from '../nodes/types';
import {
  booleanExclude,
  booleanIntersect,
  booleanSubtract,
  booleanUnion,
  computeSubPathsBounds,
  nodeToSubPaths,
  normalizeSubPaths,
} from '../paths';
import type { SceneGraphLike } from '../scene/SceneGraphLike';

/** The four boolean shape operations, in the order a designer names them. */
export type PathCombineOperation =
  | 'union'
  | 'subtract'
  | 'intersect'
  | 'exclude';

/**
 * Combine several nodes into ONE `path` node carrying the boolean result of
 * their geometry, and remove the originals.
 *
 * This is DESTRUCTIVE: the operands are consumed, so the result cannot be taken
 * apart or re-operated afterwards. A non-destructive boolean container, where
 * the operands stay editable children and the silhouette is recomputed at draw
 * time, is a different node type this engine does not have.
 *
 * Placement follows the FIRST id: the result is parented under that node's
 * parent and inherits its fills and strokes, which is what a designer expects
 * when combining a stack (the top shape's paint survives). `subtract` also reads
 * order from it — everything after the first is cut OUT of the first. Geometry
 * is combined in WORLD space and mapped back into the parent's local space, so
 * operands under different parents still combine where they visually overlap.
 *
 * Returns the new node's id, or `null` when the input is empty, an id does not
 * resolve, or the operation leaves no geometry (subtracting a shape from itself
 * legitimately produces nothing).
 *
 * **Fidelity:** the boolean runs on flattened polygons, so curved operands come
 * back as polygonal silhouettes.
 *
 * @remarks
 * The mutations run in one `batchUpdate`, so the whole combine is a single
 * shadow rebuild. Wrap the call in `doc.atomic(...)` for a single undo entry.
 */
export function combineNodesAsPath(
  graph: SceneGraphLike,
  ids: readonly string[],
  operation: PathCombineOperation,
): string | null {
  if (ids.length === 0) return null;

  const nodes = ids.map((id) => graph.getNode(id));
  if (nodes.some((node) => node == null)) return null;

  // One group per operand node: `subtract` needs to know which sub-paths belong
  // to the shape being cut and which to the cutters, and a node may contribute
  // several sub-paths (a path with holes, a multi-contour glyph).
  const worldGroups = nodes.map((node) => {
    const world = nodeWorldAffine(graph, node!.id);
    return nodeToSubPaths(node!).map((subPath) => mapSubPath(subPath, world));
  });
  if (worldGroups.every((group) => group.length === 0)) return null;

  const combined = applyOperation(worldGroups, operation);
  if (combined.length === 0) return null;

  // The result is stored in its parent's local space, so the world geometry is
  // mapped back through the parent's own affine before it is boxed.
  const first = nodes[0]!;
  const parentId = first.parentId;
  const toParentLocal =
    parentId == null ? null : invertAffine(nodeWorldAffine(graph, parentId));
  const localSubPaths = toParentLocal
    ? combined.map((subPath) => mapSubPath(subPath, toParentLocal))
    : combined;

  const bounds = computeSubPathsBounds(localSubPaths);
  normalizeSubPaths(localSubPaths, bounds);

  // Paint is taken off an INDEPENDENT clone of the first node rather than read
  // straight from it, so the fill/stroke deep-copy rules (per-side weights, dash
  // arrays, image handles) stay in `cloneNode` instead of being restated here.
  const paintSource = cloneNode(first, 'independent').components;

  const result = createNode('path', {
    transform: {
      x: bounds.minX,
      y: bounds.minY,
      width: bounds.maxX - bounds.minX,
      height: bounds.maxY - bounds.minY,
      rotation: 0,
    },
    path: { subPaths: localSubPaths, fillRule: 'nonzero' },
    ...(paintSource.fills && { fills: paintSource.fills }),
    ...(paintSource.strokes && { strokes: paintSource.strokes }),
  });

  // The graph writes whatever parent link it is handed, so the placement is
  // checked here. Inheriting the first operand's parent is not proof the RESULT
  // belongs there: a `path` is a different type from what was selected, and that
  // parent may be a read-only instance. Root (`null`) restricts nothing.
  //
  // Checked before any mutation, so a rejected combine leaves the operands
  // exactly as they were rather than consuming them for nothing.
  const parent = parentId != null ? graph.getNode(parentId) : null;
  if (parent != null && !canAcceptChildInGraph(graph, parent, result)) {
    return null;
  }

  graph.batchUpdate(() => {
    assignNumberedNodeNames(graph, [result]);
    graph.addNode(result, parentId);
    for (const node of nodes) graph.removeNode(node!.id);
  });

  return result.id;
}

/**
 * Merge several nodes into ONE `path` node carrying the UNION of their geometry.
 * The flatten verb, spelled as the boolean it is.
 */
export function flattenNodes(
  graph: SceneGraphLike,
  ids: readonly string[],
): string | null {
  return combineNodesAsPath(graph, ids, 'union');
}

function applyOperation(
  groups: readonly SubPath[][],
  operation: PathCombineOperation,
): SubPath[] {
  if (operation === 'subtract') {
    // Everything after the first operand is cut out of it, one cutter at a
    // time — `booleanSubtract` works on a single base/clip pair, so a base that
    // splits into several pieces carries all of them into the next round.
    let current = groups[0] ?? [];
    for (const cutters of groups.slice(1)) {
      for (const cutter of cutters) {
        current = current.flatMap((base) => booleanSubtract(base, cutter));
        if (current.length === 0) return [];
      }
    }
    return current;
  }

  const all = groups.flat();
  if (all.length < 2) return all;
  if (operation === 'intersect') return booleanIntersect(all);
  if (operation === 'exclude') return booleanExclude(all);
  return booleanUnion(all);
}

/** Map a sub-path's vertices AND their bezier handles through `matrix`. */
function mapSubPath(subPath: SubPath, matrix: Affine2D): SubPath {
  return {
    closed: subPath.closed,
    vertices: subPath.vertices.map((vertex): PathVertex => {
      const point = mapAffinePoint(matrix, { x: vertex.x, y: vertex.y });
      return {
        ...vertex,
        x: point.x,
        y: point.y,
        // Handles are offsets from their vertex, so they carry the matrix's
        // linear part only — mapping them as points would add the translation
        // twice.
        ...(vertex.handleIn && {
          handleIn: mapOffset(matrix, vertex.handleIn),
        }),
        ...(vertex.handleOut && {
          handleOut: mapOffset(matrix, vertex.handleOut),
        }),
      };
    }),
  };
}

function mapOffset(
  matrix: Affine2D,
  offset: { x: number; y: number },
): { x: number; y: number } {
  return {
    x: matrix.a * offset.x + matrix.c * offset.y,
    y: matrix.b * offset.x + matrix.d * offset.y,
  };
}
