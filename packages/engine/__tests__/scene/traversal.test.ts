import { describe, it, expect, beforeEach } from 'vitest';
import type { SceneGraph } from '../../src/scene';
import { createStandaloneSceneGraph } from '../../src/testing';
import { hitTest } from '../../src/scene/traversal';
import { createNode } from '../../src/nodes/factory';
import { setIdGenerator } from '@repo/shared/utils/id';
import type { Bounds } from '../../src/geometry/types';

let counter = 0;
beforeEach(() => {
  counter = 0;
  setIdGenerator(() => `n${++counter}`);
});

describe('hitTest', () => {
  it('returns the deepest node at a point', () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      x: 0,
      y: 0,
      width: 500,
      height: 500,
    });
    g.addNode(frame);
    const rect = createNode('rect', {
      x: 10,
      y: 10,
      width: 50,
      height: 50,
    });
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
    const rect = createNode('rect', {
      x: 0,
      y: 0,
      width: 100,
      height: 100,
    });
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
