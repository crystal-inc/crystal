import {
  buildTextDocFragment,
  createNode,
  DEFAULT_TEXT_CREATION_DEFAULTS,
  type BaseNode,
  type TextCreationDefaults,
  type TextDocParagraph,
  type TextDocRun,
} from "@repo/engine/nodes";
import type { ViewportState } from "@repo/engine/geometry";
import type { SceneGraphLike } from "@repo/engine/scene";
import {
  parseVariableId,
  type Variable,
  type VariableStore,
} from "@repo/engine/variables";

export const E2E_WORKSPACE = {
  id: "e2e-workspace",
  name: "E2E workspace",
} as const;

/**
 * Empty world-space band reserved for same-scenario text-default probes.
 * Its bounds include the complete geometry-drag rectangle plus conservative
 * click-target margins; concrete probe points remain local to the E2E specs.
 */
export const TEXT_DEFAULTS_PROBE_REGION = {
  x: 40,
  y: 520,
  width: 540,
  height: 90,
} as const;

export type E2EScenarioId = "empty" | "text-defaults";
export type E2ESessionStorageMode = "clear" | "preserve";

export interface E2EViewportPrecondition {
  readonly x: number;
  readonly y: number;
  readonly scale: number;
}

export interface E2EScenarioRequest {
  readonly scenarioId: E2EScenarioId;
  readonly viewport: E2EViewportPrecondition;
  readonly sessionStorage: E2ESessionStorageMode;
}

export interface E2EScenarioPage {
  readonly key: string;
  readonly name: string;
}

export interface E2EScenarioBuildContext {
  readonly pages: ReadonlyMap<string, SceneGraphLike>;
  readonly variables: VariableStore;
}

export interface E2EScenarioEntry {
  readonly id: E2EScenarioId;
  readonly pages: readonly E2EScenarioPage[];
  readonly activePageKey: string;
  readonly viewport: ViewportState;
  readonly build: (context: E2EScenarioBuildContext) => void;
}

type TextMark = TextDocRun["marks"][number];

interface TextFixture {
  readonly name: string;
  readonly defaults?: TextCreationDefaults;
  readonly paragraphs?: readonly TextDocParagraph[];
  readonly variableSources?: Readonly<Record<string, string>>;
  readonly appearance?: {
    readonly visible?: boolean;
    readonly locked?: boolean;
  };
  readonly textComponent?: {
    readonly autoResize?: "fixed" | "auto-height" | "auto-width" | "auto-both";
    readonly textTruncation?: "none" | "ending";
    readonly maxLines?: number | null;
    readonly leadingTrim?: "none" | "cap-height";
    readonly hangingPunctuation?: boolean;
    readonly hangingList?: boolean;
  };
  readonly parentId?: string;
}

const MAIN_PAGE = { key: "main", name: "Page 1" } as const;
const SECONDARY_PAGE = { key: "secondary", name: "Page 2" } as const;

const BASELINE = DEFAULT_TEXT_CREATION_DEFAULTS;
const FONT_SIZE_50_A = "e2e.font-size-50-a";
const FONT_SIZE_50_B = "e2e.font-size-50-b";
const TYPOGRAPHY = "e2e.typography";
const DANGLING_FONT_SIZE = "e2e.missing-font-size";

function requirePage(
  context: E2EScenarioBuildContext,
  key: string,
): SceneGraphLike {
  const page = context.pages.get(key);
  if (!page) {
    throw new Error(`E2E scenario is missing page ${JSON.stringify(key)}`);
  }
  return page;
}

function addGlobalSet(
  variables: VariableStore,
  entries: readonly {
    readonly id: string;
    readonly path: string;
    readonly variable: Variable;
  }[] = [],
): void {
  const setId = "e2e-global";
  const result = variables.addSet({
    id: setId,
    name: "global",
    variables: {},
  });
  if (!result.ok) {
    throw new Error(`Could not create the E2E variable set: ${result.reason}`);
  }
  for (const entry of entries) {
    const variableId = parseVariableId(entry.id);
    const write = variables.setVariable(setId, variableId, {
      ...entry.variable,
      id: variableId,
      setId,
      path: entry.path,
      name: entry.path,
    });
    if (!write.ok) {
      throw new Error(
        `Could not create E2E variable ${JSON.stringify(entry.path)}: ${write.reason}`,
      );
    }
  }
}

