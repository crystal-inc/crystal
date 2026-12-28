import { uniformValue } from '@repo/shared';
import { describe, it, expect, vi } from 'vitest';
import { LocalScene } from '../../src/scene/LocalScene';

import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { createNode } from '../../src/nodes/factory';

describe('LocalScene: ghost lifecycle', () => {
  it('starts empty and distinguishes committed nodes from ordered ghosts through removal', () => {
    const graph = createStandaloneSceneGraph();
    const real = createTestNode('rect');
    graph.addNode(real);
    const local = new LocalScene(graph);
    const owner = local.forOwner('test');

    expect(local.isEmpty()).toBe(true);
    expect(local.size()).toEqual({
      ghosts: 0,
      reparents: 0,
      overrides: 0,
      hidden: 0,
      reorders: 0,
    });
    expect(local.hasGhost(real.id)).toBe(false);

    const standalone = createTestNode('rect');
    owner.addGhost(standalone, null);
    expect(local.getNode(standalone.id)).toBe(standalone);
    expect(local.hasGhost(standalone.id)).toBe(true);
    expect(local.size().ghosts).toBe(1);
    owner.remove(standalone.id);
    expect(local.getNode(standalone.id)).toBeUndefined();
    expect(local.hasGhost(standalone.id)).toBe(false);
    expect(local.size().ghosts).toBe(0);

    const first = createTestNode('rect');
    const second = createTestNode('rect');
    const third = createTestNode('rect');
    for (const root of [first, second, third]) owner.addGhost(root, null);
    expect([...local.ghostIds()]).toEqual([first.id, second.id, third.id]);
    for (const root of [first, second, third]) {
      expect(local.getNode(root.id)?.parentId).toBeNull();
    }
    owner.clear();
    expect([...local.ghostIds()]).toEqual([]);

    const subtree = local.forOwner('subtree');
    const parent = createTestNode('frame');
    const children = Array.from({ length: 8 }, () => createTestNode('rect'));
    subtree.addGhost(parent, null);
    for (const child of children) subtree.addGhost(child, parent.id);
    expect(local.size()).toEqual({
      ghosts: 9,
      reparents: 0,
      overrides: 0,
      hidden: 0,
      reorders: 0,
    });
    const fires = vi.fn();
    local.subscribe(fires);

    subtree.remove(parent.id);

    expect(fires).toHaveBeenCalledOnce();
    expect(fires).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'remove',
        affectedIds: [...children.map((child) => child.id), parent.id],
      }),
    );
    for (const ghost of [parent, ...children]) {
      expect(local.getNode(ghost.id)).toBeUndefined();
    }
    expect([...local.ghostIds()]).toEqual([]);
    expect(local.isEmpty()).toBe(true);
    expect(graph.getNode(real.id)).toBeDefined();
  });
});

