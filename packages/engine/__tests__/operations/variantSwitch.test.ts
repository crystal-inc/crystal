import { describe, expect, it } from 'vitest';
import {
  componentLayerId,
  normalizeInstancePropertyOverrides,
  type ComponentIndexReader,
  type ComponentLayerPath,
  type InstancePropertyOverride,
} from '../../src/scene';
import {
  createSetPropertyIntent,
  createSwitchVariantIntent,
  planEditIntent,
  planEditIntents,
  type PlannedEditIntent,
  type PlannedVariantSwitchWrite,
} from '../../src/operations';
import { createStandaloneSceneGraph, createTestNode } from '../../src/testing';
import { DEFAULT_FLEX_LAYOUT } from '../../src/layout';

const PAGE_ID = 'page';
const LABEL = componentLayerId('label');
const OLD_ONLY = componentLayerId('old-only');
const NESTED = componentLayerId('nested');
const NESTED_LABEL = componentLayerId('nested-label');

function pathKey(path: ComponentLayerPath): string {
  return JSON.stringify(path);
}

function fixture() {
  const graph = createStandaloneSceneGraph();
  const sets = new Map<string, ReturnType<typeof createTestNode>>();
  const variants = new Map<string, ReturnType<typeof createTestNode>>();
  const layers = new Map<string, ReturnType<typeof createTestNode>>();

  const addSet = (id: string, defaultVariantId: string) => {
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId, variantAxes: [] },
    });
    set.id = id;
    graph.addNode(set);
    sets.set(id, set);
    return set;
  };
  const addVariant = (
    setId: string,
    id: string,
    size: { width: number; height: number },
  ) => {
    const variant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
      transform: {
        x: 0,
        y: 0,
        width: size.width,
        height: size.height,
        rotation: 0,
      },
    });
    variant.id = id;
    graph.addNode(variant, setId);
    variants.set(`${setId}:${id}`, variant);
    return variant;
  };
  const addLayer = (
    setId: string,
    variantId: string,
    path: ComponentLayerPath,
    node: ReturnType<typeof createTestNode>,
    parentId = variantId,
  ) => {
    node.id = `${variantId}:${pathKey(path)}`;
    graph.addNode(node, parentId);
    layers.set(`${setId}:${variantId}:${pathKey(path)}`, node);
    return node;
  };

  const components: ComponentIndexReader = {
    resolveComponentSet: ({ pageId, nodeId }) => {
      const node = pageId === PAGE_ID ? sets.get(nodeId) : undefined;
      return node === undefined
        ? undefined
        : { address: { pageId, nodeId }, node, scene: graph };
    },
    getComponentSet: ({ pageId, nodeId }) =>
      pageId === PAGE_ID ? sets.get(nodeId) : undefined,
    getVariant: ({ pageId, componentSetId, variantId }) =>
      pageId === PAGE_ID
        ? variants.get(`${componentSetId}:${variantId}`)
        : undefined,
    getVariantLayer: ({ pageId, componentSetId, variantId, layerPath }) =>
      pageId === PAGE_ID
        ? layers.get(`${componentSetId}:${variantId}:${pathKey(layerPath)}`)
        : undefined,
    getInstances: () => [],
  };

  const set = addSet('set', 'small');
  const small = addVariant(set.id, 'small', { width: 100, height: 60 });
  const large = addVariant(set.id, 'large', { width: 240, height: 120 });
  addLayer(
    set.id,
    small.id,
    [LABEL],
    createTestNode('text', { componentLayer: { id: LABEL } }),
  );
  addLayer(
    set.id,
    large.id,
    [LABEL],
    createTestNode('text', { componentLayer: { id: LABEL } }),
  );
  addLayer(
    set.id,
    small.id,
    [OLD_ONLY],
    createTestNode('rect', { componentLayer: { id: OLD_ONLY } }),
  );

  const instance = createTestNode('frame', {
    instance: { componentSetId: set.id, variantId: small.id },
    transform: {
      x: 640,
      y: 480,
      width: 100,
      height: 60,
      rotation: 15,
    },
    instanceOverrides: { properties: [] },
  });
  instance.id = 'instance';
  graph.addNode(instance);

  return {
    graph,
    components,
    sets,
    variants,
    layers,
    addSet,
    addVariant,
    addLayer,
    instance,
    small,
    large,
  };
}

