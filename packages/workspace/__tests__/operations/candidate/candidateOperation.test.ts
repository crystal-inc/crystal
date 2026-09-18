import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  CANDIDATE_OPERATION_KINDS,
  MAX_CANDIDATE_BATCH_BYTES,
  parseCandidateOperations,
  type CandidateOperation,
} from "../../../src/operations/candidate/candidateOperation";
import { candidateNode } from "./_fixtures";

const token = {
  name: "brand",
  type: "color" as const,
  value: { type: "color" as const, source: "#ff0000" },
};

function validOperations(): CandidateOperation[] {
  return [
    { kind: "insertNode", node: candidateNode("node-1") },
    {
      kind: "updateComponent",
      nodeId: "node-1",
      patch: {
        component: "transform",
        value: { x: 1, y: 2, width: 30, height: 40, rotation: 5 },
      },
    },
    {
      kind: "insertCollectionItem",
      nodeId: "node-1",
      item: {
        id: "fill-1",
        collection: "fills",
        value: {
          referenceId: "fill-1",
          paint: { type: "solid", color: { r: 1, g: 0, b: 0, a: 1 } },
          opacity: 1,
          visible: true,
        },
      },
    },
    {
      kind: "updateCollectionItem",
      nodeId: "node-1",
      itemId: "fill-1",
      patch: {
        collection: "fills",
        value: {
          referenceId: "fill-1",
          paint: { type: "solid", color: { r: 0, g: 1, b: 0, a: 1 } },
          opacity: 0.5,
          visible: true,
        },
      },
    },
    { kind: "removeCollectionItem", nodeId: "node-1", itemId: "fill-1" },
    {
      kind: "setTextContent",
      nodeId: "node-1",
      document: { paragraphs: [{ id: "p-1", text: "Hello" }] },
    },
    {
      kind: "applyTextMark",
      nodeId: "node-1",
      range: { paragraphId: "p-1", from: 0, to: 5 },
      mark: { type: "fontSize", value: 16, tokenRef: null },
    },
    {
      kind: "applyParagraphAttr",
      nodeId: "node-1",
      paragraphId: "p-1",
      attr: { type: "textAlign", value: "center" },
    },
    {
      kind: "applyListKind",
      nodeId: "node-1",
      paragraphIds: ["p-1"],
      listKind: "bullet",
    },
    {
      kind: "createInstance",
      nodeId: "instance-1",
      componentId: "component-1",
    },
    {
      kind: "applyToken",
      nodeId: "node-1",
      binding: {
        setId: "set-1",
        path: "brand",
        target: { kind: "fill", fillKey: "fill-1", field: "paint" },
      },
    },
    { kind: "createTokenSet", set: { id: "set-1", name: "theme" } },
    {
      kind: "setToken",
      token: { setId: "set-1", path: "brand", definition: token },
    },
    {
      kind: "createThemeGroup",
      themeGroup: { id: "collection-1", name: "Theme" },
    },
    {
      kind: "addTheme",
      themeGroupId: "collection-1",
      theme: {
        id: "mode-1",
        name: "Light",
        groupId: "theme",
        sets: [{ setId: "set-1", status: "enabled" }],
      },
    },
    {
      kind: "setActiveTheme",
      themeGroupId: "collection-1",
      themeId: "mode-1",
    },
    {
      kind: "placeCandidateRoot",
      nodeId: "node-1",
      parentId: null,
      index: 0,
      position: { x: 10, y: -20 },
    },
  ];
}

const collectionCases = [
  {
    collection: "fills",
    id: "fill-case",
    value: {
      referenceId: "fill-case",
      paint: { type: "solid", color: { r: 1, g: 0, b: 0, a: 1 } },
      opacity: 0.75,
      visible: true,
    },
    expectedSpecificValue: { opacity: 0.75 },
  },
  {
    collection: "strokes",
    id: "stroke-case",
    value: {
      referenceId: "stroke-case",
      paint: { type: "solid", color: { r: 0, g: 1, b: 0, a: 1 } },
      weight: { kind: "uniform", value: 2 },
      opacity: 0.5,
      position: "center",
      visible: true,
    },
    expectedSpecificValue: { weight: { kind: "uniform", value: 2 } },
  },
  {
    collection: "effects",
    id: "effect-case",
    value: {
      referenceId: "effect-case",
      type: "dropShadow",
      visible: true,
      radius: 6,
      spread: 1,
    },
    expectedSpecificValue: { radius: 6 },
  },
] as const;

