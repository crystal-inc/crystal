import {
  createNativeSceneResourceBundle,
  encodeNativeSceneSnapshot,
  parseNativeSceneSnapshot,
} from '@repo/engine/serialization';
import {
  buildTextListDocFragment,
  createNode,
  textFragmentToPmJson,
} from '@repo/engine/nodes';
import { createHeadlessDocument } from '@repo/engine/headless';
import type { NodeType } from '@repo/engine/nodes';
import type {
  NativeSceneResourceBundleV1,
  NativeSceneSnapshotV1,
} from '@repo/engine/serialization';
import interVariableUrl from '@/assets/fonts/InterVariable.ttf?url';
import parityImageUrl from '@/assets/img/bg.png?url';

export interface CandidateRendererParityFixture {
  readonly id: string;
  readonly capabilities: readonly string[];
  readonly snapshot: NativeSceneSnapshotV1;
  readonly resources: NativeSceneResourceBundleV1;
  readonly options: {
    readonly scale: number;
    readonly width: number;
    readonly height: number;
    readonly contentsOnly: boolean;
    readonly background: { readonly kind: 'transparent' };
    readonly maxOutputBytes: number;
  };
  readonly comparison: {
    readonly kind: 'pixel-mae';
    readonly maxMeanAbsoluteError: number;
  };
}

export const CANDIDATE_RENDERER_REQUIRED_CAPABILITIES = Object.freeze([
  'text',
  'paragraphs',
  'marks',
  'lists',
  'font-fallback-rejection',
  'gradients',
  'stroke-inside',
  'stroke-center',
  'stroke-outside',
  'per-corner-radii',
  'effects',
  'clipping',
  'opacity',
  'blending',
  'images',
  'exact-image-bytes',
  'nested-transforms',
  'auto-layout',
  'materialized-layout',
  'component-sets',
  'variants',
  'components',
  'instances',
  'component-dependency-closure',
  'variables',
  'variable-modes',
  'active-variable-mode',
  'materialized-effective-values',
] as const);

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
  }
  return value;
}

const EMPTY_RESOURCES: NativeSceneResourceBundleV1 = createNativeSceneResourceBundle({
  schemaVersion: 1,
  fonts: [],
  images: [],
  variableSets: [],
  variableModes: [],
  variableCollections: [],
  activeVariableModes: [],
});

const BASIC_RECT: CandidateRendererParityFixture = Object.freeze({
  id: 'basic-rect',
  capabilities: Object.freeze(['basic-geometry']),
  snapshot: parseNativeSceneSnapshot({
    schemaVersion: 1,
    nodes: Object.freeze([
      Object.freeze({
        id: 'root',
        type: 'rect',
        name: 'Basic rect',
        parentId: null,
        components: Object.freeze({
          transform: Object.freeze({ x: 0, y: 0, width: 64, height: 48, rotation: 0 }),
          appearance: Object.freeze({
            opacity: 1,
            visible: true,
            locked: false,
            blendMode: 'normal',
          }),
          fills: Object.freeze({
            fills: Object.freeze([
              Object.freeze({
                paint: Object.freeze({
                  type: 'solid',
                  color: Object.freeze({ r: 0.2, g: 0.4, b: 0.8, a: 1 }),
                }),
                opacity: 1,
                visible: true,
                blendMode: 'normal',
              }),
            ]),
          }),
        }),
      }),
    ]),
    rootIds: Object.freeze(['root']),
  }),
  resources: EMPTY_RESOURCES,
  options: Object.freeze({
    scale: 1,
    width: 64,
    height: 48,
    contentsOnly: true,
    background: Object.freeze({ kind: 'transparent' }),
    maxOutputBytes: 4 * 1024 * 1024,
  }),
  comparison: Object.freeze({ kind: 'pixel-mae', maxMeanAbsoluteError: 0 }),
});

export const CANDIDATE_RENDERER_PARITY_FIXTURES = Object.freeze([BASIC_RECT]);

