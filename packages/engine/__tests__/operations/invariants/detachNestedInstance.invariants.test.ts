import { fc, it } from '@fast-check/vitest';
import { describe, expect } from 'vitest';
import { solidFill } from '@repo/paint';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import {
  setPlainTextOnYFragment,
  textFragmentToPmJson,
  type BaseNode,
} from '@repo/engine/nodes';
import { detachInstanceInPlace } from '@repo/engine/operations';
import {
  componentLayerId,
  normalizeInstancePropertyOverrides,
  resolveInstanceTree,
  type InstancePropertyOverride,
} from '@repo/engine/scene';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
  createTestNode,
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
    layerPath: path.split('/').map(componentLayerId),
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

function scene() {
  const graph = createStandaloneSceneGraph();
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

describe('detaching an instance that holds nested instances', () => {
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
