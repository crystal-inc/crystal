import { describe, expect, it } from 'vitest';
import { buildTree } from '@/features/figma-import/buildTree';
import {
  buildComponentLibrary,
  convertFigmaTree,
} from '@/features/figma-import/convertNode';
import { decodeVectorCommands } from '@/features/figma-import/decodeVectorCommands';
import { encodeVectorCommands } from '@/features/figma-import/link/encodeVectorCommands';
import type {
  ApiFile,
  ApiNode,
} from '@/features/figma-import/link/figmaApiTypes';
import { figmaFileToParsedFig } from '@/features/figma-import/link/figmaFileToParsedFig';
import { gradientTransform } from '@/features/figma-import/link/gradientTransform';

// The shapes follow Figma's published types (`@figma/rest-api-spec`); defaults are left out, as there.
const at = (x: number, y: number) =>
  [
    [1, 0, x],
    [0, 1, y],
  ] as const;
let ids = 0;
const layer = (type: string, more: Partial<ApiNode> = {}): ApiNode => ({
  id: `1:${++ids}`,
  type,
  name: type,
  relativeTransform: at(0, 0),
  size: { x: 100, y: 50 },
  fills: [],
  ...more,
});
const fileOf = (children: ApiNode[], more: Partial<ApiFile> = {}): ApiFile => ({
  document: {
    id: '0:0',
    type: 'DOCUMENT',
    name: 'Document',
    children: [{ id: '0:1', type: 'CANVAS', name: 'Home', children }],
  },
  ...more,
});

function convert(
  file: ApiFile,
  {
    nodeId = null as string | null,
    images = new Map<string, Uint8Array>(),
  } = {},
) {
  const parsed = figmaFileToParsedFig({ file, images, nodeId });
  const pages = buildTree(parsed.nodeChanges).children;
  const warnings: string[] = [];
  const nodes = pages.flatMap(
    (page) =>
      convertFigmaTree(
        page.children,
        parsed.blobs,
        parsed.zipImages,
        buildComponentLibrary(pages),
        (feature) => warnings.push(feature),
      ).nodes,
  );
  return {
    pages: pages.map(({ node }) => node.name),
    nodes,
    warnings,
    named: (name: string) => nodes.find((node) => node.name === name)!,
  };
}