describe('LocalScene: mechanic #2 (reparent)', () => {
  it('keeps ghost reparent order when a claim changes and releases each claim independently', () => {
    const graph = createStandaloneSceneGraph();
    const committedParent = createTestNode('frame');
    const first = createTestNode('rect');
    const second = createTestNode('rect');
    graph.addNode(committedParent);
    graph.addNode(first, committedParent.id);
    graph.addNode(second);
    const local = new LocalScene(graph);
    const owner = local.forOwner('test');
    const earlierGhost = createTestNode('frame');
    const laterGhost = createTestNode('frame');
    owner.addGhost(earlierGhost, null);
    owner.addGhost(laterGhost, null);

    owner.reparent(first.id, earlierGhost.id, 'a0');
    expect(local.isReparented(first.id)).toBe(true);
    expect(local.isReordered(first.id)).toBe(false);
    expect(local.getEffectiveParentId(first.id)).toBe(earlierGhost.id);
    expect(local.size().reparents).toBe(1);
    owner.reparent(first.id, laterGhost.id);
    expect(local.getEffectiveParentId(first.id)).toBe(laterGhost.id);
    expect(local.size().reparents).toBe(1);
    owner.reparent(second.id, laterGhost.id);
    expect([...local.reparentedIds()]).toEqual([first.id, second.id]);

    owner.releaseReparent(first.id);
    expect(local.isReparented(first.id)).toBe(false);
    expect(local.getEffectiveParentId(first.id)).toBe(committedParent.id);
    expect([...local.reparentedIds()]).toEqual([second.id]);
    owner.releaseReparent(second.id);
    expect(local.isReparented(second.id)).toBe(false);
    expect(local.size().reparents).toBe(0);
  });

  it('reparent claims a real id under a REAL committed parent (drag-into-frame preview)', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(frame);
    const real = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(real); // rooted, sibling of the frame
    const local = new LocalScene(graph);

    // Preview moving the real rect INTO the real frame: no graph mutation.
    local.forOwner('test').reparent(real.id, frame.id);

    expect(local.isReparented(real.id)).toBe(true);
    expect(local.getEffectiveParentId(real.id)).toBe(frame.id);
    // Committed graph is untouched.
    expect(graph.getNode(real.id)!.parentId).toBeNull();
    // Merged child view places the real under the real frame.
    expect(local.getEffectiveChildEntries(frame.id).map((e) => e.id)).toContain(
      real.id,
    );
    // And it no longer appears at the root.
    expect(local.getEffectiveChildEntries(null).map((e) => e.id)).not.toContain(
      real.id,
    );
  });

  it('reparent to null claims a real id at the document ROOT (drag-out-of-frame preview)', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(frame);
    const child = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(child, frame.id); // committed under the frame
    const local = new LocalScene(graph);

    // Preview the child moving OUT to root.
    local.forOwner('test').reparent(child.id, null);

    expect(local.isReparented(child.id)).toBe(true);
    expect(local.getEffectiveParentId(child.id)).toBeNull();
    // Committed graph untouched.
    expect(graph.getNode(child.id)!.parentId).toBe(frame.id);
    // Merged view: child now at root, gone from the frame.
    expect(local.getEffectiveChildEntries(null).map((e) => e.id)).toContain(
      child.id,
    );
    expect(
      local.getEffectiveChildEntries(frame.id).map((e) => e.id),
    ).not.toContain(child.id);
  });
});