const RICH_TEXT_DOC = textFragmentToPmJson(buildTextListDocFragment(
  [
    {
      attrs: { textAlign: 'left', paragraphSpacing: 8, paragraphIndent: 0 },
      runs: [{
        text: 'Marked heading',
        marks: [
          { type: 'fontSize', attrs: { value: 22, variableRef: null } },
          { type: 'fontFamily', attrs: { value: 'Inter', variableRef: null } },
          { type: 'fontWeight', attrs: { value: 700, variableRef: null } },
          { type: 'color', attrs: { value: '#2457D6', variableRef: null } },
        ],
      }],
    },
    {
      attrs: { textAlign: 'left', paragraphSpacing: 6, paragraphIndent: 12 },
      runs: [{
        text: 'Paragraph with underline.',
        marks: [
          { type: 'fontSize', attrs: { value: 16, variableRef: null } },
          { type: 'fontFamily', attrs: { value: 'Inter', variableRef: null } },
          { type: 'fontWeight', attrs: { value: 400, variableRef: null } },
          { type: 'textDecoration', attrs: { value: 'underline', variableRef: null } },
        ],
      }],
    },
    {
      runs: [{
        text: 'First item',
        marks: [
          { type: 'fontFamily', attrs: { value: 'Inter', variableRef: null } },
          { type: 'fontWeight', attrs: { value: 400, variableRef: null } },
        ],
      }],
    },
    {
      runs: [{
        text: 'Second item',
        marks: [
          { type: 'fontFamily', attrs: { value: 'Inter', variableRef: null } },
          { type: 'fontWeight', attrs: { value: 400, variableRef: null } },
        ],
      }],
    },
  ],
  [
    { type: 'plain', level: 0 },
    { type: 'plain', level: 0 },
    { type: 'unordered', level: 0 },
    { type: 'unordered', level: 0 },
  ],
));

const RICH_TEXT_SNAPSHOT: NativeSceneSnapshotV1 = parseNativeSceneSnapshot({
  schemaVersion: 1,
  nodes: [
    {
      id: 'rich-text-root',
      type: 'text',
      name: 'Rich text paragraphs, marks, and list',
      parentId: null,
      components: {
        transform: { x: 0, y: 0, width: 320, height: 180, rotation: 0 },
        appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
        text: {
          autoResize: 'fixed',
          verticalAlign: 'top',
          textTruncation: 'none',
          maxLines: null,
          leadingTrim: 'none',
          hangingPunctuation: false,
          hangingList: true,
          doc: RICH_TEXT_DOC,
        },
      },
    },
  ],
  rootIds: ['rich-text-root'],
});

