import { describe, expect, it } from 'vitest';
import { createNode } from '../../src/nodes/factory';
import { cloneNode } from '../../src/nodes/clone';
import { prepareDuplicateForest } from '../../src/operations/duplicateNodes';
import {
  componentLayerId,
  variantAxisId,
  type VariantAxis,
} from '../../src/scene/componentIdentity';
import { deepCloneSubtree } from '../../src/scene/componentHelpers';
import { createStandaloneSceneGraph } from '../../src/testing';

function componentFamily() {
  const graph = createStandaloneSceneGraph();
  const containerId = componentLayerId('logical-container');
  const labelId = componentLayerId('logical-label');
  const set = createNode('frame', {
    transform: { x: 0, y: 0, width: 300, height: 200, rotation: 0 },
    componentSet: { defaultVariantId: 'pending', variantAxes: [] },
  });
  graph.addNode(set);

  for (const name of ['Default', 'Hover']) {
    const variant = createNode('frame', {
      transform: { x: 0, y: 0, width: 120, height: 80, rotation: 0 },
      componentVariant: { coordinates: {} },
    });
    variant.name = name;
    graph.addNode(variant, set.id);

    const container = createNode('frame', {
      transform: { x: 0, y: 0, width: 120, height: 80, rotation: 0 },
      componentLayer: { id: containerId },
    });
    graph.addNode(container, variant.id);

    const label = createNode('text', {
      transform: { x: 8, y: 8, width: 80, height: 24, rotation: 0 },
      componentLayer: { id: labelId },
    });
    graph.addNode(label, container.id);
  }

  const firstVariantId = graph.getChildIds(set.id)[0]!;
  graph.updateComponent(set.id, 'componentSet', {
    defaultVariantId: firstVariantId,
    variantAxes: [],
  });
  return { graph, set, containerId, labelId };
}

function logicalLayerIds(nodes: ReturnType<typeof deepCloneSubtree>) {
  return nodes.flatMap((node) =>
    node.components.componentLayer ? [node.components.componentLayer.id] : [],
  );
}

describe('component-aware clone modes', () => {
  it('deep-clones normalized override values and binding metadata', () => {
    const source = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      instanceOverrides: {
        properties: [
          {
            layerPath: [],
            property: {
              kind: 'component-field',
              component: 'fills',
              path: ['fills'],
            },
            value: { kind: 'value', value: [] },
          },
          {
            layerPath: [],
            property: {
              kind: 'component-field',
              component: 'transform',
              path: ['width'],
            },
            value: {
              kind: 'value',
              value: 100,
              valueSource: {
                source: '{size.width}',
                modifier: {
                  type: 'alpha',
                  value: '50%',
                  space: 'srgb',
                },
              },
            },
          },
        ],
      },
    });

    const cloned = cloneNode(source, 'variant');
    const sourceProperties = source.components.instanceOverrides!.properties;
    const clonedProperties = cloned.components.instanceOverrides!.properties;

    expect(clonedProperties).toEqual(sourceProperties);
    expect(clonedProperties).not.toBe(sourceProperties);
    expect(clonedProperties[0]!.value).not.toBe(sourceProperties[0]!.value);
    expect(clonedProperties[1]!.value).not.toBe(sourceProperties[1]!.value);
    expect(
      clonedProperties[1]!.value.kind === 'value'
        ? clonedProperties[1]!.value.valueSource
        : undefined,
    ).not.toBe(
      sourceProperties[1]!.value.kind === 'value'
        ? sourceProperties[1]!.value.valueSource
        : undefined,
    );
  });

  it('copies a component whose property lists no values', () => {
    const { set } = componentFamily();
    const property = { id: 'state', name: 'State' } as unknown as VariantAxis;
    set.components.componentSet!.variantAxes = [property];

    expect(
      cloneNode(set, 'independent').components.componentSet?.variantAxes,
    ).toEqual([{ ...property, values: [], defaultValue: 'Default' }]);
  });

  it('copies the properties of a component, not the list they share', () => {
    const { set } = componentFamily();
    const property = {
      id: variantAxisId('state'),
      name: 'State',
      values: ['Default', 'Hover'],
      defaultValue: 'Default',
    };
    set.components.componentSet!.variantAxes = [property];

    const [copy] = cloneNode(set, 'independent').components.componentSet!
      .variantAxes;

    expect(copy).toEqual(property);
    expect(copy).not.toBe(property);
    expect(copy!.values).not.toBe(property.values);
  });

  it('variant cloning preserves every logical layer identity', () => {
    const { graph, set, containerId, labelId } = componentFamily();

    const clones = deepCloneSubtree(graph, set.id, 'variant');

    expect(logicalLayerIds(clones)).toEqual([
      containerId,
      labelId,
      containerId,
      labelId,
    ]);
  });

  it('independent cloning remaps every logical identity once for the whole subtree', () => {
    const { graph, set, containerId, labelId } = componentFamily();

    const prepared = prepareDuplicateForest(graph, [set.id]);
    if (!prepared.ok) throw new Error(`prepare failed: ${prepared.error.kind}`);
    const materialized = prepared.prepared.materialize(graph, new Map());
    if (!materialized.ok) {
      throw new Error(`materialize failed: ${materialized.error.kind}`);
    }
    const [clonedSetId] = materialized.rootIds;
    const clones = [
      graph.getNode(clonedSetId!)!,
      ...graph.getDescendants(clonedSetId!),
    ];
    const ids = logicalLayerIds(clones);

    expect(ids).toHaveLength(4);
    expect(ids[0]).toBe(ids[2]);
    expect(ids[1]).toBe(ids[3]);
    expect(ids[0]).not.toBe(ids[1]);
    expect(ids).not.toContain(containerId);
    expect(ids).not.toContain(labelId);
  });

  it('independent cloning scopes equal persisted ids to their owning component family', () => {
    const graph = createStandaloneSceneGraph();
    const wrapper = createNode('frame', {
      transform: { x: 0, y: 0, width: 400, height: 200, rotation: 0 },
    });
    graph.addNode(wrapper);
    const sharedPersistedId = componentLayerId('valid-in-each-family');

    for (let index = 0; index < 2; index++) {
      const set = createNode('frame', {
        transform: {
          x: index * 200,
          y: 0,
          width: 180,
          height: 100,
          rotation: 0,
        },
        componentSet: { defaultVariantId: 'pending', variantAxes: [] },
      });
      graph.addNode(set, wrapper.id);
      const variant = createNode('frame', {
        transform: { x: 0, y: 0, width: 180, height: 100, rotation: 0 },
        componentVariant: { coordinates: {} },
      });
      graph.addNode(variant, set.id);
      const layer = createNode('rect', {
        transform: { x: 0, y: 0, width: 40, height: 40, rotation: 0 },
        componentLayer: { id: sharedPersistedId },
      });
      graph.addNode(layer, variant.id);
      graph.updateComponent(set.id, 'componentSet', {
        defaultVariantId: variant.id,
        variantAxes: [],
      });
    }

    const clones = deepCloneSubtree(graph, wrapper.id, 'independent');
    const clonedIds = logicalLayerIds(clones);

    expect(clonedIds).toHaveLength(2);
    expect(clonedIds[0]).not.toBe(sharedPersistedId);
    expect(clonedIds[1]).not.toBe(sharedPersistedId);
    expect(clonedIds[0]).not.toBe(clonedIds[1]);
  });
});
