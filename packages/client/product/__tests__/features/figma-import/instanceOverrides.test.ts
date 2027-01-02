import { describe, expect, it } from 'vitest';
import { yXmlFragmentToProsemirrorJSON } from 'y-prosemirror';
import { readPlainText, type BaseNode } from '@repo/engine/nodes';
import { resolveInstanceTree } from '@repo/engine/scene';
import {
  encodeRenderableNativeSceneSnapshot,
  validateInstanceOverride,
} from '@repo/engine/serialization';
import { finalizeSourceImport } from '@repo/workspace/operations';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { FigmaTreeNode } from '@/features/figma-import/buildTree';
import { buildComponentLibrary } from '@/features/figma-import/convertNode';
import { convertFigmaTreeToSourceIR } from '@/features/figma-import/convertToSourceIR';
import type {
  FigmaGUID,
  FigmaInstanceOverride,
  FigmaNodeChange,
} from '@/features/figma-import/parseFigFile';
import { network, treeNode } from './_fixtures';

const g = (localID: number): FigmaGUID => ({ sessionID: 0, localID });
const at = (x: number, y: number) => ({
  m00: 1,
  m01: 0,
  m02: x,
  m10: 0,
  m11: 1,
  m12: y,
});
const solid = (r: number, green = 0, b = 0) => [
  { type: 'SOLID', color: { r, g: green, b, a: 1 }, opacity: 1, visible: true },
];
const RED = solid(1);
const BLUE = solid(0, 0, 1);

/** A square contour, as the file stores one. */
const SQUARE = (() => {
  const view = new DataView(new ArrayBuffer(4 * 9 + 1));
  [0, 0, 10, 0, 10, 10, 0, 10].forEach((value, index) => {
    const at = Math.floor(index / 2) * 9;
    if (index % 2 === 0) view.setUint8(at, index === 0 ? 1 : 2);
    view.setFloat32(at + 1 + (index % 2) * 4, value, true);
  });
  return { bytes: new Uint8Array(view.buffer) };
})();

const CORNERS = [
  [0, 0],
  [10, 0],
  [10, 10],
] as const;
const AROUND = [
  [0, 1],
  [1, 2],
  [2, 0],
] as const;
/** Three lines that close. */
const TRIANGLE = { bytes: network(CORNERS, AROUND) };
/** The same with its area filled, and a line that ends outside of it. */
const FLAG = {
  bytes: network(
    [...CORNERS, [10, 30]],
    [...AROUND, [2, 3]],
    [{ nonzero: true, loops: [[0, 1, 2]] }],
  ),
};

const component = (
  id: number,
  name: string,
  children: FigmaTreeNode[],
  fields: Partial<FigmaNodeChange> = {},
) => treeNode('SYMBOL', name, { guid: g(id), ...fields }, children);
const box = (id: number, name: string, fields: Partial<FigmaNodeChange> = {}) =>
  treeNode('RECTANGLE', name, {
    guid: g(id),
    size: { x: 10, y: 10 },
    fillPaints: RED,
    ...fields,
  });
const label = (id: number, characters: string, fields = {}) =>
  treeNode('TEXT', 'Label', {
    guid: g(id),
    size: { x: 60, y: 20 },
    textAutoResize: 'NONE',
    textData: { characters },
    ...fields,
  });
const use = (
  id: number,
  name: string,
  symbolID: number,
  fields: Partial<FigmaNodeChange> = {},
  symbolOverrides: FigmaInstanceOverride[] = [],
) =>
  treeNode('INSTANCE', name, {
    guid: g(id),
    ...fields,
    symbolData: { symbolID: g(symbolID), symbolOverrides },
  });
const change = (
  path: number[],
  fields: Partial<FigmaNodeChange>,
): FigmaInstanceOverride => ({ guidPath: { guids: path.map(g) }, ...fields });
const row = {
  stackMode: 'HORIZONTAL',
  stackPrimarySizing: 'FIXED',
  stackCounterSizing: 'FIXED',
};

/** Import the pages, and read what the engine shows for an instance. */
async function importPages(...pages: FigmaTreeNode[][]) {
  const canvases = pages.map((children, index) =>
    treeNode('CANVAS', `Page ${index + 1}`, {}, children),
  );
  const ir = convertFigmaTreeToSourceIR(
    canvases,
    [SQUARE, TRIANGLE, FLAG],
    new Map(),
    buildComponentLibrary(canvases),
  );
  const nodes = ir.pages.flatMap((page) => page.nodes);
  for (const { name, components } of nodes)
    for (const override of components.instanceOverrides?.properties ?? [])
      validateInstanceOverride(override, name);
  const doc = await WorkspaceTesting.open({ workspaceId: 'figma-instances' });
  await finalizeSourceImport(doc, ir, { label: 'Import Figma file' });
  /** How many layers an agent can look at; what cannot be drawn throws. */
  const look = () =>
    doc
      .getPages()
      .flatMap(({ sceneGraph }) =>
        sceneGraph
          .getRootIds()
          .map((id) =>
            expect(
              encodeRenderableNativeSceneSnapshot(sceneGraph, [id]).omitted,
            ).toEqual([]),
          ),
      ).length;
  const show = (name: string) => {
    for (const page of doc.getPages())
      for (const node of page.sceneGraph.getAllNodes().values()) {
        if (node.name !== name || !node.components.instance) continue;
        const tree = resolveInstanceTree({
          pageId: page.id,
          graph: page.sceneGraph,
          components: doc.componentIndex,
          instanceId: node.id,
        });
        expect(tree, `"${name}" resolves`).toBeDefined();
        const layers = new Map(
          tree!.layers.map((layer) => [layer.node.name, layer.node]),
        );
        const root = tree!.root.node;
        return { node, root, layers, layer: (key: string) => layers.get(key)! };
      }
    throw new Error(`no instance "${name}"`);
  };
  /** An instance written out as layers, and a layer of it. */
  const writtenOut = (name: string) => {
    const root = nodes.find(
      (node) => node.name === name && !node.components.componentSet,
    )!;
    expect(root.components.instance, `"${name}" is written out`).toBe(
      undefined,
    );
    const inside = (parent: BaseNode): BaseNode[] =>
      nodes
        .filter(({ parentId }) => parentId === parent.id)
        .flatMap((node) => [node, ...inside(node)]);
    const layers = inside(root);
    return {
      root,
      layer: (key: string) => layers.find((node) => node.name === key)!,
    };
  };
  const overridesOf = (name: string) =>
    nodes
      .find((node) => node.name === name && node.components.instance)!
      .components.instanceOverrides!.properties.map(
        ({ layerPath, property }) =>
          `${layerPath.length} ${
            'path' in property ? property.path.join('.') : property.field
          }`,
      );
  return { nodes, show, writtenOut, overridesOf, look, warnings: ir.warnings };
}

