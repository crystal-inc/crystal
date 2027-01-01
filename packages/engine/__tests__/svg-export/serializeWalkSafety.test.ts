import { describe, expect, it, vi } from 'vitest';
import type { Fill } from '@repo/paint';
import { createInstanceNode, createNode } from '../../src/nodes/factory';
import type {
  ComponentIndexReader,
  ComponentSourceScene,
} from '../../src/scene/ComponentIndexReader';
import { componentLayerId } from '../../src/scene/componentIdentity';
import type { SceneGraphLike } from '../../src/scene/SceneGraphLike';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
} from '../../src/testing';
import { serializeNodeToSvg } from '../../src/svg-export/serialize';

function graphWithChildEdges(
  graph: SceneGraphLike,
  roots: readonly string[],
  childIds: ReadonlyMap<string, readonly string[]>,
): SceneGraphLike {
  return new Proxy(graph, {
    get(target, property, receiver) {
      if (property === 'getRootIds') return () => roots;
      if (property === 'getChildIds') {
        return (parentId: string | null) =>
          parentId === null
            ? roots
            : (childIds.get(parentId) ?? target.getChildIds(parentId));
      }
      const value = Reflect.get(target, property, receiver) as unknown;
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

function idsThatRejectBulkAdaptation(
  ids: readonly string[],
  length: number,
  method: 'map' | 'flatMap',
): readonly string[] {
  return new Proxy(ids, {
    get(target, property, receiver) {
      if (property === 'length') return length;
      if (property === method) {
        throw new Error(`${method} ran before scene-walk fanout preflight`);
      }
      return Reflect.get(target, property, receiver) as unknown;
    },
  });
}

describe('serializeNodeToSvg: bounded scene walk', () => {
  it('serializes a deep instance hierarchy with linear logical-path work', () => {
    const depth = 512;
    const red: Fill = {
      paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
      opacity: 1,
      visible: true,
    };
    const set = {
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
      }),
      id: 'set',
    };
    const variant = {
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
        componentVariant: { coordinates: {} },
      }),
      id: 'variant',
      parentId: set.id,
    };
    const sourceNodes = new Map<string, ReturnType<typeof createNode>>();
    const children = new Map<string, string[]>();
    let parentId = variant.id;
    for (let index = 0; index < depth; index += 1) {
      const source = {
        ...createNode(index === depth - 1 ? 'rect' : 'frame', {
          transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
          componentLayer: { id: componentLayerId(`layer-${index}`) },
          ...(index === depth - 1 ? { fills: { fills: [red] } } : {}),
        }),
        id: `source-${index}`,
        parentId,
      };
      sourceNodes.set(source.id, source);
      children.set(parentId, [source.id]);
      parentId = source.id;
    }
    const sourceScene: ComponentSourceScene = {
      getNode: (id) =>
        id === set.id ? set : id === variant.id ? variant : sourceNodes.get(id),
      getChildIds: (id) => children.get(id) ?? [],
      getChildren: (id) =>
        (children.get(id) ?? []).flatMap((childId) => {
          const child = sourceNodes.get(childId);
          return child ? [child] : [];
        }),
      getDescendants: () => [...sourceNodes.values()],
    };
    const components: ComponentIndexReader = {
      resolveComponentSet: ({ nodeId }) =>
        nodeId === set.id
          ? {
              address: { pageId: 'page', nodeId: set.id },
              node: set,
              scene: sourceScene,
            }
          : undefined,
      getComponentSet: ({ nodeId }) => (nodeId === set.id ? set : undefined),
      getVariant: ({ variantId }) =>
        variantId === variant.id ? variant : undefined,
      getVariantLayer: () => undefined,
      getInstances: () => [],
    };
    const graph = createStandaloneSceneGraph();
    const instance = {
      ...createInstanceNode({
        transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
        componentSetId: set.id,
        variantId: variant.id,
      }),
      id: 'instance',
    };
    const slice = {
      ...createNode('slice', {
        transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
      }),
      id: 'slice',
    };
    graph.addNode(instance);
    graph.addNode(slice);

    const arrayIterator = Object.getOwnPropertyDescriptor(
      Array.prototype,
      Symbol.iterator,
    )!;
    const originalIterator = arrayIterator.value as (
      this: unknown[],
    ) => ArrayIterator<unknown>;
    let copiedLayerPathSegments = 0;
    Object.defineProperty(Array.prototype, Symbol.iterator, {
      ...arrayIterator,
      value(this: unknown[]): ArrayIterator<unknown> {
        if (
          this.length > 0 &&
          typeof this[0] === 'string' &&
          this[0].startsWith('layer-')
        ) {
          copiedLayerPathSegments += this.length;
        }
        return originalIterator.call(this);
      },
    });
    let result: ReturnType<typeof serializeNodeToSvg>;
    try {
      result = serializeNodeToSvg(graph, slice.id, {
        scene: { pageId: 'page', components },
      });
    } finally {
      Object.defineProperty(Array.prototype, Symbol.iterator, arrayIterator);
    }

    expect(result.ok).toBe(true);
    expect(result.svg).toContain('fill="#ff0000"');
    expect(copiedLayerPathSegments).toBeLessThan(depth * 8);
  });

  it('exports 2,777 cards whose nested instance keeps only its own opacity', () => {
    const graph = createStandaloneSceneGraph();
    const transform = { x: 0, y: 0, width: 20, height: 20, rotation: 0 };
    const component = () => {
      const variant = createNode('frame', {
        transform,
        children: { clipContent: false },
        componentVariant: { coordinates: {} },
      });
      const set = createNode('frame', {
        componentSet: { defaultVariantId: variant.id, variantAxes: [] },
      });
      graph.addNode(set);
      graph.addNode(variant, set.id);
      return { componentSetId: set.id, variantId: variant.id, transform };
    };
    const leaf = component();
    graph.addNode(
      createNode('rect', {
        transform,
        componentLayer: { id: componentLayerId('art') },
      }),
      leaf.variantId,
    );
    const card = component();
    const nested = createInstanceNode(leaf);
    nested.components.componentLayer = { id: componentLayerId('nested') };
    nested.components.instanceOverrides = {
      properties: [
        {
          layerPath: [],
          property: {
            kind: 'component-field',
            component: 'appearance',
            path: ['opacity'],
          },
          value: { kind: 'value', value: 0.5 },
        },
      ],
    };
    graph.addNode(nested, card.variantId);
    const root = createNode('frame', {
      transform,
      children: { clipContent: false },
    });
    graph.addNode(root);
    graph.batchUpdate(() => {
      for (let i = 0; i < 2_777; i++)
        graph.addNode(createInstanceNode(card), root.id);
    });
    const result = serializeNodeToSvg(graph, root.id, {
      scene: { pageId: 'page', components: createTestComponentIndex(graph) },
    });
    expect(result.ok).toBe(true);
    expect(result.svg.match(/opacity="0.5"/g)).toHaveLength(2_777);
  });

  it('rejects over-budget document roots before allocating root adapters', () => {
    const graph = createStandaloneSceneGraph();
    const slice = {
      ...createNode('slice', {
        transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
      }),
      id: 'wide-roots-slice',
    };
    graph.addNode(slice);
    const wideRoots = idsThatRejectBulkAdaptation(
      [slice.id],
      100_001,
      'flatMap',
    );
    const malformed = graphWithChildEdges(graph, wideRoots, new Map());

    expect(serializeNodeToSvg(malformed, slice.id)).toMatchObject({
      ok: false,
      svg: '',
      error: { kind: 'resource-limit', limit: 'scene' },
    });
  });

  it('rejects over-budget child fanout before allocating child adapters', () => {
    const graph = createStandaloneSceneGraph();
    const root = {
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
      }),
      id: 'wide-child-root',
    };
    graph.addNode(root);
    const wideChildren = idsThatRejectBulkAdaptation(
      ['missing-child'],
      100_001,
      'map',
    );
    const malformed = graphWithChildEdges(
      graph,
      [root.id],
      new Map([[root.id, wideChildren]]),
    );

    expect(serializeNodeToSvg(malformed, root.id)).toMatchObject({
      ok: false,
      svg: '',
      error: { kind: 'resource-limit', limit: 'scene' },
    });
  });

  it('uses the same bounded child list for markup and the uncropped viewBox', () => {
    const graph = createStandaloneSceneGraph();
    const root = createNode('frame');
    const child = createNode('rect', {
      transform: { x: 150, y: 0, width: 20, height: 30, rotation: 0 },
    });
    graph.addNode(root);
    graph.addNode(child, root.id);
    let reads = 0;
    const read = vi.spyOn(graph, 'getChildIds').mockImplementation((id) => {
      if (id !== root.id) return [];
      if (++reads > 1) throw new Error('export reread the live child list');
      return [child.id];
    });
    try {
      const result = serializeNodeToSvg(graph, root.id, {
        contentsOnly: false,
      });
      expect(result.ok).toBe(true);
      expect(result.svg).toContain('viewBox="0 0 170 100"');
      expect(reads).toBe(1);
    } finally {
      read.mockRestore();
    }
  });

  it('does not resolve a physically hidden instance before pruning its subtree', () => {
    const graph = createStandaloneSceneGraph();
    const created = createInstanceNode({
      transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
      componentSetId: 'hidden-set',
      variantId: 'hidden-variant',
    });
    const hidden = {
      ...created,
      id: 'hidden-instance',
      components: {
        ...created.components,
        appearance: { ...created.components.appearance, visible: false },
      },
    };
    const visible = {
      ...createNode('rect', {
        transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
        fills: {
          fills: [
            {
              paint: {
                type: 'solid' as const,
                color: { r: 1, g: 0, b: 0, a: 1 },
              },
              opacity: 1,
              visible: true,
            },
          ],
        },
      }),
      id: 'visible-sibling',
    };
    const slice = {
      ...createNode('slice', {
        transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
      }),
      id: 'hidden-instance-slice',
    };
    graph.addNode(hidden);
    graph.addNode(visible);
    graph.addNode(slice);
    const components: ComponentIndexReader = {
      resolveComponentSet: () => {
        throw new Error('hidden instance was resolved');
      },
      getComponentSet: () => undefined,
      getVariant: () => undefined,
      getVariantLayer: () => undefined,
      getInstances: () => [],
    };

    const result = serializeNodeToSvg(graph, slice.id, {
      scene: { pageId: 'page', components },
    });

    expect(result.ok).toBe(true);
    expect(result.svg).toContain('fill="#ff0000"');
  });

  it('prunes an effectively hidden virtual subtree before its work budget', () => {
    const graph = createStandaloneSceneGraph();
    const set = {
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
        componentSet: { defaultVariantId: 'hidden-variant', variantAxes: [] },
      }),
      id: 'hidden-set',
    };
    const createdVariant = createNode('frame', {
      transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
      componentVariant: { coordinates: {} },
    });
    const variant = {
      ...createdVariant,
      id: 'hidden-variant',
      parentId: set.id,
      components: {
        ...createdVariant.components,
        appearance: {
          ...createdVariant.components.appearance,
          visible: false,
        },
      },
    };
    const tooManyChildren = idsThatRejectBulkAdaptation(
      ['unreadable-hidden-child'],
      100_001,
      'flatMap',
    );
    const sourceScene: ComponentSourceScene = {
      getNode: (id) =>
        id === set.id ? set : id === variant.id ? variant : undefined,
      getChildIds: (id) => (id === variant.id ? tooManyChildren : []),
      getChildren: () => [],
      getDescendants: () => [],
    };
    const components: ComponentIndexReader = {
      resolveComponentSet: ({ nodeId }) =>
        nodeId === set.id
          ? {
              address: { pageId: 'page', nodeId: set.id },
              node: set,
              scene: sourceScene,
            }
          : undefined,
      getComponentSet: ({ nodeId }) => (nodeId === set.id ? set : undefined),
      getVariant: ({ variantId }) =>
        variantId === variant.id ? variant : undefined,
      getVariantLayer: () => undefined,
      getInstances: () => [],
    };
    const outer = {
      ...createInstanceNode({
        transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
        componentSetId: set.id,
        variantId: variant.id,
      }),
      id: 'hidden-outer',
    };
    const visible = {
      ...createNode('rect', {
        transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
        fills: {
          fills: [
            {
              paint: {
                type: 'solid' as const,
                color: { r: 1, g: 0, b: 0, a: 1 },
              },
              opacity: 1,
              visible: true,
            },
          ],
        },
      }),
      id: 'visible-after-hidden-virtual',
    };
    const slice = {
      ...createNode('slice', {
        transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
      }),
      id: 'hidden-virtual-slice',
    };
    graph.addNode(outer);
    graph.addNode(visible);
    graph.addNode(slice);

    const result = serializeNodeToSvg(graph, slice.id, {
      scene: { pageId: 'page', components },
    });

    expect(result.ok).toBe(true);
    expect(result.svg).toContain('fill="#ff0000"');
  });

  it('rejects a malformed physical cycle without returning a partial SVG', () => {
    const graph = createStandaloneSceneGraph();
    const first = {
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
      }),
      id: 'first',
    };
    const second = {
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
      }),
      id: 'second',
    };
    const slice = {
      ...createNode('slice', {
        transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
      }),
      id: 'slice',
    };
    graph.addNode(first);
    graph.addNode(second);
    graph.addNode(slice);

    let reads = 0;
    const malformed = graphWithChildEdges(
      graph,
      [first.id, slice.id],
      new Map([
        [first.id, [second.id]],
        [second.id, [first.id]],
      ]),
    );
    const guarded = new Proxy(malformed, {
      get(target, property, receiver) {
        if (property !== 'getChildIds')
          return Reflect.get(target, property, receiver) as unknown;
        return (parentId: string | null) => {
          reads += 1;
          if (reads > 32) throw new Error('test stopped an unbounded walk');
          return target.getChildIds(parentId);
        };
      },
    });

    expect(serializeNodeToSvg(guarded, slice.id)).toMatchObject({
      ok: false,
      svg: '',
      error: {
        kind: 'failed',
        detail: 'SVG export scene contains a cycle',
      },
      report: { outcomes: [] },
    });
  });

  it('applies the same cycle rejection to ordinary subtree SVG export', () => {
    const graph = createStandaloneSceneGraph();
    const first = {
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
      }),
      id: 'ordinary-first',
    };
    const second = {
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
      }),
      id: 'ordinary-second',
    };
    graph.addNode(first);
    graph.addNode(second);
    const malformed = graphWithChildEdges(
      graph,
      [first.id],
      new Map([
        [first.id, [second.id]],
        [second.id, [first.id]],
      ]),
    );
    let reads = 0;
    const guarded = new Proxy(malformed, {
      get(target, property, receiver) {
        if (property !== 'getChildIds')
          return Reflect.get(target, property, receiver) as unknown;
        return (parentId: string | null) => {
          reads += 1;
          if (reads > 32) throw new Error('test stopped an unbounded walk');
          return target.getChildIds(parentId);
        };
      },
    });

    expect(serializeNodeToSvg(guarded, first.id)).toMatchObject({
      ok: false,
      svg: '',
      error: {
        kind: 'failed',
        detail: 'SVG export scene contains a cycle',
      },
    });
  });

  it('rejects a nested virtual instance cycle instead of silently truncating it', () => {
    const graph = createStandaloneSceneGraph();
    const setA = {
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
        componentSet: { defaultVariantId: 'variant-a', variantAxes: [] },
      }),
      id: 'set-a',
    };
    const variantA = {
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
        componentVariant: { coordinates: {} },
      }),
      id: 'variant-a',
    };
    const nestedBBase = createInstanceNode({
      transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
      componentSetId: 'set-b',
      variantId: 'variant-b',
    });
    const nestedB = {
      ...nestedBBase,
      id: 'nested-b',
      components: {
        ...nestedBBase.components,
        componentLayer: { id: componentLayerId('nested-b') },
      },
    };
    const setB = {
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
        componentSet: { defaultVariantId: 'variant-b', variantAxes: [] },
      }),
      id: 'set-b',
    };
    const variantB = {
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
        componentVariant: { coordinates: {} },
      }),
      id: 'variant-b',
    };
    const nestedABase = createInstanceNode({
      transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
      componentSetId: setA.id,
      variantId: variantA.id,
    });
    const nestedA = {
      ...nestedABase,
      id: 'nested-a',
      components: {
        ...nestedABase.components,
        componentLayer: { id: componentLayerId('nested-a') },
      },
    };
    const outer = {
      ...createInstanceNode({
        transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
        componentSetId: setA.id,
        variantId: variantA.id,
      }),
      id: 'outer',
    };
    const slice = {
      ...createNode('slice', {
        transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
      }),
      id: 'slice',
    };
    graph.addNode(setA);
    graph.addNode(variantA, setA.id);
    graph.addNode(nestedB, variantA.id);
    graph.addNode(setB);
    graph.addNode(variantB, setB.id);
    graph.addNode(nestedA, variantB.id);
    graph.addNode(outer);
    graph.addNode(slice);

    expect(
      serializeNodeToSvg(graph, slice.id, {
        scene: {
          pageId: 'page',
          components: createTestComponentIndex(graph),
        },
      }),
    ).toMatchObject({
      ok: false,
      svg: '',
      error: {
        kind: 'failed',
        detail: 'SVG export scene contains a cycle',
      },
    });
  });

  it('rejects virtual instance expansion beyond the cumulative work budget', () => {
    const graph = createStandaloneSceneGraph();
    const set = {
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
      }),
      id: 'set',
    };
    const variant = {
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
        componentVariant: { coordinates: {} },
      }),
      id: 'variant',
      parentId: set.id,
    };
    const source = {
      ...createNode('rect', {
        transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
        componentLayer: { id: componentLayerId('repeated') },
      }),
      id: 'source',
      parentId: variant.id,
    };
    const repeated = Array.from({ length: 100_001 }, () => source);
    const sourceScene: ComponentSourceScene = {
      getNode: (id) =>
        id === set.id ? set : id === variant.id ? variant : source,
      getChildIds: (id) =>
        id === variant.id ? repeated.map((node) => node.id) : [],
      getChildren: (id) => (id === variant.id ? repeated : []),
      getDescendants: () => repeated,
    };
    const components: ComponentIndexReader = {
      resolveComponentSet: ({ nodeId }) =>
        nodeId === set.id
          ? {
              address: { pageId: 'page', nodeId: set.id },
              node: set,
              scene: sourceScene,
            }
          : undefined,
      getComponentSet: ({ nodeId }) => (nodeId === set.id ? set : undefined),
      getVariant: ({ variantId }) =>
        variantId === variant.id ? variant : undefined,
      getVariantLayer: () => undefined,
      getInstances: () => [],
    };
    const outer = {
      ...createInstanceNode({
        transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
        componentSetId: set.id,
        variantId: variant.id,
      }),
      id: 'outer',
    };
    const slice = {
      ...createNode('slice', {
        transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
      }),
      id: 'slice',
    };
    graph.addNode(outer);
    graph.addNode(slice);

    expect(
      serializeNodeToSvg(graph, slice.id, {
        scene: { pageId: 'page', components },
      }),
    ).toMatchObject({
      ok: false,
      svg: '',
      error: {
        kind: 'resource-limit',
        limit: 'scene',
        detail: 'SVG export scene walk exceeded its work budget',
      },
    });
  });

  it('rejects an over-budget instance override index before iterating its records', () => {
    const graph = createStandaloneSceneGraph();
    const set = {
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
      }),
      id: 'override-set',
    };
    const variant = {
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
        componentVariant: { coordinates: {} },
      }),
      id: 'override-variant',
    };
    const override = {
      layerPath: [],
      property: { kind: 'node-field' as const, field: 'name' as const },
      value: { kind: 'value' as const, value: 'Overridden' },
    };
    const guardedOverrides = new Proxy([override], {
      get(target, property, receiver) {
        if (property === 'length') return 100_001;
        if (property === Symbol.iterator) {
          throw new Error('override records iterated before budget preflight');
        }
        return Reflect.get(target, property, receiver) as unknown;
      },
    });
    const createdOuter = createInstanceNode({
      transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
      componentSetId: set.id,
      variantId: variant.id,
    });
    const outer = {
      ...createdOuter,
      id: 'override-outer',
    };
    const guardedOuter = {
      ...outer,
      components: {
        ...createdOuter.components,
        instanceOverrides: { properties: guardedOverrides },
      },
    };
    const slice = {
      ...createNode('slice', {
        transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
      }),
      id: 'override-slice',
    };
    graph.addNode(set);
    graph.addNode(variant, set.id);
    graph.addNode(outer);
    graph.addNode(slice);
    const malformed = new Proxy(graph, {
      get(target, property, receiver) {
        if (property === 'getNode') {
          return (id: string) =>
            id === outer.id ? guardedOuter : target.getNode(id);
        }
        const value = Reflect.get(target, property, receiver) as unknown;
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });

    expect(
      serializeNodeToSvg(malformed, slice.id, {
        scene: {
          pageId: 'page',
          components: createTestComponentIndex(graph),
        },
      }),
    ).toMatchObject({
      ok: false,
      svg: '',
      error: {
        kind: 'resource-limit',
        limit: 'scene',
        detail: 'SVG export scene walk exceeded its work budget',
      },
    });
  });
});
