import { describe, it, expect, beforeEach } from 'vitest';
import { createStandaloneSceneGraph } from '../../src/testing';
import { createNode } from '../../src/nodes/factory';
import { getUnionWorldBounds } from '../../src/geometry/bounds';
import { setIdGenerator } from '@repo/shared';

let counter = 0;
beforeEach(() => {
  counter = 0;
  setIdGenerator(() => `n${++counter}`);
});

describe('getUnionWorldBounds', () => {
  it('returns null for empty id list', () => {
    const g = createStandaloneSceneGraph();
    expect(getUnionWorldBounds(g, [])).toBeNull();
  });

  it('returns the single node bounds when given one id', () => {
    const g = createStandaloneSceneGraph();
    const r = createNode('rect', { transform: { x: 10, y: 20, width: 30, height: 40, rotation: 0 } });
    g.addNode(r);
    expect(getUnionWorldBounds(g, [r.id])).toEqual({ x: 10, y: 20, width: 30, height: 40 });
  });

  it('returns the enclosing bbox for multiple disjoint nodes', () => {
    const g = createStandaloneSceneGraph();
    const a = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const b = createNode('rect', { transform: { x: 200, y: 50, width: 50, height: 200, rotation: 0 } });
    g.addNode(a);
    g.addNode(b);
    expect(getUnionWorldBounds(g, [a.id, b.id])).toEqual({
      x: 0, y: 0, width: 250, height: 250,
    });
  });

  it('skips missing nodes but unions present ones', () => {
    const g = createStandaloneSceneGraph();
    const a = createNode('rect', { transform: { x: 10, y: 20, width: 5, height: 5, rotation: 0 } });
    g.addNode(a);
    expect(getUnionWorldBounds(g, ['does-not-exist', a.id])).toEqual({
      x: 10, y: 20, width: 5, height: 5,
    });
  });

  it('returns null when no ids resolve to nodes', () => {
    const g = createStandaloneSceneGraph();
    expect(getUnionWorldBounds(g, ['missing-1', 'missing-2'])).toBeNull();
  });
});
