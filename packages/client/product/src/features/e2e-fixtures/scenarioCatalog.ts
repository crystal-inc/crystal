import {
  buildTextDocFragment,
  canAcceptChildInGraph,
  createInstanceNode,
  createNode,
  DEFAULT_TEXT_CREATION_PROPERTIES,
  type BaseNode,
  type TextCreationProperties,
  type TextDocParagraph,
  type TextDocRun,
} from '@repo/engine/nodes';
import type { ViewportState } from '@repo/engine/geometry';
import type { FlexLayout } from '@repo/engine/layout';
import {
  componentLayerId,
  setInstancePropertyOverride,
  variantAxisId,
  type SceneGraphLike,
} from '@repo/engine/scene';
import { solidFill, type Effect, type Fill, type Stroke } from '@repo/paint';
import {
  parseTokenId,
  type ColorModifier,
  type Token,
  type TokenSetStatus,
  type TokenStore,
  type TokenType,
  type TokenValue,
} from '@repo/engine/tokens';

/**
 * The fixture's own project. Every workspace belongs to one, and the suite
 * needs a project it can name deterministically rather than whichever the
 * catalog happened to seed.
 */
export const E2E_PROJECT = {
  id: 'e2e-project',
  name: 'E2E project',
} as const;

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
  x: 300,
  y: 520,
  width: 540,
  height: 90,
} as const;

export type E2EScenarioId =
  | 'empty'
  | 'text-properties'
  | 'component-instance-property-overrides'
  | 'selection-transforms'
  | 'auto-layout-conformance'
  | 'tokens'
  | 'tokens-library';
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

function withInstanceNameOverride(instance: BaseNode, name: string): BaseNode {
  const properties = setInstancePropertyOverride(
    instance.components.instanceOverrides?.properties ?? [],
    {
      layerPath: [],
      property: { kind: 'node-field', field: 'name' },
      value: { kind: 'value', value: name },
    },
  );
  return {
    ...instance,
    name,
    components: {
      ...instance.components,
      instanceOverrides: { properties },
    },
  };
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
  readonly tokens: TokenStore;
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
  readonly componentLayer?: BaseNode['components']['componentLayer'];
  readonly properties?: TextCreationProperties;
  readonly paragraphs?: readonly TextDocParagraph[];
  readonly tokenSources?: Readonly<Record<string, string>>;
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
const COMPONENT_OVERRIDE_COMPACT_VARIANT_ID =
  'e2e-component-override-compact-variant';
const COMPONENT_OVERRIDE_CONTENT_ID = 'e2e-component-override-content';
const COMPONENT_OVERRIDE_CAPTION_ID = 'e2e-component-override-caption';
const COMPONENT_OVERRIDE_CONTENT_LAYER_ID = componentLayerId(
  'e2e-component-layer-content',
);
const COMPONENT_OVERRIDE_CAPTION_LAYER_ID = componentLayerId(
  'e2e-component-layer-caption',
);
const COMPONENT_OVERRIDE_DENSITY_AXIS_ID = variantAxisId(
  'e2e-component-axis-density',
);
const COMPONENT_OVERRIDE_GRAY = 128 / 255; // #808080

const COMPONENT_OVERRIDE_CONTENT_LAYOUT = {
  mode: 'flex',
  direction: 'horizontal',
  sizing: { horizontal: 'fixed', vertical: 'fixed' },
  alignment: { horizontal: 'start', vertical: 'start' },
  distribution: { mode: 'packed', gap: 8 },
  wrap: false,
  counterAxis: { mode: 'auto' },
  stacking: 'last-on-top',
  padding: { top: 10, right: 12, bottom: 10, left: 12 },
  strokesIncludedInLayout: true,
} as const satisfies FlexLayout;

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

interface SeededTokenEntry {
  readonly id: string;
  readonly path: string;
  readonly token: Token;
}

/**
 * Create one Token Set and write its Tokens into it.
 *
 * The status is seeded AT CREATION on purpose: `setTokenSetStatus` asserts a
 * manual override and clears every active Token Theme as it does so, which is a
 * user's decision rather than a precondition. A Set being created has no status
 * to override, so seeding its fallback here states the starting condition
 * without also stating that the document stopped deriving statuses.
 */
function addSeededSet(
  tokens: TokenStore,
  set: {
    readonly id: string;
    readonly name: string;
    readonly status?: TokenSetStatus;
  },
  entries: readonly SeededTokenEntry[] = [],
): void {
  const result = tokens.addSet(
    { id: set.id, name: set.name, tokens: {} },
    set.status === undefined ? undefined : { status: set.status },
  );
  if (!result.ok) {
    throw new Error(
      `Could not create the E2E token set ${JSON.stringify(set.name)}: ${result.reason}`,
    );
  }
  for (const entry of entries) {
    const tokenId = parseTokenId(entry.id);
    const write = tokens.setToken(set.id, tokenId, {
      ...entry.token,
      id: tokenId,
      setId: set.id,
      path: entry.path,
      name: entry.path,
    });
    if (!write.ok) {
      throw new Error(
        `Could not create E2E token ${JSON.stringify(entry.path)}: ${write.reason}`,
      );
    }
  }
}

function addGlobalSet(
  tokens: TokenStore,
  entries: readonly SeededTokenEntry[] = [],
): void {
  addSeededSet(tokens, { id: 'e2e-global', name: 'global' }, entries);
}

function mark(
  type: string,
  value: unknown,
  tokenRef: string | null = null,
): TextMark {
  return { type, attrs: { value, tokenRef } };
}

function stickyMarks(
  properties: TextCreationProperties,
  tokenRefs: Readonly<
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
    mark('fontFamily', properties.fontFamily, tokenRefs.fontFamily ?? null),
    mark('fontWeight', properties.fontWeight, tokenRefs.fontWeight ?? null),
    mark('fontSize', properties.fontSize, tokenRefs.fontSize ?? null),
    mark('lineHeight', properties.lineHeight, tokenRefs.lineHeight ?? null),
    mark(
      'letterSpacing',
      properties.letterSpacing,
      tokenRefs.letterSpacing ?? null,
    ),
  ];
}