describe('LocalScene: per-owner overlay edits', () => {
  it('reads overrides in insertion order and restores each original component on release', () => {
    const graph = createStandaloneSceneGraph();
    const first = createTestNode('rect');
    const second = createTestNode('rect');
    graph.addNode(first);
    graph.addNode(second);
    const local = new LocalScene(graph);
    const owner = local.forOwner('test');

    owner.overrideNode(first.id, { transform: { x: 100 } });
    owner.overrideNode(second.id, { appearance: { opacity: 0.5 } });
    expect([...local.overriddenIds()]).toEqual([first.id, second.id]);
    expect(local.getEffectiveNode(first.id)?.components.transform.x).toBe(100);
    expect(
      local.getEffectiveNode(second.id)?.components.appearance.opacity,
    ).toBe(0.5);

    owner.releaseOverride(first.id);
    expect(local.isOverridden(first.id)).toBe(false);
    expect(local.getEffectiveNode(first.id)).toBe(graph.getNode(first.id));
    expect([...local.overriddenIds()]).toEqual([second.id]);
    owner.releaseOverride(second.id);
    expect(local.isOverridden(second.id)).toBe(false);
    expect(local.getEffectiveNode(second.id)).toBe(graph.getNode(second.id));
    expect(local.size().overrides).toBe(0);
  });

  it('hides committed children in insertion order and restores each effective node on unhide', () => {
    const graph = createStandaloneSceneGraph();
    const parent = createTestNode('frame');
    const first = createTestNode('rect');
    const second = createTestNode('rect');
    graph.addNode(parent);
    graph.addNode(first, parent.id);
    graph.addNode(second, parent.id);
    const local = new LocalScene(graph);
    const owner = local.forOwner('test');

    owner.setHidden(first.id, true);
    expect(local.isHidden(first.id)).toBe(true);
    expect(local.size().hidden).toBe(1);
    expect(local.getEffectiveNode(first.id)).toBeUndefined();
    expect(
      local.getEffectiveChildEntries(parent.id).map((entry) => entry.id),
    ).toEqual([second.id]);
    owner.setHidden(second.id, true);
    expect([...local.hiddenIds()]).toEqual([first.id, second.id]);

    owner.setHidden(first.id, false);
    expect(local.isHidden(first.id)).toBe(false);
    expect(local.getEffectiveNode(first.id)).toBe(graph.getNode(first.id));
    expect([...local.hiddenIds()]).toEqual([second.id]);
    owner.setHidden(second.id, false);
    expect(local.size().hidden).toBe(0);
  });

  it('reads reorders in insertion order and releases one without touching another', () => {
    const graph = createStandaloneSceneGraph();
    const first = createTestNode('rect');
    const second = createTestNode('rect');
    graph.addNode(first);
    graph.addNode(second);
    const local = new LocalScene(graph);
    const owner = local.forOwner('test');

    owner.reorder('not-real', 'z0');
    expect(local.size().reorders).toBe(0);
    owner.reorder(first.id, 'z0');
    expect(local.isReordered(first.id)).toBe(true);
    expect(local.size().reorders).toBe(1);
    owner.reorder(second.id, 'z1');
    expect([...local.reorderedIds()]).toEqual([first.id, second.id]);

    owner.releaseReorder(first.id);
    expect(local.isReordered(first.id)).toBe(false);
    expect([...local.reorderedIds()]).toEqual([second.id]);
    owner.releaseReorder(second.id);
    expect(local.size().reorders).toBe(0);
  });
});

describe('LocalScene: queries (effective view)', () => {
  it('reuses a warm node and reparent without scanning overlay owners again', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect');
    const parent = createNode('frame');
    graph.addNode(node);
    graph.addNode(parent);
    const local = new LocalScene(graph);
    local.forOwner('unrelated').addGhost(createNode('rect'), null);
    const owner = local.forOwner('active');
    owner.overrideNode(node.id, { transform: { x: 13 } });
    owner.reparent(node.id, parent.id);
    const projected = local.getEffectiveNode(node.id);
    expect(local.getEffectiveParentId(node.id)).toBe(parent.id);
    const scans = vi.spyOn(local['owners'], 'values');
    expect(local.getEffectiveNode(node.id)).toBe(projected);
    expect(local.getEffectiveParentId(node.id)).toBe(parent.id);
    expect(scans).not.toHaveBeenCalled();
    owner.releaseOverride(node.id);
    owner.releaseReparent(node.id);
    expect(local.getEffectiveNode(node.id)).toBe(graph.getNode(node.id));
    expect(local.getEffectiveParentId(node.id)).toBeNull();
  });

  it('keeps the committed child list during component-only previews, then honors topology changes', () => {
    const graph = createStandaloneSceneGraph();
    const parent = createTestNode('frame');
    const first = createTestNode('rect');
    const second = createTestNode('rect');
    graph.addNode(parent);
    graph.addNode(first, parent.id);
    graph.addNode(second, parent.id);
    const local = new LocalScene(graph);
    const owner = local.forOwner('child-list-test');
    owner.overrideNode(first.id, { transform: { x: 70 } });
    expect(local.getEffectiveChildIds(parent.id)).toBe(
      graph.getChildIds(parent.id),
    );
    owner.setHidden(first.id, true);
    expect(local.getEffectiveChildIds(parent.id)).toEqual([second.id]);
    owner.clear();
    expect(local.getEffectiveChildIds(parent.id)).toBe(
      graph.getChildIds(parent.id),
    );
  });
});

