import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { SceneGraph } from '../../src/scene';
import { createStandaloneSceneGraph } from '../../src/testing';
import { createNode } from '../../src/nodes/factory';
import { setIdGenerator } from '@repo/shared';
import {
  getSnapTargets,
  getSnapTargetsForParent,
} from '../../src/snapping/getSnapTargets';

let counter = 0;
beforeEach(() => {
  counter = 0;
  setIdGenerator(() => `n${++counter}`);
});

function makeGraph(): SceneGraph {
  return createStandaloneSceneGraph();
}

describe('getSnapTargets', () => {
  it('returns other root nodes as siblings for a root-level node', () => {
    const g = makeGraph();
    const a = createNode('rect', {
      transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
    });
    const b = createNode('rect', {
      transform: { x: 100, y: 0, width: 50, height: 50, rotation: 0 },
    });
    const c = createNode('rect', {
      transform: { x: 200, y: 0, width: 50, height: 50, rotation: 0 },
    });
    g.addNode(a);
    g.addNode(b);
    g.addNode(c);

    const targets = getSnapTargets(g, [a.id]);
    const ids = targets.map((t) => t.id);
    expect(ids).toContain(b.id);
    expect(ids).toContain(c.id);
    expect(ids).not.toContain(a.id);
  });

  it('returns siblings + parent for a node inside a frame', () => {
    const g = makeGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 400, height: 400, rotation: 0 },
    });
    g.addNode(frame);
    const a = createNode('rect', {
      transform: { x: 10, y: 10, width: 50, height: 50, rotation: 0 },
    });
    const b = createNode('rect', {
      transform: { x: 100, y: 10, width: 50, height: 50, rotation: 0 },
    });
    g.addNode(a, frame.id);
    g.addNode(b, frame.id);

    const targets = getSnapTargets(g, [a.id]);
    const ids = targets.map((t) => t.id);
    expect(ids).toContain(b.id);
    expect(ids).toContain(frame.id);
    expect(ids).not.toContain(a.id);
  });

  it('excludes the node itself', () => {
    const g = makeGraph();
    const a = createNode('rect', {
      transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
    });
    g.addNode(a);

    const targets = getSnapTargets(g, [a.id]);
    const ids = targets.map((t) => t.id);
    expect(ids).not.toContain(a.id);
  });

  it('handles multiple selected nodes with deduplication', () => {
    const g = makeGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 400, height: 400, rotation: 0 },
    });
    g.addNode(frame);
    const a = createNode('rect', {
      transform: { x: 10, y: 10, width: 50, height: 50, rotation: 0 },
    });
    const b = createNode('rect', {
      transform: { x: 100, y: 10, width: 50, height: 50, rotation: 0 },
    });
    const c = createNode('rect', {
      transform: { x: 200, y: 10, width: 50, height: 50, rotation: 0 },
    });
    g.addNode(a, frame.id);
    g.addNode(b, frame.id);
    g.addNode(c, frame.id);

    // Select a and b — c and frame should appear, no duplicates
    const targets = getSnapTargets(g, [a.id, b.id]);
    const ids = targets.map((t) => t.id);
    expect(ids).toContain(c.id);
    expect(ids).toContain(frame.id);
    expect(ids).not.toContain(a.id);
    expect(ids).not.toContain(b.id);
    // No duplicates
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('scans one shared sibling collection only once', () => {
    const g = makeGraph();
    const nodes = Array.from({ length: 5 }, (_, index) =>
      createNode('rect', {
        transform: {
          x: index * 100,
          y: 0,
          width: 50,
          height: 50,
          rotation: 0,
        },
      }),
    );
    for (const node of nodes) g.addNode(node);
    const getRootIds = vi.spyOn(g, 'getRootIds');

    getSnapTargets(
      g,
      nodes.slice(0, 4).map((node) => node.id),
    );

    expect(getRootIds).toHaveBeenCalledOnce();
  });

  it('returns empty for unknown node', () => {
    const g = makeGraph();
    const targets = getSnapTargets(g, ['nonexistent']);
    expect(targets).toEqual([]);
  });

  describe('the anchor set and the exclude set are independent', () => {
    it('returns an anchor as a target when the exclude set is empty', () => {
      // An anchor says where to look, not what is disqualified — so an
      // Option-drag copy can snap to its own source.
      const g = makeGraph();
      const a = createNode('rect', {
        transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
      });
      const b = createNode('rect', {
        transform: { x: 100, y: 0, width: 50, height: 50, rotation: 0 },
      });
      g.addNode(a);
      g.addNode(b);

      const targets = getSnapTargets(g, [a.id], []);
      const ids = targets.map((t) => t.id);
      expect(ids).toContain(a.id);
      expect(ids).toContain(b.id);
    });

    it('excludes ids that are not anchors', () => {
      // Excluding a node does not make it a place to look from.
      const g = makeGraph();
      const a = createNode('rect', {
        transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
      });
      const b = createNode('rect', {
        transform: { x: 100, y: 0, width: 50, height: 50, rotation: 0 },
      });
      const c = createNode('rect', {
        transform: { x: 200, y: 0, width: 50, height: 50, rotation: 0 },
      });
      g.addNode(a);
      g.addNode(b);
      g.addNode(c);

      const targets = getSnapTargets(g, [a.id], [b.id]);
      const ids = targets.map((t) => t.id);
      expect(ids).toContain(a.id);
      expect(ids).toContain(c.id);
      expect(ids).not.toContain(b.id);
    });

    it('keeps the parent frame when the anchor is the only exclusion left out', () => {
      // Inside a frame, an unexcluded anchor is a target alongside its siblings
      // and the frame itself.
      const g = makeGraph();
      const frame = createNode('frame', {
        transform: { x: 0, y: 0, width: 400, height: 400, rotation: 0 },
      });
      g.addNode(frame);
      const a = createNode('rect', {
        transform: { x: 10, y: 10, width: 50, height: 50, rotation: 0 },
      });
      const b = createNode('rect', {
        transform: { x: 100, y: 10, width: 50, height: 50, rotation: 0 },
      });
      g.addNode(a, frame.id);
      g.addNode(b, frame.id);

      const ids = getSnapTargets(g, [a.id], []).map((t) => t.id);
      expect(ids).toContain(a.id);
      expect(ids).toContain(b.id);
      expect(ids).toContain(frame.id);
    });

    it('defaults the exclude set to the anchor set', () => {
      // Default (the Move contract): the anchors are also excluded.
      const g = makeGraph();
      const a = createNode('rect', {
        transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
      });
      const b = createNode('rect', {
        transform: { x: 100, y: 0, width: 50, height: 50, rotation: 0 },
      });
      g.addNode(a);
      g.addNode(b);

      expect(getSnapTargets(g, [a.id])).toEqual(
        getSnapTargets(g, [a.id], [a.id]),
      );
      expect(getSnapTargets(g, [a.id]).map((t) => t.id)).toEqual([b.id]);
    });
  });
});

describe('frame corner target eligibility', () => {
  it('classifies ordinary axis-aligned frames but not rotated frames', () => {
    const graph = makeGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 400, height: 300, rotation: 0 },
    });
    graph.addNode(frame);
    expect(getSnapTargetsForParent(graph, frame.id)[0]?.kind).toBe('frame');
    graph.updateComponent(frame.id, 'transform', { rotation: 30 });
    expect(getSnapTargetsForParent(graph, frame.id)[0]?.kind).toBe('object');
  });
});

describe('getSnapTargetsForParent', () => {
  it('offers an empty parent as an alignment target before a node is inserted', () => {
    const graph = makeGraph();
    const parent = createNode('frame', {
      transform: { x: 100, y: 100, width: 400, height: 300, rotation: 0 },
    });
    graph.addNode(parent);
    expect(getSnapTargetsForParent(graph, parent.id)).toEqual([
      {
        kind: 'frame',
        id: parent.id,
        bounds: { x: 100, y: 100, width: 400, height: 300 },
      },
    ]);
  });
});