function variantWriteOf(plan: PlannedEditIntent): PlannedVariantSwitchWrite {
  if (plan.write.kind !== 'instance-source-switch') {
    throw new Error('expected an instance-source-switch write');
  }
  return plan.write;
}

function overridesOf(
  plan: PlannedEditIntent,
): readonly InstancePropertyOverride[] {
  return variantWriteOf(plan).overrides;
}

describe('variant switch planning', () => {
  it('switches and adopts size through a page-qualified component source', () => {
    const consumer = createStandaloneSceneGraph();
    const source = createStandaloneSceneGraph();
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: 'small', variantAxes: [] },
    });
    set.id = 'set';
    source.addNode(set);
    const small = createTestNode('frame', {
      componentVariant: { coordinates: {} },
      transform: { x: 0, y: 0, width: 100, height: 60, rotation: 0 },
    });
    small.id = 'small';
    source.addNode(small, set.id);
    const large = createTestNode('frame', {
      componentVariant: { coordinates: {} },
      transform: { x: 0, y: 0, width: 240, height: 120, rotation: 73 },
    });
    large.id = 'large';
    source.addNode(large, set.id);
    const instance = createTestNode('frame', {
      instance: { componentSetId: set.id, variantId: small.id },
      transform: { x: 50, y: 80, width: 100, height: 60, rotation: 15 },
      instanceOverrides: { properties: [] },
    });
    instance.id = 'instance';
    consumer.addNode(instance);
    const components: ComponentIndexReader = {
      resolveComponentSet: ({ pageId, nodeId }) =>
        pageId === 'consumer' && nodeId === set.id
          ? {
              address: { pageId: 'source', nodeId },
              node: set,
              scene: source,
            }
          : undefined,
      getComponentSet: ({ pageId, nodeId }) =>
        pageId === 'source' && nodeId === set.id ? set : undefined,
      getVariant: ({ pageId, componentSetId, variantId }) =>
        pageId === 'source' && componentSetId === set.id
          ? source.getNode(variantId)
          : undefined,
      getVariantLayer: () => undefined,
      getInstances: () => [],
    };

    const result = planEditIntent(
      { pageId: 'consumer', graph: consumer, components },
      createSwitchVariantIntent(
        { kind: 'node', nodeId: instance.id },
        large.id,
      ),
    );

    if (!result.ok || result.plan === null) {
      throw new Error('expected a cross-page switch plan');
    }
    expect(result.plan.write).toMatchObject({
      kind: 'instance-source-switch',
      rootVariantId: large.id,
      rootSize: { width: 240, height: 120 },
    });
    expect(result.plan.effectiveNode.components.transform).toMatchObject({
      x: 50,
      y: 80,
      rotation: 15,
    });
  });

  it.each([
    ['property before switch', false],
    ['property after switch', true],
  ] as const)(
    'composes a surviving %s against the projected root instance',
    (_name, switchFirst) => {
      const { graph, components, instance, large } = fixture();
      const oldOnlyOverride: InstancePropertyOverride = {
        layerPath: [OLD_ONLY],
        property: { kind: 'node-field', field: 'name' },
        value: { kind: 'value', value: 'Old only' },
      };
      graph.updateComponent(instance.id, 'instanceOverrides', {
        properties: [oldOnlyOverride],
      });
      const property = createSetPropertyIntent(
        {
          kind: 'instance-layer',
          instanceId: instance.id,
          layerPath: [LABEL],
        },
        {
          kind: 'component-field',
          component: 'appearance',
          path: ['opacity'],
        },
        0.5,
      );
      const switching = createSwitchVariantIntent(
        { kind: 'node', nodeId: instance.id },
        large.id,
      );

      const result = planEditIntents(
        { pageId: PAGE_ID, graph, components },
        switchFirst ? [switching, property] : [property, switching],
      );

      if (!result.ok) throw new Error('expected a composed batch');
      const finalWrite = result.plans.at(-1)?.write;
      const overrides =
        finalWrite?.kind === 'instance-source-switch'
          ? finalWrite.overrides
          : finalWrite?.kind === 'instance-property-override'
            ? finalWrite.properties
            : undefined;
      expect(overrides).toEqual([
        expect.objectContaining({
          layerPath: [LABEL],
          property: {
            kind: 'component-field',
            component: 'appearance',
            path: ['opacity'],
          },
          value: { kind: 'value', value: 0.5 },
        }),
      ]);
    },
  );

  it('composes repeated root switches against the projected variant', () => {
    const { graph, components, instance, small, large } = fixture();

    const result = planEditIntents({ pageId: PAGE_ID, graph, components }, [
      createSwitchVariantIntent(
        { kind: 'node', nodeId: instance.id },
        large.id,
      ),
      createSwitchVariantIntent(
        { kind: 'node', nodeId: instance.id },
        small.id,
      ),
    ]);

    if (!result.ok) throw new Error('expected a composed switch batch');
    expect(result.plans).toHaveLength(2);
    expect(result.plans.at(-1)?.write).toMatchObject({
      kind: 'instance-source-switch',
      rootVariantId: small.id,
      rootSize: { width: 100, height: 60 },
    });
  });

  it('preserves placement and valid overrides while adopting an untouched incoming size', () => {
    const { graph, components, instance, small, large } = fixture();
    for (const variant of [small, large]) {
      graph.updateComponent(variant.id, 'children', {
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          sizing: { horizontal: 'fixed', vertical: 'fixed' },
        },
      });
    }
    instance.components.instanceOverrides = {
      properties: [
        {
          layerPath: [],
          property: {
            kind: 'component-field',
            component: 'appearance',
            path: ['opacity'],
          },
          value: { kind: 'value', value: 0.6 },
        },
        {
          layerPath: [LABEL],
          property: { kind: 'text-field', field: 'content' },
          value: { kind: 'value', value: 'Buy now' },
        },
        {
          layerPath: [],
          property: {
            kind: 'component-field',
            component: 'children',
            path: ['flexLayout', 'padding', 'left'],
          },
          value: { kind: 'value', value: 24 },
        },
        {
          layerPath: [OLD_ONLY],
          property: { kind: 'node-field', field: 'name' },
          value: { kind: 'value', value: 'Old only' },
        },
      ],
    };
    graph.updateComponent(instance.id, 'instanceOverrides', {
      properties: instance.components.instanceOverrides.properties,
    });

    const result = planEditIntent(
      { pageId: PAGE_ID, graph, components },
      createSwitchVariantIntent(
        { kind: 'node', nodeId: instance.id },
        large.id,
      ),
    );

    if (!result.ok || result.plan === null) {
      throw new Error('expected an instance-source-switch plan');
    }
    expect(result.plan.write).toMatchObject({
      kind: 'instance-source-switch',
      rootInstanceId: instance.id,
      rootVariantId: large.id,
      rootSize: { width: 240, height: 120 },
    });
    expect(result.plan.effectiveNode.components.transform).toMatchObject({
      x: 640,
      y: 480,
      width: 240,
      height: 120,
      rotation: 15,
    });
    // Stored overrides read back in canonical address order.
    expect(overridesOf(result.plan)).toEqual(
      normalizeInstancePropertyOverrides([
        instance.components.instanceOverrides.properties[0]!,
        instance.components.instanceOverrides.properties[1]!,
        instance.components.instanceOverrides.properties[2]!,
      ]),
    );
  });

  it.each([
    {
      name: 'an explicit size value',
      value: { kind: 'value' as const, value: 100 },
    },
    {
      name: 'a bound size whose resolved value equals the outgoing variant',
      value: {
        kind: 'value' as const,
        value: 100,
        valueSource: { source: '{card.width}' },
      },
    },
  ])('preserves the whole box when it owns $name', ({ value }) => {
    const { graph, components, instance, large } = fixture();
    instance.components.instanceOverrides = {
      properties: [
        {
          layerPath: [],
          property: {
            kind: 'component-field',
            component: 'transform',
            path: ['width'],
          },
          value,
        },
      ],
    };
    graph.updateComponent(instance.id, 'instanceOverrides', {
      properties: instance.components.instanceOverrides.properties,
    });

    const result = planEditIntent(
      { pageId: PAGE_ID, graph, components },
      createSwitchVariantIntent(
        { kind: 'node', nodeId: instance.id },
        large.id,
      ),
    );

    if (!result.ok || result.plan === null) {
      throw new Error('expected an instance-source-switch plan');
    }
    expect(result.plan.write).toMatchObject({
      kind: 'instance-source-switch',
      rootInstanceId: instance.id,
      rootVariantId: large.id,
    });
    expect(result.plan.write).not.toHaveProperty('rootSize');
    expect(result.plan.effectiveNode.components.transform).toMatchObject({
      x: 640,
      y: 480,
      width: 100,
      height: 60,
      rotation: 15,
    });
    expect(overridesOf(result.plan)).toHaveLength(2);
    expect(overridesOf(result.plan)).toEqual(
      expect.arrayContaining([
        instance.components.instanceOverrides.properties[0],
        expect.objectContaining({
          layerPath: [],
          property: {
            kind: 'component-field',
            component: 'transform',
            path: ['height'],
          },
          value: { kind: 'value', value: 60 },
        }),
      ]),
    );
  });

  it('switches a nested instance and keeps only overrides whose full nested path survives', () => {
    const fixtureValue = fixture();
    const { graph, components, instance, small, addSet, addVariant, addLayer } =
      fixtureValue;
    const nestedSet = addSet('nested-set', 'nested-a');
    const nestedA = addVariant(nestedSet.id, 'nested-a', {
      width: 20,
      height: 20,
    });
    const nestedB = addVariant(nestedSet.id, 'nested-b', {
      width: 32,
      height: 32,
    });
    addLayer(
      nestedSet.id,
      nestedA.id,
      [NESTED_LABEL],
      createTestNode('text', { componentLayer: { id: NESTED_LABEL } }),
    );
    addLayer(
      nestedSet.id,
      nestedB.id,
      [NESTED_LABEL],
      createTestNode('text', { componentLayer: { id: NESTED_LABEL } }),
    );
    const nestedSource = createTestNode('frame', {
      componentLayer: { id: NESTED },
      instance: {
        componentSetId: nestedSet.id,
        variantId: nestedA.id,
      },
      transform: { x: 8, y: 8, width: 20, height: 20, rotation: 0 },
    });
    addLayer(
      fixtureValue.sets.get('set')!.id,
      small.id,
      [NESTED],
      nestedSource,
    );
    instance.components.instanceOverrides = {
      properties: [
        {
          layerPath: [LABEL],
          property: { kind: 'text-field', field: 'content' },
          value: { kind: 'value', value: 'Outer label' },
        },
        {
          layerPath: [NESTED, NESTED_LABEL],
          property: { kind: 'text-field', field: 'content' },
          value: { kind: 'value', value: 'Nested label' },
        },
        {
          layerPath: [NESTED, componentLayerId('missing')],
          property: { kind: 'node-field', field: 'name' },
          value: { kind: 'value', value: 'Missing' },
        },
      ],
    };
    graph.updateComponent(instance.id, 'instanceOverrides', {
      properties: instance.components.instanceOverrides.properties,
    });

    const result = planEditIntent(
      { pageId: PAGE_ID, graph, components },
      createSwitchVariantIntent(
        {
          kind: 'instance-layer',
          instanceId: instance.id,
          layerPath: [NESTED],
        },
        nestedB.id,
      ),
    );

    if (!result.ok || result.plan === null) {
      throw new Error('expected a nested instance-source-switch plan');
    }
    expect(result.plan.write).toMatchObject({
      kind: 'instance-source-switch',
      rootInstanceId: instance.id,
      targetLayerPath: [NESTED],
    });
    expect(result.plan.write).not.toHaveProperty('rootVariantId');
    expect(overridesOf(result.plan)).toEqual(
      expect.arrayContaining([
        instance.components.instanceOverrides.properties[0],
        instance.components.instanceOverrides.properties[1],
        expect.objectContaining({
          layerPath: [NESTED],
          property: {
            kind: 'component-field',
            component: 'instance',
            path: ['variantId'],
          },
          value: { kind: 'value', value: nestedB.id },
        }),
      ]),
    );
    expect(result.plan.effectiveNode.components.transform).toMatchObject({
      width: 32,
      height: 32,
    });
    expect(
      overridesOf(result.plan).some(
        ({ property }) =>
          property.kind === 'component-field' &&
          property.component === 'instance' &&
          property.path[0] === 'componentSetId',
      ),
    ).toBe(false);
    expect(
      overridesOf(result.plan).some(
        ({ layerPath }) => layerPath.length === 2 && layerPath[1] === 'missing',
      ),
    ).toBe(false);
  });

  it('keeps untouched nested size inherited when switching there and back', () => {
    const fixtureValue = fixture();
    const { graph, components, instance, small, addSet, addVariant, addLayer } =
      fixtureValue;
    const nestedSet = addSet('nested-set', 'nested-a');
    const nestedA = addVariant(nestedSet.id, 'nested-a', {
      width: 20,
      height: 20,
    });
    const nestedB = addVariant(nestedSet.id, 'nested-b', {
      width: 32,
      height: 32,
    });
    addLayer(
      fixtureValue.sets.get('set')!.id,
      small.id,
      [NESTED],
      createTestNode('frame', {
        componentLayer: { id: NESTED },
        instance: {
          componentSetId: nestedSet.id,
          variantId: nestedA.id,
        },
        transform: { x: 8, y: 8, width: 20, height: 20, rotation: 0 },
      }),
    );
    const target = {
      kind: 'instance-layer' as const,
      instanceId: instance.id,
      layerPath: [NESTED],
    };

    const there = planEditIntents({ pageId: PAGE_ID, graph, components }, [
      createSwitchVariantIntent(target, nestedB.id),
      createSwitchVariantIntent(target, nestedA.id),
    ]);

    if (!there.ok) throw new Error('expected a composed nested switch');
    expect(there.plans).toHaveLength(2);
    expect(there.plans[0]?.effectiveNode.components.transform).toMatchObject({
      width: 32,
      height: 32,
    });
    expect(there.plans[1]?.effectiveNode.components.transform).toMatchObject({
      width: 20,
      height: 20,
    });
    for (const plan of there.plans) {
      expect(overridesOf(plan)).not.toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            layerPath: [NESTED],
            property: expect.objectContaining({ component: 'transform' }),
          }),
        ]),
      );
    }
  });

  it('does not resurrect an absent-path override when switching back', () => {
    const { graph, components, instance, small, large } = fixture();
    const oldOnlyOverride: InstancePropertyOverride = {
      layerPath: [OLD_ONLY],
      property: { kind: 'node-field', field: 'name' },
      value: { kind: 'value', value: 'Old only' },
    };
    graph.updateComponent(instance.id, 'instanceOverrides', {
      properties: [oldOnlyOverride],
    });

    const first = planEditIntent(
      { pageId: PAGE_ID, graph, components },
      createSwitchVariantIntent(
        { kind: 'node', nodeId: instance.id },
        large.id,
      ),
    );
    if (!first.ok || first.plan === null) {
      throw new Error('expected the first switch plan');
    }
    const firstWrite = variantWriteOf(first.plan);
    graph.updateComponent(instance.id, 'instance', {
      variantId: firstWrite.rootVariantId!,
    });
    if (firstWrite.rootSize) {
      graph.updateComponent(instance.id, 'transform', firstWrite.rootSize);
    }
    graph.updateComponent(instance.id, 'instanceOverrides', {
      properties: firstWrite.overrides,
    });

    const back = planEditIntent(
      { pageId: PAGE_ID, graph, components },
      createSwitchVariantIntent(
        { kind: 'node', nodeId: instance.id },
        small.id,
      ),
    );
    if (!back.ok || back.plan === null) {
      throw new Error('expected the switch-back plan');
    }
    expect(overridesOf(back.plan)).not.toContainEqual(oldOnlyOverride);
  });
});