describe('LocalScene: lifecycle', () => {
  it('clearAll releases every owner and invalidates their handles', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const ownerA = local.forOwner('a');
    const ownerB = local.forOwner('b');
    const ghostA = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const ghostB = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    ownerA.addGhost(ghostA, null);
    ownerB.addGhost(ghostB, null);

    local.clearAll();

    expect(local.isEmpty()).toBe(true);
    expect(local.getNode(ghostA.id)).toBeUndefined();
    expect(local.getNode(ghostB.id)).toBeUndefined();
    expect(() =>
      ownerA.addGhost(
        createNode('rect', {
          transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
        }),
        null,
      ),
    ).toThrow(/released/i);
  });

  it('clear() empties all 5 internal collections', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(real);
    const local = new LocalScene(graph);
    const ghost = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    local.forOwner('test').addGhost(ghost, null);
    local.forOwner('test').reparent(real.id, ghost.id);
    local.forOwner('test').overrideNode(real.id, {
      appearance: {
        opacity: 0.5,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
    });
    local.forOwner('test').setHidden(real.id, true);
    local.forOwner('test').reorder(real.id, 'z0');
    local.forOwner('test').clear();
    expect(local.isEmpty()).toBe(true);
  });
});

describe('LocalScene: orthogonality (cross-mechanic combinations)', () => {
  it('hidden trumps reparent: hidden id is invisible even if reparented', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(real);
    const local = new LocalScene(graph);
    const ghost = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    local.forOwner('test').addGhost(ghost, null);
    local.forOwner('test').reparent(real.id, ghost.id);
    local.forOwner('test').setHidden(real.id, true);
    expect(local.getEffectiveNode(real.id)).toBeUndefined();
    expect(local.getEffectiveChildEntries(ghost.id).map((e) => e.id)).toEqual(
      [],
    );
  });

  it('override stacks on reparented real (both apply)', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(real);
    const local = new LocalScene(graph);
    const ghost = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    local.forOwner('test').addGhost(ghost, null);
    local.forOwner('test').reparent(real.id, ghost.id);
    local.forOwner('test').overrideNode(real.id, {
      transform: { x: 50, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const effective = local.getEffectiveNode(real.id);
    expect(effective?.components.transform?.x).toBe(50);
    expect(local.getEffectiveParentId(real.id)).toBe(ghost.id);
  });

  it('releaseOverride removes only the matching owner layer and restores the previous same-node preview', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      appearance: { opacity: 1 },
    });
    graph.addNode(real);
    const local = new LocalScene(graph);
    const firstOwner = Symbol('first-preview');
    const secondOwner = Symbol('second-preview');

    local
      .forOwner(firstOwner)
      .overrideNode(real.id, { appearance: { opacity: 0.3 } });
    local
      .forOwner(secondOwner)
      .overrideNode(real.id, { appearance: { opacity: 0.6 } });
    expect(local.getEffectiveNode(real.id)!.components.appearance.opacity).toBe(
      0.6,
    );

    local.forOwner(secondOwner).releaseOverride(real.id);

    expect(local.isOverridden(real.id)).toBe(true);
    expect(local.getEffectiveNode(real.id)!.components.appearance.opacity).toBe(
      0.3,
    );
  });

  it('one owner can release its layer without deleting another same-node preview', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      appearance: { opacity: 1 },
    });
    graph.addNode(real);
    const local = new LocalScene(graph);
    const gestureOwner = Symbol('gesture');

    local
      .forOwner(gestureOwner)
      .overrideNode(real.id, { appearance: { opacity: 0.4 } });
    local.forOwner('test').overrideNode(real.id, {
      cornerRadius: { cornerRadius: uniformValue(12) },
    });
    local.forOwner('test').releaseOverride(real.id);

    expect(local.isOverridden(real.id)).toBe(true);
    expect(local.getEffectiveNode(real.id)!.components.appearance.opacity).toBe(
      0.4,
    );
    expect(
      local.getEffectiveNode(real.id)!.components.cornerRadius?.cornerRadius,
    ).toEqual(uniformValue(0));
  });

  it('removeNode on a real id releases all overlay state keyed on it', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(real);
    const local = new LocalScene(graph);
    const ghost = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    local.forOwner('test').addGhost(ghost, null);
    local.forOwner('test').reparent(real.id, ghost.id);
    local.forOwner('test').overrideNode(real.id, {
      appearance: {
        opacity: 0.5,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
    });
    local.forOwner('test').setHidden(real.id, true);
    local.forOwner('test').reorder(real.id, 'z0');
    local.forOwner('test').remove(real.id);
    expect(local.isReparented(real.id)).toBe(false);
    expect(local.isOverridden(real.id)).toBe(false);
    expect(local.isHidden(real.id)).toBe(false);
    expect(local.isReordered(real.id)).toBe(false);
  });
});

