import { describe, it, expect, beforeEach } from 'vitest';
import type { SceneGraph } from '../../src/scene';
import { createStandaloneSceneGraph } from '../../src/testing';
import { createNode } from '../../src/nodes/factory';
import { setIdGenerator } from '@repo/shared';
import { getSnapTargets } from '../../src/snapping/getSnapTargets';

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
    const a = createNode('rect', { transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 } });
    const b = createNode('rect', { transform: { x: 100, y: 0, width: 50, height: 50, rotation: 0 } });
    const c = createNode('rect', { transform: { x: 200, y: 0, width: 50, height: 50, rotation: 0 } });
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
    const frame = createNode('frame', { transform: { x: 0, y: 0, width: 400, height: 400, rotation: 0 } });
    g.addNode(frame);
    const a = createNode('rect', { transform: { x: 10, y: 10, width: 50, height: 50, rotation: 0 } });
    const b = createNode('rect', { transform: { x: 100, y: 10, width: 50, height: 50, rotation: 0 } });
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
    const a = createNode('rect', { transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 } });
    g.addNode(a);

    const targets = getSnapTargets(g, [a.id]);
    const ids = targets.map((t) => t.id);
    expect(ids).not.toContain(a.id);
  });

  it('handles multiple selected nodes with deduplication', () => {
    const g = makeGraph();
    const frame = createNode('frame', { transform: { x: 0, y: 0, width: 400, height: 400, rotation: 0 } });
    g.addNode(frame);
    const a = createNode('rect', { transform: { x: 10, y: 10, width: 50, height: 50, rotation: 0 } });
    const b = createNode('rect', { transform: { x: 100, y: 10, width: 50, height: 50, rotation: 0 } });
    const c = createNode('rect', { transform: { x: 200, y: 10, width: 50, height: 50, rotation: 0 } });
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

  it('returns empty for unknown node', () => {
    const g = makeGraph();
    const targets = getSnapTargets(g, ['nonexistent']);
    expect(targets).toEqual([]);
  });

  describe('the anchor set and the exclude set are independent', () => {
    it('returns an anchor as a target when the exclude set is empty', () => {
      // THE HEADLINE. An anchor says WHERE to look for candidates; it does not
      // say the candidate is disqualified. Told to exclude nothing, the walk
      // hands back the very node it walked from — which is what lets an
      // Option-drag copy snap to the source it was made from.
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
      // The exclude set stands on its own: it removes whatever it names, and
      // nothing about naming it makes it a place to look from.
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
      // and the frame itself — no role leaks into another.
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
      // The default IS the Move contract: pass one list and the nodes you are
      // looking from are the nodes you are not allowed to land on.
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
