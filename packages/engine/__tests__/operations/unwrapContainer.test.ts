import { describe, expect, it } from 'vitest';
import { createStandaloneSceneGraph } from '../../src/testing';
import { createNode } from '../../src/nodes/factory';
import { unwrapContainer } from '../../src/operations/unwrapContainer';

describe('unwrapContainer', () => {
  it('moves children up to the container parent, preserves absolute positions, then removes the container', () => {
    const graph = createStandaloneSceneGraph();
    const outer = createNode('frame', {
      transform: { x: 0, y: 0, width: 500, height: 500, rotation: 0 },
    });
    const container = createNode('section', {
      transform: { x: 100, y: 100, width: 200, height: 200, rotation: 0 },
    });
    const child = createNode('rect', {
      transform: { x: 50, y: 50, width: 20, height: 20, rotation: 0 },
    });
    graph.addNode(outer);
    graph.addNode(container, outer.id);
    graph.addNode(child, container.id);

    const result = unwrapContainer(graph, container.id);

    expect(result).toEqual([child.id]);
    expect(graph.getNode(container.id)).toBeUndefined();
    const newChild = graph.getNode(child.id)!;
    expect(newChild.parentId).toBe(outer.id);
    expect(newChild.components.transform.x).toBe(150);
    expect(newChild.components.transform.y).toBe(150);
  });

  it('works at document root (container.parentId === null)', () => {
    const graph = createStandaloneSceneGraph();
    const container = createNode('section', {
      transform: { x: 50, y: 50, width: 100, height: 100, rotation: 0 },
    });
    const child = createNode('rect', {
      transform: { x: 10, y: 10, width: 20, height: 20, rotation: 0 },
    });
    graph.addNode(container);
    graph.addNode(child, container.id);

    const result = unwrapContainer(graph, container.id);

    expect(result).toEqual([child.id]);
    const newChild = graph.getNode(child.id)!;
    expect(newChild.parentId).toBeNull();
    expect(newChild.components.transform.x).toBe(60);
    expect(newChild.components.transform.y).toBe(60);
  });

  it('preserves children when called inside a wrapping transaction (regression: atomic coalescing)', () => {
    // Mirrors the real call path: the web `ungroup` helper (canvas context
    // menu + Cmd+Backspace) loops `unwrapContainer` inside a single
    // `doc.atomic()`, which opens an outer Yjs transaction.
    // All inner transact() calls are coalesced — the observer (which rebuilds
    // the byParent shadow index) fires only once at the end. Without the fix,
    // removeNode's collectDescendants reads stale byParent and deletes the
    // already-moved children together with the container.
    const graph = createStandaloneSceneGraph();
    const outer = createNode('frame', {
      transform: { x: 0, y: 0, width: 500, height: 500, rotation: 0 },
    });
    const section = createNode('section', {
      transform: { x: 100, y: 100, width: 200, height: 200, rotation: 0 },
    });
    const child = createNode('rect', {
      transform: { x: 50, y: 50, width: 20, height: 20, rotation: 0 },
    });
    graph.addNode(outer);
    graph.addNode(section, outer.id);
    graph.addNode(child, section.id);

    // batchUpdate mirrors the outer transaction opened by doc.atomic.
    graph.batchUpdate(() => {
      unwrapContainer(graph, section.id);
    });

    expect(graph.getNode(section.id)).toBeUndefined();
    expect(graph.getNode(child.id)).toBeDefined();
    expect(graph.getNode(child.id)!.parentId).toBe(outer.id);
  });

  it('aborts (returns null) when a child cannot be accepted by the grandparent', () => {
    // Setup: outer frame > inner section > nested section
    // Unwrapping inner section would try to move nested section into outer frame,
    // but sections can only be children of other sections — reject.
    const graph = createStandaloneSceneGraph();
    const outerFrame = createNode('frame', {
      transform: { x: 0, y: 0, width: 500, height: 500, rotation: 0 },
    });
    const innerSection = createNode('section', {
      transform: { x: 50, y: 50, width: 200, height: 200, rotation: 0 },
    });
    const nestedSection = createNode('section', {
      transform: { x: 10, y: 10, width: 50, height: 50, rotation: 0 },
    });
    graph.addNode(outerFrame);
    graph.addNode(innerSection, outerFrame.id);
    graph.addNode(nestedSection, innerSection.id);

    const result = unwrapContainer(graph, innerSection.id);

    // Unwrap must be rejected — nested section cannot live in a frame
    expect(result).toBeNull();
    // Graph unchanged
    expect(graph.getNode(innerSection.id)).toBeDefined();
    expect(graph.getNode(nestedSection.id)?.parentId).toBe(innerSection.id);
  });
});
