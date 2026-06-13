import { describe, it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode, type NodeComponents } from '@repo/engine/nodes';
import { DEFAULT_LAYOUT_CONFIG } from '@repo/engine/layout';
import { AutoLayoutSystem } from '../../src/systems/AutoLayoutSystem';
import type { DirtyFlags } from '../../src/types';

function makeContext(g: ReturnType<typeof createStandaloneSceneGraph>) {
  // Minimal EngineContext stub — only what AutoLayoutSystem touches.
  // Use the graph itself as the source of truth, and route updates back through it.
  return {
    state: {
      getGraph: () => g,
      updateComponent: (id: string, key: never, partial: never) =>
        g.updateComponent(id, key, partial),
    },
  } as never;
}

function emptyDirty(): DirtyFlags {
  return {
    isEmpty: true,
    nodes: new Set<string>(),
    nodeTouches: new Map<string, Set<keyof NodeComponents>>(),
    viewport: false,
    selection: false,
    background: false,
    cursor: false,
    editing: false,
    variables: false,
    presence: false,
  };
}

describe('AutoLayoutSystem — slice children', () => {
  it('does not relocate slice nodes inside an auto-layout frame', () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame', { transform: { x: 0, y: 0, width: 200, height: 200 } });
    g.addNode(frame);
    g.updateComponent(frame.id, 'children', { layout: DEFAULT_LAYOUT_CONFIG });

    const rect = createNode('rect', { transform: { x: 0, y: 0, width: 50, height: 50 } });
    g.addNode(rect, frame.id);
    const slice = createNode('slice', { transform: { x: 123, y: 456, width: 30, height: 30 } });
    g.addNode(slice, frame.id);

    const system = new AutoLayoutSystem();
    system.init(makeContext(g));
    system.update(emptyDirty());

    const sliceAfter = g.getNode(slice.id);
    expect(sliceAfter?.components.transform.x).toBe(123);
    expect(sliceAfter?.components.transform.y).toBe(456);
  });
});

describe('AutoLayoutSystem — same-frame convergence (§14.9)', () => {
  it('re-feeds reflowed child ids into THIS frame dirty set + nodeTouches', () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame', { transform: { x: 0, y: 0, width: 200, height: 200 } });
    g.addNode(frame);
    g.updateComponent(frame.id, 'children', { layout: DEFAULT_LAYOUT_CONFIG });

    // Two children placed at the wrong positions — auto-layout will move them.
    const a = createNode('rect', { transform: { x: 999, y: 999, width: 50, height: 50 } });
    g.addNode(a, frame.id);
    const b = createNode('rect', { transform: { x: 888, y: 888, width: 50, height: 50 } });
    g.addNode(b, frame.id);

    const system = new AutoLayoutSystem();
    system.init(makeContext(g));

    const dirty = emptyDirty();
    system.update(dirty);

    // Each reflowed child must be re-fed into THIS frame's dirty set so
    // rendering.render(dirty) repaints it without a one-frame lag.
    expect(dirty.nodes.has(a.id)).toBe(true);
    expect(dirty.nodes.has(b.id)).toBe(true);
    // Precise component touch drives the transform-vs-geometry split.
    expect(dirty.nodeTouches.get(a.id)?.has('transform')).toBe(true);
    expect(dirty.nodeTouches.get(b.id)?.has('transform')).toBe(true);
  });

  it('does not add anything to a dirty set already carrying __all__', () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame', { transform: { x: 0, y: 0, width: 200, height: 200 } });
    g.addNode(frame);
    g.updateComponent(frame.id, 'children', { layout: DEFAULT_LAYOUT_CONFIG });
    const child = createNode('rect', { transform: { x: 999, y: 999, width: 50, height: 50 } });
    g.addNode(child, frame.id);

    const system = new AutoLayoutSystem();
    system.init(makeContext(g));

    const dirty = emptyDirty();
    dirty.nodes.add('__all__');
    system.update(dirty);

    // __all__ already covers a full resync; nodeTouches must stay empty
    // (the DirtyTracker contract forbids touches alongside __all__).
    expect(dirty.nodeTouches.size).toBe(0);
    expect(dirty.nodes.has(child.id)).toBe(false);
  });

  it('merges transform into an existing nodeTouches entry for a reflowed child', () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame', { transform: { x: 0, y: 0, width: 200, height: 200 } });
    g.addNode(frame);
    g.updateComponent(frame.id, 'children', { layout: DEFAULT_LAYOUT_CONFIG });
    const child = createNode('rect', { transform: { x: 999, y: 999, width: 50, height: 50 } });
    g.addNode(child, frame.id);

    const system = new AutoLayoutSystem();
    system.init(makeContext(g));

    const dirty = emptyDirty();
    dirty.nodes.add(child.id);
    dirty.nodeTouches.set(child.id, new Set<keyof NodeComponents>(['fills']));
    system.update(dirty);

    const touched = dirty.nodeTouches.get(child.id);
    expect(touched?.has('fills')).toBe(true);
    expect(touched?.has('transform')).toBe(true);
  });

  it('settles on the second update: no writes, no new dirty ids (idempotent)', () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame', { transform: { x: 0, y: 0, width: 200, height: 200 } });
    g.addNode(frame);
    g.updateComponent(frame.id, 'children', { layout: DEFAULT_LAYOUT_CONFIG });
    const child = createNode('rect', { transform: { x: 999, y: 999, width: 50, height: 50 } });
    g.addNode(child, frame.id);

    const system = new AutoLayoutSystem();
    system.init(makeContext(g));

    // First frame: reflow writes + re-feed.
    system.update(emptyDirty());

    // Second frame on the settled graph: version gate may or may not skip, but
    // either way no transform should change and nothing new should be re-fed
    // for an already-settled position.
    const settled = g.getNode(child.id)?.components.transform;
    const dirty2 = emptyDirty();
    system.update(dirty2);
    const after = g.getNode(child.id)?.components.transform;

    expect(after?.x).toBe(settled?.x);
    expect(after?.y).toBe(settled?.y);
    expect(dirty2.nodes.size).toBe(0);
  });
});
