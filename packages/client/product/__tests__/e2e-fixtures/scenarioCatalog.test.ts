import {
  createStandaloneSceneGraph,
  createStandaloneVariableStore,
} from "@repo/engine/testing";
import { textFragmentToPmJson } from "@repo/engine/nodes";
import {
  getIntersectionArea,
  getNodeRotatedVisualBounds,
} from "@repo/engine/geometry";
import { describe, expect, expectTypeOf, it } from "vitest";
import {
  E2E_SCENARIOS,
  E2E_SCENARIO_ENTRIES,
  E2E_WORKSPACE,
  INITIAL_E2E_SCENARIO,
  TEXT_PROPERTIES_PROBE_REGION,
  type E2EScenarioId,
} from "@/features/e2e-fixtures/scenarioCatalog";

describe("scenarioCatalog", () => {
  it('owns one canonical workspace and the approved E2E scenarios', () => {
    expect(E2E_WORKSPACE).toEqual({
      id: "e2e-workspace",
      name: "E2E workspace",
    });
    expectTypeOf<keyof typeof E2E_SCENARIOS>().toEqualTypeOf<E2EScenarioId>();
    expect(Object.keys(E2E_SCENARIOS)).toEqual([
      "empty",
      'text-properties',
      'component-instance-property-overrides',
    ]);
    expect(E2E_SCENARIO_ENTRIES).toEqual([
      INITIAL_E2E_SCENARIO,
      E2E_SCENARIOS['text-properties'],
      E2E_SCENARIOS['component-instance-property-overrides'],
    ]);
    expect(INITIAL_E2E_SCENARIO).toMatchObject({
      id: "empty",
      activePageKey: "main",
      pages: [{ key: "main", name: "Page 1" }],
      viewport: { x: 0, y: 0, scale: 1 },
    });
    expect(E2E_SCENARIOS['text-properties']).toMatchObject({
      id: 'text-properties',
      activePageKey: "main",
      pages: [
        { key: "main", name: "Page 1" },
        { key: "secondary", name: "Page 2" },
      ],
      viewport: { x: 0, y: 0, scale: 1 },
    });
    expect(E2E_SCENARIOS['component-instance-property-overrides']).toMatchObject({
      id: 'component-instance-property-overrides',
      activePageKey: "main",
      pages: [{ key: "main", name: "Page 1" }],
      viewport: { x: 0, y: 0, scale: 1 },
    });
  });

  it("builds the empty scenario deterministically without product nodes", () => {
    for (let build = 0; build < 2; build += 1) {
      const graph = createStandaloneSceneGraph();
      const variables = createStandaloneVariableStore();
      INITIAL_E2E_SCENARIO.build({
        pages: new Map([["main", graph]]),
        variables,
      });
      expect([...graph.getAllNodes().values()]).toEqual([]);
      expect([...variables.getSets().values()].map((set) => set.name)).toEqual([
        "global",
      ]);
    }
  });

  it('builds component instance override sources as deterministic ordinary scene data', () => {
    const scenario = E2E_SCENARIOS['component-instance-property-overrides'];

    for (let build = 0; build < 2; build += 1) {
      const main = createStandaloneSceneGraph();
      scenario.build({
        pages: new Map([["main", main]]),
        variables: createStandaloneVariableStore(),
      });

      const nodesByName = new Map(
        [...main.getAllNodes().values()].map((node) => [node.name, node]),
      );
      expect([...nodesByName.keys()]).toEqual([
        'Main Component',
        'Default',
        'Caption',
        'Instance A',
        'Instance B',
        'Instance C',
        'History Sentinel',
      ]);
      // The caption is what makes this component tell the two instance paint
      // paths apart: only one of them draws text.
      expect(nodesByName.get('Caption')?.parentId).toBe(
        'e2e-component-override-variant',
      );
      expect(nodesByName.get('Main Component')?.components.componentSet).toEqual({
        defaultVariantId: 'e2e-component-override-variant',
      });
      expect(nodesByName.get('Main Component')?.components.transform).toMatchObject({
        x: 60,
        y: 60,
        width: 240,
        height: 140,
      });
      expect(nodesByName.get('Default')?.parentId).toBe(
        'e2e-component-override-set',
      );
      expect(nodesByName.get('Default')?.components.transform).toMatchObject({
        x: 0,
        y: 0,
        width: 240,
        height: 140,
      });
      expect(nodesByName.get('Instance A')?.components.instance).toEqual({
        mainComponentId: 'e2e-component-override-set',
        activeVariantId: 'e2e-component-override-variant',
      });
      expect(nodesByName.get('History Sentinel')?.components.transform.width).toBe(
        120,
      );

      const variant = nodesByName.get('Default');
      expect(variant?.components.fills?.fills).toEqual([
        {
          paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
          opacity: 1,
          visible: true,
        },
        {
          paint: { type: 'solid', color: { r: 1, g: 1, b: 1, a: 1 } },
          opacity: 0.2,
          visible: true,
        },
      ]);
      expect(variant?.components.strokes?.strokes).toEqual([
        {
          paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
          weight: { kind: 'uniform', value: 1 },
          opacity: 1,
          position: 'center',
          visible: true,
        },
        {
          paint: {
            type: 'solid',
            color: {
              r: 0.5019607843137255,
              g: 0.5019607843137255,
              b: 0.5019607843137255,
              a: 1,
            },
          },
          weight: { kind: 'uniform', value: 2 },
          opacity: 1,
          position: 'center',
          visible: true,
        },
      ]);
      expect(variant?.components.effects?.effects).toEqual([
        {
          type: 'dropShadow',
          visible: true,
          color: { r: 0, g: 0, b: 0, a: 1 },
          offset: { x: 0, y: 4 },
          radius: 4,
          spread: 0,
        },
        { type: 'blur', visible: true, radius: 4 },
      ]);

      for (const name of ['Instance A', 'Instance B', 'Instance C']) {
        const instance = nodesByName.get(name);
        expect(instance?.components.fills).toBeUndefined();
        expect(instance?.components.strokes).toBeUndefined();
        expect(instance?.components.effects).toBeUndefined();
      }
    }
  });

  it('builds every approved text-property source as ordinary deterministic product data', () => {
    const scenario = E2E_SCENARIOS['text-properties'];
    const main = createStandaloneSceneGraph();
    const secondary = createStandaloneSceneGraph();
    const variables = createStandaloneVariableStore();

    scenario.build({
      pages: new Map([
        ["main", main],
        ["secondary", secondary],
      ]),
      variables,
    });

    const approvedNames = [
      "T-BASE16",
      "T-BOLD30",
      "T-REG12",
      "T-MIX-INLINE",
      "T-MIX-LINES",
      "T-MIX-LINE-HEIGHT",
      "T-SAME44-A",
      "T-SAME44-B",
      "T-HIDDEN",
      "T-LOCKED",
      "T-IN-INSTANCE",
      "T-VARIABLE",
      "T-DIFFERENT-VARIABLES-SAME50",
      "T-VARIABLE-AND-LITERAL50",
      "T-UNRESOLVABLE-VARIABLE",
      "T-TYPOGRAPHY",
      "T-EXCLUDED-PROPERTIES",
      "NON-TEXT-RECT",
    ];
    const nodesByName = new Map(
      [...main.getAllNodes().values()].map((node) => [node.name, node]),
    );
    for (const name of approvedNames) {
      expect(nodesByName.has(name), `missing fixture ${name}`).toBe(true);
    }
    expect([...secondary.getAllNodes().values()]).toEqual([]);

    const base = nodesByName.get("T-BASE16");
    expect(base?.type).toBe("text");
    expect(base?.components.text?.autoResize).toBe("fixed");
    expect(base?.components.text?.verticalAlign).toBe("top");
    expect(textFragmentToPmJson(base!.components.text!.doc)).toMatchObject({
      content: [
        {
          attrs: { textAlign: "left" },
          content: [
            {
              marks: expect.arrayContaining([
                {
                  type: "fontFamily",
                  attrs: { value: "Inter", variableRef: null },
                },
                {
                  type: "fontWeight",
                  attrs: { value: 400, variableRef: null },
                },
                {
                  type: "fontSize",
                  attrs: { value: 16, variableRef: null },
                },
                {
                  type: "lineHeight",
                  attrs: { value: { unit: "auto" }, variableRef: null },
                },
                {
                  type: "letterSpacing",
                  attrs: {
                    value: { unit: "percent", value: 0 },
                    variableRef: null,
                  },
                },
              ]),
            },
          ],
        },
      ],
    });

    const bold = nodesByName.get("T-BOLD30");
    expect(bold?.components.text?.verticalAlign).toBe("bottom");
    expect(textFragmentToPmJson(bold!.components.text!.doc)).toMatchObject({
      content: [
        {
          attrs: { textAlign: "right" },
          content: [
            {
              marks: expect.arrayContaining([
                {
                  type: "fontWeight",
                  attrs: { value: 700, variableRef: null },
                },
                {
                  type: "fontSize",
                  attrs: { value: 30, variableRef: null },
                },
                {
                  type: "lineHeight",
                  attrs: {
                    value: { unit: "px", value: 24 },
                    variableRef: null,
                  },
                },
                {
                  type: "letterSpacing",
                  attrs: {
                    value: { unit: "percent", value: 5 },
                    variableRef: null,
                  },
                },
              ]),
            },
          ],
        },
      ],
    });

    const hidden = nodesByName.get("T-HIDDEN");
    const locked = nodesByName.get("T-LOCKED");
    expect(hidden?.components.appearance.visible).toBe(false);
    expect(locked?.components.appearance.locked).toBe(true);

    expect(
      nodesByName.get("E2E text component set")?.components.transform,
    ).toMatchObject({ x: 80, y: 820, width: 220, height: 100 });
    expect(
      nodesByName.get("E2E text component variant")?.components.transform,
    ).toMatchObject({ x: 0, y: 0, width: 220, height: 100 });

    expect(
      [...variables.getSets().values()].flatMap((set) =>
        [...set.variables.values()].map((variable) => variable.path),
      ),
    ).toEqual(
      expect.arrayContaining([
        "e2e.font-size-50-a",
        "e2e.font-size-50-b",
        "e2e.typography",
      ]),
    );
  });

  it('keeps fixture geometry outside the reserved text-properties probe region', () => {
    expect(TEXT_PROPERTIES_PROBE_REGION).toEqual({
      x: 40,
      y: 520,
      width: 540,
      height: 90,
    });

    const scenario = E2E_SCENARIOS['text-properties'];
    const main = createStandaloneSceneGraph();
    const secondary = createStandaloneSceneGraph();
    scenario.build({
      pages: new Map([
        ["main", main],
        ["secondary", secondary],
      ]),
      variables: createStandaloneVariableStore(),
    });

    for (const node of main.getAllNodes().values()) {
      const bounds = getNodeRotatedVisualBounds(main, node.id);
      const conservativeHitBounds = {
        x: bounds.x - 16,
        y: bounds.y - 16,
        width: bounds.width + 32,
        height: bounds.height + 32,
      };
      expect(
        getIntersectionArea(
          conservativeHitBounds,
          TEXT_PROPERTIES_PROBE_REGION,
        ),
        `${node.name} overlaps the reserved text-properties probe region`,
      ).toBe(0);
    }
  });
});