describe('LocalScene: rebind (page switch)', () => {
  it('publishes the new scene once and discards both ghost and real-keyed previews', () => {
    const sceneA = createStandaloneSceneGraph();
    const sceneB = createStandaloneSceneGraph();
    const oldNode = createTestNode('rect');
    const newNode = createTestNode('rect');
    sceneA.addNode(oldNode);
    sceneB.addNode(newNode);

    const local = new LocalScene(sceneA);
    expect(
      local.getEffectiveChildEntries(null).map((entry) => entry.id),
    ).toEqual([oldNode.id]);
    const previousOwner = local.forOwner('previous-scene');
    const ghost = createTestNode('frame');
    previousOwner.addGhost(ghost, null);
    previousOwner.setHidden(oldNode.id, true);
    expect(
      local.getEffectiveChildEntries(null).map((entry) => entry.id),
    ).toEqual([ghost.id]);
    const published = vi.fn(() =>
      local.getEffectiveChildEntries(null).map((entry) => entry.id),
    );
    local.subscribe(published);

    local.rebind(sceneB);

    expect(published).toHaveBeenCalledOnce();
    expect(published).toHaveReturnedWith([newNode.id]);
    expect(local.isEmpty()).toBe(true);
    expect(local.getEffectiveNode(newNode.id)?.id).toBe(newNode.id);
    expect(local.getEffectiveNode(oldNode.id)).toBeUndefined();
    expect(local.getEffectiveNode(ghost.id)).toBeUndefined();
    expect(() => previousOwner.addGhost(ghost, null)).toThrow(/released/i);
    expect(sceneA.getNode(oldNode.id)).toBeDefined();
  });

  it('only publishes when a cold scene actually changes', () => {
    const sceneA = createStandaloneSceneGraph();
    const sceneB = createStandaloneSceneGraph();
    const local = new LocalScene(sceneA);
    const fires = vi.fn();
    local.subscribe(fires);

    local.rebind(sceneA);
    expect(fires).not.toHaveBeenCalled();
    local.rebind(sceneB);
    expect(fires).toHaveBeenCalledOnce();
  });
});

describe('LocalScene: subscription lifecycle during notification', () => {
  it.each(['override', 'clear', 'canonical-remove', 'rebind'] as const)(
    '%s does not deliver an in-flight change to a replacement subscription',
    (change) => {
      const graph = createStandaloneSceneGraph();
      const node = createTestNode('text');
      graph.addNode(node);
      const scene = new LocalScene(graph);
      const owner = scene.forOwner('preview');
      owner.overrideNode(node.id, { transform: { width: 200 } });
      let calls = 0;
      let unsubscribe = () => {};
      const subscribe = () => {
        unsubscribe = scene.subscribe(() => {
          calls++;
          unsubscribe();
          // Bound the reproducer itself so broken dispatch cannot hang the runner.
          if (calls < 3) subscribe();
        });
      };
      subscribe();
      switch (change) {
        case 'override':
          owner.overrideNode(node.id, { transform: { width: 300 } });
          break;
        case 'clear':
          owner.clear();
          break;
        case 'canonical-remove':
          scene.handleRealNodeRemoved(node.id);
          break;
        case 'rebind':
          scene.rebind(createStandaloneSceneGraph());
          break;
      }
      expect(calls).toBe(1);
      scene.forOwner('next-change').addGhost(createTestNode('rect'), null);
      expect(calls).toBe(2);
      unsubscribe();
    },
  );
});

