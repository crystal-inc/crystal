import { expect, it } from 'vitest';
import { yXmlFragmentToProsemirrorJSON } from 'y-prosemirror';
import { uniformValue } from '@repo/shared';
import type { TextComponent } from '@repo/engine/nodes';
import type { FigmaTreeNode } from '@/features/figma-import/buildTree';
import {
  buildComponentLibrary,
  convertFigmaTree,
} from '@/features/figma-import/convertNode';
import type { FigmaInstanceOverride } from '@/features/figma-import/parseFigFile';
import { treeNode } from './_fixtures';

const id = (localID: number) => ({ sessionID: 1, localID });
/** The id a layer has in its library, which its instances' changes use. */
const key = (localID: number) => ({ sessionID: 900, localID });
const path = (...keys: number[]) => ({ guidPath: { guids: keys.map(key) } });
const solid = (r: number) => [
  { type: 'SOLID', color: { r, g: 0, b: 0, a: 1 }, visible: true },
];
const at = (x: number, y: number) => ({
  m00: 1,
  m01: 0,
  m02: x,
  m10: 0,
  m11: 1,
  m12: y,
});

const icon = (name: string, localID: number) =>
  treeNode('SYMBOL', name, { guid: id(localID), overrideKey: key(localID) }, [
    treeNode('RECTANGLE', `${name} shape`, {
      guid: id(localID + 1),
      overrideKey: key(localID + 1),
      fillPaints: solid(0),
    }),
  ]);
const star = icon('Star', 10);
const heart = icon('Heart', 20);
const button = treeNode(
  'SYMBOL',
  'Button',
  { guid: id(30), overrideKey: key(30), size: { x: 80, y: 40 } },
  [
    treeNode('TEXT', 'Label', {
      guid: id(31),
      overrideKey: key(31),
      size: { x: 40, y: 16 },
      transform: at(20, 12),
      textData: { characters: 'Button' },
      componentPropRefs: [
        { defID: id(90), componentPropNodeField: 'TEXT_DATA' },
      ],
    }),
    treeNode('INSTANCE', 'Icon', {
      guid: id(32),
      overrideKey: key(32),
      visible: false,
      symbolData: { symbolID: id(10) },
      componentPropRefs: [
        { defID: id(91), componentPropNodeField: 'VISIBLE' },
        { defID: id(92), componentPropNodeField: 'OVERRIDDEN_SYMBOL_ID' },
      ],
    }),
  ],
);

function show(...instances: Partial<FigmaTreeNode['node']>[]) {
  const library = [star, heart, button];
  const { nodes } = convertFigmaTree(
    instances.map((instance, index) =>
      treeNode('INSTANCE', `Use ${index}`, {
        guid: id(100 + index),
        size: { x: 80, y: 40 },
        ...instance,
        symbolData: { symbolID: id(30), ...instance.symbolData },
      }),
    ),
    [],
    new Map(),
    buildComponentLibrary([treeNode('CANVAS', 'Library', {}, library)]),
  );
  return instances.map((_, index) => {
    const root = nodes.find(({ name }) => name === `Use ${index}`)!;
    const inside = new Set([root.id]);
    const layers: typeof nodes = [];
    for (let grew = true; grew;) {
      grew = false;
      for (const node of nodes)
        if (node.parentId && inside.has(node.parentId) && !inside.has(node.id))
          grew = Boolean(inside.add(node.id)) && Boolean(layers.push(node));
    }
    return (name: string) => layers.find((layer) => layer.name === name)!;
  });
}
const words = ({ components }: { components: { text?: TextComponent } }) =>
  JSON.stringify(yXmlFragmentToProsemirrorJSON(components.text!.doc)).match(
    /"text":"([^"]*)"/,
  )?.[1];
const red = (node: { components: { fills?: unknown } }) =>
  JSON.stringify(node.components.fills).match(/"r":([\d.]+)/)?.[1];

