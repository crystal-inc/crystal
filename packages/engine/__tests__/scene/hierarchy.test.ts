import { describe, it, expect, beforeEach } from 'vitest';
import type { SceneGraph } from '../../src/scene';
import { createStandaloneSceneGraph } from '../../src/testing';
import {
  findFrameAtPoint,
  findDropTargetFrame,
} from '../../src/scene/hierarchy';
import { createNode } from '../../src/nodes/factory';
import { setIdGenerator } from '@repo/shared/utils/id';

let counter = 0;
beforeEach(() => {
  counter = 0;
  setIdGenerator(() => `n${++counter}`);
});

describe('findFrameAtPoint', () => {
  it('finds the deepest frame at a point', () => {
    const g = createStandaloneSceneGraph();
    const outer = createNode('frame', {
      x: 0,
      y: 0,
      width: 500,
      height: 500,
    });
    g.addNode(outer);
    const inner = createNode('frame', {
      x: 10,
      y: 10,
      width: 100,
      height: 100,
    });
    g.addNode(inner, outer.id);

    expect(findFrameAtPoint(g, 50, 50)).toBe(inner.id);
    expect(findFrameAtPoint(g, 200, 200)).toBe(outer.id);
    expect(findFrameAtPoint(g, 600, 600)).toBeNull();
  });

  it('returns null for non-frame nodes', () => {
    const g = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      x: 0,
      y: 0,
      width: 100,
      height: 100,
    });
    g.addNode(rect);
    expect(findFrameAtPoint(g, 50, 50)).toBeNull();
  });
});

describe('findDropTargetFrame', () => {
  it('finds a frame that overlaps the dragged bounds', () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      x: 0,
      y: 0,
      width: 200,
      height: 200,
    });
    g.addNode(frame);

    const draggedBounds = { x: 10, y: 10, width: 50, height: 50 };
    expect(findDropTargetFrame(g, draggedBounds, new Set(), 0.55)).toBe(
      frame.id,
    );
  });

  it('excludes excluded ids', () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      x: 0,
      y: 0,
      width: 200,
      height: 200,
    });
    g.addNode(frame);

    const draggedBounds = { x: 10, y: 10, width: 50, height: 50 };
    expect(
      findDropTargetFrame(g, draggedBounds, new Set([frame.id]), 0.55),
    ).toBeNull();
  });
});

