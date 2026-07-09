import { describe, it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode, type NodeComponents } from '@repo/engine/nodes';
import { DEFAULT_LAYOUT_CONFIG } from '@repo/engine/layout';
import { ConstraintsSystem } from '../../src/systems/ConstraintsSystem';
import type { DirtyFlags } from '../../src/types';

function makeContext(g: ReturnType<typeof createStandaloneSceneGraph>) {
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

/** Seed a plain (non-auto-layout) frame + one child, return {g, ids}. */
function seedFrameWithChild(childConstraints: NodeComponents['constraints']) {
  const g = createStandaloneSceneGraph();
  const frame = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100 } });
  g.addNode(frame);
  const child = createNode('rect', { transform: { x: 10, y: 10, width: 20, height: 20 } });
  g.addNode(child, frame.id);
  if (childConstraints) g.updateComponent(child.id, 'constraints', childConstraints);
  return { g, frameId: frame.id, childId: child.id };
}

describe('ConstraintsSystem — seed then resize', () => {
  it('first sight is a no-op (seed only, no reflow)', () => {
    const { g, childId } = seedFrameWithChild({ horizontal: 'max', vertical: 'min' });
    const system = new ConstraintsSystem();
    system.init(makeContext(g));
    system.update(emptyDirty());

    // No resize happened; the child must not move on first sight.
    expect(g.getNode(childId)?.components.transform.x).toBe(10);
  });

  it('applies the resolver after a resize (max child re-pins to the right)', () => {
    const { g, frameId, childId } = seedFrameWithChild({ horizontal: 'max', vertical: 'min' });
    const system = new ConstraintsSystem();
    system.init(makeContext(g));
    system.update(emptyDirty()); // seed at 100×100

    // Grow the frame 100 → 200 wide; run again.
    g.updateComponent(frameId, 'transform', { width: 200 });
    system.update(emptyDirty());

    // rightMargin = 100 - (10+20) = 70; x' = 200 - 70 - 20 = 110.
    expect(g.getNode(childId)?.components.transform.x).toBe(110);
  });

  it('scale child scales position + size on resize', () => {
    const { g, frameId, childId } = seedFrameWithChild({ horizontal: 'scale', vertical: 'scale' });
    const system = new ConstraintsSystem();
    system.init(makeContext(g));
    system.update(emptyDirty());

    g.updateComponent(frameId, 'transform', { width: 200, height: 200 });
    system.update(emptyDirty());

    const t = g.getNode(childId)?.components.transform;
    expect(t?.x).toBe(20);
    expect(t?.width).toBe(40);
    expect(t?.y).toBe(20);
    expect(t?.height).toBe(40);
  });

  it('default (no component) child pins top-left (min/min) — untouched on resize', () => {
    const { g, frameId, childId } = seedFrameWithChild(undefined);
    const system = new ConstraintsSystem();
    system.init(makeContext(g));
    system.update(emptyDirty());

    g.updateComponent(frameId, 'transform', { width: 300, height: 300 });
    system.update(emptyDirty());

    const t = g.getNode(childId)?.components.transform;
    expect(t?.x).toBe(10);
    expect(t?.y).toBe(10);
    expect(t?.width).toBe(20);
    expect(t?.height).toBe(20);
  });
});

describe('ConstraintsSystem — mutual exclusivity with auto-layout', () => {
  it('skips an auto-layout frame (auto-layout owns its children)', () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100 } });
    g.addNode(frame);
    g.updateComponent(frame.id, 'children', { layout: DEFAULT_LAYOUT_CONFIG });
    const child = createNode('rect', { transform: { x: 10, y: 10, width: 20, height: 20 } });
    g.addNode(child, frame.id);
    g.updateComponent(child.id, 'constraints', { horizontal: 'max', vertical: 'max' });

    const system = new ConstraintsSystem();
    system.init(makeContext(g));
    system.update(emptyDirty());
    g.updateComponent(frame.id, 'transform', { width: 400, height: 400 });
    system.update(emptyDirty());

    // ConstraintsSystem never touched the child — the auto-layout frame is skipped.
    const t = g.getNode(child.id)?.components.transform;
    expect(t?.x).toBe(10);
    expect(t?.y).toBe(10);
  });
});

describe('ConstraintsSystem — skips a constraint-less container (group)', () => {
  it('does NOT reflow a group child with a max constraint on group resize', () => {
    const g = createStandaloneSceneGraph();
    // A group is `constrainsChildren: false` — it scales its children rigidly
    // with its box, so constraint resolution must never touch them.
    const group = createNode('group', { transform: { x: 0, y: 0, width: 100, height: 100 } });
    g.addNode(group);
    const child = createNode('rect', { transform: { x: 10, y: 10, width: 20, height: 20 } });
    g.addNode(child, group.id);
    // A `max` constraint would re-pin the child to the right IF constraints ran.
    g.updateComponent(child.id, 'constraints', { horizontal: 'max', vertical: 'min' });

    const system = new ConstraintsSystem();
    system.init(makeContext(g));
    system.update(emptyDirty()); // seed
    g.updateComponent(group.id, 'transform', { width: 400 });
    system.update(emptyDirty());

    // The group is skipped: the child keeps its original x (no constraint reflow).
    const t = g.getNode(child.id)?.components.transform;
    expect(t?.x).toBe(10);
    expect(t?.y).toBe(10);
  });
});

describe('ConstraintsSystem — cache pruning + re-feed', () => {
  it('prunes lastSize entries for frames removed from the graph', () => {
    const { g, frameId, childId } = seedFrameWithChild({ horizontal: 'max', vertical: 'min' });
    const system = new ConstraintsSystem();
    system.init(makeContext(g));
    system.update(emptyDirty()); // seed

    // Remove the frame (and its child). Next pass prunes the cache; re-adding a
    // frame at the SAME id must seed again (no stale delta → no reflow).
    g.removeNode(frameId);
    system.update(emptyDirty());

    const reFrame = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100 } });
    g.addNode({ ...reFrame, id: frameId });
    const reChild = createNode('rect', { transform: { x: 10, y: 10, width: 20, height: 20 } });
    g.addNode({ ...reChild, id: childId }, frameId);
    g.updateComponent(childId, 'constraints', { horizontal: 'max', vertical: 'min' });
    system.update(emptyDirty()); // fresh seed — child must NOT move

    expect(g.getNode(childId)?.components.transform.x).toBe(10);
  });

  it('re-feeds moved child ids into THIS frame dirty set + nodeTouches', () => {
    const { g, frameId, childId } = seedFrameWithChild({ horizontal: 'max', vertical: 'min' });
    const system = new ConstraintsSystem();
    system.init(makeContext(g));
    system.update(emptyDirty()); // seed

    g.updateComponent(frameId, 'transform', { width: 200 });
    const dirty = emptyDirty();
    system.update(dirty);

    expect(dirty.nodes.has(childId)).toBe(true);
    expect(dirty.nodeTouches.get(childId)?.has('transform')).toBe(true);
  });
});
