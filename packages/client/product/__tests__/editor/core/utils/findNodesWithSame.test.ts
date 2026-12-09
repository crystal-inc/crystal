import { uniformValue } from '@repo/shared';
import { describe, expect, it } from 'vitest';
import {
  createTestNode,
  createStandaloneSceneGraph,
} from '@repo/engine/testing';
import { findNodesWithSame } from '@/features/editor/core/utils/findNodesWithSame';

const RED = {
  paint: { type: 'solid' as const, color: { r: 1, g: 0, b: 0, a: 1 } },
  opacity: 1,
  visible: true,
};
const BLUE = {
  paint: { type: 'solid' as const, color: { r: 0, g: 0, b: 1, a: 1 } },
  opacity: 1,
  visible: true,
};
const RED_STROKE = {
  paint: { type: 'solid' as const, color: { r: 1, g: 0, b: 0, a: 1 } },
  weight: uniformValue(2),
  opacity: 1,
  position: 'center' as const,
  visible: true,
};
const BLUE_STROKE = {
  paint: { type: 'solid' as const, color: { r: 0, g: 0, b: 1, a: 1 } },
  weight: uniformValue(2),
  opacity: 1,
  position: 'center' as const,
  visible: true,
};

describe('findNodesWithSame', () => {
  describe('criterion=type', () => {
    it('finds all nodes of the focused node type', () => {
      const g = createStandaloneSceneGraph();
      g.addNode({ ...createTestNode('rect'), id: 'r1' });
      g.addNode({ ...createTestNode('rect'), id: 'r2' });
      g.addNode({ ...createTestNode('text'), id: 't1' });
      expect(new Set(findNodesWithSame(g, 'r1', 'type'))).toEqual(
        new Set(['r1', 'r2']),
      );
    });

    it('returns only the focused node when its type is unique', () => {
      const g = createStandaloneSceneGraph();
      g.addNode({ ...createTestNode('rect'), id: 'r1' });
      g.addNode({ ...createTestNode('text'), id: 't1' });
      expect(findNodesWithSame(g, 't1', 'type')).toEqual(['t1']);
    });
  });

  describe('criterion=fill', () => {
    it('matches nodes with structurally-equal primary fills', () => {
      const g = createStandaloneSceneGraph();
      g.addNode({
        ...createTestNode('rect', { fills: { fills: [RED] } }),
        id: 'r1',
      });
      g.addNode({
        ...createTestNode('rect', { fills: { fills: [RED] } }),
        id: 'r2',
      });
      g.addNode({
        ...createTestNode('rect', { fills: { fills: [BLUE] } }),
        id: 'b1',
      });
      expect(new Set(findNodesWithSame(g, 'r1', 'fill'))).toEqual(
        new Set(['r1', 'r2']),
      );
    });

    it('returns just the focused id when focused has no fills', () => {
      const g = createStandaloneSceneGraph();
      g.addNode({ ...createTestNode('line'), id: 'l1' }); // line has no fills component
      g.addNode({
        ...createTestNode('rect', { fills: { fills: [RED] } }),
        id: 'r1',
      });
      expect(findNodesWithSame(g, 'l1', 'fill')).toEqual(['l1']);
    });

    it('returns just the focused id when fills array is empty', () => {
      const g = createStandaloneSceneGraph();
      g.addNode({
        ...createTestNode('rect', { fills: { fills: [] } }),
        id: 'r1',
      });
      g.addNode({
        ...createTestNode('rect', { fills: { fills: [RED] } }),
        id: 'r2',
      });
      expect(findNodesWithSame(g, 'r1', 'fill')).toEqual(['r1']);
    });
  });

  describe('criterion=stroke', () => {
    it('matches nodes with structurally-equal primary strokes', () => {
      const g = createStandaloneSceneGraph();
      g.addNode({
        ...createTestNode('rect', { strokes: { strokes: [RED_STROKE] } }),
        id: 'r1',
      });
      g.addNode({
        ...createTestNode('rect', { strokes: { strokes: [RED_STROKE] } }),
        id: 'r2',
      });
      g.addNode({
        ...createTestNode('rect', { strokes: { strokes: [BLUE_STROKE] } }),
        id: 'b1',
      });
      expect(new Set(findNodesWithSame(g, 'r1', 'stroke'))).toEqual(
        new Set(['r1', 'r2']),
      );
    });

    it('returns just the focused id when strokes array is empty', () => {
      const g = createStandaloneSceneGraph();
      g.addNode({
        ...createTestNode('rect', { strokes: { strokes: [] } }),
        id: 'r1',
      });
      g.addNode({
        ...createTestNode('rect', { strokes: { strokes: [RED_STROKE] } }),
        id: 'r2',
      });
      expect(findNodesWithSame(g, 'r1', 'stroke')).toEqual(['r1']);
    });
  });

  it('returns empty array when focusedId is missing', () => {
    const g = createStandaloneSceneGraph();
    g.addNode({ ...createTestNode('rect'), id: 'r1' });
    expect(findNodesWithSame(g, 'missing', 'type')).toEqual([]);
    expect(findNodesWithSame(g, 'missing', 'fill')).toEqual([]);
    expect(findNodesWithSame(g, 'missing', 'stroke')).toEqual([]);
  });
});
