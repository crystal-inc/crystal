import { describe, expect, it } from "vitest";
import { createStandaloneSceneGraph } from "../../src/testing";
import { createNode } from "../../src/nodes";
import type { BaseNode } from "../../src/nodes";
import type { SceneGraphLike } from "../../src/scene";
import {
  IDENTITY_AFFINE,
  getNodeWorldAabb,
  nodeLocalAffine,
  nodeWorldAffine,
  type Affine2D,
} from "../../src/geometry/affine";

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

    expect(getNodeWorldAabb(graph, child.id)).toEqual({
      x: 80,
      y: 150,
      width: 20,
      height: 80,
    });
  });

  it("throws a descriptive invariant error for cyclic parent links", () => {
    const firstNode = createNode("frame");
    const secondNode = createNode("frame");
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

    expect(getNodeWorldAabb(graph, child.id)).toEqual({
      x: 80,
      y: 30,
      width: 20,
      height: 10,
    });
  });

  it("exposes affine matrix fields as readonly", () => {
    const matrix: Affine2D = IDENTITY_AFFINE;
    if (false) {
      // @ts-expect-error Affine matrices are immutable values.
      matrix.a = 2;
    }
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
});
