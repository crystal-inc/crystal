import { describe, expect, it } from "vitest";
import { parseCandidateOperations } from "../../../src/operations/candidate";

function insertNodeOp(components: Record<string, unknown>) {
  return [
    {
      kind: "insertNode",
      node: {
        id: "n1",
        type: "star",
        name: "Star",
        parentId: null,
        components: {
          transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
          appearance: {
            opacity: 1,
            visible: true,
            locked: false,
            blendMode: "normal",
          },
          ...components,
        },
      },
    },
  ];
}

describe("candidate operations — radial shapes", () => {
  it("accepts a star node carrying a radialShape component", () => {
    const ops = parseCandidateOperations(
      insertNodeOp({ radialShape: { pointCount: 5, innerRatio: 0.4 } }),
    );
    expect(ops).toHaveLength(1);
    const [op] = ops;
    expect(op!.kind).toBe("insertNode");
    if (op!.kind === "insertNode") {
      expect(op!.node.components.radialShape).toEqual({
        pointCount: 5,
        innerRatio: 0.4,
      });
    }
  });

  it("accepts a polygon radialShape without innerRatio", () => {
    const ops = parseCandidateOperations(
      insertNodeOp({ radialShape: { pointCount: 6 } }),
    );
    const [op] = ops;
    if (op!.kind === "insertNode") {
      expect(op!.node.components.radialShape).toEqual({ pointCount: 6 });
    }
  });

  it("still rejects a genuinely unknown component key", () => {
    expect(() =>
      parseCandidateOperations(insertNodeOp({ bogusComponent: {} })),
    ).toThrow(/unknown field "bogusComponent"/);
  });

  it("rejects a point count outside the persisted range", () => {
    expect(() =>
      parseCandidateOperations(insertNodeOp({ radialShape: { pointCount: 2 } })),
    ).toThrow(/radialShape\.pointCount/);
  });

  it("accepts an updateComponent patch targeting radialShape", () => {
    const ops = parseCandidateOperations([
      {
        kind: "updateComponent",
        nodeId: "n1",
        patch: {
          component: "radialShape",
          value: { pointCount: 8, innerRatio: 0.5 },
        },
      },
    ]);
    expect(ops).toHaveLength(1);
    const [op] = ops;
    if (op!.kind === "updateComponent") {
      expect(op!.patch).toEqual({
        component: "radialShape",
        value: { pointCount: 8, innerRatio: 0.5 },
      });
    }
  });
});
