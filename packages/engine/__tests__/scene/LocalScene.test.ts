import { uniformValue } from '@repo/shared';
import { describe, it, expect, vi } from 'vitest';
import { LocalScene } from '../../src/scene/LocalScene';

import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { createNode } from '../../src/nodes/factory';

describe('LocalScene — construction', () => {
  it('constructs with a SceneGraphLike reference and starts empty', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    expect(local.isEmpty()).toBe(true);
    expect(local.size()).toEqual({
      ghosts: 0,
      reparents: 0,
      overrides: 0,
      hidden: 0,
      reorders: 0,
    });
  });
});

describe('LocalScene — mechanic #1 (ghost CRUD)', () => {
  it('addNode inserts a ghost retrievable via getNode', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const ghost = createTestNode('rect');
    local.forOwner('test').addGhost(ghost, null);
    expect(local.getNode(ghost.id)).toBe(ghost);
    expect(local.hasGhost(ghost.id)).toBe(true);
    expect(local.size().ghosts).toBe(1);
  });

  it('addNode records a fractional index for the ghost', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const ghost = createTestNode('rect');
    local.forOwner('test').addGhost(ghost, null, 'a0');
    expect(local.hasGhost(ghost.id)).toBe(true);
  });

  it('addNode with same id replaces the previous ghost (last-write-wins)', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const ghost1 = createNode('rect', {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    });
    const ghost2 = {
      ...ghost1,
      components: {
        ...ghost1.components,
        transform: { x: 100, y: 0, width: 10, height: 10, rotation: 0 },
      },
    };
    local.forOwner('test').addGhost(ghost1, null);
    local.forOwner('test').addGhost(ghost2, null);
    expect(local.getNode(ghost1.id)).toBe(ghost2);
    expect(local.size().ghosts).toBe(1);
  });

  it('removeNode of a ghost deletes it', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const ghost = createTestNode('rect');
    local.forOwner('test').addGhost(ghost, null);
    local.forOwner('test').remove(ghost.id);
    expect(local.getNode(ghost.id)).toBeUndefined();
    expect(local.hasGhost(ghost.id)).toBe(false);
    expect(local.size().ghosts).toBe(0);
  });

  it('removeNode of an unknown id is a no-op (no throw)', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    expect(() => local.forOwner('test').remove('does-not-exist')).not.toThrow();
  });

  it('removeNode of a ghost cascades to descendant ghosts', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const parent = createTestNode('frame');
    const childA = createTestNode('rect');
    const childB = createTestNode('rect');
    local.forOwner('test').addGhost(parent, null);
    local.forOwner('test').addGhost(childA, parent.id);
    local.forOwner('test').addGhost(childB, parent.id);
    local.forOwner('test').remove(parent.id);
    expect(local.getNode(parent.id)).toBeUndefined();
    expect(local.getNode(childA.id)).toBeUndefined();
    expect(local.getNode(childB.id)).toBeUndefined();
    expect(local.size().ghosts).toBe(0);
  });

  it('hasGhost returns false for real ids', () => {
    const graph = createStandaloneSceneGraph();
    const real = createTestNode('rect');
    graph.addNode(real);
    const local = new LocalScene(graph);
    expect(local.hasGhost(real.id)).toBe(false);
  });

  it('ghostIds() iterates inserted ghosts in insertion order', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const a = createTestNode('rect');
    const b = createTestNode('rect');
    const c = createTestNode('rect');
    local.forOwner('test').addGhost(a, null);
    local.forOwner('test').addGhost(b, null);
    local.forOwner('test').addGhost(c, null);
    expect([...local.ghostIds()]).toEqual([a.id, b.id, c.id]);
  });
});

