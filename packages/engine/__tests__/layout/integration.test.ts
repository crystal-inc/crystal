import { describe, it, expect } from 'vitest';
import { SceneGraph } from '../../src/scene/SceneGraph';
import { createNode } from '../../src/nodes/factory';
import { computeLayout, computeHugSize } from '../../src/layout/computeLayout';
import type { LayoutConfig } from '../../src/layout/types';

/**
 * Simulates what AutoLayoutSystem does: reads the frame's layout config,
 * gathers children, runs computeLayout, applies results, and hugs the frame
 * to the content size.
 */
function applyAutoLayout(graph: SceneGraph, frameId: string): void {
  const frame = graph.getNode(frameId);
  if (!frame || !frame.components.children?.layout) return;

  const layout = frame.components.children.layout as LayoutConfig;
  const childrenIds = frame.components.children.childrenIds;

  const childInputs = childrenIds
    .map((id) => graph.getNode(id))
    .filter(Boolean)
    .map((child) => ({
      id: child!.id,
      transform: child!.components.transform,
      layoutChild: child!.components.layoutChild,
    }));

  const hug = computeHugSize(layout, childInputs);
  const t = frame.components.transform;
  const isHorizontal = layout.mode === 'horizontal';
  const hasFillPrimary = childInputs.some(
    (c) => !c.layoutChild?.isAbsolute && c.layoutChild?.sizingAlongPrimary === 'fill',
  );
  const hasFillCross = childInputs.some(
    (c) => !c.layoutChild?.isAbsolute && c.layoutChild?.sizingAlongCross === 'fill',
  );
  const widthSizing = layout.widthSizing ?? 'hug';
  const heightSizing = layout.heightSizing ?? 'hug';
  const hugWidth = widthSizing === 'hug' && !(isHorizontal ? hasFillPrimary : hasFillCross);
  const hugHeight = heightSizing === 'hug' && !(isHorizontal ? hasFillCross : hasFillPrimary);
  const newWidth = hugWidth ? hug.width : t.width;
  const newHeight = hugHeight ? hug.height : t.height;
  if (t.width !== newWidth || t.height !== newHeight) {
    graph.updateComponent(frameId, 'transform', {
      width: newWidth,
      height: newHeight,
    });
  }

  const updatedFrame = graph.getNode(frameId)!;
  const results = computeLayout(updatedFrame.components.transform, layout, childInputs);

  for (const [childId, result] of results) {
    graph.updateComponent(childId, 'transform', {
      x: result.x,
      y: result.y,
      width: result.width,
      height: result.height,
    });
  }
}