it('distinguishes authored previews from settled derived layout when checking emptiness', () => {
  const graph = createStandaloneSceneGraph();
  const node = createNode('frame');
  graph.addNode(node);
  const local = new LocalScene(graph);
  const layout = local.forOwner('layout', { role: 'derived-background' });
  const drag = local.forOwner('drag');
  try {
    layout.overrideNode(node.id, {
      transform: { ...node.components.transform, width: 200 },
    });
    expect(local.isEmpty()).toBe(false);
    expect(local.isEmpty(undefined, { normalOnly: true })).toBe(true);
    drag.overrideNode(node.id, {
      transform: { ...node.components.transform, x: 20 },
    });
    expect(local.isEmpty(undefined, { normalOnly: true })).toBe(false);
    expect(local.isEmpty('drag', { normalOnly: true })).toBe(true);
  } finally {
    drag.clear();
    layout.clear();
    graph.destroy();
  }
});

it('reads only the requested preview parent and preserves tied sibling order across moves', () => {
  const local = new LocalScene(createStandaloneSceneGraph());
  const owner = local.forOwner('duplicate-preview');
  const first = createTestNode('frame');
  const second = createTestNode('frame');
  owner.addGhost(first, null);
  owner.addGhost(second, null);
  let unrelatedReads = 0;
  const unrelated = Object.defineProperty(createTestNode('rect'), 'parentId', {
    get() {
      unrelatedReads++;
      return first.id;
    },
  });
  owner.addGhost(unrelated, first.id);
  const earlier = createTestNode('rect');
  const later = createTestNode('rect');
  owner.addGhost(earlier, first.id);
  owner.addGhost(later, second.id);
  owner.reparent(earlier.id, second.id);
  unrelatedReads = 0;
  expect(local.getEffectiveChildEntries(second.id).map(({ id }) => id)).toEqual(
    [earlier.id, later.id],
  );
  expect(unrelatedReads).toBe(0);
});

it('reindexes an updated ghost when its producer reuses the authored node', () => {
  const graph = createStandaloneSceneGraph();
  const local = new LocalScene(graph);
  const owner = local.forOwner('shape-preview');
  const first = createTestNode('frame');
  const second = createTestNode('frame');
  const child = createTestNode('rect');
  owner.addGhost(first, null);
  owner.addGhost(second, null);
  child.parentId = first.id;
  owner.addGhost(child, first.id);
  child.parentId = second.id;
  owner.addGhost(child, second.id);
  expect(local.getEffectiveChildIds(first.id)).toEqual([]);
  expect(local.getEffectiveChildIds(second.id)).toEqual([child.id]);
  owner.remove(first.id);
  expect(local.getEffectiveNode(child.id)).toBe(child);
  owner.remove(second.id);
  expect(local.getEffectiveNode(child.id)).toBeUndefined();
  graph.destroy();
});

it('says that its revision has not counted what an open batch wrote', () => {
  const graph = createStandaloneSceneGraph();
  const node = createTestNode('rect');
  graph.addNode(node);
  const local = new LocalScene(graph);
  const owner = local.forOwner('preview');
  const x = () => local.getEffectiveNode(node.id)?.components.transform.x;
  const before = { revision: local.getRevision(), x: x() };
  expect(local.readsMatchRevision()).toBe(true);
  owner.batch(() => {
    owner.overrideNode(node.id, { transform: { x: 72 } });
    // The write is read, though no revision tells it apart yet.
    expect(x()).not.toBe(before.x);
    expect(local.getRevision()).toBe(before.revision);
    expect(local.readsMatchRevision()).toBe(false);
  });
  expect(local.readsMatchRevision()).toBe(true);
  expect(local.getRevision()).not.toBe(before.revision);
  graph.destroy();
});
