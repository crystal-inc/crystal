import { describe, it, expect, beforeEach } from 'vitest';
import { SceneGraph } from '../../src/scene/SceneGraph';
import {
  getWorldTransform,
  getParentWorldOffset,
} from '../../src/geometry/worldTransform';
import { createNode, setIdGenerator } from '../../src/nodes/factory';

let counter = 0;
beforeEach(() => {
  counter = 0;
  setIdGenerator(() => `n${++counter}`);
});

describe('getWorldTransform', () => {
  it('returns local coords for root nodes', () => {
    const g = new SceneGraph();
    const node = createNode('rect', { x: 10, y: 20, rotation: 45 });
    g.addNode(node);
    const wt = getWorldTransform(g, node.id);
    expect(wt.x).toBe(10);
    expect(wt.y).toBe(20);
    expect(wt.rotation).toBe(45);
  });

  it('accumulates parent offsets', () => {
    const g = new SceneGraph();
    const frame = createNode('frame', { x: 100, y: 200 });
    g.addNode(frame);
    const rect = createNode('rect', { x: 10, y: 20 });
    g.addNode(rect, frame.id);
    const wt = getWorldTransform(g, rect.id);
    expect(wt.x).toBe(110);
    expect(wt.y).toBe(220);
  });
});

describe('getParentWorldOffset', () => {
  it('returns 0,0 for null parent', () => {
    const g = new SceneGraph();
    expect(getParentWorldOffset(g, null)).toEqual({ x: 0, y: 0 });
  });

  it('returns parent world transform', () => {
    const g = new SceneGraph();
    const frame = createNode('frame', { x: 50, y: 60 });
    g.addNode(frame);
    expect(getParentWorldOffset(g, frame.id)).toEqual({ x: 50, y: 60 });
  });
});