const fillOf = (node: BaseNode) =>
  (node.components.fills?.fills[0]?.paint as { color?: object } | undefined)
    ?.color;
const textOf = (node: BaseNode) => readPlainText(node.components.text!.doc);

describe('an imported instance', () => {
  it('stays linked to its component, also one of another page', async () => {
    const { nodes, show } = await importPages(
      [use(50, 'Use', 1)],
      [component(1, 'Icon', [box(2, 'Shape')])],
    );
    const { node, layer, root } = show('Use');
    const variant = nodes.find((n) => n.components.componentVariant)!;
    expect(node.components.instance).toMatchObject({ variantId: variant.id });
    expect(node.components.instanceOverrides?.properties).toHaveLength(1);
    expect(root.name).toBe('Use');
    expect(fillOf(layer('Shape'))).toMatchObject({ r: 1 });
  });

  it('needs no override for what it takes from its component', async () => {
    const look = {
      fillPaints: BLUE,
      cornerRadius: 8,
      size: { x: 80, y: 40 },
      opacity: 0.5,
      ...row,
    };
    const { node, overridesOf } = await importPages([
      component(1, 'Button', [label(2, 'Go')], look),
      use(50, 'Button', 1, look),
    ]).then((result) => ({ ...result, ...result.show('Button') }));
    expect(overridesOf('Button')).toEqual([]);
    expect(node.components.fills).toBeUndefined();
    // The component's own opacity shows through the instance.
    expect(node.components.appearance.opacity).toBe(1);
  });

  it('keeps what it changes on its own root', async () => {
    const { show, overridesOf } = await importPages([
      component(1, 'Button', [box(2, 'Shape')], {
        fillPaints: BLUE,
        size: { x: 80, y: 40 },
        opacity: 0.5,
      }),
      use(50, 'Button', 1, {
        fillPaints: RED,
        size: { x: 120, y: 40 },
        opacity: 0.25,
        cornerRadius: 6,
        frameMaskDisabled: true,
      }),
    ]);
    const { node, root } = show('Button');
    expect(overridesOf('Button')).toEqual([
      '0 clipContent',
      '0 cornerRadius',
      '0 width',
    ]);
    expect(fillOf(node)).toMatchObject({ r: 1, b: 0 });
    expect(node.components.appearance.opacity).toBe(0.5);
    expect(root.components.transform).toMatchObject({ width: 120, height: 40 });
  });

  it('changes the layers of its component', async () => {
    const { show, overridesOf } = await importPages([
      component(1, 'Card', [
        box(2, 'Shape', { overrideKey: g(102), strokePaints: RED }),
        box(3, 'Hidden', { visible: false }),
        label(4, 'Title', { fillPaints: RED, fontSize: 12 }),
      ]),
      use(50, 'Card', 1, {}, [
        change([102], { fillPaints: BLUE, strokeWeight: 3, opacity: 0.4 }),
        change([3], { visible: true, name: 'Shown' }),
        change([4], {
          textData: { characters: 'Name' },
          fillPaints: BLUE,
          fontSize: 20,
        }),
      ]),
    ]);
    const { layer, layers } = show('Card');
    expect(fillOf(layer('Shape'))).toMatchObject({ b: 1 });
    expect(layer('Shape').components.strokes?.strokes[0]).toMatchObject({
      weight: { kind: 'uniform', value: 3 },
    });
    expect(layer('Shape').components.appearance.opacity).toBe(0.4);
    expect(layers.has('Hidden')).toBe(false);
    expect(layer('Shown').components.appearance.visible).toBe(true);
    expect(textOf(layer('Label'))).toBe('Name');
    expect(overridesOf('Card')).toEqual([
      '1 opacity',
      '1 fills',
      '1 strokes',
      '1 visible',
      '1 name',
      '1 fills',
      '1 content',
      '1 fontSize',
    ]);
  });

  it('writes nothing for a change that repeats the component', async () => {
    const { overridesOf } = await importPages([
      component(1, 'Card', [box(2, 'Shape'), label(3, 'Title')]),
      use(50, 'Card', 1, {}, [
        change([2], { fillPaints: RED, size: { x: 10, y: 10 } }),
        change([3], { textData: { characters: 'Title' } }),
      ]),
    ]);
    expect(overridesOf('Card')).toEqual([]);
  });

  it('takes the boxes Figma resolved, except those auto layout decides', async () => {
    const { show, overridesOf } = await importPages([
      component(1, 'Free', [box(2, 'Pinned')], { size: { x: 100, y: 50 } }),
      component(
        3,
        'Row',
        [
          box(4, 'First'),
          box(5, 'Filling', { stackChildPrimaryGrow: 1 }),
          box(6, 'Floating', { stackPositioning: 'ABSOLUTE' }),
        ],
        { size: { x: 100, y: 50 }, ...row },
      ),
      use(50, 'Free', 1, {
        size: { x: 200, y: 50 },
        derivedSymbolData: [change([2], { transform: at(190, 0) })],
      }),
      use(51, 'Row', 3, {
        size: { x: 200, y: 50 },
        ...row,
        derivedSymbolData: [
          change([5], { size: { x: 190, y: 10 } }),
          change([6], { transform: at(190, 0), size: { x: 12, y: 10 } }),
        ],
      }),
    ]);
    expect(overridesOf('Free')).toEqual(['0 width', '1 x']);
    expect(show('Free').layer('Pinned').components.transform.x).toBe(190);
    expect(overridesOf('Row')).toEqual(['0 width', '1 width', '1 x']);
    const { layer } = show('Row');
    expect(layer('Filling').components.transform).toMatchObject({
      x: 10,
      width: 190,
    });
    expect(layer('Floating').components.transform).toMatchObject({
      x: 190,
      width: 12,
    });
  });

  it('changes the auto layout of its component', async () => {
    const list = { size: { x: 100, y: 50 }, ...row };
    const { show, overridesOf } = await importPages([
      component(1, 'Row', [box(2, 'First'), box(3, 'Second')], list),
      use(
        50,
        'Row',
        1,
        { ...list, stackSpacing: 8, stackHorizontalPadding: 4 },
        [change([3], { stackChildPrimaryGrow: 1 })],
      ),
    ]);
    expect(overridesOf('Row')).toEqual([
      '0 flexLayout.distribution.gap',
      '0 flexLayout.padding.left',
      '0 flexLayout.padding.right',
      '1 sizing.horizontal',
    ]);
    const { layer } = show('Row');
    expect(layer('First').components.transform.x).toBe(4);
    expect(layer('Second').components.transform).toMatchObject({
      x: 22,
      width: 74,
    });
  });

  it('shows the component an instance inside it is swapped to', async () => {
    const icons = treeNode('COMPONENT_SET', 'Icon', { guid: g(9) }, [
      component(10, 'Name=Star', [box(11, 'Star')]),
      component(12, 'Name=Heart', [box(13, 'Heart')]),
    ]);
    const { nodes, show, overridesOf, warnings } = await importPages([
      icons,
      component(1, 'Button', [use(2, 'Icon', 10)]),
      use(50, 'Button', 1, {}, [change([2], { overriddenSymbolID: g(12) })]),
    ]);
    const { layers } = show('Button');
    expect([...layers.keys()]).toContain('Heart');
    expect([...layers.keys()]).not.toContain('Star');
    const heart = nodes.find((node) => node.name === 'Name=Heart')!;
    expect(
      show('Button').node.components.instanceOverrides!.properties,
    ).toContainEqual(
      expect.objectContaining({
        value: { kind: 'value', value: heart.id },
      }),
    );
    expect(overridesOf('Button')).toEqual(['1 variantId']);
    expect(warnings).toEqual([]);
  });

  it('reaches into an instance inside its component', async () => {
    const { show } = await importPages([
      component(1, 'Icon', [box(2, 'Shape', { overrideKey: g(102) })]),
      component(3, 'Button', [
        use(4, 'Icon', 1, {}, [change([102], { fillPaints: BLUE })]),
      ]),
      use(50, 'Same', 3),
      use(51, 'Changed', 3, {}, [
        change([4, 102], { fillPaints: solid(0, 1) }),
      ]),
    ]);
    expect(fillOf(show('Same').layer('Shape'))).toMatchObject({ b: 1 });
    expect(fillOf(show('Changed').layer('Shape'))).toMatchObject({ g: 1 });
  });

  it('follows its properties', async () => {
    const property = (id: number, type: string, value: object) => ({
      id: g(id),
      name: `Property ${id}`,
      type,
      varValue: { value },
    });
    const assign = (id: number, value: object) => ({
      defID: g(id),
      varValue: { value },
    });
    const bound = (id: number, field: string) => ({
      componentPropRefs: [{ defID: g(id), componentPropNodeField: field }],
    });
    const { show, overridesOf, warnings } = await importPages([
      component(10, 'Star', [box(11, 'Star shape')]),
      component(12, 'Heart', [box(13, 'Heart shape')]),
      component(
        1,
        'Button',
        [
          box(2, 'Badge', bound(100, 'VISIBLE') as never),
          label(3, 'Go', bound(101, 'TEXT_DATA')),
          use(4, 'Icon', 10, bound(102, 'OVERRIDDEN_SYMBOL_ID') as never),
        ],
        {
          componentPropDefs: [
            property(100, 'BOOL', { boolValue: true }),
            property(101, 'TEXT', { textDataValue: { characters: 'Go' } }),
            property(102, 'INSTANCE_SWAP', { symbolIdValue: { guid: g(10) } }),
            { id: g(103), name: 'Size', type: 'VARIANT' },
          ] as never,
        },
      ),
      use(50, 'Button', 1, {
        componentPropAssignments: [
          assign(100, { boolValue: false }),
          assign(101, { textDataValue: { characters: 'Stop' } }),
          assign(102, { symbolIdValue: { guid: g(12) } }),
        ],
      }),
    ]);
    expect(overridesOf('Button')).toEqual([]);
    const { layer, layers } = show('Button');
    expect(layer('Badge').components.appearance.visible).toBe(false);
    expect(textOf(layer('Label'))).toBe('Stop');
    expect(layers.has('Heart shape')).toBe(true);
    expect(warnings).toEqual([]);
  });

  it('is written out where the engine would show its component inside itself', async () => {
    const { nodes } = await importPages([
      component(1, 'Inner', [box(2, 'Shape')]),
      component(3, 'Outer', [use(4, 'Slot', 1), use(5, 'Other', 1)]),
      component(6, 'Loop', [use(7, 'Back', 3)]),
      use(50, 'Use', 3, {}, [change([4], { overriddenSymbolID: g(6) })]),
    ]);
    const outer = nodes.find(({ name }) => name === 'Use')!;
    expect(outer.components.instance).toBeUndefined();
    const inside = nodes.filter(({ parentId }) => parentId === outer.id);
    expect(inside.map(({ name }) => name)).toEqual(['Slot', 'Other']);
    expect(inside.every(({ components }) => components.instance)).toBe(true);
  });

  it('reports a change to a layer that is gone', async () => {
    const { warnings } = await importPages([
      component(1, 'Icon', [box(2, 'Shape')]),
      use(50, 'Use', 1, {}, [
        change([77], { fillPaints: BLUE }),
        change([78], { fillPaints: BLUE }),
        change([79], { size: { x: 1, y: 1 } }),
      ]),
    ]);
    expect(warnings.map(({ feature }) => feature)).toEqual([
      'Component instance',
    ]);
  });
});

