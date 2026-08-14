import { describe, it, expect, beforeEach } from 'vitest';
import { createStandaloneSceneGraph } from '../../src/testing';
import {
  findFrameAtPoint,
  findDropTargetContainer,
} from '../../src/scene/hierarchy';
import { createNode } from '../../src/nodes/factory';
import { setIdGenerator } from '@repo/shared';

let counter = 0;
beforeEach(() => {
  counter = 0;
  setIdGenerator(() => `n${++counter}`);
});

describe('findFrameAtPoint', () => {
  it('finds the deepest frame at a point', () => {
    const g = createStandaloneSceneGraph();
    const outer = createNode('frame', { transform: { x: 0,
      y: 0,
      width: 500,
      height: 500, rotation: 0 } });
    g.addNode(outer);
    const inner = createNode('frame', { transform: { x: 10,
      y: 10,
      width: 100,
      height: 100, rotation: 0 } });
    g.addNode(inner, outer.id);

    expect(findFrameAtPoint(g, 50, 50)).toBe(inner.id);
    expect(findFrameAtPoint(g, 200, 200)).toBe(outer.id);
    expect(findFrameAtPoint(g, 600, 600)).toBeNull();
  });

  it('returns null for non-frame nodes', () => {
    const g = createStandaloneSceneGraph();
    const rect = createNode('rect', { transform: { x: 0,
      y: 0,
      width: 100,
      height: 100, rotation: 0 } });
    g.addNode(rect);
    expect(findFrameAtPoint(g, 50, 50)).toBeNull();
  });
});

describe('findDropTargetContainer', () => {
  it('finds a frame that overlaps the dragged bounds', () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame', { transform: { x: 0,
      y: 0,
      width: 200,
      height: 200, rotation: 0 } });
    g.addNode(frame);

    const draggedBounds = { x: 10, y: 10, width: 50, height: 50 };
    expect(findDropTargetContainer(g, draggedBounds, new Set(), 0.55)).toBe(
      frame.id,
    );
  });

  it('excludes excluded ids', () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame', { transform: { x: 0,
      y: 0,
      width: 200,
      height: 200, rotation: 0 } });
    g.addNode(frame);

    const draggedBounds = { x: 10, y: 10, width: 50, height: 50 };
    expect(
      findDropTargetContainer(g, draggedBounds, new Set([frame.id]), 0.55),
    ).toBeNull();
  });
});