const VISUAL_SURFACE_SNAPSHOT: NativeSceneSnapshotV1 = parseNativeSceneSnapshot({
  schemaVersion: 1,
  nodes: [
    {
      id: 'visual-root',
      type: 'frame',
      name: 'Visual surface',
      parentId: null,
      components: {
        transform: { x: 0, y: 0, width: 256, height: 192, rotation: 0 },
        appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
        fills: {
          fills: [{
            paint: {
              type: 'linear-gradient',
              stops: [
                { position: 0, color: { r: 0.08, g: 0.16, b: 0.38, a: 1 } },
                { position: 1, color: { r: 0.48, g: 0.2, b: 0.68, a: 1 } },
              ],
              angle: 32,
              transform: [0.9, 0.15, 0, -0.1, 1.05, 0.05],
            },
            opacity: 1,
            visible: true,
            blendMode: 'normal',
          }],
        },
        strokes: {
          strokes: [{
            paint: { type: 'solid', color: { r: 0.9, g: 0.92, b: 1, a: 0.9 } },
            width: 4,
            opacity: 1,
            position: 'inside',
            visible: true,
            blendMode: 'screen',
          }],
        },
        cornerRadius: { cornerRadius: [12, 24, 8, 20] },
        effects: {
          effects: [{
            type: 'innerShadow',
            visible: true,
            radius: 8,
            spread: 2,
            offset: { x: 3, y: 4 },
            color: { r: 0, g: 0, b: 0, a: 0.32 },
            blendMode: 'multiply',
          }],
        },
        children: { clipContent: true, layout: null },
      },
    },
    {
      id: 'center-stroke',
      type: 'rect',
      name: 'Center stroke blend',
      parentId: 'visual-root',
      components: {
        transform: { x: 24, y: 28, width: 82, height: 56, rotation: 7 },
        appearance: { opacity: 0.78, visible: true, locked: false, blendMode: 'multiply' },
        fills: {
          fills: [{
            paint: {
              type: 'radial-gradient',
              stops: [
                { position: 0, color: { r: 1, g: 0.72, b: 0.2, a: 1 } },
                { position: 1, color: { r: 0.9, g: 0.18, b: 0.3, a: 0.8 } },
              ],
              center: { x: 0.35, y: 0.4 },
              radius: { x: 0.8, y: 0.65 },
            },
            opacity: 0.9,
            visible: true,
            blendMode: 'overlay',
          }],
        },
        strokes: {
          strokes: [{
            paint: { type: 'solid', color: { r: 1, g: 1, b: 1, a: 1 } },
            width: 5,
            opacity: 0.85,
            position: 'center',
            visible: true,
            dashPattern: [8, 4],
            dashCap: 'round',
            dashOffset: 2,
          }],
        },
        cornerRadius: { cornerRadius: [18, 4, 14, 6] },
      },
    },
    {
      id: 'nested-frame',
      type: 'frame',
      name: 'Nested transform frame',
      parentId: 'visual-root',
      components: {
        transform: { x: 126, y: 26, width: 92, height: 76, rotation: 12 },
        appearance: { opacity: 0.9, visible: true, locked: false, blendMode: 'screen' },
        fills: {
          fills: [{
            paint: { type: 'solid', color: { r: 0.08, g: 0.56, b: 0.65, a: 0.85 } },
            opacity: 1,
            visible: true,
          }],
        },
        children: { clipContent: false, layout: null },
      },
    },
    {
      id: 'nested-child',
      type: 'ellipse',
      name: 'Nested transformed child',
      parentId: 'nested-frame',
      components: {
        transform: { x: 18, y: 12, width: 54, height: 44, rotation: -19 },
        appearance: { opacity: 0.72, visible: true, locked: false, blendMode: 'overlay' },
        fills: {
          fills: [{
            paint: { type: 'solid', color: { r: 0.78, g: 0.92, b: 0.25, a: 0.9 } },
            opacity: 1,
            visible: true,
          }],
        },
      },
    },
    {
      id: 'outside-stroke',
      type: 'rect',
      name: 'Outside stroke',
      parentId: 'visual-root',
      components: {
        transform: { x: 30, y: 116, width: 72, height: 46, rotation: -4 },
        appearance: { opacity: 0.86, visible: true, locked: false, blendMode: 'soft-light' },
        fills: {
          fills: [{
            paint: { type: 'solid', color: { r: 0.2, g: 0.72, b: 0.95, a: 0.9 } },
            opacity: 1,
            visible: true,
          }],
        },
        strokes: {
          strokes: [{
            paint: { type: 'solid', color: { r: 0.95, g: 0.32, b: 0.72, a: 1 } },
            width: 6,
            opacity: 1,
            position: 'outside',
            visible: true,
            blendMode: 'normal',
          }],
        },
        cornerRadius: { cornerRadius: [3, 12, 3, 12] },
      },
    },
    {
      id: 'clipped-child',
      type: 'rect',
      name: 'Clipped at root edge',
      parentId: 'visual-root',
      components: {
        transform: { x: 196, y: 136, width: 92, height: 72, rotation: 9 },
        appearance: { opacity: 0.7, visible: true, locked: false, blendMode: 'color-dodge' },
        fills: {
          fills: [{
            paint: { type: 'solid', color: { r: 0.95, g: 0.62, b: 0.12, a: 1 } },
            opacity: 1,
            visible: true,
          }],
        },
      },
    },
  ],
  rootIds: ['visual-root'],
});