it('shows each instance with the values of its own properties', () => {
  const [plain, save] = show(
    {},
    {
      componentPropAssignments: [
        { defID: id(90), value: { textValue: { characters: 'Save' } } },
        { defID: id(91), value: { boolValue: true } },
        { defID: id(92), value: { guidValue: id(20) } },
      ],
    },
  );
  expect(words(plain!('Label'))).toBe('Button');
  expect(plain!('Icon').components.appearance.visible).toBe(false);
  expect(plain!('Star shape')).toBeDefined();
  expect(words(save!('Label'))).toBe('Save');
  expect(save!('Icon').components.appearance.visible).toBe(true);
  expect(save!('Heart shape')).toBeDefined();
  expect(save!('Star shape')).toBeUndefined();
});

it('changes a layer by the id it has in its library, however deep it is', () => {
  const [changed, plain] = show(
    {
      symbolData: {
        symbolOverrides: [
          // On the component itself: the instance already carries it.
          { ...path(30), fillPaints: solid(1) },
          { ...path(31), textData: { characters: 'Go' }, fillPaints: solid(1) },
          { ...path(32), visible: true },
          { ...path(32, 11), fillPaints: solid(1) },
        ],
      },
    },
    {},
  );
  expect([words(changed!('Label')), red(changed!('Label'))]).toEqual([
    'Go',
    '1',
  ]);
  expect(changed!('Icon').components.appearance.visible).toBe(true);
  expect(red(changed!('Star shape'))).toBe('1');
  // The component itself is untouched.
  expect([words(plain!('Label')), red(plain!('Star shape'))]).toEqual([
    'Button',
    '0',
  ]);
});

it('lets the outer instance have the last word', () => {
  const twice = treeNode('SYMBOL', 'Card', { guid: id(40) }, [
    treeNode('INSTANCE', 'Action', {
      guid: id(41),
      overrideKey: key(41),
      symbolData: {
        symbolID: id(30),
        symbolOverrides: [
          { ...path(31), textData: { characters: 'In the card' } },
        ],
      },
    }),
  ]);
  const placed = (symbolOverrides: FigmaInstanceOverride[]) => {
    const { nodes } = convertFigmaTree(
      [
        treeNode('INSTANCE', 'Use', {
          symbolData: { symbolID: id(40), symbolOverrides },
        }),
      ],
      [],
      new Map(),
      buildComponentLibrary([
        treeNode('CANVAS', 'Library', {}, [star, button, twice]),
      ]),
    );
    return words(nodes.find(({ name }) => name === 'Label')!);
  };
  expect(placed([])).toBe('In the card');
  expect(placed([{ ...path(41, 31), textData: { characters: 'Here' } }])).toBe(
    'Here',
  );
});

it("keeps Figma's own layout of a resized instance instead of working it out", () => {
  const wide = { size: { x: 160, y: 40 } };
  const [laidOut, pinned] = show(
    {
      ...wide,
      derivedSymbolData: [
        { ...path(31), size: { x: 40, y: 16 }, transform: at(60, 12) },
      ],
    },
    wide,
  );
  expect(laidOut!('Label').components.transform).toMatchObject({
    x: 60,
    width: 40,
  });
  expect(pinned!('Label').components.transform).toMatchObject({
    x: 20,
    width: 40,
  });
});

/** Makes a layer the slot `property` fills. */
const slotOf = (property: ReturnType<typeof id>) => ({
  parameterConsumptionMap: {
    entries: [
      {
        variableField: 'SLOT_CONTENT_ID',
        variableData: { value: { propRefValue: { defId: property } } },
      },
    ],
  },
});

/** What `Use` shows of `component`, found among `library`. */
function placed(
  component: number,
  library: readonly FigmaTreeNode[],
  node: Partial<FigmaTreeNode['node']> = {},
) {
  const { nodes } = convertFigmaTree(
    [
      treeNode('INSTANCE', 'Use', {
        ...node,
        symbolData: { symbolID: id(component), ...node.symbolData },
      }),
    ],
    [],
    new Map(),
    buildComponentLibrary([
      treeNode('CANVAS', 'Library', { internalOnly: true }, [...library]),
    ]),
  );
  return (name: string) =>
    nodes.find((candidate) => candidate.name === name)?.components;
}