describe('an instance scaled with the Scale tool', () => {
  const card = component(
    1,
    'Card',
    [
      box(2, 'Shape', {
        strokePaints: RED,
        strokeWeight: 4,
        dashPattern: [8, 4],
        cornerRadius: 16,
        effects: [
          { type: 'DROP_SHADOW', radius: 8, offset: { x: 0, y: 4 }, spread: 2 },
        ],
      }),
      treeNode(
        'FRAME',
        'Row',
        {
          guid: g(3),
          ...row,
          stackSpacing: 12,
          stackHorizontalPadding: 8,
          size: { x: 80, y: 40 },
          transform: at(20, 20),
        },
        [
          label(4, 'Title', {
            name: 'Title',
            fontSize: 20,
            lineHeight: { value: 24, units: 'PIXELS' },
            letterSpacing: { value: 2, units: 'PIXELS' },
          }),
        ],
      ),
    ],
    { size: { x: 100, y: 100 } },
  );
  const scaled = (
    id: number,
    name: string,
    symbolID: number,
    uniformScaleFactor: number,
    symbolOverrides: FigmaInstanceOverride[] = [],
    fields: Partial<FigmaNodeChange> = {},
  ) =>
    treeNode('INSTANCE', name, {
      guid: g(id),
      size: { x: 50, y: 50 },
      ...fields,
      symbolData: {
        symbolID: g(symbolID),
        symbolOverrides,
        uniformScaleFactor,
      },
    });
  const runStyle = (node: BaseNode) => {
    const [paragraph] = yXmlFragmentToProsemirrorJSON(node.components.text!.doc)
      .content as { content: { marks: { type: string; attrs: object }[] }[] }[];
    return Object.fromEntries(
      paragraph!.content[0]!.marks.map(({ type, attrs }) => [
        type,
        (attrs as { value: unknown }).value,
      ]),
    );
  };
  const lookOf = (layer: (key: string) => BaseNode) => ({
    shape: {
      box: layer('Shape').components.transform,
      stroke: layer('Shape').components.strokes?.strokes[0],
      radius: layer('Shape').components.cornerRadius?.cornerRadius,
      shadow: layer('Shape').components.effects?.effects[0],
    },
    row: {
      box: layer('Row').components.transform,
      layout: layer('Row').components.children?.flexLayout,
    },
    title: runStyle(layer('Title')),
  });

  it('scales lines, corners, effects, text and spacing, and stays an instance', async () => {
    const { show } = await importPages([card, scaled(50, 'Half', 1, 0.5)]);
    expect(lookOf(show('Half').layer)).toMatchObject({
      shape: {
        box: { width: 5, height: 5 },
        stroke: {
          weight: { kind: 'uniform', value: 2 },
          dashPattern: [4, 2],
        },
        radius: { kind: 'uniform', value: 8 },
        shadow: { radius: 4, offset: { x: 0, y: 2 }, spread: 1 },
      },
      row: {
        box: { x: 10, y: 10, width: 40, height: 20 },
        layout: {
          distribution: { gap: 6 },
          padding: { left: 4, right: 4 },
        },
      },
      title: {
        fontSize: 10,
        lineHeight: { unit: 'px', value: 12 },
        letterSpacing: { unit: 'px', value: 1 },
      },
    });
  });

  it('scales the same when it is written out', async () => {
    const turned = change([5], {
      transform: { m00: 0, m01: -1, m02: 10, m10: 1, m11: 0, m12: 0 },
    });
    const turnable = {
      ...card,
      children: [...card.children, box(5, 'Turned')],
    };
    const { show, writtenOut } = await importPages([
      turnable,
      scaled(50, 'Kept', 1, 0.5),
      scaled(51, 'Loose', 1, 0.5, [], { derivedSymbolData: [turned] }),
    ]);
    expect(lookOf(writtenOut('Loose').layer)).toEqual(
      lookOf(show('Kept').layer),
    );
  });

  it('scales what it changes, but not the boxes Figma resolved', async () => {
    const { show } = await importPages([
      card,
      scaled(
        50,
        'Half',
        1,
        0.5,
        [
          change([2], { strokeWeight: 6, size: { x: 30, y: 10 } }),
          change([3], { size: { x: 60, y: 40 } }),
          change([4], { fontSize: 32 }),
        ],
        { derivedSymbolData: [change([3], { size: { x: 31, y: 20 } })] },
      ),
    ]);
    const { layer } = show('Half');
    expect(layer('Shape').components.strokes?.strokes[0]).toMatchObject({
      weight: { value: 3 },
    });
    expect(layer('Shape').components.transform).toMatchObject({
      width: 15,
      height: 5,
    });
    expect(layer('Row').components.transform).toMatchObject({ width: 31 });
    expect(runStyle(layer('Title'))).toMatchObject({ fontSize: 16 });
  });

  it('multiplies the factors of the instances around a layer', async () => {
    const { show } = await importPages([
      card,
      component(6, 'Outer', [scaled(7, 'Inner', 1, 0.5)], {
        size: { x: 50, y: 50 },
      }),
      use(50, 'Same', 6, { size: { x: 50, y: 50 } }, [
        change([7, 2], { strokeWeight: 8 }),
      ]),
      scaled(51, 'Quarter', 6, 0.5),
    ]);
    const strokeOf = (name: string) =>
      show(name).layer('Shape').components.strokes?.strokes[0];
    expect(strokeOf('Same')).toMatchObject({ weight: { value: 4 } });
    expect(strokeOf('Quarter')).toMatchObject({ weight: { value: 1 } });
  });

  it('leaves the lines of an instance that is only resized', async () => {
    const { show } = await importPages([
      card,
      use(50, 'Resized', 1, { size: { x: 50, y: 50 } }),
    ]);
    const { layer } = show('Resized');
    expect(layer('Shape').components.strokes?.strokes[0]).toMatchObject({
      weight: { value: 4 },
    });
  });
});

