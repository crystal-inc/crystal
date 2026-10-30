import { describe, expect, it } from 'vitest';
import {
  createSetPropertyIntent,
  createSwitchComponentIntent,
  planEditIntent,
  planEditIntents,
} from '../../src/operations';
import {
  componentLayerId,
  type ComponentIndexReader,
  type ComponentLayerPath,
} from '../../src/scene';
import { createStandaloneSceneGraph, createTestNode } from '../../src/testing';

const CONSUMER_PAGE = 'consumer';
const SOURCE_PAGE = 'library';
const OLD_LABEL = componentLayerId('old-label');
const SHARED_LABEL = componentLayerId('shared-label');
const NESTED_INSTANCE = componentLayerId('nested-instance');

function fixture() {
  const consumer = createStandaloneSceneGraph();
  const source = createStandaloneSceneGraph();
  const sets = new Map<string, ReturnType<typeof createTestNode>>();
  const variants = new Map<string, ReturnType<typeof createTestNode>>();
  const layers = new Map<string, ReturnType<typeof createTestNode>>();

  const key = (...parts: readonly unknown[]) => JSON.stringify(parts);
  const addSet = (id: string, defaultVariantId: string) => {
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId, variantAxes: [] },
    });
    set.id = id;
    source.addNode(set);
    sets.set(id, set);
    return set;
  };
  const addVariant = (
    setId: string,
    id: string,
    size: { readonly width: number; readonly height: number },
    rotation = 0,
  ) => {
    const variant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
      transform: { x: 0, y: 0, ...size, rotation },
    });
    variant.id = id;
    source.addNode(variant, setId);
    variants.set(key(setId, id), variant);
    return variant;
  };
  const addLayer = (
    setId: string,
    variantId: string,
    path: ComponentLayerPath,
    layer = createTestNode('text', {
      componentLayer: { id: path.at(-1)! },
    }),
  ) => {
    layer.id = `${variantId}:${path.join('/')}`;
    source.addNode(layer, variantId);
    layers.set(key(setId, variantId, path), layer);
    return layer;
  };

  const oldSet = addSet('old-set', 'old-variant');
  const oldVariant = addVariant(oldSet.id, 'old-variant', {
    width: 100,
    height: 60,
  });
  addLayer(oldSet.id, oldVariant.id, [OLD_LABEL]);
  addLayer(oldSet.id, oldVariant.id, [SHARED_LABEL]);

  const newSet = addSet('new-set', 'new-variant');
  const newVariant = addVariant(
    newSet.id,
    'new-variant',
    {
      width: 240,
      height: 120,
    },
    73,
  );
  addLayer(newSet.id, newVariant.id, [SHARED_LABEL]);

  const instance = createTestNode('frame', {
    instance: {
      componentSetId: oldSet.id,
      variantId: oldVariant.id,
    },
    transform: {
      x: 640,
      y: 480,
      width: 100,
      height: 60,
      rotation: 15,
    },
    instanceOverrides: {
      properties: [
        {
          layerPath: [OLD_LABEL],
          property: { kind: 'text-field', field: 'content' },
          value: { kind: 'value', value: 'removed' },
        },
        {
          layerPath: [SHARED_LABEL],
          property: { kind: 'text-field', field: 'content' },
          value: { kind: 'value', value: 'preserved' },
        },
      ],
    },
  });
  instance.id = 'instance';
  consumer.addNode(instance);

  const components: ComponentIndexReader = {
    resolveComponentSet: ({ pageId, nodeId }) => {
      if (pageId !== CONSUMER_PAGE && pageId !== SOURCE_PAGE) return undefined;
      const node = sets.get(nodeId);
      return node === undefined
        ? undefined
        : {
            address: { pageId: SOURCE_PAGE, nodeId },
            node,
            scene: source,
          };
    },
    getComponentSet: ({ pageId, nodeId }) =>
      pageId === SOURCE_PAGE ? sets.get(nodeId) : undefined,
    getVariant: ({ pageId, componentSetId, variantId }) =>
      pageId === SOURCE_PAGE
        ? variants.get(key(componentSetId, variantId))
        : undefined,
    getVariantLayer: ({ pageId, componentSetId, variantId, layerPath }) =>
      pageId === SOURCE_PAGE
        ? layers.get(key(componentSetId, variantId, layerPath))
        : undefined,
    getInstances: () => [],
  };

  return {
    consumer,
    components,
    instance,
    oldSet,
    oldVariant,
    newSet,
    newVariant,
    addSet,
    addVariant,
    addLayer,
  };
}