describe('LocalScene — mechanic #2 (reparent)', () => {
  it('reparent claims a real id under a known ghost parent', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(real);
    const local = new LocalScene(graph);
    const ghost = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    local.forOwner('test').addGhost(ghost, null);
    local.forOwner('test').reparent(real.id, ghost.id);
    expect(local.isReparented(real.id)).toBe(true);
    expect(local.size().reparents).toBe(1);
  });

  it('reparent claims a real id under a REAL committed parent (drag-into-frame preview)', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(frame);
    const real = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(real); // rooted, sibling of the frame
    const local = new LocalScene(graph);

    // Preview moving the real rect INTO the real frame — no graph mutation.
    local.forOwner('test').reparent(real.id, frame.id);

    expect(local.isReparented(real.id)).toBe(true);
    expect(local.getEffectiveParentId(real.id)).toBe(frame.id);
    // Committed graph is untouched.
    expect(graph.getNode(real.id)!.parentId).toBeNull();
    // Merged child view places the real under the real frame.
    expect(local.getEffectiveChildEntries(frame.id).map((e) => e.id)).toContain(real.id);
    // And it no longer appears at the root.
    expect(local.getEffectiveChildEntries(null).map((e) => e.id)).not.toContain(real.id);
  });

  it('reparent to null claims a real id at the document ROOT (drag-out-of-frame preview)', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(frame);
    const child = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(child, frame.id); // committed under the frame
    const local = new LocalScene(graph);

    // Preview the child moving OUT to root.
    local.forOwner('test').reparent(child.id, null);

    expect(local.isReparented(child.id)).toBe(true);
    expect(local.getEffectiveParentId(child.id)).toBeNull();
    // Committed graph untouched.
    expect(graph.getNode(child.id)!.parentId).toBe(frame.id);
    // Merged view: child now at root, gone from the frame.
    expect(local.getEffectiveChildEntries(null).map((e) => e.id)).toContain(child.id);
    expect(local.getEffectiveChildEntries(frame.id).map((e) => e.id)).not.toContain(child.id);
  });

  it('reparent under an id unknown to BOTH overlay and committed scene throws', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(real);
    const local = new LocalScene(graph);
    expect(() => local.forOwner('test').reparent(real.id, 'not-a-ghost')).toThrow();
  });

  it('reparent of an unknown real id is a no-op', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const ghost = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    local.forOwner('test').addGhost(ghost, null);
    local.forOwner('test').reparent('not-a-real', ghost.id);
    expect(local.size().reparents).toBe(0);
  });

  it('double reparent of same real id is last-write-wins', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(real);
    const local = new LocalScene(graph);
    const ghostA = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const ghostB = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    local.forOwner('test').addGhost(ghostA, null);
    local.forOwner('test').addGhost(ghostB, null);
    local.forOwner('test').reparent(real.id, ghostA.id);
    local.forOwner('test').reparent(real.id, ghostB.id);
    expect(local.size().reparents).toBe(1);
  });

  it('releaseReparent removes the claim', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(real);
    const local = new LocalScene(graph);
    const ghost = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    local.forOwner('test').addGhost(ghost, null);
    local.forOwner('test').reparent(real.id, ghost.id);
    local.forOwner('test').releaseReparent(real.id);
    expect(local.isReparented(real.id)).toBe(false);
    expect(local.size().reparents).toBe(0);
  });

  it('removing a ghost releases reparents that targeted it', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(real);
    const local = new LocalScene(graph);
    const ghost = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    local.forOwner('test').addGhost(ghost, null);
    local.forOwner('test').reparent(real.id, ghost.id);
    local.forOwner('test').remove(ghost.id);
    expect(local.isReparented(real.id)).toBe(false);
  });

  it('removing a ghost releases reparent indices too, leaving isEmpty true', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(real);
    const local = new LocalScene(graph);
    const ghost = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    local.forOwner('test').addGhost(ghost, null);
    local.forOwner('test').reparent(real.id, ghost.id, 'a0');
    local.forOwner('test').remove(ghost.id);
    expect(local.isEmpty()).toBe(true);
  });

  it('reparentedIds() iterates in insertion order', () => {
    const graph = createStandaloneSceneGraph();
    const r1 = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const r2 = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(r1);
    graph.addNode(r2);
    const local = new LocalScene(graph);
    const ghost = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    local.forOwner('test').addGhost(ghost, null);
    local.forOwner('test').reparent(r1.id, ghost.id);
    local.forOwner('test').reparent(r2.id, ghost.id);
    expect([...local.reparentedIds()]).toEqual([r1.id, r2.id]);
  });
});