const IMAGE_AUTO_LAYOUT_SNAPSHOT: NativeSceneSnapshotV1 = parseNativeSceneSnapshot({
  schemaVersion: 1,
  nodes: [
    {
      id: 'image-layout-root',
      type: 'frame',
      name: 'Image and materialized auto layout',
      parentId: null,
      components: {
        transform: { x: 0, y: 0, width: 300, height: 200, rotation: 0 },
        appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
        fills: {
          fills: [{
            paint: { type: 'solid', color: { r: 0.06, g: 0.08, b: 0.12, a: 1 } },
            opacity: 1,
            visible: true,
          }],
        },
        cornerRadius: { cornerRadius: 14 },
        children: {
          clipContent: true,
          layout: {
            mode: 'horizontal',
            primaryAxisAlign: 'min',
            crossAxisAlign: 'center',
            paddingTop: 16,
            paddingRight: 16,
            paddingBottom: 16,
            paddingLeft: 16,
            gap: 12,
            itemReverseZIndex: false,
            widthSizing: 'fixed',
            heightSizing: 'fixed',
          },
        },
      },
    },
    {
      id: 'exact-image',
      type: 'image',
      name: 'Exact local PNG',
      parentId: 'image-layout-root',
      components: {
        transform: { x: 16, y: 16, width: 100, height: 168, rotation: 0 },
        appearance: { opacity: 0.92, visible: true, locked: false, blendMode: 'normal' },
        image: { src: 'candidate://bg.png', fit: 'cover' },
        cornerRadius: { cornerRadius: [10, 4, 10, 4] },
        layoutChild: {
          sizingAlongPrimary: 'fixed',
          sizingAlongCross: 'fill',
          isAbsolute: false,
          minWidth: 100,
          maxWidth: 100,
        },
      },
    },
    {
      id: 'nested-auto-layout',
      type: 'frame',
      name: 'Nested materialized vertical layout',
      parentId: 'image-layout-root',
      components: {
        transform: { x: 128, y: 16, width: 156, height: 168, rotation: 3 },
        appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
        fills: {
          fills: [{
            paint: { type: 'solid', color: { r: 0.14, g: 0.18, b: 0.28, a: 1 } },
            opacity: 1,
            visible: true,
          }],
        },
        cornerRadius: { cornerRadius: 10 },
        children: {
          clipContent: true,
          layout: {
            mode: 'vertical',
            primaryAxisAlign: 'space-between',
            crossAxisAlign: 'center',
            paddingTop: 12,
            paddingRight: 10,
            paddingBottom: 12,
            paddingLeft: 10,
            gap: 8,
            itemReverseZIndex: false,
            widthSizing: 'fixed',
            heightSizing: 'fixed',
          },
        },
        layoutChild: {
          sizingAlongPrimary: 'fill',
          sizingAlongCross: 'fill',
          isAbsolute: false,
          primaryGrow: 1,
        },
      },
    },
    {
      id: 'layout-card',
      type: 'rect',
      name: 'Materialized first child',
      parentId: 'nested-auto-layout',
      components: {
        transform: { x: 10, y: 12, width: 136, height: 58, rotation: 4 },
        appearance: { opacity: 0.88, visible: true, locked: false, blendMode: 'screen' },
        fills: {
          fills: [{
            paint: {
              type: 'linear-gradient',
              stops: [
                { position: 0, color: { r: 0.2, g: 0.55, b: 0.95, a: 1 } },
                { position: 1, color: { r: 0.5, g: 0.25, b: 0.9, a: 1 } },
              ],
              angle: 15,
            },
            opacity: 1,
            visible: true,
          }],
        },
        cornerRadius: { cornerRadius: 8 },
        layoutChild: {
          sizingAlongPrimary: 'fixed',
          sizingAlongCross: 'fill',
          isAbsolute: false,
        },
      },
    },
    {
      id: 'layout-orb',
      type: 'ellipse',
      name: 'Materialized nested transform',
      parentId: 'nested-auto-layout',
      components: {
        transform: { x: 32, y: 88, width: 92, height: 60, rotation: -11 },
        appearance: { opacity: 0.8, visible: true, locked: false, blendMode: 'overlay' },
        fills: {
          fills: [{
            paint: { type: 'solid', color: { r: 0.9, g: 0.42, b: 0.2, a: 1 } },
            opacity: 1,
            visible: true,
          }],
        },
        layoutChild: {
          sizingAlongPrimary: 'fixed',
          sizingAlongCross: 'fixed',
          isAbsolute: false,
        },
      },
    },
  ],
  rootIds: ['image-layout-root'],
});

function fixtureNode(
  type: NodeType,
  id: string,
  init?: Parameters<typeof createNode>[1],
) {
  const node = createNode(type, init);
  node.id = id;
  node.name = id;
  return node;
}

