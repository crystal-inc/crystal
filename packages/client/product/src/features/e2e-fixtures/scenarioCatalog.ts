import {
  buildTextDocFragment,
  createInstanceNode,
  createNode,
  DEFAULT_TEXT_CREATION_PROPERTIES,
  type BaseNode,
  type TextCreationProperties,
  type TextDocParagraph,
  type TextDocRun,
} from '@repo/engine/nodes';
import type { ViewportState } from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { Effect, Fill, Stroke } from '@repo/paint';
import {
  parseVariableId,
  type Variable,
  type VariableStore,
} from '@repo/engine/variables';

export const E2E_WORKSPACE = {
  id: 'e2e-workspace',
  name: 'E2E workspace',
} as const;

/**
 * Empty world-space band reserved for same-scenario text-property probes.
 * Its bounds include the complete geometry-drag rectangle plus conservative
 * click-target margins; concrete probe points remain local to the E2E specs.
 */
export const TEXT_PROPERTIES_PROBE_REGION = {
  x: 40,
  y: 520,
  width: 540,
  height: 90,
} as const;

export type E2EScenarioId =
  | 'empty'
  | 'text-properties'
  | 'component-instance-property-overrides'
  | 'selection-transforms';
export type E2ESessionStorageMode = 'clear' | 'preserve';

/**
 * Stable case-name reservations for the resolved transform rows represented by
 * the selection-transforms fixture. A derived reservation here is intentionally
 * not protected-manifest provenance or authorization for a later executable
 * E2E spec; those gates are evaluated separately when that spec is implemented.
 */
export const SELECTION_TRANSFORM_E2E_CASES = [
  {
    id: 'TRN-SCALE-001',
    title: 'diagonal modifier scale uses the strongest axis',
    classification: 'measured',
  },
  {
    id: 'TRN-SCALE-002',
    title:
      'rotated group scale keeps the opposite published-frame handle fixed',
    classification: 'measured',
  },
  {
    id: 'TRN-RESIZE-001',
    title:
      'Shift and Alt resize recompute uniformity and anchor at the stationary pointer',
    classification: 'owner-decided',
  },
  {
    id: 'TRN-FLIP-002B',
    title:
      'panel flip keeps single selection in place and reflects multi-selection by scope',
    classification: 'owner-decided',
  },
  {
    id: 'TRN-CARRY-001',
    title: 'a selected descendant is transformed exactly once by its own scope',
    classification: 'derived',
  },
  {
    id: 'TRN-SCALE-003',
    title: 'a rotated-frame drag uses the published local axes',
    classification: 'derived',
  },
] as const;

function assertUniqueE2EPublicNodeNames(
  nodes: Iterable<Pick<BaseNode, 'name'>>,
): void {
  const publicNames = new Set<string>();
  for (const node of nodes) {
    if (publicNames.has(node.name)) {
      throw new Error(
        `E2E scenarios require a unique public node name; duplicate ${JSON.stringify(node.name)}`,
      );
    }
    publicNames.add(node.name);
  }
}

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

type TextMark = TextDocRun['marks'][number];

interface TextFixture {
  readonly name: string;
  readonly properties?: TextCreationProperties;
  readonly paragraphs?: readonly TextDocParagraph[];
  readonly variableSources?: Readonly<Record<string, string>>;
  readonly appearance?: {
    readonly visible?: boolean;
    readonly locked?: boolean;
  };
  readonly textComponent?: {
    readonly autoResize?: 'fixed' | 'auto-height' | 'auto-width' | 'auto-both';
    readonly textTruncation?: 'none' | 'ending';
    readonly maxLines?: number | null;
    readonly leadingTrim?: 'none' | 'cap-height';
    readonly hangingPunctuation?: boolean;
    readonly hangingList?: boolean;
  };
  readonly parentId?: string;
}

const MAIN_PAGE = { key: 'main', name: 'Page 1' } as const;
const SECONDARY_PAGE = { key: 'secondary', name: 'Page 2' } as const;