function paragraph(
  text: string,
  properties: TextCreationProperties,
  options: {
    readonly tokenRefs?: Parameters<typeof stickyMarks>[1];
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
          ...stickyMarks(properties, options.tokenRefs),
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
  // Keep every ordinary source between the floating Layers card and inspector
  // at the default E2E viewport. Compact rows keep the final sources above the
  // floating toolbar and reachable by the same real canvas pointer path.
  const column = index % 3;
  const row = Math.floor(index / 3);
  return {
    x: 300 + column * 200,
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
      ...(fixture.componentLayer
        ? { componentLayer: fixture.componentLayer }
        : {}),
      ...(fixture.tokenSources
        ? {
            valueSources: {
              sources: Object.fromEntries(
                Object.entries(fixture.tokenSources).map(([field, source]) => [
                  `text:${field}`,
                  {
                    source: `{${source}}`,
                    ...(source === TYPOGRAPHY ? { subField: field } : {}),
                  },
                ]),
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
  addGlobalSet(context.tokens);
}

function buildTextPropertiesScenario(context: E2EScenarioBuildContext): void {
  const graph = requirePage(context, 'main');
  requirePage(context, 'secondary');
  addGlobalSet(context.tokens, [
    {
      id: 'e2e-font-size-50-a',
      path: FONT_SIZE_50_A,
      token: {
        name: FONT_SIZE_50_A,
        type: 'fontSize',
        value: { type: 'fontSize', source: '50' },
      },
    },
    {
      id: 'e2e-font-size-50-b',
      path: FONT_SIZE_50_B,
      token: {
        name: FONT_SIZE_50_B,
        type: 'fontSize',
        value: { type: 'fontSize', source: '50' },
      },
    },
    {
      id: 'e2e-typography',
      path: TYPOGRAPHY,
      token: {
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
      componentSet: { defaultVariantId: componentVariantId, variantAxes: [] },
    }),
    id: componentSetId,
    name: 'E2E text component set',
  };
  graph.addNode(componentSet);
  const componentVariant = {
    ...createNode('frame', {
      transform: { x: 0, y: 0, width: 220, height: 100, rotation: 0 },
      componentVariant: { coordinates: {} },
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
      componentLayer: { id: componentLayerId('e2e-text-component-layer') },
    },
    index++,
  );
  const instance = withInstanceNameOverride(
    {
      ...createInstanceNode({
        transform: { x: 360, y: 820, width: 220, height: 100, rotation: 0 },
        componentSetId: componentSetId,
        variantId: componentVariantId,
      }),
      id: 'e2e-text-component-instance',
    },
    'E2E text component instance',
  );
  graph.addNode(instance);

  addTextFixture(
    graph,
    {
      name: 'T-TOKEN',
      properties: size50,
      paragraphs: [
        paragraph('T-TOKEN', size50, {
          tokenRefs: { fontSize: FONT_SIZE_50_A },
        }),
      ],
      tokenSources: { fontSize: FONT_SIZE_50_A },
    },
    index++,
  );
  addTextFixture(
    graph,
    {
      name: 'T-DIFFERENT-TOKENS-SAME50',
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
      tokenSources: { fontSize: FONT_SIZE_50_A },
    },
    index++,
  );
  addTextFixture(
    graph,
    {
      name: 'T-TOKEN-AND-LITERAL50',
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
      tokenSources: { fontSize: FONT_SIZE_50_A },
    },
    index++,
  );
  addTextFixture(
    graph,
    {
      name: 'T-UNRESOLVABLE-TOKEN',
      paragraphs: [
        paragraph('T-UNRESOLVABLE-TOKEN', BASELINE, {
          tokenRefs: { fontSize: DANGLING_FONT_SIZE },
        }),
      ],
      tokenSources: { fontSize: DANGLING_FONT_SIZE },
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
          tokenRefs: {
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
      tokenSources: {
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
            mark('fills', [solidFill({ r: 1, g: 0, b: 1, a: 1 })]),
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
  addGlobalSet(context.tokens);
  const set = {
    ...createNode('frame', {
      transform: { x: 60, y: 60, width: 280, height: 320, rotation: 0 },
      children: { clipContent: false },
      componentSet: {
        defaultVariantId: COMPONENT_OVERRIDE_VARIANT_ID,
        variantAxes: [
          {
            id: COMPONENT_OVERRIDE_DENSITY_AXIS_ID,
            name: 'Density',
            values: ['Default', 'Compact'],
            defaultValue: 'Default',
          },
        ],
      },
    }),
    id: COMPONENT_OVERRIDE_SET_ID,
    name: 'Main Component',
  };
  graph.addNode(set);

  const addVariant = (definition: {
    readonly id: string;
    readonly name: string;
    readonly contentId: string;
    readonly contentName: string;
    readonly captionId: string;
    readonly captionName: string;
    readonly density: 'Default' | 'Compact';
    readonly transform: {
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
      readonly rotation: number;
    };
  }): void => {
    const variant = {
      ...createNode('frame', {
        transform: definition.transform,
        componentVariant: {
          coordinates: {
            [COMPONENT_OVERRIDE_DENSITY_AXIS_ID]: definition.density,
          },
        },
        fills: { fills: [...COMPONENT_OVERRIDE_BASE_FILLS] },
        strokes: { strokes: [...COMPONENT_OVERRIDE_BASE_STROKES] },
        effects: { effects: [...COMPONENT_OVERRIDE_BASE_EFFECTS] },
      }),
      id: definition.id,
      name: definition.name,
    };
    graph.addNode(variant, set.id);

    const content = {
      ...createNode('frame', {
        transform: {
          x: 0,
          y: 0,
          width: definition.transform.width,
          height: definition.transform.height,
          rotation: 0,
        },
        children: {
          clipContent: false,
          flexLayout: COMPONENT_OVERRIDE_CONTENT_LAYOUT,
        },
        fills: { fills: [] },
        componentLayer: { id: COMPONENT_OVERRIDE_CONTENT_LAYER_ID },
      }),
      id: definition.contentId,
      name: definition.contentName,
    };
    graph.addNode(content, variant.id);

    // A caption INSIDE the component. Text is the one thing an instance can
    // only show if the path that paints it carries the frame's text layout, and
    // which path an instance takes depends on how many instances there are —
    // so a component with a label is the shape that tells the two apart.
    const captionProperties = { ...BASELINE, fontSize: 32 };
    const captionBase = createNode(
      'text',
      {
        transform: {
          x: 12,
          y: 10,
          width: Math.min(200, definition.transform.width - 24),
          height: 44,
          rotation: 0,
        },
        componentLayer: { id: COMPONENT_OVERRIDE_CAPTION_LAYER_ID },
      },
      { creationProperties: captionProperties },
    );
    const captionText = captionBase.components.text;
    if (!captionText) throw new Error('Text factory omitted text data');
    graph.addNode(
      {
        ...captionBase,
        id: definition.captionId,
        name: definition.captionName,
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
      content.id,
    );
  };

  addVariant({
    id: COMPONENT_OVERRIDE_VARIANT_ID,
    name: 'Default',
    contentId: COMPONENT_OVERRIDE_CONTENT_ID,
    contentName: 'Content',
    captionId: COMPONENT_OVERRIDE_CAPTION_ID,
    captionName: 'Caption',
    density: 'Default',
    transform: { x: 20, y: 20, width: 240, height: 140, rotation: 0 },
  });
  addVariant({
    id: COMPONENT_OVERRIDE_COMPACT_VARIANT_ID,
    name: 'Compact',
    contentId: 'e2e-component-override-compact-content',
    contentName: 'Compact Content',
    captionId: 'e2e-component-override-compact-caption',
    captionName: 'Compact Caption',
    density: 'Compact',
    transform: { x: 20, y: 200, width: 180, height: 100, rotation: 0 },
  });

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
      componentSetId: COMPONENT_OVERRIDE_SET_ID,
      variantId: COMPONENT_OVERRIDE_VARIANT_ID,
    });
    graph.addNode(withInstanceNameOverride({ ...base, id }, name));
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
      transform: { x: 60, y: 420, width: 120, height: 80, rotation: 0 },
    }),
    id: 'e2e-component-override-history-sentinel',
    name: 'History Sentinel',
  });
}

const SELECTION_TRANSFORM_FIXTURES = [
  {
    type: 'rect',
    id: 'e2e-transform-modifier-rect',
    name: 'Modifier Resize Rect',
    transform: { x: 300, y: 120, width: 300, height: 80, rotation: 0 },
  },
  {
    type: 'frame',
    id: 'e2e-transform-flip-parent-a',
    name: 'Scoped Flip Parent A',
    transform: { x: 500, y: 350, width: 180, height: 190, rotation: 0 },
  },
  {
    type: 'rect',
    id: 'e2e-transform-flip-a-small',
    name: 'Scoped Flip A Small',
    parentId: 'e2e-transform-flip-parent-a',
    transform: { x: 10, y: 20, width: 20, height: 30, rotation: 0 },
  },
  {
    type: 'rect',
    id: 'e2e-transform-flip-a-large',
    name: 'Scoped Flip A Large',
    parentId: 'e2e-transform-flip-parent-a',
    transform: { x: 90, y: 110, width: 40, height: 50, rotation: 0 },
  },
  {
    type: 'frame',
    id: 'e2e-transform-flip-parent-b',
    name: 'Scoped Flip Parent B',
    transform: { x: 800, y: 350, width: 220, height: 190, rotation: 0 },
  },
  {
    type: 'rect',
    id: 'e2e-transform-flip-b-small',
    name: 'Scoped Flip B Small',
    parentId: 'e2e-transform-flip-parent-b',
    transform: { x: 20, y: 40, width: 30, height: 20, rotation: 0 },
  },
  {
    type: 'rect',
    id: 'e2e-transform-flip-b-large',
    name: 'Scoped Flip B Large',
    parentId: 'e2e-transform-flip-parent-b',
    transform: { x: 120, y: 80, width: 50, height: 60, rotation: 0 },
  },
] as const;

// Validate the public selector surface at module load, before a workspace can
// be mutated by this fixture builder.
assertUniqueE2EPublicNodeNames(SELECTION_TRANSFORM_FIXTURES);

function buildSelectionTransformsScenario(
  context: E2EScenarioBuildContext,
): void {
  const graph = requirePage(context, MAIN_PAGE.key);
  addGlobalSet(context.tokens);
  for (const fixture of SELECTION_TRANSFORM_FIXTURES) {
    const base = (() => {
      switch (fixture.type) {
        case 'frame':
          return createNode('frame', { transform: fixture.transform });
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

const AUTO_LAYOUT_FIXED: FlexLayout = {
  mode: 'flex',
  direction: 'horizontal',
  sizing: { horizontal: 'fixed', vertical: 'fixed' },
  alignment: { horizontal: 'start', vertical: 'start' },
  distribution: { mode: 'packed', gap: 10 },
  wrap: false,
  counterAxis: { mode: 'auto' },
  stacking: 'last-on-top',
  padding: { top: 10, right: 10, bottom: 10, left: 10 },
  strokesIncludedInLayout: true,
};

const AUTO_LAYOUT_FLOW_ITEM = {
  sizing: { horizontal: 'fixed', vertical: 'fixed' },
  participation: 'flow',
  bounds: { horizontal: {}, vertical: {} },
} as const;

/**
 * One deterministic data-only corpus shared by the public Auto Layout flows.
 * It intentionally prepares states, never transitions: creation, selection,
 * reparenting, editing, clipboard, history and detach all belong to the specs.
 */
function buildAutoLayoutConformanceScenario(
  context: E2EScenarioBuildContext,
): void {
  const graph = requirePage(context, MAIN_PAGE.key);
  addGlobalSet(context.tokens);

  const add = (
    node: BaseNode,
    id: string,
    name: string,
    parentId?: string,
  ): BaseNode => {
    const authored = { ...node, id, name, parentId: parentId ?? null };
    if (parentId) {
      const parent = graph.getNode(parentId);
      if (!parent || !canAcceptChildInGraph(graph, parent, authored)) {
        throw new Error(
          `Auto Layout E2E fixture rejected ${JSON.stringify(name)} under ${JSON.stringify(parentId)}`,
        );
      }
    }
    graph.addNode(authored, parentId);
    return authored;
  };

  add(
    createNode('frame', {
      transform: { x: 430, y: 20, width: 150, height: 100, rotation: 0 },
    }),
    'e2e-al-plain-frame',
    'AL Plain Frame',
  );

  for (const [index, name] of [
    'AL Loose One',
    'AL Loose Two',
    'AL Loose Three',
  ].entries()) {
    add(
      createNode('rect', {
        transform: {
          x: 900 + index * 70,
          y: 300,
          width: 50,
          height: 30,
          rotation: 0,
        },
      }),
      `e2e-al-loose-${index}`,
      name,
    );
  }

  // Bare document data for creation-contract actions in the existing F1/F9.
  // These nodes deliberately have no inferred layout installed by the fixture.
  add(
    createNode('frame', {
      transform: { x: 1200, y: 20, width: 500, height: 300, rotation: 0 },
    }),
    'e2e-al-inferred-host',
    'AL Inferred Host',
  );
  add(
    createNode('frame', {
      transform: { x: 99, y: 126, width: 100, height: 40, rotation: 0 },
    }),
    'e2e-al-inferred-inner',
    'AL Inferred Inner',
    'e2e-al-inferred-host',
  );
  add(
    createNode('rect', {
      transform: { x: 10, y: 10, width: 20, height: 10, rotation: 0 },
    }),
    'e2e-al-inferred-leaf',
    'AL Inferred Leaf',
    'e2e-al-inferred-inner',
  );
  for (const direction of ['Row', 'Column'] as const) {
    for (const [index, offset] of [0, 40, 140].entries()) {
      add(
        createNode('rect', {
          transform: {
            x: direction === 'Row' ? 1200 + offset : 1450,
            y: direction === 'Row' ? 400 : 400 + offset,
            width: 20,
            height: 20,
            rotation: 0,
          },
        }),
        `e2e-al-contract-${direction.toLowerCase()}-${index}`,
        `AL Contract ${direction} ${index + 1}`,
      );
    }
  }
  for (const scope of ['A', 'B'] as const) {
    const parentId = `e2e-al-scope-${scope.toLowerCase()}`;
    add(
      createNode('frame', {
        transform: {
          x: scope === 'A' ? 1200 : 1550,
          y: 700,
          width: 300,
          height: 100,
          rotation: 0,
        },
      }),
      parentId,
      `AL Scope ${scope}`,
    );
    if (scope === 'A') {
      for (const [index, x] of [10, 80].entries()) {
        add(
          createNode('rect', {
            transform: { x, y: 10, width: 20, height: 20, rotation: 0 },
          }),
          `${parentId}-child-${index}`,
          `AL Scope A Child ${index + 1}`,
          parentId,
        );
      }
    } else {
      add(
        createNode('frame', {
          transform: { x: 10, y: 10, width: 40, height: 40, rotation: 0 },
        }),
        `${parentId}-child`,
        'AL Scope B Child',
        parentId,
      );
    }
  }

  const addLayoutFrame = (
    id: string,
    name: string,
    transform: { x: number; y: number; width: number; height: number },
    flexLayout: FlexLayout = AUTO_LAYOUT_FIXED,
    parentId?: string,
  ) =>
    add(
      createNode('frame', {
        transform: { ...transform, rotation: 0 },
        children: { clipContent: false, flexLayout },
      }),
      id,
      name,
      parentId,
    );

  const addFlowRect = (
    parentId: string,
    id: string,
    name: string,
    transform: { x: number; y: number; width: number; height: number },
  ) =>
    add(
      createNode('rect', {
        transform: { ...transform, rotation: 0 },
        layoutChild: AUTO_LAYOUT_FLOW_ITEM,
      }),
      id,
      name,
      parentId,
    );

  addLayoutFrame('e2e-al-controls', 'AL Controls', {
    x: 1200,
    y: 100,
    width: 300,
    height: 300,
  });
  for (const [index, name] of [
    'AL Control A',
    'AL Control B',
    'AL Control C',
  ].entries()) {
    addFlowRect('e2e-al-controls', `e2e-al-control-${index}`, name, {
      x: 10 + index * 50,
      y: 10,
      width: 40,
      height: 40,
    });
  }
  const lifecycleLayout = {
    ...AUTO_LAYOUT_FIXED,
    sizing: { horizontal: 'hug', vertical: 'hug' },
  } as const;
  addLayoutFrame(
    'e2e-al-drop-host',
    'AL Drop Host',
    { x: 2390, y: 1090, width: 100, height: 90 },
    { ...lifecycleLayout, direction: 'vertical' },
  );
  for (const [suffix, direction, x, width, height] of [
    ['a', 'horizontal', 2100, 100, 60],
    ['b', 'vertical', 2400, 80, 70],
  ] as const) {
    addLayoutFrame(
      `e2e-al-drop-${suffix}`,
      `AL Drop ${suffix.toUpperCase()}`,
      {
        x: suffix === 'b' ? 10 : x,
        y: suffix === 'b' ? 10 : 1100,
        width,
        height,
      },
      { ...lifecycleLayout, direction },
      suffix === 'b' ? 'e2e-al-drop-host' : undefined,
    );
    addFlowRect(
      `e2e-al-drop-${suffix}`,
      `e2e-al-drop-${suffix}-anchor`,
      `AL Drop ${suffix.toUpperCase()} Anchor`,
      { x: 10, y: 10, width: width - 20, height: height - 20 },
    );
  }
  add(
    createNode('rect', {
      transform: { x: 2280, y: 1250, width: 40, height: 30, rotation: 0 },
    }),
    'e2e-al-drop-child',
    'AL Drop Child',
  );

  addLayoutFrame(
    'e2e-al-lifecycle',
    'AL Lifecycle',
    {
      x: 1200,
      y: 600,
      width: 70,
      height: 50,
    },
    lifecycleLayout,
  );
  addFlowRect(
    'e2e-al-lifecycle',
    'e2e-al-lifecycle-child',
    'AL Lifecycle Child',
    {
      x: 10,
      y: 10,
      width: 50,
      height: 30,
    },
  );
  addLayoutFrame(
    'e2e-al-empty-insets',
    'AL Empty Insets',
    {
      x: 1400,
      y: 600,
      width: 70,
      height: 50,
    },
    lifecycleLayout,
  );

  addLayoutFrame('e2e-al-horizontal', 'AL Horizontal', {
    x: 430,
    y: 150,
    width: 300,
    height: 80,
  });
  for (const [index, name] of ['AL H A', 'AL H B', 'AL H C'].entries()) {
    addFlowRect('e2e-al-horizontal', `e2e-al-h-${index}`, name, {
      x: 10 + index * 70,
      y: 10,
      width: 60,
      height: 60,
    });
  }

  const verticalLayout = {
    ...AUTO_LAYOUT_FIXED,
    direction: 'vertical',
    sizing: { horizontal: 'fixed', vertical: 'fixed' },
    alignment: { horizontal: 'start', vertical: 'start' },
  } as const;
  addLayoutFrame(
    'e2e-al-vertical',
    'AL Vertical',
    { x: 760, y: 20, width: 100, height: 240 },
    verticalLayout,
  );
  for (const [index, name] of ['AL V A', 'AL V B', 'AL V C'].entries()) {
    addFlowRect('e2e-al-vertical', `e2e-al-v-${index}`, name, {
      x: 10,
      y: 10 + index * 70,
      width: 60,
      height: 60,
    });
  }

  const wrappedLayout = { ...AUTO_LAYOUT_FIXED, wrap: true } as const;
  addLayoutFrame(
    'e2e-al-wrapped',
    'AL Wrapped',
    { x: 430, y: 280, width: 160, height: 160 },
    wrappedLayout,
  );
  for (const [index, name] of [
    'AL W A',
    'AL W B',
    'AL W C',
    'AL W D',
  ].entries()) {
    addFlowRect('e2e-al-wrapped', `e2e-al-w-${index}`, name, {
      x: 10 + (index % 2) * 70,
      y: 10 + Math.floor(index / 2) * 70,
      width: 60,
      height: 60,
    });
  }

  const nestedHugLayout = {
    ...wrappedLayout,
    sizing: { horizontal: 'hug', vertical: 'hug' },
  } as const;
  addLayoutFrame(
    'e2e-al-nested-outer',
    'AL Nested Outer',
    {
      x: 620,
      y: 290,
      width: 200,
      height: 80,
    },
    nestedHugLayout,
  );
  add(
    createNode('frame', {
      transform: { x: 10, y: 10, width: 180, height: 60, rotation: 0 },
      children: { clipContent: false, flexLayout: nestedHugLayout },
      layoutChild: AUTO_LAYOUT_FLOW_ITEM,
    }),
    'e2e-al-nested-inner',
    'AL Nested Inner',
    'e2e-al-nested-outer',
  );
  addFlowRect('e2e-al-nested-inner', 'e2e-al-nested-a', 'AL Nested A', {
    x: 10,
    y: 10,
    width: 50,
    height: 40,
  });
  addFlowRect('e2e-al-nested-inner', 'e2e-al-nested-b', 'AL Nested B', {
    x: 70,
    y: 10,
    width: 50,
    height: 40,
  });
  add(
    createNode('frame', {
      transform: { x: 130, y: 10, width: 40, height: 40, rotation: 0 },
      children: {
        clipContent: false,
        flexLayout: {
          ...verticalLayout,
          sizing: { horizontal: 'hug', vertical: 'hug' },
        },
      },
      layoutChild: AUTO_LAYOUT_FLOW_ITEM,
    }),
    'e2e-al-nested-deep',
    'AL Nested Deep',
    'e2e-al-nested-inner',
  );

  const textLayout = {
    ...verticalLayout,
    sizing: { horizontal: 'fixed', vertical: 'hug' },
  } as const;
  addLayoutFrame(
    'e2e-al-text-parent',
    'AL Text Parent',
    { x: 900, y: 470, width: 240, height: 185 },
    textLayout,
  );
  const addFlowText = (
    id: string,
    name: string,
    text: string,
    autoResize: 'fixed' | 'auto-height' | 'auto-width' | 'auto-both',
    transform: { x: number; y: number; width: number; height: number },
    textTruncation: 'none' | 'ending' = 'none',
    maxLines: number | null = null,
  ) => {
    const base = createNode(
      'text',
      { transform: { ...transform, rotation: 0 } },
      { creationProperties: BASELINE },
    );
    const textComponent = base.components.text;
    if (!textComponent) throw new Error('Text fixture factory omitted text');
    add(
      {
        ...base,
        components: {
          ...base.components,
          layoutChild: AUTO_LAYOUT_FLOW_ITEM,
          text: {
            ...textComponent,
            autoResize,
            textTruncation,
            maxLines,
            verticalAlign: BASELINE.verticalAlignment,
            doc: buildTextDocFragment([paragraph(text, BASELINE)]),
          },
        },
      },
      id,
      name,
      'e2e-al-text-parent',
    );
  };
  addFlowText(
    'e2e-al-text-auto-width',
    'AL Text Auto Width',
    'Auto width',
    'auto-width',
    { x: 10, y: 10, width: 81, height: 20 },
  );
  addFlowText(
    'e2e-al-text-auto-height',
    'AL Text Auto Height',
    'Auto height wraps across more than one line',
    'auto-height',
    { x: 10, y: 40, width: 100, height: 77 },
  );
  addFlowText(
    'e2e-al-text-fixed',
    'AL Text Fixed',
    'Fixed text truncates after the authored box',
    'fixed',
    { x: 10, y: 127, width: 100, height: 48 },
    'ending',
    2,
  );

  addLayoutFrame('e2e-al-ordinary-parent', 'AL Ordinary Parent', {
    x: 430,
    y: 470,
    width: 390,
    height: 150,
  });
  const componentSet = add(
    createNode('frame', {
      transform: { x: 10, y: 10, width: 170, height: 120, rotation: 0 },
      componentSet: {
        defaultVariantId: 'e2e-al-component-main',
        variantAxes: [],
      },
      layoutChild: AUTO_LAYOUT_FLOW_ITEM,
    }),
    'e2e-al-component-child',
    'AL Component Child',
    'e2e-al-ordinary-parent',
  );
  add(
    createNode('frame', {
      transform: { x: 0, y: 0, width: 170, height: 120, rotation: 0 },
      componentVariant: { coordinates: {} },
      children: { clipContent: false, flexLayout: AUTO_LAYOUT_FIXED },
    }),
    'e2e-al-component-main',
    'AL Component Main',
    componentSet.id,
  );
  add(
    createNode('rect', {
      transform: { x: 10, y: 10, width: 50, height: 40, rotation: 0 },
      layoutChild: AUTO_LAYOUT_FLOW_ITEM,
      componentLayer: { id: componentLayerId('e2e-al-component-label-layer') },
    }),
    'e2e-al-component-label',
    'AL Component Label',
    'e2e-al-component-main',
  );
  add(
    createNode('frame', {
      transform: { x: 70, y: 10, width: 80, height: 80, rotation: 0 },
      children: { clipContent: false, flexLayout: AUTO_LAYOUT_FIXED },
      layoutChild: AUTO_LAYOUT_FLOW_ITEM,
      componentLayer: { id: componentLayerId('e2e-al-component-nested-layer') },
    }),
    'e2e-al-component-nested',
    'AL Component Nested',
    'e2e-al-component-main',
  );
  addFlowRect(
    'e2e-al-component-nested',
    'e2e-al-component-nested-child',
    'AL Component Nested Child',
    { x: 10, y: 10, width: 40, height: 40 },
  );

  const instanceSeed = createInstanceNode({
    transform: { x: 190, y: 10, width: 170, height: 120, rotation: 0 },
    componentSetId: componentSet.id,
    variantId: 'e2e-al-component-main',
  });
  add(
    withInstanceNameOverride(
      {
        ...instanceSeed,
        components: {
          ...instanceSeed.components,
          layoutChild: AUTO_LAYOUT_FLOW_ITEM,
        },
      },
      'AL Instance Child',
    ),
    'e2e-al-instance-child',
    'AL Instance Child',
    'e2e-al-ordinary-parent',
  );
}

/**
 * The four Token subjects, and the one property of each that makes it a
 * subject: a shape carrying paint, a container carrying auto-layout, a text
 * node, and a node carrying an effect. Four subjects rather than one because
 * the target a Token can reach is decided by which components a node carries,
 * and no single node carries them all.
 *
 * The names are the E2E selectors, so they are declared once here and asserted
 * unique at module load — before any workspace can be built from them.
 */
const TOKENS_FIXTURE_NAMES = {
  rectangle: 'Rectangle',
  shadowed: 'Shadowed',
  autoFrame: 'Auto Frame',
  autoItemA: 'Auto Item A',
  autoItemB: 'Auto Item B',
  text: 'Text',
  componentSet: 'Token Component',
  componentVariant: 'Token Component Default',
  componentVariantAlt: 'Token Component Alternate',
  componentLayer: 'Token Component Layer',
  componentLayerAlt: 'Token Component Layer Alternate',
  instanceA: 'Token Instance A',
  instanceB: 'Token Instance B',
} as const;

assertUniqueE2EPublicNodeNames(
  Object.values(TOKENS_FIXTURE_NAMES).map((name) => ({ name })),
);

/**
 * Fills paint in array order, so the second one is the one you see. Keeping it
 * a 20% white tint rather than an opaque colour is what makes BOTH fills
 * observable on the canvas: applying a colour Token to either one moves the
 * composite, so "which fill did it land on" has a pixel answer, not just a
 * panel answer.
 */
const TOKENS_RECTANGLE_FILLS: readonly Fill[] = [
  {
    paint: { type: 'solid', color: { r: 0.2, g: 0.4, b: 1, a: 1 } },
    opacity: 1,
    visible: true,
  },
  {
    paint: { type: 'solid', color: { r: 1, g: 1, b: 1, a: 1 } },
    opacity: 0.2,
    visible: true,
  },
];

const TOKENS_RECTANGLE_STROKES: readonly Stroke[] = [
  {
    paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
    weight: { kind: 'uniform', value: 4 },
    opacity: 1,
    position: 'center',
    visible: true,
  },
];

const TOKENS_SHADOW_EFFECTS: readonly Effect[] = [
  {
    type: 'dropShadow',
    visible: true,
    color: { r: 0, g: 0, b: 0, a: 0.35 },
    offset: { x: 0, y: 4 },
    radius: 8,
    spread: 0,
  },
];

const TOKENS_AUTO_LAYOUT = {
  mode: 'flex',
  direction: 'horizontal',
  sizing: { horizontal: 'fixed', vertical: 'fixed' },
  alignment: { horizontal: 'start', vertical: 'start' },
  distribution: { mode: 'packed', gap: 20 },
  wrap: false,
  counterAxis: { mode: 'auto' },
  stacking: 'last-on-top',
  padding: { top: 20, right: 20, bottom: 20, left: 20 },
  strokesIncludedInLayout: true,
} as const;

const TOKENS_AUTO_ITEM_SIZE = 60;

/**
 * Per-child layout config is what exposes the four min/max sizing targets, so
 * the auto-layout children carry it explicitly rather than relying on a parent
 * that only positions them.
 */
const TOKENS_AUTO_ITEM_LAYOUT_CHILD = {
  sizing: { horizontal: 'fixed', vertical: 'fixed' },
  participation: 'flow',
  bounds: { horizontal: {}, vertical: {} },
} as const;

const TOKENS_TEXT_PROPERTIES: TextCreationProperties = {
  ...BASELINE,
  fontSize: 32,
};

/**
 * The editor chrome a Tokens spec runs underneath, in WORLD units.
 *
 * Measured in a real browser at 1200 x 687 with the `tokens` scenario prepared
 * and the Tokens work space open. The renderer surface is the whole window and
 * this scenario freezes the viewport at `{ x: 0, y: 0, scale: 1 }`, so a world
 * point lands at `screen = world + (6, 42)` — 42 for the top bar, 6 for the
 * work-surface gutter. Each rect below is the measured screen rect shifted back
 * by that offset.
 *
 *   surface        screen                   world
 *   top bar          0..1200 x   0.. 42     -6..1194 x -42..  0
 *   work space       0.. 420 x  42..687     -6.. 414 x   0..645
 *   Layers card    432.. 696 x  84..250    426.. 690 x  42..208
 *   inspector      924..1200 x  84..687    918..1194 x  42..645
 *   AI prompt      575..1045 x 517..687    569..1039 x 475..645
 *
 * Every one of them is OPAQUE, so a fixture underneath one is not merely hard to
 * click — it reads as that surface's white fill to a pixel probe, which is a
 * passing assertion about the wrong thing.
 *
 * They do not all relate to the canvas the same way, and the difference matters
 * to whoever re-measures this. The work space is DOCKED: it takes its width out
 * of the work surface, so the surface's own origin moves when it opens. The
 * Layers card, the inspector and the AI prompt float over the surface and take
 * nothing from it. The camera a scenario installs is aimed at the surface
 * measured as if NOTHING were docked, precisely so a fixture's coordinates do
 * not depend on which panels a previous case left open — the numbers above are
 * where these surfaces sit on screen, not a description of what the canvas
 * thinks its frame is.
 *
 * Three edges are structural rather than observed, and hold on any window: the
 * work space is 420 wide, the Layers card is 264 wide one gutter in from it,
 * and the inspector is 264 wide inset 12 from the right — which is what puts
 * its left edge on screen 924 here. The inspector is absent until something is
 * selected, and every apply case selects first, so it is present for all of
 * them.
 *
 * Two edges MOVE, in opposite directions, and the placement answers to both:
 *
 * - The AI prompt is anchored to the BOTTOM. The E2E window is 1200 x 800,
 *   where the whole stack sits 113px lower and this bound stops binding; 687 is
 *   the tighter dev-loop window, so its measurement is the one to place against.
 * - The Layers card is anchored to the TOP and sized by the document it lists.
 *   250 is where it ends with the tree as prepared — four roots, every parent
 *   collapsed. Revealing a selection expands ancestors, so a spec reaching an
 *   auto-layout child adds two 28px rows and pushes that edge to 306.
 *   `layersCardExpanded` is that reach. It is also why the three subjects a
 *   spec samples a pixel on sit to the RIGHT of the card rather than merely
 *   below it: clearing 264 fixed pixels sideways is a fact about the card,
 *   while clearing however many rows happen to be showing is a measurement.
 */
export const TOKENS_CHROME_RECTS = {
  canvas: { x: -6, y: -42, width: 1200, height: 687 },
  topBar: { x: -6, y: -42, width: 1200, height: 42 },
  workSpace: { x: -6, y: 0, width: 420, height: 645 },
  layersCard: { x: 426, y: 42, width: 264, height: 166 },
  layersCardExpanded: { x: 426, y: 42, width: 264, height: 222 },
  inspector: { x: 918, y: 42, width: 276, height: 603 },
  aiPromptStack: { x: 569, y: 475, width: 470, height: 170 },
} as const;

/**
 * The Token subjects as scene data.
 *
 * Shared by both Token scenarios rather than copied into each: `tokens` and
 * `tokens-library` differ ONLY in whether a Token library is seeded, and the
 * measured placement below is the expensive half. Two copies of it would drift
 * the moment one of them was re-solved against the chrome.
 *
 * Geometry answers to `TOKENS_CHROME_RECTS`, which leaves an L: a 228-wide
 * column to the right of the Layers card, and the band underneath the card.
 * The three subjects a spec probes on the canvas take the column, because the
 * column is the part that stays clear when the layer tree grows. Auto Frame is
 * 250 wide and cannot fit there, so it takes the band — the right trade, since
 * auto-layout is read back through the properties panel and never off the
 * canvas, and its centre clears the expanded card anyway.
 *
 * Subjects keep at least 20 world units between their boxes so a probe aimed at
 * one centre cannot land on a neighbour, and every centre — the two auto-layout
 * children included — clears `layersCardExpanded`. What is left over is the
 * pocket below `Text`, which `tokens.edges` draws its fresh shape into.
 */
function seedTokensSubjects(graph: SceneGraphLike): void {
  graph.addNode({
    ...createNode('rect', {
      transform: { x: 710, y: 10, width: 190, height: 130, rotation: 0 },
      fills: { fills: [...TOKENS_RECTANGLE_FILLS] },
      strokes: { strokes: [...TOKENS_RECTANGLE_STROKES] },
    }),
    id: 'e2e-tokens-rectangle',
    name: TOKENS_FIXTURE_NAMES.rectangle,
  });

  graph.addNode({
    ...createNode('rect', {
      // Its shadow reaches 12 world units past the box in every direction as
      // far as `getNodeRotatedVisualBounds` is concerned, so this is the
      // widest of the three column subjects and the one that sets how far the
      // column can be pushed either way.
      transform: { x: 710, y: 165, width: 190, height: 130, rotation: 0 },
      effects: { effects: [...TOKENS_SHADOW_EFFECTS] },
    }),
    id: 'e2e-tokens-shadowed',
    name: TOKENS_FIXTURE_NAMES.shadowed,
  });

  // Seed the geometry auto-layout already resolves to, so renderer settlement
  // is a no-op and the fixture the spec measures is the fixture it was given.
  const autoFrameId = 'e2e-tokens-auto-frame';
  graph.addNode({
    ...createNode('frame', {
      transform: { x: 430, y: 235, width: 250, height: 220, rotation: 0 },
      children: { clipContent: false, flexLayout: TOKENS_AUTO_LAYOUT },
    }),
    id: autoFrameId,
    name: TOKENS_FIXTURE_NAMES.autoFrame,
  });
  const itemStride =
    TOKENS_AUTO_ITEM_SIZE + TOKENS_AUTO_LAYOUT.distribution.gap;
  for (const [index, name] of [
    TOKENS_FIXTURE_NAMES.autoItemA,
    TOKENS_FIXTURE_NAMES.autoItemB,
  ].entries()) {
    const item = {
      ...createNode('rect', {
        transform: {
          x: TOKENS_AUTO_LAYOUT.padding.left + index * itemStride,
          y: TOKENS_AUTO_LAYOUT.padding.top,
          width: TOKENS_AUTO_ITEM_SIZE,
          height: TOKENS_AUTO_ITEM_SIZE,
          rotation: 0,
        },
        layoutChild: { ...TOKENS_AUTO_ITEM_LAYOUT_CHILD },
      }),
      id: `e2e-tokens-auto-item-${index}`,
      name,
    };
    const parent = graph.getNode(autoFrameId);
    if (!parent || !canAcceptChildInGraph(graph, parent, item)) {
      throw new Error('Token E2E auto-layout fixture rejected its child');
    }
    graph.addNode(item, autoFrameId);
  }

  const textBase = createNode(
    'text',
    { transform: { x: 710, y: 325, width: 140, height: 70, rotation: 0 } },
    { creationProperties: TOKENS_TEXT_PROPERTIES },
  );
  const textComponent = textBase.components.text;
  if (!textComponent) throw new Error('Text factory omitted text data');
  graph.addNode({
    ...textBase,
    id: 'e2e-tokens-text',
    name: TOKENS_FIXTURE_NAMES.text,
    components: {
      ...textBase.components,
      text: {
        ...textComponent,
        autoResize: 'fixed',
        verticalAlign: TOKENS_TEXT_PROPERTIES.verticalAlignment,
        doc: buildTextDocFragment([
          paragraph('Tokens', TOKENS_TEXT_PROPERTIES),
        ]),
      },
    },
  });

  const tokenLayerId = componentLayerId('e2e-token-component-layer');
  const componentSet = {
    ...createNode('frame', {
      transform: { x: 420, y: 475, width: 140, height: 120, rotation: 0 },
      componentSet: {
        defaultVariantId: 'e2e-token-component-variant',
        variantAxes: [],
      },
    }),
    id: 'e2e-token-component-set',
    name: TOKENS_FIXTURE_NAMES.componentSet,
  };
  graph.addNode(componentSet);
  const storedComponentSet = graph.getNode(componentSet.id);
  if (!storedComponentSet) {
    throw new Error('Token E2E component set was not stored');
  }
  const componentVariant = {
    ...createNode('frame', {
      transform: { x: 20, y: 20, width: 80, height: 60, rotation: 0 },
      componentVariant: { coordinates: {} },
      children: {
        clipContent: false,
        flexLayout: {
          ...TOKENS_AUTO_LAYOUT,
          distribution: { mode: 'packed', gap: 10 },
          padding: { top: 10, right: 10, bottom: 10, left: 10 },
        },
      },
    }),
    id: 'e2e-token-component-variant',
    name: TOKENS_FIXTURE_NAMES.componentVariant,
    parentId: componentSet.id,
  };
  if (!canAcceptChildInGraph(graph, storedComponentSet, componentVariant)) {
    throw new Error('Token E2E component set rejected its variant');
  }
  graph.addNode(componentVariant, componentSet.id);
  const storedComponentVariant = graph.getNode(componentVariant.id);
  if (!storedComponentVariant) {
    throw new Error('Token E2E component variant was not stored');
  }
  const componentLayer = {
    ...createNode('rect', {
      transform: { x: 10, y: 10, width: 60, height: 40, rotation: 0 },
      componentLayer: { id: tokenLayerId },
      layoutChild: { ...TOKENS_AUTO_ITEM_LAYOUT_CHILD },
    }),
    id: 'e2e-token-component-layer',
    name: TOKENS_FIXTURE_NAMES.componentLayer,
  };
  if (!canAcceptChildInGraph(graph, storedComponentVariant, componentLayer)) {
    throw new Error('Token E2E component variant rejected its layer');
  }
  graph.addNode(componentLayer, componentVariant.id);

  const componentVariantAlt = {
    ...createNode('frame', {
      transform: { x: 20, y: 20, width: 100, height: 80, rotation: 0 },
      componentVariant: { coordinates: {} },
      children: {
        clipContent: false,
        flexLayout: {
          ...TOKENS_AUTO_LAYOUT,
          distribution: { mode: 'packed', gap: 14 },
          padding: { top: 12, right: 20, bottom: 12, left: 20 },
        },
      },
    }),
    id: 'e2e-token-component-variant-alt',
    name: TOKENS_FIXTURE_NAMES.componentVariantAlt,
    parentId: componentSet.id,
  };
  if (!canAcceptChildInGraph(graph, storedComponentSet, componentVariantAlt)) {
    throw new Error('Token E2E component set rejected its alternate variant');
  }
  graph.addNode(componentVariantAlt, componentSet.id);
  const storedComponentVariantAlt = graph.getNode(componentVariantAlt.id);
  if (!storedComponentVariantAlt) {
    throw new Error('Token E2E alternate component variant was not stored');
  }
  const alternateComponentLayer = {
    ...createNode('rect', {
      transform: { x: 20, y: 12, width: 60, height: 56, rotation: 0 },
      componentLayer: { id: tokenLayerId },
      layoutChild: { ...TOKENS_AUTO_ITEM_LAYOUT_CHILD },
    }),
    id: 'e2e-token-component-layer-alt',
    name: TOKENS_FIXTURE_NAMES.componentLayerAlt,
  };
  if (
    !canAcceptChildInGraph(
      graph,
      storedComponentVariantAlt,
      alternateComponentLayer,
    )
  ) {
    throw new Error('Token E2E alternate variant rejected its layer');
  }
  graph.addNode(alternateComponentLayer, componentVariantAlt.id);

  for (const [id, name, x] of [
    ['e2e-token-instance-a', TOKENS_FIXTURE_NAMES.instanceA, 710],
    ['e2e-token-instance-b', TOKENS_FIXTURE_NAMES.instanceB, 810],
  ] as const) {
    const instance = createInstanceNode({
      transform: { x, y: 410, width: 80, height: 60, rotation: 0 },
      componentSetId: componentSet.id,
      variantId: componentVariant.id,
    });
    graph.addNode(withInstanceNameOverride({ ...instance, id }, name));
  }
}

/**
 * Scene data only. Token Sets and Tokens are deliberately absent, which is what
 * makes this the AUTHORING scenario: writing a Set and a Token through the real
 * modal is the behaviour those specs are about, and a seeded Set would let one
 * pass without ever exercising it.
 *
 * Every spec that is about something ELSE — applying, type scope, Set statuses,
 * selection, the edge cases — takes `tokens-library` instead, where the same
 * four subjects arrive with a Token library already written.
 */
function buildTokensScenario(context: E2EScenarioBuildContext): void {
  seedTokensSubjects(requirePage(context, MAIN_PAGE.key));
}

// ── The seeded Token library ────────────────────────────────────────────────

/**
 * The three Token Sets the library is spread across, in cascade order.
 *
 * One per status, because a status only means anything against the other two:
 * `Core` is what a Property may be given, `Primitives` is what a Token may
 * REFERENCE but a Property may not be given, and `Retired` is neither. Seeding
 * all three is what lets a status spec start at its assertion instead of
 * building its own precondition through the panel.
 *
 * `Core` comes first because the panel selects the first Set in cascade order,
 * so the type exemplars are on screen the moment the panel opens and
 * a spec that only applies Tokens needs no set-up gesture at all. Nothing else
 * depends on the order: the three Sets share no path, so none of them shadows
 * another whatever the cascade does.
 */
export const TOKENS_LIBRARY_SETS = {
  core: { id: 'e2e-tokens-set-core', name: 'Core', status: 'enabled' },
  primitives: {
    id: 'e2e-tokens-set-primitives',
    name: 'Primitives',
    status: 'reference-only',
  },
  retired: {
    id: 'e2e-tokens-set-retired',
    name: 'Retired',
    status: 'disabled',
  },
} as const satisfies Record<
  string,
  {
    readonly id: string;
    readonly name: string;
    readonly status: TokenSetStatus;
  }
>;

type TokensLibrarySetKey = keyof typeof TOKENS_LIBRARY_SETS;

/** Cascade order — the order the panel lists the Sets in. */
const TOKENS_LIBRARY_SET_ORDER: readonly TokensLibrarySetKey[] = [
  'core',
  'primitives',
  'retired',
];

/**
 * What the resolver yields for one seeded Token, in the terms a spec compares.
 *
 * Resolved rather than authored, because that is the question every apply
 * assertion asks: a reference, an expression and a literal are three different
 * Tokens that must land the same value on a Property.
 */
export type TokensLibraryResolved =
  | { readonly kind: 'number'; readonly value: number }
  | { readonly kind: 'boolean'; readonly value: boolean }
  /**
   * Always eight-digit lowercase `#rrggbbaa`. A pixel probe compares the opaque
   * part, so it slices the first seven characters; the alpha is kept here
   * because a Token that carries one is a different Token.
   */
  | { readonly kind: 'color'; readonly hex: string }
  | { readonly kind: 'text'; readonly value: string }
  /** One entry per resolved field; colours inside are the same eight-digit hex. */
  | {
      readonly kind: 'composite';
      readonly fields: Readonly<Record<string, string | number>>;
    }
  /**
   * A Token that does not resolve at all, and the reason. A disabled Set is
   * absent from the resolution context entirely, so its Tokens have no value
   * to compare against — which is exactly what a Set-status spec asserts.
   */
  | { readonly kind: 'unresolvable'; readonly reason: 'disabled-set' };

/** One seeded Token, said in everything a spec needs to address and check it. */
export interface TokensLibraryEntry {
  readonly type: TokenType;
  /** The dotted path, which is both the Token's identity and its place in the tree. */
  readonly path: string;
  /** The Set it lives in, by the name that Set's row carries in the panel. */
  readonly setName: string;
  /** The authored source, or `null` when the Token is authored as parts. */
  readonly source: string | null;
  /** The authored composite parts, or `null` for a scalar Token. */
  readonly parts: Readonly<Record<string, string>> | null;
  /** The colour modifier riding on the source, said as the panel says it. */
  readonly modifier: string | null;
  readonly resolved: TokensLibraryResolved;
}

interface TokensLibrarySeed {
  readonly type: TokenType;
  readonly path: string;
  readonly set: TokensLibrarySetKey;
  readonly source?: string;
  readonly parts?: Readonly<Record<string, string>>;
  readonly modifier?: ColorModifier;
  readonly resolved: TokensLibraryResolved;
}

/**
 * The library, as one table.
 *
 * It is the SEED and the published surface at once — the Tokens written into
 * the document are derived from these rows, and so are the constants a spec
 * addresses them by. A spec that hard-coded `'color.primary.500'` beside a
 * fixture that also hard-codes it would eventually be asserting against a
 * Token that no longer exists, and nothing would say so.
 *
 * Every value is chosen to DIFFER visibly from what the four subjects already
 * carry — the rectangle is 190 x 130 in a blue that is not `#ff00ff`, its
 * stroke is 4 wide, the auto-layout frame's gap is 20, the text is Inter 32 at
 * weight 400 — because a Token that resolves to what the node already showed
 * proves nothing when it is applied.
 */
const TOKENS_LIBRARY_SEEDS: readonly TokensLibrarySeed[] = [
  // One exemplar per registered type, all in the enabled Set.
  {
    type: 'boolean',
    path: 'boolean.visible',
    set: 'core',
    source: 'false',
    resolved: { kind: 'boolean', value: false },
  },
  {
    type: 'color',
    path: 'color.primary.500',
    set: 'core',
    source: '#ff00ff',
    resolved: { kind: 'color', hex: '#ff00ffff' },
  },
  {
    // A Token that is a SIBLING of the `color.primary` folder rather than one
    // of its shades. The tree has to place it above that folder, and only a
    // Token in this position can say whether it does.
    type: 'color',
    path: 'color.400',
    set: 'core',
    source: '#00c853',
    resolved: { kind: 'color', hex: '#00c853ff' },
  },
  {
    type: 'number',
    path: 'number.rotation',
    set: 'core',
    source: '45',
    resolved: { kind: 'number', value: 45 },
  },
  {
    type: 'dimension',
    path: 'dimension.md',
    set: 'core',
    source: '48',
    resolved: { kind: 'number', value: 48 },
  },
  {
    type: 'opacity',
    path: 'opacity.half',
    set: 'core',
    source: '0.5',
    resolved: { kind: 'number', value: 0.5 },
  },
  {
    type: 'sizing',
    path: 'sizing.card',
    set: 'core',
    source: '96',
    resolved: { kind: 'number', value: 96 },
  },
  {
    type: 'spacing',
    path: 'spacing.lg',
    set: 'core',
    source: '36',
    resolved: { kind: 'number', value: 36 },
  },
  {
    type: 'borderRadius',
    path: 'radius.lg',
    set: 'core',
    source: '24',
    resolved: { kind: 'number', value: 24 },
  },
  {
    type: 'strokeWidth',
    path: 'stroke.width.thick',
    set: 'core',
    source: '12',
    resolved: { kind: 'number', value: 12 },
  },
  {
    type: 'fontSize',
    path: 'font.size.xl',
    set: 'core',
    source: '44',
    resolved: { kind: 'number', value: 44 },
  },
  {
    type: 'lineHeight',
    path: 'font.lineHeight.loose',
    set: 'core',
    source: '40',
    resolved: { kind: 'number', value: 40 },
  },
  {
    type: 'letterSpacing',
    path: 'font.letterSpacing.wide',
    set: 'core',
    source: '6',
    resolved: { kind: 'number', value: 6 },
  },
  {
    type: 'fontFamily',
    path: 'font.family.serif',
    set: 'core',
    source: 'Georgia',
    resolved: { kind: 'text', value: 'Georgia' },
  },
  {
    type: 'fontWeight',
    path: 'font.weight.bold',
    set: 'core',
    source: '700',
    resolved: { kind: 'number', value: 700 },
  },
  {
    type: 'textCase',
    path: 'text.case.upper',
    set: 'core',
    source: 'upper',
    resolved: { kind: 'text', value: 'upper' },
  },
  {
    type: 'textDecoration',
    path: 'text.decoration.underline',
    set: 'core',
    source: 'underline',
    resolved: { kind: 'text', value: 'underline' },
  },
  {
    // Every optional field is authored too, so applying it to the text node
    // moves every text property at once — which is the whole claim a
    // typography Token makes.
    type: 'typography',
    path: 'typography.heading',
    set: 'core',
    parts: {
      fontFamily: 'Georgia',
      fontSize: '44',
      fontWeight: '700',
      lineHeight: '56',
      letterSpacing: '6',
      paragraphSpacing: '18',
      paragraphIndent: '12',
      textCase: 'upper',
      textDecoration: 'underline',
    },
    // The resolved read model now includes every authored typography part;
    // write-back still reads the exact authored source to preserve its unit.
    resolved: {
      kind: 'composite',
      fields: {
        fontFamily: 'Georgia',
        fontSize: 44,
        fontWeight: 700,
        lineHeight: 56,
        letterSpacing: 6,
        paragraphSpacing: 18,
        paragraphIndent: 12,
        textCase: 'upper',
        textDecoration: 'underline',
      },
    },
  },
  {
    // Distinct from `Shadowed`'s own effect in every field, so a spec can tell
    // "the Token landed" from "the node already looked like that".
    type: 'effect',
    path: 'shadow.raised',
    set: 'core',
    parts: {
      type: 'dropShadow',
      color: '#ff00ffcc',
      x: '8',
      y: '12',
      radius: '20',
      spread: '4',
    },
    resolved: {
      kind: 'composite',
      fields: {
        type: 'dropShadow',
        color: '#ff00ffcc',
        x: 8,
        y: 12,
        radius: 20,
        spread: 4,
      },
    },
  },
  {
    // A second sibling-of-a-folder: it sits beside the `stroke.width` folder
    // that `stroke.width.thick` creates.
    type: 'stroke',
    path: 'stroke.accent',
    set: 'core',
    parts: { color: '#00c853', width: '12', style: 'dashed' },
    resolved: {
      kind: 'composite',
      fields: { color: '#00c853ff', width: 12, style: 'dashed' },
    },
  },

  // The three derived Tokens — a reference, an expression, a modifier. Each
  // resolves through a different path in the resolver and each lands on a
  // Property the same way a literal does, which is the claim.
  {
    type: 'color',
    path: 'color.brand',
    set: 'core',
    source: '{primitives.color.base}',
    resolved: { kind: 'color', hex: '#ff6d00ff' },
  },
  {
    // The same base colour, modified. Its resolved value is measured from the
    // resolver rather than computed by hand: lighten runs in OKLCH, so no hex
    // written here would be a claim anyone could check by reading it.
    type: 'color',
    path: 'color.tint',
    set: 'core',
    source: '{primitives.color.base}',
    modifier: { type: 'lighten', value: '0.35', space: 'srgb' },
    resolved: { kind: 'color', hex: '#ffd083ff' },
  },
  {
    type: 'spacing',
    path: 'spacing.double',
    set: 'core',
    source: '{primitives.spacing.base} * 2',
    resolved: { kind: 'number', value: 32 },
  },

  // The reference-only Set. Its Tokens are what the derived three are built
  // from, and a Property may not be given either of them directly.
  {
    type: 'color',
    path: 'primitives.color.base',
    set: 'primitives',
    source: '#ff6d00',
    resolved: { kind: 'color', hex: '#ff6d00ff' },
  },
  {
    type: 'spacing',
    path: 'primitives.spacing.base',
    set: 'primitives',
    source: '16',
    resolved: { kind: 'number', value: 16 },
  },

  // The disabled Set. Two types rather than one because a paint Property and a
  // numeric Property are written by different code, so "a disabled Set means
  // nothing can be applied" is two claims.
  {
    type: 'color',
    path: 'retired.color.legacy',
    set: 'retired',
    source: '#b0bec5',
    resolved: { kind: 'unresolvable', reason: 'disabled-set' },
  },
  {
    type: 'spacing',
    path: 'retired.spacing.legacy',
    set: 'retired',
    source: '99',
    resolved: { kind: 'unresolvable', reason: 'disabled-set' },
  },
];

function tokensLibraryEntry(seed: TokensLibrarySeed): TokensLibraryEntry {
  return Object.freeze({
    type: seed.type,
    path: seed.path,
    setName: TOKENS_LIBRARY_SETS[seed.set].name,
    source: seed.source ?? null,
    parts: seed.parts ? Object.freeze({ ...seed.parts }) : null,
    modifier:
      seed.modifier === undefined
        ? null
        : `${seed.modifier.type} ${seed.modifier.value}`,
    resolved: seed.resolved,
  });
}

/** Every seeded Token, in the order the Sets and their rows are written. */
export const TOKENS_LIBRARY_ENTRIES: readonly TokensLibraryEntry[] =
  Object.freeze(TOKENS_LIBRARY_SEEDS.map(tokensLibraryEntry));

/** The library by path — how a spec looks one Token up. */
export const TOKENS_LIBRARY_BY_PATH: ReadonlyMap<string, TokensLibraryEntry> =
  new Map(TOKENS_LIBRARY_ENTRIES.map((entry) => [entry.path, entry]));

/**
 * One exemplar per Token type — the matrix a per-type spec walks.
 *
 * Exactly one row per registered type, and the assertion lives in the
 * catalogue test rather than here: a registry that grew a type would otherwise
 * leave this table quietly one short.
 */
export const TOKENS_LIBRARY_BY_TYPE: ReadonlyMap<
  TokenType,
  TokensLibraryEntry
> = TOKENS_LIBRARY_ENTRIES.filter(
  (entry) => entry.setName === TOKENS_LIBRARY_SETS.core.name,
).reduce<Map<TokenType, TokensLibraryEntry>>(
  // The FIRST row of each type is its exemplar. The later rows of a type are
  // the sibling and the derived cases, which exist for their placement or
  // their resolution — a per-type matrix that walked them would be applying
  // `color` three times and calling it three types.
  (byType, entry) =>
    byType.has(entry.type) ? byType : byType.set(entry.type, entry),
  new Map(),
);

/**
 * The cases that exist for their RESOLUTION or their PLACEMENT rather than for
 * their type, named so a spec asks for the case instead of remembering which
 * path happens to carry it.
 */
export const TOKENS_LIBRARY_CASES = {
  /** Resolves through a reference into the reference-only Set. */
  reference: 'color.brand',
  /** Resolves through an expression over a Token in the reference-only Set. */
  arithmetic: 'spacing.double',
  /** The same base as `reference`, lightened — so the two must not be equal. */
  modifier: 'color.tint',
  /** A Token sitting beside a folder, which the tree has to order above it. */
  folderSibling: 'color.400',
  /** The folder that sibling sits beside, by one of its members. */
  folderMember: 'color.primary.500',
  /** The base both derived colours are built from; not applicable directly. */
  referenceOnlyBase: 'primitives.color.base',
  /** A Token in the disabled Set; neither applicable nor referenceable. */
  disabledColor: 'retired.color.legacy',
  /** The same, on the numeric write path. */
  disabledSpacing: 'retired.spacing.legacy',
} as const;

/**
 * The authored value, rebuilt from its row.
 *
 * The cast is the union's shape rather than a claim: `TokenValue` is a union
 * over concrete type discriminants, and this table carries the type as data,
 * so no narrowing exists here to satisfy it. `validateTokenValue` runs on every
 * row in the catalogue test, which is where the claim is actually checked.
 */
function tokensLibraryValue(seed: TokensLibrarySeed): TokenValue {
  if (seed.parts) return { type: seed.type, parts: seed.parts } as TokenValue;
  return {
    type: seed.type,
    source: seed.source ?? '',
    ...(seed.modifier ? { modifier: seed.modifier } : {}),
  } as TokenValue;
}

function seedTokensLibrary(tokens: TokenStore): void {
  for (const key of TOKENS_LIBRARY_SET_ORDER) {
    const set = TOKENS_LIBRARY_SETS[key];
    addSeededSet(
      tokens,
      set,
      TOKENS_LIBRARY_SEEDS.filter((seed) => seed.set === key).map((seed) => ({
        id: `e2e-token-${seed.path.replaceAll('.', '-')}`,
        path: seed.path,
        token: {
          name: seed.path,
          type: seed.type,
          value: tokensLibraryValue(seed),
        },
      })),
    );
  }
}

/**
 * The same four subjects as `tokens`, plus a Token library already written.
 *
 * The split exists because authoring and applying are two contracts. A spec
 * about applying that wrote its own Tokens first failed inside its authoring
 * loop and said nothing about applying; it also paid for that loop once per
 * Token, which capped how many Tokens a spec could afford to cover. Seeded
 * Tokens are nearly free, so this scenario carries every type and every
 * resolution shape a spec might want to reach for.
 *
 * Sets and Tokens are DOCUMENT DATA, exactly as the nodes are — this seeds them
 * the way it seeds a rectangle, and performs no user action to do it.
 */
function buildTokensLibraryScenario(context: E2EScenarioBuildContext): void {
  seedTokensSubjects(requirePage(context, MAIN_PAGE.key));
  seedTokensLibrary(context.tokens);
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
  'auto-layout-conformance': {
    id: 'auto-layout-conformance',
    pages: [MAIN_PAGE],
    activePageKey: MAIN_PAGE.key,
    viewport: { x: 0, y: 0, scale: 1 },
    build: buildAutoLayoutConformanceScenario,
  },
  tokens: {
    id: 'tokens',
    pages: [MAIN_PAGE],
    activePageKey: MAIN_PAGE.key,
    viewport: { x: 0, y: 0, scale: 1 },
    build: buildTokensScenario,
  },
  'tokens-library': {
    id: 'tokens-library',
    pages: [MAIN_PAGE],
    activePageKey: MAIN_PAGE.key,
    viewport: { x: 0, y: 0, scale: 1 },
    build: buildTokensLibraryScenario,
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
