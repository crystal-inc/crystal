import { fc, it } from '@fast-check/vitest';
import { describe, expect } from 'vitest';
import * as Y from 'yjs';
import {
  decodeNativeSceneSnapshot,
  encodeNativeSceneSnapshot,
} from '@repo/engine/serialization';
import { solidFill } from '@repo/paint';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import {
  captureTextRange,
  readTextFillRuns,
  setPlainTextOnYFragment,
  textFragmentToPmJson,
  type BaseNode,
  type TextRange,
} from '@repo/engine/nodes';
import {
  detachInstanceInPlace,
  removeNodesPreservingComponentInstances,
} from '@repo/engine/operations';
import {
  componentLayerId,
  normalizeInstancePropertyOverrides,
  resolveInstanceTree,
  resolveInstanceLayer,
  textRangeReferenceForTarget,
  SceneGraph,
  type InstancePropertyOverride,
} from '@repo/engine/scene';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
  createTestNode,
  createTestSceneGraphsByPage,
} from '@repo/engine/testing';

const PAGE = 'page';
const fill = (r: number) => ({
  ...solidFill({ r, g: 0, b: 0, a: 1 }),
  referenceId: 'paint',
});

function override(
  path: string,
  property: object,
  value: unknown,
): InstancePropertyOverride {
  return {
    layerPath: path === '' ? [] : path.split('/').map(componentLayerId),
    property,
    value: { kind: 'value', value },
  } as InstancePropertyOverride;
}

const field = (component: string, ...path: string[]) => ({
  kind: 'component-field',
  component,
  path,
});
const amount = fc.integer({ min: 0, max: 10 }).map((value) => value / 10);
const textRange = fc
  .tuple(fc.integer({ min: 1, max: 3 }), fc.integer({ min: 4, max: 6 }))
  .map(([from, to]) => ({ from, to }));

/** One change of a layer of the innermost component, under any prefix. */
const change = fc.oneof(
  fc.tuple(
    fc.constantFrom('dot', 'word', 'row', 'row/first'),
    fc.constant(field('appearance', 'opacity')),
    amount,
  ),
  fc.tuple(
    fc.constantFrom('dot', 'row', 'row/first'),
    fc.constant(field('appearance', 'visible')),
    fc.boolean(),
  ),
  fc.tuple(
    fc.constantFrom('dot', 'word'),
    fc.constant(field('fills', 'fills')),
    amount.map((r) => [fill(r)]),
  ),
  fc.tuple(
    fc.constantFrom('dot', 'word'),
    fc.constant({
      kind: 'collection-item-field',
      component: 'fills',
      itemId: 'paint',
      field: 'opacity',
    }),
    amount,
  ),
  fc.tuple(
    fc.constant('word'),
    fc.constant({ kind: 'text-field', field: 'content' }),
    fc.constantFrom('Written', 'Other words'),
  ),
  fc.tuple(
    fc.constant('word'),
    fc.constant({ kind: 'text-field', field: 'fontSize' }),
    fc.integer({ min: 8, max: 40 }),
  ),
  fc.tuple(
    fc.constant('word'),
    textRange.map((range) => ({ kind: 'text-field', field: 'fills', range })),
    amount.map((r) => [fill(r)]),
  ),
  fc.tuple(
    fc.constant('row'),
    fc.constant(field('children', 'flexLayout', 'distribution', 'gap')),
    fc.integer({ min: 0, max: 30 }),
  ),
  fc.tuple(
    fc.constantFrom('dot', 'row/first'),
    fc.constant(field('transform', 'width')),
    fc.integer({ min: 1, max: 30 }),
  ),
);

const changes = fc.array(change, { maxLength: 5 });

