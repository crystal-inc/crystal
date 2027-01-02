import { describe, expect, it } from 'vitest';
import {
  concatAffine,
  mapAffinePoint,
  nodeLocalAffine,
  nodeWorldAffine,
} from '../../src/geometry';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
  type FlexLayout,
} from '../../src/layout';
import { createTestNode, createStandaloneSceneGraph } from '../../src/testing';
import {
  cloneNode,
  readPlainText,
  setPlainTextOnYFragment,
  type BaseNode,
  type BehaviorEntry,
} from '../../src/nodes';
import {
  componentLayerId,
  createInstanceTreeWorkBudget,
  instanceTreeWorkLimitForPage,
  resolveInstanceTree,
  resolveInstanceTreeResult,
  resolveSceneTarget,
  sceneTargetKey,
  type ComponentIndexReader,
  type ComponentSourceScene,
  type ComponentLayerPath,
  type SceneTarget,
} from '../../src/scene';
import type { SceneGraph } from '../../src/scene/SceneGraph';

const PAGE_ID = 'page';

function pathKey(path: ComponentLayerPath): string {
  return JSON.stringify(path);
}

function testComponentIndex(
  graph: ComponentSourceScene,
  entries: {
    readonly sets: readonly BaseNode[];
    readonly variants: readonly {
      readonly setId: string;
      readonly node: BaseNode;
    }[];
    readonly layers: readonly {
      readonly setId: string;
      readonly variantId: string;
      readonly path: ComponentLayerPath;
      readonly node: BaseNode;
    }[];
  },
): ComponentIndexReader {
  const sets = new Set(entries.sets.map((node) => node.id));
  const variants = new Map(
    entries.variants.map(({ setId, node }) => [
      node.id,
      { setId, nodeId: node.id },
    ]),
  );
  const layers = new Map(
    entries.layers.map(({ setId, variantId, path, node }) => [
      `${setId}:${variantId}:${pathKey(path)}`,
      node.id,
    ]),
  );
  return {
    resolveComponentSet: ({ pageId, nodeId }) => {
      const node =
        pageId === PAGE_ID && sets.has(nodeId)
          ? graph.getNode(nodeId)
          : undefined;
      return node === undefined
        ? undefined
        : { address: { pageId, nodeId }, node, scene: graph };
    },
    getComponentSet: ({ pageId, nodeId }) =>
      pageId === PAGE_ID && sets.has(nodeId)
        ? graph.getNode(nodeId)
        : undefined,
    getVariant: ({ pageId, componentSetId, variantId }) => {
      const entry = pageId === PAGE_ID ? variants.get(variantId) : undefined;
      return entry?.setId === componentSetId
        ? graph.getNode(entry.nodeId)
        : undefined;
    },
    getVariantLayer: ({ pageId, componentSetId, variantId, layerPath }) =>
      pageId === PAGE_ID
        ? graph.getNode(
            layers.get(
              `${componentSetId}:${variantId}:${pathKey(layerPath)}`,
            ) ?? '',
          )
        : undefined,
    getInstances: () => [],
  };
}

function addNode(
  graph: SceneGraph,
  node: BaseNode,
  id: string,
  parentId: string | null = null,
): BaseNode {
  node.id = id;
  graph.addNode(node, parentId);
  return node;
}

function setAndVariant(
  graph: SceneGraph,
  prefix: string,
  transform: Partial<BaseNode['components']['transform']> = {},
): { set: BaseNode; variant: BaseNode } {
  const variantId = `${prefix}-variant`;
  const set = addNode(
    graph,
    createTestNode('frame', {
      componentSet: { defaultVariantId: variantId, variantAxes: [] },
    }),
    `${prefix}-set`,
  );
  const variant = addNode(
    graph,
    createTestNode('frame', {
      transform,
      componentVariant: { coordinates: {} },
    }),
    variantId,
    set.id,
  );
  return { set, variant };
}

function instance(
  graph: SceneGraph,
  id: string,
  set: BaseNode,
  variant: BaseNode,
  x: number,
  y: number,
): BaseNode {
  return addNode(
    graph,
    createTestNode('frame', {
      transform: { x, y },
      instance: { componentSetId: set.id, variantId: variant.id },
      instanceOverrides: { properties: [] },
    }),
    id,
  );
}

describe('instance-owned canvas placement', () => {
  it.each([0, 25, -35])(
    'ignores source root position and rotation while keeping instance rotation %s',
    (rotation) => {
      const graph = createStandaloneSceneGraph();
      try {
        const { set, variant } = setAndVariant(graph, 'posed', {
          x: 300,
          y: 200,
          width: 100,
          height: 60,
          rotation: 0,
        });
        const layerId = componentLayerId('child');
        const child = addNode(
          graph,
          createTestNode('rect', {
            transform: { x: 10, y: 8, width: 20, height: 12, rotation: -20 },
            componentLayer: { id: layerId },
          }),
          'posed-child',
          variant.id,
        );
        const root = instance(graph, 'posed-instance', set, variant, 640, 480);
        graph.updateComponent(root.id, 'transform', {
          width: 100,
          height: 60,
          rotation,
        });
        const components = testComponentIndex(graph, {
          sets: [set],
          variants: [{ setId: set.id, node: variant }],
          layers: [
            {
              setId: set.id,
              variantId: variant.id,
              path: [layerId],
              node: child,
            },
          ],
        });
        const target: SceneTarget = {
          kind: 'instance-layer',
          instanceId: root.id,
          layerPath: [layerId],
        };
        const instancePose = nodeLocalAffine(graph.getNode(root.id)!);
        const assertContent = () => {
          const expected = concatAffine(
            instancePose,
            nodeLocalAffine(graph.getNode(child.id)!),
          );
          const tree = resolveInstanceTree({
            pageId: PAGE_ID,
            graph,
            components,
            instanceId: root.id,
          })!;
          const direct = resolveSceneTarget({
            pageId: PAGE_ID,
            graph,
            components,
            target,
          })!;
          expect(tree.layers).toHaveLength(1);
          for (const actual of [
            tree.layers[0]!.worldAffine,
            direct.worldAffine,
          ]) {
            for (const field of ['a', 'b', 'c', 'd', 'tx', 'ty'] as const)
              expect(actual[field]).toBeCloseTo(expected[field], 9);
          }
          expect(tree.root.worldAffine).toEqual(instancePose);
        };
        for (const sourceRotation of [0, 37, 90, -45]) {
          graph.updateComponent(variant.id, 'transform', {
            x: 300 + sourceRotation,
            y: 200 - sourceRotation,
            rotation: sourceRotation,
          });
          assertContent();
        }
        // A child's rotation IS content and continues to affect both read paths.
        graph.updateComponent(child.id, 'transform', {
          rotation: 65,
          x: 24,
          y: 16,
        });
        assertContent();
      } finally {
        graph.destroy();
      }
    },
  );
});