describe('layers', () => {
  it('keeps the order, the places, auto layout and constraints of a frame', () => {
    const { named, nodes, warnings } = convert(
      fileOf([
        layer('FRAME', {
          name: 'Card',
          relativeTransform: at(300, 40),
          clipsContent: true,
          layoutMode: 'VERTICAL',
          itemSpacing: 12,
          paddingLeft: 8,
          counterAxisSizingMode: 'FIXED',
          rectangleCornerRadii: [1, 2, 3, 4],
          children: [
            layer('RECTANGLE', { name: 'First', layoutAlign: 'STRETCH' }),
            layer('RECTANGLE', { name: 'Second' }),
          ],
        }),
        layer('FRAME', {
          name: 'Open',
          clipsContent: false,
          children: [
            layer('RECTANGLE', {
              name: 'Pinned',
              constraints: { horizontal: 'LEFT_RIGHT', vertical: 'BOTTOM' },
            }),
          ],
        }),
      ]),
    );
    const card = named('Card').components;
    expect(card.transform).toMatchObject({ x: 300, y: 40, width: 100 });
    expect(card.children).toMatchObject({
      clipContent: true,
      flexLayout: {
        direction: 'vertical',
        distribution: { gap: 12 },
        padding: { left: 8, top: 0 },
        sizing: { horizontal: 'fixed', vertical: 'hug' },
      },
    });
    expect(card.cornerRadius?.cornerRadius).toMatchObject({
      values: { topLeft: 1, topRight: 2, bottomRight: 3, bottomLeft: 4 },
    });
    expect(
      nodes
        .filter(({ parentId }) => parentId === named('Card').id)
        .map(({ name }) => name),
    ).toEqual(['First', 'Second']);
    expect(named('First').components.layoutChild?.sizing.horizontal).toBe(
      'fill',
    );
    expect(named('Open').components.children?.clipContent).toBe(false);
    expect(named('Pinned').components.constraints).toEqual({
      horizontal: 'stretch',
      vertical: 'max',
    });
    expect(warnings).toEqual([]);
  });

  it.each([
    ['its group', at(10, 5)],
    ['the frame around it', at(60, 25)],
  ])(
    'places a group child given against %s where it stands on the page',
    (_against, relativeTransform) => {
      const { named } = convert(
        fileOf([
          layer('FRAME', {
            relativeTransform: at(1000, 0),
            children: [
              layer('GROUP', {
                relativeTransform: at(50, 20),
                children: [
                  layer('RECTANGLE', {
                    name: 'Child',
                    relativeTransform,
                    absoluteBoundingBox: {
                      x: 1060,
                      y: 25,
                      width: 100,
                      height: 50,
                    },
                  }),
                ],
              }),
            ],
          }),
        ]),
      );
      expect(named('Child').components.transform).toMatchObject({
        x: 10,
        y: 5,
      });
    },
  );

  it('draws vectors, boolean results and stars from their outlines', () => {
    const fillGeometry = [
      { path: 'M0 0L10 0C10 5 5 10 0 10Z', windingRule: 'EVENODD' },
    ];
    const { named, nodes } = convert(
      fileOf([
        layer('VECTOR', { name: 'Icon', fillGeometry }),
        layer('BOOLEAN_OPERATION', {
          name: 'Union',
          fillGeometry,
          children: [layer('RECTANGLE', { name: 'Operand' })],
        }),
        layer('STAR', { name: 'Star', fillGeometry }),
        layer('TEXT_PATH', { name: 'Curved', fillGeometry }),
      ]),
    );
    for (const name of ['Icon', 'Union', 'Star', 'Curved']) {
      expect(named(name).type).toBe('path');
      expect(named(name).components.path).toMatchObject({
        fillRule: 'evenodd',
        subPaths: [
          { closed: true, vertices: [{ x: 0 }, { x: 10 }, { y: 10 }] },
        ],
      });
    }
    expect(nodes.some(({ name }) => name === 'Operand')).toBe(false);
  });

  it('keeps the fill each region of a vector has', () => {
    const solid = (r: number) => [
      { type: 'SOLID', color: { r, g: 0, b: 0, a: 1 } },
    ];
    const region = (overrideID?: number) => ({
      path: 'M0 0L10 0L10 10Z',
      windingRule: 'NONZERO',
      ...(overrideID === undefined ? {} : { overrideID }),
    });
    const { nodes, named } = convert(
      fileOf([
        layer('VECTOR', {
          name: 'Logo',
          relativeTransform: at(30, 40),
          opacity: 0.5,
          fills: solid(0),
          fillGeometry: [region(), region(1), region(1), region(2)],
          fillOverrideTable: { 1: { fills: solid(1) }, 2: null },
          strokes: solid(0.5),
          strokeWeight: 2,
          strokeGeometry: [region()],
        }),
        layer('VECTOR', {
          name: 'Plain',
          fillGeometry: [region(), region(3)],
          fillOverrideTable: { 3: null },
        }),
      ]),
    );
    expect(named('Plain').type).toBe('path');
    const own = nodes.filter(({ name }) => name === 'Logo');
    const logo = own.find(({ type }) => type === 'frame');
    const parts = own.filter((node) => node !== logo);
    expect(logo!.components).toMatchObject({
      transform: { x: 30, y: 40, width: 100, height: 50 },
      appearance: { opacity: 0.5 },
      children: { clipContent: false },
    });
    expect(
      parts.map(({ type, components }) => [
        type,
        components.path!.subPaths.length,
        components.fills!.fills.length,
        components.transform.x,
      ]),
    ).toEqual([
      ['path', 1, 1, 0],
      ['path', 2, 1, 0],
      ['path', 1, 1, 0],
      ['path', 1, 1, 0],
    ]);
  });

  it('names what it does not read, also what Figma adds later', () => {
    const { warnings } = figmaFileToParsedFig({
      images: new Map(),
      nodeId: null,
      file: fileOf([
        layer('RECTANGLE', {
          name: 'Card',
          fills: [{ type: 'SOLID', boundVariables: { color: {} } }],
          strokeJoin: 'ROUND',
          newThing: { on: true },
          // What changes nothing is not worth a word.
          interactions: [],
          scrollBehavior: 'SCROLLS',
          absoluteRenderBounds: { x: 1 },
        } as object),
        layer('NEW_FRAME', { children: [layer('RECTANGLE')] }),
      ]),
    });
    expect(warnings!.map(({ feature }) => feature)).toEqual([
      'Figma stroke join',
      'Figma new thing',
      'Layer type',
    ]);
  });

  it('keeps the layers of an auto layout it does not know where they stand', () => {
    const { nodes, named, warnings } = convert(
      fileOf([
        layer('FRAME', {
          name: 'Spiral',
          layoutMode: 'SPIRAL',
          children: [layer('RECTANGLE', { relativeTransform: at(10, 5) })],
        }),
      ]),
    );
    expect(nodes).toHaveLength(2);
    expect(named('Spiral').components.children!.flexLayout).toBeNull();
    expect(named('RECTANGLE').components.transform).toMatchObject({
      x: 10,
      y: 5,
    });
    expect(warnings).toEqual(['Auto Layout']);
  });

  it('gives a line its arrowheads and a mask its warning', () => {
    const { named, warnings } = convert(
      fileOf([
        layer('LINE', {
          name: 'Arrow',
          size: { x: 80, y: 0 },
          strokes: [{ type: 'SOLID', color: { r: 0, g: 0, b: 0, a: 1 } }],
          strokeCap: 'TRIANGLE_ARROW',
        }),
        layer('RECTANGLE', { isMask: true }),
      ]),
    );
    expect(named('Arrow').type).toBe('arrow');
    expect(warnings).toEqual(['Mask']);
  });
});