function mark(
  type: string,
  value: unknown,
  variableRef: string | null = null,
): TextMark {
  return { type, attrs: { value, variableRef } };
}

function stickyMarks(
  defaults: TextCreationDefaults,
  variableRefs: Readonly<Partial<Record<
    "fontFamily" | "fontWeight" | "fontSize" | "lineHeight" | "letterSpacing",
    string
  >>> = {},
): readonly TextMark[] {
  return [
    mark("fontFamily", defaults.fontFamily, variableRefs.fontFamily ?? null),
    mark("fontWeight", defaults.fontWeight, variableRefs.fontWeight ?? null),
    mark("fontSize", defaults.fontSize, variableRefs.fontSize ?? null),
    mark("lineHeight", defaults.lineHeight, variableRefs.lineHeight ?? null),
    mark(
      "letterSpacing",
      defaults.letterSpacing,
      variableRefs.letterSpacing ?? null,
    ),
  ];
}

function paragraph(
  text: string,
  defaults: TextCreationDefaults,
  options: {
    readonly variableRefs?: Parameters<typeof stickyMarks>[1];
    readonly extraMarks?: readonly TextMark[];
    readonly paragraphSpacing?: number;
    readonly paragraphIndent?: number;
  } = {},
): TextDocParagraph {
  return {
    attrs: {
      textAlign: defaults.horizontalAlignment,
      paragraphSpacing: options.paragraphSpacing ?? 0,
      paragraphIndent: options.paragraphIndent ?? 0,
    },
    runs: [
      {
        text,
        marks: [
          ...stickyMarks(defaults, options.variableRefs),
          ...(options.extraMarks ?? []),
        ],
      },
    ],
  };
}

function fixtureId(name: string): string {
  return `e2e-${name.toLowerCase()}`;
}

function fixtureTransform(index: number) {
  // Keep every ordinary source inside the unobscured canvas at the default
  // E2E viewport. Three compact columns avoid placing the fourth source under
  // the inspector, while compact rows keep the final sources above the
  // floating toolbar and reachable by the same real canvas pointer path.
  const column = index % 3;
  const row = Math.floor(index / 3);
  return {
    x: 40 + column * 230,
    y: 40 + row * 80,
    width: 190,
    height: 64,
    rotation: 0,
  };
}

function addTextFixture(
  graph: SceneGraphLike,
  fixture: TextFixture,
  index: number,
): BaseNode {
  const defaults = fixture.defaults ?? BASELINE;
  const base = createNode(
    "text",
    { transform: fixtureTransform(index) },
    { textCreationDefaults: defaults },
  );
  const baseText = base.components.text;
  if (!baseText) throw new Error("Text fixture factory omitted text data");
  const node: BaseNode = {
    ...base,
    id: fixtureId(fixture.name),
    name: fixture.name,
    components: {
      ...base.components,
      appearance: {
        ...base.components.appearance,
        ...fixture.appearance,
      },
      text: {
        ...baseText,
        autoResize: "fixed",
        ...fixture.textComponent,
        verticalAlign: defaults.verticalAlignment,
        doc: buildTextDocFragment(
          fixture.paragraphs ?? [paragraph(fixture.name, defaults)],
        ),
      },
      ...(fixture.variableSources
        ? {
            valueSources: {
              sources: Object.fromEntries(
                Object.entries(fixture.variableSources).map(
                  ([field, source]) => [
                    `text:${field}`,
                    {
                      source: `{${source}}`,
                      ...(source === TYPOGRAPHY ? { subField: field } : {}),
                    },
                  ],
                ),
              ),
            },
          }
        : {}),
    },
  };
  graph.addNode(node, fixture.parentId ?? null);
  return node;
}

