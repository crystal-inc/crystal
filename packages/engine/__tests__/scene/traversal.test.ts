import { describe, it, expect, beforeEach } from 'vitest';
import { createStandaloneSceneGraph } from '../../src/testing';
import { hitTest } from '../../src/scene/traversal';
import { createNode } from '../../src/nodes/factory';
import { setIdGenerator } from '@repo/shared';
import type { Bounds } from '../../src/geometry/types';

let counter = 0;
beforeEach(() => {
  counter = 0;
  setIdGenerator(() => `n${++counter}`);
});

describe('hitTest', () => {
  it('returns the deepest node at a point', () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame', { transform: { x: 0,
      y: 0,
      width: 500,
      height: 500 } });
    g.addNode(frame);
    const rect = createNode('rect', { transform: { x: 10,
      y: 10,
      width: 50,
      height: 50 } });
    g.addNode(rect, frame.id);

    const getWorldBounds = (id: string): Bounds => {
      const n = g.getNode(id)!;
      const parent = g.getParent(id);
      const px = parent ? parent.components.transform.x : 0;
      const py = parent ? parent.components.transform.y : 0;
      return {
        x: px + n.components.transform.x,
        y: py + n.components.transform.y,
        width: n.components.transform.width,
        height: n.components.transform.height,
      };
    };

    expect(hitTest(g, { x: 15, y: 15 }, getWorldBounds)).toBe(rect.id);
    expect(hitTest(g, { x: 200, y: 200 }, getWorldBounds)).toBe(frame.id);
    expect(hitTest(g, { x: 600, y: 600 }, getWorldBounds)).toBeNull();
  });

  it('skips invisible nodes', () => {
    const g = createStandaloneSceneGraph();
    const rect = createNode('rect', { transform: { x: 0,
      y: 0,
      width: 100,
      height: 100 } });
    g.addNode(rect);
    g.updateComponent(rect.id, 'appearance', { visible: false });

    const getWorldBounds = (id: string): Bounds => {
      const n = g.getNode(id)!;
      return {
        x: n.components.transform.x,
        y: n.components.transform.y,
        width: n.components.transform.width,
        height: n.components.transform.height,
      };
    };

    expect(hitTest(g, { x: 50, y: 50 }, getWorldBounds)).toBeNull();
  });
});

