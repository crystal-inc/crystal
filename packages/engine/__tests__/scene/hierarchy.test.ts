import { describe, it, expect, beforeEach } from 'vitest';
import { SceneGraph } from '../../src/scene/SceneGraph';
import {
  findFrameAtPoint,
  findDropTargetFrame,
  wrapInFrame,
} from '../../src/scene/hierarchy';
import { createNode, setIdGenerator } from '../../src/nodes/factory';

let counter = 0;
beforeEach(() => {
  counter = 0;
  setIdGenerator(() => `n${++counter}`);
});

describe('findFrameAtPoint', () => {
  it('finds the deepest frame at a point', () => {
    const g = new SceneGraph();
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
    const g = new SceneGraph();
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
    const g = new SceneGraph();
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
    const g = new SceneGraph();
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

describe('wrapInFrame', () => {
  it('wraps a single rect in a transparent frame', () => {
    const g = new SceneGraph();
    const rect = createNode('rect', { x: 50, y: 50, width: 100, height: 80 });
    g.addNode(rect);

    const wrapper = wrapInFrame(g, [rect.id]);

    expect(g.getNode(wrapper.id)).toBeDefined();
    expect(wrapper.type).toBe('frame');
    expect(wrapper.components.fills?.fills).toEqual([]);
    const updatedRect = g.getNode(rect.id)!;
    expect(updatedRect.parentId).toBe(wrapper.id);
    expect(wrapper.components.transform.x).toBe(50);
    expect(wrapper.components.transform.y).toBe(50);
    expect(wrapper.components.transform.width).toBe(100);
    expect(wrapper.components.transform.height).toBe(80);
    expect(updatedRect.components.transform.x).toBe(0);
    expect(updatedRect.components.transform.y).toBe(0);
  });

  it('wraps multiple nodes in a frame sized to combined bounds', () => {
    const g = new SceneGraph();
    const r1 = createNode('rect', { x: 0, y: 0, width: 50, height: 50 });
    g.addNode(r1);
    const r2 = createNode('rect', { x: 100, y: 100, width: 50, height: 50 });
    g.addNode(r2);

    const wrapper = wrapInFrame(g, [r1.id, r2.id]);

    expect(wrapper.components.transform.x).toBe(0);
    expect(wrapper.components.transform.y).toBe(0);
    expect(wrapper.components.transform.width).toBe(150);
    expect(wrapper.components.transform.height).toBe(150);

    const wrapperNode = g.getNode(wrapper.id)!;
    expect(wrapperNode.components.children!.childrenIds).toContain(r1.id);
    expect(wrapperNode.components.children!.childrenIds).toContain(r2.id);
  });

  it('wraps nodes inside a parent frame', () => {
    const g = new SceneGraph();
    const parent = createNode('frame', { x: 200, y: 200, width: 400, height: 400 });
    g.addNode(parent);
    const r1 = createNode('rect', { x: 10, y: 10, width: 50, height: 50 });
    g.addNode(r1, parent.id);
    const r2 = createNode('rect', { x: 100, y: 100, width: 50, height: 50 });
    g.addNode(r2, parent.id);

    const wrapper = wrapInFrame(g, [r1.id, r2.id]);

    // Wrapper should be child of the same parent
    expect(g.getNode(wrapper.id)!.parentId).toBe(parent.id);
    // Items should be children of wrapper
    expect(g.getNode(r1.id)!.parentId).toBe(wrapper.id);
    expect(g.getNode(r2.id)!.parentId).toBe(wrapper.id);
  });
});