it('gives a swapped layer the frame of its new component, but for what was changed on it', () => {
  const look = { fillPaints: solid(0), cornerRadius: 4 };
  const primary = treeNode('SYMBOL', 'Primary', { guid: id(50), ...look }, [
    treeNode('RECTANGLE', 'Old', { guid: id(51) }),
  ]);
  const secondary = treeNode(
    'SYMBOL',
    'Secondary',
    { guid: id(60), fillPaints: solid(1), cornerRadius: 20 },
    [treeNode('RECTANGLE', 'New', { guid: id(61) })],
  );
  const card = (own: object) =>
    treeNode('SYMBOL', 'Card', { guid: id(70) }, [
      treeNode('INSTANCE', 'Action', {
        guid: id(71),
        overrideKey: key(71),
        size: { x: 30, y: 10 },
        symbolData: { symbolID: id(50) },
        ...look,
        ...own,
      }),
    ]);
  const swapped = (own: object, change: object, library = [secondary]) =>
    placed(70, [primary, card(own), ...library], {
      symbolData: {
        symbolOverrides: [
          { ...path(71), overriddenSymbolID: id(60), ...change },
        ],
      },
    });
  const action = (of: ReturnType<typeof placed>) => {
    const { cornerRadius, fills } = of('Action')!;
    return [red({ components: { fills } }), cornerRadius!.cornerRadius];
  };

  const plain = swapped({}, {});
  expect([plain('Old'), plain('New')]).toEqual([undefined, expect.anything()]);
  expect(action(plain)).toEqual(['1', uniformValue(20)]);
  expect(plain('Action')!.transform).toMatchObject({ width: 30, height: 10 });
  expect(action(swapped({ cornerRadius: 7 }, {}))).toEqual([
    '1',
    uniformValue(7),
  ]);
  expect(action(swapped({}, { fillPaints: solid(0.5) }))).toEqual([
    '0.5',
    uniformValue(20),
  ]);
  // A component the file does not have leaves the one it had.
  const missing = swapped({}, {}, []);
  expect(missing('Old')).toBeDefined();
  expect(action(missing)).toEqual(['0', uniformValue(4)]);
});

it('reads property values where newer files keep them', () => {
  const assign = (localID: number, value: object) => ({
    defID: id(localID),
    value: {},
    varValue: { value },
  });
  const shown = placed(30, [star, heart, button], {
    componentPropAssignments: [
      assign(90, { textDataValue: { characters: 'Delete' } }),
      assign(91, { boolValue: true }),
      assign(92, { symbolIdValue: { guid: id(20) } }),
    ],
  });
  expect(words({ components: shown('Label')! })).toBe('Delete');
  expect(shown('Icon')!.appearance.visible).toBe(true);
  expect(shown('Heart shape')).toBeDefined();
});

it('shows what was put in a slot in place of what the component has there', () => {
  const menu = treeNode('SYMBOL', 'Menu', { guid: id(80) }, [
    treeNode(
      'FRAME',
      'Slot',
      {
        guid: id(81),
        ...slotOf(id(93)),
      },
      [treeNode('RECTANGLE', 'Default', { guid: id(82) })],
    ),
  ]);
  const content = treeNode(
    'FRAME',
    'Content',
    { guid: id(83), isSlotContent: true },
    [treeNode('RECTANGLE', 'Mine', { guid: id(84) })],
  );
  const filled = placed(80, [menu, content], {
    componentPropAssignments: [
      {
        defID: id(93),
        varValue: {
          dataType: 'SLOT_CONTENT_ID',
          value: { slotContentIdValue: { guid: id(83) } },
        },
      },
    ],
  });
  expect([filled('Default'), filled('Mine')]).toEqual([
    undefined,
    expect.anything(),
  ]);
  expect(placed(80, [menu, content])('Default')).toBeDefined();
});