describe('LocalScene — mechanic #3 (override)', () => {
  it('override records a partial component patch for a real id', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    });
    graph.addNode(real);
    const local = new LocalScene(graph);
    local.forOwner('test').overrideNode(real.id, {
      transform: { x: 100, y: 0, width: 10, height: 10, rotation: 0 },
    });
    expect(local.isOverridden(real.id)).toBe(true);
    expect(local.size().overrides).toBe(1);
  });

  it('override on an unknown real id is a silent no-op', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    local.forOwner('test').overrideNode('does-not-exist', {
      transform: { x: 100, y: 0, width: 10, height: 10, rotation: 0 },
    });
    expect(local.size().overrides).toBe(0);
  });

  it('double override deep-merges component patches', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(real);
    const local = new LocalScene(graph);
    local.forOwner('test').overrideNode(real.id, {
      transform: { x: 100, y: 0, width: 10, height: 10, rotation: 0 },
    });
    local.forOwner('test').overrideNode(real.id, {
      appearance: {
        opacity: 0.5,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
    });
    expect(local.size().overrides).toBe(1);
  });

  it('releaseOverride removes the patch', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(real);
    const local = new LocalScene(graph);
    local.forOwner('test').overrideNode(real.id, {
      transform: { x: 100, y: 0, width: 10, height: 10, rotation: 0 },
    });
    local.forOwner('test').releaseOverride(real.id);
    expect(local.isOverridden(real.id)).toBe(false);
    expect(local.size().overrides).toBe(0);
  });

  it('overriddenIds() iterates in insertion order', () => {
    const graph = createStandaloneSceneGraph();
    const r1 = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const r2 = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(r1);
    graph.addNode(r2);
    const local = new LocalScene(graph);
    local.forOwner('test').overrideNode(r1.id, {
      appearance: {
        opacity: 0.5,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
    });
    local.forOwner('test').overrideNode(r2.id, {
      appearance: {
        opacity: 0.5,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
    });
    expect([...local.overriddenIds()]).toEqual([r1.id, r2.id]);
  });
});

describe('LocalScene — mechanic #4 (hide)', () => {
  it('hide marks a real id as hidden', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(real);
    const local = new LocalScene(graph);
    local.forOwner('test').setHidden(real.id, true);
    expect(local.isHidden(real.id)).toBe(true);
    expect(local.size().hidden).toBe(1);
  });

  it('hide of unknown real id is silent no-op', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    local.forOwner('test').setHidden('not-real', true);
    expect(local.size().hidden).toBe(0);
  });

  it('hide is idempotent on already-hidden id', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(real);
    const local = new LocalScene(graph);
    local.forOwner('test').setHidden(real.id, true);
    local.forOwner('test').setHidden(real.id, true);
    expect(local.size().hidden).toBe(1);
  });

  it('hide on a ghost id is silent no-op', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const ghost = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    local.forOwner('test').addGhost(ghost, null);
    local.forOwner('test').setHidden(ghost.id, true);
    expect(local.size().hidden).toBe(0);
  });

  it('unhide restores rendering', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(real);
    const local = new LocalScene(graph);
    local.forOwner('test').setHidden(real.id, true);
    local.forOwner('test').setHidden(real.id, false);
    expect(local.isHidden(real.id)).toBe(false);
    expect(local.size().hidden).toBe(0);
  });

  it('hiddenIds() iterates in insertion order', () => {
    const graph = createStandaloneSceneGraph();
    const r1 = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const r2 = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(r1);
    graph.addNode(r2);
    const local = new LocalScene(graph);
    local.forOwner('test').setHidden(r1.id, true);
    local.forOwner('test').setHidden(r2.id, true);
    expect([...local.hiddenIds()]).toEqual([r1.id, r2.id]);
  });
});

