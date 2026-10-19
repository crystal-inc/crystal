import { geometryTestScene } from './_geometryTestScene';
import { describe, it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode, type NodeComponents } from '@repo/engine/nodes';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import { SceneGeometrySystem } from '../../src/systems/SceneGeometryProjection';
import type { DirtyFlags } from '../../src/types';

function makeContext(g: ReturnType<typeof createStandaloneSceneGraph>) {
  return {
    localScene: geometryTestScene(g),
    state: {
      getGraph: () => g,
      getEditingState: () => ({ nodeId: null }),
      commitEphemeral: (write: () => void) => write(),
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
    tokens: false,
    presence: false,
  };
}

/** Seed a plain (non-auto-layout) frame + one child, return {g, ids}. */
function seedFrameWithChild(childConstraints: NodeComponents['constraints']) {
  const g = createStandaloneSceneGraph();
  const frame = createNode('frame', {
    transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
  });
  g.addNode(frame);
  const child = createNode('rect', {
    transform: { x: 10, y: 10, width: 20, height: 20, rotation: 0 },
  });
  g.addNode(child, frame.id);
  if (childConstraints)
    g.updateComponent(child.id, 'constraints', childConstraints);
  return { g, frameId: frame.id, childId: child.id };
}

describe('SceneGeometrySystem — seed then resize', () => {
  it('first sight is a no-op (seed only, no reflow)', () => {
    const { g, childId } = seedFrameWithChild({
      horizontal: 'max',
      vertical: 'min',
    });
    const system = new SceneGeometrySystem();
    system.init(makeContext(g));
    system.update(emptyDirty());

    // No resize happened; the child must not move on first sight.
    expect(
      geometryTestScene(g).getEffectiveNode(childId)?.components.transform.x,
    ).toBe(10);
  });

  it('applies the resolver after a resize (max child re-pins to the right)', () => {
    const { g, frameId, childId } = seedFrameWithChild({
      horizontal: 'max',
      vertical: 'min',
    });
    const system = new SceneGeometrySystem();
    system.init(makeContext(g));
    system.update(emptyDirty()); // seed at 100×100

    // Grow the frame 100 → 200 wide; run again.
    g.updateComponent(frameId, 'transform', { width: 200 });
    system.update(emptyDirty());

    // rightMargin = 100 - (10+20) = 70; x' = 200 - 70 - 20 = 110.
    expect(
      geometryTestScene(g).getEffectiveNode(childId)?.components.transform.x,
    ).toBe(110);
  });

  it('scale child scales position + size on resize', () => {
    const { g, frameId, childId } = seedFrameWithChild({
      horizontal: 'scale',
      vertical: 'scale',
    });
    const system = new SceneGeometrySystem();
    system.init(makeContext(g));
    system.update(emptyDirty());

    g.updateComponent(frameId, 'transform', { width: 200, height: 200 });
    system.update(emptyDirty());

    const t =
      geometryTestScene(g).getEffectiveNode(childId)?.components.transform;
    expect(t?.x).toBe(20);
    expect(t?.width).toBe(40);
    expect(t?.y).toBe(20);
    expect(t?.height).toBe(40);
  });

  it('default (no component) child pins top-left (min/min) — untouched on resize', () => {
    const { g, frameId, childId } = seedFrameWithChild(undefined);
    const system = new SceneGeometrySystem();
    system.init(makeContext(g));
    system.update(emptyDirty());

    g.updateComponent(frameId, 'transform', { width: 300, height: 300 });
    system.update(emptyDirty());

    const t =
      geometryTestScene(g).getEffectiveNode(childId)?.components.transform;
    expect(t?.x).toBe(10);
    expect(t?.y).toBe(10);
    expect(t?.width).toBe(20);
    expect(t?.height).toBe(20);
  });
});

describe('SceneGeometrySystem — auto-layout ownership', () => {
  it('keeps flow solver-owned while resolving absolute constraints after parent resize', () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 200, height: 100, rotation: 0 },
    });
    g.addNode(frame);
    g.updateComponent(frame.id, 'children', {
      flexLayout: {
        ...DEFAULT_FLEX_LAYOUT,
        sizing: { horizontal: 'fixed', vertical: 'fixed' },
        padding: { top: 0, right: 0, bottom: 0, left: 0 },
      },
    });
    const child = createNode('rect', {
      transform: { x: 10, y: 10, width: 20, height: 20, rotation: 0 },
    });
    g.addNode(child, frame.id);
    g.updateComponent(child.id, 'constraints', {
      horizontal: 'max',
      vertical: 'max',
    });
    const absolutes = [
      ['max', 'max'],
      ['center', 'center'],
      ['stretch', 'stretch'],
      ['scale', 'scale'],
    ].map(([horizontal, vertical], index) => {
      const absolute = createNode('rect', {
        transform: { x: 20, y: 20, width: 20, height: 19, rotation: 0 },
        layoutChild: {
          sizing: { horizontal: 'fixed', vertical: 'fixed' },
          participation: 'absolute',
          bounds: { horizontal: {}, vertical: {} },
        },
        constraints: {
          horizontal: horizontal as 'max' | 'center' | 'stretch' | 'scale',
          vertical: vertical as 'max' | 'center' | 'stretch' | 'scale',
        },
      });
      absolute.id = `absolute-${index}`;
      g.addNode(absolute, frame.id);
      return absolute;
    });

    const system = new SceneGeometrySystem();
    system.init(makeContext(g));
    system.update(emptyDirty());
    g.updateComponent(frame.id, 'transform', { width: 300, height: 200 });
    system.update(emptyDirty());

    const t = geometryTestScene(g).getEffectiveNode(child.id)?.components
      .transform;
    expect(t?.x).toBe(0);
    expect(t?.y).toBe(0);
    expect(
      geometryTestScene(g).getEffectiveNode(absolutes[0]!.id)?.components
        .transform,
    ).toMatchObject({
      x: 120,
      y: 120,
      width: 20,
      height: 19,
    });
    expect(
      geometryTestScene(g).getEffectiveNode(absolutes[1]!.id)?.components
        .transform,
    ).toMatchObject({
      x: 70,
      y: 70,
      width: 20,
      height: 19,
    });
    expect(
      geometryTestScene(g).getEffectiveNode(absolutes[2]!.id)?.components
        .transform,
    ).toMatchObject({
      x: 20,
      y: 20,
      width: 120,
      height: 119,
    });
    expect(
      geometryTestScene(g).getEffectiveNode(absolutes[3]!.id)?.components
        .transform,
    ).toMatchObject({
      x: 30,
      y: 40,
      width: 30,
      height: 38,
    });
  });
});