function buildEmptyScenario(context: E2EScenarioBuildContext): void {
  requirePage(context, "main");
  addGlobalSet(context.variables);
}

function buildTextDefaultsScenario(context: E2EScenarioBuildContext): void {
  const graph = requirePage(context, "main");
  requirePage(context, "secondary");
  addGlobalSet(context.variables, [
    {
      id: "e2e-font-size-50-a",
      path: FONT_SIZE_50_A,
      variable: {
        name: FONT_SIZE_50_A,
        type: "fontSize",
        value: { type: "fontSize", source: "50" },
      },
    },
    {
      id: "e2e-font-size-50-b",
      path: FONT_SIZE_50_B,
      variable: {
        name: FONT_SIZE_50_B,
        type: "fontSize",
        value: { type: "fontSize", source: "50" },
      },
    },
    {
      id: "e2e-typography",
      path: TYPOGRAPHY,
      variable: {
        name: TYPOGRAPHY,
        type: "typography",
        value: {
          type: "typography",
          parts: {
            fontFamily: "Inter",
            fontWeight: "600",
            fontSize: "36",
            lineHeight: "42px",
            letterSpacing: "2%",
            paragraphSpacing: "19",
            paragraphIndent: "11",
            textCase: "title",
            textDecoration: "strike",
          },
        },
      },
    },
  ]);

  const bold30: TextCreationDefaults = {
    ...BASELINE,
    fontWeight: 700,
    fontSize: 30,
    lineHeight: { unit: "px", value: 24 },
    letterSpacing: { unit: "percent", value: 5 },
    horizontalAlignment: "right",
    verticalAlignment: "bottom",
  };
  const regular12: TextCreationDefaults = { ...BASELINE, fontSize: 12 };
  const size44: TextCreationDefaults = { ...BASELINE, fontSize: 44 };
  const size33: TextCreationDefaults = { ...BASELINE, fontSize: 33 };
  const size27: TextCreationDefaults = { ...BASELINE, fontSize: 27 };
  const size50: TextCreationDefaults = { ...BASELINE, fontSize: 50 };
  const typographyDefaults: TextCreationDefaults = {
    ...BASELINE,
    fontWeight: 600,
    fontSize: 36,
    lineHeight: { unit: "px", value: 42 },
    letterSpacing: { unit: "percent", value: 2 },
    horizontalAlignment: "center",
    verticalAlignment: "middle",
  };

  let index = 0;
  addTextFixture(graph, { name: "T-BASE16" }, index++);
  addTextFixture(
    graph,
    { name: "T-BOLD30", defaults: bold30 },
    index++,
  );
  addTextFixture(
    graph,
    { name: "T-REG12", defaults: regular12 },
    index++,
  );
  addTextFixture(
    graph,
    {
      name: "T-MIX-INLINE",
      paragraphs: [
        {
          attrs: {
            textAlign: "left",
            paragraphSpacing: 0,
            paragraphIndent: 0,
          },
          runs: [
            {
              text: "ABC",
              marks: stickyMarks({ ...BASELINE, fontSize: 40 }),
            },
            {
              text: "DEF",
              marks: stickyMarks({ ...BASELINE, fontSize: 18 }),
            },
          ],
        },
      ],
    },
    index++,
  );
  addTextFixture(
    graph,
    {
      name: "T-MIX-LINES",
      paragraphs: [
        paragraph("ABC", { ...BASELINE, fontSize: 40 }),
        paragraph("DEF", { ...BASELINE, fontSize: 18 }),
      ],
    },
    index++,
  );
  addTextFixture(
    graph,
    {
      name: "T-MIX-LINE-HEIGHT",
      paragraphs: [
        {
          attrs: {
            textAlign: "left",
            paragraphSpacing: 0,
            paragraphIndent: 0,
          },
          runs: [
            { text: "ABC", marks: stickyMarks(BASELINE) },
            {
              text: "DEF",
              marks: stickyMarks({
                ...BASELINE,
                lineHeight: { unit: "px", value: 24 },
              }),
            },
          ],
        },
      ],
    },
    index++,
  );
  addTextFixture(
    graph,
    { name: "T-SAME44-A", defaults: size44 },
    index++,
  );
  addTextFixture(
    graph,
    { name: "T-SAME44-B", defaults: size44 },
    index++,
  );
  addTextFixture(
    graph,
    {
      name: "T-HIDDEN",
      defaults: size33,
      appearance: { visible: false },
    },
    index++,
  );
  addTextFixture(
    graph,
    {
      name: "T-LOCKED",
      defaults: size33,
      appearance: { locked: true },
    },
    index++,
  );

  const componentSetId = "e2e-text-component-set";
  const componentVariantId = "e2e-text-component-variant";
  const componentSet = {
    ...createNode("frame", {
      // Component sets continuously fit their variants with 20 world units of
      // padding. Seed the already-canonical geometry so fixture validation
      // observes the same scene before and after renderer settlement.
      transform: { x: 60, y: 800, width: 260, height: 140, rotation: 0 },
      component: { isComponent: true },
      componentSet: { defaultVariantId: componentVariantId },
    }),
    id: componentSetId,
    name: "E2E text component set",
  };
  graph.addNode(componentSet);
  const componentVariant = {
    ...createNode("frame", {
      transform: { x: 20, y: 20, width: 220, height: 100, rotation: 0 },
      component: { isComponent: true },
    }),
    id: componentVariantId,
    name: "E2E text component variant",
  };
  graph.addNode(componentVariant, componentSetId);
  addTextFixture(
    graph,
    {
      name: "T-IN-INSTANCE",
      defaults: size27,
      parentId: componentVariantId,
    },
    index++,
  );
  const instance = {
    ...createNode("frame", {
      transform: { x: 360, y: 820, width: 220, height: 100, rotation: 0 },
      instance: {
        mainComponentId: componentSetId,
        activeVariantId: componentVariantId,
      },
    }),
    id: "e2e-text-component-instance",
    name: "E2E text component instance",
  };
  graph.addNode(instance);

  addTextFixture(
    graph,
    {
      name: "T-VARIABLE",
      defaults: size50,
      paragraphs: [
        paragraph("T-VARIABLE", size50, {
          variableRefs: { fontSize: FONT_SIZE_50_A },
        }),
      ],
      variableSources: { fontSize: FONT_SIZE_50_A },
    },
    index++,
  );
  addTextFixture(
    graph,
    {
      name: "T-DIFFERENT-VARIABLES-SAME50",
      defaults: size50,
      paragraphs: [
        {
          attrs: {
            textAlign: "left",
            paragraphSpacing: 0,
            paragraphIndent: 0,
          },
          runs: [
            {
              text: "ABC",
              marks: stickyMarks(size50, { fontSize: FONT_SIZE_50_A }),
            },
            {
              text: "DEF",
              marks: stickyMarks(size50, { fontSize: FONT_SIZE_50_B }),
            },
          ],
        },
      ],
      variableSources: { fontSize: FONT_SIZE_50_A },
    },
    index++,
  );
  addTextFixture(
    graph,
    {
      name: "T-VARIABLE-AND-LITERAL50",
      defaults: size50,
      paragraphs: [
        {
          attrs: {
            textAlign: "left",
            paragraphSpacing: 0,
            paragraphIndent: 0,
          },
          runs: [
            {
              text: "ABC",
              marks: stickyMarks(size50, { fontSize: FONT_SIZE_50_A }),
            },
            { text: "DEF", marks: stickyMarks(size50) },
          ],
        },
      ],
      variableSources: { fontSize: FONT_SIZE_50_A },
    },
    index++,
  );
  addTextFixture(
    graph,
    {
      name: "T-UNRESOLVABLE-VARIABLE",
      paragraphs: [
        paragraph("T-UNRESOLVABLE-VARIABLE", BASELINE, {
          variableRefs: { fontSize: DANGLING_FONT_SIZE },
        }),
      ],
      variableSources: { fontSize: DANGLING_FONT_SIZE },
    },
    index++,
  );
  addTextFixture(
    graph,
    {
      name: "T-TYPOGRAPHY",
      defaults: typographyDefaults,
      paragraphs: [
        paragraph("T-TYPOGRAPHY", typographyDefaults, {
          variableRefs: {
            fontFamily: TYPOGRAPHY,
            fontWeight: TYPOGRAPHY,
            fontSize: TYPOGRAPHY,
            lineHeight: TYPOGRAPHY,
            letterSpacing: TYPOGRAPHY,
          },
          paragraphSpacing: 19,
          paragraphIndent: 11,
          extraMarks: [
            mark("textCase", "title", TYPOGRAPHY),
            mark("textDecoration", "strike", TYPOGRAPHY),
          ],
        }),
      ],
      variableSources: {
        fontFamily: TYPOGRAPHY,
        fontWeight: TYPOGRAPHY,
        fontSize: TYPOGRAPHY,
        lineHeight: TYPOGRAPHY,
        letterSpacing: TYPOGRAPHY,
        paragraphSpacing: TYPOGRAPHY,
        paragraphIndent: TYPOGRAPHY,
        textCase: TYPOGRAPHY,
        textDecoration: TYPOGRAPHY,
      },
    },
    index++,
  );
  addTextFixture(
    graph,
    {
      name: "T-EXCLUDED-PROPERTIES",
      paragraphs: [
        paragraph("T-EXCLUDED-PROPERTIES", BASELINE, {
          paragraphSpacing: 37,
          paragraphIndent: 23,
          extraMarks: [
            mark("color", "#ff00ff"),
            mark("textCase", "upper"),
            mark("textDecoration", "underline"),
            mark("textDecorationStyle", "wavy"),
            mark("textDecorationOffset", 7),
            mark("textDecorationThickness", 3),
            mark("hyperlink", {
              type: "url",
              value: "https://example.test/excluded",
            }),
          ],
        }),
      ],
      textComponent: {
        autoResize: "fixed",
        textTruncation: "ending",
        maxLines: 2,
        leadingTrim: "cap-height",
        hangingPunctuation: true,
        hangingList: true,
      },
    },
    index++,
  );

  const rectangle = {
    ...createNode("rect", { transform: fixtureTransform(index) }),
    id: fixtureId("NON-TEXT-RECT"),
    name: "NON-TEXT-RECT",
  };
  graph.addNode(rectangle);
}

