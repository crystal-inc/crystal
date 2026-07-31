import { textFragmentToPmJson } from "@repo/engine/nodes";
import { describe, expect, it } from "vitest";
import { WorkspaceTesting } from "../../../src/testing";
import { applyCandidateOperations } from "../../../src/operations/candidate/applyCandidateOperations";
import { candidateNode, EMPTY_CONTEXT } from "./_fixtures";

/**
 * `resolvedValueToParsedLiteral` lost its `declaredType` parameter between the
 * branch this executor was extracted from and the current engine. The dropped
 * arm returned `{ type: 'fontWeight', value }` instead of
 * `{ type: 'dimension', value, unit: 'px' }` for a fontWeight-typed variable.
 *
 * This pins the observable end of that difference: what a fontWeight binding
 * actually writes onto the text mark. `narrowNumber` maps both literal shapes
 * to the same number (a `px` dimension passes through unconverted), and
 * `canBindVariable` only admits a fontWeight variable on a fontWeight target —
 * so no tagged-unit field can ever see the literal.
 */
describe("applyCandidateOperations — fontWeight bindings", () => {
  it("writes the declared weight onto the text mark", async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: "candidate-font-weight",
    });
    const page = workspace.getPages()[0]!;

    const result = await applyCandidateOperations({
      workspace,
      page,
      resources: EMPTY_CONTEXT,
      operations: [
        { kind: "insertNode", node: candidateNode("text-1", "text") },
        {
          kind: "setTextContent",
          nodeId: "text-1",
          document: { paragraphs: [{ id: "p-1", text: "Heading" }] },
        },
        {
          kind: "createVariableSet",
          set: { id: "type-set", name: "type" },
        },
        {
          kind: "setVariable",
          variable: {
            setId: "type-set",
            path: "heading.weight",
            definition: {
              name: "heading.weight",
              type: "fontWeight",
              value: { type: "fontWeight", source: "bold" },
            },
          },
        },
        {
          kind: "applyVariable",
          nodeId: "text-1",
          binding: {
            setId: "type-set",
            path: "heading.weight",
            target: { kind: "text", field: "fontWeight" },
          },
        },
      ],
    });

    if (!result.ok) throw new Error(result.diagnostics[0]?.message);

    const node = page.sceneGraph.getNode("text-1");
    const doc = textFragmentToPmJson(node!.components.text!.doc);
    const marks =
      (
        doc.content?.[0] as {
          content?: Array<{ marks?: Array<{ type: string; attrs: unknown }> }>;
        }
      )?.content?.[0]?.marks ?? [];
    const weightMark = marks.find((mark) => mark.type === "fontWeight");

    // "bold" resolves to 700 whichever literal shape the resolver produced.
    expect(weightMark?.attrs).toMatchObject({ value: 700 });
    expect(
      node?.components.valueSources?.sources,
    ).toMatchObject({
      "text:fontWeight": { source: "{heading.weight}" },
    });

    await workspace.destroy();
  });
});