describe('LocalScene — mechanic #5 (reorder)', () => {
  it('reorder records a visual index override for a real id', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(real);
    const local = new LocalScene(graph);
    local.forOwner('test').reorder(real.id, 'z9');
    expect(local.isReordered(real.id)).toBe(true);
    expect(local.size().reorders).toBe(1);
  });

  it('reorder of unknown real id is silent no-op', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    local.forOwner('test').reorder('not-real', 'z0');
    expect(local.size().reorders).toBe(0);
  });

  it('releaseReorder removes the override', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(real);
    const local = new LocalScene(graph);
    local.forOwner('test').reorder(real.id, 'z0');
    local.forOwner('test').releaseReorder(real.id);
    expect(local.isReordered(real.id)).toBe(false);
    expect(local.size().reorders).toBe(0);
  });

  it('isReordered is false when a real id has only a reparent index (not standalone reorder)', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(real);
    const local = new LocalScene(graph);
    const ghost = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    local.forOwner('test').addGhost(ghost, null);
    local.forOwner('test').reparent(real.id, ghost.id, 'a0');
    expect(local.isReordered(real.id)).toBe(false);
  });

  it('reorderedIds() iterates in insertion order', () => {
    const graph = createStandaloneSceneGraph();
    const r1 = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const r2 = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(r1);
    graph.addNode(r2);
    const local = new LocalScene(graph);
    local.forOwner('test').reorder(r1.id, 'z0');
    local.forOwner('test').reorder(r2.id, 'z1');
    expect([...local.reorderedIds()]).toEqual([r1.id, r2.id]);
  });
});