export const E2E_SCENARIOS: Record<E2EScenarioId, E2EScenarioEntry> = {
  empty: {
    id: "empty",
    pages: [MAIN_PAGE],
    activePageKey: MAIN_PAGE.key,
    viewport: { x: 0, y: 0, scale: 1 },
    build: buildEmptyScenario,
  },
  "text-defaults": {
    id: "text-defaults",
    pages: [MAIN_PAGE, SECONDARY_PAGE],
    activePageKey: MAIN_PAGE.key,
    viewport: { x: 0, y: 0, scale: 1 },
    build: buildTextDefaultsScenario,
  },
};

export const E2E_SCENARIO_ENTRIES: readonly E2EScenarioEntry[] =
  Object.values(E2E_SCENARIOS);

export const INITIAL_E2E_SCENARIO = E2E_SCENARIOS.empty;

export function parseE2EViewportPrecondition(
  serialized: string,
): E2EViewportPrecondition {
  const parsed: unknown = JSON.parse(serialized);
  if (parsed === null || typeof parsed !== "object") {
    throw new Error("E2E viewport precondition must be an object");
  }
  const candidate = parsed as Readonly<Record<string, unknown>>;
  if (
    typeof candidate.x !== "number" ||
    typeof candidate.y !== "number" ||
    typeof candidate.scale !== "number" ||
    !Number.isFinite(candidate.x) ||
    !Number.isFinite(candidate.y) ||
    !Number.isFinite(candidate.scale) ||
    candidate.scale <= 0
  ) {
    throw new Error(
      "E2E viewport precondition requires finite x/y and a positive finite scale",
    );
  }
  return {
    x: candidate.x,
    y: candidate.y,
    scale: candidate.scale,
  };
}