describe('paints and effects', () => {
  it('reads colours, strokes, shadows and blurs', () => {
    const { named } = convert(
      fileOf([
        layer('RECTANGLE', {
          name: 'Box',
          fills: [
            { type: 'SOLID', opacity: 0.5, color: { r: 1, g: 0, b: 0, a: 1 } },
          ],
          strokes: [{ type: 'SOLID', color: { r: 0, g: 0, b: 1, a: 1 } }],
          individualStrokeWeights: { top: 1, right: 2, bottom: 3, left: 4 },
          strokeAlign: 'INSIDE',
          strokeDashes: [4, 2],
          effects: [
            { type: 'LAYER_BLUR', visible: true, radius: 6 },
            {
              type: 'DROP_SHADOW',
              radius: 4,
              offset: { x: 0, y: 2 },
              color: { r: 0, g: 0, b: 0, a: 0.2 },
            },
          ],
        }),
      ]),
    );
    const { fills, strokes, effects } = named('Box').components;
    expect(fills?.fills).toMatchObject([
      { opacity: 0.5, paint: { type: 'solid', color: { r: 1 } } },
    ]);
    expect(strokes?.strokes).toMatchObject([
      {
        position: 'inside',
        dashPattern: [4, 2],
        weight: { values: { top: 1, right: 2, bottom: 3, left: 4 } },
      },
    ]);
    expect(effects?.effects).toMatchObject([
      { type: 'blur', radius: 6 },
      { type: 'dropShadow', offset: { x: 0, y: 2 } },
    ]);
  });

  it('turns gradient handles into the matrix a .fig file holds', () => {
    // Figma's own default, top to bottom.
    const linear = gradientTransform('GRADIENT_LINEAR', [
      { x: 0.5, y: 0 },
      { x: 0.5, y: 1 },
      { x: 0, y: 0 },
    ])!;
    for (const [field, value] of Object.entries({
      m00: 0,
      m01: 1,
      m02: 0,
      m10: -1,
      m11: 0,
      m12: 1,
    }))
      expect(linear[field as keyof typeof linear]).toBeCloseTo(value);

    const { named } = convert(
      fileOf([
        layer('RECTANGLE', {
          name: 'Glow',
          fills: [
            {
              type: 'GRADIENT_RADIAL',
              gradientHandlePositions: [
                { x: 0.25, y: 0.5 },
                { x: 0.25, y: 0.9 },
                { x: 0.05, y: 0.5 },
              ],
              gradientStops: [
                { position: 0, color: { r: 1, g: 1, b: 1, a: 1 } },
                { position: 1, color: { r: 0, g: 0, b: 0, a: 1 } },
              ],
            },
          ],
        }),
      ]),
    );
    const [fill] = named('Glow').components.fills!.fills;
    const paint = fill!.paint as {
      type: string;
      center: { x: number; y: number };
      radius: { x: number; y: number };
    };
    expect(paint.type).toBe('radial-gradient');
    expect(paint.center.x).toBeCloseTo(0.25);
    expect(paint.center.y).toBeCloseTo(0.5);
    expect(paint.radius.x).toBeCloseTo(0.4);
    expect(paint.radius.y).toBeCloseTo(0.2);
  });

  it('brings pictures by their reference and says which are missing', () => {
    const picture = new Uint8Array([137, 80, 78, 71, 1]);
    const fill = (imageRef: string, scaleMode: string) => [
      { type: 'IMAGE', imageRef, scaleMode },
    ];
    const { named, warnings } = convert(
      fileOf([
        layer('RECTANGLE', { name: 'Photo', fills: fill('abc1', 'FIT') }),
        layer('RECTANGLE', {
          name: 'Cropped',
          fills: [
            {
              type: 'IMAGE',
              imageRef: 'abc1',
              scaleMode: 'STRETCH',
              imageTransform: [
                [0.5, 0, 0.25],
                [0, 0.5, 0],
              ],
            },
          ],
        }),
        layer('RECTANGLE', { name: 'Lost', fills: fill('gone', 'FILL') }),
      ]),
      { images: new Map([['abc1', picture]]) },
    );
    expect(named('Photo').components.image).toMatchObject({ fit: 'contain' });
    expect(named('Photo').components.image!.src).toMatch(/^data:/);
    expect(named('Cropped').components.image).toMatchObject({
      fit: 'crop',
      cropTransform: [0.5, 0, 0.25, 0, 0.5, 0],
    });
    expect(warnings).toEqual(['Image']);
  });
});

