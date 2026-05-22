import { describe, it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { findClickTarget } from '@repo/engine/scene';

describe('findClickTarget — step-by-step drill navigation', () => {
  it('returns the rect itself when clicking a top-level rect', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect');
    graph.addNode(rect);
    expect(findClickTarget(graph, rect.id, new Set())).toBe(rect.id);
  });

  it('returns the frame itself when clicking an empty top-level frame body', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame');
    graph.addNode(frame);
    expect(findClickTarget(graph, frame.id, new Set())).toBe(frame.id);
  });

  it('returns null when clicking the body of a top-level frame with children', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame');
    graph.addNode(frame);
    graph.addNode(createNode('rect'), frame.id);
    expect(findClickTarget(graph, frame.id, new Set())).toBeNull();
  });

  it('returns null at any depth when clicking a section body', () => {
    const graph = createStandaloneSceneGraph();
    const sec = createNode('section');
    graph.addNode(sec);
    expect(findClickTarget(graph, sec.id, new Set())).toBeNull();
  });

  it('returns the nested frame body when nothing is selected (top-level open)', () => {
    // Frame A > Frame B (no rect under cursor). Hit = Frame B.
    const graph = createStandaloneSceneGraph();
    const a = createNode('frame');
    const b = createNode('frame');
    graph.addNode(a);
    graph.addNode(b, a.id);
    expect(findClickTarget(graph, b.id, new Set())).toBe(b.id);
  });

  it('drills one level: clicking rect inside nested frame selects the frame, not the rect', () => {
    // Frame A > Frame B > Rect C. Hit = C. Nothing selected.
    const graph = createStandaloneSceneGraph();
    const a = createNode('frame');
    const b = createNode('frame');
    const c = createNode('rect');
    graph.addNode(a);
    graph.addNode(b, a.id);
    graph.addNode(c, b.id);
    expect(findClickTarget(graph, c.id, new Set())).toBe(b.id);
  });

  it('after selecting the nested frame, clicking its child returns the child', () => {
    // Frame A > Frame B > Rect C. selectedIds = {B}. Hit = C → C.
    const graph = createStandaloneSceneGraph();
    const a = createNode('frame');
    const b = createNode('frame');
    const c = createNode('rect');
    graph.addNode(a);
    graph.addNode(b, a.id);
    graph.addNode(c, b.id);
    expect(findClickTarget(graph, c.id, new Set([b.id]))).toBe(c.id);
  });

  it('does not drill past selected child — sibling grandchildren still target the open child', () => {
    // Frame A > Frame B > Frame D > Rect E. selectedIds = {B}. Hit = E.
    // B is open. D's parent = B (open) → target = D.
    const graph = createStandaloneSceneGraph();
    const a = createNode('frame');
    const b = createNode('frame');
    const d = createNode('frame');
    const e = createNode('rect');
    graph.addNode(a);
    graph.addNode(b, a.id);
    graph.addNode(d, b.id);
    graph.addNode(e, d.id);
    expect(findClickTarget(graph, e.id, new Set([b.id]))).toBe(d.id);
  });

  it('hovers nested-frame body even when grandparent is selected', () => {
    // After selecting C, hovering B body should still resolve to B (you can
    // navigate up by clicking the parent area).
    const graph = createStandaloneSceneGraph();
    const a = createNode('frame');
    const b = createNode('frame');
    const c = createNode('rect');
    graph.addNode(a);
    graph.addNode(b, a.id);
    graph.addNode(c, b.id);
    expect(findClickTarget(graph, b.id, new Set([c.id]))).toBe(b.id);
  });

  it('section nested in section: body always null even when outer is selected', () => {
    const graph = createStandaloneSceneGraph();
    const outer = createNode('section');
    const inner = createNode('section');
    graph.addNode(outer);
    graph.addNode(inner, outer.id);
    expect(findClickTarget(graph, inner.id, new Set([outer.id]))).toBeNull();
  });

  it('non-frame top-level node (top-level rect) is body-selectable', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect');
    graph.addNode(rect);
    expect(findClickTarget(graph, rect.id, new Set())).toBe(rect.id);
  });
});
