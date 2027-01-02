import { describe, expect, it } from 'vitest';
import { solidFill, type Fill } from '@repo/paint';
import { DEFAULT_FLEX_LAYOUT } from '../../src/layout';
import {
  readPlainText,
  readTextFillRuns,
  resolvePinnedTextRange,
  setPlainTextOnYFragment,
  textFragmentToPmJson,
  type BaseNode,
} from '../../src/nodes';
import { captureTextRange } from '../../src/nodes/text/textRange';
import {
  componentLayerId,
  createInstanceLayerLookup,
  createInstanceTreeWorkBudget,
  InstanceTreeMemo,
  resolveInstanceTree,
  resolveInstanceTreeResult,
  resolveSceneTarget,
  textRangeReferenceForTarget,
  type InstancePropertyOverride,
  type ResolveInstanceTreeResult,
} from '../../src/scene';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
  createTestNode,
} from '../../src/testing';

type Property = InstancePropertyOverride['property'];

const PAGE = 'page';
const red: Fill = {
  ...solidFill({ r: 1, g: 0, b: 0, a: 1 }),
  referenceId: 'paint',
};
const green: Fill = {
  ...solidFill({ r: 0, g: 1, b: 0, a: 1 }),
  referenceId: 'paint',
};

const field = (component: string, ...path: string[]) =>
  ({ kind: 'component-field', component, path }) as unknown as Property;
const OPACITY = field('appearance', 'opacity');
const VISIBLE = field('appearance', 'visible');
const FILLS = field('fills', 'fills');
const CONTENT: Property = { kind: 'text-field', field: 'content' };

function override(
  path: string,
  property: Property,
  value: unknown,
): InstancePropertyOverride {
  return {
    layerPath: path === '' ? [] : path.split('/').map(componentLayerId),
    property,
    value: { kind: 'value', value },
  } as InstancePropertyOverride;
}

/**
 * Component `leaf` (a dot, a word and a row of two cells), placed as `leaf` in
 * component `card`, placed as `card` in component `board`, placed as `root`.
 */
function scene() {
  const graph = createStandaloneSceneGraph();
  const add = (node: BaseNode, id: string, parentId: string | null = null) => {
    node.id = id;
    node.name = id;
    graph.addNode(node, parentId);
  };
  const layer = (id: string) => ({
    componentLayer: { id: componentLayerId(id) },
  });
  const component = (name: string, variants: readonly string[] = ['']) => {
    add(
      createTestNode('frame', {
        componentSet: { defaultVariantId: `${name}Variant`, variantAxes: [] },
      }),
      `${name}Set`,
    );
    for (const suffix of variants)
      add(
        createTestNode('frame', {
          transform: { width: 100, height: 60 },
          componentVariant: { coordinates: {} },
        }),
        `${name}Variant${suffix}`,
        `${name}Set`,
      );
  };
  const place = (name: string, id: string, parentId: string | null) =>
    add(
      createTestNode('frame', {
        transform: { width: 100, height: 60 },
        ...(parentId === null ? {} : layer(id)),
        instance: {
          componentSetId: `${name}Set`,
          variantId: `${name}Variant`,
        },
        instanceOverrides: { properties: [] },
      }),
      id,
      parentId,
    );

  component('leaf', ['', 'Alt']);
  add(
    createTestNode('rect', {
      transform: { x: 4, y: 4, width: 20, height: 20 },
      fills: { fills: [red] },
      ...layer('dot'),
    }),
    'dot',
    'leafVariant',
  );
  const word = createTestNode('text', {
    transform: { x: 30, y: 4, width: 40, height: 20 },
    fills: { fills: [red] },
    ...layer('word'),
  });
  setPlainTextOnYFragment(word.components.text!.doc, 'Hello');
  add(word, 'word', 'leafVariant');
  add(
    createTestNode('frame', {
      transform: { x: 0, y: 30, width: 90, height: 20 },
      children: {
        clipContent: false,
        flexLayout: { ...DEFAULT_FLEX_LAYOUT, direction: 'horizontal' },
      },
      ...layer('row'),
    }),
    'row',
    'leafVariant',
  );
  for (const id of ['first', 'second'])
    add(
      createTestNode('rect', {
        transform: { width: 20, height: 20 },
        ...layer(id),
      }),
      id,
      'row',
    );
  add(
    createTestNode('rect', {
      transform: { x: 50, y: 50, width: 8, height: 8 },
      ...layer('dot'),
    }),
    'altDot',
    'leafVariantAlt',
  );
  component('card');
  place('leaf', 'leaf', 'cardVariant');
  component('board');
  place('card', 'card', 'boardVariant');
  place('board', 'root', null);

  const components = createTestComponentIndex(graph, PAGE);
  const input = { pageId: PAGE, graph, components, instanceId: 'root' };
  return {
    graph,
    input,
    /** What the instance `id` keeps. */
    keep(id: string, ...properties: InstancePropertyOverride[]) {
      graph.updateComponent(id, 'instanceOverrides', { properties });
    },
    bind(
      id: string,
      refs: NonNullable<BaseNode['components']['componentPropertyRefs']>,
    ) {
      graph.updateComponent(id, 'componentPropertyRefs', refs);
    },
    tree: () => resolveInstanceTree(input)!,
    /** The occurrence below the root at a path, by every reader. */
    read(path: string) {
      const layerPath = path.split('/').map(componentLayerId);
      const resolved = resolveSceneTarget({
        pageId: PAGE,
        graph,
        components,
        target: { kind: 'instance-layer', instanceId: 'root', layerPath },
      });
      const direct = createInstanceLayerLookup(input)(layerPath);
      expect(direct?.sourceNode.id).toBe(resolved?.sourceNode.id);
      const { transform: _, ...shown } = resolved!.node.components;
      const { transform: __, ...found } = direct!.node.components;
      expect(found).toEqual(shown);
      return resolved!;
    },
  };
}