describe('text', () => {
  const marksOf = (node: ReturnType<typeof convert>['nodes'][number]) =>
    JSON.stringify(node.components.text!.doc.toJSON());

  it('keeps the runs, the font and a set line height', () => {
    const { nodeChanges } = figmaFileToParsedFig({
      images: new Map(),
      nodeId: null,
      file: fileOf([
        layer('TEXT', {
          characters: 'Big small',
          style: {
            fontFamily: 'Inter',
            fontStyle: 'Bold',
            fontWeight: 700,
            fontSize: 20,
            letterSpacing: 1,
            lineHeightPx: 30,
            lineHeightPercentFontSize: 150,
            lineHeightUnit: 'FONT_SIZE_%',
            textAutoResize: 'HEIGHT',
          },
          // Zeros at the end are left out.
          characterStyleOverrides: [7, 7, 7],
          styleOverrideTable: {
            7: {
              fontWeight: 400,
              italic: true,
              fills: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 } }],
            },
          },
        }),
      ]),
    });
    const text = nodeChanges.at(-1)!;
    expect(text).toMatchObject({
      fontName: { family: 'Inter', style: 'Bold' },
      lineHeight: { value: 150, units: 'PERCENT' },
      letterSpacing: { value: 1, units: 'PIXELS' },
      textAutoResize: 'HEIGHT',
      textData: {
        characterStyleIDs: [7, 7, 7, 0, 0, 0, 0, 0, 0],
        styleOverrideTable: [
          {
            styleID: 7,
            fontName: { family: 'Inter', style: '400 Italic' },
            fillPaints: [{ type: 'SOLID' }],
          },
        ],
      },
    });
  });

  it('leaves an automatic line height automatic and keeps lists', () => {
    const { named, warnings } = convert(
      fileOf([
        layer('TEXT', {
          name: 'List',
          characters: 'One\nTwo\nAfter',
          style: {
            fontFamily: 'Inter',
            fontSize: 16,
            lineHeightPx: 19.36,
            lineHeightPercent: 100,
            lineHeightUnit: 'INTRINSIC_%',
          },
          characterStyleOverrides: [],
          styleOverrideTable: {},
          lineTypes: ['UNORDERED', 'UNORDERED', 'NONE'],
          lineIndentations: [1, 2, 0],
        }),
      ]),
    );
    const doc = marksOf(named('List'));
    expect(doc).toMatch(/bullet/i);
    expect(doc).not.toContain('19.36');
    expect(warnings).toEqual([]);
  });
});

describe('components', () => {
  it('keeps sets, properties and the content an instance shows', () => {
    const label = 'Label#9:1';
    const { nodes, named, warnings } = convert(
      fileOf(
        [
          layer('COMPONENT_SET', {
            id: '5:1',
            name: 'Button',
            componentPropertyDefinitions: {
              [label]: { type: 'TEXT', defaultValue: 'Buy' },
              Size: { type: 'VARIANT', defaultValue: 'L' },
            },
            children: [
              layer('COMPONENT', { id: '5:2', name: 'Size=L' }),
              layer('COMPONENT', { id: '5:3', name: 'Size=S' }),
            ],
          }),
          layer('INSTANCE', {
            id: '6:1',
            name: 'Used',
            componentId: '5:2',
            componentProperties: {
              [label]: { type: 'TEXT', value: 'Order' },
              Size: { type: 'VARIANT', value: 'L' },
            },
            children: [
              layer('TEXT', {
                id: 'I6:1;5:9',
                name: 'Shown',
                characters: 'Order',
                componentPropertyReferences: { characters: label },
              }),
            ],
          }),
        ],
        { components: { '5:2': { key: 'k' } } },
      ),
    );
    const set = named('Button').components;
    expect(set.componentSet?.variantAxes).toHaveLength(1);
    expect(set.componentPropertyDefs?.definitions).toEqual([
      { id: 'cpd:9:1', name: 'Label', type: 'text', defaultValue: 'Buy' },
    ]);
    // It came in as plain layers, which have no properties to follow.
    expect(named('Used').components.componentProperties).toBeUndefined();
    expect(named('Shown').components.componentPropertyRefs).toBeUndefined();
    expect(named('Shown').parentId).toBe(named('Used').id);
    expect(nodes).toHaveLength(5);
    expect(warnings).toEqual([]);
  });
});

