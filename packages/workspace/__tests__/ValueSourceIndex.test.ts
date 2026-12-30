import { describe, it, expect, vi } from 'vitest';
import * as Y from 'yjs';
import { ValueSourceIndex } from '../src/indexes/ValueSourceIndex';
import {
  componentLayerId,
  SceneGraph,
  setInstancePropertyOverride,
} from '@repo/engine/scene';
import type { BaseNode, ValueSource } from '@repo/engine/nodes';

const ORIGIN = Symbol('test-origin');

function freshGraph() {
  const ydoc = new Y.Doc();
  const yNodes = ydoc.getMap<Y.Map<unknown>>('nodes');
  const graph = new SceneGraph(ydoc, yNodes, ORIGIN);
  return { ydoc, yNodes, graph };
}

function source(src: string) {
  return { source: src };
}

function rectWithSources(
  id: string,
  sources: Record<string, ValueSource>,
): BaseNode {
  return {
    id,
    type: 'rect',
    name: 'Rect',
    parentId: null,
    components: {
      transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
      appearance: {
        opacity: 1,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
      valueSources: { sources },
    },
  };
}

function instanceWithOverrideSources(id: string): BaseNode {
  const child = componentLayerId('child');
  return {
    ...rectWithSources(id, {}),
    components: {
      ...rectWithSources(id, {}).components,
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
              valueSource: { source: '{size.root}' },
            },
          },
          {
            layerPath: [child],
            property: {
              kind: 'component-field',
              component: 'transform',
              path: ['height'],
            },
            value: {
              kind: 'value',
              value: 50,
              valueSource: { source: '{size.child}' },
            },
          },
        ],
      },
    },
  };
}

