import { describe, it, expect } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { findClickTarget } from '@repo/engine/scene';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';

describe('findClickTarget — step-by-step drill navigation', () => {
  it('returns the rect itself when clicking a top-level rect', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(rect);
    expect(findClickTarget(graph, rect.id, new Set())).toBe(rect.id);
  });

  it('returns the frame itself when clicking an empty top-level frame body', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(frame);
    expect(findClickTarget(graph, frame.id, new Set())).toBe(frame.id);
  });

  it('returns null when clicking the body of a top-level frame with children', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(frame);
    graph.addNode(createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } }), frame.id);
    expect(findClickTarget(graph, frame.id, new Set())).toBeNull();
  });

  it('returns a top-level Auto Layout frame when clicking its body despite children', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createTestNode('frame', {
      children: {
        clipContent: false,
        flexLayout: { ...DEFAULT_FLEX_LAYOUT },
      },
    });
    graph.addNode(frame);
    graph.addNode(createNode('rect'), frame.id);

    expect(findClickTarget(graph, frame.id, new Set())).toBe(frame.id);
  });

  it('returns null at any depth when clicking a section body', () => {
    const graph = createStandaloneSceneGraph();
    const sec = createNode('section', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(sec);
    expect(findClickTarget(graph, sec.id, new Set())).toBeNull();
  });

  it('returns the nested frame body when nothing is selected (top-level open)', () => {
    // Frame A > Frame B (no rect under cursor). Hit = Frame B.
    const graph = createStandaloneSceneGraph();
    const a = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const b = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(a);
    graph.addNode(b, a.id);
    expect(findClickTarget(graph, b.id, new Set())).toBe(b.id);
  });

  it('drills one level: clicking rect inside nested frame selects the frame, not the rect', () => {
    // Frame A > Frame B > Rect C. Hit = C. Nothing selected.
    const graph = createStandaloneSceneGraph();
    const a = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const b = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const c = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(a);
    graph.addNode(b, a.id);
    graph.addNode(c, b.id);
    expect(findClickTarget(graph, c.id, new Set())).toBe(b.id);
  });

  it('after selecting the nested frame, clicking its child returns the child', () => {
    // Frame A > Frame B > Rect C. selectedIds = {B}. Hit = C → C.
    const graph = createStandaloneSceneGraph();
    const a = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const b = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const c = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(a);
    graph.addNode(b, a.id);
    graph.addNode(c, b.id);
    expect(findClickTarget(graph, c.id, new Set([b.id]))).toBe(c.id);
  });

  it('does not drill past selected child — sibling grandchildren still target the open child', () => {
    // Frame A > Frame B > Frame D > Rect E. selectedIds = {B}. Hit = E.
    // B is open. D's parent = B (open) → target = D.
    const graph = createStandaloneSceneGraph();
    const a = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const b = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const d = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const e = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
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
    const a = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const b = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const c = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(a);
    graph.addNode(b, a.id);
    graph.addNode(c, b.id);
    expect(findClickTarget(graph, b.id, new Set([c.id]))).toBe(b.id);
  });

  it('section nested in section: body always null even when outer is selected', () => {
    const graph = createStandaloneSceneGraph();
    const outer = createNode('section', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const inner = createNode('section', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(outer);
    graph.addNode(inner, outer.id);
    expect(findClickTarget(graph, inner.id, new Set([outer.id]))).toBeNull();
  });

  it('non-frame top-level node (top-level rect) is body-selectable', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(rect);
    expect(findClickTarget(graph, rect.id, new Set())).toBe(rect.id);
  });
});

describe('findClickTarget — a group is an atomic selection unit', () => {
  it('clicking a group child selects the group (not the child) when nothing is selected', () => {
    // Group G (top-level) > Rect C. Hit = C → G (the group is a unit; it is
    // NOT auto-open just because it sits at the root, unlike frame/section).
    const graph = createStandaloneSceneGraph();
    const g = createNode('group', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const c = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(g);
    graph.addNode(c, g.id);
    expect(findClickTarget(graph, c.id, new Set())).toBe(g.id);
  });

  it('after selecting the group, clicking its child returns the child (you have entered it)', () => {
    const graph = createStandaloneSceneGraph();
    const g = createNode('group', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const c = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(g);
    graph.addNode(c, g.id);
    expect(findClickTarget(graph, c.id, new Set([g.id]))).toBe(c.id);
  });

  it('nested groups drill one level per click: leaf → outermost, then inward', () => {
    // Group G1 > Group G2 > Rect leaf.
    const graph = createStandaloneSceneGraph();
    const g1 = createNode('group', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const g2 = createNode('group', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const leaf = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(g1);
    graph.addNode(g2, g1.id);
    graph.addNode(leaf, g2.id);

    // Nothing selected → outermost group.
    expect(findClickTarget(graph, leaf.id, new Set())).toBe(g1.id);
    // G1 selected → next group in.
    expect(findClickTarget(graph, leaf.id, new Set([g1.id]))).toBe(g2.id);
    // G2 selected → the leaf itself.
    expect(findClickTarget(graph, leaf.id, new Set([g2.id]))).toBe(leaf.id);
  });

  it('a group INSIDE a top-level frame: clicking the leaf selects the group (frame is click-into)', () => {
    // Frame F (top-level, click-into) > Group G > Rect leaf. F is auto-open, so
    // its direct child G is reachable — but G is the selection unit, so a click
    // on G's descendant resolves to G.
    const graph = createStandaloneSceneGraph();
    const f = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const g = createNode('group', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const leaf = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(f);
    graph.addNode(g, f.id);
    graph.addNode(leaf, g.id);
    expect(findClickTarget(graph, leaf.id, new Set())).toBe(g.id);
  });
});