describe('auto-layout integration', () => {
  it('lays out three rects horizontally with padding and gap', () => {
    const graph = new SceneGraph();
    const frame = createNode('frame', { x: 0, y: 0, width: 400, height: 200 });
    graph.addNode(frame);

    graph.updateComponent(frame.id, 'children', {
      layout: {
        mode: 'horizontal', primaryAxisAlign: 'min', crossAxisAlign: 'min',
        paddingTop: 10, paddingRight: 10, paddingBottom: 10, paddingLeft: 10,
        gap: 8, itemReverseZIndex: false,
      },
    });

    const r1 = createNode('rect', { x: 50, y: 50, width: 60, height: 40 });
    const r2 = createNode('rect', { x: 200, y: 200, width: 80, height: 50 });
    const r3 = createNode('rect', { x: 0, y: 0, width: 40, height: 30 });
    graph.addNode(r1, frame.id);
    graph.addNode(r2, frame.id);
    graph.addNode(r3, frame.id);

    applyAutoLayout(graph, frame.id);

    const c1 = graph.getNode(r1.id)!.components.transform;
    const c2 = graph.getNode(r2.id)!.components.transform;
    const c3 = graph.getNode(r3.id)!.components.transform;

    expect(c1.x).toBe(10);
    expect(c1.y).toBe(10);
    expect(c2.x).toBe(10 + 60 + 8); // 78
    expect(c3.x).toBe(10 + 60 + 8 + 80 + 8); // 166
    expect(c1.width).toBe(60);
    expect(c2.width).toBe(80);
    expect(c3.width).toBe(40);
  });

  it('fill child expands to remaining space', () => {
    const graph = new SceneGraph();
    const frame = createNode('frame', { x: 0, y: 0, width: 300, height: 100 });
    graph.addNode(frame);

    graph.updateComponent(frame.id, 'children', {
      layout: {
        mode: 'horizontal', primaryAxisAlign: 'min', crossAxisAlign: 'min',
        paddingTop: 0, paddingRight: 0, paddingBottom: 0, paddingLeft: 0,
        gap: 10, itemReverseZIndex: false,
      },
    });

    const fixed = createNode('rect', { x: 0, y: 0, width: 50, height: 40 });
    const filler = createNode('rect', { x: 0, y: 0, width: 0, height: 40 });
    graph.addNode(fixed, frame.id);
    graph.addNode(filler, frame.id);

    graph.updateComponent(filler.id, 'layoutChild', {
      sizingAlongPrimary: 'fill',
      sizingAlongCross: 'fixed',
      isAbsolute: false,
    });

    applyAutoLayout(graph, frame.id);

    const fillerT = graph.getNode(filler.id)!.components.transform;
    expect(fillerT.width).toBe(240); // 300 - 50 - 10
    expect(fillerT.x).toBe(60); // 50 + 10
  });

  it('frame hugs to fit children when no FILL child is present', () => {
    const graph = new SceneGraph();
    // Over-sized frame — should shrink to fit
    const frame = createNode('frame', { x: 0, y: 0, width: 800, height: 400 });
    graph.addNode(frame);

    graph.updateComponent(frame.id, 'children', {
      layout: {
        mode: 'horizontal', primaryAxisAlign: 'min', crossAxisAlign: 'min',
        paddingTop: 0, paddingRight: 0, paddingBottom: 0, paddingLeft: 0,
        gap: 10, itemReverseZIndex: false,
      },
    });

    graph.addNode(createNode('rect', { x: 0, y: 0, width: 80, height: 80 }), frame.id);
    graph.addNode(createNode('rect', { x: 0, y: 0, width: 80, height: 80 }), frame.id);
    graph.addNode(createNode('rect', { x: 0, y: 0, width: 80, height: 80 }), frame.id);

    applyAutoLayout(graph, frame.id);

    const frameT = graph.getNode(frame.id)!.components.transform;
    expect(frameT.width).toBe(80 + 10 + 80 + 10 + 80); // 260
    expect(frameT.height).toBe(80);
  });

  it('widthSizing=fixed keeps frame width even without FILL children', () => {
    const graph = new SceneGraph();
    const frame = createNode('frame', { x: 0, y: 0, width: 500, height: 120 });
    graph.addNode(frame);

    graph.updateComponent(frame.id, 'children', {
      layout: {
        mode: 'horizontal', primaryAxisAlign: 'min', crossAxisAlign: 'min',
        paddingTop: 0, paddingRight: 0, paddingBottom: 0, paddingLeft: 0,
        gap: 10, itemReverseZIndex: false,
        widthSizing: 'fixed',
        heightSizing: 'hug',
      },
    });

    graph.addNode(createNode('rect', { x: 0, y: 0, width: 50, height: 50 }), frame.id);
    graph.addNode(createNode('rect', { x: 0, y: 0, width: 50, height: 50 }), frame.id);

    applyAutoLayout(graph, frame.id);

    const t = graph.getNode(frame.id)!.components.transform;
    // Width stays fixed, height hugs to 50
    expect(t.width).toBe(500);
    expect(t.height).toBe(50);
  });

  it('missing sizing fields default to hug (backward compat with old snapshots)', () => {
    const graph = new SceneGraph();
    const frame = createNode('frame', { x: 0, y: 0, width: 999, height: 999 });
    graph.addNode(frame);

    graph.updateComponent(frame.id, 'children', {
      layout: {
        mode: 'horizontal', primaryAxisAlign: 'min', crossAxisAlign: 'min',
        paddingTop: 0, paddingRight: 0, paddingBottom: 0, paddingLeft: 0,
        gap: 0, itemReverseZIndex: false,
        // no widthSizing, no heightSizing — represents old snapshot
      },
    });

    graph.addNode(createNode('rect', { x: 0, y: 0, width: 40, height: 30 }), frame.id);

    applyAutoLayout(graph, frame.id);

    const t = graph.getNode(frame.id)!.components.transform;
    expect(t.width).toBe(40);
    expect(t.height).toBe(30);
  });

  it('frame hugs cross axis but keeps primary size when a FILL child is present', () => {
    const graph = new SceneGraph();
    const frame = createNode('frame', { x: 0, y: 0, width: 300, height: 400 });
    graph.addNode(frame);

    graph.updateComponent(frame.id, 'children', {
      layout: {
        mode: 'horizontal', primaryAxisAlign: 'min', crossAxisAlign: 'min',
        paddingTop: 0, paddingRight: 0, paddingBottom: 0, paddingLeft: 0,
        gap: 0, itemReverseZIndex: false,
      },
    });

    const filler = createNode('rect', { x: 0, y: 0, width: 50, height: 60 });
    graph.addNode(filler, frame.id);
    graph.updateComponent(filler.id, 'layoutChild', {
      sizingAlongPrimary: 'fill',
      sizingAlongCross: 'fixed',
      isAbsolute: false,
    });

    applyAutoLayout(graph, frame.id);

    const frameT = graph.getNode(frame.id)!.components.transform;
    // Primary axis (width) stays — FILL child would have no room if we hugged
    expect(frameT.width).toBe(300);
    // Cross axis (height) hugs the child
    expect(frameT.height).toBe(60);
  });
});
