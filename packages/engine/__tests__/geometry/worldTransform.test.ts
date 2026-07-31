import { describe, it, expect, beforeEach } from 'vitest';
import { createStandaloneSceneGraph } from '../../src/testing';
import {
  getWorldTransform,
  getParentWorldOffset,
} from '../../src/geometry/worldTransform';
import { WorldTransformCache } from '../../src/geometry/WorldTransformCache';
import { createNode } from '../../src/nodes/factory';
import { setIdGenerator } from '@repo/shared';

let counter = 0;
beforeEach(() => {
  counter = 0;
  setIdGenerator(() => `n${++counter}`);
});

describe('getWorldTransform', () => {
  it('returns local coords for root nodes', () => {
    const g = createStandaloneSceneGraph();
    const node = createNode('rect', { transform: { x: 10, y: 20, rotation: 45 , width: 100, height: 100} });
    g.addNode(node);
    const wt = getWorldTransform(g, node.id);
    expect(wt.x).toBe(10);
    expect(wt.y).toBe(20);
    expect(wt.rotation).toBe(45);
  });

  it('accumulates parent offsets', () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame', { transform: { x: 100, y: 200 , width: 100, height: 100, rotation: 0} });
    g.addNode(frame);
    const rect = createNode('rect', { transform: { x: 10, y: 20 , width: 100, height: 100, rotation: 0} });
    g.addNode(rect, frame.id);
    const wt = getWorldTransform(g, rect.id);
    expect(wt.x).toBe(110);
    expect(wt.y).toBe(220);
  });
});

describe('WorldTransformCache', () => {
  it('caches results for same version', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', { transform: { x: 100, y: 100, width: 500, height: 500, rotation: 0 } });
    const child = createNode('rect', { transform: { x: 10, y: 20, width: 50, height: 50, rotation: 0 } });
    graph.addNode(frame);
    graph.addNode(child, frame.id);

    const cache = new WorldTransformCache();
    const wt1 = cache.get(graph, child.id);
    const wt2 = cache.get(graph, child.id);
    expect(wt1).toBe(wt2); // same reference = cache hit
  });

  it('invalidates on version change', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect', { transform: { x: 10, y: 20, width: 50, height: 50, rotation: 0 } });
    graph.addNode(node);

    const cache = new WorldTransformCache();
    const wt1 = cache.get(graph, node.id);

    graph.updateComponent(node.id, 'transform', { x: 999 });
    const wt2 = cache.get(graph, node.id);
    expect(wt2.x).toBe(999);
    expect(wt1).not.toBe(wt2); // different reference after invalidation
  });

  it('clear resets cache', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect', { transform: { x: 10, y: 20, width: 50, height: 50, rotation: 0 } });
    graph.addNode(node);

    const cache = new WorldTransformCache();
    cache.get(graph, node.id);
    cache.clear();
    // After clear, next get should recompute
    const wt = cache.get(graph, node.id);
    expect(wt.x).toBe(10);
  });
});

describe('getParentWorldOffset', () => {
  it('returns 0,0 for null parent', () => {
    const g = createStandaloneSceneGraph();
    expect(getParentWorldOffset(g, null)).toEqual({ x: 0, y: 0 });
  });

  it('returns parent world transform', () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame', { transform: { x: 50, y: 60 , width: 100, height: 100, rotation: 0} });
    g.addNode(frame);
    expect(getParentWorldOffset(g, frame.id)).toEqual({ x: 50, y: 60 });
  });
});
