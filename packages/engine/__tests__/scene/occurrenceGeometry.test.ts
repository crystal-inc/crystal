import { describe, expect, it } from 'vitest';
import { IDENTITY_AFFINE } from '../../src/geometry';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
} from '../../src/layout';
import type { BaseNode, SubPath } from '../../src/nodes';
import { detachInstanceInPlace } from '../../src/operations';
import {
  componentLayerId,
  createInstanceTreeWorkBudget,
  nodeShapeDistance,
  resolveInstanceTree,
  resolveSceneTarget,
  type InstancePropertyOverride,
} from '../../src/scene';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
  createTestNode,
} from '../../src/testing';

const PAGE = 'page';

const corner = (x: number, y: number) => ({
  x,
  y,
  handleIn: null,
  handleOut: null,
  vertexType: 'straight' as const,
});
/** A triangle over the left half of its 20 by 20 box. */
const triangle: SubPath = {
  closed: true,
  vertices: [corner(0, 0), corner(10, 10), corner(0, 20)],
};
const farthest = (node: BaseNode) =>
  Math.max(
    ...node.components.path!.subPaths.flatMap(({ vertices }) =>
      vertices.map(({ x }) => x),
    ),
  );

/** `card` holds an `icon` path beside a `rule` line that fills the row. */
function scene(overrides: readonly (readonly [string, string[], unknown])[]) {
  const graph = createStandaloneSceneGraph();
  const add = (node: BaseNode, id: string, parentId: string | null = null) => {
    node.id = id;
    graph.addNode(node, parentId);
  };
  const layer = (id: string) => ({
    componentLayer: { id: componentLayerId(id) },
  });
  add(
    createTestNode('frame', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    }),
    'set',
  );
  add(
    createTestNode('frame', {
      componentVariant: { coordinates: {} },
      transform: { width: 60, height: 20 },
      children: {
        clipContent: false,
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          direction: 'horizontal',
          sizing: { horizontal: 'fixed', vertical: 'fixed' },
        },
      },
    }),
    'variant',
    'set',
  );
  add(
    createTestNode('path', {
      ...layer('icon'),
      transform: { width: 20, height: 20 },
      path: { subPaths: [triangle], fillRule: 'nonzero' },
    }),
    'icon',
    'variant',
  );
  add(
    createTestNode('line', {
      ...layer('rule'),
      layoutChild: {
        ...DEFAULT_FLEX_ITEM_LAYOUT,
        sizing: { horizontal: 'fill', vertical: 'fixed' },
      },
      transform: { width: 40, height: 0 },
      points: {
        points: [
          [0, 0],
          [40, 0],
        ],
      },
    }),
    'rule',
    'variant',
  );
  add(
    createTestNode('frame', {
      transform: { width: 60, height: 20 },
      instance: { componentSetId: 'set', variantId: 'variant' },
      instanceOverrides: {
        properties: overrides.map(
          ([path, [component, ...property], value]) =>
            ({
              layerPath: path === '' ? [] : [componentLayerId(path)],
              property: { kind: 'component-field', component, path: property },
              value: { kind: 'value', value },
            }) as unknown as InstancePropertyOverride,
        ),
      },
    }),
    'instance',
  );
  const input = {
    pageId: PAGE,
    graph,
    components: createTestComponentIndex(graph, PAGE),
    instanceId: 'instance',
  };
  const read = (id: string) =>
    resolveInstanceTree(input)!.layers.find(
      ({ sourceNode }) => sourceNode.id === id,
    )!;
  return { graph, input, read };
}

const WIDTH = ['transform', 'width'];

describe('baked geometry of a layer an instance shows', () => {
  it('follows the size the instance gives the layer', () => {
    const { input, read } = scene([
      ['icon', WIDTH, 60],
      ['icon', ['path', 'fillRule'], 'evenodd'],
    ]);
    const { node, sourceNode } = read('icon');
    expect(farthest(node)).toBe(30);
    expect(node.components.path!.fillRule).toBe('evenodd');
    expect(farthest(sourceNode)).toBe(10);
    // The point lies in the stretched triangle and outside the one drawn.
    const point = { x: 20, y: 10 };
    expect(nodeShapeDistance(node, IDENTITY_AFFINE, point)).toBe(0);
    expect(
      nodeShapeDistance(sourceNode, IDENTITY_AFFINE, point),
    ).toBeGreaterThan(5);
    const found = resolveSceneTarget({
      ...input,
      target: {
        kind: 'instance-layer',
        instanceId: 'instance',
        layerPath: [componentLayerId('icon')],
      },
    });
    expect(found?.node.components.path).toEqual(node.components.path);
  });

  it('follows the size the layout around the layer gives it', () => {
    const { read } = scene([['', WIDTH, 100]]);
    const { node } = read('rule');
    expect(node.components.transform.width).toBe(50);
    expect(node.components.points!.points).toEqual([
      [0, 0],
      [50, 0],
    ]);
  });

  it('is the source geometry itself at the source size', () => {
    const { read } = scene([['icon', ['transform', 'x'], 3]]);
    const { node, sourceNode } = read('icon');
    expect(node.components.path!.subPaths).toBe(
      sourceNode.components.path!.subPaths,
    );
    const spent = (width: number | null) => {
      const { input } = scene(width === null ? [] : [['icon', WIDTH, width]]);
      const workBudget = createInstanceTreeWorkBudget(10_000);
      resolveInstanceTree({ ...input, workBudget });
      return 10_000 - workBudget.remaining;
    };
    expect(spent(21)).toBeGreaterThan(spent(20));
  });

  it('detaches each physical path sharing a logical layer with its own vertices', () => {
    const { graph, input } = scene([]);
    graph.addNode(
      createTestNode('path', {
        componentLayer: { id: componentLayerId('icon') },
        transform: { width: 20, height: 20 },
        path: {
          fillRule: 'nonzero',
          subPaths: [
            { closed: true, vertices: [...triangle.vertices, corner(20, 20)] },
          ],
        },
      }),
      'variant',
    );
    expect(
      detachInstanceInPlace({
        instancePageId: PAGE,
        instanceGraph: graph,
        components: input.components,
        instanceId: 'instance',
      }),
    ).toBeNull();
    const paths = graph
      .getChildren('instance')
      .filter(({ type }) => type === 'path');
    expect(paths.map(farthest)).toEqual([10, 20]);
  });

  it('stays when the instance is detached', () => {
    const { graph, input } = scene([['icon', WIDTH, 60]]);
    expect(
      detachInstanceInPlace({
        instancePageId: PAGE,
        instanceGraph: graph,
        components: input.components,
        instanceId: 'instance',
      }),
    ).toBeNull();
    const icon = graph
      .getChildren('instance')
      .find(({ type }) => type === 'path')!;
    expect(icon.components.transform.width).toBe(60);
    expect(farthest(icon)).toBe(30);
  });
});
