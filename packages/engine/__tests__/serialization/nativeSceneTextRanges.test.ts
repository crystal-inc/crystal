import { describe, expect, it, vi } from 'vitest';
import { solidFill } from '@repo/paint';
import {
  captureTextRange,
  setPlainTextOnYFragment,
  type BaseNode,
  type TextRange,
} from '../../src/nodes';
import {
  componentLayerId,
  mapInstanceTextRange,
  type InstancePropertyOverride,
} from '../../src/scene';
import {
  createNativeSceneComponentContext,
  nativeInstanceTextRangeMapper,
} from '../../src/serialization/nativeSceneTextRanges';
import { createStandaloneSceneGraph, createTestNode } from '../../src/testing';

const green = solidFill({ r: 0, g: 1, b: 0, a: 1 });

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

const content = (path: string, text: string) =>
  override(path, { kind: 'text-field', field: 'content' }, text);
const color = (path: string, range: TextRange) =>
  override(path, { kind: 'text-field', field: 'fills', range }, [green]);

/**
 * Component `label` holds `count` words, and component `card` holds the same
 * words beside an instance `label` with a word of its own. The instance `root`
 * of `card` colors letters of every word, rewrites every third one and resizes
 * them all.
 */
function scene(count: number) {
  const graph = createStandaloneSceneGraph();
  const add = (node: BaseNode, id: string, parentId: string | null = null) => {
    node.id = id;
    node.name = id;
    graph.addNode(node, parentId);
  };
  const instanceOf = (
    name: string,
    properties: readonly InstancePropertyOverride[],
    components: object = {},
  ) =>
    createTestNode('frame', {
      transform: { width: 100, height: 60 },
      instance: { componentSetId: `${name}Set`, variantId: `${name}Variant` },
      instanceOverrides: { properties },
      ...components,
    });
  for (const name of ['label', 'card']) {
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
    for (let index = 0; index < count; index++) {
      const word = createTestNode('text', {
        componentLayer: { id: componentLayerId(`word${index}`) },
      });
      setPlainTextOnYFragment(word.components.text!.doc, `Word ${index}`);
      add(word, `${name}-word${index}`, `${name}Variant`);
    }
  }
  add(
    instanceOf('label', [content('word1', 'A longer word')], {
      componentLayer: { id: componentLayerId('label') },
    }),
    'label',
    'cardVariant',
  );

  const properties: InstancePropertyOverride[] = [
    color('', { from: 1, to: 2 }),
  ];
  for (const [name, prefix] of [
    ['card', ''],
    ['label', 'label/'],
  ])
    for (let index = 0; index < count; index++) {
      const path = `${prefix}word${index}`;
      const doc = graph.getNode(`${name}-word${index}`)!.components.text!.doc;
      properties.push(
        color(path, captureTextRange(doc, { from: 2, to: 4 })),
        color(path, { from: 5, to: 7 }),
        color(path, { from: 9, to: 12 }),
        override(
          path,
          { kind: 'component-field', component: 'transform', path: ['width'] },
          index + 1,
        ),
      );
      if (index % 3 === 0) properties.push(content(path, `New text ${index}`));
    }
  // Letters typed in front move a captured range, and deleting its own empties it.
  const typed = graph.getNode('card-word1')!.components.text!.doc;
  setPlainTextOnYFragment(typed, 'XWord 1');
  setPlainTextOnYFragment(
    graph.getNode('label-word2')!.components.text!.doc,
    'W',
  );

  add(instanceOf('card', properties), 'root');
  return { graph, root: graph.getNode('root')! };
}

/** How often a change of the instance is looked at while all are mapped. */
function visitsToMap({ graph, root }: ReturnType<typeof scene>) {
  let visits = 0;
  const properties = root.components.instanceOverrides!.properties.map(
    ({ layerPath, ...rest }) => ({
      ...rest,
      get layerPath() {
        visits++;
        return layerPath;
      },
    }),
  ) as InstancePropertyOverride[];
  const counted = {
    ...root,
    components: { ...root.components, instanceOverrides: { properties } },
  };
  const getNode = graph.getNode.bind(graph);
  vi.spyOn(graph, 'getNode').mockImplementation((id) =>
    id === root.id ? counted : getNode(id),
  );
  nativeInstanceTextRangeMapper(graph)(counted, false);
  return visits;
}

describe('the text ranges an instance keeps in a snapshot', () => {
  it.each([
    ['portable', false],
    ['anchor', true],
  ] as const)(
    'map to the same %s ranges together as one by one',
    (mode, capture) => {
      const { graph, root } = scene(4);
      const context = { ...createNativeSceneComponentContext(graph), graph };
      const overrides = root.components.instanceOverrides!.properties;
      const together = nativeInstanceTextRangeMapper(graph)(root, capture)!;
      expect(together).toEqual(
        overrides.flatMap(
          (entry) => mapInstanceTextRange(context, root.id, entry, mode) ?? [],
        ),
      );
      const rangesOn = (path: string) =>
        together
          .flatMap(({ layerPath, property }) =>
            layerPath.join('/') === path &&
            'range' in property &&
            property.range
              ? [[property.range.from, property.range.to]]
              : [],
          )
          .sort(([a], [b]) => a! - b!);
      const later = [
        [5, 7],
        [9, 12],
      ];
      expect(rangesOn('word1')).toEqual([[3, 5], ...later]);
      expect(rangesOn('word2')).toEqual([[2, 4], ...later]);
      expect(rangesOn('label/word2')).toEqual(later);
    },
  );

  it('take work in proportion to their number', () => {
    const small = visitsToMap(scene(8));
    expect(small).toBeGreaterThan(0);
    expect(visitsToMap(scene(32))).toBeLessThan(small * 5);
  });
});
