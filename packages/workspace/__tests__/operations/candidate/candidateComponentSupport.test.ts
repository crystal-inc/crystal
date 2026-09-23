import { describe, expect, it } from "vitest";
import { WorkspaceTesting } from "../../../src/testing";
import { applyCandidateOperations } from "../../../src/operations/candidate/applyCandidateOperations";
import { candidateNode, EMPTY_CONTEXT } from "./_fixtures";

const LAYOUT = {
  mode: "flex" as const,
  direction: "horizontal" as const,
  sizing: { horizontal: "fixed" as const, vertical: "fixed" as const },
  alignment: { horizontal: "start" as const, vertical: "start" as const },
  distribution: { mode: "packed" as const, gap: 0 },
  wrap: false,
  counterAxis: { mode: "auto" as const },
  stacking: "last-on-top" as const,
  padding: { top: 0, right: 0, bottom: 0, left: 0 },
  strokesIncludedInLayout: true,
};

async function apply(
  workspaceId: string,
  operations: readonly unknown[],
): Promise<{
  result: Awaited<ReturnType<typeof applyCandidateOperations>>;
  cleanup: () => Promise<void>;
  nodeAt: (id: string) => unknown;
}> {
  const workspace = await WorkspaceTesting.open({ workspaceId });
  const page = workspace.getPages()[0]!;
  const result = await applyCandidateOperations({
    workspace,
    page,
    resources: EMPTY_CONTEXT,
    operations,
  });
  return {
    result,
    cleanup: () => workspace.destroy(),
    nodeAt: (id) => page.sceneGraph.getNode(id),
  };
}

describe("candidate component-support validation", () => {
  it("rejects a children component written onto a text node", async () => {
    const { result, cleanup, nodeAt } = await apply("candidate-support-text", [
      { kind: "insertNode", node: candidateNode("t1", "text") },
      {
        kind: "updateComponent",
        nodeId: "t1",
        patch: {
          component: "children",
          value: { clipContent: false, flexLayout: LAYOUT },
        },
      },
    ]);

    expect(result).toMatchObject({
      ok: false,
      diagnostics: [{ code: "incompatible-target", operationIndex: 1 }],
    });
    expect(nodeAt("t1")).toBeUndefined();
    await cleanup();
  });

  it("rejects an image component written onto a line node", async () => {
    const { result, cleanup } = await apply("candidate-support-image", [
      { kind: "insertNode", node: candidateNode("l1", "line") },
      {
        kind: "updateComponent",
        nodeId: "l1",
        patch: { component: "image", value: { src: "img-1", fit: "fill" } },
      },
    ]);

    expect(result).toMatchObject({
      ok: false,
      diagnostics: [{ code: "incompatible-target", operationIndex: 1 }],
    });
    await cleanup();
  });

  it("rejects a points component written onto a frame node", async () => {
    const { result, cleanup } = await apply("candidate-support-points", [
      { kind: "insertNode", node: candidateNode("f1", "frame") },
      {
        kind: "updateComponent",
        nodeId: "f1",
        patch: {
          component: "points",
          value: {
            points: [
              [0, 0],
              [10, 10],
            ],
          },
        },
      },
    ]);

    expect(result).toMatchObject({
      ok: false,
      diagnostics: [{ code: "incompatible-target", operationIndex: 1 }],
    });
    await cleanup();
  });

  it("rejects an inserted node carrying a component its type cannot hold", async () => {
    const node = candidateNode("t1", "text");
    const { result, cleanup } = await apply("candidate-support-insert", [
      {
        kind: "insertNode",
        node: {
          ...node,
          components: {
            ...node.components,
            children: { clipContent: false, flexLayout: LAYOUT },
          },
        },
      },
    ]);

    expect(result).toMatchObject({
      ok: false,
      diagnostics: [{ code: "incompatible-target", operationIndex: 0 }],
    });
    await cleanup();
  });

  it("rejects a fills collection item inserted onto a line node", async () => {
    // `insertCollectionItem` is a component write too — it materializes the
    // `fills` component on its target — so it needs the same type gate as
    // `updateComponent`. A line models strokes, not fills.
    const { result, cleanup, nodeAt } = await apply("candidate-support-fills", [
      { kind: "insertNode", node: candidateNode("l1", "line") },
      {
        kind: "insertCollectionItem",
        nodeId: "l1",
        item: {
          id: "f1",
          collection: "fills",
          value: {
            referenceId: "f1",
            paint: { type: "solid", color: { r: 1, g: 0, b: 0, a: 1 } },
            opacity: 1,
            visible: true,
          },
        },
      },
    ]);

    expect(result).toMatchObject({
      ok: false,
      diagnostics: [{ code: "incompatible-target", operationIndex: 1 }],
    });
    expect(nodeAt("l1")).toBeUndefined();
    await cleanup();
  });

  it("still accepts a strokes collection item on a line node", async () => {
    const { result, cleanup } = await apply("candidate-support-strokes", [
      { kind: "insertNode", node: candidateNode("l1", "line") },
      {
        kind: "insertCollectionItem",
        nodeId: "l1",
        item: {
          id: "s1",
          collection: "strokes",
          value: {
            referenceId: "s1",
            paint: { type: "solid", color: { r: 0, g: 0, b: 0, a: 1 } },
            weight: { kind: "uniform", value: 1 },
            opacity: 1,
            position: "center",
            visible: true,
          },
        },
      },
    ]);

    expect(result.ok).toBe(true);
    await cleanup();
  });

  it("still accepts a children component on a frame node", async () => {
    const { result, cleanup, nodeAt } = await apply("candidate-support-frame", [
      { kind: "insertNode", node: candidateNode("f1", "frame") },
      {
        kind: "updateComponent",
        nodeId: "f1",
        patch: {
          component: "children",
          value: { clipContent: false, flexLayout: LAYOUT },
        },
      },
    ]);

    expect(result.ok).toBe(true);
    expect(nodeAt("f1")).toBeDefined();
    await cleanup();
  });
});
