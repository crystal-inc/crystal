import { describe, expect, it } from "vitest";
import { createStandaloneSceneGraph } from "@repo/engine/testing";
import { createCandidateInstance } from "../../../src/operations/candidate/createCandidateInstance";

describe("createCandidateInstance", () => {
  it("materializes a prepared immutable component definition without live definition reads", () => {
    const graph = createStandaloneSceneGraph();

    createCandidateInstance(graph, {
      nodeId: "instance-1",
      componentSetId: "component-set",
      componentSetName: "Button",
      activeVariantId: "variant-default",
      width: 120,
      height: 40,
    });

    expect(graph.getNode("instance-1")).toMatchObject({
      id: "instance-1",
      name: "Button",
      parentId: null,
      components: {
        transform: { x: 0, y: 0, width: 120, height: 40 },
        instance: {
          mainComponentId: "component-set",
          activeVariantId: "variant-default",
        },
      },
    });
    graph.destroy();
  });
});
