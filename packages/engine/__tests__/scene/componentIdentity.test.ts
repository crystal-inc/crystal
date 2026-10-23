import { describe, expect, it } from 'vitest';
import { createStandaloneSceneGraph, createTestNode } from '../../src/testing';
import {
  decodeNativeSceneSnapshot,
  encodeNativeSceneSnapshot,
} from '../../src/serialization';
import { componentLayerId, variantAxisId } from '../../src/scene';
import { DEFAULT_FLEX_LAYOUT } from '../../src/layout';

describe('persistent component identity', () => {
  function addComponentSource(
    graph: ReturnType<typeof createStandaloneSceneGraph>,
  ): void {
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    });
    set.id = 'set';
    graph.addNode(set);
    const variant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
    });
    variant.id = 'variant';
    graph.addNode(variant, set.id);
  }

  it('round-trips explicit set, variant, layer, instance, and override identity', () => {
    const graph = createStandaloneSceneGraph();
    const stateAxisId = variantAxisId('axis-state');
    const labelLayerId = componentLayerId('layer-label');

    const set = createTestNode('frame', {
      componentSet: {
        defaultVariantId: 'variant-default',
        variantAxes: [
          {
            id: stateAxisId,
            name: 'State',
            values: ['Default', 'Hover'],
            defaultValue: 'Default',
          },
        ],
      },
    });
    set.id = 'set';
    graph.addNode(set);

    const variant = createTestNode('frame', {
      componentVariant: {
        coordinates: { [stateAxisId]: 'Default' },
      },
    });
    variant.id = 'variant-default';
    graph.addNode(variant, set.id);

    const label = createTestNode('text', {
      componentLayer: { id: labelLayerId },
    });
    label.id = 'label';
    graph.addNode(label, variant.id);

    const instance = createTestNode('frame', {
      instance: {
        componentSetId: set.id,
        variantId: variant.id,
      },
      instanceOverrides: {
        // Canonical address order: stored overrides read back sorted.
        properties: [
          {
            layerPath: [],
            property: {
              kind: 'component-field',
              component: 'children',
              path: ['flexLayout'],
            },
            value: {
              kind: 'value',
              value: {
                ...DEFAULT_FLEX_LAYOUT,
                distribution: { mode: 'packed', gap: 24 },
              },
            },
          },
          {
            layerPath: [labelLayerId],
            property: { kind: 'node-field', field: 'name' },
            value: { kind: 'value', value: 'Custom label' },
          },
        ],
      },
    });
    instance.id = 'instance';
    graph.addNode(instance);

    const snapshot = encodeNativeSceneSnapshot(graph, [instance.id]);

    expect(snapshot.schemaVersion).toBe(4);
    expect(snapshot.nodes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: set.id,
          components: expect.objectContaining({
            componentSet: set.components.componentSet,
          }),
        }),
        expect.objectContaining({
          id: variant.id,
          components: expect.objectContaining({
            componentVariant: variant.components.componentVariant,
          }),
        }),
        expect.objectContaining({
          id: label.id,
          components: expect.objectContaining({
            componentLayer: label.components.componentLayer,
          }),
        }),
        expect.objectContaining({
          id: instance.id,
          components: expect.objectContaining({
            instance: instance.components.instance,
            instanceOverrides: instance.components.instanceOverrides,
          }),
        }),
      ]),
    );

    const decoded = decodeNativeSceneSnapshot(snapshot);
    expect(encodeNativeSceneSnapshot(decoded, [instance.id])).toEqual(snapshot);
  });

  it('rejects the superseded snapshot version instead of migrating it', () => {
    expect(() =>
      decodeNativeSceneSnapshot({
        schemaVersion: 2,
        nodes: [],
        rootIds: [],
      }),
    ).toThrow(/unsupported native scene snapshot schemaversion/i);
  });

  it('rejects duplicate stable axis identities in one component set', () => {
    const graph = createStandaloneSceneGraph();
    const duplicateId = variantAxisId('axis-duplicate');
    const set = createTestNode('frame', {
      componentSet: {
        defaultVariantId: 'variant',
        variantAxes: [
          {
            id: duplicateId,
            name: 'Size',
            values: ['Small'],
            defaultValue: 'Small',
          },
          {
            id: duplicateId,
            name: 'State',
            values: ['Default'],
            defaultValue: 'Default',
          },
        ],
      },
    });
    set.id = 'set';
    graph.addNode(set);
    const variant = createTestNode('frame', {
      componentVariant: {
        coordinates: { [duplicateId]: 'Small' },
      },
    });
    variant.id = 'variant';
    graph.addNode(variant, set.id);

    expect(() => encodeNativeSceneSnapshot(graph, [set.id])).toThrow(
      /duplicate.*axis/i,
    );
  });

  it('rejects an override outside the canonical property vocabulary', () => {
    const graph = createStandaloneSceneGraph();
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    });
    set.id = 'set';
    graph.addNode(set);
    const variant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
    });
    variant.id = 'variant';
    graph.addNode(variant, set.id);
    const instance = createTestNode('frame', {
      instance: { componentSetId: set.id, variantId: variant.id },
      instanceOverrides: { properties: [] },
    });
    instance.id = 'instance';
    graph.addNode(instance);
    const snapshot = structuredClone(
      encodeNativeSceneSnapshot(graph, [instance.id]),
    ) as unknown as {
      nodes: Array<{
        id: string;
        components: { instanceOverrides: { properties: unknown[] } };
      }>;
    };
    snapshot.nodes.find(
      ({ id }) => id === instance.id,
    )!.components.instanceOverrides.properties = [
      {
        layerPath: [],
        property: { kind: 'plugin-private-field', field: 'anything' },
        value: true,
      },
    ];

    expect(() => decodeNativeSceneSnapshot(snapshot)).toThrow(
      /canonical property|property target/i,
    );
  });

  it('rejects the superseded bare override value instead of reading two storage models', () => {
    const graph = createStandaloneSceneGraph();
    addComponentSource(graph);
    const instance = createTestNode('frame', {
      instance: { componentSetId: 'set', variantId: 'variant' },
      instanceOverrides: {
        properties: [
          {
            layerPath: [],
            property: { kind: 'node-field', field: 'name' },
            value: { kind: 'value', value: 'Current' },
          },
        ],
      },
    });
    instance.id = 'instance';
    graph.addNode(instance);
    const snapshot = structuredClone(
      encodeNativeSceneSnapshot(graph, [instance.id]),
    ) as unknown as {
      nodes: Array<{
        id: string;
        components: { instanceOverrides: { properties: unknown[] } };
      }>;
    };
    snapshot.nodes[0]!.components.instanceOverrides.properties = [
      {
        layerPath: [],
        property: { kind: 'node-field', field: 'name' },
        value: 'Legacy',
      },
    ];

    expect(() => decodeNativeSceneSnapshot(snapshot)).toThrow(
      /instanceOverrides.*value/i,
    );
  });

  it('rejects malformed value-source metadata on an override', () => {
    const graph = createStandaloneSceneGraph();
    addComponentSource(graph);
    const instance = createTestNode('frame', {
      instance: { componentSetId: 'set', variantId: 'variant' },
      instanceOverrides: {
        properties: [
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
              valueSource: { source: '{size.width}' },
            },
          },
        ],
      },
    });
    instance.id = 'instance';
    graph.addNode(instance);
    const snapshot = structuredClone(
      encodeNativeSceneSnapshot(graph, [instance.id]),
    ) as unknown as {
      nodes: Array<{
        id: string;
        components: {
          instanceOverrides: {
            properties: Array<{ value: { valueSource: unknown } }>;
          };
        };
      }>;
    };
    snapshot.nodes[0]!.components.instanceOverrides.properties[0]!.value.valueSource =
      {
        source: 123,
      };

    expect(() => decodeNativeSceneSnapshot(snapshot)).toThrow(
      /valueSource\.source/i,
    );
  });
});
