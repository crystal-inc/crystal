import { describe, expect, it } from 'vitest';
import {
  canAcceptChildInGraph,
  componentFieldTarget,
  type BaseNode,
} from '@repo/engine/nodes';
import {
  createSetPropertyIntent,
  createSwitchComponentIntent,
  planEditIntent,
  type EditIntent,
} from '@repo/engine/operations';
import { componentLayerId, type SceneTarget } from '@repo/engine/scene';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
  createTestNode,
} from '@repo/engine/testing';

const PAGE_ID = 'page';
const LAYER = componentLayerId;

/**
 * Icon and Tag hold nothing. Card holds Icon in a slot that follows its `slot`
 * property, Board holds Card, and Wall holds Board. `placed` is a Wall.
 */
function fixture() {
  const graph = createStandaloneSceneGraph();
  for (const id of ['icon', 'tag', 'card', 'board', 'wall']) {
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: `${id}-v`, variantAxes: [] },
      ...(id === 'card'
        ? {
            componentPropertyDefs: {
              definitions: [
                {
                  id: 'slot',
                  name: 'Slot',
                  type: 'instanceSwap',
                  defaultValue: 'icon',
                },
                { id: 'label', name: 'Label', type: 'text', defaultValue: '' },
              ],
            },
          }
        : {}),
    });
    set.id = id;
    graph.addNode(set);
    // A second variant: the rule is the component's, not one variant's.
    for (const name of ['v', 'v2']) {
      const variant = createTestNode('frame', {
        componentVariant: { coordinates: {} },
      });
      variant.id = `${id}-${name}`;
      graph.addNode(variant, id);
    }
  }
  const instance = (id: string, of: string, parentId: string | null) => {
    const node = createTestNode('frame', {
      instance: { componentSetId: of, variantId: `${of}-v` },
      instanceOverrides: { properties: [] },
      ...(parentId ? { componentLayer: { id: LAYER(id) } } : {}),
      ...(id === 'icon-in-card'
        ? { componentPropertyRefs: { mainComponent: 'slot' } }
        : {}),
    });
    node.id = id;
    graph.addNode(node, parentId);
  };
  instance('icon-in-card', 'icon', 'card-v');
  instance('icon-in-card-v2', 'icon', 'card-v2');
  instance('card-in-board', 'card', 'board-v');
  instance('board-in-wall', 'board', 'wall-v');
  instance('placed', 'wall', null);
  const plan = (intent: EditIntent) =>
    planEditIntent(
      {
        pageId: PAGE_ID,
        graph,
        components: createTestComponentIndex(graph, PAGE_ID),
      },
      intent,
    );
  return { graph, plan };
}

const node = (nodeId: string): SceneTarget => ({ kind: 'node', nodeId });
const layer = (...path: string[]): SceneTarget => ({
  kind: 'instance-layer',
  instanceId: 'placed',
  layerPath: path.map(LAYER),
});
const swap = (target: SceneTarget, id: string) =>
  createSwitchComponentIntent(target, {
    pageId: PAGE_ID,
    componentSetId: id,
    variantId: `${id}-v`,
  });
const value = (target: SceneTarget, id: string, property = 'slot') =>
  createSetPropertyIntent(
    target,
    componentFieldTarget('componentProperties', ['values', property]),
    id,
  );

describe('component cycles in edit intents', () => {
  it.each<[string, SceneTarget, readonly string[], readonly string[]]>([
    [
      'a layer of a component',
      node('icon-in-card'),
      ['card', 'board', 'wall'],
      ['tag'],
    ],
    [
      'a layer of another variant of it',
      node('icon-in-card-v2'),
      ['card', 'board', 'wall'],
      ['tag'],
    ],
    [
      // Shown inside Wall and Board, so neither can go there.
      'a layer of a placed instance',
      layer('board-in-wall', 'card-in-board'),
      ['board', 'wall'],
      ['tag', 'icon'],
    ],
    ['an instance on the page', node('placed'), [], ['card', 'board', 'tag']],
  ])('swap %s', (_, target, refused, allowed) => {
    const { plan } = fixture();
    for (const id of refused) expect(plan(swap(target, id)).ok, id).toBe(false);
    for (const id of allowed) expect(plan(swap(target, id)).ok, id).toBe(true);
  });

  it.each<[string, SceneTarget]>([
    ['an instance inside a component', node('card-in-board')],
    ['a layer of a placed instance', layer('board-in-wall', 'card-in-board')],
  ])('set a swap property of %s', (_, target) => {
    const { plan } = fixture();
    for (const id of ['card', 'board', 'wall'])
      expect(plan(value(target, id)).ok, id).toBe(false);
    expect(plan(value(target, 'tag')).ok).toBe(true);
  });

  it('takes a component id as the value of a text property', () => {
    const { plan } = fixture();
    expect(plan(value(node('card-in-board'), 'card', 'label')).ok).toBe(true);
  });
});

describe('component cycles in placement', () => {
  const card = (components: Partial<BaseNode['components']>) =>
    createTestNode('frame', {
      instance: { componentSetId: 'icon', variantId: 'icon-v' },
      ...components,
    });

  it.each<[string, Partial<BaseNode['components']>]>([
    ['a property value', { componentProperties: { values: { any: 'board' } } }],
    [
      'a slot override',
      {
        instanceOverrides: {
          properties: [
            {
              layerPath: [LAYER('any')],
              property: componentFieldTarget('instance', ['componentSetId']),
              value: { kind: 'value', value: 'board' },
            },
          ],
        },
      },
    ],
  ])('follow what an instance swaps in by %s', (_, components) => {
    const { graph } = fixture();
    const accepts = (parentId: string) =>
      canAcceptChildInGraph(graph, graph.getNode(parentId)!, card(components));
    // Board, and Card, which Board holds.
    expect(accepts('board-v')).toBe(false);
    expect(accepts('card-v')).toBe(false);
    expect(accepts('tag-v')).toBe(true);
  });
});