describe('LocalScene — queries (effective view)', () => {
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

  it('getEffectiveNode returns ghost verbatim for ghost id', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const ghost = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    local.forOwner('test').addGhost(ghost, null);
    expect(local.getEffectiveNode(ghost.id)).toEqual({
      ...ghost,
      parentId: null,
    });
  });

  it('getEffectiveNode returns real verbatim when no override', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(real);
    const local = new LocalScene(graph);
    expect(local.getEffectiveNode(real.id)?.id).toBe(real.id);
  });

  it('getEffectiveNode deep-merges override on top of real components', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(real);
    const local = new LocalScene(graph);
    local.forOwner('test').overrideNode(real.id, {
      transform: { x: 50, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const effective = local.getEffectiveNode(real.id);
    expect(effective?.components.transform?.x).toBe(50);
    expect(effective?.components.transform?.width).toBe(100);
  });

  it('getEffectiveNode returns undefined for hidden real', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(real);
    const local = new LocalScene(graph);
    local.forOwner('test').setHidden(real.id, true);
    expect(local.getEffectiveNode(real.id)).toBeUndefined();
  });

  it('getEffectiveParentId returns reparent target when claimed', () => {
    const graph = createStandaloneSceneGraph();
    const parent = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const real = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(parent);
    graph.addNode(real, parent.id);
    const local = new LocalScene(graph);
    const ghost = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    local.forOwner('test').addGhost(ghost, null);
    local.forOwner('test').reparent(real.id, ghost.id);
    expect(local.getEffectiveParentId(real.id)).toBe(ghost.id);
  });

  it('getEffectiveParentId returns SceneGraph parent when not claimed', () => {
    const graph = createStandaloneSceneGraph();
    const parent = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const real = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(parent);
    graph.addNode(real, parent.id);
    const local = new LocalScene(graph);
    expect(local.getEffectiveParentId(real.id)).toBe(parent.id);
  });

  it('getEffectiveParentId returns ghost.parentId for ghost ids', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const ghost = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    local.forOwner('test').addGhost(ghost, null);
    expect(local.getEffectiveParentId(ghost.id)).toBeNull();
  });

  it('getEffectiveChildEntries merges real and ghost children, sorted by index', () => {
    const graph = createStandaloneSceneGraph();
    const parent = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const realA = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const realB = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(parent);
    graph.addNode(realA, parent.id);
    graph.addNode(realB, parent.id);
    const local = new LocalScene(graph);
    const realEntries = graph.getChildEntries(parent.id);
    const ghostBetween = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const ghostIdx = midIndex(realEntries[0]!.index, realEntries[1]!.index);
    local.forOwner('test').addGhost(ghostBetween, parent.id, ghostIdx);

    const merged = local.getEffectiveChildEntries(parent.id);
    expect(merged.map((e) => e.id)).toEqual([realA.id, ghostBetween.id, realB.id]);
  });

  it('getEffectiveChildEntries excludes hidden reals', () => {
    const graph = createStandaloneSceneGraph();
    const parent = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const realA = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const realB = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(parent);
    graph.addNode(realA, parent.id);
    graph.addNode(realB, parent.id);
    const local = new LocalScene(graph);
    local.forOwner('test').setHidden(realA.id, true);
    const merged = local.getEffectiveChildEntries(parent.id);
    expect(merged.map((e) => e.id)).toEqual([realB.id]);
  });

  it('getEffectiveChildEntries excludes reals reparented elsewhere', () => {
    const graph = createStandaloneSceneGraph();
    const oldParent = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const real = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(oldParent);
    graph.addNode(real, oldParent.id);
    const local = new LocalScene(graph);
    const ghostParent = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    local.forOwner('test').addGhost(ghostParent, null);
    local.forOwner('test').reparent(real.id, ghostParent.id, 'a0');
    expect(local.getEffectiveChildEntries(oldParent.id).map((e) => e.id)).toEqual([]);
    expect(local.getEffectiveChildEntries(ghostParent.id).map((e) => e.id)).toEqual([real.id]);
  });

  it('getEffectiveChildEntries uses reorder-index for non-reparented reals', () => {
    const graph = createStandaloneSceneGraph();
    const parent = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const a = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const b = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const c = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(parent);
    graph.addNode(a, parent.id);
    graph.addNode(b, parent.id);
    graph.addNode(c, parent.id);
    const local = new LocalScene(graph);
    const realEntries = graph.getChildEntries(parent.id);
    local.forOwner('test').reorder(a.id, afterIndex(realEntries[2]!.index));
    const merged = local.getEffectiveChildEntries(parent.id);
    expect(merged.map((e) => e.id)).toEqual([b.id, c.id, a.id]);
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
    expect(local.getEffectiveChildIds(parent.id)).toBe(graph.getChildIds(parent.id));
    owner.setHidden(first.id, true);
    expect(local.getEffectiveChildIds(parent.id)).toEqual([second.id]);
    owner.clear();
    expect(local.getEffectiveChildIds(parent.id)).toBe(graph.getChildIds(parent.id));
  });
});

function midIndex(a: string, _b: string): string {
  return a + 'm';
}
function afterIndex(a: string): string {
  return a + 'z';
}

