import { describe, expect, it } from "vitest";
import { WorkspaceTesting } from "../../../src/testing";
import { applyCandidateOperations } from "../../../src/operations/candidate/applyCandidateOperations";
import { parseCandidateOperations } from "../../../src/operations/candidate/candidateOperation";
import { candidateNode, EMPTY_CONTEXT } from "./_fixtures";

describe("candidate id safety", () => {
  it("rejects a prototype-shaped node id at the parse boundary", () => {
    expect(() =>
      parseCandidateOperations([
        { kind: "insertNode", node: candidateNode("__proto__") },
      ]),
    ).toThrow(/reserved/);
  });

  it("rejects prototype-shaped ids on every declaring operation", () => {
    for (const operations of [
      [{ kind: "insertNode", node: candidateNode("constructor") }],
      [{ kind: "createInstance", nodeId: "__proto__", componentId: "c" }],
      [{ kind: "createVariableSet", set: { id: "__proto__", name: "s" } }],
      [
        {
          kind: "createVariableCollection",
          collection: { id: "prototype", name: "c" },
        },
      ],
    ]) {
      expect(() => parseCandidateOperations(operations)).toThrow(/reserved/);
    }
  });

  it("never resolves a candidate id through the prototype chain", async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: "candidate-id-map-prototype",
    });
    const page = workspace.getPages()[0]!;

    const result = await applyCandidateOperations({
      workspace,
      page,
      resources: EMPTY_CONTEXT,
      operations: [{ kind: "insertNode", node: candidateNode("r1") }],
    });

    expect(result.ok).toBe(true);
    expect(Object.getPrototypeOf(result.candidateToNativeId)).toBeNull();
    expect(result.candidateToNativeId["__proto__"]).toBeUndefined();
    expect(result.candidateToNativeId["constructor"]).toBeUndefined();
    expect(result.candidateToNativeId["r1"]).toBe("r1");
    await workspace.destroy();
  });
});
