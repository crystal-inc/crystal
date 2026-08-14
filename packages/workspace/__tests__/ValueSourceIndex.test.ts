import { describe, it, expect } from 'vitest';
import * as Y from 'yjs';
import { ValueSourceIndex } from '../src/indexes/ValueSourceIndex';
import { SceneGraph } from '@repo/engine/scene';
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
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
      valueSources: { sources },
    },
  };
}

describe('ValueSourceIndex', () => {
  describe('track / untrack', () => {
    it('round-trips a single binding', () => {
      const index = new ValueSourceIndex();
      index.track('color.primary', 'p1', 'n1');
      expect(index.getNodesForVariable('color.primary')).toEqual([
        { pageId: 'p1', nodeId: 'n1' },
      ]);
      index.untrack('color.primary', 'p1', 'n1');
      expect(index.getNodesForVariable('color.primary')).toEqual([]);
    });

    it('untrackNode wipes all paths for one node in O(paths)', () => {
      const index = new ValueSourceIndex();
      index.track('a', 'p1', 'n1');
      index.track('b', 'p1', 'n1');
      index.track('a', 'p1', 'n2');
      index.untrackNode('p1', 'n1');
      expect(index.getNodesForVariable('a')).toEqual([{ pageId: 'p1', nodeId: 'n2' }]);
      expect(index.getNodesForVariable('b')).toEqual([]);
    });

    it('ignores duplicate track calls', () => {
      const index = new ValueSourceIndex();
      index.track('a', 'p1', 'n1');
      index.track('a', 'p1', 'n1');
      expect(index.getNodesForVariable('a')).toHaveLength(1);
    });
  });

  describe('hooks diff-update', () => {
    it('onNodeAdded tracks every source on the new node', () => {
      const { graph } = freshGraph();
      const index = new ValueSourceIndex();
      graph.setHooks(index.createHooksForPage('p1', () => graph));
      graph.addNode(rectWithSources('n1', { fill: source('{color.primary}') }));
      expect(index.getNodesForVariable('color.primary')).toEqual([
        { pageId: 'p1', nodeId: 'n1' },
      ]);
    });

    it('indexes every variable referenced by a source, including inside expressions', () => {
      const { graph } = freshGraph();
      const index = new ValueSourceIndex();
      graph.setHooks(index.createHooksForPage('p1', () => graph));
      graph.addNode(
        rectWithSources('n1', {
          'transform:width': source('{spacing.base} * 2'),
          'transform:height': source('{spacing.lg}'),
        }),
      );
      expect(index.getNodesForVariable('spacing.base')).toEqual([
        { pageId: 'p1', nodeId: 'n1' },
      ]);
      expect(index.getNodesForVariable('spacing.lg')).toEqual([
        { pageId: 'p1', nodeId: 'n1' },
      ]);
    });

    it('indexes Color modifier amount and mix-color references', () => {
      const { graph } = freshGraph();
      const index = new ValueSourceIndex();
      graph.setHooks(index.createHooksForPage('p1', () => graph));
      graph.addNode(
        rectWithSources('n1', {
          fill: {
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
        expect(index.getNodesForVariable(path)).toEqual([
          { pageId: 'p1', nodeId: 'n1' },
        ]);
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
      expect(index.getNodesForVariable('25')).toEqual([]);
      expect(index.getNodesForVariable('3')).toEqual([]);
      expect(index.getNodesForVariable('1rem')).toEqual([]);
      expect(index.getNodesForVariable('rem')).toEqual([]);
    });

    it('onComponentChanged updates only the delta (old path gone, new path added)', () => {
      const { graph } = freshGraph();
      const index = new ValueSourceIndex();
      graph.setHooks(index.createHooksForPage('p1', () => graph));
      graph.addNode(rectWithSources('n1', { fill: source('{a}') }));
      expect(index.getNodesForVariable('a')).toHaveLength(1);
      graph.updateComponent('n1', 'valueSources', {
        sources: { fill: source('{b}') },
      });
      expect(index.getNodesForVariable('a')).toEqual([]);
      expect(index.getNodesForVariable('b')).toEqual([{ pageId: 'p1', nodeId: 'n1' }]);
    });

    it('onNodeRemoved wipes all sources for that node', () => {
      const { graph } = freshGraph();
      const index = new ValueSourceIndex();
      graph.setHooks(index.createHooksForPage('p1', () => graph));
      graph.addNode(
        rectWithSources('n1', {
          fill: source('{a}'),
          stroke: source('{b}'),
        }),
      );
      graph.removeNode('n1');
      expect(index.getNodesForVariable('a')).toEqual([]);
      expect(index.getNodesForVariable('b')).toEqual([]);
    });
  });

  describe('removePage', () => {
    it('wipes only entries for the removed page; other pages untouched', () => {
      const index = new ValueSourceIndex();
      index.track('color.primary', 'p1', 'n1');
      index.track('color.primary', 'p2', 'n2');
      index.removePage('p1');
      expect(index.getNodesForVariable('color.primary')).toEqual([
        { pageId: 'p2', nodeId: 'n2' },
      ]);
    });
  });

  describe('rebuildPage', () => {
    it('scans the graph and seeds the index', () => {
      const { graph } = freshGraph();
      graph.addNode(rectWithSources('n1', { fill: source('{a}') }));
      const index = new ValueSourceIndex();
      index.rebuildPage('p1', graph);
      expect(index.getNodesForVariable('a')).toEqual([{ pageId: 'p1', nodeId: 'n1' }]);
    });
  });
});
