import fc from "fast-check";
import * as Y from "yjs";
import { describe, expect, it } from "vitest";
import { buildTextDocFragment, textFragmentToPmJson } from "@repo/engine/nodes";
import { encodeNativeSceneSnapshot } from "@repo/engine/serialization";
import { createTestNode as createNode } from "@repo/engine/testing";
import { WorkspaceTesting } from "../../../src/testing";
import { applyCandidateOperations } from "../../../src/operations/candidate/applyCandidateOperations";
import {
  CANDIDATE_OPERATION_KINDS,
  parseCandidateOperations,
} from "../../../src/operations/candidate/candidateOperation";
import { nodeForestToCandidateOperations } from "../../../src/operations/candidate/nodeForestToCandidateOperations";
import {
  candidateNode,
  candidateOperationExamples,
  EMPTY_CONTEXT,
  EMPTY_RESOURCE_BUNDLE,
} from "./_fixtures";
import { createCandidateImmutableResourceContext } from "../../../src/operations/candidate/applyCandidateOperations";

function nestedOutOfRangeInputs(values: {
  readonly geometryOverflow: number;
  readonly negative: number;
  readonly angleOverflow: number;
}): readonly unknown[] {
  const { geometryOverflow, negative, angleOverflow } = values;
  return [
    {
      kind: "updateComponent",
      nodeId: "node-1",
      patch: {
        component: "children",
        value: {
          clipContent: false,
          flexLayout: {
            mode: "flex",
            direction: "horizontal",
            sizing: { horizontal: "fixed", vertical: "fixed" },
            alignment: { horizontal: "start", vertical: "start" },
            distribution: { mode: "packed", gap: geometryOverflow },
            wrap: false,
            counterAxis: { mode: "auto" },
            stacking: "last-on-top",
            padding: { top: 0, right: 0, bottom: 0, left: 0 },
            strokesIncludedInLayout: true,
          },
        },
      },
    },
    {
      kind: "updateComponent",
      nodeId: "node-1",
      patch: {
        component: "layoutChild",
        value: {
          sizing: { horizontal: "fill", vertical: "fixed" },
          participation: "flow",
          bounds: { horizontal: { min: negative }, vertical: {} },
        },
      },
    },
    {
      kind: "updateComponent",
      nodeId: "node-1",
      patch: {
        component: "layoutGrids",
        value: {
          grids: [
            {
              pattern: "columns",
              visible: true,
              color: { r: 1, g: 0, b: 0, a: 1 },
              count: 1,
              size: 10,
              gutter: geometryOverflow,
              margin: 0,
              alignment: "min",
            },
          ],
        },
      },
    },
    {
      kind: "updateComponent",
      nodeId: "node-1",
      patch: {
        component: "path",
        value: {
          fillRule: "nonzero",
          subPaths: [
            {
              closed: true,
              vertices: [
                {
                  x: geometryOverflow,
                  y: 0,
                  handleIn: null,
                  handleOut: null,
                  vertexType: "straight",
                },
              ],
            },
          ],
        },
      },
    },
    {
      kind: "updateComponent",
      nodeId: "node-1",
      patch: {
        component: "points",
        value: { points: [[geometryOverflow, 0]] },
      },
    },
    {
      kind: "insertCollectionItem",
      nodeId: "node-1",
      item: {
        id: "effect-1",
        collection: "effects",
        value: {
          referenceId: "effect-1",
          type: "dropShadow",
          visible: true,
          radius: 4,
          spread: geometryOverflow,
        },
      },
    },
    {
      kind: "insertCollectionItem",
      nodeId: "node-1",
      item: {
        id: "stroke-1",
        collection: "strokes",
        value: {
          referenceId: "stroke-1",
          paint: { type: "solid", color: { r: 1, g: 0, b: 0, a: 1 } },
          weight: { kind: "uniform", value: 1 },
          opacity: 1,
          position: "center",
          visible: true,
          dashOffset: geometryOverflow,
        },
      },
    },
    {
      kind: "insertCollectionItem",
      nodeId: "node-1",
      item: {
        id: "gradient-1",
        collection: "fills",
        value: {
          referenceId: "gradient-1",
          opacity: 1,
          visible: true,
          paint: {
            type: "linear-gradient",
            angle: angleOverflow,
            stops: [
              { id: "stop-0", position: 0, color: { r: 0, g: 0, b: 0, a: 1 } },
              { id: "stop-1", position: 1, color: { r: 1, g: 1, b: 1, a: 1 } },
            ],
          },
        },
      },
    },
    {
      kind: "updateComponent",
      nodeId: "node-1",
      patch: {
        component: "image",
        value: {
          src: "image-1",
          fit: "crop",
          cropTransform: [1, 0, geometryOverflow, 0, 1, 0],
        },
      },
    },
    {
      kind: "applyTextMark",
      nodeId: "text-1",
      range: { paragraphId: "p-1", from: 0, to: 0 },
      mark: { type: "fontSize", value: negative, tokenRef: null },
    },
    {
      kind: "applyParagraphAttr",
      nodeId: "text-1",
      paragraphId: "p-1",
      attr: { type: "paragraphSpacing", value: geometryOverflow },
    },
  ];
}

