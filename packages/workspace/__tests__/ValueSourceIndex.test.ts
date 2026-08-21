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
  it('returns the exact direct consumer address for a referenced source', () => {
    const { graph } = freshGraph();
    const index = new ValueSourceIndex();
    graph.setHooks(index.createHooksForPage('p1', () => graph));
    graph.addNode(
      rectWithSources('n1', {
        'transform:width': source('{size.card}'),
      }),
    );

    expect(index.getConsumersForToken('size.card')).toEqual([
      {
        pageId: 'p1',
        sceneTarget: { kind: 'node', nodeId: 'n1' },
        bindingTarget: { kind: 'transform', field: 'width' },
      },
    ]);
  });

  it('returns exact instance-root and descendant override addresses', () => {
    const { graph } = freshGraph();
    const index = new ValueSourceIndex();
    graph.setHooks(index.createHooksForPage('p1', () => graph));
    graph.addNode(instanceWithOverrideSources('instance'));

    expect(index.getConsumersForToken('size.root')).toEqual([
      {
        pageId: 'p1',
        sceneTarget: { kind: 'node', nodeId: 'instance' },
        bindingTarget: { kind: 'transform', field: 'width' },
      },
    ]);
    expect(index.getConsumersForToken('size.child')).toEqual([
      {
        pageId: 'p1',
        sceneTarget: {
          kind: 'instance-layer',
          instanceId: 'instance',
          layerPath: [componentLayerId('child')],
        },
        bindingTarget: { kind: 'transform', field: 'height' },
      },
    ]);
  });

  it('updates one override consumer incrementally without scanning the graph', () => {
    const { graph } = freshGraph();
    const index = new ValueSourceIndex();
    graph.setHooks(index.createHooksForPage('p1', () => graph));
    const instance = instanceWithOverrideSources('instance');
    graph.addNode(instance);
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
    expect(index.getConsumersForToken('size.next')).toHaveLength(1);
    expect(index.getConsumersForToken('size.child')).toHaveLength(1);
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

  it('queries only consumers owned by one exact scene target', () => {
    const { graph } = freshGraph();
    const index = new ValueSourceIndex();
    graph.setHooks(index.createHooksForPage('p1', () => graph));
    graph.addNode(instanceWithOverrideSources('instance'));
    graph.addNode(
      rectWithSources('other', {
        'transform:width': source('{size.root}'),
      }),
    );

    expect(
      index.getConsumersForSceneTarget('p1', {
        kind: 'instance-layer',
        instanceId: 'instance',
        layerPath: [componentLayerId('child')],
      }),
    ).toEqual([
      {
        pageId: 'p1',
        sceneTarget: {
          kind: 'instance-layer',
          instanceId: 'instance',
          layerPath: [componentLayerId('child')],
        },
        bindingTarget: { kind: 'transform', field: 'height' },
      },
    ]);
  });

  describe('hooks diff-update', () => {
    it('onNodeAdded tracks every source on the new node', () => {
      const { graph } = freshGraph();
      const index = new ValueSourceIndex();
      graph.setHooks(index.createHooksForPage('p1', () => graph));
      graph.addNode(
        rectWithSources('n1', {
          'transform:width': source('{color.primary}'),
        }),
      );
      expect(index.getConsumersForToken('color.primary')).toHaveLength(1);
    });

    it('indexes every token referenced by a source, including inside expressions', () => {
      const { graph } = freshGraph();
      const index = new ValueSourceIndex();
      graph.setHooks(index.createHooksForPage('p1', () => graph));
      graph.addNode(
        rectWithSources('n1', {
          'transform:width': source('{spacing.base} * 2'),
          'transform:height': source('{spacing.lg}'),
        }),
      );
      expect(index.getConsumersForToken('spacing.base')).toHaveLength(1);
      expect(index.getConsumersForToken('spacing.lg')).toHaveLength(1);
    });

    it('indexes Color modifier amount and mix-color references', () => {
      const { graph } = freshGraph();
      const index = new ValueSourceIndex();
      graph.setHooks(index.createHooksForPage('p1', () => graph));
      graph.addNode(
        rectWithSources('n1', {
          'fill:fill-1:paint': {
            source: '{brand.base}',
            modifier: {
              type: 'mix',
              value: '{brand.amount}',
              color: '{brand.overlay}',
              space: 'srgb',
            },
          },
        }),
      );

      for (const path of ['brand.base', 'brand.amount', 'brand.overlay']) {
        expect(index.getConsumersForToken(path)).toHaveLength(1);
      }
    });

    it('does not index reference-free sources', () => {
      const { graph } = freshGraph();
      const index = new ValueSourceIndex();
      graph.setHooks(index.createHooksForPage('p1', () => graph));
      graph.addNode(
        rectWithSources('n1', {
          'transform:width': source('25 + 3'),
          'transform:height': source('1rem'),
        }),
      );
      expect(index.getConsumersForToken('25')).toEqual([]);
      expect(index.getConsumersForToken('3')).toEqual([]);
      expect(index.getConsumersForToken('1rem')).toEqual([]);
      expect(index.getConsumersForToken('rem')).toEqual([]);
    });

    it('onComponentChanged updates only the delta (old path gone, new path added)', () => {
      const { graph } = freshGraph();
      const index = new ValueSourceIndex();
      graph.setHooks(index.createHooksForPage('p1', () => graph));
      graph.addNode(
        rectWithSources('n1', { 'transform:width': source('{a}') }),
      );
      expect(index.getConsumersForToken('a')).toHaveLength(1);
      graph.updateComponent('n1', 'valueSources', {
        sources: { 'transform:width': source('{b}') },
      });
      expect(index.getConsumersForToken('a')).toEqual([]);
      expect(index.getConsumersForToken('b')).toHaveLength(1);
    });

    it('onNodeRemoved wipes all sources for that node', () => {
      const { graph } = freshGraph();
      const index = new ValueSourceIndex();
      graph.setHooks(index.createHooksForPage('p1', () => graph));
      graph.addNode(
        rectWithSources('n1', {
          'transform:width': source('{a}'),
          'transform:height': source('{b}'),
        }),
      );
      graph.removeNode('n1');
      expect(index.getConsumersForToken('a')).toEqual([]);
      expect(index.getConsumersForToken('b')).toEqual([]);
    });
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

  describe('rebuildPage', () => {
    it('scans the graph and seeds the index', () => {
      const { graph } = freshGraph();
      graph.addNode(
        rectWithSources('n1', { 'transform:width': source('{a}') }),
      );
      const index = new ValueSourceIndex();
      index.rebuildPage('p1', graph);
      expect(index.getConsumersForToken('a')).toHaveLength(1);
    });
  });
});