function createComponentVariablesSnapshot(): NativeSceneSnapshotV1 {
  const document = createHeadlessDocument();
  try {
    const graph = document.graph;
    const set = fixtureNode('frame', 'card-set', {
      transform: { x: 400, y: 0, width: 200, height: 280 },
      children: {},
      component: { isComponent: true },
      componentSet: { defaultVariantId: 'card-default' },
      componentPropertyDefs: {
        definitions: [{
          id: 'show-accent',
          name: 'Show accent',
          type: 'boolean',
          defaultValue: true,
        }],
      },
    });
    graph.addNode(set, null);

    const defaultVariant = fixtureNode('frame', 'card-default', {
      transform: { x: 0, y: 0, width: 180, height: 120 },
      children: { clipContent: true },
      component: { isComponent: true },
    });
    defaultVariant.name = 'State=Default';
    graph.addNode(defaultVariant, set.id);
    const defaultBody = fixtureNode('rect', 'card-default-body', {
      transform: { x: 0, y: 0, width: 180, height: 120 },
      fills: {
        fills: [{
          referenceId: 'component-fill',
          paint: { type: 'solid', color: { r: 0.16, g: 0.5, b: 0.92, a: 1 } },
          opacity: 1,
          visible: true,
        }],
      },
      cornerRadius: { cornerRadius: [18, 18, 8, 8] },
      componentPropertyRefs: { visible: 'show-accent' },
      valueSources: {
        sources: { 'fill:component-fill:paint': { source: '{brand.primary}' } },
      },
    });
    graph.addNode(defaultBody, defaultVariant.id);

    const alternateVariant = fixtureNode('frame', 'card-alternate', {
      transform: { x: 0, y: 140, width: 180, height: 120 },
      children: { clipContent: true },
      component: { isComponent: true },
    });
    alternateVariant.name = 'State=Alternate';
    graph.addNode(alternateVariant, set.id);
    graph.addNode(fixtureNode('rect', 'card-alternate-body', {
      transform: { x: 0, y: 0, width: 180, height: 120 },
      fills: {
        fills: [{
          paint: { type: 'solid', color: { r: 0.9, g: 0.25, b: 0.3, a: 1 } },
          opacity: 1,
          visible: true,
        }],
      },
      cornerRadius: { cornerRadius: 12 },
    }), alternateVariant.id);

    const instance = fixtureNode('frame', 'card-instance', {
      transform: { x: 0, y: 0, width: 180, height: 120 },
      instance: { mainComponentId: set.id, activeVariantId: defaultVariant.id },
      componentProperties: { values: { 'show-accent': true, 'variant:State': 'Default' } },
      variableModeOverrides: { overrides: { appearance: 'dark' } },
    });
    graph.addNode(instance, null);

    return encodeNativeSceneSnapshot(graph, [instance.id]);
  } finally {
    document.dispose();
  }
}

const COMPONENT_VARIABLES_SNAPSHOT = createComponentVariablesSnapshot();

async function fetchExactBytes(url: string): Promise<readonly number[]> {
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) throw new Error(`Cannot load parity resource (${response.status})`);
  return Array.from(new Uint8Array(await response.arrayBuffer()));
}

let loadedFixtures: Promise<readonly CandidateRendererParityFixture[]> | undefined;

