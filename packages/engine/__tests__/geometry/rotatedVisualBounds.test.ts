import { uniformValue } from '@repo/shared';
import { describe, it, expect, vi } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import {
  getNodeRotatedVisualBounds,
  getEffectPadding,
} from '@repo/engine/geometry';
import { type Stroke } from '@repo/paint';
import type { BuiltinEffect } from '@repo/paint';

const SOLID_BLACK = {
  type: 'solid' as const,
  color: { r: 0, g: 0, b: 0, a: 1 },
};

function makeStroke(partial: Partial<Stroke>): Stroke {
  return {
    paint: SOLID_BLACK,
    weight: uniformValue(1),
    opacity: 1,
    position: 'center',
    visible: true,
    ...partial,
  };
}

function makeEffect(partial: Partial<BuiltinEffect>): BuiltinEffect {
  return {
    type: 'dropShadow',
    visible: true,
    radius: 0,
    ...partial,
  };
}

describe('getNodeRotatedVisualBounds', () => {
  it('rotation=0 with no stroke/effect returns the unrotated transform box', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect', {
      transform: { x: 10, y: 20, width: 100, height: 50, rotation: 0 },
    });
    graph.addNode(node);

    const bounds = getNodeRotatedVisualBounds(graph, node.id);
    expect(bounds.x).toBeCloseTo(10, 5);
    expect(bounds.y).toBeCloseTo(20, 5);
    expect(bounds.width).toBeCloseTo(100, 5);
    expect(bounds.height).toBeCloseTo(50, 5);
  });

  it('100x100 at rotation=45 yields an AABB ~141.42 centered on (50,50)', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 45 },
    });
    graph.addNode(node);

    const bounds = getNodeRotatedVisualBounds(graph, node.id);
    expect(bounds.width).toBeCloseTo(141.42, 1);
    expect(bounds.height).toBeCloseTo(141.42, 1);
    // centered on the original geometry center (50, 50)
    expect(bounds.x + bounds.width / 2).toBeCloseTo(50, 5);
    expect(bounds.y + bounds.height / 2).toBeCloseTo(50, 5);
  });

  it('outside stroke + visible dropShadow extends the AABB beyond the geometry box', () => {
    const graph = createStandaloneSceneGraph();
    const geomNode = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(geomNode);
    const geomBounds = getNodeRotatedVisualBounds(graph, geomNode.id);

    const decorated = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      strokes: {
        strokes: [makeStroke({ position: 'outside', weight: uniformValue(8) })],
      },
      effects: {
        effects: [
          makeEffect({
            type: 'dropShadow',
            radius: 10,
            spread: 4,
            offset: { x: 6, y: 6 },
          }),
        ],
      },
    });
    graph.addNode(decorated);

    const bounds = getNodeRotatedVisualBounds(graph, decorated.id);
    expect(bounds.x).toBeLessThan(geomBounds.x);
    expect(bounds.y).toBeLessThan(geomBounds.y);
    expect(bounds.width).toBeGreaterThan(geomBounds.width);
    expect(bounds.height).toBeGreaterThan(geomBounds.height);
  });
});

describe('getEffectPadding', () => {
  it('returns 0 when there are no effects', () => {
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    expect(getEffectPadding(node)).toBe(0);
  });

  it('returns 0 when all effects are hidden', () => {
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      effects: {
        effects: [makeEffect({ radius: 20, visible: false })],
      },
    });
    expect(getEffectPadding(node)).toBe(0);
  });

  it('returns radius + spread + max(|offset.x|,|offset.y|) for the largest visible effect', () => {
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      effects: {
        effects: [
          makeEffect({ radius: 4, spread: 1, offset: { x: 2, y: 2 } }),
          makeEffect({ radius: 10, spread: 3, offset: { x: 6, y: 9 } }),
        ],
      },
    });
    // largest = 10 + 3 + 9 = 22
    expect(getEffectPadding(node)).toBe(22);
  });
});

it('reads each node once for a nested visual box including its stroke', () => {
  const graph = createStandaloneSceneGraph();
  const parent = createNode('frame', {
    transform: { x: 81, y: 20, width: 200, height: 300, rotation: 17 },
  });
  const child = createNode('rect', {
    transform: { x: 8, y: 4, width: 20, height: 30, rotation: 31 },
    strokes: {
      strokes: [makeStroke({ position: 'outside', weight: uniformValue(3) })],
    },
  });
  graph.addNode(parent);
  graph.addNode(child, parent.id);
  const expected = getNodeRotatedVisualBounds(graph, child.id);
  const reads = vi.spyOn(graph, 'getNode');
  expect(getNodeRotatedVisualBounds(graph, graph.getNode(child.id)!)).toEqual(
    expected,
  );
  expect(reads.mock.calls).toEqual([[child.id], [parent.id]]);
});
