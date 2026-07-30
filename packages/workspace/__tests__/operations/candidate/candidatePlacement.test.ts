import { encodeNativeSceneSnapshot } from "@repo/engine/serialization";
import { createTestNode as createNode } from "@repo/engine/testing";
import { describe, expect, it } from "vitest";
import { WorkspaceTesting } from "../../../src/testing";
import {
  applyCandidateOperations,
  createCandidateImmutableResourceContext,
} from "../../../src/operations/candidate/applyCandidateOperations";
import type { WorkspaceDoc } from "../../../src/doc/WorkspaceDoc";
import {
  candidateNode,
  EMPTY_CONTEXT,
  EMPTY_RESOURCE_BUNDLE,
} from "./_fixtures";

/**
 * Seed the page with a frozen componentSet + default variant and return the
 * immutable context that authorizes `createInstance` against it.
 */
async function workspaceWithFrozenComponent(workspaceId: string) {
  const workspace = await WorkspaceTesting.open({ workspaceId });
  const page = workspace.getPages()[0]!;
  const set = createNode("frame");
  set.id = "frozen-set";
  set.components.component = { isComponent: true };
  set.components.componentSet = { defaultVariantId: "frozen-variant" };
  const variant = createNode("frame");
  variant.id = "frozen-variant";
  variant.parentId = set.id;
  variant.components.component = { isComponent: true };
  page.sceneGraph.addNode(set);
  page.sceneGraph.addNode(variant, set.id);

  const resources = createCandidateImmutableResourceContext({
    snapshot: encodeNativeSceneSnapshot(page.sceneGraph, ["frozen-set"]),
    resources: EMPTY_RESOURCE_BUNDLE,
  });
  return { workspace, page, resources };
}

async function expectRejected(
  workspace: WorkspaceDoc,
  result: Awaited<ReturnType<typeof applyCandidateOperations>>,
  nodeId: string,
  operationIndex: number,
) {
  expect(result.ok).toBe(false);
  expect(result.diagnostics[0]).toMatchObject({
    code: "incompatible-target",
    operationIndex,
  });
  for (const page of workspace.getPages()) {
    expect(page.sceneGraph.getNode(nodeId)).toBeUndefined();
  }
}

describe("candidate placement validation", () => {
  it("rejects a child inserted under a read-only instance", async () => {
    const { workspace, page, resources } =
      await workspaceWithFrozenComponent("candidate-placement-instance");

    const result = await applyCandidateOperations({
      workspace,
      page,
      resources,
      operations: [
        {
          kind: "createInstance",
          nodeId: "i1",
          componentId: "frozen-set",
        },
        { kind: "insertNode", node: candidateNode("x", "section", "i1") },
      ],
    });

    await expectRejected(workspace, result, "x", 1);
    expect(page.sceneGraph.getNode("i1")).toBeUndefined();
    await workspace.destroy();
  });

  it("rejects a section nested under a frame", async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: "candidate-placement-section",
    });
    const page = workspace.getPages()[0]!;

    const result = await applyCandidateOperations({
      workspace,
      page,
      resources: EMPTY_CONTEXT,
      operations: [
        { kind: "insertNode", node: candidateNode("f1", "frame") },
        { kind: "insertNode", node: candidateNode("x", "section", "f1") },
      ],
    });

    await expectRejected(workspace, result, "x", 1);
    await workspace.destroy();
  });

  it("rejects a root-only slice nested under a frame", async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: "candidate-placement-slice",
    });
    const page = workspace.getPages()[0]!;

    const result = await applyCandidateOperations({
      workspace,
      page,
      resources: EMPTY_CONTEXT,
      operations: [
        { kind: "insertNode", node: candidateNode("f1", "frame") },
        { kind: "insertNode", node: candidateNode("x", "slice", "f1") },
      ],
    });

    await expectRejected(workspace, result, "x", 1);
    await workspace.destroy();
  });

  it("rejects a child inserted under a leaf node that accepts no children", async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: "candidate-placement-leaf",
    });
    const page = workspace.getPages()[0]!;

    const result = await applyCandidateOperations({
      workspace,
      page,
      resources: EMPTY_CONTEXT,
      operations: [
        { kind: "insertNode", node: candidateNode("r1", "rect") },
        { kind: "insertNode", node: candidateNode("x", "rect", "r1") },
      ],
    });

    await expectRejected(workspace, result, "x", 1);
    await workspace.destroy();
  });

  it("still accepts legal container nesting", async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: "candidate-placement-legal",
    });
    const page = workspace.getPages()[0]!;

    const result = await applyCandidateOperations({
      workspace,
      page,
      resources: EMPTY_CONTEXT,
      operations: [
        { kind: "insertNode", node: candidateNode("s1", "section") },
        { kind: "insertNode", node: candidateNode("f1", "frame", "s1") },
        { kind: "insertNode", node: candidateNode("g1", "group", "f1") },
        { kind: "insertNode", node: candidateNode("r1", "rect", "g1") },
      ],
    });

    expect(result.ok).toBe(true);
    expect(page.sceneGraph.getNode("r1")?.parentId).toBe("g1");
    await workspace.destroy();
  });
});