describe('ValueSourceIndex', () => {
  it('indexes direct, expression and Color modifier references, then updates and removes only their owner', () => {
    const { graph } = freshGraph();
    const index = new ValueSourceIndex();
    graph.setHooks(index.createHooksForPage('p1', () => graph));
    const sources = {
      'transform:width': source('{size.card}'),
      'transform:height': source('{spacing.lg}'),
      'fill:fill-1:paint': {
        source: '{brand.base}',
        modifier: {
          type: 'mix',
          value: '{brand.amount}',
          color: '{brand.overlay}',
          space: 'srgb',
        },
      },
    } as const;
    graph.addNode(rectWithSources('n1', sources));
    graph.addNode(
      rectWithSources('expression', {
        'transform:width': source('{spacing.base} * 2'),
      }),
    );
    graph.addNode(
      rectWithSources('literal', {
        'transform:width': source('25 + 3'),
        'transform:height': source('1rem'),
      }),
    );
    const width = {
      pageId: 'p1',
      sceneTarget: { kind: 'node', nodeId: 'n1' },
      bindingTarget: { kind: 'transform', field: 'width' },
    };
    const height = {
      ...width,
      bindingTarget: { kind: 'transform', field: 'height' },
    };
    const expression = {
      ...width,
      sceneTarget: { kind: 'node', nodeId: 'expression' },
    };
    const colorPaths = ['brand.base', 'brand.amount', 'brand.overlay'];
    expect(index.getConsumersForToken('size.card')).toEqual([width]);
    expect(index.getConsumersForToken('spacing.base')).toEqual([expression]);
    expect(index.getConsumersForToken('spacing.lg')).toEqual([height]);
    for (const token of colorPaths)
      expect(index.getConsumersForToken(token)).toHaveLength(1);
    for (const literal of ['25', '3', '1rem', 'rem'])
      expect(index.getConsumersForToken(literal)).toEqual([]);

    graph.updateComponent('n1', 'valueSources', {
      sources: { ...sources, 'transform:width': source('{size.next}') },
    });
    expect(index.getConsumersForToken('size.card')).toEqual([]);
    expect(index.getConsumersForToken('size.next')).toEqual([width]);
    expect(index.getConsumersForToken('spacing.lg')).toEqual([height]);
    for (const token of colorPaths)
      expect(index.getConsumersForToken(token)).toHaveLength(1);

    graph.removeNode('n1');
    for (const token of ['size.next', 'spacing.lg', ...colorPaths]) {
      expect(index.getConsumersForToken(token)).toEqual([]);
    }
    expect(index.getConsumersForToken('spacing.base')).toEqual([expression]);
  });

  it('lists the consumers of a path in one order, with the sources they hold now', () => {
    const { graph } = freshGraph();
    const index = new ValueSourceIndex();
    graph.setHooks(index.createHooksForPage('p1', () => graph));
    const add = (id: string, width: string) =>
      graph.addNode(rectWithSources(id, { 'transform:width': source(width) }));
    const listed = (path: string) =>
      index
        .getSourcedConsumersForToken(path)
        .map(({ address, source }) => [address.sceneTarget, source.source]);
    const node = (nodeId: string) => ({ kind: 'node', nodeId });
    add('b', '{size}');
    add('c', '{size} * {scale}');
    expect(listed('size')).toEqual([
      [node('b'), '{size}'],
      [node('c'), '{size} * {scale}'],
    ]);
    add('a', '{size}');
    graph.updateComponent('b', 'valueSources', {
      sources: { 'transform:width': source('{size} + 1') },
    });
    expect(listed('size')).toEqual([
      [node('a'), '{size}'],
      [node('b'), '{size} + 1'],
      [node('c'), '{size} * {scale}'],
    ]);
    // One slot under two paths is one consumer.
    expect(index.getSourcedConsumersForToken('scale')[0]).toBe(
      index.getSourcedConsumersForToken('size')[2],
    );
    graph.removeNode('a');
    expect(listed('size')).toHaveLength(2);
    expect(index.getSourcedConsumersForToken('unknown')).toEqual([]);
  });

  it('indexes exact instance addresses and updates one override without scanning the graph', () => {
    const { graph } = freshGraph();
    const index = new ValueSourceIndex();
    graph.setHooks(index.createHooksForPage('p1', () => graph));
    const instance = instanceWithOverrideSources('instance');
    graph.addNode(instance);
    const root = {
      pageId: 'p1',
      sceneTarget: { kind: 'node', nodeId: 'instance' },
      bindingTarget: { kind: 'transform', field: 'width' },
    };
    const sceneTarget = {
      kind: 'instance-layer' as const,
      instanceId: 'instance',
      layerPath: [componentLayerId('child')],
    };
    const child = {
      pageId: 'p1',
      sceneTarget,
      bindingTarget: { kind: 'transform', field: 'height' },
    };
    expect(index.getConsumersForToken('size.root')).toEqual([root]);
    expect(index.getConsumersForToken('size.child')).toEqual([child]);

    const getAllNodes = vi.spyOn(graph, 'getAllNodes');
    graph.updateComponent('instance', 'instanceOverrides', {
      properties: setInstancePropertyOverride(
        instance.components.instanceOverrides!.properties,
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
            valueSource: { source: '{size.next}' },
          },
        },
      ),
    });
    expect(getAllNodes).not.toHaveBeenCalled();
    expect(index.getConsumersForToken('size.root')).toEqual([]);
    expect(index.getConsumersForToken('size.next')).toEqual([root]);
    expect(index.getConsumersForToken('size.child')).toEqual([child]);
    getAllNodes.mockRestore();

    graph.addNode(
      rectWithSources('other', { 'transform:height': source('{size.child}') }),
    );
    expect(index.getConsumersForToken('size.child')).toHaveLength(2);
    expect(index.getConsumersForSceneTarget('p1', sceneTarget)).toEqual([
      child,
    ]);
  });

  it('keeps owner bookkeeping collision-safe across arbitrary page and node IDs', () => {
    const index = new ValueSourceIndex();
    const first = freshGraph().graph;
    const second = freshGraph().graph;
    first.setHooks(index.createHooksForPage('a:b', () => first));
    second.setHooks(index.createHooksForPage('a', () => second));
    first.addNode(
      rectWithSources('c', { 'transform:width': source('{first}') }),
    );
    second.addNode(
      rectWithSources('b:c', { 'transform:width': source('{second}') }),
    );

    expect(index.getConsumersForToken('first')).toHaveLength(1);
    expect(index.getConsumersForToken('second')).toHaveLength(1);
    first.removeNode('c');
    expect(index.getConsumersForToken('first')).toEqual([]);
    expect(index.getConsumersForToken('second')).toHaveLength(1);
  });

  describe('removePage', () => {
    it('wipes only entries for the removed page; other pages untouched', () => {
      const index = new ValueSourceIndex();
      const first = freshGraph().graph;
      const second = freshGraph().graph;
      first.addNode(
        rectWithSources('n1', {
          'transform:width': source('{color.primary}'),
        }),
      );
      second.addNode(
        rectWithSources('n2', {
          'transform:width': source('{color.primary}'),
        }),
      );
      index.rebuildPage('p1', first);
      index.rebuildPage('p2', second);
      expect(index.getConsumersForToken('color.primary')).toHaveLength(2);
      expect(
        index.getConsumersForSceneTarget('p1', { kind: 'node', nodeId: 'n1' }),
      ).toEqual([
        {
          pageId: 'p1',
          sceneTarget: { kind: 'node', nodeId: 'n1' },
          bindingTarget: { kind: 'transform', field: 'width' },
        },
      ]);
      index.removePage('p1');
      expect(index.getConsumersForToken('color.primary')).toEqual([
        {
          pageId: 'p2',
          sceneTarget: { kind: 'node', nodeId: 'n2' },
          bindingTarget: { kind: 'transform', field: 'width' },
        },
      ]);
    });
  });
});