interface PmJsonNode {
  readonly type: string;
  readonly text?: string;
  readonly content?: readonly PmJsonNode[];
  readonly marks?: readonly {
    readonly type: string;
    readonly attrs?: { readonly value?: unknown };
  }[];
}

function paragraphTexts(fragment: Y.XmlFragment): readonly string[] {
  const json = textFragmentToPmJson(fragment) as PmJsonNode;
  const textContent = (node: PmJsonNode): string =>
    node.text ?? (node.content ?? []).map(textContent).join("");
  return (json.content ?? [])
    .filter(({ type }) => type === "paragraph")
    .map(textContent);
}

function paragraphFontWeights(fragment: Y.XmlFragment): readonly number[] {
  const json = textFragmentToPmJson(fragment) as PmJsonNode;
  return (json.content ?? []).map((paragraph) => {
    const mark = paragraph.content?.[0]?.marks?.find(
      ({ type }) => type === "fontWeight",
    );
    return mark?.attrs?.value as number;
  });
}

describe("CandidateOperation invariants", () => {
  it("parse closure: every one of the 17 kinds round-trips and future kinds always reject", () => {
    const examples = candidateOperationExamples();
    fc.assert(
      fc.property(
        fc.shuffledSubarray(examples, {
          minLength: examples.length,
          maxLength: examples.length,
        }),
        fc.stringMatching(/^[a-z][a-z0-9-]{0,15}$/),
        (input, suffix) => {
          const once = parseCandidateOperations(input);
          const serialized = JSON.parse(JSON.stringify(once)) as unknown;
          expect(parseCandidateOperations(serialized)).toEqual(once);
          expect(new Set(once.map(({ kind }) => kind))).toEqual(
            new Set(CANDIDATE_OPERATION_KINDS),
          );
          expect(() =>
            parseCandidateOperations([...once, { kind: `future-${suffix}` }]),
          ).toThrow();
        },
      ),
    );
  });

  it("rejects generated out-of-range values across every nested numeric family", () => {
    fc.assert(
      fc.property(
        fc.record({
          geometryOverflow: fc.integer({ min: 10_000_001, max: 2_147_483_647 }),
          negative: fc.integer({ min: -2_147_483_648, max: -1 }),
          angleOverflow: fc.integer({ min: 361, max: 2_147_483_647 }),
        }),
        (values) => {
          const inputs = nestedOutOfRangeInputs(values);
          expect(inputs).toHaveLength(11);
          for (const operation of inputs) {
            expect(() => parseCandidateOperations([operation])).toThrow(
              /range/i,
            );
          }
        },
      ),
      { numRuns: 50 },
    );
  });

  it("deterministically converts branching arbitrary-order forests to parent-first operations", () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.stringMatching(/^[a-z][a-z0-9]{0,8}$/), {
          minLength: 1,
          maxLength: 20,
        }),
        fc.array(fc.nat(), { minLength: 1, maxLength: 20 }),
        fc.array(fc.nat(), { minLength: 1, maxLength: 20 }),
        (ids, parentChoices, orderKeys) => {
          const nodes = ids.map((id, index) => {
            const parentChoice = parentChoices[index % parentChoices.length]!;
            const hasParent = index > 0 && parentChoice % 3 !== 0;
            const node = createNode(hasParent ? "rect" : "frame");
            node.id = id;
            node.parentId = hasParent ? ids[parentChoice % index]! : null;
            return node;
          });
          const input = [...nodes].sort((left, right) => {
            const leftKey = orderKeys[ids.indexOf(left.id) % orderKeys.length]!;
            const rightKey =
              orderKeys[ids.indexOf(right.id) % orderKeys.length]!;
            return leftKey - rightKey || left.id.localeCompare(right.id);
          });
          const once = nodeForestToCandidateOperations(input);
          const twice = nodeForestToCandidateOperations(input);
          expect(twice).toEqual(once);
          const inserted = once.filter(
            (operation) => operation.kind === "insertNode",
          );
          const ordinal = new Map(
            inserted.map((operation, index) => [operation.node.id, index]),
          );
          expect(
            new Set(inserted.map((operation) => operation.node.id)),
          ).toEqual(new Set(ids));
          for (const operation of inserted) {
            if (operation.node.parentId !== null) {
              expect(ordinal.get(operation.node.parentId)!).toBeLessThan(
                ordinal.get(operation.node.id)!,
              );
            }
          }
        },
      ),
      { numRuns: 50 },
    );
  });

  it("deterministic parent-first application preserves input root order", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.uniqueArray(fc.stringMatching(/^[a-z][a-z0-9]{0,8}$/), {
          minLength: 1,
          maxLength: 12,
        }),
        async (ids) => {
          const workspace = await WorkspaceTesting.open({
            workspaceId: `candidate-order-${crypto.randomUUID()}`,
          });
          const page = workspace.getPages()[0]!;
          const operations = ids.map((id) => ({
            kind: "insertNode" as const,
            node: candidateNode(id),
          }));
          const result = await applyCandidateOperations({
            workspace,
            page,
            resources: EMPTY_CONTEXT,
            operations,
          });
          expect(result.ok).toBe(true);
          if (result.ok) expect(result.rootIds).toEqual(ids);
          await workspace.destroy();
        },
      ),
      { numRuns: 30 },
    );
  });

  it("materializes arbitrary rich-text fragments without retaining Yjs aliases", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.record({
            text: fc.string({ minLength: 1, maxLength: 32 }),
            fontWeight: fc.integer({ min: 1, max: 1_000 }),
            textAlign: fc.constantFrom("left", "center", "right", "justify"),
            paragraphSpacing: fc.integer({ min: 0, max: 64 }),
            paragraphIndent: fc.integer({ min: 0, max: 64 }),
          }),
          { minLength: 1, maxLength: 8 },
        ),
        async (paragraphs) => {
          const node = createNode("text");
          node.id = `rich-text-${crypto.randomUUID()}`;
          const sourceFragment = buildTextDocFragment(
            paragraphs.map((paragraph) => ({
              attrs: {
                textAlign: paragraph.textAlign,
                paragraphSpacing: paragraph.paragraphSpacing,
                paragraphIndent: paragraph.paragraphIndent,
              },
              runs: [
                {
                  text: paragraph.text,
                  marks: [
                    {
                      type: "fontWeight",
                      attrs: { value: paragraph.fontWeight, tokenRef: null },
                    },
                  ],
                },
              ],
            })),
          );
          node.components.text!.doc = sourceFragment;
          const operations = nodeForestToCandidateOperations([node]);

          sourceFragment.delete(0, sourceFragment.length);

          const workspace = await WorkspaceTesting.open({
            workspaceId: `candidate-rich-text-${crypto.randomUUID()}`,
          });
          try {
            const page = workspace.getPages()[0]!;
            const result = await applyCandidateOperations({
              workspace,
              page,
              resources: EMPTY_CONTEXT,
              operations,
            });
            if (!result.ok) throw new Error(result.diagnostics[0]?.message);
            const applied = page.sceneGraph.getNode(node.id);
            expect(paragraphTexts(applied!.components.text!.doc)).toEqual(
              paragraphs.map(({ text }) => text),
            );
            expect(paragraphFontWeights(applied!.components.text!.doc)).toEqual(
              paragraphs.map(({ fontWeight }) => fontWeight),
            );
          } finally {
            await workspace.destroy();
          }
        },
      ),
      { numRuns: 25 },
    );
  });

  it("atomic rollback preserves exact Yjs bytes and both undo stacks", async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: "candidate-rollback",
    });
    const page = workspace.getPages()[0]!;
    const notAComponent = createNode("rect");
    notAComponent.id = "frozen-not-component";
    page.sceneGraph.addNode(notAComponent);
    workspace.undo.stopCapturing();
    const beforeBytes = Y.encodeStateAsUpdate(workspace.ydoc);
    const beforeUndo = workspace.undo.manager.undoStack.map((item) => [
      ...item.meta.entries(),
    ]);
    const beforeUndoLength = workspace.undo.undoStackLength;
    const beforeRedoLength = workspace.undo.manager.redoStack.length;

    const result = await applyCandidateOperations({
      workspace,
      page,
      resources: createCandidateImmutableResourceContext({
        snapshot: encodeNativeSceneSnapshot(page.sceneGraph, [
          "frozen-not-component",
        ]),
        resources: EMPTY_RESOURCE_BUNDLE,
      }),
      operations: [
        { kind: "insertNode", node: candidateNode("written-before-error") },
        {
          kind: "createInstance",
          nodeId: "will-fail",
          componentId: "frozen-not-component",
        },
      ],
    });

    expect(result.ok).toBe(false);
    expect(Y.encodeStateAsUpdate(workspace.ydoc)).toEqual(beforeBytes);
    expect(workspace.undo.undoStackLength).toBe(beforeUndoLength);
    expect(workspace.undo.manager.redoStack).toHaveLength(beforeRedoLength);
    expect(
      workspace.undo.manager.undoStack.map((item) => [...item.meta.entries()]),
    ).toEqual(beforeUndo);
    await workspace.destroy();
  });

  it("fails after a real dry-run write while leaving target snapshot and undo/redo unchanged", async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: "candidate-dry-run-failure",
    });
    const page = workspace.getPages()[0]!;
    await workspace.atomic("Existing root", () => {
      const root = createNode("text");
      root.id = "existing-root";
      root.components.text!.doc = buildTextDocFragment([
        { runs: [{ text: "source", marks: [] }] },
      ]);
      page.sceneGraph.addNode(root);
    });
    await workspace.atomic("Populate redo", () => {
      const transient = createNode("rect");
      transient.id = "redo-root";
      page.sceneGraph.addNode(transient);
    });
    workspace.undo.undo();
    const beforeSnapshot = encodeNativeSceneSnapshot(page.sceneGraph, [
      "existing-root",
    ]);
    const beforeUndo = workspace.undo.manager.undoStack.map((item) => [
      ...item.meta.entries(),
    ]);
    const beforeRedo = workspace.undo.manager.redoStack.map((item) => [
      ...item.meta.entries(),
    ]);
    const beforeSourceText = textFragmentToPmJson(
      page.sceneGraph.getNode("existing-root")!.components.text!.doc,
    );
    let dryRunWrites = 0;
    let dryRunDestroyEvents = 0;
    let dryRunWorkspace:
      | Awaited<ReturnType<typeof WorkspaceTesting.open>>
      | undefined;

    const result = await applyCandidateOperations(
      {
        workspace,
        page,
        resources: EMPTY_CONTEXT,
        operations: [
          { kind: "insertNode", node: candidateNode("dry-run-write") },
          { kind: "insertNode", node: candidateNode("never-reaches-target") },
        ],
      },
      {
        onDryRunWorkspaceCreated(created) {
          dryRunWorkspace = created;
          created.ydoc.on("destroy", () => {
            dryRunDestroyEvents += 1;
          });
        },
        afterDryRunOperationApplied(operationIndex) {
          dryRunWrites += 1;
          if (operationIndex === 0) {
            const cloneFragment = dryRunWorkspace!
              .getPages()[0]!
              .sceneGraph.getNode("existing-root")!.components.text!.doc;
            cloneFragment.delete(0, cloneFragment.length);
            throw new Error("injected dry-run failure");
          }
        },
      },
    );

    expect(dryRunWrites).toBe(1);
    expect(result).toMatchObject({
      ok: false,
      diagnostics: [{ code: "apply-failed" }],
    });
    expect(
      encodeNativeSceneSnapshot(page.sceneGraph, ["existing-root"]),
    ).toEqual(beforeSnapshot);
    expect(page.sceneGraph.getNode("dry-run-write")).toBeUndefined();
    expect(
      textFragmentToPmJson(
        page.sceneGraph.getNode("existing-root")!.components.text!.doc,
      ),
    ).toEqual(beforeSourceText);
    expect(dryRunDestroyEvents).toBe(1);
    expect(
      workspace.undo.manager.undoStack.map((item) => [...item.meta.entries()]),
    ).toEqual(beforeUndo);
    expect(
      workspace.undo.manager.redoStack.map((item) => [...item.meta.entries()]),
    ).toEqual(beforeRedo);
    await workspace.destroy();
  });

  it("rolls back generated batches after a generated target-write boundary", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.uniqueArray(fc.stringMatching(/^[a-z][a-z0-9]{0,8}$/), {
          minLength: 1,
          maxLength: 12,
        }),
        fc.nat(),
        async (ids, failureChoice) => {
          const workspace = await WorkspaceTesting.open({
            workspaceId: `candidate-generated-rollback-${crypto.randomUUID()}`,
          });
          try {
            const page = workspace.getPages()[0]!;
            const beforeSnapshot = encodeNativeSceneSnapshot(
              page.sceneGraph,
              page.sceneGraph.getRootIds(),
            );
            const beforeUndo = workspace.undo.manager.undoStack.map((item) => [
              ...item.meta.entries(),
            ]);
            const beforeRedo = workspace.undo.manager.redoStack.map((item) => [
              ...item.meta.entries(),
            ]);
            const failureIndex = failureChoice % ids.length;
            let writes = 0;

            const result = await applyCandidateOperations(
              {
                workspace,
                page,
                resources: EMPTY_CONTEXT,
                operations: ids.map((id) => ({
                  kind: "insertNode" as const,
                  node: candidateNode(id),
                })),
              },
              {
                afterTargetOperationApplied(operationIndex) {
                  writes += 1;
                  if (operationIndex === failureIndex) {
                    throw new Error(
                      `generated target failure at ${operationIndex}`,
                    );
                  }
                },
              },
            );

            expect(result).toMatchObject({
              ok: false,
              diagnostics: [{ code: "apply-failed" }],
            });
            expect(writes).toBe(failureIndex + 1);
            expect(
              encodeNativeSceneSnapshot(
                page.sceneGraph,
                page.sceneGraph.getRootIds(),
              ),
            ).toEqual(beforeSnapshot);
            expect(
              workspace.undo.manager.undoStack.map((item) => [
                ...item.meta.entries(),
              ]),
            ).toEqual(beforeUndo);
            expect(
              workspace.undo.manager.redoStack.map((item) => [
                ...item.meta.entries(),
              ]),
            ).toEqual(beforeRedo);
            for (const id of ids)
              expect(page.sceneGraph.getNode(id)).toBeUndefined();
          } finally {
            await workspace.destroy();
          }
        },
      ),
      { numRuns: 20 },
    );
  });
});