const BASELINE = DEFAULT_TEXT_CREATION_PROPERTIES;
const FONT_SIZE_50_A = 'e2e.font-size-50-a';
const FONT_SIZE_50_B = 'e2e.font-size-50-b';
const TYPOGRAPHY = 'e2e.typography';
const DANGLING_FONT_SIZE = 'e2e.missing-font-size';
const COMPONENT_OVERRIDE_SET_ID = 'e2e-component-override-set';
const COMPONENT_OVERRIDE_VARIANT_ID = 'e2e-component-override-variant';
const COMPONENT_OVERRIDE_CAPTION_ID = 'e2e-component-override-caption';
const COMPONENT_OVERRIDE_GRAY = 128 / 255; // #808080

const COMPONENT_OVERRIDE_BASE_FILLS: readonly Fill[] = [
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
];
const COMPONENT_OVERRIDE_BASE_STROKES: readonly Stroke[] = [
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
        r: COMPONENT_OVERRIDE_GRAY,
        g: COMPONENT_OVERRIDE_GRAY,
        b: COMPONENT_OVERRIDE_GRAY,
        a: 1,
      },
    },
    weight: { kind: 'uniform', value: 2 },
    opacity: 1,
    position: 'center',
    visible: true,
  },
];
const COMPONENT_OVERRIDE_BASE_EFFECTS: readonly Effect[] = [
  {
    type: 'dropShadow',
    visible: true,
    color: { r: 0, g: 0, b: 0, a: 1 },
    offset: { x: 0, y: 4 },
    radius: 4,
    spread: 0,
  },
  { type: 'blur', visible: true, radius: 4 },
];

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
  const setId = 'e2e-global';
  const result = variables.addSet({
    id: setId,
    name: 'global',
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
  properties: TextCreationProperties,
  variableRefs: Readonly<
    Partial<
      Record<
        | 'fontFamily'
        | 'fontWeight'
        | 'fontSize'
        | 'lineHeight'
        | 'letterSpacing',
        string
      >
    >
  > = {},
): readonly TextMark[] {
  return [
    mark('fontFamily', properties.fontFamily, variableRefs.fontFamily ?? null),
    mark('fontWeight', properties.fontWeight, variableRefs.fontWeight ?? null),
    mark('fontSize', properties.fontSize, variableRefs.fontSize ?? null),
    mark('lineHeight', properties.lineHeight, variableRefs.lineHeight ?? null),
    mark(
      'letterSpacing',
      properties.letterSpacing,
      variableRefs.letterSpacing ?? null,
    ),
  ];
}

function paragraph(
  text: string,
  properties: TextCreationProperties,
  options: {
    readonly variableRefs?: Parameters<typeof stickyMarks>[1];
    readonly extraMarks?: readonly TextMark[];
    readonly paragraphSpacing?: number;
    readonly paragraphIndent?: number;
  } = {},
): TextDocParagraph {
  return {
    attrs: {
      textAlign: properties.horizontalAlignment,
      paragraphSpacing: options.paragraphSpacing ?? 0,
      paragraphIndent: options.paragraphIndent ?? 0,
    },
    runs: [
      {
        text,
        marks: [
          ...stickyMarks(properties, options.variableRefs),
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
  const properties = fixture.properties ?? BASELINE;
  const base = createNode(
    'text',
    { transform: fixtureTransform(index) },
    { creationProperties: properties },
  );
  const baseText = base.components.text;
  if (!baseText) throw new Error('Text fixture factory omitted text data');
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
        autoResize: 'fixed',
        ...fixture.textComponent,
        verticalAlign: properties.verticalAlignment,
        doc: buildTextDocFragment(
          fixture.paragraphs ?? [paragraph(fixture.name, properties)],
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
  requirePage(context, 'main');
  addGlobalSet(context.variables);
}

function buildTextPropertiesScenario(context: E2EScenarioBuildContext): void {
  const graph = requirePage(context, 'main');
  requirePage(context, 'secondary');
  addGlobalSet(context.variables, [
    {
      id: 'e2e-font-size-50-a',
      path: FONT_SIZE_50_A,
      variable: {
        name: FONT_SIZE_50_A,
        type: 'fontSize',
        value: { type: 'fontSize', source: '50' },
      },
    },
    {
      id: 'e2e-font-size-50-b',
      path: FONT_SIZE_50_B,
      variable: {
        name: FONT_SIZE_50_B,
        type: 'fontSize',
        value: { type: 'fontSize', source: '50' },
      },
    },
    {
      id: 'e2e-typography',
      path: TYPOGRAPHY,
      variable: {
        name: TYPOGRAPHY,
        type: 'typography',
        value: {
          type: 'typography',
          parts: {
            fontFamily: 'Inter',
            fontWeight: '600',
            fontSize: '36',
            lineHeight: '42px',
            letterSpacing: '2%',
            paragraphSpacing: '19',
            paragraphIndent: '11',
            textCase: 'title',
            textDecoration: 'strike',
          },
        },
      },
    },
  ]);

  const bold30: TextCreationProperties = {
    ...BASELINE,
    fontWeight: 700,
    fontSize: 30,
    lineHeight: { unit: 'px', value: 24 },
    letterSpacing: { unit: 'percent', value: 5 },
    horizontalAlignment: 'right',
    verticalAlignment: 'bottom',
  };
  const regular12: TextCreationProperties = { ...BASELINE, fontSize: 12 };
  const size44: TextCreationProperties = { ...BASELINE, fontSize: 44 };
  const size33: TextCreationProperties = { ...BASELINE, fontSize: 33 };
  const size27: TextCreationProperties = { ...BASELINE, fontSize: 27 };
  const size50: TextCreationProperties = { ...BASELINE, fontSize: 50 };
  const typographyProperties: TextCreationProperties = {
    ...BASELINE,
    fontWeight: 600,
    fontSize: 36,
    lineHeight: { unit: 'px', value: 42 },
    letterSpacing: { unit: 'percent', value: 2 },
    horizontalAlignment: 'center',
    verticalAlignment: 'middle',
  };

  let index = 0;
  addTextFixture(graph, { name: 'T-BASE16' }, index++);
  addTextFixture(graph, { name: 'T-BOLD30', properties: bold30 }, index++);
  addTextFixture(graph, { name: 'T-REG12', properties: regular12 }, index++);
  addTextFixture(
    graph,
    {
      name: 'T-MIX-INLINE',
      paragraphs: [
        {
          attrs: {
            textAlign: 'left',
            paragraphSpacing: 0,
            paragraphIndent: 0,
          },
          runs: [
            {
              text: 'ABC',
              marks: stickyMarks({ ...BASELINE, fontSize: 40 }),
            },
            {
              text: 'DEF',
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
      name: 'T-MIX-LINES',
      paragraphs: [
        paragraph('ABC', { ...BASELINE, fontSize: 40 }),
        paragraph('DEF', { ...BASELINE, fontSize: 18 }),
      ],
    },
    index++,
  );
  addTextFixture(
    graph,
    {
      name: 'T-MIX-LINE-HEIGHT',
      paragraphs: [
        {
          attrs: {
            textAlign: 'left',
            paragraphSpacing: 0,
            paragraphIndent: 0,
          },
          runs: [
            { text: 'ABC', marks: stickyMarks(BASELINE) },
            {
              text: 'DEF',
              marks: stickyMarks({
                ...BASELINE,
                lineHeight: { unit: 'px', value: 24 },
              }),
            },
          ],
        },
      ],
    },
    index++,
  );
  addTextFixture(graph, { name: 'T-SAME44-A', properties: size44 }, index++);
  addTextFixture(graph, { name: 'T-SAME44-B', properties: size44 }, index++);
  addTextFixture(
    graph,
    {
      name: 'T-HIDDEN',
      properties: size33,
      appearance: { visible: false },
    },
    index++,
  );
  addTextFixture(
    graph,
    {
      name: 'T-LOCKED',
      properties: size33,
      appearance: { locked: true },
    },
    index++,
  );

  const componentSetId = 'e2e-text-component-set';
  const componentVariantId = 'e2e-text-component-variant';
  const componentSet = {
    ...createNode('frame', {
      // A one-variant set hugs its variant without set-level wrapper padding.
      // Seed canonical geometry so renderer settlement is a no-op.
      transform: { x: 80, y: 820, width: 220, height: 100, rotation: 0 },
      component: { isComponent: true },
      componentSet: { defaultVariantId: componentVariantId },
    }),
    id: componentSetId,
    name: 'E2E text component set',
  };
  graph.addNode(componentSet);
  const componentVariant = {
    ...createNode('frame', {
      transform: { x: 0, y: 0, width: 220, height: 100, rotation: 0 },
      component: { isComponent: true },
    }),
    id: componentVariantId,
    name: 'E2E text component variant',
  };
  graph.addNode(componentVariant, componentSetId);
  addTextFixture(
    graph,
    {
      name: 'T-IN-INSTANCE',
      properties: size27,
      parentId: componentVariantId,
    },
    index++,
  );
  const instance = {
    ...createInstanceNode({
      transform: { x: 360, y: 820, width: 220, height: 100, rotation: 0 },
      mainComponentId: componentSetId,
      activeVariantId: componentVariantId,
    }),
    id: 'e2e-text-component-instance',
    name: 'E2E text component instance',
  };
  graph.addNode(instance);

  addTextFixture(
    graph,
    {
      name: 'T-VARIABLE',
      properties: size50,
      paragraphs: [
        paragraph('T-VARIABLE', size50, {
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
      name: 'T-DIFFERENT-VARIABLES-SAME50',
      properties: size50,
      paragraphs: [
        {
          attrs: {
            textAlign: 'left',
            paragraphSpacing: 0,
            paragraphIndent: 0,
          },
          runs: [
            {
              text: 'ABC',
              marks: stickyMarks(size50, { fontSize: FONT_SIZE_50_A }),
            },
            {
              text: 'DEF',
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
      name: 'T-VARIABLE-AND-LITERAL50',
      properties: size50,
      paragraphs: [
        {
          attrs: {
            textAlign: 'left',
            paragraphSpacing: 0,
            paragraphIndent: 0,
          },
          runs: [
            {
              text: 'ABC',
              marks: stickyMarks(size50, { fontSize: FONT_SIZE_50_A }),
            },
            { text: 'DEF', marks: stickyMarks(size50) },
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
      name: 'T-UNRESOLVABLE-VARIABLE',
      paragraphs: [
        paragraph('T-UNRESOLVABLE-VARIABLE', BASELINE, {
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
      name: 'T-TYPOGRAPHY',
      properties: typographyProperties,
      paragraphs: [
        paragraph('T-TYPOGRAPHY', typographyProperties, {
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
            mark('textCase', 'title', TYPOGRAPHY),
            mark('textDecoration', 'strike', TYPOGRAPHY),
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
      name: 'T-EXCLUDED-PROPERTIES',
      paragraphs: [
        paragraph('T-EXCLUDED-PROPERTIES', BASELINE, {
          paragraphSpacing: 37,
          paragraphIndent: 23,
          extraMarks: [
            mark('color', '#ff00ff'),
            mark('textCase', 'upper'),
            mark('textDecoration', 'underline'),
            mark('textDecorationStyle', 'wavy'),
            mark('textDecorationOffset', 7),
            mark('textDecorationThickness', 3),
            mark('hyperlink', {
              type: 'url',
              value: 'https://example.test/excluded',
            }),
          ],
        }),
      ],
      textComponent: {
        autoResize: 'fixed',
        textTruncation: 'ending',
        maxLines: 2,
        leadingTrim: 'cap-height',
        hangingPunctuation: true,
        hangingList: true,
      },
    },
    index++,
  );

  const rectangle = {
    ...createNode('rect', { transform: fixtureTransform(index) }),
    id: fixtureId('NON-TEXT-RECT'),
    name: 'NON-TEXT-RECT',
  };
  graph.addNode(rectangle);
}

function buildComponentInstancePropertyOverridesScenario(
  context: E2EScenarioBuildContext,
): void {
  const graph = requirePage(context, 'main');
  addGlobalSet(context.variables);
  const set = {
    ...createNode('frame', {
      transform: { x: 60, y: 60, width: 240, height: 140, rotation: 0 },
      component: { isComponent: true },
      componentSet: { defaultVariantId: COMPONENT_OVERRIDE_VARIANT_ID },
    }),
    id: COMPONENT_OVERRIDE_SET_ID,
    name: 'Main Component',
  };
  const variant = {
    ...createNode('frame', {
      transform: { x: 0, y: 0, width: 240, height: 140, rotation: 0 },
      component: { isComponent: true },
      fills: { fills: [...COMPONENT_OVERRIDE_BASE_FILLS] },
      strokes: { strokes: [...COMPONENT_OVERRIDE_BASE_STROKES] },
      effects: { effects: [...COMPONENT_OVERRIDE_BASE_EFFECTS] },
    }),
    id: COMPONENT_OVERRIDE_VARIANT_ID,
    name: 'Default',
  };
  graph.addNode(set);
  graph.addNode(variant, set.id);
  // A caption INSIDE the component. Text is the one thing an instance can only
  // show if the path that paints it carries the frame's text layout, and which
  // path an instance takes depends on how many instances there are — so a
  // component with a label is the shape that tells the two apart. Placed in the
  // upper band, clear of the centre every other case samples.
  const captionProperties = { ...BASELINE, fontSize: 32 };
  const captionBase = createNode(
    'text',
    { transform: { x: 12, y: 10, width: 200, height: 44, rotation: 0 } },
    { creationProperties: captionProperties },
  );
  const captionText = captionBase.components.text;
  if (!captionText) throw new Error('Text factory omitted text data');
  graph.addNode(
    {
      ...captionBase,
      id: COMPONENT_OVERRIDE_CAPTION_ID,
      name: 'Caption',
      components: {
        ...captionBase.components,
        text: {
          ...captionText,
          autoResize: 'fixed',
          verticalAlign: captionProperties.verticalAlignment,
          doc: buildTextDocFragment([paragraph('Label', captionProperties)]),
        },
      },
    },
    variant.id,
  );

  const addInstance = (
    id: string,
    name: string,
    transform: {
      x: number;
      y: number;
      width: number;
      height: number;
      rotation: number;
    },
  ): void => {
    const base = createInstanceNode({
      transform,
      mainComponentId: COMPONENT_OVERRIDE_SET_ID,
      activeVariantId: COMPONENT_OVERRIDE_VARIANT_ID,
    });
    graph.addNode({ ...base, id, name });
  };
  addInstance('e2e-component-override-instance-a', 'Instance A', {
    x: 380,
    y: 40,
    width: 240,
    height: 140,
    rotation: 0,
  });
  addInstance('e2e-component-override-instance-b', 'Instance B', {
    x: 680,
    y: 40,
    width: 240,
    height: 140,
    rotation: 0,
  });
  addInstance('e2e-component-override-instance-c', 'Instance C', {
    x: 380,
    y: 240,
    width: 240,
    height: 140,
    rotation: 0,
  });
  graph.addNode({
    ...createNode('rect', {
      transform: { x: 40, y: 280, width: 120, height: 80, rotation: 0 },
    }),
    id: 'e2e-component-override-history-sentinel',
    name: 'History Sentinel',
  });
}

const SELECTION_TRANSFORM_FIXTURES = [
  {
    type: 'rect',
    id: 'e2e-transform-asymmetric-wide',
    name: 'Asymmetric Sibling Wide',
    transform: { x: 40, y: 40, width: 300, height: 80, rotation: 0 },
  },
  {
    type: 'rect',
    id: 'e2e-transform-asymmetric-tall',
    name: 'Asymmetric Sibling Tall',
    transform: { x: 390, y: 75, width: 95, height: 170, rotation: 0 },
  },
  {
    type: 'frame',
    id: 'e2e-transform-parent-a',
    name: 'Two Parent Frame A',
    transform: { x: 40, y: 290, width: 280, height: 230, rotation: 17 },
  },
  {
    type: 'rect',
    id: 'e2e-transform-parent-a-member',
    name: 'Two Parent Member A',
    parentId: 'e2e-transform-parent-a',
    transform: { x: 55, y: 65, width: 120, height: 70, rotation: 11 },
  },
  {
    type: 'frame',
    id: 'e2e-transform-parent-b',
    name: 'Two Parent Frame B',
    transform: { x: 390, y: 275, width: 260, height: 250, rotation: -23 },
  },
  {
    type: 'rect',
    id: 'e2e-transform-parent-b-member',
    name: 'Two Parent Member B',
    parentId: 'e2e-transform-parent-b',
    transform: { x: 85, y: 45, width: 90, height: 140, rotation: -19 },
  },
  {
    type: 'frame',
    id: 'e2e-transform-rotated-parent',
    name: 'Rotated Asymmetric Pair',
    transform: { x: 760, y: 70, width: 380, height: 300, rotation: 37 },
  },
  {
    type: 'rect',
    id: 'e2e-transform-rotated-small',
    name: 'Rotated Asymmetric Small',
    parentId: 'e2e-transform-rotated-parent',
    transform: { x: 0, y: 0, width: 90, height: 50, rotation: 0 },
  },
  {
    type: 'rect',
    id: 'e2e-transform-rotated-large',
    name: 'Rotated Asymmetric Large',
    parentId: 'e2e-transform-rotated-parent',
    transform: { x: 310, y: 170, width: 70, height: 130, rotation: 0 },
  },
  {
    type: 'frame',
    id: 'e2e-transform-carry-ancestor',
    name: 'Carry Ancestor',
    transform: { x: 790, y: 470, width: 320, height: 240, rotation: 13 },
  },
  {
    type: 'frame',
    id: 'e2e-transform-carry-descendant',
    name: 'Carry Selected Descendant',
    parentId: 'e2e-transform-carry-ancestor',
    transform: { x: 60, y: 45, width: 150, height: 110, rotation: -17 },
  },
  {
    type: 'rect',
    id: 'e2e-transform-carry-grandchild',
    name: 'Carry Grandchild',
    parentId: 'e2e-transform-carry-descendant',
    transform: { x: 20, y: 15, width: 45, height: 30, rotation: 7 },
  },
  {
    type: 'frame',
    id: 'e2e-transform-modifier-parent-a',
    name: 'Two Scope Modifier Frame A',
    transform: { x: 500, y: 300, width: 2000, height: 2000, rotation: 0 },
  },
  {
    type: 'rect',
    id: 'e2e-transform-modifier-member-a',
    name: 'Two Scope Modifier Member A',
    parentId: 'e2e-transform-modifier-parent-a',
    transform: { x: 100, y: 120, width: 140, height: 70, rotation: 23 },
  },
  {
    type: 'frame',
    id: 'e2e-transform-modifier-parent-b',
    name: 'Two Scope Modifier Frame B',
    transform: { x: 1500, y: 900, width: 2000, height: 2000, rotation: 0 },
  },
  {
    type: 'rect',
    id: 'e2e-transform-modifier-member-b',
    name: 'Two Scope Modifier Member B',
    parentId: 'e2e-transform-modifier-parent-b',
    transform: { x: 180, y: 160, width: 220, height: 130, rotation: 23 },
  },
  {
    type: 'polygon',
    id: 'e2e-transform-rounded-polygon',
    name: 'Rounded Preview Polygon',
    transform: { x: 1200, y: 100, width: 220, height: 70, rotation: 0 },
    radialShape: { pointCount: 5 },
    cornerRadius: 12,
    cornerSmoothing: 0.5,
  },
  {
    type: 'star',
    id: 'e2e-transform-rounded-star',
    name: 'Rounded Preview Star',
    transform: { x: 1200, y: 300, width: 160, height: 90, rotation: 0 },
    radialShape: { pointCount: 6, innerRatio: 0.45 },
    cornerRadius: 10,
    cornerSmoothing: 0.4,
  },
  {
    type: 'rect',
    id: 'e2e-transform-flip-small',
    name: 'Scoped Flip Small',
    transform: { x: 410, y: 560, width: 20, height: 30, rotation: 0 },
  },
  {
    type: 'rect',
    id: 'e2e-transform-flip-large',
    name: 'Scoped Flip Large',
    transform: { x: 490, y: 650, width: 40, height: 50, rotation: 0 },
  },
  {
    type: 'frame',
    id: 'e2e-transform-single-flip-frame',
    name: 'Single Flip Frame',
    transform: { x: 1530, y: 2575, width: 140, height: 50, rotation: 37 },
  },
  {
    type: 'rect',
    id: 'e2e-transform-single-flip-marker',
    name: 'Single Flip Marker',
    parentId: 'e2e-transform-single-flip-frame',
    transform: { x: 15, y: 5, width: 10, height: 10, rotation: 0 },
  },
] as const;

// Validate the public selector surface at module load, before a workspace can
// be mutated by this fixture builder.
assertUniqueE2EPublicNodeNames(SELECTION_TRANSFORM_FIXTURES);

function buildSelectionTransformsScenario(
  context: E2EScenarioBuildContext,
): void {
  const graph = requirePage(context, MAIN_PAGE.key);
  addGlobalSet(context.variables);
  for (const fixture of SELECTION_TRANSFORM_FIXTURES) {
    const base = (() => {
      switch (fixture.type) {
        case 'frame':
          return createNode('frame', { transform: fixture.transform });
        case 'polygon':
          return createNode('polygon', {
            transform: fixture.transform,
            radialShape: fixture.radialShape,
            cornerRadius: {
              cornerRadius: { kind: 'uniform', value: fixture.cornerRadius },
            },
            cornerSmoothing: {
              cornerSmoothing: fixture.cornerSmoothing,
            },
          });
        case 'star':
          return createNode('star', {
            transform: fixture.transform,
            radialShape: fixture.radialShape,
            cornerRadius: {
              cornerRadius: { kind: 'uniform', value: fixture.cornerRadius },
            },
            cornerSmoothing: {
              cornerSmoothing: fixture.cornerSmoothing,
            },
          });
        case 'rect':
          return createNode('rect', { transform: fixture.transform });
      }
    })();
    graph.addNode(
      { ...base, id: fixture.id, name: fixture.name },
      'parentId' in fixture ? fixture.parentId : undefined,
    );
  }
}

export const E2E_SCENARIOS: Record<E2EScenarioId, E2EScenarioEntry> = {
  empty: {
    id: 'empty',
    pages: [MAIN_PAGE],
    activePageKey: MAIN_PAGE.key,
    viewport: { x: 0, y: 0, scale: 1 },
    build: buildEmptyScenario,
  },
  'text-properties': {
    id: 'text-properties',
    pages: [MAIN_PAGE, SECONDARY_PAGE],
    activePageKey: MAIN_PAGE.key,
    viewport: { x: 0, y: 0, scale: 1 },
    build: buildTextPropertiesScenario,
  },
  'component-instance-property-overrides': {
    id: 'component-instance-property-overrides',
    pages: [MAIN_PAGE],
    activePageKey: MAIN_PAGE.key,
    viewport: { x: 0, y: 0, scale: 1 },
    build: buildComponentInstancePropertyOverridesScenario,
  },
  'selection-transforms': {
    id: 'selection-transforms',
    pages: [MAIN_PAGE],
    activePageKey: MAIN_PAGE.key,
    viewport: { x: 20, y: 20, scale: 0.6 },
    build: buildSelectionTransformsScenario,
  },
};

export const E2E_SCENARIO_ENTRIES: readonly E2EScenarioEntry[] =
  Object.values(E2E_SCENARIOS);

export const INITIAL_E2E_SCENARIO = E2E_SCENARIOS.empty;

export function parseE2EViewportPrecondition(
  serialized: string,
): E2EViewportPrecondition {
  const parsed: unknown = JSON.parse(serialized);
  if (parsed === null || typeof parsed !== 'object') {
    throw new Error('E2E viewport precondition must be an object');
  }
  const candidate = parsed as Readonly<Record<string, unknown>>;
  if (
    typeof candidate.x !== 'number' ||
    typeof candidate.y !== 'number' ||
    typeof candidate.scale !== 'number' ||
    !Number.isFinite(candidate.x) ||
    !Number.isFinite(candidate.y) ||
    !Number.isFinite(candidate.scale) ||
    candidate.scale <= 0
  ) {
    throw new Error(
      'E2E viewport precondition requires finite x/y and a positive finite scale',
    );
  }
  return {
    x: candidate.x,
    y: candidate.y,
    scale: candidate.scale,
  };
}
