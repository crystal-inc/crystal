import { describe, expect, it } from 'vitest';
import { createStandaloneSceneGraph } from '../../src/testing';
import { createNode } from '../../src/nodes/factory';
import { flattenNodes } from '../../src/operations/flattenNodes';
import { hasComponent } from '../../src/nodes/guards';
import { computeSubPathsBounds } from '../../src/paths';
import type { RGBA } from '@repo/paint';

const RED: RGBA = { r: 1, g: 0, b: 0, a: 1 };

describe('flattenNodes', () => {
  it('unions two overlapping rects into a single path node at the union AABB', () => {
    const graph = createStandaloneSceneGraph();
    const a = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100 } });
    const b = createNode('rect', { transform: { x: 50, y: 50, width: 100, height: 100 } });
    graph.addNode(a);
    graph.addNode(b);

    const id = flattenNodes(graph, [a.id, b.id]);
    expect(id).not.toBeNull();

    const node = graph.getNode(id!)!;
    expect(node.type).toBe('path');
    expect(hasComponent(node, 'path')).toBe(true);
    expect(node.components.path!.subPaths.length).toBeGreaterThan(0);

    // World bounds = union AABB of the two rects: (0,0) → (150,150).
    const t = node.components.transform;
    expect(t.x).toBeCloseTo(0);
    expect(t.y).toBeCloseTo(0);
    expect(t.width).toBeCloseTo(150);
    expect(t.height).toBeCloseTo(150);

    // Source nodes removed.
    expect(graph.getNode(a.id)).toBeUndefined();
    expect(graph.getNode(b.id)).toBeUndefined();
  });

  it('normalizes the union geometry to node-local space (bounds origin at 0,0)', () => {
    const graph = createStandaloneSceneGraph();
    const a = createNode('rect', { transform: { x: 200, y: 200, width: 50, height: 50 } });
    const b = createNode('rect', { transform: { x: 230, y: 230, width: 50, height: 50 } });
    graph.addNode(a);
    graph.addNode(b);

    const id = flattenNodes(graph, [a.id, b.id]);
    const node = graph.getNode(id!)!;
    const localBounds = computeSubPathsBounds(node.components.path!.subPaths);
    expect(localBounds.minX).toBeCloseTo(0);
    expect(localBounds.minY).toBeCloseTo(0);
  });

  it('carries the first source node fills onto the flattened path', () => {
    const graph = createStandaloneSceneGraph();
    const a = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100 },
      fills: { fills: [{ paint: { type: 'solid', color: RED }, opacity: 1, visible: true }] },
    });
    const b = createNode('rect', { transform: { x: 50, y: 50, width: 100, height: 100 } });
    graph.addNode(a);
    graph.addNode(b);

    const id = flattenNodes(graph, [a.id, b.id]);
    const node = graph.getNode(id!)!;
    expect(hasComponent(node, 'fills')).toBe(true);
    const paint = node.components.fills!.fills[0]!.paint;
    expect(paint.type).toBe('solid');
    if (paint.type === 'solid') expect(paint.color).toEqual(RED);
  });

  it('produces a multi-subpath path for disjoint rects', () => {
    const graph = createStandaloneSceneGraph();
    const a = createNode('rect', { transform: { x: 0, y: 0, width: 50, height: 50 } });
    const b = createNode('rect', { transform: { x: 500, y: 500, width: 50, height: 50 } });
    graph.addNode(a);
    graph.addNode(b);

    const id = flattenNodes(graph, [a.id, b.id]);
    const node = graph.getNode(id!)!;
    expect(node.components.path!.subPaths.length).toBeGreaterThanOrEqual(2);
  });

  it('parents the flattened path under the first source node parent', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', { transform: { x: 10, y: 10, width: 400, height: 400 } });
    graph.addNode(frame);
    const a = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100 } });
    const b = createNode('rect', { transform: { x: 50, y: 50, width: 100, height: 100 } });
    graph.addNode(a, frame.id);
    graph.addNode(b, frame.id);

    const id = flattenNodes(graph, [a.id, b.id]);
    const node = graph.getNode(id!)!;
    expect(node.parentId).toBe(frame.id);
    // Under a frame offset by (10,10), the union world origin is (10,10),
    // so the path's LOCAL origin stays at (0,0) relative to the frame.
    expect(node.components.transform.x).toBeCloseTo(0);
    expect(node.components.transform.y).toBeCloseTo(0);
  });

  it('composes ancestor world offset so the path lands at the union world AABB', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', { transform: { x: 100, y: 100, width: 400, height: 400 } });
    graph.addNode(frame);
    const a = createNode('rect', { transform: { x: 20, y: 20, width: 100, height: 100 } });
    const b = createNode('rect', { transform: { x: 70, y: 70, width: 100, height: 100 } });
    graph.addNode(a, frame.id);
    graph.addNode(b, frame.id);

    const id = flattenNodes(graph, [a.id, b.id]);
    const node = graph.getNode(id!)!;
    // World union origin: (120,120). Parent (frame) world: (100,100).
    // → local origin (20,20).
    expect(node.components.transform.x).toBeCloseTo(20);
    expect(node.components.transform.y).toBeCloseTo(20);
    expect(node.components.transform.width).toBeCloseTo(150);
    expect(node.components.transform.height).toBeCloseTo(150);
  });

  it('returns null for empty ids', () => {
    const graph = createStandaloneSceneGraph();
    expect(flattenNodes(graph, [])).toBeNull();
  });

  it('returns null for unknown ids', () => {
    const graph = createStandaloneSceneGraph();
    expect(flattenNodes(graph, ['does-not-exist'])).toBeNull();
  });

  it('returns null when nodes carry no geometry', () => {
    const graph = createStandaloneSceneGraph();
    // A slice has geometry primitive 'none' → no subPaths.
    const s = createNode('slice', { transform: { x: 0, y: 0, width: 50, height: 50 } });
    graph.addNode(s);
    expect(flattenNodes(graph, [s.id])).toBeNull();
  });

  it('flattens a single node into a path (its own geometry)', () => {
    const graph = createStandaloneSceneGraph();
    const a = createNode('rect', { transform: { x: 0, y: 0, width: 80, height: 40 } });
    graph.addNode(a);

    const id = flattenNodes(graph, [a.id]);
    expect(id).not.toBeNull();
    const node = graph.getNode(id!)!;
    expect(node.type).toBe('path');
    expect(node.components.path!.subPaths.length).toBeGreaterThan(0);
    expect(node.components.transform.width).toBeCloseTo(80);
    expect(node.components.transform.height).toBeCloseTo(40);
    expect(graph.getNode(a.id)).toBeUndefined();
  });
});