describe('SceneGeometrySystem — skips a constraint-less container (group)', () => {
  it('does NOT reflow a group child with a max constraint on group resize', () => {
    const g = createStandaloneSceneGraph();
    // A group is `constrainsChildren: false` — it scales its children rigidly
    // with its box, so constraint resolution must never touch them.
    const group = createNode('group', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    g.addNode(group);
    const child = createNode('rect', {
      transform: { x: 10, y: 10, width: 20, height: 20, rotation: 0 },
    });
    g.addNode(child, group.id);
    // A `max` constraint would re-pin the child to the right IF constraints ran.
    g.updateComponent(child.id, 'constraints', {
      horizontal: 'max',
      vertical: 'min',
    });

    const system = new SceneGeometrySystem();
    system.init(makeContext(g));
    system.update(emptyDirty()); // seed
    g.updateComponent(group.id, 'transform', { width: 400 });
    system.update(emptyDirty());

    // The group skips constraints and follows its boxless auto-fit policy.
    const t = geometryTestScene(g).getEffectiveNode(child.id)?.components
      .transform;
    expect(t?.x).toBe(0);
    expect(t?.y).toBe(0);
  });
});

describe('SceneGeometrySystem — cache pruning + re-feed', () => {
  it('prunes lastSize entries for frames removed from the graph', () => {
    const { g, frameId, childId } = seedFrameWithChild({
      horizontal: 'max',
      vertical: 'min',
    });
    const system = new SceneGeometrySystem();
    system.init(makeContext(g));
    system.update(emptyDirty()); // seed

    // Remove the frame (and its child). Next pass prunes the cache; re-adding a
    // frame at the SAME id must seed again (no stale delta → no reflow).
    g.removeNode(frameId);
    system.update(emptyDirty());

    const reFrame = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    g.addNode({ ...reFrame, id: frameId });
    const reChild = createNode('rect', {
      transform: { x: 10, y: 10, width: 20, height: 20, rotation: 0 },
    });
    g.addNode({ ...reChild, id: childId }, frameId);
    g.updateComponent(childId, 'constraints', {
      horizontal: 'max',
      vertical: 'min',
    });
    system.update(emptyDirty()); // fresh seed — child must NOT move

    expect(
      geometryTestScene(g).getEffectiveNode(childId)?.components.transform.x,
    ).toBe(10);
  });

  it('re-feeds moved child ids into THIS frame dirty set + nodeTouches', () => {
    const { g, frameId, childId } = seedFrameWithChild({
      horizontal: 'max',
      vertical: 'min',
    });
    const system = new SceneGeometrySystem();
    system.init(makeContext(g));
    system.update(emptyDirty()); // seed

    g.updateComponent(frameId, 'transform', { width: 200 });
    const dirty = emptyDirty();
    system.update(dirty);

    expect(dirty.nodes.has(childId)).toBe(true);
    expect(dirty.nodeTouches.get(childId)?.has('transform')).toBe(true);
  });
});
