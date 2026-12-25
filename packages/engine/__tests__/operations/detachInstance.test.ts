import { describe, expect, it } from 'vitest';
import { DEFAULT_FLEX_LAYOUT, hasAutoLayout } from '@repo/engine/layout';
import {
  createInstanceNode,
  buildTextDocFragment,
  hasComponent,
  readPlainText,
  textFragmentToPmJson,
  type PrototypeComponent,
} from '@repo/engine/nodes';
import { detachInstanceInPlace } from '@repo/engine/operations';
import {
  decodeNativeSceneSnapshot,
  encodeNativeSceneSnapshot,
} from '@repo/engine/serialization';
import {
  componentLayerId,
  ownPrototype,
  withOwnPrototype,
  type ComponentIndexReader,
  type SceneGraphLike,
} from '@repo/engine/scene';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
  createTestNode,
} from '@repo/engine/testing';
import { solidFill } from '@repo/paint';
import { uniformValue } from '@repo/shared';

const PAGE_ID = 'page';

function detach(graph: SceneGraphLike, instanceId: string) {
  return detachInstanceInPlace({
    instancePageId: PAGE_ID,
    instanceGraph: graph,
    components: createTestComponentIndex(graph, PAGE_ID),
    instanceId,
  });
}

describe('detachInstanceInPlace', () => {
  it('fails closed without mutating when occurrence layout cannot be projected', () => {
    const graph = createStandaloneSceneGraph();
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    });
    set.id = 'set';
    graph.addNode(set);
    const variant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
      children: {
        clipContent: false,
        flexLayout: {
          mode: 'flex',
          direction: 'horizontal',
          sizing: { horizontal: 'hug', vertical: 'hug' },
          alignment: { horizontal: 'start', vertical: 'start' },
          distribution: { mode: 'packed', gap: Number.NaN },
          wrap: false,
          counterAxis: { mode: 'auto' },
          stacking: 'last-on-top',
          padding: { top: 0, right: 0, bottom: 0, left: 0 },
          strokesIncludedInLayout: true,
        },
      },
    });
    variant.id = 'variant';
    graph.addNode(variant, set.id);
    const child = createTestNode('rect');
    graph.addNode(child, variant.id);
    const instance = createInstanceNode({
      transform: { x: 10, y: 20, width: 100, height: 100, rotation: 0 },
      componentSetId: set.id,
      variantId: variant.id,
    });
    instance.id = 'instance';
    graph.addNode(instance);

    expect(detach(graph, instance.id)).toMatchObject({
      code: 'detach-instance-failed',
    });
    expect(graph.getNode(instance.id)?.components.instance).toBeDefined();
    expect(graph.getChildren(instance.id)).toEqual([]);
  });

  // An instance does not run its component's interactions or start its flow, so
  // detaching it must not begin to.
  it.each([
    ['none when it has none', undefined],
    [
      'its own when it has one',
      {
        interactions: [
          {
            id: 'own',
            trigger: { kind: 'click' },
            action: { kind: 'close-overlay' },
          },
        ],
        flowStart: { name: 'Mine' },
      } satisfies PrototypeComponent,
    ],
  ])('keeps the prototype of the instance: %s', (_, own) => {
    const graph = createStandaloneSceneGraph();
    const add = (id: string, components: object, parent?: string) =>
      graph.addNode({ ...createTestNode('frame', components), id }, parent);
    add('set', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    });
    add(
      'variant',
      {
        componentVariant: { coordinates: {} },
        prototype: {
          interactions: [
            { id: 'c', trigger: { kind: 'click' }, action: { kind: 'back' } },
          ],
          flowStart: { name: 'Component flow' },
        },
      },
      'set',
    );
    const instance = createInstanceNode({
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      componentSetId: 'set',
      variantId: 'variant',
    });
    instance.id = 'instance';
    instance.components.instanceOverrides = {
      properties: withOwnPrototype([], own),
    };
    graph.addNode(instance);
    const before = ownPrototype(graph.getNode('instance')!.components);

    expect(detach(graph, 'instance')).toBeNull();

    const { components } = graph.getNode('instance')!;
    expect(components.instance).toBeUndefined();
    const after = ownPrototype(components);
    expect(after?.flowStart).toEqual(before?.flowStart);
    expect(after?.interactions.map(({ action }) => action)).toEqual(
      before?.interactions.map(({ action }) => action),
    );
  });

  it('preserves the effective source name and size when detaching an untouched instance', () => {
    const graph = createStandaloneSceneGraph();
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    });
    set.id = 'set';
    set.name = 'Current button';
    graph.addNode(set);
    const variant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
      transform: { x: 0, y: 0, width: 240, height: 120, rotation: 0 },
      children: { clipContent: false },
    });
    variant.id = 'variant';
    graph.addNode(variant, set.id);
    const instance = createInstanceNode({
      transform: { x: 200, y: 80, width: 100, height: 60, rotation: 25 },
      componentSetId: set.id,
      variantId: variant.id,
    });
    instance.id = 'instance';
    instance.name = 'Stale button';
    graph.addNode(instance);

    expect(detach(graph, instance.id)).toBeNull();

    expect(graph.getNode(instance.id)).toMatchObject({
      name: 'Current button',
      components: {
        transform: {
          x: 200,
          y: 80,
          width: 240,
          height: 120,
          rotation: 25,
        },
      },
    });
  });

  it('materializes a component whose source lives on another page', () => {
    const source = createStandaloneSceneGraph();
    const consumer = createStandaloneSceneGraph();
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    });
    set.id = 'set';
    source.addNode(set);
    const variant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
      children: { clipContent: false },
    });
    variant.id = 'variant';
    source.addNode(variant, set.id);
    const child = createTestNode('rect');
    child.id = 'source-child';
    source.addNode(child, variant.id);
    const instance = createInstanceNode({
      transform: { x: 200, y: 80, width: 100, height: 100, rotation: 0 },
      componentSetId: set.id,
      variantId: variant.id,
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
        pageId === 'source' &&
        componentSetId === set.id &&
        variantId === variant.id
          ? variant
          : undefined,
      getVariantLayer: () => undefined,
      getInstances: () => [],
    };

    expect(
      detachInstanceInPlace({
        instancePageId: 'consumer',
        instanceGraph: consumer,
        components,
        instanceId: instance.id,
      }),
    ).toBeNull();
    expect(consumer.getChildren(instance.id)).toHaveLength(1);
    expect(consumer.getChildren(instance.id)[0]?.type).toBe('rect');
  });

  it('turns an instance into a plain frame without changing what it displays', () => {
    const graph = createStandaloneSceneGraph();
    const inheritedFill = solidFill({ r: 1, g: 0.2, b: 0.27, a: 1 });
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: 'placeholder', variantAxes: [] },
    });
    graph.addNode(set);

    const variant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
      children: { clipContent: false },
      fills: { fills: [inheritedFill] },
      cornerRadius: { cornerRadius: uniformValue(12) },
    });
    graph.addNode(variant, set.id);
    graph.updateComponent(set.id, 'componentSet', {
      defaultVariantId: variant.id,
    });

    const child = createTestNode('rect');
    graph.addNode(child, variant.id);
    const instance = createInstanceNode({
      transform: { x: 240, y: 20, width: 100, height: 100, rotation: 0 },
      componentSetId: set.id,
      variantId: variant.id,
    });
    graph.addNode(instance);

    expect(detach(graph, instance.id)).toBeNull();

    const detached = graph.getNode(instance.id)!;
    expect(hasComponent(detached, 'instance')).toBe(false);
    expect(detached.components.children?.clipContent).toBe(false);
    expect(detached.components.fills?.fills).toMatchObject([inheritedFill]);
    expect(detached.components.cornerRadius?.cornerRadius).toEqual(
      uniformValue(12),
    );
    const detachedChildren = graph.getChildren(instance.id);
    expect(detachedChildren).toHaveLength(1);
    expect(detachedChildren[0]!.id).not.toBe(child.id);
    expect(detachedChildren[0]!.type).toBe('rect');
  });

  it('preserves the complete auto-layout configuration on the detached frame', () => {
    const graph = createStandaloneSceneGraph();
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: 'placeholder', variantAxes: [] },
    });
    graph.addNode(set);

    const layout = {
      ...DEFAULT_FLEX_LAYOUT,
      direction: 'vertical' as const,
      sizing: { horizontal: 'hug' as const, vertical: 'fixed' as const },
      alignment: { horizontal: 'end' as const, vertical: 'start' as const },
      distribution: { mode: 'between' as const, gap: 24 },
      padding: { top: 8, right: 12, bottom: 16, left: 20 },
      stacking: 'first-on-top' as const,
      wrap: true,
    };
    const variant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
      children: { clipContent: true, flexLayout: layout },
    });
    graph.addNode(variant, set.id);
    graph.updateComponent(set.id, 'componentSet', {
      defaultVariantId: variant.id,
    });

    const child = createTestNode('rect');
    graph.addNode(child, variant.id);
    const instance = createInstanceNode({
      transform: { x: 240, y: 20, width: 100, height: 100, rotation: 0 },
      componentSetId: set.id,
      variantId: variant.id,
    });
    graph.addNode(instance);

    expect(detach(graph, instance.id)).toBeNull();

    const detached = graph.getNode(instance.id)!;
    expect(hasComponent(detached, 'instance')).toBe(false);
    expect(hasAutoLayout(detached)).toBe(true);
    expect(detached.components.children).toEqual({
      clipContent: true,
      flexLayout: layout,
    });
  });

  it('materializes allowed occurrence layout overrides into detached geometry', () => {
    const graph = createStandaloneSceneGraph();
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    });
    set.id = 'set';
    graph.addNode(set);
    const sourceLayout = {
      ...DEFAULT_FLEX_LAYOUT,
      distribution: { mode: 'packed' as const, gap: 10 },
      padding: { top: 5, right: 5, bottom: 5, left: 5 },
    };
    const variant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
      children: {
        clipContent: false,
        flexLayout: sourceLayout,
      },
    });
    variant.id = 'variant';
    graph.addNode(variant, set.id);
    const layerId = componentLayerId('content');
    const child = createTestNode('rect', {
      componentLayer: { id: layerId },
      transform: { x: 5, y: 5, width: 20, height: 10 },
    });
    graph.addNode(child, variant.id);
    const instance = createInstanceNode({
      transform: { x: 100, y: 50, width: 30, height: 20, rotation: 0 },
      componentSetId: set.id,
      variantId: variant.id,
    });
    graph.addNode(instance);
    const overriddenLayout = {
      ...sourceLayout,
      padding: { top: 10, right: 10, bottom: 10, left: 10 },
      distribution: { mode: 'packed' as const, gap: 20 },
    };
    graph.updateComponent(instance.id, 'instanceOverrides', {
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
            value: overriddenLayout,
          },
        },
      ],
    });

    expect(detach(graph, instance.id)).toBeNull();

    const detached = graph.getNode(instance.id)!;
    expect(detached.components.transform).toMatchObject({
      x: 100,
      y: 50,
      width: 40,
      height: 30,
    });
    expect(detached.components.children?.flexLayout).toEqual(overriddenLayout);
    expect(
      graph.getChildren(instance.id)[0]?.components.transform,
    ).toMatchObject({
      x: 10,
      y: 10,
    });
  });

  it('clears instance auto-layout when the source variant has none', () => {
    const graph = createStandaloneSceneGraph();
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: 'placeholder', variantAxes: [] },
    });
    graph.addNode(set);

    const variant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
      children: { clipContent: false },
    });
    graph.addNode(variant, set.id);
    graph.updateComponent(set.id, 'componentSet', {
      defaultVariantId: variant.id,
    });

    const instance = createInstanceNode({
      transform: { x: 240, y: 20, width: 100, height: 100, rotation: 0 },
      componentSetId: set.id,
      variantId: variant.id,
    });
    graph.addNode(instance);
    graph.updateComponent(instance.id, 'children', {
      flexLayout: DEFAULT_FLEX_LAYOUT,
    });

    expect(hasAutoLayout(graph.getNode(instance.id)!)).toBe(true);
    expect(detach(graph, instance.id)).toBeNull();

    const detached = graph.getNode(instance.id)!;
    expect(hasAutoLayout(detached)).toBe(false);
    expect(detached.components.children).toEqual({
      clipContent: false,
      flexLayout: undefined,
    });
  });

  it('reports a non-instance without mutating it', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createTestNode('frame');
    graph.addNode(frame);

    expect(detach(graph, frame.id)).toMatchObject({
      code: 'not-instance',
    });
    expect(graph.getNode(frame.id)).toMatchObject(frame);
  });

  it('materializes boolean, text, and instance-swap values into the detached subtree', () => {
    const graph = createStandaloneSceneGraph();

    const addTargetSet = (name: string) => {
      const set = {
        ...createTestNode('frame', {
          componentSet: { defaultVariantId: 'placeholder', variantAxes: [] },
        }),
        name,
      };
      graph.addNode(set);
      const variant = createTestNode('frame', {
        componentVariant: { coordinates: {} },
        children: { clipContent: false },
      });
      graph.addNode(variant, set.id);
      graph.updateComponent(set.id, 'componentSet', {
        defaultVariantId: variant.id,
      });
      return { set, variant };
    };

    const originalTarget = addTargetSet('Original icon');
    const swappedTarget = addTargetSet('Swapped icon');
    const mainSet = {
      ...createTestNode('frame', {
        componentSet: { defaultVariantId: 'placeholder', variantAxes: [] },
        componentPropertyDefs: {
          definitions: [
            {
              id: 'visible-def',
              name: 'Show icon',
              type: 'boolean' as const,
              defaultValue: true,
            },
            {
              id: 'text-def',
              name: 'Label',
              type: 'text' as const,
              defaultValue: 'Default label',
            },
            {
              id: 'swap-def',
              name: 'Icon',
              type: 'instanceSwap' as const,
              defaultValue: originalTarget.set.id,
            },
          ],
        },
      }),
      name: 'Button',
    };
    graph.addNode(mainSet);
    const mainVariant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
      children: { clipContent: false },
    });
    graph.addNode(mainVariant, mainSet.id);
    graph.updateComponent(mainSet.id, 'componentSet', {
      defaultVariantId: mainVariant.id,
    });

    const icon = {
      ...createTestNode('rect', {
        componentPropertyRefs: { visible: 'visible-def' },
      }),
      name: 'Icon',
    };
    graph.addNode(icon, mainVariant.id);
    const label = {
      ...createTestNode('text', {
        componentPropertyRefs: { characters: 'text-def' },
      }),
      name: 'Label',
    };
    label.components.text!.doc = buildTextDocFragment([
      {
        attrs: { textAlign: 'center' },
        runs: [
          {
            text: 'Source label',
            marks: [
              {
                type: 'fontSize',
                attrs: { value: 24, tokenRef: null },
              },
            ],
          },
        ],
      },
    ]);
    graph.addNode(label, mainVariant.id);
    const nested = {
      ...createInstanceNode({
        transform: { x: 0, y: 0, width: 24, height: 24, rotation: 0 },
        componentSetId: originalTarget.set.id,
        variantId: originalTarget.variant.id,
      }),
      name: 'Nested icon',
    };
    nested.components.componentPropertyRefs = { mainComponent: 'swap-def' };
    graph.addNode(nested, mainVariant.id);

    const instance = createInstanceNode({
      transform: { x: 240, y: 20, width: 100, height: 100, rotation: 0 },
      componentSetId: mainSet.id,
      variantId: mainVariant.id,
    });
    instance.components.componentProperties = {
      values: {
        'visible-def': false,
        'text-def': 'Detached label',
        'swap-def': swappedTarget.set.id,
      },
    };
    graph.addNode(instance);

    expect(detach(graph, instance.id)).toBeNull();

    const detached = graph.getNode(instance.id)!;
    expect(detached.components.instance).toBeUndefined();
    expect(detached.components.componentProperties).toBeUndefined();
    const detachedChildren = graph.getDescendants(instance.id);
    const detachedIcon = detachedChildren.find(
      ({ name }) => name === 'Icon 1',
    )!;
    const detachedLabel = detachedChildren.find(
      ({ name }) => name === 'Label 1',
    )!;
    const detachedNested = detachedChildren.find(
      ({ name }) => name === 'Nested icon 1',
    )!;
    expect(detachedIcon.components.appearance.visible).toBe(false);
    expect(readPlainText(detachedLabel.components.text?.doc)).toBe(
      'Detached label',
    );
    expect(
      textFragmentToPmJson(detachedLabel.components.text!.doc),
    ).toMatchObject({
      content: [
        {
          attrs: { textAlign: 'center' },
          content: [
            {
              text: 'Detached label',
              marks: [
                {
                  type: 'fontSize',
                  attrs: { value: 24, tokenRef: null },
                },
              ],
            },
          ],
        },
      ],
    });
    expect(detachedNested.components.instance).toEqual({
      componentSetId: swappedTarget.set.id,
      variantId: swappedTarget.variant.id,
    });
    for (const child of detachedChildren) {
      expect(child.components.componentPropertyRefs).toBeUndefined();
    }

    const snapshot = encodeNativeSceneSnapshot(graph, [instance.id]);
    expect(
      encodeNativeSceneSnapshot(
        decodeNativeSceneSnapshot(snapshot),
        snapshot.rootIds,
      ),
    ).toEqual(snapshot);
  });

  it('materializes a text override when the component label starts empty', () => {
    const graph = createStandaloneSceneGraph();
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: 'placeholder', variantAxes: [] },
      componentPropertyDefs: {
        definitions: [
          {
            id: 'label',
            name: 'Label',
            type: 'text',
            defaultValue: '',
          },
        ],
      },
    });
    graph.addNode(set);
    const variant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
      children: { clipContent: false },
    });
    graph.addNode(variant, set.id);
    graph.updateComponent(set.id, 'componentSet', {
      defaultVariantId: variant.id,
    });

    const emptyLabel = createTestNode('text', {
      componentPropertyRefs: { characters: 'label' },
    });
    emptyLabel.components.text!.doc = buildTextDocFragment([{ runs: [] }]);
    graph.addNode(emptyLabel, variant.id);

    const instance = createInstanceNode({
      transform: { x: 240, y: 20, width: 100, height: 100, rotation: 0 },
      componentSetId: set.id,
      variantId: variant.id,
    });
    instance.components.componentProperties = {
      values: { label: 'Detached label' },
    };
    graph.addNode(instance);

    expect(detach(graph, instance.id)).toBeNull();

    const detachedLabel = graph
      .getDescendants(instance.id)
      .find((node) => node.type === 'text')!;
    expect(readPlainText(detachedLabel.components.text?.doc)).toBe(
      'Detached label',
    );
  });

  it('materializes canonical descendant values, collections, text, bindings, layout, and nested instance state', () => {
    const graph = createStandaloneSceneGraph();
    const nestedSet = createTestNode('frame', {
      componentSet: { defaultVariantId: 'nested-a', variantAxes: [] },
    });
    nestedSet.id = 'nested-set';
    graph.addNode(nestedSet);
    const nestedA = createTestNode('frame', {
      componentVariant: { coordinates: {} },
      children: { clipContent: false },
    });
    nestedA.id = 'nested-a';
    graph.addNode(nestedA, nestedSet.id);
    const nestedB = createTestNode('frame', {
      componentVariant: { coordinates: {} },
      children: { clipContent: false },
    });
    nestedB.id = 'nested-b';
    graph.addNode(nestedB, nestedSet.id);
    const nestedChildId = componentLayerId('nested-child');
    const nestedChild = {
      ...createTestNode('rect', {
        componentLayer: { id: nestedChildId },
      }),
      name: 'Nested child',
    };
    graph.addNode(nestedChild, nestedB.id);

    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    });
    set.id = 'set';
    graph.addNode(set);
    const variant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
      children: { clipContent: false },
    });
    variant.id = 'variant';
    graph.addNode(variant, set.id);

    const panelId = componentLayerId('panel');
    const labelId = componentLayerId('label');
    const nestedId = componentLayerId('nested');
    const fill = {
      ...solidFill({ r: 0.2, g: 0.4, b: 0.8, a: 1 }),
      referenceId: 'panel-fill',
    };
    const panel = {
      ...createTestNode('frame', {
        componentLayer: { id: panelId },
        fills: { fills: [fill] },
        children: { clipContent: false },
      }),
      name: 'Panel',
    };
    graph.addNode(panel, variant.id);
    const label = {
      ...createTestNode('text', {
        componentLayer: { id: labelId },
      }),
      name: 'Label',
    };
    label.components.text!.doc = buildTextDocFragment([
      { runs: [{ text: 'Base label', marks: [] }] },
    ]);
    graph.addNode(label, panel.id);
    const nested = {
      ...createInstanceNode({
        transform: { x: 8, y: 8, width: 20, height: 20, rotation: 0 },
        componentSetId: nestedSet.id,
        variantId: nestedA.id,
      }),
      name: 'Nested instance',
    };
    nested.components.componentLayer = { id: nestedId };
    graph.addNode(nested, variant.id);

    const instance = createInstanceNode({
      transform: { x: 240, y: 20, width: 100, height: 100, rotation: 0 },
      componentSetId: set.id,
      variantId: variant.id,
    });
    graph.addNode(instance);
    graph.updateComponent(instance.id, 'instanceOverrides', {
      properties: [
        {
          layerPath: [panelId],
          property: {
            kind: 'component-field',
            component: 'appearance',
            path: ['opacity'],
          },
          value: {
            kind: 'value',
            value: 0.5,
            valueSource: { source: '{panel.opacity}' },
          },
        },
        {
          layerPath: [panelId],
          property: {
            kind: 'component-field',
            component: 'children',
            path: ['clipContent'],
          },
          value: { kind: 'value', value: true },
        },
        {
          layerPath: [panelId],
          property: {
            kind: 'collection-item-field',
            component: 'fills',
            itemId: 'panel-fill',
            field: 'opacity',
          },
          value: { kind: 'value', value: 0.25 },
        },
        {
          layerPath: [panelId, labelId],
          property: { kind: 'text-field', field: 'content' },
          value: { kind: 'value', value: 'Detached label' },
        },
        {
          layerPath: [nestedId],
          property: {
            kind: 'component-field',
            component: 'instance',
            path: ['variantId'],
          },
          value: { kind: 'value', value: nestedB.id },
        },
        {
          layerPath: [nestedId, nestedChildId],
          property: {
            kind: 'component-field',
            component: 'appearance',
            path: ['opacity'],
          },
          value: { kind: 'value', value: 0.4 },
        },
      ],
    });

    expect(detach(graph, instance.id)).toBeNull();

    const descendants = graph.getDescendants(instance.id);
    const detachedPanel = descendants.find(({ name }) => name === 'Panel 1')!;
    const detachedLabel = descendants.find(({ name }) => name === 'Label 1')!;
    const detachedNested = descendants.find(
      ({ name }) => name === 'Nested instance 1',
    )!;
    expect(detachedPanel.components.appearance.opacity).toBe(0.5);
    expect(
      detachedPanel.components.valueSources?.sources['appearance:opacity'],
    ).toEqual({ source: '{panel.opacity}' });
    expect(detachedPanel.components.children?.clipContent).toBe(true);
    expect(detachedPanel.components.fills?.fills[0]?.opacity).toBe(0.25);
    expect(readPlainText(detachedLabel.components.text?.doc)).toBe(
      'Detached label',
    );
    expect(detachedPanel.components.componentLayer).toBeUndefined();
    expect(detachedLabel.components.componentLayer).toBeUndefined();
    expect(detachedNested.components.componentLayer).toBeUndefined();
    expect(detachedNested.components.instance?.variantId).toBe(nestedB.id);
    expect(detachedNested.components.instanceOverrides?.properties).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          layerPath: [nestedChildId],
          property: {
            kind: 'component-field',
            component: 'appearance',
            path: ['opacity'],
          },
          value: { kind: 'value', value: 0.4 },
        }),
      ]),
    );
  });
});