describe('resolved instance tree', () => {
  it('resolves an instance through its page-qualified component source', () => {
    const consumer = createStandaloneSceneGraph();
    const source = createStandaloneSceneGraph();
    const { set, variant } = setAndVariant(source, 'shared');
    const layerId = componentLayerId('label');
    const layer = addNode(
      source,
      createTestNode('rect', {
        transform: { x: 12, y: 18, width: 40, height: 24 },
        componentLayer: { id: layerId },
      }),
      'source-label',
      variant.id,
    );
    const root = addNode(
      consumer,
      createTestNode('frame', {
        transform: { x: 100, y: 50 },
        instance: { componentSetId: set.id, variantId: variant.id },
        instanceOverrides: { properties: [] },
      }),
      'consumer-instance',
    );
    const sourcePageId = 'source';
    const consumerPageId = 'consumer';
    const components = {
      resolveComponentSet: ({
        pageId,
        nodeId,
      }: {
        pageId: string;
        nodeId: string;
      }) =>
        pageId === consumerPageId && nodeId === set.id
          ? {
              address: { pageId: sourcePageId, nodeId: set.id },
              node: set,
              scene: source,
            }
          : undefined,
      getComponentSet: ({
        pageId,
        nodeId,
      }: {
        pageId: string;
        nodeId: string;
      }) => (pageId === sourcePageId && nodeId === set.id ? set : undefined),
      getVariant: ({
        pageId,
        componentSetId,
        variantId,
      }: {
        pageId: string;
        componentSetId: string;
        variantId: string;
      }) =>
        pageId === sourcePageId &&
        componentSetId === set.id &&
        variantId === variant.id
          ? variant
          : undefined,
      getVariantLayer: ({
        pageId,
        componentSetId,
        variantId,
        layerPath,
      }: {
        pageId: string;
        componentSetId: string;
        variantId: string;
        layerPath: ComponentLayerPath;
      }) =>
        pageId === sourcePageId &&
        componentSetId === set.id &&
        variantId === variant.id &&
        layerPath.length === 1 &&
        layerPath[0] === layerId
          ? layer
          : undefined,
      getInstances: () => [],
    };

    const tree = resolveInstanceTree({
      pageId: consumerPageId,
      graph: consumer,
      components,
      instanceId: root.id,
    });

    expect(tree?.layers.map(({ sourceNode }) => sourceNode.id)).toEqual([
      layer.id,
    ]);
    expect(
      tree?.layers[0] === undefined
        ? undefined
        : mapAffinePoint(tree.layers[0].worldAffine, { x: 0, y: 0 }),
    ).toEqual({ x: 112, y: 68 });
  });

  it('inherits current source name and active variant size without moving the instance', () => {
    const graph = createStandaloneSceneGraph();
    const { set, variant } = setAndVariant(graph, 'card', {
      width: 240,
      height: 120,
    });
    set.name = 'Current card';
    graph.updateNode(set.id, { name: set.name });
    const root = instance(graph, 'card-instance', set, variant, 80, 45);
    graph.updateNode(root.id, { name: 'Stale card' });
    graph.updateComponent(root.id, 'transform', { width: 100, height: 60 });
    const components = testComponentIndex(graph, {
      sets: [set],
      variants: [{ setId: set.id, node: variant }],
      layers: [],
    });

    const resolved = resolveInstanceTree({
      pageId: PAGE_ID,
      graph,
      components,
      instanceId: root.id,
    })?.root.node;

    expect(resolved?.name).toBe('Current card');
    expect(resolved?.components.transform).toMatchObject({
      x: 80,
      y: 45,
      width: 240,
      height: 120,
    });
    expect(graph.getNode(root.id)?.name).toBe('Stale card');
  });

  it('settles source layout and local scalar/visibility overrides for each occurrence', () => {
    const graph = createStandaloneSceneGraph();
    const { set, variant } = setAndVariant(graph, 'row');
    const firstLayer = componentLayerId('first');
    const secondLayer = componentLayerId('second');
    graph.updateComponent(variant.id, 'children', {
      clipContent: true,
      flexLayout: {
        mode: 'flex',
        direction: 'horizontal',
        sizing: { horizontal: 'hug', vertical: 'hug' },
        alignment: { horizontal: 'start', vertical: 'start' },
        distribution: { mode: 'packed', gap: 10 },
        wrap: false,
        counterAxis: { mode: 'auto' },
        stacking: 'last-on-top',
        padding: { top: 5, right: 5, bottom: 5, left: 5 },
        strokesIncludedInLayout: true,
      },
    });
    const first = addNode(
      graph,
      createTestNode('rect', {
        transform: { x: 5, y: 5, width: 20, height: 10 },
        componentLayer: { id: firstLayer },
      }),
      'first',
      variant.id,
    );
    const second = addNode(
      graph,
      createTestNode('rect', {
        transform: { x: 35, y: 5, width: 30, height: 10 },
        componentLayer: { id: secondLayer },
      }),
      'second',
      variant.id,
    );
    const root = instance(graph, 'row-instance', set, variant, 100, 50);
    graph.updateComponent(root.id, 'transform', { rotation: 25 });
    graph.updateComponent(root.id, 'instanceOverrides', {
      properties: [
        {
          layerPath: [],
          property: {
            kind: 'component-field',
            component: 'children',
            path: ['flexLayout', 'distribution', 'gap'],
          },
          value: { kind: 'value', value: 20 },
        },
        ...(['top', 'right', 'bottom', 'left'] as const).map((side) => ({
          layerPath: [],
          property: {
            kind: 'component-field' as const,
            component: 'children' as const,
            path: ['flexLayout', 'padding', side] as const,
          },
          value: { kind: 'value' as const, value: 10 },
        })),
        {
          layerPath: [secondLayer],
          property: {
            kind: 'component-field',
            component: 'appearance',
            path: ['visible'],
          },
          value: { kind: 'value', value: false },
        },
        {
          layerPath: [secondLayer],
          property: {
            kind: 'component-field',
            component: 'layoutChild',
            path: ['sizing'],
          },
          value: {
            kind: 'value',
            value: { horizontal: 'fill', vertical: 'fixed' },
          },
        },
      ],
    });
    const components = testComponentIndex(graph, {
      sets: [set],
      variants: [{ setId: set.id, node: variant }],
      layers: [
        {
          setId: set.id,
          variantId: variant.id,
          path: [firstLayer],
          node: first,
        },
        {
          setId: set.id,
          variantId: variant.id,
          path: [secondLayer],
          node: second,
        },
      ],
    });

    const cold = resolveInstanceTree({
      pageId: PAGE_ID,
      graph,
      components,
      instanceId: root.id,
    })!;
    const warm = resolveInstanceTree({
      pageId: PAGE_ID,
      graph,
      components,
      instanceId: root.id,
    })!;

    expect(cold.root.activeVariant).toBe(graph.getNode(variant.id));
    expect(cold.root.node.components.transform).toMatchObject({
      width: 40,
      height: 30,
    });
    for (const key of ['a', 'b', 'c', 'd', 'tx', 'ty'] as const) {
      expect(cold.root.worldAffine[key]).toBeCloseTo(
        nodeLocalAffine(cold.root.node)[key],
        10,
      );
    }
    expect(cold.layers[0]?.node.components.transform).toMatchObject({
      x: 10,
      y: 10,
    });
    expect(cold.layers[0]?.clipChain).toHaveLength(1);
    expect(
      cold.layers[0]?.clipChain[0]?.node.components.transform,
    ).toMatchObject({ width: 40, height: 30 });
    for (const key of ['a', 'b', 'c', 'd', 'tx', 'ty'] as const) {
      expect(cold.layers[0]?.clipChain[0]?.worldAffine[key]).toBeCloseTo(
        cold.root.worldAffine[key],
        10,
      );
    }
    expect(cold.layers[1]?.node.components.appearance.visible).toBe(false);
    expect(cold.layers[1]?.node.components.layoutChild?.sizing.horizontal).toBe(
      'fill',
    );
    expect(warm).toEqual(cold);
    expect(
      graph.getNode(variant.id)?.components.children?.flexLayout,
    ).toMatchObject({
      distribution: { gap: 10 },
      padding: { left: 5, right: 5 },
    });

    graph.updateComponent(first.id, 'transform', { width: 50 });
    graph.updateComponent(variant.id, 'children', {
      ...graph.getNode(variant.id)!.components.children!,
      flexLayout: {
        ...graph.getNode(variant.id)!.components.children!.flexLayout!,
        direction: 'vertical',
      },
    });
    const propagated = resolveInstanceTree({
      pageId: PAGE_ID,
      graph,
      components,
      instanceId: root.id,
    })!;
    expect(propagated.root.node.components.children?.flexLayout).toMatchObject({
      direction: 'vertical',
      distribution: { gap: 20 },
      padding: { top: 10, right: 10, bottom: 10, left: 10 },
    });
    expect(propagated.root.node.components.transform).toMatchObject({
      width: 70,
      height: 30,
    });
  });

  it.each([0, 64])(
    'resolves occurrence children against a parent-owned Fill root size at depth %i',
    (depth) => {
      const graph = createStandaloneSceneGraph();
      const { set, variant } = setAndVariant(graph, 'fill-root', {
        width: 40,
        height: 20,
      });
      graph.updateComponent(variant.id, 'children', {
        clipContent: false,
        flexLayout: {
          mode: 'flex',
          direction: 'horizontal',
          sizing: { horizontal: 'fixed', vertical: 'fixed' },
          alignment: { horizontal: 'start', vertical: 'start' },
          distribution: { mode: 'packed', gap: 0 },
          wrap: false,
          counterAxis: { mode: 'auto' },
          stacking: 'last-on-top',
          padding: { top: 0, right: 0, bottom: 0, left: 0 },
          strokesIncludedInLayout: true,
        },
      });
      const layerId = componentLayerId('fill-root-child');
      const layer = addNode(
        graph,
        createTestNode('rect', {
          transform: { width: 40, height: 20 },
          componentLayer: { id: layerId },
          layoutChild: {
            sizing: { horizontal: 'fill', vertical: 'fixed' },
            participation: 'flow',
            bounds: { horizontal: {}, vertical: {} },
          },
        }),
        'fill-root-source-child',
        variant.id,
      );
      let parentId = variant.id;
      graph.batchUpdate(() => {
        for (let i = 0; i < depth; i++) {
          const id = `fill-level-${i}`;
          parentId = addNode(
            graph,
            createTestNode('frame', {
              transform: { width: 40, height: 20 },
              componentLayer: { id: componentLayerId(id) },
              children: graph.getNode(variant.id)!.components.children,
              layoutChild: layer.components.layoutChild,
            }),
            id,
            parentId,
          ).id;
        }
        if (depth) graph.moveNode(layer.id, parentId);
      });
      const parent = addNode(
        graph,
        createTestNode('frame', {
          transform: { width: 200, height: 20 },
          children: {
            clipContent: false,
            flexLayout: {
              mode: 'flex',
              direction: 'horizontal',
              sizing: { horizontal: 'fixed', vertical: 'fixed' },
              alignment: { horizontal: 'start', vertical: 'start' },
              distribution: { mode: 'packed', gap: 0 },
              wrap: false,
              counterAxis: { mode: 'auto' },
              stacking: 'last-on-top',
              padding: { top: 0, right: 0, bottom: 0, left: 0 },
              strokesIncludedInLayout: true,
            },
          },
        }),
        'fill-root-parent',
      );
      const root = instance(graph, 'fill-root-instance', set, variant, 0, 0);
      graph.updateComponent(root.id, 'transform', { width: 200, height: 20 });
      graph.updateComponent(root.id, 'layoutChild', {
        sizing: { horizontal: 'fill', vertical: 'fixed' },
        participation: 'flow',
        bounds: { horizontal: {}, vertical: {} },
      });
      graph.moveNode(root.id, parent.id);

      const occurrence = resolveInstanceTreeResult({
        pageId: PAGE_ID,
        graph,
        components: testComponentIndex(graph, {
          sets: [set],
          variants: [{ setId: set.id, node: variant }],
          layers: [
            {
              setId: set.id,
              variantId: variant.id,
              path: [layerId],
              node: layer,
            },
          ],
        }),
        instanceId: root.id,
      });

      expect(occurrence.status).toBe('resolved');
      expect(
        occurrence.status === 'resolved' &&
          occurrence.tree.root.node.components.transform.width,
      ).toBe(200);
      expect(
        occurrence.status === 'resolved' &&
          occurrence.tree.layers.at(-1)?.node.components.transform.width,
      ).toBe(200);
    },
  );

  it('does not hug with a root that fills by a change of its own', () => {
    const graph = createStandaloneSceneGraph();
    const { set, variant } = setAndVariant(graph, 'own-fill', {
      width: 100,
      height: 20,
    });
    const hug: FlexLayout = {
      ...DEFAULT_FLEX_LAYOUT,
      direction: 'horizontal',
      sizing: { horizontal: 'hug', vertical: 'hug' },
      padding: { top: 0, right: 0, bottom: 0, left: 0 },
    };
    graph.updateComponent(variant.id, 'children', {
      clipContent: false,
      flexLayout: hug,
    });
    const layerId = componentLayerId('own-fill-child');
    const layer = addNode(
      graph,
      createTestNode('rect', {
        transform: { width: 40, height: 20 },
        componentLayer: { id: layerId },
        layoutChild: DEFAULT_FLEX_ITEM_LAYOUT,
      }),
      'own-fill-source-child',
      variant.id,
    );
    const parent = addNode(
      graph,
      createTestNode('frame', {
        transform: { width: 200, height: 20 },
        children: {
          clipContent: false,
          flexLayout: { ...hug, direction: 'vertical' },
        },
      }),
      'own-fill-parent',
    );
    const root = instance(graph, 'own-fill-instance', set, variant, 0, 0);
    graph.updateComponent(root.id, 'transform', { width: 200, height: 20 });
    graph.updateComponent(root.id, 'layoutChild', DEFAULT_FLEX_ITEM_LAYOUT);
    graph.moveNode(root.id, parent.id);
    const rootWidth = () => {
      const result = resolveInstanceTreeResult({
        pageId: PAGE_ID,
        graph,
        components: testComponentIndex(graph, {
          sets: [set],
          variants: [{ setId: set.id, node: variant }],
          layers: [
            {
              setId: set.id,
              variantId: variant.id,
              path: [layerId],
              node: layer,
            },
          ],
        }),
        instanceId: root.id,
      });
      if (result.status !== 'resolved') throw new Error('unresolved');
      return result.tree.root.node.components.transform.width;
    };
    expect(rootWidth()).toBe(40);
    graph.updateComponent(root.id, 'instanceOverrides', {
      properties: [
        {
          layerPath: [],
          property: {
            kind: 'component-field',
            component: 'layoutChild',
            path: ['sizing', 'horizontal'],
          },
          value: { kind: 'value', value: 'fill' },
        },
      ],
    });
    expect(rootWidth()).toBe(100);
  });

  it('places an absolute layer of an unresized nested frame at its stored offset when a Fill root shrinks', () => {
    // Regression: the selection box of an absolute caret inside a fixed
    // 10-wide row landed at its variant offset scaled by instance/variant
    // width, while paint placed it at its stored x in the laid-out parent.
    const graph = createStandaloneSceneGraph();
    const flex = (
      direction: 'horizontal' | 'vertical',
      padding: { left: number; right: number },
    ) => ({
      mode: 'flex' as const,
      direction,
      sizing: { horizontal: 'fixed' as const, vertical: 'fixed' as const },
      alignment: { horizontal: 'start' as const, vertical: 'center' as const },
      distribution: { mode: 'packed' as const, gap: 0 },
      wrap: false,
      counterAxis: { mode: 'auto' as const },
      stacking: 'last-on-top' as const,
      padding: { top: 0, bottom: 0, ...padding },
      strokesIncludedInLayout: true,
    });
    const item = (
      horizontal: 'fill' | 'fixed',
      participation: 'flow' | 'absolute' = 'flow',
    ) => ({
      sizing: { horizontal, vertical: 'fixed' as const },
      participation,
      bounds: { horizontal: {}, vertical: {} },
    });
    const { set, variant } = setAndVariant(graph, 'field', {
      width: 100,
      height: 24,
    });
    graph.updateComponent(variant.id, 'children', {
      clipContent: false,
      flexLayout: flex('horizontal', { left: 8, right: 8 }),
    });
    const labelId = componentLayerId('label');
    const sizingId = componentLayerId('width-sizing');
    const caretId = componentLayerId('caret');
    const label = addNode(
      graph,
      createTestNode('frame', {
        transform: { x: 8, y: 0, width: 74, height: 24 },
        componentLayer: { id: labelId },
        children: {
          clipContent: false,
          flexLayout: flex('vertical', { left: 0, right: 0 }),
        },
        layoutChild: item('fill'),
      }),
      'field-label',
      variant.id,
    );
    const sizing = addNode(
      graph,
      createTestNode('frame', {
        transform: { x: 82, y: 0, width: 10, height: 24 },
        componentLayer: { id: sizingId },
        children: {
          clipContent: false,
          flexLayout: flex('horizontal', { left: 0, right: 0 }),
        },
        layoutChild: item('fixed'),
      }),
      'field-width-sizing',
      variant.id,
    );
    const caret = addNode(
      graph,
      createTestNode('frame', {
        transform: { x: 0, y: 5, width: 14, height: 14 },
        componentLayer: { id: caretId },
        layoutChild: item('fixed', 'absolute'),
      }),
      'field-caret',
      sizing.id,
    );
    const parent = addNode(
      graph,
      createTestNode('frame', {
        transform: { width: 72, height: 24 },
        children: {
          clipContent: false,
          flexLayout: flex('horizontal', { left: 0, right: 0 }),
        },
      }),
      'field-parent',
    );
    const root = instance(graph, 'field-instance', set, variant, 0, 0);
    graph.updateComponent(root.id, 'transform', { width: 72, height: 24 });
    graph.updateComponent(root.id, 'layoutChild', item('fill'));
    graph.moveNode(root.id, parent.id);
    const components = testComponentIndex(graph, {
      sets: [set],
      variants: [{ setId: set.id, node: variant }],
      layers: [
        { setId: set.id, variantId: variant.id, path: [labelId], node: label },
        {
          setId: set.id,
          variantId: variant.id,
          path: [sizingId],
          node: sizing,
        },
        {
          setId: set.id,
          variantId: variant.id,
          path: [sizingId, caretId],
          node: caret,
        },
      ],
    });

    const resolved = resolveSceneTarget({
      pageId: PAGE_ID,
      graph,
      components,
      target: {
        kind: 'instance-layer',
        instanceId: root.id,
        layerPath: [sizingId, caretId],
      },
    });
    const instanceOrigin = mapAffinePoint(nodeWorldAffine(graph, root.id), {
      x: 0,
      y: 0,
    });
    const caretOrigin = mapAffinePoint(resolved!.worldAffine, { x: 0, y: 0 });
    expect(caretOrigin.x - instanceOrigin.x).toBeCloseTo(54, 6);
    expect(caretOrigin.y - instanceOrigin.y).toBeCloseTo(5, 6);
  });

  it('fails closed instead of publishing partial geometry for malformed current layout', () => {
    const graph = createStandaloneSceneGraph();
    const { set, variant } = setAndVariant(graph, 'invalid-layout');
    graph.updateComponent(variant.id, 'children', {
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
    });
    const root = instance(graph, 'invalid-instance', set, variant, 0, 0);

    expect(
      resolveInstanceTree({
        pageId: PAGE_ID,
        graph,
        components: testComponentIndex(graph, {
          sets: [set],
          variants: [{ setId: set.id, node: variant }],
          layers: [],
        }),
        instanceId: root.id,
      }),
    ).toBeUndefined();
  });

  it('keeps explicit root name and size overrides over later source changes', () => {
    const graph = createStandaloneSceneGraph();
    const { set, variant } = setAndVariant(graph, 'card', {
      width: 240,
      height: 120,
    });
    set.name = 'Current card';
    graph.updateNode(set.id, { name: set.name });
    const root = instance(graph, 'card-instance', set, variant, 80, 45);
    graph.updateComponent(root.id, 'instanceOverrides', {
      properties: [
        {
          layerPath: [],
          property: { kind: 'node-field', field: 'name' },
          value: { kind: 'value', value: 'My card' },
        },
        {
          layerPath: [],
          property: {
            kind: 'component-field',
            component: 'transform',
            path: ['width'],
          },
          value: { kind: 'value', value: 320 },
        },
        {
          layerPath: [],
          property: {
            kind: 'component-field',
            component: 'transform',
            path: ['height'],
          },
          value: { kind: 'value', value: 180 },
        },
      ],
    });
    const components = testComponentIndex(graph, {
      sets: [set],
      variants: [{ setId: set.id, node: variant }],
      layers: [],
    });

    const resolved = resolveInstanceTree({
      pageId: PAGE_ID,
      graph,
      components,
      instanceId: root.id,
    })?.root.node;

    expect(resolved?.name).toBe('My card');
    expect(resolved?.components.transform).toMatchObject({
      x: 80,
      y: 45,
      width: 320,
      height: 180,
    });
  });

  it('addresses two occurrences independently without materializing either in the graph', () => {
    const graph = createStandaloneSceneGraph();
    const { set, variant } = setAndVariant(graph, 'button', {
      x: 300,
      y: 200,
    });
    const layerId = componentLayerId('label');
    const source = addNode(
      graph,
      createTestNode('rect', {
        transform: { x: 10, y: 15, width: 30, height: 20 },
        componentLayer: { id: layerId },
      }),
      'source-label',
      variant.id,
    );
    const first = instance(graph, 'first-instance', set, variant, 100, 50);
    const second = instance(graph, 'second-instance', set, variant, 500, 80);
    const components = testComponentIndex(graph, {
      sets: [set],
      variants: [{ setId: set.id, node: variant }],
      layers: [
        { setId: set.id, variantId: variant.id, path: [layerId], node: source },
      ],
    });

    const beforeIds = [...graph.getAllNodes().keys()];
    const firstTree = resolveInstanceTree({
      pageId: PAGE_ID,
      graph,
      components,
      instanceId: first.id,
    });
    const firstTarget = {
      kind: 'instance-layer',
      instanceId: first.id,
      layerPath: [layerId],
    };
    expect(firstTree?.layers.map(({ target }) => target)).toEqual([
      firstTarget,
    ]);
    const firstLayer = firstTree!.layers[0]!;
    expect([...graph.getAllNodes().keys()]).toEqual(beforeIds);
    expect(graph.getNode(sceneTargetKey(firstLayer.target))).toBeUndefined();

    const secondTree = resolveInstanceTree({
      pageId: PAGE_ID,
      graph,
      components,
      instanceId: second.id,
    });

    expect(secondTree?.layers).toHaveLength(1);
    const secondLayer = secondTree!.layers[0]!;
    expect(firstLayer.sourceNode.id).toBe(source.id);
    expect(secondLayer.sourceNode.id).toBe(source.id);
    expect(sceneTargetKey(firstLayer.target)).not.toBe(
      sceneTargetKey(secondLayer.target),
    );
    expect(mapAffinePoint(firstLayer.worldAffine, { x: 0, y: 0 })).toEqual({
      x: 110,
      y: 65,
    });
    expect(mapAffinePoint(secondLayer.worldAffine, { x: 0, y: 0 })).toEqual({
      x: 510,
      y: 95,
    });

    expect(firstTree?.layers.map(({ target }) => target)).toEqual([
      firstTarget,
    ]);
    expect(secondLayer.target).toEqual({
      kind: 'instance-layer',
      instanceId: second.id,
      layerPath: [layerId],
    });
    expect([...graph.getAllNodes().keys()]).toEqual(beforeIds);
    expect(graph.getNode(sceneTargetKey(firstLayer.target))).toBeUndefined();
    expect(graph.getNode(sceneTargetKey(secondLayer.target))).toBeUndefined();
  });

  it('resolves a complete logical path through a nested instance', () => {
    const graph = createStandaloneSceneGraph();
    const outer = setAndVariant(graph, 'outer', { x: 300, y: 200 });
    const inner = setAndVariant(graph, 'inner', { x: 800, y: 500 });
    const nestedId = componentLayerId('nested');
    const leafId = componentLayerId('leaf');
    const nested = addNode(
      graph,
      createTestNode('frame', {
        transform: { x: 20, y: 30 },
        componentLayer: { id: nestedId },
        instance: {
          componentSetId: inner.set.id,
          variantId: inner.variant.id,
        },
        instanceOverrides: { properties: [] },
      }),
      'nested-instance-source',
      outer.variant.id,
    );
    const leaf = addNode(
      graph,
      createTestNode('rect', {
        transform: { x: 7, y: 11, width: 12, height: 9 },
        componentLayer: { id: leafId },
      }),
      'nested-leaf-source',
      inner.variant.id,
    );
    const root = instance(
      graph,
      'outer-instance',
      outer.set,
      outer.variant,
      100,
      200,
    );
    const components = testComponentIndex(graph, {
      sets: [outer.set, inner.set],
      variants: [
        { setId: outer.set.id, node: outer.variant },
        { setId: inner.set.id, node: inner.variant },
      ],
      layers: [
        {
          setId: outer.set.id,
          variantId: outer.variant.id,
          path: [nestedId],
          node: nested,
        },
        {
          setId: inner.set.id,
          variantId: inner.variant.id,
          path: [leafId],
          node: leaf,
        },
      ],
    });
    const target: SceneTarget = {
      kind: 'instance-layer',
      instanceId: root.id,
      layerPath: [nestedId, leafId],
    };

    const resolved = resolveSceneTarget({
      pageId: PAGE_ID,
      graph,
      components,
      target,
    });

    expect(resolved?.sourceNode.id).toBe(leaf.id);
    expect(resolved?.rootInstance?.id).toBe(root.id);
    expect(resolved?.parentTarget).toEqual({
      kind: 'instance-layer',
      instanceId: root.id,
      layerPath: [nestedId],
    });
    expect(mapAffinePoint(resolved!.worldAffine, { x: 0, y: 0 })).toEqual({
      x: 127,
      y: 241,
    });
  });

  it('does not confuse distinct page-qualified variants whose ids contain colons', () => {
    const consumer = createStandaloneSceneGraph();
    const outerScene = createStandaloneSceneGraph();
    const innerScene = createStandaloneSceneGraph();
    const variantId = 'd';
    const outerSet = addNode(
      outerScene,
      createTestNode('frame', {
        componentSet: { defaultVariantId: variantId, variantAxes: [] },
      }),
      'b:c',
    );
    const outerVariant = addNode(
      outerScene,
      createTestNode('frame', { componentVariant: { coordinates: {} } }),
      variantId,
      outerSet.id,
    );
    const innerSet = addNode(
      innerScene,
      createTestNode('frame', {
        componentSet: { defaultVariantId: variantId, variantAxes: [] },
      }),
      'c',
    );
    const innerVariant = addNode(
      innerScene,
      createTestNode('frame', { componentVariant: { coordinates: {} } }),
      variantId,
      innerSet.id,
    );
    const nestedLayerId = componentLayerId('nested');
    const leafLayerId = componentLayerId('leaf');
    const nested = addNode(
      outerScene,
      createTestNode('frame', {
        componentLayer: { id: nestedLayerId },
        instance: {
          componentSetId: innerSet.id,
          variantId: innerVariant.id,
        },
        instanceOverrides: { properties: [] },
      }),
      'nested-source',
      outerVariant.id,
    );
    const leaf = addNode(
      innerScene,
      createTestNode('rect', {
        componentLayer: { id: leafLayerId },
      }),
      'leaf-source',
      innerVariant.id,
    );
    const root = addNode(
      consumer,
      createTestNode('frame', {
        instance: {
          componentSetId: outerSet.id,
          variantId: outerVariant.id,
        },
        instanceOverrides: { properties: [] },
      }),
      'consumer-instance',
    );
    const components: ComponentIndexReader = {
      resolveComponentSet: ({ pageId, nodeId }) => {
        if (pageId === 'consumer' && nodeId === outerSet.id) {
          return {
            address: { pageId: 'a', nodeId: outerSet.id },
            node: outerSet,
            scene: outerScene,
          };
        }
        if (pageId === 'a' && nodeId === innerSet.id) {
          return {
            address: { pageId: 'a:b', nodeId: innerSet.id },
            node: innerSet,
            scene: innerScene,
          };
        }
        return undefined;
      },
      getComponentSet: ({ pageId, nodeId }) => {
        if (pageId === 'a' && nodeId === outerSet.id) return outerSet;
        if (pageId === 'a:b' && nodeId === innerSet.id) return innerSet;
        return undefined;
      },
      getVariant: ({ pageId, componentSetId, variantId: candidate }) => {
        if (
          pageId === 'a' &&
          componentSetId === outerSet.id &&
          candidate === outerVariant.id
        ) {
          return outerVariant;
        }
        if (
          pageId === 'a:b' &&
          componentSetId === innerSet.id &&
          candidate === innerVariant.id
        ) {
          return innerVariant;
        }
        return undefined;
      },
      getVariantLayer: ({
        pageId,
        componentSetId,
        variantId: candidate,
        layerPath,
      }) => {
        if (
          pageId === 'a' &&
          componentSetId === outerSet.id &&
          candidate === outerVariant.id &&
          pathKey(layerPath) === pathKey([nestedLayerId])
        ) {
          return nested;
        }
        if (
          pageId === 'a:b' &&
          componentSetId === innerSet.id &&
          candidate === innerVariant.id &&
          pathKey(layerPath) === pathKey([leafLayerId])
        ) {
          return leaf;
        }
        return undefined;
      },
      getInstances: () => [],
    };

    const tree = resolveInstanceTree({
      pageId: 'consumer',
      graph: consumer,
      components,
      instanceId: root.id,
    });

    expect(tree?.layers.map(({ sourceNode }) => sourceNode.id)).toEqual([
      nested.id,
      leaf.id,
    ]);

    const direct = resolveSceneTarget({
      pageId: 'consumer',
      graph: consumer,
      components,
      target: {
        kind: 'instance-layer',
        instanceId: root.id,
        layerPath: [nestedLayerId, leafLayerId],
      },
    });
    expect(direct?.sourceNode.id).toBe(leaf.id);
  });

  it('uses the same effective nested-instance geometry in tree and direct resolution', () => {
    const graph = createStandaloneSceneGraph();
    const outer = setAndVariant(graph, 'geometry-host');
    const inner = setAndVariant(graph, 'geometry-child');
    const nestedId = componentLayerId('nested-instance');
    const nested = addNode(
      graph,
      createTestNode('frame', {
        transform: {
          x: 20,
          y: 30,
          width: 100,
          height: 50,
          rotation: 30,
        },
        componentLayer: { id: nestedId },
        instance: {
          componentSetId: inner.set.id,
          variantId: inner.variant.id,
        },
        instanceOverrides: { properties: [] },
      }),
      'nested-geometry-source',
      outer.variant.id,
    );
    const root = instance(
      graph,
      'geometry-host-instance',
      outer.set,
      outer.variant,
      100,
      80,
    );
    graph.updateComponent(root.id, 'instanceOverrides', {
      properties: [
        {
          layerPath: [nestedId],
          property: {
            kind: 'component-field',
            component: 'transform',
            path: ['width'],
          },
          value: { kind: 'value', value: 200 },
        },
      ],
    });
    const components = testComponentIndex(graph, {
      sets: [outer.set, inner.set],
      variants: [
        { setId: outer.set.id, node: outer.variant },
        { setId: inner.set.id, node: inner.variant },
      ],
      layers: [
        {
          setId: outer.set.id,
          variantId: outer.variant.id,
          path: [nestedId],
          node: nested,
        },
      ],
    });
    const target: SceneTarget = {
      kind: 'instance-layer',
      instanceId: root.id,
      layerPath: [nestedId],
    };

    const fromTree = resolveInstanceTree({
      pageId: PAGE_ID,
      graph,
      components,
      instanceId: root.id,
    })!.layers.find(({ sourceNode }) => sourceNode.id === nested.id)!;
    const direct = resolveSceneTarget({
      pageId: PAGE_ID,
      graph,
      components,
      target,
    })!;

    expect(fromTree.node.components.transform.width).toBe(200);
    expect(fromTree.worldAffine).toEqual(direct.worldAffine);
  });

  it('composes instance and auto-layout child geometry independently of source placement', () => {
    const graph = createStandaloneSceneGraph();
    const { set, variant } = setAndVariant(graph, 'card', {
      x: 300,
      y: 200,
      width: 180,
      height: 120,
      rotation: 10,
    });
    const rowId = componentLayerId('row');
    const itemId = componentLayerId('item');
    const row = addNode(
      graph,
      createTestNode('frame', {
        transform: { x: 18, y: 12, width: 130, height: 50, rotation: 15 },
        componentLayer: { id: rowId },
        children: {
          clipContent: false,
          flexLayout: {
            mode: 'flex',
            direction: 'horizontal',
            sizing: { horizontal: 'fixed', vertical: 'fixed' },
            alignment: { horizontal: 'start', vertical: 'center' },
            distribution: { mode: 'packed', gap: 8 },
            wrap: false,
            counterAxis: { mode: 'auto' },
            stacking: 'last-on-top',
            padding: { top: 5, right: 6, bottom: 5, left: 6 },
            strokesIncludedInLayout: true,
          },
        },
      }),
      'auto-layout-row',
      variant.id,
    );
    const item = addNode(
      graph,
      createTestNode('rect', {
        transform: { x: 40, y: 9, width: 25, height: 20, rotation: -5 },
        componentLayer: { id: itemId },
      }),
      'auto-layout-item',
      row.id,
    );
    const root = instance(graph, 'card-instance', set, variant, 500, 320);
    graph.updateComponent(root.id, 'transform', { rotation: 25 });
    const components = testComponentIndex(graph, {
      sets: [set],
      variants: [{ setId: set.id, node: variant }],
      layers: [
        { setId: set.id, variantId: variant.id, path: [rowId], node: row },
        {
          setId: set.id,
          variantId: variant.id,
          path: [rowId, itemId],
          node: item,
        },
      ],
    });
    const target: SceneTarget = {
      kind: 'instance-layer',
      instanceId: root.id,
      layerPath: [rowId, itemId],
    };

    const tree = resolveInstanceTree({
      pageId: PAGE_ID,
      graph,
      components,
      instanceId: root.id,
    });
    expect(tree?.layers.map(({ layerPath }) => layerPath)).toEqual([
      [rowId],
      [rowId, itemId],
    ]);
    const resolvedRow = tree!.layers[0]!.node;
    const resolvedItem = tree!.layers[1]!.node;

    const resolved = resolveSceneTarget({
      pageId: PAGE_ID,
      graph,
      components,
      target,
    });
    const committedRoot = graph.getNode(root.id)!;
    const expected = concatAffine(
      nodeLocalAffine({
        ...committedRoot,
        components: {
          ...committedRoot.components,
          transform: {
            ...committedRoot.components.transform,
            width: variant.components.transform.width,
            height: variant.components.transform.height,
          },
        },
      }),
      concatAffine(nodeLocalAffine(resolvedRow), nodeLocalAffine(resolvedItem)),
    );

    for (const key of ['a', 'b', 'c', 'd', 'tx', 'ty'] as const) {
      expect(resolved?.worldAffine[key]).toBeCloseTo(expected[key], 10);
    }
    const actualCenter = mapAffinePoint(resolved!.worldAffine, {
      x: 12.5,
      y: 10,
    });
    const expectedCenter = mapAffinePoint(expected, { x: 12.5, y: 10 });
    expect(actualCenter.x).toBeCloseTo(expectedCenter.x, 10);
    expect(actualCenter.y).toBeCloseTo(expectedCenter.y, 10);
  });

  it('projects component-property visibility without mutating the source node', () => {
    const graph = createStandaloneSceneGraph();
    const { set, variant } = setAndVariant(graph, 'toggle');
    graph.updateComponent(set.id, 'componentPropertyDefs', {
      definitions: [
        {
          id: 'show-label',
          name: 'Show label',
          type: 'boolean',
          defaultValue: true,
        },
      ],
    });
    const layerId = componentLayerId('conditional-label');
    const source = addNode(
      graph,
      createTestNode('rect', {
        componentLayer: { id: layerId },
        componentPropertyRefs: { visible: 'show-label' },
      }),
      'conditional-label-source',
      variant.id,
    );
    const root = instance(graph, 'toggle-instance', set, variant, 0, 0);
    graph.updateComponent(root.id, 'instanceOverrides', {
      properties: [
        {
          layerPath: [],
          property: {
            kind: 'component-field',
            component: 'componentProperties',
            path: ['values', 'show-label'],
          },
          value: { kind: 'value', value: false },
        },
      ],
    });
    const components = testComponentIndex(graph, {
      sets: [set],
      variants: [{ setId: set.id, node: variant }],
      layers: [
        { setId: set.id, variantId: variant.id, path: [layerId], node: source },
      ],
    });

    const tree = resolveInstanceTree({
      pageId: PAGE_ID,
      graph,
      components,
      instanceId: root.id,
    });

    expect(tree?.layers[0]?.node.components.appearance.visible).toBe(false);
    expect(graph.getNode(source.id)?.components.appearance.visible).toBe(true);
  });

  it('uses the effective nested instance as the owner of nested component properties', () => {
    const graph = createStandaloneSceneGraph();
    const outer = setAndVariant(graph, 'outer-toggle');
    const inner = setAndVariant(graph, 'inner-toggle');
    graph.updateComponent(inner.set.id, 'componentPropertyDefs', {
      definitions: [
        {
          id: 'show-content',
          name: 'Show content',
          type: 'boolean',
          defaultValue: true,
        },
      ],
    });
    const nestedId = componentLayerId('nested-toggle');
    const contentId = componentLayerId('conditional-content');
    const nested = addNode(
      graph,
      createTestNode('frame', {
        componentLayer: { id: nestedId },
        instance: {
          componentSetId: inner.set.id,
          variantId: inner.variant.id,
        },
        instanceOverrides: { properties: [] },
      }),
      'nested-toggle-source',
      outer.variant.id,
    );
    const content = addNode(
      graph,
      createTestNode('rect', {
        componentLayer: { id: contentId },
        componentPropertyRefs: { visible: 'show-content' },
      }),
      'conditional-content-source',
      inner.variant.id,
    );
    const root = instance(
      graph,
      'outer-toggle-instance',
      outer.set,
      outer.variant,
      0,
      0,
    );
    graph.updateComponent(root.id, 'instanceOverrides', {
      properties: [
        {
          layerPath: [nestedId],
          property: {
            kind: 'component-field',
            component: 'componentProperties',
            path: ['values', 'show-content'],
          },
          value: { kind: 'value', value: false },
        },
      ],
    });
    const components = testComponentIndex(graph, {
      sets: [outer.set, inner.set],
      variants: [
        { setId: outer.set.id, node: outer.variant },
        { setId: inner.set.id, node: inner.variant },
      ],
      layers: [
        {
          setId: outer.set.id,
          variantId: outer.variant.id,
          path: [nestedId],
          node: nested,
        },
        {
          setId: inner.set.id,
          variantId: inner.variant.id,
          path: [contentId],
          node: content,
        },
      ],
    });

    const tree = resolveInstanceTree({
      pageId: PAGE_ID,
      graph,
      components,
      instanceId: root.id,
    });
    const resolvedContent = tree?.layers.find(
      ({ sourceNode }) => sourceNode.id === content.id,
    );

    expect(resolvedContent?.node.components.appearance.visible).toBe(false);
    expect(content.components.appearance.visible).toBe(true);
  });

  it('materializes distinct nested text properties from one outer override owner', () => {
    const graph = createStandaloneSceneGraph();
    const outer = setAndVariant(graph, 'outer-labels');
    const inner = setAndVariant(graph, 'inner-label');
    graph.updateComponent(inner.set.id, 'componentPropertyDefs', {
      definitions: [
        {
          id: 'label-text',
          name: 'Label',
          type: 'text',
          defaultValue: 'BASE',
        },
      ],
    });
    const leftId = componentLayerId('left-label');
    const rightId = componentLayerId('right-label');
    const textId = componentLayerId('shared-label-text');
    const nested = (id: string, layerId: typeof leftId, x: number) =>
      addNode(
        graph,
        createTestNode('frame', {
          transform: { x },
          componentLayer: { id: layerId },
          instance: {
            componentSetId: inner.set.id,
            variantId: inner.variant.id,
          },
          instanceOverrides: { properties: [] },
          componentProperties: { values: { 'label-text': 'BASE' } },
        }),
        id,
        outer.variant.id,
      );
    const left = nested('left-label-source', leftId, 0);
    const right = nested('right-label-source', rightId, 110);
    const textNode = createTestNode('text', {
      componentLayer: { id: textId },
      componentPropertyRefs: { characters: 'label-text' },
    });
    setPlainTextOnYFragment(textNode.components.text!.doc, 'BASE');
    const text = addNode(
      graph,
      textNode,
      'shared-label-source',
      inner.variant.id,
    );
    const root = instance(
      graph,
      'outer-labels-instance',
      outer.set,
      outer.variant,
      0,
      0,
    );
    graph.updateComponent(root.id, 'instanceOverrides', {
      properties: [
        {
          layerPath: [leftId],
          property: {
            kind: 'component-field',
            component: 'componentProperties',
            path: ['values', 'label-text'],
          },
          value: { kind: 'value', value: 'I' },
        },
        {
          layerPath: [rightId],
          property: {
            kind: 'component-field',
            component: 'componentProperties',
            path: ['values', 'label-text'],
          },
          value: { kind: 'value', value: 'WWWWWW' },
        },
      ],
    });
    const components = testComponentIndex(graph, {
      sets: [outer.set, inner.set],
      variants: [
        { setId: outer.set.id, node: outer.variant },
        { setId: inner.set.id, node: inner.variant },
      ],
      layers: [
        {
          setId: outer.set.id,
          variantId: outer.variant.id,
          path: [leftId],
          node: left,
        },
        {
          setId: outer.set.id,
          variantId: outer.variant.id,
          path: [rightId],
          node: right,
        },
        {
          setId: inner.set.id,
          variantId: inner.variant.id,
          path: [textId],
          node: text,
        },
      ],
    });

    const tree = resolveInstanceTree({
      pageId: PAGE_ID,
      graph,
      components,
      instanceId: root.id,
    });
    const occurrences = tree?.layers.filter(
      ({ sourceNode }) => sourceNode.id === text.id,
    );

    expect(
      occurrences?.map(({ node }) => readPlainText(node.components.text!.doc)),
    ).toEqual(['I', 'WWWWWW']);
    expect(readPlainText(text.components.text!.doc)).toBe('BASE');
  });

  it('projects normalized scalar, collection-item, and explicit empty-collection overrides without mutating sources', () => {
    const graph = createStandaloneSceneGraph();
    const { set, variant } = setAndVariant(graph, 'styled-card');
    const styledId = componentLayerId('styled');
    const emptyId = componentLayerId('empty');
    const styled = addNode(
      graph,
      createTestNode('rect', {
        appearance: { opacity: 1 },
        componentLayer: { id: styledId },
        fills: {
          fills: [
            {
              referenceId: 'primary-fill',
              paint: {
                type: 'solid',
                color: { r: 1, g: 0, b: 0, a: 1 },
              },
              opacity: 1,
              visible: true,
            },
          ],
        },
      }),
      'styled-source',
      variant.id,
    );
    const empty = addNode(
      graph,
      createTestNode('rect', {
        componentLayer: { id: emptyId },
        fills: {
          fills: [
            {
              referenceId: 'base-fill',
              paint: {
                type: 'solid',
                color: { r: 0, g: 0, b: 1, a: 1 },
              },
              opacity: 1,
              visible: true,
            },
          ],
        },
      }),
      'empty-source',
      variant.id,
    );
    const root = instance(graph, 'styled-instance', set, variant, 0, 0);
    graph.updateComponent(root.id, 'instanceOverrides', {
      properties: [
        {
          layerPath: [styledId],
          property: {
            kind: 'component-field',
            component: 'appearance',
            path: ['opacity'],
          },
          value: { kind: 'value', value: 0.35 },
        },
        {
          layerPath: [styledId],
          property: {
            kind: 'collection-item-field',
            component: 'fills',
            itemId: 'primary-fill',
            field: 'opacity',
          },
          value: { kind: 'value', value: 0.5 },
        },
        {
          layerPath: [emptyId],
          property: {
            kind: 'component-field',
            component: 'fills',
            path: ['fills'],
          },
          value: { kind: 'value', value: [] },
        },
      ],
    });
    const components = testComponentIndex(graph, {
      sets: [set],
      variants: [{ setId: set.id, node: variant }],
      layers: [
        {
          setId: set.id,
          variantId: variant.id,
          path: [styledId],
          node: styled,
        },
        {
          setId: set.id,
          variantId: variant.id,
          path: [emptyId],
          node: empty,
        },
      ],
    });

    const tree = resolveInstanceTree({
      pageId: PAGE_ID,
      graph,
      components,
      instanceId: root.id,
    })!;
    const styledResolved = tree.layers.find(
      ({ layerPath }) => layerPath[0] === styledId,
    )!;
    const emptyResolved = tree.layers.find(
      ({ layerPath }) => layerPath[0] === emptyId,
    )!;

    expect(styledResolved.node.components.appearance.opacity).toBe(0.35);
    expect(styledResolved.node.components.fills?.fills[0]?.opacity).toBe(0.5);
    expect(emptyResolved.node.components.fills?.fills).toEqual([]);
    expect(styled.components.appearance.opacity).toBe(1);
    expect(styled.components.fills?.fills[0]?.opacity).toBe(1);
    expect(empty.components.fills?.fills).toHaveLength(1);
  });

  it('projects a normalized text-content override through a detached text document', () => {
    const graph = createStandaloneSceneGraph();
    const { set, variant } = setAndVariant(graph, 'text-card');
    const layerId = componentLayerId('label');
    const sourceNode = createTestNode('text', {
      componentLayer: { id: layerId },
    });
    setPlainTextOnYFragment(sourceNode.components.text!.doc, 'Base');
    const source = addNode(graph, sourceNode, 'text-source', variant.id);
    const root = instance(graph, 'text-instance', set, variant, 0, 0);
    graph.updateComponent(root.id, 'instanceOverrides', {
      properties: [
        {
          layerPath: [layerId],
          property: { kind: 'text-field', field: 'content' },
          value: { kind: 'value', value: 'Override' },
        },
      ],
    });
    const components = testComponentIndex(graph, {
      sets: [set],
      variants: [{ setId: set.id, node: variant }],
      layers: [
        { setId: set.id, variantId: variant.id, path: [layerId], node: source },
      ],
    });

    const resolved = resolveInstanceTree({
      pageId: PAGE_ID,
      graph,
      components,
      instanceId: root.id,
    })!.layers[0]!;

    expect(readPlainText(resolved.node.components.text?.doc)).toBe('Override');
    expect(readPlainText(source.components.text?.doc)).toBe('Base');
    expect(resolved.node.components.text?.doc).not.toBe(
      source.components.text?.doc,
    );
  });

  it('uses normalized ancestor clip overrides in direct descendant resolution', () => {
    const graph = createStandaloneSceneGraph();
    const { set, variant } = setAndVariant(graph, 'clipped-card');
    graph.updateComponent(variant.id, 'children', { clipContent: false });
    const frameId = componentLayerId('frame');
    const childId = componentLayerId('child');
    const frame = addNode(
      graph,
      createTestNode('frame', {
        transform: { width: 77, height: 55 },
        componentLayer: { id: frameId },
        children: { clipContent: false },
      }),
      'clip-frame-source',
      variant.id,
    );
    const child = addNode(
      graph,
      createTestNode('rect', { componentLayer: { id: childId } }),
      'clip-child-source',
      frame.id,
    );
    const root = instance(graph, 'clipped-instance', set, variant, 0, 0);
    graph.updateComponent(root.id, 'instanceOverrides', {
      properties: [
        {
          layerPath: [frameId],
          property: {
            kind: 'component-field',
            component: 'children',
            path: ['clipContent'],
          },
          value: { kind: 'value', value: true },
        },
      ],
    });
    const components = testComponentIndex(graph, {
      sets: [set],
      variants: [{ setId: set.id, node: variant }],
      layers: [
        { setId: set.id, variantId: variant.id, path: [frameId], node: frame },
        {
          setId: set.id,
          variantId: variant.id,
          path: [frameId, childId],
          node: child,
        },
      ],
    });

    const resolved = resolveSceneTarget({
      pageId: PAGE_ID,
      graph,
      components,
      target: {
        kind: 'instance-layer',
        instanceId: root.id,
        layerPath: [frameId, childId],
      },
    });

    expect(resolved?.clipChain).toHaveLength(1);
    expect(resolved?.clipChain[0]?.node.components.transform.width).toBe(
      frame.components.transform.width,
    );
  });

  it('follows an instance-swap property while resolving a nested path', () => {
    const graph = createStandaloneSceneGraph();
    const outer = setAndVariant(graph, 'swap-host');
    const original = setAndVariant(graph, 'original-icon');
    const swapped = setAndVariant(graph, 'swapped-icon');
    graph.updateComponent(outer.set.id, 'componentPropertyDefs', {
      definitions: [
        {
          id: 'icon-source',
          name: 'Icon source',
          type: 'instanceSwap',
          defaultValue: swapped.set.id,
        },
      ],
    });
    const nestedId = componentLayerId('icon');
    const contentId = componentLayerId('content');
    const nested = addNode(
      graph,
      createTestNode('frame', {
        componentLayer: { id: nestedId },
        componentPropertyRefs: { mainComponent: 'icon-source' },
        instance: {
          componentSetId: original.set.id,
          variantId: original.variant.id,
        },
        instanceOverrides: { properties: [] },
      }),
      'nested-swappable-icon',
      outer.variant.id,
    );
    const originalLeaf = addNode(
      graph,
      createTestNode('rect', { componentLayer: { id: contentId } }),
      'original-content',
      original.variant.id,
    );
    const swappedLeaf = addNode(
      graph,
      createTestNode('ellipse', { componentLayer: { id: contentId } }),
      'swapped-content',
      swapped.variant.id,
    );
    const root = instance(
      graph,
      'swap-host-instance',
      outer.set,
      outer.variant,
      0,
      0,
    );
    const components = testComponentIndex(graph, {
      sets: [outer.set, original.set, swapped.set],
      variants: [
        { setId: outer.set.id, node: outer.variant },
        { setId: original.set.id, node: original.variant },
        { setId: swapped.set.id, node: swapped.variant },
      ],
      layers: [
        {
          setId: outer.set.id,
          variantId: outer.variant.id,
          path: [nestedId],
          node: nested,
        },
        {
          setId: original.set.id,
          variantId: original.variant.id,
          path: [contentId],
          node: originalLeaf,
        },
        {
          setId: swapped.set.id,
          variantId: swapped.variant.id,
          path: [contentId],
          node: swappedLeaf,
        },
      ],
    });

    const resolved = resolveSceneTarget({
      pageId: PAGE_ID,
      graph,
      components,
      target: {
        kind: 'instance-layer',
        instanceId: root.id,
        layerPath: [nestedId, contentId],
      },
    });

    expect(resolved?.sourceNode.id).toBe(swappedLeaf.id);
    expect(resolved?.sourceNode.type).toBe('ellipse');
  });

  it('fails closed for ordinary callers when nested component sources cycle', () => {
    const graph = createStandaloneSceneGraph();
    const a = setAndVariant(graph, 'cycle-a');
    const b = setAndVariant(graph, 'cycle-b');
    const nestedB = addNode(
      graph,
      createTestNode('frame', {
        componentLayer: { id: componentLayerId('nested-b') },
        instance: { componentSetId: b.set.id, variantId: b.variant.id },
        instanceOverrides: { properties: [] },
      }),
      'nested-b',
      a.variant.id,
    );
    const nestedA = addNode(
      graph,
      createTestNode('frame', {
        componentLayer: { id: componentLayerId('nested-a') },
        instance: { componentSetId: a.set.id, variantId: a.variant.id },
        instanceOverrides: { properties: [] },
      }),
      'nested-a',
      b.variant.id,
    );
    const root = instance(graph, 'cycle-root', a.set, a.variant, 0, 0);
    const components = testComponentIndex(graph, {
      sets: [a.set, b.set],
      variants: [
        { setId: a.set.id, node: a.variant },
        { setId: b.set.id, node: b.variant },
      ],
      layers: [
        {
          setId: a.set.id,
          variantId: a.variant.id,
          path: [nestedB.components.componentLayer!.id],
          node: nestedB,
        },
        {
          setId: b.set.id,
          variantId: b.variant.id,
          path: [nestedA.components.componentLayer!.id],
          node: nestedA,
        },
      ],
    });

    expect(
      resolveInstanceTree({
        pageId: PAGE_ID,
        graph,
        components,
        instanceId: root.id,
      }),
    ).toBeUndefined();
  });

  it('resolves a deep clipped occurrence and materializes only requested paths and clips', () => {
    const graph = createStandaloneSceneGraph();
    const { set, variant } = setAndVariant(graph, 'deep-output');
    let parentId = variant.id;
    for (let depth = 0; depth < 1_100; depth += 1) {
      const node = addNode(
        graph,
        createTestNode('frame', {
          componentLayer: { id: componentLayerId(`layer-${depth}`) },
          children: { clipContent: true },
        }),
        `deep-layer-${depth}`,
        parentId,
      );
      parentId = node.id;
    }
    const root = instance(graph, 'deep-root', set, variant, 0, 0);
    const components = testComponentIndex(graph, {
      sets: [set],
      variants: [{ setId: set.id, node: variant }],
      layers: [],
    });

    const result = resolveInstanceTreeResult({
      pageId: PAGE_ID,
      graph,
      components,
      instanceId: root.id,
    });
    expect(result.status).toBe('resolved');
    if (result.status !== 'resolved') throw new Error('missing occurrence');
    const leaf = result.tree.layers.at(-1)!;
    expect(leaf.layerPath).toHaveLength(1_100);
    expect(leaf.layerPath.at(-1)).toBe('layer-1099');
    expect(leaf.clipChain.length).toBeGreaterThanOrEqual(1_099);
    expect(leaf.target.kind === 'instance-layer' && leaf.target.layerPath).toBe(
      leaf.layerPath,
    );
    const parent = result.tree.layers.at(-2)!;
    expect(leaf.clipAncestor?.parent).toBe(parent.clipAncestor);
    expect(leaf.clipAncestor?.clip).toBe(leaf.clipChain.at(-1));
    expect(
      leaf.parentTarget?.kind === 'instance-layer' &&
        leaf.parentTarget.layerPath,
    ).toBe(parent.layerPath);
  });

  it('resolves a chain of 4096 nested component instances through the innermost layer', () => {
    const graph = createStandaloneSceneGraph();
    const depth = 4096;
    // Component sources can live on another page. Build its read index directly
    // so this resolver regression does not benchmark thousands of unrelated CRDT writes.
    const nodes = new Map<string, BaseNode>();
    const sets: BaseNode[] = [];
    const variants: { setId: string; node: BaseNode }[] = [];
    const childIds = new Map<string, string[]>();
    for (let i = 0; i < depth; i++) {
      const setId = `set-${i}`;
      const variantId = `variant-${i}`;
      const set = {
        ...createTestNode('frame', {
          componentSet: { defaultVariantId: variantId, variantAxes: [] },
        }),
        id: setId,
      };
      const variant = {
        ...createTestNode('frame', { componentVariant: { coordinates: {} } }),
        id: variantId,
        parentId: setId,
      };
      sets.push(set);
      variants.push({ setId, node: variant });
      nodes.set(setId, set);
      nodes.set(variantId, variant);
      const leaf = i + 1 === depth;
      const id = leaf ? 'leaf' : `instance-${i + 1}`;
      const child = createTestNode(leaf ? 'rect' : 'frame', {
        componentLayer: { id: componentLayerId(id) },
        ...(leaf
          ? {}
          : {
              instance: {
                componentSetId: `set-${i + 1}`,
                variantId: `variant-${i + 1}`,
              },
            }),
      });
      nodes.set(id, { ...child, id, parentId: variantId });
      childIds.set(setId, [variantId]);
      childIds.set(variantId, [id]);
    }
    const source: ComponentSourceScene = {
      getNode: (id) => nodes.get(id),
      getChildIds: (id) => childIds.get(id) ?? [],
      getChildren: (id) =>
        (childIds.get(id) ?? []).map((child) => nodes.get(child)!),
      getDescendants: () => {
        throw new Error('occurrence projection must visit direct children');
      },
    };
    const root = instance(graph, 'root', sets[0]!, variants[0]!.node, 0, 0);
    const components = testComponentIndex(source, {
      sets,
      variants,
      layers: [],
    });
    const tree = resolveInstanceTree({
      pageId: PAGE_ID,
      graph,
      components,
      instanceId: root.id,
    });
    expect(tree?.layers).toHaveLength(depth);
    const leaf = tree!.layers.at(-1)!;
    expect(leaf.node.id).toBe('leaf');
    expect(leaf.layerPath).toHaveLength(depth);
    const hierarchy = tree!.hierarchy;
    const selected = hierarchy.find({
      kind: 'instance-layer',
      instanceId: root.id,
      layerPath: leaf.layerPath,
    });
    expect(selected).toBe(leaf);
    expect(hierarchy.parentOf(leaf)).toBe(tree!.layers[depth - 2]);
    expect(hierarchy.childrenOf(tree!.root)).toEqual([tree!.layers[0]]);
    graph.destroy();
  }, 30_000);

  it('honors a caller-owned aggregate occurrence work budget', () => {
    const graph = createStandaloneSceneGraph();
    const { set, variant } = setAndVariant(graph, 'shared-budget');
    const root = instance(graph, 'budget-root', set, variant, 0, 0);
    const components = testComponentIndex(graph, {
      sets: [set],
      variants: [{ setId: set.id, node: variant }],
      layers: [],
    });
    const workBudget = createInstanceTreeWorkBudget(0);

    expect(
      resolveInstanceTreeResult({
        pageId: PAGE_ID,
        graph,
        components,
        instanceId: root.id,
        workBudget,
      }),
    ).toEqual({ status: 'rejected' });
    expect(workBudget.remaining).toBe(0);
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY])(
    'fails closed when a caller tampers with the work budget to %s',
    (remaining) => {
      const graph = createStandaloneSceneGraph();
      const { set, variant } = setAndVariant(graph, 'tampered-budget');
      const root = instance(graph, 'tampered-root', set, variant, 0, 0);
      const components = testComponentIndex(graph, {
        sets: [set],
        variants: [{ setId: set.id, node: variant }],
        layers: [],
      });
      const workBudget = { remaining };

      expect(
        resolveInstanceTreeResult({
          pageId: PAGE_ID,
          graph,
          components,
          instanceId: root.id,
          workBudget,
        }),
      ).toEqual({ status: 'rejected' });
    },
  );

  it('keeps factory budget state private from callers', () => {
    const workBudget = createInstanceTreeWorkBudget(100);

    expect(Reflect.set(workBudget, 'remaining', Number.POSITIVE_INFINITY)).toBe(
      false,
    );
    expect(workBudget.remaining).toBe(100);
  });

  it('marks a rejected aggregate budget as exhausted', () => {
    const graph = createStandaloneSceneGraph();
    const { set, variant } = setAndVariant(graph, 'overspent-budget');
    for (let index = 0; index < 10; index += 1) {
      addNode(
        graph,
        createTestNode('rect', {
          componentLayer: { id: componentLayerId(`budget-layer-${index}`) },
        }),
        `budget-source-${index}`,
        variant.id,
      );
    }
    const root = instance(graph, 'overspent-root', set, variant, 0, 0);
    const components = testComponentIndex(graph, {
      sets: [set],
      variants: [{ setId: set.id, node: variant }],
      layers: [],
    });
    const workBudget = createInstanceTreeWorkBudget(2);

    expect(
      resolveInstanceTreeResult({
        pageId: PAGE_ID,
        graph,
        components,
        instanceId: root.id,
        workBudget,
      }),
    ).toEqual({ status: 'rejected' });
    expect(workBudget.remaining).toBe(0);
  });

  function behaviorFixture() {
    const graph = createStandaloneSceneGraph();
    const { set, variant } = setAndVariant(graph, 'card');
    const layerId = componentLayerId('label');
    const entries: BehaviorEntry[] = [
      {
        id: 'src-e1',
        kind: 'hover',
        title: 'Lift',
        enabled: true,
        css: '&:hover{scale:1.05}',
      },
    ];
    const source = addNode(
      graph,
      createTestNode('rect', {
        transform: { x: 10, y: 15, width: 30, height: 20 },
        componentLayer: { id: layerId },
        behavior: { entries },
      }),
      'source-label',
      variant.id,
    );
    instance(graph, 'inst-a', set, variant, 100, 50);
    instance(graph, 'inst-b', set, variant, 500, 80);
    const components = testComponentIndex(graph, {
      sets: [set],
      variants: [{ setId: set.id, node: variant }],
      layers: [
        { setId: set.id, variantId: variant.id, path: [layerId], node: source },
      ],
    });
    return { graph, components, entries };
  }

  it('keeps behavior entry ids on occurrences and mints them for an independent duplicate', () => {
    const { graph, components, entries } = behaviorFixture();
    for (const instanceId of ['inst-a', 'inst-b']) {
      const tree = resolveInstanceTree({
        pageId: PAGE_ID,
        graph,
        components,
        instanceId,
      });
      const layer = tree!.layers.find(
        (candidate) => candidate.sourceNode.id === 'source-label',
      )!;
      expect(layer.node.components.behavior).toEqual({ entries });
      expect(layer.node.components.behavior).toEqual(
        layer.sourceNode.components.behavior,
      );
      expect(layer.node.components.behavior!.entries[0]!.id).toBe('src-e1');
    }

    const source = graph.getNode('source-label')!;
    const clone = cloneNode(source, 'independent');
    const clonedEntry = clone.components.behavior!.entries[0]!;
    expect(clonedEntry.id).not.toBe('src-e1');
    const { id: _cloneId, ...clonedContent } = clonedEntry;
    const { id: _sourceId, ...sourceContent } = entries[0]!;
    expect(clonedContent).toEqual(sourceContent);
  });
});

describe('instanceTreeWorkLimitForPage', () => {
  it('keeps the default for an ordinary page and grows with a large one', () => {
    // A small page with a multiplying instance tree is still refused at the
    // default; a page that is simply large is allowed work in proportion.
    expect(instanceTreeWorkLimitForPage(0)).toBe(1_000_000);
    expect(instanceTreeWorkLimitForPage(10_000)).toBe(1_000_000);
    expect(instanceTreeWorkLimitForPage(100_000)).toBe(6_400_000);
    expect(instanceTreeWorkLimitForPage(100_000.9)).toBe(6_400_000);
  });
});
