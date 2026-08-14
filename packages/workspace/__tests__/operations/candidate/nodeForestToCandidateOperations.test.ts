import {
  buildTextDocFragment,
  createStandaloneTextFragment,
} from "@repo/engine/nodes";
import { createTestNode as createNode } from "@repo/engine/testing";
import { describe, expect, it } from "vitest";
import { nodeForestToCandidateOperations } from "../../../src/operations/candidate/nodeForestToCandidateOperations";

describe("nodeForestToCandidateOperations", () => {
  it("emits deterministic parent-first operations without live Yjs values", () => {
    const root = createNode("frame");
    root.id = "root";
    const text = createNode("text");
    text.id = "text";
    text.parentId = root.id;
    text.components.text!.doc = buildTextDocFragment([
      {
        attrs: { textAlign: "center", paragraphSpacing: 8, paragraphIndent: 2 },
        runs: [
          {
            text: "Hello",
            marks: [
              { type: "fontWeight", attrs: { value: 700, variableRef: null } },
            ],
          },
        ],
      },
    ]);

    const first = nodeForestToCandidateOperations([text, root]);
    const second = nodeForestToCandidateOperations([text, root]);

    expect(second).toEqual(first);
    expect(first[0]).toMatchObject({
      kind: "insertNode",
      node: { id: "root", parentId: null },
    });
    expect(first[1]).toMatchObject({
      kind: "insertNode",
      node: { id: "text", parentId: "root" },
    });
    expect(first).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "updateComponent", nodeId: "text" }),
        expect.objectContaining({ kind: "setTextContent", nodeId: "text" }),
        expect.objectContaining({ kind: "applyTextMark", nodeId: "text" }),
        expect.objectContaining({ kind: "applyParagraphAttr", nodeId: "text" }),
      ]),
    );
    expect(JSON.stringify(first)).toContain("Hello");
    expect(JSON.stringify(first)).not.toContain("XmlFragment");
    expect(() => structuredClone(first)).not.toThrow();
    expect(root.components.text).toBeUndefined();
    expect(text.components.text?.doc).toBeDefined();
  });

  it("rejects duplicate ids, missing parents, and cycles without mutating input", () => {
    const a = createNode("frame");
    a.id = "a";
    const b = createNode("rect");
    b.id = "b";
    b.parentId = "missing";
    const snapshot = structuredClone({
      id: b.id,
      parentId: b.parentId,
      name: b.name,
    });

    expect(() => nodeForestToCandidateOperations([a, { ...a }])).toThrow(
      /duplicate/i,
    );
    expect(() => nodeForestToCandidateOperations([b])).toThrow(
      /missing parent/i,
    );
    expect({ id: b.id, parentId: b.parentId, name: b.name }).toEqual(snapshot);

    a.parentId = "b";
    b.parentId = "a";
    expect(() => nodeForestToCandidateOperations([a, b])).toThrow(/cycle/i);
  });

  it("fails closed for nested or non-default list semantics outside CandidateOperation V1", () => {
    const nested = createNode("text");
    nested.id = "nested";
    nested.components.text!.doc = createStandaloneTextFragment({
      type: "doc",
      content: [
        {
          type: "ordered_list",
          attrs: { order: 1 },
          content: [
            {
              type: "list_item",
              attrs: { listStyle: null, listSpacing: 0 },
              content: [
                { type: "paragraph", content: [{ type: "text", text: "A" }] },
                {
                  type: "bullet_list",
                  attrs: { bulletStyle: "dot" },
                  content: [
                    {
                      type: "list_item",
                      attrs: { listStyle: null, listSpacing: 0 },
                      content: [
                        {
                          type: "paragraph",
                          content: [{ type: "text", text: "B" }],
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });
    expect(() => nodeForestToCandidateOperations([nested])).toThrow(
      /nested list.*not supported/i,
    );

    const styled = createNode("text");
    styled.id = "styled";
    styled.components.text!.doc = createStandaloneTextFragment({
      type: "doc",
      content: [
        {
          type: "ordered_list",
          attrs: { order: 3 },
          content: [
            {
              type: "list_item",
              attrs: { listStyle: null, listSpacing: 0 },
              content: [
                { type: "paragraph", content: [{ type: "text", text: "A" }] },
              ],
            },
          ],
        },
      ],
    });
    expect(() => nodeForestToCandidateOperations([styled])).toThrow(
      /list order.*not supported/i,
    );

    const grouped = createNode("text");
    grouped.id = "grouped";
    grouped.components.text!.doc = createStandaloneTextFragment({
      type: "doc",
      content: [
        {
          type: "bullet_list",
          attrs: { bulletStyle: "dot" },
          content: [
            {
              type: "list_item",
              attrs: { listStyle: null, listSpacing: 0 },
              content: [
                { type: "paragraph", content: [{ type: "text", text: "A" }] },
                { type: "paragraph", content: [{ type: "text", text: "B" }] },
              ],
            },
          ],
        },
      ],
    });
    expect(() => nodeForestToCandidateOperations([grouped])).toThrow(
      /multiple paragraphs.*not supported/i,
    );

    const adjacent = createNode("text");
    adjacent.id = "adjacent";
    adjacent.components.text!.doc = createStandaloneTextFragment({
      type: "doc",
      content: [
        ...["A", "B"].map((text) => ({
          type: "ordered_list",
          attrs: { order: 1 },
          content: [
            {
              type: "list_item",
              attrs: { listStyle: null, listSpacing: 0 },
              content: [
                { type: "paragraph", content: [{ type: "text", text }] },
              ],
            },
          ],
        })),
      ],
    });
    expect(() => nodeForestToCandidateOperations([adjacent])).toThrow(
      /adjacent ordered lists.*not supported/i,
    );
  });
});
