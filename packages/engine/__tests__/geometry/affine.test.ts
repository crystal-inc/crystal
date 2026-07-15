import { describe, expect, it } from "vitest";
import { createStandaloneSceneGraph } from "../../src/testing";
import { createNode } from "../../src/nodes";
import { getNodeWorldAabb, nodeLocalAffine } from "../../src/geometry/affine";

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
});