describe('LocalScene — lifecycle', () => {
  it('clearAll releases every owner and invalidates their handles', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const ownerA = local.forOwner('a');
    const ownerB = local.forOwner('b');
    const ghostA = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const ghostB = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    ownerA.addGhost(ghostA, null);
    ownerB.addGhost(ghostB, null);

    local.clearAll();

    expect(local.isEmpty()).toBe(true);
    expect(local.getNode(ghostA.id)).toBeUndefined();
    expect(local.getNode(ghostB.id)).toBeUndefined();
    expect(() => ownerA.addGhost(createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } }), null)).toThrow(
      /released/i,
    );
  });

  it('clear() empties all 5 internal collections', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(real);
    const local = new LocalScene(graph);
    const ghost = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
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

  it('clear() on empty does not fire subscribers', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    let fires = 0;
    local.subscribe(() => {
      fires++;
    });
    local.forOwner('test').clear();
    expect(fires).toBe(0);
  });

  it('subscribe fires on each mutation; returned fn unsubscribes', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    let fires = 0;
    const off = local.subscribe(() => {
      fires++;
    });
    local.forOwner('test').addGhost(createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } }), null);
    expect(fires).toBe(1);
    local.forOwner('test').addGhost(createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } }), null);
    expect(fires).toBe(2);
    off();
    local.forOwner('test').addGhost(createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } }), null);
    expect(fires).toBe(2);
  });

  it('handleRealNodeRemoved releases all overlay state for that id', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(real);
    const local = new LocalScene(graph);
    const ghost = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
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
    local.handleRealNodeRemoved(real.id);
    expect(local.isReparented(real.id)).toBe(false);
    expect(local.isOverridden(real.id)).toBe(false);
    expect(local.isHidden(real.id)).toBe(false);
    expect(local.isReordered(real.id)).toBe(false);
  });

  it('handleRealNodeRemoved cascade-deletes ghosts parented under removed id', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(real);
    const local = new LocalScene(graph);
    const ghost = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    local.forOwner('test').addGhost(ghost, real.id);
    local.handleRealNodeRemoved(real.id);
    expect(local.getNode(ghost.id)).toBeUndefined();
  });

  it('handleRealNodeRemoved fires exactly one subscriber notification regardless of cascade size', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(real);
    const local = new LocalScene(graph);
    for (let i = 0; i < 10; i++) {
      const g = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
      local.forOwner('test').addGhost(g, real.id);
    }
    local.forOwner('test').overrideNode(real.id, {
      appearance: {
        opacity: 0.5,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
    });
    let fires = 0;
    local.subscribe(() => {
      fires++;
    });
    local.handleRealNodeRemoved(real.id);
    expect(fires).toBe(1);
  });
});

describe('LocalScene — orthogonality (cross-mechanic combinations)', () => {
  it('hidden trumps reparent — hidden id is invisible even if reparented', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(real);
    const local = new LocalScene(graph);
    const ghost = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    local.forOwner('test').addGhost(ghost, null);
    local.forOwner('test').reparent(real.id, ghost.id);
    local.forOwner('test').setHidden(real.id, true);
    expect(local.getEffectiveNode(real.id)).toBeUndefined();
    expect(local.getEffectiveChildEntries(ghost.id).map((e) => e.id)).toEqual([]);
  });

  it('reparent wins over standalone reorder', () => {
    const graph = createStandaloneSceneGraph();
    const oldParent = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const real = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(oldParent);
    graph.addNode(real, oldParent.id);
    const local = new LocalScene(graph);
    const newParent = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    local.forOwner('test').addGhost(newParent, null);
    local.forOwner('test').reorder(real.id, 'z9');
    local.forOwner('test').reparent(real.id, newParent.id, 'a0');
    expect(local.getEffectiveParentId(real.id)).toBe(newParent.id);
    expect(local.getEffectiveChildEntries(newParent.id).map((e) => e.id)).toEqual([real.id]);
    expect(local.getEffectiveChildEntries(oldParent.id).map((e) => e.id)).toEqual([]);
  });

  it('override stacks on reparented real (both apply)', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(real);
    const local = new LocalScene(graph);
    const ghost = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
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
    const real = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, appearance: { opacity: 1 } });
    graph.addNode(real);
    const local = new LocalScene(graph);
    const firstOwner = Symbol('first-preview');
    const secondOwner = Symbol('second-preview');

    local.forOwner(firstOwner).overrideNode(real.id, { appearance: { opacity: 0.3 } });
    local.forOwner(secondOwner).overrideNode(real.id, { appearance: { opacity: 0.6 } });
    expect(local.getEffectiveNode(real.id)!.components.appearance.opacity).toBe(0.6);

    local.forOwner(secondOwner).releaseOverride(real.id);

    expect(local.isOverridden(real.id)).toBe(true);
    expect(local.getEffectiveNode(real.id)!.components.appearance.opacity).toBe(0.3);
  });

  it('one owner can release its layer without deleting another same-node preview', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, appearance: { opacity: 1 } });
    graph.addNode(real);
    const local = new LocalScene(graph);
    const gestureOwner = Symbol('gesture');

    local.forOwner(gestureOwner).overrideNode(real.id, { appearance: { opacity: 0.4 } });
    local.forOwner('test').overrideNode(real.id, { cornerRadius: { cornerRadius: uniformValue(12) } });
    local.forOwner('test').releaseOverride(real.id);

    expect(local.isOverridden(real.id)).toBe(true);
    expect(local.getEffectiveNode(real.id)!.components.appearance.opacity).toBe(0.4);
    expect(local.getEffectiveNode(real.id)!.components.cornerRadius?.cornerRadius).toEqual(uniformValue(0));
  });

  it('removeNode on a real id releases all overlay state keyed on it', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(real);
    const local = new LocalScene(graph);
    const ghost = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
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

  it('removeNode of ghost with descendants fires exactly one subscriber notification', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const parent = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    local.forOwner('test').addGhost(parent, null);
    for (let i = 0; i < 5; i++) {
      const child = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
      local.forOwner('test').addGhost(child, parent.id);
    }
    let fires = 0;
    local.subscribe(() => {
      fires++;
    });
    local.forOwner('test').remove(parent.id);
    expect(fires).toBe(1);
    expect(local.isEmpty()).toBe(true);
  });
});