describe('hitTest — slice outline', () => {
  function bounds(g: ReturnType<typeof createStandaloneSceneGraph>) {
    return (id: string): Bounds => {
      const n = g.getNode(id)!;
      return {
        x: n.components.transform.x,
        y: n.components.transform.y,
        width: n.components.transform.width,
        height: n.components.transform.height,
      };
    };
  }

  it('returns null for a click in the slice interior', () => {
    const g = createStandaloneSceneGraph();
    const slice = createNode('slice', { transform: { x: 0, y: 0, width: 100, height: 100 } });
    g.addNode(slice);

    expect(hitTest(g, { x: 50, y: 50 }, bounds(g), 6)).toBeNull();
  });

  it('returns slice id for a click on the outline (inside tolerance band)', () => {
    const g = createStandaloneSceneGraph();
    const slice = createNode('slice', { transform: { x: 0, y: 0, width: 100, height: 100 } });
    g.addNode(slice);

    expect(hitTest(g, { x: 50, y: 2 }, bounds(g), 6)).toBe(slice.id);
    expect(hitTest(g, { x: 50, y: -2 }, bounds(g), 6)).toBe(slice.id);
    expect(hitTest(g, { x: 99, y: 50 }, bounds(g), 6)).toBe(slice.id);
  });

  it('returns null far outside the slice', () => {
    const g = createStandaloneSceneGraph();
    const slice = createNode('slice', { transform: { x: 0, y: 0, width: 100, height: 100 } });
    g.addNode(slice);
    expect(hitTest(g, { x: 200, y: 200 }, bounds(g), 6)).toBeNull();
  });

  it('with tolerance 0, only the exact outline is hit', () => {
    const g = createStandaloneSceneGraph();
    const slice = createNode('slice', { transform: { x: 0, y: 0, width: 100, height: 100 } });
    g.addNode(slice);
    expect(hitTest(g, { x: 1, y: 50 }, bounds(g), 0)).toBeNull();
  });

  it('click through slice picks the node beneath when present', () => {
    const g = createStandaloneSceneGraph();
    const rect = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100 } });
    g.addNode(rect);
    const slice = createNode('slice', { transform: { x: 0, y: 0, width: 100, height: 100 } });
    g.addNode(slice);

    expect(hitTest(g, { x: 50, y: 50 }, bounds(g), 6)).toBe(rect.id);
    expect(hitTest(g, { x: 50, y: 2 }, bounds(g), 6)).toBe(slice.id);
  });

  it('fullHitIds promotes a slice interior to a hit target (selected-drag case)', () => {
    const g = createStandaloneSceneGraph();
    const rect = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100 } });
    g.addNode(rect);
    const slice = createNode('slice', { transform: { x: 0, y: 0, width: 100, height: 100 } });
    g.addNode(slice);

    // Without selection — interior click falls through to rect (existing behavior)
    expect(hitTest(g, { x: 50, y: 50 }, bounds(g), 6)).toBe(rect.id);

    // With slice in fullHitIds — interior click resolves to the slice
    expect(hitTest(g, { x: 50, y: 50 }, bounds(g), 6, new Set([slice.id]))).toBe(slice.id);
  });

  it('fullHitIds does not affect unselected slices', () => {
    const g = createStandaloneSceneGraph();
    const sliceA = createNode('slice', { transform: { x: 0, y: 0, width: 100, height: 100 } });
    g.addNode(sliceA);
    const sliceB = createNode('slice', { transform: { x: 50, y: 50, width: 100, height: 100 } });
    g.addNode(sliceB);

    // Only sliceB is in fullHitIds. Point (75,75) is in both slices' interiors.
    // sliceB wins (it's on top and is in fullHitIds). sliceA stays click-through.
    expect(hitTest(g, { x: 75, y: 75 }, bounds(g), 6, new Set([sliceB.id]))).toBe(sliceB.id);
  });
});

describe('hitTest — excludeIds', () => {
  function bounds(g: ReturnType<typeof createStandaloneSceneGraph>) {
    return (id: string): Bounds => {
      const n = g.getNode(id)!;
      const parent = g.getParent(id);
      const px = parent ? parent.components.transform.x : 0;
      const py = parent ? parent.components.transform.y : 0;
      return {
        x: px + n.components.transform.x,
        y: py + n.components.transform.y,
        width: n.components.transform.width,
        height: n.components.transform.height,
      };
    };
  }

  it('skips an excluded node and returns the next deepest', () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100 } });
    g.addNode(frame);
    const rect = createNode('rect', { transform: { x: 10, y: 10, width: 80, height: 80 } });
    g.addNode(rect, frame.id);

    const exclude = new Set([rect.id]);
    const hit = hitTest(g, { x: 50, y: 50 }, bounds(g), 0, undefined, exclude);
    expect(hit).toBe(frame.id);
  });

  it('returns null if all hit candidates are excluded', () => {
    const g = createStandaloneSceneGraph();
    const rect = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100 } });
    g.addNode(rect);

    const hit = hitTest(g, { x: 50, y: 50 }, bounds(g), 0, undefined, new Set([rect.id]));
    expect(hit).toBeNull();
  });

  it('behaves identically to no-exclude when excludeIds is undefined', () => {
    const g = createStandaloneSceneGraph();
    const rect = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100 } });
    g.addNode(rect);

    const withExclude = hitTest(g, { x: 50, y: 50 }, bounds(g), 0, undefined, undefined);
    const withoutExclude = hitTest(g, { x: 50, y: 50 }, bounds(g), 0, undefined);
    expect(withExclude).toBe(withoutExclude);
  });
});
