import { describe, expect, it } from "vitest";
import { createStandaloneSceneGraph } from "../../src/testing";
import { createNode } from "../../src/nodes";
import type { BaseNode } from "../../src/nodes";
import type { SceneGraphLike } from "../../src/scene";
import type { Bounds } from "../../src/geometry";
import {
  IDENTITY_AFFINE,
  invertAffine,
  mapAffineVector,
  mapAffinePoint,
  nodeLocalAffine,
  nodeWorldAffine,
  type Affine2D,
} from "../../src/geometry/affine";

/**
 * Test-local world AABB: map the node's four local corners
 * `(0,0),(w,0),(w,h),(0,h)` through its composed `nodeWorldAffine`, then take the
 * axis-aligned min/max. Re-derives the affine-composition coverage that the
 * removed `getNodeWorldAabb` helper used to exercise, independent of any product
 * geometry helper.
 */
function worldAabb(graph: SceneGraphLike, id: string): Bounds {
  const node = graph.getNode(id)!;
  const { width, height } = node.components.transform;
  const matrix = nodeWorldAffine(graph, id);
  const corners = [
    mapAffinePoint(matrix, { x: 0, y: 0 }),
    mapAffinePoint(matrix, { x: width, y: 0 }),
    mapAffinePoint(matrix, { x: width, y: height }),
    mapAffinePoint(matrix, { x: 0, y: height }),
  ];
  const xs = corners.map((point) => point.x);
  const ys = corners.map((point) => point.y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const maxX = Math.max(...xs);
  const maxY = Math.max(...ys);
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

function graphWithNodes(nodes: readonly BaseNode[]): SceneGraphLike {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  return {
    getNode: (id: string) => byId.get(id),
    getAncestors: () => {
      throw new Error("nodeWorldAffine must own parent traversal");
    },
  } as unknown as SceneGraphLike;
}

describe("canonical affine geometry", () => {
  it("matches render-core D10 local affine order", () => {
    const node = createNode("rect", {
      transform: {
        x: 10,
        y: 20,
        width: 80,
        height: 40,
        rotation: 90,
        flipHorizontal: true,
      },
    });
    expect(nodeLocalAffine(node)).toEqual({
      a: 0,
      b: -1,
      c: -1,
      d: 0,
      tx: 70,
      ty: 80,
    });
  });

  it("rotates a child position through its parent matrix", () => {
    const graph = createStandaloneSceneGraph();
    const parent = createNode("frame", {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 90 },
    });
    const child = createNode("rect", {
      transform: { x: 150, y: 0, width: 80, height: 20, rotation: 0 },
    });
    graph.addNode(parent);
    graph.addNode(child, parent.id);

    expect(worldAabb(graph, child.id)).toEqual({
      x: 80,
      y: 150,
      width: 20,
      height: 80,
    });
  });

  it("throws a descriptive invariant error for cyclic parent links", () => {
    const firstNode = createNode("frame", { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const secondNode = createNode("frame", { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const first = {
      ...firstNode,
      id: "first",
      parentId: "second",
    };
    const second = {
      ...secondNode,
      id: "second",
      parentId: "first",
    };
    const graph = graphWithNodes([first, second]);

    expect(() => nodeWorldAffine(graph, first.id)).toThrowError(
      "nodeWorldAffine('first'): cycle detected at node 'first'",
    );
  });

  it("composes a deep parent chain in intrinsic root-to-child order", () => {
    const grandparent = {
      ...createNode("frame", {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 90 },
      }),
      id: "grandparent",
      parentId: null,
    };
    const parent = {
      ...createNode("frame", {
        transform: { x: 20, y: 0, width: 40, height: 40, rotation: 0 },
      }),
      id: "parent",
      parentId: grandparent.id,
    };
    const child = {
      ...createNode("rect", {
        transform: { x: 10, y: 0, width: 10, height: 20, rotation: 0 },
      }),
      id: "child",
      parentId: parent.id,
    };
    const byId = new Map(
      [grandparent, parent, child].map((node) => [node.id, node]),
    );
    const graph = {
      getNode: (id: string) => byId.get(id),
      // SceneGraphLike does not define ancestor ordering. A canonical affine
      // traversal must derive order from parentId instead of trusting this.
      getAncestors: () => [grandparent, parent],
    } as unknown as SceneGraphLike;

    expect(worldAabb(graph, child.id)).toEqual({
      x: 80,
      y: 30,
      width: 20,
      height: 10,
    });
  });

  it("exposes affine matrix fields as readonly", () => {
    const matrix: Affine2D = IDENTITY_AFFINE;
    const invalidMutation = (value: Affine2D): void => {
      // @ts-expect-error Affine matrices are immutable values.
      value.a = 2;
    };
    expect(typeof invalidMutation).toBe("function");
    expect(matrix.a).toBe(1);
  });

  it("freezes the shared identity matrix at runtime", () => {
    expect(Object.isFrozen(IDENTITY_AFFINE)).toBe(true);
    expect(() => Object.assign(IDENTITY_AFFINE, { a: 2 })).toThrowError(
      TypeError,
    );
    expect(IDENTITY_AFFINE).toEqual({
      a: 1,
      b: 0,
      c: 0,
      d: 1,
      tx: 0,
      ty: 0,
    });
  });

  it("maps a world translation vector back through a rotated parent affine", () => {
    const parent = createNode("frame", {
      transform: {
        x: 125,
        y: -40,
        width: 200,
        height: 120,
        rotation: 37,
        flipHorizontal: true,
      },
    });
    const parentAffine = nodeLocalAffine(parent);
    const worldDelta = { x: 91.25, y: -47.75 };

    const localDelta = mapAffineVector(
      invertAffine(parentAffine),
      worldDelta,
    );

    expect(mapAffineVector(parentAffine, localDelta).x).toBeCloseTo(
      worldDelta.x,
      12,
    );
    expect(mapAffineVector(parentAffine, localDelta).y).toBeCloseTo(
      worldDelta.y,
      12,
    );
  });
});