describe('LocalScene — rebind (page switch)', () => {
  it('resolves the effective view against the new scene after rebind', () => {
    const sceneA = createStandaloneSceneGraph();
    const sceneB = createStandaloneSceneGraph();
    const a = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const b = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    sceneA.addNode(a);
    sceneB.addNode(b);

    const local = new LocalScene(sceneA);
    expect(local.getEffectiveChildEntries(null).map((e) => e.id)).toEqual([a.id]);

    local.rebind(sceneB);
    expect(local.getEffectiveChildEntries(null).map((e) => e.id)).toEqual([b.id]);
    expect(local.getEffectiveNode(b.id)?.id).toBe(b.id);
    expect(local.getEffectiveNode(a.id)).toBeUndefined();
  });

  it('drops every owner projection keyed on the previous scene', () => {
    const sceneA = createStandaloneSceneGraph();
    const sceneB = createStandaloneSceneGraph();
    const a = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    sceneA.addNode(a);

    const local = new LocalScene(sceneA);
    local.forOwner('test').addGhost(createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } }), null); // ghost
    local.forOwner('test').setHidden(a.id, true); // real-keyed hide
    expect(local.isEmpty()).toBe(false);

    local.rebind(sceneB);
    expect(local.isEmpty()).toBe(true);
  });

  it('rebind to the same scene is a no-op (no subscriber notification)', () => {
    const sceneA = createStandaloneSceneGraph();
    const local = new LocalScene(sceneA);
    let fires = 0;
    local.subscribe(() => {
      fires++;
    });
    local.rebind(sceneA);
    expect(fires).toBe(0);
  });

  it('rebind notifies subscribers so the renderer re-pulls', () => {
    const sceneA = createStandaloneSceneGraph();
    const sceneB = createStandaloneSceneGraph();
    const local = new LocalScene(sceneA);
    let fires = 0;
    local.subscribe(() => {
      fires++;
    });
    local.rebind(sceneB);
    expect(fires).toBe(1);
  });
});

describe('LocalScene — subscription lifecycle during notification', () => {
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
    layout.overrideNode(node.id, { transform: { ...node.components.transform, width: 200 } });
    expect(local.isEmpty()).toBe(false);
    expect(local.isEmpty(undefined, { normalOnly: true })).toBe(true);
    drag.overrideNode(node.id, { transform: { ...node.components.transform, x: 20 } });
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
    get() { unrelatedReads++; return first.id; },
  });
  owner.addGhost(unrelated, first.id);
  const earlier = createTestNode('rect');
  const later = createTestNode('rect');
  owner.addGhost(earlier, first.id);
  owner.addGhost(later, second.id);
  owner.reparent(earlier.id, second.id);
  unrelatedReads = 0;
  expect(local.getEffectiveChildEntries(second.id).map(({ id }) => id)).toEqual([
    earlier.id, later.id,
  ]);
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