describe('a box that is not finite', () => {
  it('counts as not stated, and the instance can be read', async () => {
    const { show, overridesOf } = await importPages([
      component(1, 'Icon', [box(2, 'Shape'), box(3, 'Other')]),
      use(
        50,
        'Use',
        1,
        {
          derivedSymbolData: [
            change([2], { size: { x: NaN, y: NaN }, transform: at(NaN, 0) }),
            change([3], { size: { x: 20, y: 10 } }),
          ],
        },
        [change([2], { strokeWeight: NaN, strokePaints: RED, opacity: 0.5 })],
      ),
    ]);
    expect(overridesOf('Use')).toEqual(['0 name', '1 opacity', '1 width']);
    expect(show('Use').layer('Shape').components.transform).toMatchObject({
      x: 0,
      width: 10,
    });
  });
});

describe('an instance the engine could not draw', () => {
  const styled = (characters: string, styles: number[]) => ({
    characters,
    characterStyleIDs: styles,
    styleOverrideTable: [
      {
        styleID: 1,
        fontName: { family: 'Inter', style: 'Bold', postscript: '' },
      },
    ],
  });
  const MIXED = styled('Hi you', [1, 1, 0, 0, 0, 0]);
  const PLAIN = {
    fontName: { family: 'Inter', style: 'Regular', postscript: '' },
  };
  const weightsOf = (node: BaseNode) =>
    (
      yXmlFragmentToProsemirrorJSON(node.components.text!.doc).content as {
        content: {
          text: string;
          marks: { type: string; attrs: { value: unknown } }[];
        }[];
      }[]
    ).flatMap(({ content }) =>
      content.map(({ text, marks }) => [
        text,
        marks.find(({ type }) => type === 'fontWeight')?.attrs.value,
      ]),
    );

  it('is written out when it is more opaque than its component', async () => {
    const { show, writtenOut } = await importPages([
      component(1, 'Dim', [box(2, 'Shape')], { opacity: 0.5 }),
      use(50, 'Dimmer', 1, { opacity: 0.25 }),
      use(51, 'Full', 1, { opacity: 1 }),
      component(3, 'Around', [use(4, 'Inside', 1, { opacity: 0.5 })]),
      use(52, 'Fuller inside', 3, {}, [change([4], { opacity: 1 })]),
    ]);
    expect(show('Dimmer').node.components.appearance.opacity).toBe(0.5);
    expect(writtenOut('Full').root.components.appearance.opacity).toBe(1);
    expect(
      writtenOut('Fuller inside').layer('Inside').components.appearance.opacity,
    ).toBe(1);
  });

  it('is written out when its component is hidden', async () => {
    const { writtenOut } = await importPages([
      component(1, 'Hidden', [box(2, 'Shape')], { visible: false }),
      use(50, 'Shown', 1),
    ]);
    const { root, layer } = writtenOut('Shown');
    expect(root.components.appearance.visible).toBe(true);
    expect(layer('Shape').components.appearance.visible).toBe(true);
  });

  it('is written out when a text it shows has more than one style', async () => {
    const text = (id: number, textDataValue: object) => ({
      defID: g(id),
      varValue: { value: { textDataValue } },
    });
    const { show, writtenOut } = await importPages([
      component(1, 'Changed', [label(2, 'Title', PLAIN)]),
      use(50, 'Mixed', 1, {}, [change([2], { textData: MIXED })]),
      use(51, 'Plain', 1, {}, [change([2], { textData: { characters: 'A' } })]),
      component(
        3,
        'Bound',
        [
          label(4, 'Title', {
            ...PLAIN,
            componentPropRefs: [
              { defID: g(100), componentPropNodeField: 'TEXT_DATA' },
            ],
          }),
        ],
        {
          componentPropDefs: [
            {
              id: g(100),
              name: 'Title',
              type: 'TEXT',
              varValue: { value: { textDataValue: MIXED } },
            },
          ] as never,
        },
      ),
      use(52, 'Mixed by default', 3),
      use(53, 'Plain by property', 3, {
        componentPropAssignments: [text(100, { characters: 'B' })],
      }),
    ]);
    const both = [
      ['Hi', 700],
      [' you', 400],
    ];
    expect(weightsOf(writtenOut('Mixed').layer('Label'))).toEqual(both);
    expect(weightsOf(writtenOut('Mixed by default').layer('Label'))).toEqual(
      both,
    );
    expect(weightsOf(show('Plain').layer('Label'))).toEqual([['A', 400]]);
    expect(weightsOf(show('Plain by property').layer('Label'))).toEqual([
      ['B', 400],
    ]);
  });

  it('is written out when it changes parts of a text together with the whole', async () => {
    const sized = {
      characters: 'Hi you',
      characterStyleIDs: [1, 1, 0, 0, 0, 0],
      styleOverrideTable: [{ styleID: 1, fontSize: 30 }],
    };
    const { show, writtenOut } = await importPages([
      component(1, 'Sized', [label(2, '', { textData: sized, fontSize: 10 })]),
      // Only the letters without a size of their own take the new one.
      use(50, 'Resized text', 1, {}, [change([2], { fontSize: 12 })]),
      use(51, 'Spaced text', 1, {}, [
        change([2], { letterSpacing: { value: 1, units: 'PIXELS' } }),
      ]),
    ]);
    writtenOut('Resized text');
    expect(textOf(show('Spaced text').layer('Label'))).toBe('Hi you');
  });

  it.each([
    ['turns', { m00: 0, m01: -1, m02: 10, m10: 1, m11: 0, m12: 0 }],
    ['skews', { m00: 1, m01: 0.5, m02: 0, m10: 0, m11: 1, m12: 0 }],
    ['flips', { m00: -1, m01: 0, m02: 10, m10: 0, m11: 1, m12: 0 }],
  ])('is written out when it %s a layer, which keeps that', async (_, turn) => {
    const { show, writtenOut, nodes } = await importPages([
      component(1, 'Icon', [
        box(2, 'Shape'),
        box(3, 'Always', { transform: turn }),
      ]),
      component(4, 'Button', [use(5, 'Inside', 1)]),
      use(50, 'Turned', 1, {
        derivedSymbolData: [change([2], { transform: turn })],
      }),
      use(51, 'Turned inside', 4, {
        derivedSymbolData: [change([5, 2], { transform: turn })],
      }),
      use(52, 'Moved', 1, {
        derivedSymbolData: [
          change([2], { transform: at(4, 0) }),
          change([3], { transform: { ...turn, m02: turn.m02 + 4 } }),
        ],
      }),
    ]);
    const turnOf = ({ components: { transform } }: BaseNode) => ({
      rotation: transform.rotation,
      skew: transform.skew ?? 0,
      flip: transform.flipHorizontal === true,
    });
    const turned = turnOf(nodes.find(({ name }) => name === 'Always')!);
    expect(turned).not.toEqual({ rotation: 0, skew: 0, flip: false });
    for (const name of ['Turned', 'Turned inside'])
      expect(turnOf(writtenOut(name).layer('Shape')), name).toEqual(turned);
    expect(show('Moved').layer('Shape').components.transform.x).toBe(4);
  });

  it.each([
    ['mirrored', { m00: -1, m01: 0, m02: 100, m10: 0, m11: 1, m12: 0 }],
    ['skewed', { m00: 1, m01: 0.5, m02: 0, m10: 0, m11: 1, m12: 0 }],
  ])('is written out when its component is %s itself', async (_, turn) => {
    const { show, writtenOut } = await importPages([
      component(1, 'Arrow', [box(2, 'Head')], { transform: turn }),
      component(3, 'Plain', [box(4, 'Shape')]),
      component(5, 'Around', [use(6, 'Inside', 3)]),
      use(50, 'Upright', 1, { transform: at(300, 0) }),
      use(51, 'Same as its component', 1, { transform: turn }),
      use(52, 'Swapped inside', 5, {}, [
        change([6], { overriddenSymbolID: g(1) }),
      ]),
      use(53, 'Turned itself', 3, { transform: turn }),
    ]);
    const { root, layer } = writtenOut('Upright');
    expect(root.components.transform).toMatchObject({ x: 300, rotation: 0 });
    expect(root.components.transform.flipHorizontal ?? false).toBe(false);
    expect(root.components.transform.skew ?? 0).toBe(0);
    expect(layer('Head').components.transform.x).toBe(0);
    writtenOut('Same as its component');
    expect(writtenOut('Swapped inside').layer('Head')).toBeDefined();
    show('Turned itself');
  });

  it('stays an instance of a component that is only rotated', async () => {
    const quarter = { m00: 0, m01: -1, m02: 100, m10: 1, m11: 0, m12: 0 };
    const { show } = await importPages([
      component(1, 'Arrow', [box(2, 'Head')], { transform: quarter }),
      use(50, 'Upright', 1, { transform: at(300, 0) }),
    ]);
    expect(show('Upright').root.components.transform.rotation).toBe(0);
  });

  it('is written out when layers follow its size to a place the file does not state', async () => {
    const wide = { size: { x: 200, y: 100 } };
    const { show, writtenOut } = await importPages([
      component(1, 'Card', [box(2, 'Bar', { horizontalConstraint: 'SCALE' })]),
      use(50, 'Wide', 1, wide),
      use(51, 'Tall', 1, { size: { x: 100, y: 200 } }),
      use(52, 'Stated', 1, {
        ...wide,
        derivedSymbolData: [change([2], { size: { x: 20, y: 10 } })],
      }),
      use(54, 'Hidden', 1, wide, [change([2], { visible: false })]),
      component(
        3,
        'Row',
        [box(4, 'Cell', { horizontalConstraint: 'SCALE' })],
        row,
      ),
      use(53, 'Wide row', 3, wide),
    ]);
    expect(writtenOut('Wide').root.components.transform.width).toBe(200);
    expect(show('Stated').layer('Bar').components.transform.width).toBe(20);
    show('Tall');
    show('Hidden');
    show('Wide row');
  });

  it('takes the size it gets in an instance that is written out wider', async () => {
    const grows = { horizontalConstraint: 'STRETCH' };
    const { show, writtenOut } = await importPages(
      [use(50, 'Wide', 5, { size: { x: 200, y: 100 } })],
      [
        component(1, 'Pinned', [
          box(2, 'End', {
            transform: at(85, 0),
            horizontalConstraint: 'MAX',
          }),
        ]),
        component(3, 'Row', [box(4, 'Cell')], row),
        component(5, 'Card', [
          use(6, 'Ends', 1, grows),
          use(7, 'Cells', 3, grows),
        ]),
      ],
    );
    expect(writtenOut('Wide').layer('End').components.transform.x).toBe(185);
    expect(show('Cells').root.components.transform.width).toBe(200);
  });

  it('is written out with its layers exactly where Figma drew them', async () => {
    const mark = treeNode('VECTOR', 'Mark', {
      guid: g(3),
      size: { x: 10, y: 10 },
      fillPaints: RED,
      fillGeometry: [{ commandsBlob: 0 }],
    });
    const { writtenOut } = await importPages([
      component(1, 'Dim', [box(2, 'Border'), mark], { opacity: 0.5 }),
      use(50, 'Full', 1, {
        opacity: 1,
        derivedSymbolData: [
          change([2], { size: { x: 50, y: 0.5 }, transform: at(0, 49.5) }),
          change([3], { size: { x: 20, y: 30 } }),
        ],
      }),
    ]);
    const { layer } = writtenOut('Full');
    expect(layer('Border').components.transform).toMatchObject({
      y: 49.5,
      width: 50,
      height: 0.5,
    });
    const contour = layer('Mark').components.path!.subPaths[0]!.vertices;
    expect(contour.map(({ x, y }) => [x, y])).toEqual([
      [0, 0],
      [20, 0],
      [20, 30],
      [0, 30],
    ]);
  });

  it('is written out when it shows a contour its component lacks', async () => {
    const contour = [{ commandsBlob: 0 }];
    const line = (fields: Partial<FigmaNodeChange> = {}) =>
      treeNode('VECTOR', 'Line', {
        guid: g(2),
        size: { x: 10, y: 10 },
        strokePaints: RED,
        strokeWeight: 1,
        strokeGeometry: contour,
        ...fields,
      });
    const filling = (
      fillPaints: typeof RED,
    ): [Partial<FigmaNodeChange>, FigmaInstanceOverride[]] => [
      { derivedSymbolData: [change([2], { fillGeometry: contour })] },
      [change([2], { fillPaints })],
    ];
    const { show, writtenOut } = await importPages([
      component(1, 'Icon', [line()]),
      use(50, 'Filled', 1, ...filling(BLUE)),
      use(51, 'Recolored', 1, {}, [change([2], { strokePaints: BLUE })]),
      use(
        52,
        'Filled with nothing',
        1,
        ...filling([{ ...BLUE[0]!, visible: false }]),
      ),
      component(3, 'Bare icon', [line({ strokeGeometry: undefined })]),
      use(53, 'Filled bare', 3, ...filling(BLUE)),
      use(54, 'Stroked bare', 3, {
        derivedSymbolData: [change([2], { strokeGeometry: contour })],
      }),
    ]);
    const { fills, strokes } = writtenOut('Filled').layer('Line').components;
    expect(fills!.fills).toMatchObject([{ paint: { color: { b: 1 } } }]);
    expect(strokes!.strokes).toMatchObject([{ paint: { color: { r: 1 } } }]);
    show('Recolored');
    show('Filled with nothing');
    for (const name of ['Filled bare', 'Stroked bare'])
      expect(
        writtenOut(name).layer('Line').components.path!.subPaths,
        name,
      ).toHaveLength(1);
  });

  it('is written out when it changes what a combined shape is made of', async () => {
    const shape = (id: number, fields: Partial<FigmaNodeChange> = {}) =>
      treeNode(
        'BOOLEAN_OPERATION',
        'Shape',
        { guid: g(id), booleanOperation: 'UNION', fillPaints: RED, ...fields },
        [
          box(id + 1, 'Left'),
          box(id + 2, 'Right', {
            transform: at(20, 0),
            componentPropRefs: [
              { defID: g(90), componentPropNodeField: 'VISIBLE' },
            ],
          }),
        ],
      );
    const shows: Partial<FigmaNodeChange> = {
      componentPropDefs: [
        {
          id: g(90),
          name: 'Right',
          type: 'BOOL',
          initialValue: { boolValue: true },
        },
      ],
    };
    const assigned = (boolValue: boolean) => ({
      componentPropAssignments: [{ defID: g(90), value: { boolValue } }],
    });
    const { show, writtenOut } = await importPages([
      component(1, 'Badge', [shape(2)], shows),
      use(
        50,
        'Same',
        1,
        {
          ...assigned(true),
          derivedSymbolData: [change([3], { size: { x: 10, y: 10 } })],
        },
        [change([2], { fillPaints: BLUE }), change([3], { fillPaints: BLUE })],
      ),
      use(51, 'Without left', 1, {}, [change([3], { visible: false })]),
      use(52, 'Without right', 1, assigned(false)),
      use(54, 'Left minus right', 1, {}, [
        change([2], { booleanOperation: 'SUBTRACT' }),
      ]),
      component(
        10,
        'Outlined',
        [shape(11, { fillGeometry: [{ commandsBlob: 0 }] })],
        shows,
      ),
      use(53, 'Has its outline', 10, {}, [change([12], { visible: false })]),
    ]);
    expect(show('Same').layer('Shape').components.path!.subPaths).toHaveLength(
      2,
    );
    for (const name of ['Without left', 'Without right', 'Left minus right'])
      expect(
        writtenOut(name).layer('Shape').components.path!.subPaths,
        name,
      ).toHaveLength(1);
    show('Has its outline');
  });

  it('shows its properties in a way that an agent can look at', async () => {
    const properties: Partial<FigmaNodeChange> = {
      componentPropDefs: [
        {
          id: g(90),
          name: 'Label',
          type: 'TEXT',
          initialValue: { textValue: { characters: 'Buy' } },
        },
      ],
    };
    const assigned = {
      componentPropAssignments: [
        { defID: g(90), value: { textValue: { characters: 'Order' } } },
      ],
    };
    const mistaken = {
      componentPropAssignments: [
        { defID: g(90), value: { boolValue: true } },
        { defID: g(91), value: { boolValue: true } },
      ],
    };
    const bound = (id: number) =>
      label(id, 'Buy', {
        componentPropRefs: [
          { defID: g(90), componentPropNodeField: 'TEXT_DATA' },
        ],
      });
    const { show, writtenOut, look } = await importPages([
      component(1, 'Dim', [bound(2)], { opacity: 0.5, ...properties }),
      component(3, 'Bare', [bound(4)]),
      use(52, 'Undefined', 3, assigned),
      use(53, 'Undefined and plain', 3),
      use(50, 'Kept', 1, { opacity: 0.5, ...assigned }),
      use(51, 'Layers', 1, { opacity: 1, ...assigned }),
      // A value of another kind than the property, and one of no property there.
      use(54, 'Mistaken', 1, { opacity: 0.5, ...mistaken }),
      component(5, 'Around', [use(6, 'Inner', 1, { opacity: 0.5 })]),
      use(55, 'Mistaken inside', 5, {}, [change([6], mistaken)]),
    ]);
    expect(textOf(show('Mistaken').layer('Label'))).toBe('Buy');
    expect(textOf(show('Mistaken inside').layer('Label'))).toBe('Buy');
    expect(textOf(show('Kept').layer('Label'))).toBe('Order');
    expect(textOf(writtenOut('Layers').layer('Label'))).toBe('Order');
    // The file need not say that the component has the property.
    expect(textOf(show('Undefined').layer('Label'))).toBe('Order');
    expect(textOf(show('Undefined and plain').layer('Label'))).toBe('Buy');
    expect(look()).toBe(9);
  });

  it('shows an undefined property of each variant as that variant has it', async () => {
    const variant = (id: number, name: string, visible: boolean) =>
      treeNode('COMPONENT', `Kind=${name}`, { guid: g(id) }, [
        label(id + 1, name, {
          componentPropRefs: [
            { defID: g(90), componentPropNodeField: 'TEXT_DATA' },
          ],
        }),
        box(id + 2, 'Dot', {
          visible,
          componentPropRefs: [
            { defID: g(91), componentPropNodeField: 'VISIBLE' },
          ],
        }),
      ]);
    const assigned: Partial<FigmaNodeChange> = {
      componentPropAssignments: [
        { defID: g(90), value: { textValue: { characters: 'Order' } } },
        { defID: g(91), value: { boolValue: true } },
      ],
    };
    const { show, look } = await importPages([
      treeNode('COMPONENT_SET', 'Button', { guid: g(1) }, [
        variant(10, 'Buy', true),
        variant(20, 'Sell', false),
      ]),
      use(50, 'Plain', 20),
      use(51, 'Changed', 20, assigned),
      component(30, 'Card', [use(31, 'Inner', 20, assigned)]),
      use(52, 'Around', 30),
    ]);
    const shown = (name: string) => {
      const { layer } = show(name);
      return [
        textOf(layer('Label')),
        layer('Dot').components.appearance.visible,
      ];
    };
    expect(shown('Plain')).toEqual(['Sell', false]);
    expect(shown('Changed')).toEqual(['Order', true]);
    expect(shown('Around')).toEqual(['Order', true]);
    look();
  });

  it('keeps a line that has no inside centred when only its color changes', async () => {
    const vector = (id: number, name: string, vectorNetworkBlob: number) =>
      treeNode('VECTOR', name, {
        guid: g(id),
        size: { x: 10, y: 10 },
        fillPaints: RED,
        strokePaints: RED,
        strokeWeight: 2,
        strokeAlign: 'INSIDE',
        vectorData: { vectorNetworkBlob, normalizedSize: { x: 10, y: 10 } },
      });
    const { overridesOf, show } = await importPages([
      component(1, 'Icon', [vector(2, 'Triangle', 1), vector(3, 'Flag', 2)]),
      use(50, 'Recolored', 1, {}, [
        change([2], { strokePaints: BLUE }),
        change([3], { strokePaints: BLUE }),
      ]),
    ]);
    expect(overridesOf('Recolored')).toContain('1 strokes');
    for (const name of ['Triangle', 'Flag'])
      expect(
        show('Recolored').layer(name).components.strokes!.strokes,
        name,
      ).toMatchObject([{ position: 'center', paint: { color: { b: 1 } } }]);
  });
});