export function loadCandidateRendererParityFixtures(): Promise<readonly CandidateRendererParityFixture[]> {
  loadedFixtures ??= (async () => {
    const [interBytes, imageBytes] = await Promise.all([
      fetchExactBytes(interVariableUrl),
      fetchExactBytes(parityImageUrl),
    ]);
    const resources = createNativeSceneResourceBundle({
      schemaVersion: 1,
      fonts: [
        { id: 'inter-400-normal', family: 'Inter', weight: 400, style: 'normal', bytes: interBytes },
        { id: 'inter-700-normal', family: 'Inter', weight: 700, style: 'normal', bytes: interBytes },
      ],
      images: [],
      variableSets: [],
      variableModes: [],
      variableCollections: [],
      activeVariableModes: [],
    });
    const richText: CandidateRendererParityFixture = Object.freeze({
      id: 'rich-text',
      capabilities: Object.freeze(['text', 'paragraphs', 'marks', 'lists']),
      snapshot: RICH_TEXT_SNAPSHOT,
      resources,
      options: Object.freeze({
        scale: 1,
        width: 320,
        height: 180,
        contentsOnly: true,
        background: Object.freeze({ kind: 'transparent' }),
        maxOutputBytes: 4 * 1024 * 1024,
      }),
      comparison: Object.freeze({ kind: 'pixel-mae', maxMeanAbsoluteError: 0 }),
    });
    const visualSurface: CandidateRendererParityFixture = deepFreeze({
      id: 'visual-surface',
      capabilities: [
        'gradients',
        'stroke-inside',
        'stroke-center',
        'stroke-outside',
        'per-corner-radii',
        'effects',
        'clipping',
        'opacity',
        'blending',
        'nested-transforms',
      ],
      snapshot: VISUAL_SURFACE_SNAPSHOT,
      resources: EMPTY_RESOURCES,
      options: {
        scale: 1,
        width: 256,
        height: 192,
        contentsOnly: true,
        background: { kind: 'transparent' },
        maxOutputBytes: 4 * 1024 * 1024,
      },
      comparison: { kind: 'pixel-mae', maxMeanAbsoluteError: 0.5 },
    });
    const imageResources = createNativeSceneResourceBundle({
      schemaVersion: 1,
      fonts: [],
      images: [{
        id: 'candidate://bg.png',
        mimeType: 'image/png',
        width: 200,
        height: 200,
        bytes: imageBytes,
      }],
      variableSets: [],
      variableModes: [],
      variableCollections: [],
      activeVariableModes: [],
    });
    const imageAutoLayout: CandidateRendererParityFixture = deepFreeze({
      id: 'image-auto-layout',
      capabilities: [
        'images',
        'exact-image-bytes',
        'auto-layout',
        'materialized-layout',
        'nested-transforms',
      ],
      snapshot: IMAGE_AUTO_LAYOUT_SNAPSHOT,
      resources: imageResources,
      options: {
        scale: 1,
        width: 300,
        height: 200,
        contentsOnly: true,
        background: { kind: 'transparent' },
        maxOutputBytes: 4 * 1024 * 1024,
      },
      comparison: { kind: 'pixel-mae', maxMeanAbsoluteError: 0.5 },
    });
    const variableResources = createNativeSceneResourceBundle({
      schemaVersion: 1,
      fonts: [],
      images: [],
      variableSets: [{
        id: 'theme-set',
        name: 'Theme',
        variables: {
          'brand.primary': {
            name: 'Primary',
            type: 'color',
            value: { type: 'color', source: '#287FEB' },
          },
        },
      }],
      variableModes: [{
        id: 'dark',
        name: 'Dark',
        group: 'Theme',
        selectedSets: [{ setId: 'theme-set', status: 'enabled' }],
      }],
      variableCollections: [{
        id: 'appearance',
        name: 'Appearance',
        modeIds: ['dark'],
      }],
      activeVariableModes: [{ collectionId: 'appearance', modeId: 'dark' }],
    });
    const componentVariables: CandidateRendererParityFixture = deepFreeze({
      id: 'component-variables',
      capabilities: [
        'component-sets',
        'variants',
        'components',
        'instances',
        'component-dependency-closure',
        'variables',
        'variable-modes',
        'active-variable-mode',
        'materialized-effective-values',
      ],
      snapshot: COMPONENT_VARIABLES_SNAPSHOT,
      resources: variableResources,
      options: {
        scale: 1,
        width: 180,
        height: 120,
        contentsOnly: true,
        background: { kind: 'transparent' },
        maxOutputBytes: 4 * 1024 * 1024,
      },
      comparison: { kind: 'pixel-mae', maxMeanAbsoluteError: 0.5 },
    });
    return Object.freeze([
      BASIC_RECT,
      richText,
      visualSurface,
      imageAutoLayout,
      componentVariables,
    ]);
  })();
  return loadedFixtures;
}

export const CANDIDATE_RENDERER_FONT_FALLBACK_REJECTION = Object.freeze({
  id: 'font-fallback-rejection',
  capabilities: Object.freeze(['font-fallback-rejection']),
  snapshot: RICH_TEXT_SNAPSHOT,
  resources: EMPTY_RESOURCES,
  options: Object.freeze({
    scale: 1,
    width: 320,
    height: 180,
    contentsOnly: true,
    background: Object.freeze({ kind: 'transparent' }),
    maxOutputBytes: 4 * 1024 * 1024,
  }),
});