it('gives a component none of the properties of the instances in it', () => {
  const label = 'Label#9:1';
  const button = (id: string, characters: string) =>
    layer('INSTANCE', {
      id,
      name: `${characters} button`,
      componentId: '5:2',
      children: [
        layer('TEXT', {
          id: `I${id};5:9`,
          name: characters,
          characters,
          componentPropertyReferences: { characters: label },
        }),
      ],
    });
  const { named } = convert(
    fileOf([
      layer('COMPONENT', {
        id: '7:1',
        name: 'Card',
        children: [button('7:2', 'Buy'), button('7:3', 'Cancel')],
      }),
    ]),
  );
  expect(named('Card').components.componentPropertyDefs).toBeUndefined();
  for (const name of ['Buy', 'Cancel'])
    expect(named(name).components.componentPropertyRefs).toBeUndefined();
});

describe('a link to a part', () => {
  const inner = layer('RECTANGLE', {
    id: '8:3',
    name: 'Inner',
    relativeTransform: at(5, 6),
  });
  const file: ApiFile = {
    document: {
      id: '0:0',
      type: 'DOCUMENT',
      name: 'Document',
      children: [
        { id: '0:1', type: 'CANVAS', name: 'Cover', children: [] },
        {
          id: '0:2',
          type: 'CANVAS',
          name: 'Work',
          children: [
            layer('FRAME', {
              id: '8:1',
              name: 'Outer',
              relativeTransform: at(100, 200),
              children: [inner],
            }),
          ],
        },
      ],
    },
  };

  it('brings one layer, where it stands on its page', () => {
    const { pages, nodes } = convert(file, { nodeId: '8:3' });
    expect(pages).toEqual(['Work']);
    expect(nodes.map(({ name }) => name)).toEqual(['Inner']);
    expect(nodes[0]!.components.transform).toMatchObject({ x: 105, y: 206 });
  });

  it('keeps an empty instance whose component is somewhere else', () => {
    const line = layer('INSTANCE', {
      id: '6:1',
      name: 'Line',
      componentId: '5:2',
      size: { x: 320, y: 1 },
      fills: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 } }],
    });
    const { nodes, warnings } = convert(
      fileOf([layer('COMPONENT', { id: '5:2', name: 'Divider' }), line]),
      { nodeId: '6:1' },
    );
    expect(nodes.map(({ name }) => name)).toEqual(['Line']);
    expect(nodes[0]!.components.transform).toMatchObject({ width: 320 });
    expect(nodes[0]!.components.fills!.fills).toHaveLength(1);
    expect(warnings).toEqual([]);
  });

  it('brings one page', () => {
    const { pages, nodes } = convert(file, { nodeId: '0:2' });
    expect(pages).toEqual(['Work']);
    expect(nodes).toHaveLength(2);
  });

  it('refuses a layer that is gone', () => {
    expect(() => convert(file, { nodeId: '9:9' })).toThrow('No layer 9:9');
  });
});

describe('outlines', () => {
  it('reads numbers however Figma writes them', () => {
    const decode = (path: string) =>
      decodeVectorCommands(encodeVectorCommands(path));
    expect(decode('M1.5-2L-3 .5 4,5Z')).toMatchObject([
      {
        closed: true,
        vertices: [
          { x: 1.5, y: -2 },
          { x: -3, y: 0.5 },
          { x: 4, y: 5 },
        ],
      },
    ]);
    expect(decode('M 0 0 L 1e2 0 M 5 5 L 6 6')).toHaveLength(2);
    expect(decode('M0 0L1 1A5 5 0 0 1 9 9')).toMatchObject([
      { vertices: [{ x: 0 }, { x: 1 }] },
    ]);
    expect(decode('M0 0L1 1Z 7 8')).toHaveLength(1);
  });
});
