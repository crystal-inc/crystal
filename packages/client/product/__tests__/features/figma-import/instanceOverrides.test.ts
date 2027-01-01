import { describe, expect, it } from 'vitest';
import type { BaseNode } from '@repo/engine/nodes';
import { resolveInstanceTree } from '@repo/engine/scene';
import { validateInstanceOverride } from '@repo/engine/serialization';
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
import { treeNode } from './_fixtures';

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
    [],
    new Map(),
    buildComponentLibrary(canvases),
  );
  const nodes = ir.pages.flatMap((page) => page.nodes);
  for (const { name, components } of nodes)
    for (const override of components.instanceOverrides?.properties ?? [])
      validateInstanceOverride(override, name);
  const doc = await WorkspaceTesting.open({ workspaceId: 'figma-instances' });
  await finalizeSourceImport(doc, ir, { label: 'Import Figma file' });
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
  const overridesOf = (name: string) =>
    nodes
      .find((node) => node.name === name && node.components.instance)!
      .components.instanceOverrides!.properties.map(
        ({ layerPath, property }) =>
          `${layerPath.length} ${
            'path' in property ? property.path.join('.') : property.field
          }`,
      );
  return { nodes, show, overridesOf, warnings: ir.warnings };
}

const fillOf = (node: BaseNode) =>
  (node.components.fills?.fills[0]?.paint as { color?: object } | undefined)
    ?.color;
const textOf = (node: BaseNode) =>
  node.components.text!.doc.toString().replace(/<[^>]*>/g, '');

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
