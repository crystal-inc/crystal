import { describe, expect, it, vi } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
  createTestNode,
} from '@repo/engine/testing';
import {
  componentLayerId,
  type InstancePropertyOverride,
} from '@repo/engine/scene';
import {
  createInstanceNode,
  createNode,
  DEFAULT_FONT_FAMILY,
  DEFAULT_FONT_WEIGHT,
  DEFAULT_TEXT_CREATION_PROPERTIES,
  type BaseNode,
} from '@repo/engine/nodes';
import { textNodeIdsUsingFont } from '../../../src/shapes/text/fontReadyInvalidation';

const NAMED = { family: 'Named face', weight: 400, italic: false };
const OTHER = { family: 'Other face', weight: 400, italic: false };

const LABEL = componentLayerId('label');
const INNER = componentLayerId('inner');

function text(content: string, fontFamily: string): BaseNode {
  return createNode(
    'text',
    { componentLayer: { id: LABEL } },
    {
      content: { textContent: content },
      creationProperties: {
        ...DEFAULT_TEXT_CREATION_PROPERTIES,
        fontFamily,
        fontWeight: 400,
      },
    },
  );
}

/** A page with component sets, their instances, and a search over it. */
function page() {
  const graph = createStandaloneSceneGraph();
  const components = createTestComponentIndex(graph);
  const drawsVariant = vi.spyOn(components, 'getVariant');

  const addSet = (id: string, layers: readonly BaseNode[]) => {
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: `${id}-variant`, variantAxes: [] },
    });
    set.id = id;
    const variant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
    });
    variant.id = `${id}-variant`;
    graph.addNode(set);
    graph.addNode(variant, set.id);
    for (const layer of layers) graph.addNode(layer, variant.id);
  };
  const instanceOf = (setId: string): BaseNode =>
    createInstanceNode({
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      componentSetId: setId,
      variantId: `${setId}-variant`,
    });
  /** An instance as a layer of a component. */
  const layerOf = (
    setId: string,
    components: Partial<BaseNode['components']> = {},
  ): BaseNode => {
    const layer = instanceOf(setId);
    return {
      ...layer,
      components: {
        ...layer.components,
        componentLayer: { id: INNER },
        ...components,
      },
    };
  };
  const place = (
    setId: string,
    overrides: readonly InstancePropertyOverride[] = [],
  ): BaseNode => {
    const instance = instanceOf(setId);
    graph.addNode(instance);
    if (overrides.length > 0)
      graph.updateComponent(instance.id, 'instanceOverrides', {
        properties: [...overrides],
      });
    return instance;
  };
  const using = (face: typeof NAMED) =>
    textNodeIdsUsingFont(graph, face, { pageId: 'page', components });
  return { graph, addSet, layerOf, place, using, drawsVariant };
}