function scene(graph = createStandaloneSceneGraph()) {
  const add = (node: BaseNode, id: string, parentId: string | null = null) => {
    node.id = id;
    graph.addNode(node, parentId);
  };
  const layer = (id: string) => ({
    componentLayer: { id: componentLayerId(id) },
  });
  const component = (name: string) => {
    add(
      createTestNode('frame', {
        componentSet: { defaultVariantId: `${name}Variant`, variantAxes: [] },
      }),
      `${name}Set`,
    );
    add(
      createTestNode('frame', { componentVariant: { coordinates: {} } }),
      `${name}Variant`,
      `${name}Set`,
    );
  };
  const place = (name: string, id: string, parentId: string | null) =>
    add(
      createTestNode('frame', {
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
  component('leaf');
  add(
    createTestNode('rect', { fills: { fills: [fill(1)] }, ...layer('dot') }),
    'dot',
    'leafVariant',
  );
  const word = createTestNode('text', {
    fills: { fills: [fill(1)] },
    ...layer('word'),
  });
  setPlainTextOnYFragment(word.components.text!.doc, 'Hello there');
  add(word, 'word', 'leafVariant');
  add(
    createTestNode('frame', {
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
    add(createTestNode('rect', layer(id)), id, 'row');
  component('card');
  place('leaf', 'leaf', 'cardVariant');
  component('board');
  place('card', 'card', 'boardVariant');
  place('board', 'root', null);
  return graph;
}

function keep(
  graph: SceneGraph,
  id: string,
  ...properties: InstancePropertyOverride[]
) {
  graph.updateComponent(id, 'instanceOverrides', { properties });
}

function color(path: string, range: TextRange) {
  return override(path, { kind: 'text-field', field: 'fills', range }, [
    fill(0.25),
  ]);
}

function replaceLabel(path: string, value: string) {
  return override(path, { kind: 'text-field', field: 'content' }, value);
}

function detach(graph: SceneGraph, instanceId: string) {
  expect(
    detachInstanceInPlace({
      instanceGraph: graph,
      instancePageId: PAGE,
      components: createTestComponentIndex(graph, PAGE),
      instanceId,
    }),
  ).toBeNull();
  return graph.getChildren(instanceId)[0]!.id;
}

describe('detaching an instance that holds nested instances', () => {
  it('keeps a bound instance visible through both enclosing detaches', () => {
    const graph = scene();
    graph.updateComponent('cardSet', 'componentPropertyDefs', {
      definitions: [
        { id: 'vis', type: 'boolean', name: 'Visible', defaultValue: true },
      ],
    });
    graph.updateComponent('leaf', 'componentPropertyRefs', { visible: 'vis' });
    graph.updateComponent('leaf', 'instanceOverrides', {
      properties: [override('', field('appearance', 'visible'), false)],
    });
    const components = createTestComponentIndex(graph, PAGE);
    const showsDot = (instanceId: string) => {
      const tree = resolveInstanceTree({
        pageId: PAGE,
        graph,
        components,
        instanceId,
      })!;
      expect(
        tree.layers.find((layer) => layer.sourceNode.id === 'dot')!.node
          .components.appearance.visible,
      ).toBe(true);
    };
    showsDot('root');
    const card = detach(graph, 'root');
    showsDot(card);
    showsDot(detach(graph, card));
  });

  it('exports a cleared label with a colored first run after main deletion, undo and redo', () => {
    const doc = new Y.Doc();
    const nodes = doc.getMap<Y.Map<unknown>>('nodes');
    const graph = scene(new SceneGraph(doc, nodes, null));
    keep(graph, 'card', color('leaf/word', { from: 1, to: 6 }));
    keep(graph, 'root', replaceLabel('card/leaf/word', ''));
    const undo = new Y.UndoManager(nodes);
    const openExport = () =>
      decodeNativeSceneSnapshot(encodeNativeSceneSnapshot(graph, ['root']));
    try {
      doc.transact(() =>
        removeNodesPreservingComponentInstances({
          pageId: PAGE,
          nodeIds: ['boardSet'],
          components: createTestComponentIndex(graph, PAGE),
          scenes: createTestSceneGraphsByPage(graph, PAGE),
        }),
      );
      expect(openExport().getChildren('root')).toHaveLength(1);
      undo.undo();
      expect(openExport().getNode('root')?.components.instance).toBeDefined();
      undo.redo();
      expect(openExport().getChildren('root')).toHaveLength(1);
    } finally {
      undo.destroy();
      graph.destroy();
      doc.destroy();
    }
  });

  it('uses the moved anchor when the first character changes before detach', () => {
    const graph = scene();
    const doc = graph.getNode('word')!.components.text!.doc;
    const range = captureTextRange(doc, { from: 1, to: 5 });
    keep(graph, 'card', color('leaf/word', range));
    keep(graph, 'root', replaceLabel('card/leaf/word', 'Replacement'));
    const text = (doc.get(0) as Y.XmlElement).get(0) as Y.XmlText;
    text.insert(0, 'X');
    const components = createTestComponentIndex(graph, PAGE);
    const runs = (instanceId: string) => {
      const tree = resolveInstanceTree({
        pageId: PAGE,
        graph,
        components,
        instanceId,
      })!;
      const word = tree.layers.find(
        (layer) => layer.sourceNode.id === 'word',
      )!.node;
      return readTextFillRuns(word.components.text!.doc, []);
    };
    expect(runs('root')).toMatchObject([{ inherited: true }]);
    expect(runs(detach(graph, 'root'))).toMatchObject([{ inherited: true }]);
  });

  it('keeps the first mark of a list but never takes one from a later paragraph', () => {
    for (const list of [true, false]) {
      const graph = scene();
      graph.editTextBody('word', (body) => {
        if (list) body.applyListKind('bullet');
        else
          body.replaceContent({
            type: 'doc',
            content: [
              { type: 'paragraph' },
              { type: 'paragraph', content: [{ type: 'text', text: 'Hello' }] },
            ],
          });
      });
      // Both first painted runs start at 3. Only the list starts with that run.
      keep(graph, 'card', color('leaf/word', { from: 3, to: 6 }));
      keep(graph, 'root', replaceLabel('card/leaf/word', 'Replacement'));
      const id = detach(graph, 'root');
      const ranges = graph
        .getNode(id)!
        .components.instanceOverrides!.properties.flatMap(({ property }) =>
          'range' in property && property.range ? [property.range] : [],
        );
      expect(ranges).toEqual(list ? [{ from: 3, to: 14 }] : []);
    }
  });

  it('keeps a dormant range portable when a component shortens its label', () => {
    const graph = scene();
    const range = { from: 7, to: 12 };
    keep(graph, 'root', color('card/leaf/word', range));
    keep(graph, 'card', replaceLabel('leaf/word', 'x'));
    const copy = decodeNativeSceneSnapshot(
      encodeNativeSceneSnapshot(graph, ['root']),
    );
    const stored =
      copy.getNode('root')!.components.instanceOverrides!.properties[0]!;
    expect(stored.property).toMatchObject({ range });
    keep(copy, 'card');
    const { node } = resolveInstanceLayer({
      pageId: PAGE,
      graph: copy,
      components: createTestComponentIndex(copy, PAGE),
      instanceId: 'root',
      layerPath: stored.layerPath,
    })!;
    expect(readTextFillRuns(node.components.text!.doc, [])).toContainEqual(
      expect.objectContaining({ ...range, fills: [fill(0.25)] }),
    );
  });

  it('addresses the full label supplied by a nested text property before and after copy', () => {
    const graph = scene();
    graph.updateComponent('leafSet', 'componentPropertyDefs', {
      definitions: [
        {
          id: 'label',
          type: 'text',
          name: 'Label',
          defaultValue: 'Hello there',
        },
      ],
    });
    graph.updateComponent('word', 'componentPropertyRefs', {
      characters: 'label',
    });
    const label = 'A much longer label';
    graph.updateComponent('card', 'instanceOverrides', {
      properties: [
        override(
          'leaf',
          field('componentProperties', 'values', 'label'),
          label,
        ),
      ],
    });
    const range = { from: 1, to: label.length + 1 };
    keep(graph, 'root', color('card/leaf/word', range));
    const copy = decodeNativeSceneSnapshot(
      encodeNativeSceneSnapshot(graph, ['root']),
    );
    for (const sceneGraph of [graph, copy]) {
      const input = {
        graph: sceneGraph,
        components: createTestComponentIndex(sceneGraph, PAGE),
        pageId: PAGE,
        instanceId: 'root',
      };
      const layer = resolveInstanceTree(input)!.layers.find(
        (layer) => layer.sourceNode.id === 'word',
      )!;
      const direct = resolveInstanceLayer({
        ...input,
        layerPath: layer.layerPath,
      })!;
      for (const word of [layer, direct]) {
        expect(
          readTextFillRuns(textRangeReferenceForTarget(word)!, []),
        ).toMatchObject([range]);
        expect(
          readTextFillRuns(word.node.components.text!.doc, []),
        ).toMatchObject([{ ...range, fills: [fill(0.25)] }]);
      }
    }
  });

  it.prop([changes, changes, changes], { numRuns: 80 })(
    'keeps showing what each enclosing instance showed',
    (leaf, card, root) => {
      const graph = scene();
      const components = createTestComponentIndex(graph, PAGE);
      for (const [id, prefix, own] of [
        ['leaf', '', leaf],
        ['card', 'leaf/', card],
        ['root', 'card/leaf/', root],
      ] as const)
        graph.updateComponent(id, 'instanceOverrides', {
          properties: normalizeInstancePropertyOverrides(
            own.map(([path, property, value]) =>
              override(`${prefix}${path}`, property, value),
            ),
          ),
        });
      const shown = (instanceId: string, below: string) => {
        const { layers } = resolveInstanceTree({
          pageId: PAGE,
          graph,
          components,
          instanceId,
        })!;
        const drawn = new Map<number, boolean>();
        return layers
          .map((layer) => {
            const { components: shown } = layer.node;
            const visible =
              shown.appearance.visible &&
              (drawn.get(layer.occurrenceParentKey) ?? true);
            drawn.set(layer.occurrenceKey, visible);
            return {
              path: layer.layerPath.join('/'),
              transform: shown.transform,
              appearance: { ...shown.appearance, visible },
              fills: shown.fills,
              layout: shown.children?.flexLayout,
              text: shown.text && textFragmentToPmJson(shown.text.doc),
            };
          })
          .filter(({ path }) => path.startsWith(below))
          .map(({ path, ...layer }) => ({
            path: path.slice(below.length),
            ...layer,
          }));
      };
      const before = shown('root', 'card/leaf/');
      expect(before).toHaveLength(5);
      expect(
        detachInstanceInPlace({
          instancePageId: PAGE,
          instanceGraph: graph,
          components,
          instanceId: 'root',
        }),
      ).toBeNull();
      const [card2] = graph.getChildren('root');
      expect(shown(card2!.id, 'leaf/')).toEqual(before);
    },
  );
});
