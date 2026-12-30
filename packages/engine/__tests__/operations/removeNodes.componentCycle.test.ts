import { describe, expect, it } from 'vitest';
import { hasComponent } from '@repo/engine/nodes';
import {
  detachInstanceInPlace,
  removeNodesPreservingComponentInstances,
} from '@repo/engine/operations';
import { componentLayerId } from '@repo/engine/scene';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
  createTestNode,
  createTestSceneGraphsByPage,
} from '@repo/engine/testing';

const PAGE_ID = 'page';

/**
 * Components that already hold a cycle, as a file made by an earlier version
 * does. Each set has one variant with a rectangle; `slots` are
 * `[id, set it shows, set it sits in (null: placed on the page)]`.
 */
function scene(
  setIds: readonly string[],
  slots: readonly (readonly [string, string, string | null])[],
  layerIds: boolean,
) {
  const graph = createStandaloneSceneGraph();
  const layer = (id: string) =>
    layerIds ? { componentLayer: { id: componentLayerId(id) } } : {};
  for (const id of setIds) {
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: `${id}-v`, variantAxes: [] },
    });
    set.id = set.name = id;
    graph.addNode(set);
    const variant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
    });
    variant.id = `${id}-v`;
    graph.addNode(variant, id);
    const body = createTestNode('rect', layer(`${id}-body`));
    body.id = body.name = `${id}-body`;
    graph.addNode(body, variant.id);
  }
  for (const [id, of, inside] of slots) {
    const instance = createTestNode('frame', {
      instance: { componentSetId: of, variantId: `${of}-v` },
      instanceOverrides: { properties: [] },
      ...(inside ? layer(id) : {}),
    });
    instance.id = instance.name = id;
    graph.addNode(instance, inside && `${inside}-v`);
  }
  return graph;
}

type Scene = ReturnType<typeof scene>;

function remove(graph: Scene, nodeIds: readonly string[]) {
  removeNodesPreservingComponentInstances({
    pageId: PAGE_ID,
    scenes: createTestSceneGraphsByPage(graph, PAGE_ID),
    components: createTestComponentIndex(graph, PAGE_ID),
    nodeIds,
  });
}

/** What is left under a node: rectangles by their source, instances by theirs. */
const contents = (graph: Scene, id: string) =>
  graph
    .getDescendants(id)
    .flatMap(({ type, name, components }) =>
      components.instance
        ? [`instance of ${components.instance.componentSetId}`]
        : type === 'rect'
          ? [name.replace(/ \d+$/, '')]
          : [],
    )
    .sort();

describe.each([
  ['with layer ids', true],
  ['without layer ids', false],
])('removing a component that holds a cycle, %s', (_, layerIds) => {
  it('deletes a component that shows itself, keeping one copy of its content', () => {
    const graph = scene(
      ['Card'],
      [
        ['card-in-card', 'Card', 'Card'],
        ['placed', 'Card', null],
      ],
      layerIds,
    );
    remove(graph, ['Card']);
    expect(graph.getNode('Card')).toBeUndefined();
    expect(graph.getNode('placed')?.components.instance).toBeUndefined();
    expect(contents(graph, 'placed')).toEqual(['Card-body']);
  });

  it('deletes both sides of an indirect cycle at once', () => {
    const graph = scene(
      ['A', 'B'],
      [
        ['b-in-a', 'B', 'A'],
        ['a-in-b', 'A', 'B'],
        ['placed', 'A', null],
      ],
      layerIds,
    );
    remove(graph, ['A', 'B']);
    expect(graph.getNode('A')).toBeUndefined();
    expect(graph.getNode('B')).toBeUndefined();
    expect(contents(graph, 'placed')).toEqual(['A-body', 'B-body']);
  });

  it('deletes one side of an indirect cycle and leaves the other a component', () => {
    const graph = scene(
      ['A', 'B'],
      [
        ['b-in-a', 'B', 'A'],
        ['a-in-b', 'A', 'B'],
        ['placed', 'B', null],
      ],
      layerIds,
    );
    remove(graph, ['B']);
    expect(graph.getNode('B')).toBeUndefined();
    expect(graph.getNode('A')).toBeDefined();
    expect(contents(graph, 'placed')).toEqual(['B-body', 'instance of A']);
    expect(contents(graph, 'A')).toEqual(['A-body', 'B-body', 'instance of A']);
    // The component left holding itself can be deleted in its turn.
    remove(graph, ['A']);
    expect(
      [...graph.getAllNodes().values()].filter((node) =>
        hasComponent(node, 'instance'),
      ),
    ).toEqual([]);
  });

  it('deletes a component that shows another one holding a cycle', () => {
    const graph = scene(
      ['Page', 'A'],
      [
        ['a-in-page', 'A', 'Page'],
        ['a-in-a', 'A', 'A'],
        ['placed', 'Page', null],
      ],
      layerIds,
    );
    remove(graph, ['Page']);
    expect(graph.getNode('Page')).toBeUndefined();
    expect(contents(graph, 'placed')).toEqual(['Page-body', 'instance of A']);
  });

  it('leaves no empty group where the repeated copy was, in one write batch', () => {
    const graph = scene(
      ['Card'],
      [
        ['card-in-card', 'Card', 'Card'],
        ['placed', 'Card', null],
      ],
      layerIds,
    );
    const group = createTestNode('group', {
      ...(layerIds
        ? { componentLayer: { id: componentLayerId('group') } }
        : {}),
    });
    graph.addNode(group, 'Card-v');
    graph.moveNode('card-in-card', group.id);
    // The app deletes inside one workspace action.
    graph.batchUpdate(() => remove(graph, ['Card']));
    expect(contents(graph, 'placed')).toEqual(['Card-body']);
    expect(
      graph.getDescendants('placed').filter(({ type }) => type === 'group'),
    ).toEqual([]);
  });

  it('keeps two copies of one component that sit beside each other', () => {
    const graph = scene(
      ['Row', 'Icon'],
      [
        ['icon-1', 'Icon', 'Row'],
        ['icon-2', 'Icon', 'Row'],
        ['placed', 'Row', null],
      ],
      layerIds,
    );
    remove(graph, ['Row', 'Icon']);
    expect(contents(graph, 'placed')).toEqual([
      'Icon-body',
      'Icon-body',
      'Row-body',
    ]);
  });

  it('detaches an instance of a component that shows itself', () => {
    const graph = scene(
      ['Card'],
      [
        ['card-in-card', 'Card', 'Card'],
        ['placed', 'Card', null],
      ],
      layerIds,
    );
    expect(
      detachInstanceInPlace({
        instancePageId: PAGE_ID,
        instanceGraph: graph,
        components: createTestComponentIndex(graph, PAGE_ID),
        instanceId: 'placed',
      }),
    ).toBeNull();
    expect(contents(graph, 'placed')).toEqual([
      'Card-body',
      'instance of Card',
    ]);
  });
});