it('puts slot content in once, whatever slots of the same component it holds itself', () => {
  // Each content holds two slots showing the next one: read all the way, 2^12 layers.
  const contents = Array.from({ length: 12 }, (_, level) =>
    treeNode(
      'FRAME',
      `Content ${level}`,
      { guid: id(200 + level), isSlotContent: true },
      ['left', 'right'].map((side, i) =>
        treeNode('FRAME', side, {
          guid: id(300 + level * 2 + i),
          ...slotOf(id(400 + level)),
        }),
      ),
    ),
  );
  const nested = treeNode('SYMBOL', 'Nested', { guid: id(199) }, contents);
  const { nodes } = convertFigmaTree(
    [
      treeNode('INSTANCE', 'Use', {
        symbolData: { symbolID: id(199) },
        componentPropAssignments: contents.slice(1).map((_, level) => ({
          defID: id(400 + level),
          varValue: {
            dataType: 'SLOT_CONTENT_ID',
            value: { slotContentIdValue: { guid: id(201 + level) } },
          },
        })),
      }),
    ],
    [],
    new Map(),
    buildComponentLibrary([
      treeNode('CANVAS', 'Library', { internalOnly: true }, [nested]),
    ]),
  );
  expect(nodes.length).toBeLessThan(100);
});

it('scales type, corners and lines with an instance, through the ones inside it', () => {
  const tag = treeNode('SYMBOL', 'Tag', { guid: id(110) }, [
    treeNode('RECTANGLE', 'Dot', {
      guid: id(111),
      overrideKey: key(111),
      cornerRadius: 4,
      strokePaints: solid(1),
      strokeWeight: 2,
    }),
  ]);
  const row = treeNode('SYMBOL', 'Row', { guid: id(120) }, [
    treeNode('TEXT', 'Name', {
      guid: id(121),
      overrideKey: key(121),
      fontSize: 14,
      textData: { characters: 'Name' },
    }),
    treeNode('INSTANCE', 'Tag use', {
      guid: id(122),
      overrideKey: key(122),
      symbolData: { symbolID: id(110) },
    }),
  ]);
  const shown = placed(120, [tag, row], {
    size: { x: 200, y: 200 },
    symbolData: {
      uniformScaleFactor: 2,
      // Written as if nothing was scaled.
      symbolOverrides: [{ ...path(121), fontSize: 10 }],
    },
    derivedSymbolData: [
      { ...path(121), size: { x: 80, y: 40 } },
      { ...path(122), size: { x: 200, y: 200 } },
      { ...path(122, 111), size: { x: 50, y: 50 } },
    ],
  });
  expect(JSON.stringify(shown('Name')!.text)).toContain('20');
  const dot = shown('Dot')!;
  expect(dot.transform).toMatchObject({ width: 50, height: 50 });
  expect(dot.cornerRadius!.cornerRadius).toEqual(uniformValue(8));
  expect(dot.strokes!.strokes[0]!.weight).toEqual(uniformValue(4));
});

it('lays a resized instance out by the constraints of its layers where the file does not', () => {
  const mark = (
    localID: number,
    horizontalConstraint: string,
    children: FigmaTreeNode[] = [],
  ) =>
    treeNode(
      children.length > 0 ? 'FRAME' : 'RECTANGLE',
      horizontalConstraint,
      {
        guid: id(localID),
        size: { x: 10, y: 10 },
        transform: at(80, 0),
        horizontalConstraint,
      },
      children,
    );
  const boxes = (stackMode: string) => {
    const shown = placed(
      130,
      [
        treeNode(
          'SYMBOL',
          'Header',
          { guid: id(130), size: { x: 100, y: 40 }, stackMode },
          [
            mark(131, 'MIN'),
            mark(132, 'MAX'),
            mark(133, 'CENTER'),
            mark(134, 'STRETCH', [
              treeNode('RECTANGLE', 'Inside', {
                guid: id(135),
                size: { x: 4, y: 4 },
                transform: at(6, 0),
                horizontalConstraint: 'MAX',
              }),
            ]),
            mark(136, 'SCALE'),
          ],
        ),
      ],
      { size: { x: 200, y: 40 } },
    );
    return ['MIN', 'MAX', 'CENTER', 'STRETCH', 'Inside', 'SCALE'].map(
      (name) => {
        const { x, width } = shown(name)!.transform;
        return [x, width];
      },
    );
  };
  expect(boxes('NONE')).toEqual([
    [80, 10],
    [180, 10],
    [130, 10],
    [80, 110],
    [106, 4],
    [160, 20],
  ]);
  // Auto layout places its layers by itself.
  expect(boxes('HORIZONTAL')).toEqual([
    [80, 10],
    [80, 10],
    [80, 10],
    [80, 10],
    [6, 4],
    [80, 10],
  ]);
});