describe('the layers an arriving font redraws', () => {
  it('are the texts that name it and the instances that draw one', () => {
    const { graph, addSet, place, using } = page();
    const named = text('Name', NAMED.family);
    const other = text('Other', OTHER.family);
    const label = text('Label', NAMED.family);
    graph.addNode(named);
    graph.addNode(other);
    addSet('button', [label]);
    addSet('plain', [text('Plain', OTHER.family)]);
    const button = place('button');
    const plain = place('plain');

    expect(new Set(using(NAMED))).toEqual(
      new Set([named.id, label.id, button.id]),
    );
    expect(using(OTHER)).toContain(plain.id);
    expect(using(OTHER)).not.toContain(button.id);
  });

  it('follow a text whose font changes between two searches', () => {
    const { graph, using } = page();
    const node = text('Name', NAMED.family);
    graph.addNode(node);
    expect(using(NAMED)).toEqual([node.id]);

    graph.editTextBody(node.id, (body) =>
      body.applyMark('fontFamily', OTHER.family),
    );

    expect(using(NAMED)).toEqual([]);
    expect(using(OTHER)).toEqual([node.id]);
  });

  it('include an instance that names the font only in an override', () => {
    const { addSet, place, using } = page();
    addSet('plain', [text('Plain', OTHER.family)]);
    place('plain');
    const restyled = place('plain', [
      {
        layerPath: [LABEL],
        property: { kind: 'text-field', field: 'fontFamily' },
        value: { kind: 'value', value: NAMED.family },
      },
    ]);

    expect(using(NAMED)).toEqual([restyled.id]);
  });

  it('include an instance whose nested component names the font', () => {
    const { addSet, layerOf, place, using } = page();
    addSet('icon', [text('Icon', NAMED.family)]);
    addSet('card', [layerOf('icon')]);
    const card = place('card');

    expect(using(NAMED)).toContain(card.id);
  });

  it('include an instance that swaps a nested component for one that names it', () => {
    const { addSet, layerOf, place, using } = page();
    addSet('plain', [text('Plain', OTHER.family)]);
    addSet('icon', [text('Icon', NAMED.family)]);
    addSet('card', [layerOf('plain')]);
    const kept = place('card');
    const swapped = place('card', [
      {
        layerPath: [INNER],
        property: {
          kind: 'component-field',
          component: 'instance',
          path: ['componentSetId'],
        },
        value: { kind: 'value', value: 'icon' },
      },
      {
        layerPath: [INNER],
        property: {
          kind: 'component-field',
          component: 'instance',
          path: ['variantId'],
        },
        value: { kind: 'value', value: 'icon-variant' },
      },
    ]);

    expect(using(NAMED)).toContain(swapped.id);
    expect(using(NAMED)).not.toContain(kept.id);
  });

  it('include an instance whose slot property picks a component that names it', () => {
    const { graph, addSet, layerOf, place, using } = page();
    addSet('plain', [text('Plain', OTHER.family)]);
    addSet('icon', [text('Icon', NAMED.family)]);
    addSet('card', [
      layerOf('plain', { componentPropertyRefs: { mainComponent: 'slot' } }),
    ]);
    graph.updateComponent('card', 'componentPropertyDefs', {
      definitions: [
        {
          id: 'slot',
          name: 'Slot',
          type: 'instanceSwap',
          defaultValue: 'plain',
        },
      ],
    });
    const kept = place('card');
    const swapped = place('card');
    graph.updateComponent(swapped.id, 'componentProperties', {
      values: { slot: 'icon' },
    });

    expect(using(NAMED)).toContain(swapped.id);
    expect(using(NAMED)).not.toContain(kept.id);
  });

  it('include an instance that fills an empty text, which takes the default font', () => {
    const { addSet, place, using } = page();
    addSet('field', [text('', OTHER.family)]);
    place('field');
    const filled = place('field', [
      {
        layerPath: [LABEL],
        property: { kind: 'text-field', field: 'content' },
        value: { kind: 'value', value: 'Typed' },
      },
    ]);

    expect(
      using({
        family: DEFAULT_FONT_FAMILY,
        weight: DEFAULT_FONT_WEIGHT,
        italic: false,
      }),
    ).toEqual([filled.id]);
  });
});

describe('the search for them', () => {
  it('lays out no instance of a component that cannot name the font', () => {
    const { addSet, layerOf, place, using, drawsVariant } = page();
    addSet('icon', [text('Icon', OTHER.family)]);
    addSet('card', [text('Card', OTHER.family), layerOf('icon')]);
    for (let i = 0; i < 5; i++)
      place('card', [
        {
          layerPath: [LABEL],
          property: { kind: 'text-field', field: 'content' },
          value: { kind: 'value', value: `Card ${i}` },
        },
      ]);

    expect(using(NAMED)).toEqual([]);
    expect(drawsVariant).not.toHaveBeenCalled();
  });

  it('reads a text once until it changes', () => {
    const { graph, using } = page();
    const node = text('Name', NAMED.family);
    graph.addNode(node);
    using(NAMED);
    const read = vi.spyOn(
      graph.getNode(node.id)!.components.text!.doc,
      'toArray',
    );

    expect(using(OTHER)).toEqual([]);
    expect(using(NAMED)).toEqual([node.id]);
    expect(read).not.toHaveBeenCalled();
  });
});