describe('semantic component switch planning', () => {
  it('atomically switches a root source, adopts natural size and drops stale descendant overrides', () => {
    const value = fixture();
    const result = planEditIntent(
      {
        pageId: CONSUMER_PAGE,
        graph: value.consumer,
        components: value.components,
      },
      createSwitchComponentIntent(
        { kind: 'node', nodeId: value.instance.id },
        {
          pageId: SOURCE_PAGE,
          componentSetId: value.newSet.id,
          variantId: value.newVariant.id,
        },
      ),
    );

    if (!result.ok || result.plan === null) {
      throw new Error('expected a component-source switch plan');
    }
    expect(result.plan.write).toMatchObject({
      kind: 'instance-source-switch',
      rootInstanceId: value.instance.id,
      rootComponentSetId: value.newSet.id,
      rootVariantId: value.newVariant.id,
      rootSize: { width: 240, height: 120 },
    });
    expect(result.plan.effectiveNode.components.instance).toEqual({
      componentSetId: value.newSet.id,
      variantId: value.newVariant.id,
    });
    expect(result.plan.effectiveNode.components.transform).toMatchObject({
      x: 640,
      y: 480,
      width: 240,
      height: 120,
      rotation: 15,
    });
    const write = result.plan.write;
    if (write.kind !== 'instance-source-switch') {
      throw new Error('expected an instance-source-switch write');
    }
    expect(write.overrides).toEqual([
      value.instance.components.instanceOverrides!.properties[1],
    ]);
  });

  it('rejects a variant that is not owned by the page-qualified incoming set', () => {
    const value = fixture();
    const result = planEditIntent(
      {
        pageId: CONSUMER_PAGE,
        graph: value.consumer,
        components: value.components,
      },
      createSwitchComponentIntent(
        { kind: 'node', nodeId: value.instance.id },
        {
          pageId: SOURCE_PAGE,
          componentSetId: value.newSet.id,
          variantId: value.oldVariant.id,
        },
      ),
    );

    expect(result).toEqual({
      ok: false,
      decision: { enabled: false, reason: 'unsupported' },
    });
  });

  it('stores nested source identity while inheriting its natural size', () => {
    const value = fixture();
    const nestedSet = value.addSet('nested-old-set', 'nested-old-variant');
    const nestedVariant = value.addVariant(nestedSet.id, 'nested-old-variant', {
      width: 100,
      height: 60,
    });
    value.addLayer(nestedSet.id, nestedVariant.id, [OLD_LABEL]);
    value.addLayer(nestedSet.id, nestedVariant.id, [SHARED_LABEL]);
    value.addLayer(
      value.oldSet.id,
      value.oldVariant.id,
      [NESTED_INSTANCE],
      createTestNode('frame', {
        componentLayer: { id: NESTED_INSTANCE },
        instance: {
          componentSetId: nestedSet.id,
          variantId: nestedVariant.id,
        },
        transform: {
          x: 8,
          y: 12,
          width: 100,
          height: 60,
          rotation: 0,
        },
      }),
    );
    value.consumer.updateComponent(value.instance.id, 'instanceOverrides', {
      properties: [
        ...value.instance.components.instanceOverrides!.properties,
        {
          layerPath: [NESTED_INSTANCE, OLD_LABEL],
          property: { kind: 'text-field', field: 'content' },
          value: { kind: 'value', value: 'nested removed' },
        },
        {
          layerPath: [NESTED_INSTANCE, SHARED_LABEL],
          property: { kind: 'text-field', field: 'content' },
          value: { kind: 'value', value: 'nested preserved' },
        },
      ],
    });
    const result = planEditIntent(
      {
        pageId: CONSUMER_PAGE,
        graph: value.consumer,
        components: value.components,
      },
      createSwitchComponentIntent(
        {
          kind: 'instance-layer',
          instanceId: value.instance.id,
          layerPath: [NESTED_INSTANCE],
        },
        {
          pageId: SOURCE_PAGE,
          componentSetId: value.newSet.id,
          variantId: value.newVariant.id,
        },
      ),
    );

    if (!result.ok || result.plan === null) {
      throw new Error('expected a nested component-source switch plan');
    }
    const write = result.plan.write;
    if (write.kind !== 'instance-source-switch') {
      throw new Error('expected an instance-source-switch write');
    }
    expect(write).not.toHaveProperty('rootComponentSetId');
    expect(write).not.toHaveProperty('rootVariantId');
    expect(write.overrides).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          layerPath: [NESTED_INSTANCE],
          property: {
            kind: 'component-field',
            component: 'instance',
            path: ['componentSetId'],
          },
          value: { kind: 'value', value: value.newSet.id },
        }),
        expect.objectContaining({
          layerPath: [NESTED_INSTANCE],
          property: {
            kind: 'component-field',
            component: 'instance',
            path: ['variantId'],
          },
          value: { kind: 'value', value: value.newVariant.id },
        }),
      ]),
    );
    expect(result.plan.effectiveNode.components.transform).toMatchObject({
      width: 240,
      height: 120,
    });
    expect(
      write.overrides.some(
        ({ layerPath, property }) =>
          layerPath.length === 1 &&
          layerPath[0] === NESTED_INSTANCE &&
          property.kind === 'component-field' &&
          property.component === 'transform' &&
          (property.path[0] === 'width' || property.path[0] === 'height'),
      ),
    ).toBe(false);
    expect(write.overrides).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          layerPath: [NESTED_INSTANCE, SHARED_LABEL],
          value: { kind: 'value', value: 'nested preserved' },
        }),
      ]),
    );
    expect(
      write.overrides.some(
        ({ layerPath }) => layerPath.length === 2 && layerPath[1] === OLD_LABEL,
      ),
    ).toBe(false);
  });

  it('composes a following descendant edit against the incoming component tree', () => {
    const value = fixture();
    const target = {
      kind: 'instance-layer',
      instanceId: value.instance.id,
      layerPath: [SHARED_LABEL],
    } as const;
    const result = planEditIntents(
      {
        pageId: CONSUMER_PAGE,
        graph: value.consumer,
        components: value.components,
      },
      [
        createSwitchComponentIntent(
          { kind: 'node', nodeId: value.instance.id },
          {
            pageId: SOURCE_PAGE,
            componentSetId: value.newSet.id,
            variantId: value.newVariant.id,
          },
        ),
        createSetPropertyIntent(
          target,
          {
            kind: 'component-field',
            component: 'appearance',
            path: ['opacity'],
          },
          0.5,
        ),
      ],
    );

    if (!result.ok) throw new Error('expected a composed component swap batch');
    expect(result.plans).toHaveLength(2);
    const final = result.plans[1]!.write;
    if (final.kind !== 'instance-property-override') {
      throw new Error('expected a descendant property override');
    }
    expect(final.properties).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          layerPath: [SHARED_LABEL],
          property: {
            kind: 'component-field',
            component: 'appearance',
            path: ['opacity'],
          },
          value: { kind: 'value', value: 0.5 },
        }),
      ]),
    );
  });
});