describe("CandidateOperation parser", () => {
  it("round-trips bounded fractional Flex transforms with their precision authority", () => {
    const coordinate = fc
      .integer({ min: -80_000, max: 80_000 })
      .map((value) => value / 8);
    const extent = fc
      .integer({ min: 0, max: 80_000 })
      .map((value) => value / 8);
    const rotation = fc
      .integer({ min: -1_440, max: 1_440 })
      .map((value) => value / 8);

    fc.assert(
      fc.property(
        fc.record({
          x: coordinate,
          y: coordinate,
          width: extent,
          height: extent,
          rotation,
        }).map((transform) => ({ ...transform })),
        (transform) => {
          const operation = {
            kind: "updateComponent" as const,
            nodeId: "flex-child",
            patch: {
              component: "transform" as const,
              value: transform,
              preserveFractionalTransform: true as const,
            },
          };

          expect(parseCandidateOperations([operation])).toEqual([operation]);
        },
      ),
    );
  });

  it.each([
    {
      component: "transform",
      value: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
      preserveFractionalTransform: false,
    },
    {
      component: "appearance",
      value: { opacity: 1, visible: true, locked: false, blendMode: "normal" },
      preserveFractionalTransform: true,
    },
  ])("rejects invalid fractional-transform authority on $component", (patch) => {
    expect(() =>
      parseCandidateOperations([
        { kind: "updateComponent", nodeId: "node-1", patch },
      ]),
    ).toThrow(/preserveFractionalTransform/);
  });

  it("accepts the current wrapped-row gap token target", () => {
    const operation = {
      kind: "applyToken",
      nodeId: "node-1",
      binding: {
        setId: "set-1",
        path: "spacing.row",
        target: { kind: "layout", field: "counterAxisSpacing" },
      },
    } as const;

    expect(parseCandidateOperations([operation])).toEqual([operation]);
  });

  it("accepts signed Paragraph Indent through the public candidate parser", () => {
    const operation = {
      kind: "applyParagraphAttr",
      nodeId: "text-1",
      paragraphId: "paragraph-1",
      attr: { type: "paragraphIndent", value: -24 },
    } as const;

    expect(parseCandidateOperations([operation])).toEqual([operation]);
  });

  it.each(collectionCases)(
    "accepts correlated $collection insert and update values",
    ({ collection, id, value, expectedSpecificValue }) => {
      const parsed = parseCandidateOperations([
        {
          kind: "insertCollectionItem",
          nodeId: "node-1",
          item: { id, collection, value },
        },
        {
          kind: "updateCollectionItem",
          nodeId: "node-1",
          itemId: id,
          patch: { collection, value: structuredClone(value) },
        },
      ]);

      expect(parsed[0]).toMatchObject({
        kind: "insertCollectionItem",
        item: {
          id,
          collection,
          value: { referenceId: id, ...expectedSpecificValue },
        },
      });
      expect(parsed[1]).toMatchObject({
        kind: "updateCollectionItem",
        patch: {
          collection,
          value: { referenceId: id, ...expectedSpecificValue },
        },
      });
    },
  );

  it.each([
    ["strokes", collectionCases[0]],
    ["effects", collectionCases[1]],
    ["fills", collectionCases[2]],
  ] as const)(
    "rejects a %s key paired with another collection's value shape",
    (collection, source) => {
      expect(() =>
        parseCandidateOperations([
          {
            kind: "insertCollectionItem",
            nodeId: "node-1",
            item: {
              id: source.id,
              collection,
              value: source.value,
            },
          },
        ]),
      ).toThrow();
    },
  );

  it("rejects sparse, cyclic, accessor-backed, and non-plain input at the trust boundary", () => {
    const sparse = new Array(1);
    expect(() => parseCandidateOperations(sparse)).toThrow(/dense|sparse/i);

    const cyclic: unknown[] = [];
    cyclic.push(cyclic);
    expect(() => parseCandidateOperations(cyclic)).toThrow(/cyclic/i);

    const accessorBacked = {} as Record<string, unknown>;
    Object.defineProperty(accessorBacked, "kind", {
      enumerable: true,
      get: () => "insertNode",
    });
    expect(() => parseCandidateOperations([accessorBacked])).toThrow(
      /plain|accessor|data/i,
    );

    const nonPlain = Object.assign(
      Object.create({ inherited: true }) as Record<string, unknown>,
      validOperations()[0],
    );
    expect(() => parseCandidateOperations([nonPlain])).toThrow(/plain/i);
  });

  it("enforces one aggregate encoded-byte budget for the entire batch", () => {
    const text = "x".repeat(1_000_000);
    const operations = Array.from(
      { length: Math.ceil(MAX_CANDIDATE_BATCH_BYTES / text.length) + 1 },
      (_, index) => ({
        kind: "setTextContent",
        nodeId: `text-${index}`,
        document: {
          paragraphs: [{ id: "p-1", text }],
        },
      }),
    );

    expect(() => parseCandidateOperations(operations)).toThrow(
      /batch.*byte|byte.*budget|too large/i,
    );
  });

  it("accepts exactly the 17 V1 kinds and deeply freezes the parsed batch", () => {
    const parsed = parseCandidateOperations(validOperations());

    expect(parsed.map(({ kind }) => kind)).toEqual(CANDIDATE_OPERATION_KINDS);
    expect(Object.isFrozen(parsed)).toBe(true);
    expect(Object.isFrozen(parsed[0])).toBe(true);
    expect(Object.isFrozen((parsed[0] as { node: object }).node)).toBe(true);
    expect(
      Object.isFrozen(
        (parsed[0] as Extract<CandidateOperation, { kind: "insertNode" }>).node
          .components.transform,
      ),
    ).toBe(true);
    expect(
      Object.isFrozen(
        (parsed[12] as Extract<CandidateOperation, { kind: "setToken" }>).token
          .definition,
      ),
    ).toBe(true);
    expect(() => {
      (parsed[0] as { kind: string }).kind = "future";
    }).toThrow();
    expect(() => {
      (
        parsed[0] as Extract<CandidateOperation, { kind: "insertNode" }>
      ).node.components.transform.width = 99;
    }).toThrow();
    expect(() => {
      // `Token.name` is readonly in the type system; the assertion here is
      // about the RUNTIME freeze, so cast to a mutable view to make the write.
      (
        (parsed[12] as Extract<CandidateOperation, { kind: "setToken" }>).token
          .definition as { name: string }
      ).name = "mutated";
    }).toThrow();
    expect(parsed[16]).toEqual({
      kind: "placeCandidateRoot",
      nodeId: "node-1",
      parentId: null,
      index: 0,
      position: { x: 10, y: -20 },
    });
    expect(Object.isFrozen(parsed[16])).toBe(true);
    expect(
      Object.isFrozen(
        (
          parsed[16] as Extract<
            CandidateOperation,
            { kind: "placeCandidateRoot" }
          >
        ).position,
      ),
    ).toBe(true);
  });

  it.each([
    ["unknown field", { future: true }],
    ["unsafe node id", { nodeId: "__proto__" }],
    ["negative index", { index: -1 }],
    ["fractional index", { index: 0.5 }],
    ["unsafe index", { index: Number.MAX_SAFE_INTEGER + 1 }],
    ["non-nullable parent", { parentId: 1 }],
    ["non-nullable position", { position: 1 }],
    ["non-finite x coordinate", { position: { x: Number.NaN, y: 0 } }],
    ["out-of-range y coordinate", { position: { x: 0, y: 10_000_001 } }],
  ])("rejects a placeCandidateRoot operation with %s", (_name, mutation) => {
    const operation = {
      kind: "placeCandidateRoot",
      nodeId: "node-1",
      parentId: null,
      index: 0,
      position: { x: 10, y: -20 },
      ...mutation,
    };

    expect(() => parseCandidateOperations([operation])).toThrow();
  });

  it("accepts nullable placement fields and a safe existing-parent id", () => {
    expect(
      parseCandidateOperations([
        {
          kind: "placeCandidateRoot",
          nodeId: "node-1",
          parentId: "parent-1",
          index: Number.MAX_SAFE_INTEGER,
          position: null,
        },
      ]),
    ).toEqual([
      {
        kind: "placeCandidateRoot",
        nodeId: "node-1",
        parentId: "parent-1",
        index: Number.MAX_SAFE_INTEGER,
        position: null,
      },
    ]);
  });

  it.each(
    validOperations().map((operation) => [operation.kind, operation] as const),
  )(
    "rejects unknown fields for %s and its nested objects",
    (_kind, operation) => {
      expect(() =>
        parseCandidateOperations([{ ...operation, future: true }]),
      ).toThrow(/unknown field/i);

      if (operation.kind === "insertNode") {
        expect(() =>
          parseCandidateOperations([
            {
              ...operation,
              node: { ...operation.node, future: true },
            },
          ]),
        ).toThrow(/unknown field/i);
      }
    },
  );

  it.each([
    [
      "insertNode.components.transform",
      () => {
        const operation = validOperations()[0] as Extract<
          CandidateOperation,
          { kind: "insertNode" }
        >;
        return [
          {
            ...operation,
            node: {
              ...operation.node,
              components: {
                ...operation.node.components,
                transform: {
                  ...operation.node.components.transform,
                  future: true,
                },
              },
            },
          },
        ];
      },
    ],
    [
      "updateComponent.patch",
      () => {
        const operation = validOperations()[1] as Extract<
          CandidateOperation,
          { kind: "updateComponent" }
        >;
        return [{ ...operation, patch: { ...operation.patch, future: true } }];
      },
    ],
    [
      "insertCollectionItem.item",
      () => {
        const operation = validOperations()[2] as Extract<
          CandidateOperation,
          { kind: "insertCollectionItem" }
        >;
        return [{ ...operation, item: { ...operation.item, future: true } }];
      },
    ],
    [
      "updateCollectionItem.patch",
      () => {
        const operation = validOperations()[3] as Extract<
          CandidateOperation,
          { kind: "updateCollectionItem" }
        >;
        return [{ ...operation, patch: { ...operation.patch, future: true } }];
      },
    ],
    [
      "setTextContent.document.paragraphs",
      () => {
        const operation = validOperations()[5] as Extract<
          CandidateOperation,
          { kind: "setTextContent" }
        >;
        return [
          {
            ...operation,
            document: {
              paragraphs: [
                { ...operation.document.paragraphs[0], future: true },
              ],
            },
          },
        ];
      },
    ],
    [
      "applyTextMark.mark",
      () => {
        const operation = validOperations()[6] as Extract<
          CandidateOperation,
          { kind: "applyTextMark" }
        >;
        return [{ ...operation, mark: { ...operation.mark, future: true } }];
      },
    ],
    [
      "applyParagraphAttr.attr",
      () => {
        const operation = validOperations()[7] as Extract<
          CandidateOperation,
          { kind: "applyParagraphAttr" }
        >;
        return [{ ...operation, attr: { ...operation.attr, future: true } }];
      },
    ],
    [
      "applyToken.binding.target",
      () => {
        const operation = validOperations()[10] as Extract<
          CandidateOperation,
          { kind: "applyToken" }
        >;
        return [
          {
            ...operation,
            binding: {
              ...operation.binding,
              target: { ...operation.binding.target, future: true },
            },
          },
        ];
      },
    ],
    [
      "createTokenSet.set",
      () => {
        const operation = validOperations()[11] as Extract<
          CandidateOperation,
          { kind: "createTokenSet" }
        >;
        return [{ ...operation, set: { ...operation.set, future: true } }];
      },
    ],
    [
      "setToken.token.definition",
      () => {
        const operation = validOperations()[12] as Extract<
          CandidateOperation,
          { kind: "setToken" }
        >;
        return [
          {
            ...operation,
            token: {
              ...operation.token,
              definition: { ...operation.token.definition, future: true },
            },
          },
        ];
      },
    ],
    [
      "createThemeGroup.themeGroup",
      () => {
        const operation = validOperations()[13] as Extract<
          CandidateOperation,
          { kind: "createThemeGroup" }
        >;
        return [
          {
            ...operation,
            collection: { ...operation.themeGroup, future: true },
          },
        ];
      },
    ],
    [
      "addTheme.theme.sets",
      () => {
        const operation = validOperations()[14] as Extract<
          CandidateOperation,
          { kind: "addTheme" }
        >;
        return [
          {
            ...operation,
            mode: {
              ...operation.theme,
              sets: [{ ...operation.theme.sets[0], future: true }],
            },
          },
        ];
      },
    ],
  ] as const)("rejects unknown nested field at %s", (_label, makeInput) => {
    expect(() => parseCandidateOperations(makeInput())).toThrow(
      /unknown field/i,
    );
  });

  it("rejects future kinds, live text fragments, non-finite and out-of-range values", () => {
    expect(() => parseCandidateOperations([{ kind: "moveNode" }])).toThrow(
      /unknown.*kind/i,
    );
    expect(() =>
      parseCandidateOperations([
        {
          kind: "insertNode",
          node: {
            ...candidateNode("text-1", "text"),
            components: {
              ...candidateNode("text-1", "text").components,
              text: { doc: {} },
            },
          },
        },
      ]),
    ).toThrow(/text|unknown field/i);
    expect(() =>
      parseCandidateOperations([
        {
          kind: "insertNode",
          node: {
            ...candidateNode("node-1"),
            components: {
              ...candidateNode("node-1").components,
              transform: {
                ...candidateNode("node-1").components.transform,
                width: Number.POSITIVE_INFINITY,
              },
            },
          },
        },
      ]),
    ).toThrow(/finite|number/i);
    expect(() =>
      parseCandidateOperations([
        {
          kind: "applyTextMark",
          nodeId: "node-1",
          range: { paragraphId: "p-1", from: -1, to: 1 },
          mark: { type: "fontSize", value: 16, tokenRef: null },
        },
      ]),
    ).toThrow(/range|from/i);
    expect(() =>
      parseCandidateOperations([
        {
          kind: "insertNode",
          node: {
            ...candidateNode("node-1"),
            components: {
              ...candidateNode("node-1").components,
              appearance: {
                ...candidateNode("node-1").components.appearance,
                opacity: 1.01,
              },
            },
          },
        },
      ]),
    ).toThrow(/opacity|range/i);
    expect(() =>
      parseCandidateOperations([
        {
          kind: "setTextContent",
          nodeId: "text-1",
          document: { paragraphs: [{ id: "arbitrary", text: "Hello" }] },
        },
      ]),
    ).toThrow(/paragraph.*id|canonical/i);
    expect(() =>
      parseCandidateOperations([
        {
          kind: "addTheme",
          themeGroupId: "collection-1",
          theme: {
            id: "mode-1",
            name: "Light",
            groupId: "theme",
            sets: [],
            contentHash: "sha256:".padEnd(71, "0"),
          },
        },
      ]),
    ).toThrow(/unknown field/i);
  });

  it.each([
    [
      "layout",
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
              distribution: { mode: "packed", gap: 10_000_001 },
              wrap: false,
              counterAxis: { mode: "auto" },
              stacking: "last-on-top",
              padding: { top: 0, right: 0, bottom: 0, left: 0 },
              strokesIncludedInLayout: true,
            },
          },
        },
      },
    ],
    [
      "wrapped row gap",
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
              distribution: { mode: "packed", gap: 8 },
              wrap: true,
              counterAxis: { mode: "auto", gap: 10_000_001 },
              stacking: "last-on-top",
              padding: { top: 0, right: 0, bottom: 0, left: 0 },
              strokesIncludedInLayout: true,
            },
          },
        },
      },
    ],
    [
      "layout child",
      {
        kind: "updateComponent",
        nodeId: "node-1",
        patch: {
          component: "layoutChild",
          value: {
            sizing: { horizontal: "fill", vertical: "fixed" },
            participation: "flow",
            bounds: { horizontal: { min: -1 }, vertical: {} },
          },
        },
      },
    ],
    [
      "layout grid",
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
                gutter: 10_000_001,
                margin: 0,
                alignment: "min",
              },
            ],
          },
        },
      },
    ],
    [
      "path",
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
                    x: 10_000_001,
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
    ],
    [
      "points",
      {
        kind: "updateComponent",
        nodeId: "node-1",
        patch: {
          component: "points",
          value: { points: [[10_000_001, 0]] },
        },
      },
    ],
    [
      "effect",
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
            spread: 10_000_001,
          },
        },
      },
    ],
    [
      "stroke",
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
            dashOffset: 10_000_001,
          },
        },
      },
    ],
    [
      "gradient",
      {
        kind: "insertCollectionItem",
        nodeId: "node-1",
        item: {
          id: "fill-gradient",
          collection: "fills",
          value: {
            referenceId: "fill-gradient",
            opacity: 1,
            visible: true,
            paint: {
              type: "linear-gradient",
              angle: 10_000_001,
              stops: [
                {
                  id: "stop-0",
                  position: 0,
                  color: { r: 0, g: 0, b: 0, a: 1 },
                },
                {
                  id: "stop-1",
                  position: 1,
                  color: { r: 1, g: 1, b: 1, a: 1 },
                },
              ],
            },
          },
        },
      },
    ],
    [
      "image transform",
      {
        kind: "updateComponent",
        nodeId: "node-1",
        patch: {
          component: "image",
          value: {
            src: "image-1",
            fit: "crop",
            cropTransform: [1, 0, 10_000_001, 0, 1, 0],
          },
        },
      },
    ],
    [
      "text mark",
      {
        kind: "applyTextMark",
        nodeId: "text-1",
        range: { paragraphId: "p-1", from: 0, to: 0 },
        mark: { type: "fontSize", value: -1, tokenRef: null },
      },
    ],
    [
      "paragraph attr",
      {
        kind: "applyParagraphAttr",
        nodeId: "text-1",
        paragraphId: "p-1",
        attr: { type: "paragraphSpacing", value: 10_000_001 },
      },
    ],
  ] as const)(
    "rejects out-of-range numeric values in the %s family",
    (_family, operation) => {
      expect(() => parseCandidateOperations([operation])).toThrow(/range/i);
    },
  );
});