describe('overrides an instance keeps inside a component', () => {
  it('shows on every occurrence of the component', () => {
    const { keep, read } = scene();
    keep('leaf', override('dot', FILLS, [green]));
    expect(read('card/leaf/dot').node.components.fills?.fills).toEqual([green]);
    expect(read('card/leaf/dot').sourceNode.components.fills?.fills).toEqual([
      red,
    ]);
  });

  it('is joined by what the instances around it change, property by property', () => {
    const { keep, read } = scene();
    keep('leaf', override('dot', FILLS, [green]));
    keep('card', override('leaf/dot', OPACITY, 0.5));
    keep(
      'root',
      override('card/leaf/dot', field('appearance', 'blendMode'), 'multiply'),
    );
    const dot = read('card/leaf/dot').node;
    expect(dot.components.fills?.fills).toEqual([green]);
    expect(dot.components.appearance).toMatchObject({
      opacity: 0.5,
      blendMode: 'multiply',
    });
  });

  it('gives way to the outermost instance that changes the same property', () => {
    const { keep, read } = scene();
    const opacity = () =>
      read('card/leaf/dot').node.components.appearance.opacity;
    expect(opacity()).toBe(1);
    keep('leaf', override('dot', OPACITY, 0.2));
    expect(opacity()).toBe(0.2);
    keep('card', override('leaf/dot', OPACITY, 0.4));
    expect(opacity()).toBe(0.4);
    keep('root', override('card/leaf/dot', OPACITY, 0.6));
    expect(opacity()).toBe(0.6);
    keep('card');
    expect(opacity()).toBe(0.6);
    keep('root');
    expect(opacity()).toBe(0.2);
  });

  it('lets an outer instance change one item of a collection an inner one replaced', () => {
    const { keep, read } = scene();
    keep('leaf', override('dot', FILLS, [green]));
    keep(
      'root',
      override(
        'card/leaf/dot',
        {
          kind: 'collection-item-field',
          component: 'fills',
          itemId: 'paint',
          field: 'opacity',
        } as Property,
        0.3,
      ),
    );
    expect(read('card/leaf/dot').node.components.fills?.fills).toEqual([
      { ...green, opacity: 0.3 },
    ]);
  });

  it('replaces a whole collection over the item an inner instance changed', () => {
    const { keep, read } = scene();
    keep(
      'leaf',
      override(
        'dot',
        {
          kind: 'collection-item-field',
          component: 'fills',
          itemId: 'paint',
          field: 'opacity',
        } as Property,
        0.3,
      ),
    );
    keep('root', override('card/leaf/dot', FILLS, [green]));
    expect(read('card/leaf/dot').node.components.fills?.fills).toEqual([green]);
  });

  it('covers the name, the geometry and the text of a layer', () => {
    const { keep, read } = scene();
    keep(
      'leaf',
      override('dot', { kind: 'node-field', field: 'name' }, 'Kept'),
      override('dot', field('transform', 'x'), 11),
      override('dot', field('transform', 'width'), 33),
      override('word', CONTENT, 'Kept text'),
    );
    keep(
      'root',
      override('card/leaf/dot', field('transform', 'width'), 44),
      override('card/leaf/word', { kind: 'text-field', field: 'fontSize' }, 31),
    );
    const dot = read('card/leaf/dot');
    expect(dot.node.name).toBe('Kept');
    expect(dot.node.components.transform).toMatchObject({ x: 11, width: 44 });
    expect(dot.worldAffine.tx).toBe(11);
    const word = read('card/leaf/word').node.components.text!.doc;
    expect(readPlainText(word)).toBe('Kept text');
    expect(JSON.stringify(textFragmentToPmJson(word))).toContain('31');
  });

  it('anchors a text range on the text the inner instance shows', () => {
    const { keep, read } = scene();
    keep('leaf', override('word', CONTENT, 'A longer text'));
    const reference = textRangeReferenceForTarget(read('card/leaf/word'))!;
    expect(readPlainText(reference)).toBe('A longer text');
    const range = captureTextRange(reference, { from: 10, to: 14 });
    keep(
      'root',
      override(
        'card/leaf/word',
        { kind: 'text-field', field: 'fills', range },
        [green],
      ),
    );
    const doc = read('card/leaf/word').node.components.text!.doc;
    const runs = (
      textFragmentToPmJson(doc) as unknown as {
        content: { content: { text: string; marks?: unknown[] }[] }[];
      }
    ).content[0]!.content;
    expect(
      runs.filter(({ marks }) => marks?.length).map(({ text }) => text),
    ).toEqual(['text']);
  });

  it('keeps the same letters colored across a style override and a source insertion', () => {
    const { graph, keep, read } = scene();
    const source = graph.getNode('word')!.components.text!.doc;
    const range = captureTextRange(source, { from: 2, to: 4 });
    keep(
      'root',
      override(
        'card/leaf/word',
        { kind: 'text-field', field: 'fills', range },
        [green],
      ),
    );
    keep(
      'leaf',
      override('word', { kind: 'text-field', field: 'fontSize' }, 31),
    );
    setPlainTextOnYFragment(source, 'XHello');
    const doc = read('card/leaf/word').node.components.text!.doc;
    const colored = readTextFillRuns(doc, []).filter((run) => !run.inherited);
    expect(colored).toMatchObject([{ from: 3, to: 5, fills: [green] }]);
  });

  it('keeps a Selection Colors pin across reads of an inherited range paint', () => {
    const { graph, keep, tree } = scene();
    const source = graph.getNode('word')!.components.text!.doc;
    const run = { from: 1, to: 6 };
    keep(
      'leaf',
      override(
        'word',
        {
          kind: 'collection-item-field',
          component: 'fills',
          itemId: 'paint',
          field: 'opacity',
          range: captureTextRange(source, run),
        },
        0.5,
      ),
    );
    const word = () =>
      tree().layers.find((layer) => layer.sourceNode.id === 'word')!;
    const shown = word().node.components.text!.doc;
    expect(readTextFillRuns(shown, [red])[0]!.fills[0]!.opacity).toBe(0.5);
    const reference = () => textRangeReferenceForTarget(word())!;
    const pin = captureTextRange(reference(), run);
    expect(resolvePinnedTextRange(reference(), pin)).toEqual(run);
  });

  it('lays out a row by the gap the outermost instance sets', () => {
    const { keep, read } = scene();
    const gap = field('children', 'flexLayout', 'distribution', 'gap');
    const second = () =>
      read('card/leaf/row/second').node.components.transform.x -
      read('card/leaf/row/first').node.components.transform.x;
    const plain = second();
    keep('leaf', override('row', gap, 7));
    expect(second()).toBe(27);
    expect(plain).not.toBe(27);
    keep('root', override('card/leaf/row', gap, 15));
    expect(second()).toBe(35);
  });

  it('follows the variant an inner instance chose for one nested deeper', () => {
    const { keep, read, tree } = scene();
    keep(
      'card',
      override('leaf', field('instance', 'variantId'), 'leafVariantAlt'),
    );
    expect(read('card/leaf/dot').sourceNode.id).toBe('altDot');
    // What `leaf` keeps on a layer still holds in the variant chosen for it.
    keep('leaf', override('dot', OPACITY, 0.3));
    expect(read('card/leaf/dot').node.components.appearance.opacity).toBe(0.3);
    keep(
      'root',
      override('card/leaf', field('instance', 'variantId'), 'leafVariant'),
    );
    expect(read('card/leaf/dot').sourceNode.id).toBe('dot');
    expect(tree().layers.map(({ sourceNode }) => sourceNode.id)).toContain(
      'second',
    );
  });

  it('passes the property values an inner instance sets for one nested deeper', () => {
    const { graph, bind, keep, read } = scene();
    graph.updateComponent('leafSet', 'componentPropertyDefs', {
      definitions: [
        { id: 'label', name: 'Label', type: 'text', defaultValue: 'Default' },
        { id: 'shown', name: 'Shown', type: 'boolean', defaultValue: true },
      ],
    });
    bind('word', { characters: 'label', visible: 'shown' });
    const word = () => {
      const { components } = read('card/leaf/word').node;
      return [
        readPlainText(components.text!.doc),
        components.appearance.visible,
      ];
    };
    const value = (id: string) => field('componentProperties', 'values', id);
    expect(word()).toEqual(['Default', true]);
    keep('leaf', override('', value('label'), 'Leaf'));
    keep('card', override('leaf', value('shown'), false));
    expect(word()).toEqual(['Leaf', false]);
    keep('root', override('card/leaf', value('label'), 'Root'));
    expect(word()).toEqual(['Root', false]);
    // An explicit change of the layer beats the value it is bound to.
    keep('leaf', override('word', CONTENT, 'Written'));
    expect(word()).toEqual(['Written', false]);
  });

  it('cannot show a layer of a parent that is hidden', () => {
    const { keep, read } = scene();
    keep(
      'leaf',
      override('row', VISIBLE, false),
      override('row/first', VISIBLE, true),
    );
    const visible = () =>
      read('card/leaf/row/first').node.components.appearance.visible;
    expect(visible()).toBe(false);
    keep('root', override('card/leaf/row', VISIBLE, true));
    expect(visible()).toBe(true);
  });

  it('hides a nested instance by its bound property, whatever it keeps on itself', () => {
    const { graph, bind, keep, read } = scene();
    graph.updateComponent('cardSet', 'componentPropertyDefs', {
      definitions: [
        { id: 'shown', name: 'Shown', type: 'boolean', defaultValue: false },
      ],
    });
    bind('leaf', { visible: 'shown' });
    keep('leaf', override('', VISIBLE, true));
    expect(read('card/leaf').node.components.appearance.visible).toBe(false);
    expect(read('card/leaf/dot').node.components.appearance.visible).toBe(
      false,
    );
  });

  it('tells what each instance contributes to a layer', () => {
    const { keep, read, tree } = scene();
    keep('leaf', override('dot', FILLS, [green]));
    keep('card', override('leaf/dot', OPACITY, 0.5));
    keep('root', override('card/leaf/dot', OPACITY, 0.7));
    const { layers } = tree();
    const byId = new Map(layers.map((layer) => [layer.sourceNode.id, layer]));
    const dot = byId.get('dot')!;
    expect(
      dot.keptOverrides
        .filter(({ direct }) => direct.length > 0)
        .map(({ ownerKey, direct }) => [ownerKey, direct[0]!.property]),
    ).toEqual([
      [byId.get('leaf')!.occurrenceKey, FILLS],
      [byId.get('card')!.occurrenceKey, OPACITY],
    ]);
    expect(dot.directOverrides).toHaveLength(1);
    expect(dot.enclosingComponent.nodeId).toBe('leafSet');
    for (const inherited of [
      dot.inheritedNode,
      read('card/leaf/dot').inheritedNode,
    ]) {
      expect(inherited?.components.appearance.opacity).toBe(0.5);
      expect(inherited?.components.fills?.fills).toEqual([green]);
    }
    expect(byId.get('word')!.inheritedNode).toBeUndefined();
  });

  it('makes a remembered tree stale', () => {
    const { input, keep } = scene();
    const memo = new InstanceTreeMemo<ResolveInstanceTreeResult>();
    const opacity = () => {
      const result = resolveInstanceTreeResult({ ...input, memo: memo.pass() });
      if (result.status !== 'resolved') throw new Error('unresolved');
      return result.tree.layers.find(
        ({ sourceNode }) => sourceNode.id === 'dot',
      )!.node.components.appearance.opacity;
    };
    expect(opacity()).toBe(1);
    expect(opacity()).toBe(1);
    keep('leaf', override('dot', OPACITY, 0.2));
    expect(opacity()).toBe(0.2);
    keep('card', override('leaf/dot', OPACITY, 0.4));
    expect(opacity()).toBe(0.4);
    keep('card');
    expect(opacity()).toBe(0.2);
  });

  it('is charged to the work budget, and only where something is kept', () => {
    const { input, keep } = scene();
    const charged = () => {
      const workBudget = createInstanceTreeWorkBudget(10_000);
      const { status } = resolveInstanceTreeResult({ ...input, workBudget });
      expect(status).toBe('resolved');
      return 10_000 - workBudget.remaining;
    };
    const plain = charged();
    keep('leaf', override('dot', OPACITY, 0.2));
    const one = charged();
    expect(one).toBeGreaterThan(plain);
    keep(
      'leaf',
      ...Array.from({ length: 500 }, (_, index) =>
        override(
          'dot',
          field('componentProperties', 'values', `p${index}`),
          '',
        ),
      ),
    );
    expect(charged()).toBeGreaterThan(one + 1000);
    expect(
      resolveInstanceTreeResult({
        ...input,
        workBudget: createInstanceTreeWorkBudget(one),
      }).status,
    ).toBe('rejected');
  });
});
