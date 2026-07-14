import { describe, it, expect } from 'vitest';
import { LocalScene } from '../../src/scene/LocalScene';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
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
    expect(local.isEnabled()).toBe(true);
  });
});

describe('LocalScene — mechanic #1 (ghost CRUD)', () => {
  it('addNode inserts a ghost retrievable via getNode', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const ghost = createNode('rect');
    local.addNode(ghost, null);
    expect(local.getNode(ghost.id)).toBe(ghost);
    expect(local.hasGhost(ghost.id)).toBe(true);
    expect(local.size().ghosts).toBe(1);
  });

  it('addNode records a fractional index for the ghost', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const ghost = createNode('rect');
    local.addNode(ghost, null, 'a0');
    expect(local.hasGhost(ghost.id)).toBe(true);
  });

  it('addNode with same id replaces the previous ghost (last-write-wins)', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const ghost1 = createNode('rect', { transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 } });
    const ghost2 = { ...ghost1, components: { ...ghost1.components, transform: { x: 100, y: 0, width: 10, height: 10, rotation: 0 } } };
    local.addNode(ghost1, null);
    local.addNode(ghost2, null);
    expect(local.getNode(ghost1.id)).toBe(ghost2);
    expect(local.size().ghosts).toBe(1);
  });

  it('removeNode of a ghost deletes it', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const ghost = createNode('rect');
    local.addNode(ghost, null);
    local.removeNode(ghost.id);
    expect(local.getNode(ghost.id)).toBeUndefined();
    expect(local.hasGhost(ghost.id)).toBe(false);
    expect(local.size().ghosts).toBe(0);
  });

  it('removeNode of an unknown id is a no-op (no throw)', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    expect(() => local.removeNode('does-not-exist')).not.toThrow();
  });

  it('removeNode of a ghost cascades to descendant ghosts', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const parent = createNode('frame');
    const childA = createNode('rect');
    const childB = createNode('rect');
    local.addNode(parent, null);
    local.addNode(childA, parent.id);
    local.addNode(childB, parent.id);
    local.removeNode(parent.id);
    expect(local.getNode(parent.id)).toBeUndefined();
    expect(local.getNode(childA.id)).toBeUndefined();
    expect(local.getNode(childB.id)).toBeUndefined();
    expect(local.size().ghosts).toBe(0);
  });

  it('hasGhost returns false for real ids', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect');
    graph.addNode(real);
    const local = new LocalScene(graph);
    expect(local.hasGhost(real.id)).toBe(false);
  });

  it('ghostIds() iterates inserted ghosts in insertion order', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const a = createNode('rect');
    const b = createNode('rect');
    const c = createNode('rect');
    local.addNode(a, null);
    local.addNode(b, null);
    local.addNode(c, null);
    expect([...local.ghostIds()]).toEqual([a.id, b.id, c.id]);
  });
});

describe('LocalScene — mechanic #2 (reparent)', () => {
  it('reparent claims a real id under a known ghost parent', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect');
    graph.addNode(real);
    const local = new LocalScene(graph);
    const ghost = createNode('frame');
    local.addNode(ghost, null);
    local.reparent(real.id, ghost.id);
    expect(local.isReparented(real.id)).toBe(true);
    expect(local.size().reparents).toBe(1);
  });

  it('reparent claims a real id under a REAL committed parent (drag-into-frame preview)', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame');
    graph.addNode(frame);
    const real = createNode('rect');
    graph.addNode(real); // rooted, sibling of the frame
    const local = new LocalScene(graph);

    // Preview moving the real rect INTO the real frame — no graph mutation.
    local.reparent(real.id, frame.id);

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
    const frame = createNode('frame');
    graph.addNode(frame);
    const child = createNode('rect');
    graph.addNode(child, frame.id); // committed under the frame
    const local = new LocalScene(graph);

    // Preview the child moving OUT to root.
    local.reparent(child.id, null);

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
    const real = createNode('rect');
    graph.addNode(real);
    const local = new LocalScene(graph);
    expect(() => local.reparent(real.id, 'not-a-ghost')).toThrow();
  });

  it('reparent of an unknown real id is a no-op', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const ghost = createNode('frame');
    local.addNode(ghost, null);
    local.reparent('not-a-real', ghost.id);
    expect(local.size().reparents).toBe(0);
  });

  it('double reparent of same real id is last-write-wins', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect');
    graph.addNode(real);
    const local = new LocalScene(graph);
    const ghostA = createNode('frame');
    const ghostB = createNode('frame');
    local.addNode(ghostA, null);
    local.addNode(ghostB, null);
    local.reparent(real.id, ghostA.id);
    local.reparent(real.id, ghostB.id);
    expect(local.size().reparents).toBe(1);
  });

  it('releaseReparent removes the claim', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect');
    graph.addNode(real);
    const local = new LocalScene(graph);
    const ghost = createNode('frame');
    local.addNode(ghost, null);
    local.reparent(real.id, ghost.id);
    local.releaseReparent(real.id);
    expect(local.isReparented(real.id)).toBe(false);
    expect(local.size().reparents).toBe(0);
  });

  it('removing a ghost releases reparents that targeted it', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect');
    graph.addNode(real);
    const local = new LocalScene(graph);
    const ghost = createNode('frame');
    local.addNode(ghost, null);
    local.reparent(real.id, ghost.id);
    local.removeNode(ghost.id);
    expect(local.isReparented(real.id)).toBe(false);
  });

  it('removing a ghost releases reparent indices too, leaving isEmpty true', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect');
    graph.addNode(real);
    const local = new LocalScene(graph);
    const ghost = createNode('frame');
    local.addNode(ghost, null);
    local.reparent(real.id, ghost.id, 'a0');
    local.removeNode(ghost.id);
    expect(local.isEmpty()).toBe(true);
  });

  it('reparentedIds() iterates in insertion order', () => {
    const graph = createStandaloneSceneGraph();
    const r1 = createNode('rect');
    const r2 = createNode('rect');
    graph.addNode(r1);
    graph.addNode(r2);
    const local = new LocalScene(graph);
    const ghost = createNode('frame');
    local.addNode(ghost, null);
    local.reparent(r1.id, ghost.id);
    local.reparent(r2.id, ghost.id);
    expect([...local.reparentedIds()]).toEqual([r1.id, r2.id]);
  });
});

describe('LocalScene — mechanic #3 (override)', () => {
  it('override records a partial component patch for a real id', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', { transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 } });
    graph.addNode(real);
    const local = new LocalScene(graph);
    local.override(real.id, { transform: { x: 100, y: 0, width: 10, height: 10, rotation: 0 } });
    expect(local.isOverridden(real.id)).toBe(true);
    expect(local.size().overrides).toBe(1);
  });

  it('override on an unknown real id is a silent no-op', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    local.override('does-not-exist', { transform: { x: 100, y: 0, width: 10, height: 10, rotation: 0 } });
    expect(local.size().overrides).toBe(0);
  });

  it('double override deep-merges component patches', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect');
    graph.addNode(real);
    const local = new LocalScene(graph);
    local.override(real.id, { transform: { x: 100, y: 0, width: 10, height: 10, rotation: 0 } });
    local.override(real.id, { appearance: { opacity: 0.5, visible: true, locked: false, blendMode: 'normal' } });
    expect(local.size().overrides).toBe(1);
  });

  it('releaseOverride removes the patch', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect');
    graph.addNode(real);
    const local = new LocalScene(graph);
    local.override(real.id, { transform: { x: 100, y: 0, width: 10, height: 10, rotation: 0 } });
    local.releaseOverride(real.id);
    expect(local.isOverridden(real.id)).toBe(false);
    expect(local.size().overrides).toBe(0);
  });

  it('overriddenIds() iterates in insertion order', () => {
    const graph = createStandaloneSceneGraph();
    const r1 = createNode('rect');
    const r2 = createNode('rect');
    graph.addNode(r1);
    graph.addNode(r2);
    const local = new LocalScene(graph);
    local.override(r1.id, { appearance: { opacity: 0.5, visible: true, locked: false, blendMode: 'normal' } });
    local.override(r2.id, { appearance: { opacity: 0.5, visible: true, locked: false, blendMode: 'normal' } });
    expect([...local.overriddenIds()]).toEqual([r1.id, r2.id]);
  });
});

describe('LocalScene — mechanic #4 (hide)', () => {
  it('hide marks a real id as hidden', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect');
    graph.addNode(real);
    const local = new LocalScene(graph);
    local.hide(real.id);
    expect(local.isHidden(real.id)).toBe(true);
    expect(local.size().hidden).toBe(1);
  });

  it('hide of unknown real id is silent no-op', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    local.hide('not-real');
    expect(local.size().hidden).toBe(0);
  });

  it('hide is idempotent on already-hidden id', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect');
    graph.addNode(real);
    const local = new LocalScene(graph);
    local.hide(real.id);
    local.hide(real.id);
    expect(local.size().hidden).toBe(1);
  });

  it('hide on a ghost id is silent no-op', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const ghost = createNode('rect');
    local.addNode(ghost, null);
    local.hide(ghost.id);
    expect(local.size().hidden).toBe(0);
  });

  it('unhide restores rendering', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect');
    graph.addNode(real);
    const local = new LocalScene(graph);
    local.hide(real.id);
    local.unhide(real.id);
    expect(local.isHidden(real.id)).toBe(false);
    expect(local.size().hidden).toBe(0);
  });

  it('hiddenIds() iterates in insertion order', () => {
    const graph = createStandaloneSceneGraph();
    const r1 = createNode('rect');
    const r2 = createNode('rect');
    graph.addNode(r1);
    graph.addNode(r2);
    const local = new LocalScene(graph);
    local.hide(r1.id);
    local.hide(r2.id);
    expect([...local.hiddenIds()]).toEqual([r1.id, r2.id]);
  });
});

describe('LocalScene — mechanic #5 (reorder)', () => {
  it('reorder records a visual index override for a real id', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect');
    graph.addNode(real);
    const local = new LocalScene(graph);
    local.reorder(real.id, 'z9');
    expect(local.isReordered(real.id)).toBe(true);
    expect(local.size().reorders).toBe(1);
  });

  it('reorder of unknown real id is silent no-op', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    local.reorder('not-real', 'z0');
    expect(local.size().reorders).toBe(0);
  });

  it('releaseReorder removes the override', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect');
    graph.addNode(real);
    const local = new LocalScene(graph);
    local.reorder(real.id, 'z0');
    local.releaseReorder(real.id);
    expect(local.isReordered(real.id)).toBe(false);
    expect(local.size().reorders).toBe(0);
  });

  it('isReordered is false when a real id has only a reparent index (not standalone reorder)', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect');
    graph.addNode(real);
    const local = new LocalScene(graph);
    const ghost = createNode('frame');
    local.addNode(ghost, null);
    local.reparent(real.id, ghost.id, 'a0');
    expect(local.isReordered(real.id)).toBe(false);
  });

  it('reorderedIds() iterates in insertion order', () => {
    const graph = createStandaloneSceneGraph();
    const r1 = createNode('rect');
    const r2 = createNode('rect');
    graph.addNode(r1);
    graph.addNode(r2);
    const local = new LocalScene(graph);
    local.reorder(r1.id, 'z0');
    local.reorder(r2.id, 'z1');
    expect([...local.reorderedIds()]).toEqual([r1.id, r2.id]);
  });
});

describe('LocalScene — queries (effective view)', () => {
  it('getEffectiveNode returns ghost verbatim for ghost id', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const ghost = createNode('rect');
    local.addNode(ghost, null);
    expect(local.getEffectiveNode(ghost.id)).toEqual({ ...ghost, parentId: null });
  });

  it('getEffectiveNode returns real verbatim when no override', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect');
    graph.addNode(real);
    const local = new LocalScene(graph);
    expect(local.getEffectiveNode(real.id)?.id).toBe(real.id);
  });

  it('getEffectiveNode deep-merges override on top of real components', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(real);
    const local = new LocalScene(graph);
    local.override(real.id, { transform: { x: 50, y: 0, width: 100, height: 100, rotation: 0 } });
    const effective = local.getEffectiveNode(real.id);
    expect(effective?.components.transform?.x).toBe(50);
    expect(effective?.components.transform?.width).toBe(100);
  });

  it('getEffectiveNode returns undefined for hidden real', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect');
    graph.addNode(real);
    const local = new LocalScene(graph);
    local.hide(real.id);
    expect(local.getEffectiveNode(real.id)).toBeUndefined();
  });

  it('getEffectiveParentId returns reparent target when claimed', () => {
    const graph = createStandaloneSceneGraph();
    const parent = createNode('frame');
    const real = createNode('rect');
    graph.addNode(parent);
    graph.addNode(real, parent.id);
    const local = new LocalScene(graph);
    const ghost = createNode('frame');
    local.addNode(ghost, null);
    local.reparent(real.id, ghost.id);
    expect(local.getEffectiveParentId(real.id)).toBe(ghost.id);
  });

  it('getEffectiveParentId returns SceneGraph parent when not claimed', () => {
    const graph = createStandaloneSceneGraph();
    const parent = createNode('frame');
    const real = createNode('rect');
    graph.addNode(parent);
    graph.addNode(real, parent.id);
    const local = new LocalScene(graph);
    expect(local.getEffectiveParentId(real.id)).toBe(parent.id);
  });

  it('getEffectiveParentId returns ghost.parentId for ghost ids', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const ghost = createNode('rect');
    local.addNode(ghost, null);
    expect(local.getEffectiveParentId(ghost.id)).toBeNull();
  });

  it('getEffectiveChildEntries merges real and ghost children, sorted by index', () => {
    const graph = createStandaloneSceneGraph();
    const parent = createNode('frame');
    const realA = createNode('rect');
    const realB = createNode('rect');
    graph.addNode(parent);
    graph.addNode(realA, parent.id);
    graph.addNode(realB, parent.id);
    const local = new LocalScene(graph);
    const realEntries = graph.getChildEntries(parent.id);
    const ghostBetween = createNode('rect');
    const ghostIdx = midIndex(realEntries[0]!.index, realEntries[1]!.index);
    local.addNode(ghostBetween, parent.id, ghostIdx);

    const merged = local.getEffectiveChildEntries(parent.id);
    expect(merged.map((e) => e.id)).toEqual([realA.id, ghostBetween.id, realB.id]);
  });

  it('getEffectiveChildEntries excludes hidden reals', () => {
    const graph = createStandaloneSceneGraph();
    const parent = createNode('frame');
    const realA = createNode('rect');
    const realB = createNode('rect');
    graph.addNode(parent);
    graph.addNode(realA, parent.id);
    graph.addNode(realB, parent.id);
    const local = new LocalScene(graph);
    local.hide(realA.id);
    const merged = local.getEffectiveChildEntries(parent.id);
    expect(merged.map((e) => e.id)).toEqual([realB.id]);
  });

  it('getEffectiveChildEntries excludes reals reparented elsewhere', () => {
    const graph = createStandaloneSceneGraph();
    const oldParent = createNode('frame');
    const real = createNode('rect');
    graph.addNode(oldParent);
    graph.addNode(real, oldParent.id);
    const local = new LocalScene(graph);
    const ghostParent = createNode('frame');
    local.addNode(ghostParent, null);
    local.reparent(real.id, ghostParent.id, 'a0');
    expect(local.getEffectiveChildEntries(oldParent.id).map((e) => e.id)).toEqual([]);
    expect(local.getEffectiveChildEntries(ghostParent.id).map((e) => e.id)).toEqual([real.id]);
  });

  it('getEffectiveChildEntries uses reorder-index for non-reparented reals', () => {
    const graph = createStandaloneSceneGraph();
    const parent = createNode('frame');
    const a = createNode('rect');
    const b = createNode('rect');
    const c = createNode('rect');
    graph.addNode(parent);
    graph.addNode(a, parent.id);
    graph.addNode(b, parent.id);
    graph.addNode(c, parent.id);
    const local = new LocalScene(graph);
    const realEntries = graph.getChildEntries(parent.id);
    local.reorder(a.id, afterIndex(realEntries[2]!.index));
    const merged = local.getEffectiveChildEntries(parent.id);
    expect(merged.map((e) => e.id)).toEqual([b.id, c.id, a.id]);
  });
});

function midIndex(a: string, b: string): string {
  return a + 'm';
}
function afterIndex(a: string): string {
  return a + 'z';
}

describe('LocalScene — lifecycle', () => {
  it('clear() empties all 5 internal collections', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect');
    graph.addNode(real);
    const local = new LocalScene(graph);
    const ghost = createNode('frame');
    local.addNode(ghost, null);
    local.reparent(real.id, ghost.id);
    local.override(real.id, { appearance: { opacity: 0.5, visible: true, locked: false, blendMode: 'normal' } });
    local.hide(real.id);
    local.reorder(real.id, 'z0');
    local.clear();
    expect(local.isEmpty()).toBe(true);
  });

  it('clear() on empty does not fire subscribers', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    let fires = 0;
    local.subscribe(() => { fires++; });
    local.clear();
    expect(fires).toBe(0);
  });

  it('subscribe fires on each mutation; returned fn unsubscribes', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    let fires = 0;
    const off = local.subscribe(() => { fires++; });
    local.addNode(createNode('rect'), null);
    expect(fires).toBe(1);
    local.addNode(createNode('rect'), null);
    expect(fires).toBe(2);
    off();
    local.addNode(createNode('rect'), null);
    expect(fires).toBe(2);
  });

  it('setEnabled(false) preserves all state but flips effective view to mainScene', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect');
    graph.addNode(real);
    const local = new LocalScene(graph);
    const ghost = createNode('rect');
    local.addNode(ghost, null);
    local.hide(real.id);
    local.setEnabled(false);
    expect(local.isEnabled()).toBe(false);
    expect(local.size().ghosts).toBe(1);
    expect(local.size().hidden).toBe(1);
    expect(local.getEffectiveNode(ghost.id)).toBeUndefined();
    expect(local.getEffectiveNode(real.id)?.id).toBe(real.id);
  });

  it('setEnabled(true) restores overlay', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect');
    graph.addNode(real);
    const local = new LocalScene(graph);
    local.hide(real.id);
    local.setEnabled(false);
    local.setEnabled(true);
    expect(local.getEffectiveNode(real.id)).toBeUndefined();
  });

  it('setEnabled(currentValue) is a no-op (no subscriber notification)', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    let fires = 0;
    local.subscribe(() => { fires++; });
    local.setEnabled(true);
    expect(fires).toBe(0);
  });

  it('handleRealNodeRemoved releases all overlay state for that id', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect');
    graph.addNode(real);
    const local = new LocalScene(graph);
    const ghost = createNode('frame');
    local.addNode(ghost, null);
    local.reparent(real.id, ghost.id);
    local.override(real.id, { appearance: { opacity: 0.5, visible: true, locked: false, blendMode: 'normal' } });
    local.hide(real.id);
    local.reorder(real.id, 'z0');
    local.handleRealNodeRemoved(real.id);
    expect(local.isReparented(real.id)).toBe(false);
    expect(local.isOverridden(real.id)).toBe(false);
    expect(local.isHidden(real.id)).toBe(false);
    expect(local.isReordered(real.id)).toBe(false);
  });

  it('handleRealNodeRemoved cascade-deletes ghosts parented under removed id', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('frame');
    graph.addNode(real);
    const local = new LocalScene(graph);
    const ghost = createNode('rect');
    local.addNode(ghost, real.id);
    local.handleRealNodeRemoved(real.id);
    expect(local.getNode(ghost.id)).toBeUndefined();
  });

  it('handleRealNodeRemoved fires exactly one subscriber notification regardless of cascade size', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('frame');
    graph.addNode(real);
    const local = new LocalScene(graph);
    for (let i = 0; i < 10; i++) {
      const g = createNode('rect');
      local.addNode(g, real.id);
    }
    local.override(real.id, { appearance: { opacity: 0.5, visible: true, locked: false, blendMode: 'normal' } });
    let fires = 0;
    local.subscribe(() => { fires++; });
    local.handleRealNodeRemoved(real.id);
    expect(fires).toBe(1);
  });
});

describe('LocalScene — orthogonality (cross-mechanic combinations)', () => {
  it('hidden trumps reparent — hidden id is invisible even if reparented', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect');
    graph.addNode(real);
    const local = new LocalScene(graph);
    const ghost = createNode('frame');
    local.addNode(ghost, null);
    local.reparent(real.id, ghost.id);
    local.hide(real.id);
    expect(local.getEffectiveNode(real.id)).toBeUndefined();
    expect(local.getEffectiveChildEntries(ghost.id).map((e) => e.id)).toEqual([]);
  });

  it('reparent wins over standalone reorder', () => {
    const graph = createStandaloneSceneGraph();
    const oldParent = createNode('frame');
    const real = createNode('rect');
    graph.addNode(oldParent);
    graph.addNode(real, oldParent.id);
    const local = new LocalScene(graph);
    const newParent = createNode('frame');
    local.addNode(newParent, null);
    local.reorder(real.id, 'z9');
    local.reparent(real.id, newParent.id, 'a0');
    expect(local.getEffectiveParentId(real.id)).toBe(newParent.id);
    expect(local.getEffectiveChildEntries(newParent.id).map((e) => e.id)).toEqual([real.id]);
    expect(local.getEffectiveChildEntries(oldParent.id).map((e) => e.id)).toEqual([]);
  });

  it('override stacks on reparented real (both apply)', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(real);
    const local = new LocalScene(graph);
    const ghost = createNode('frame');
    local.addNode(ghost, null);
    local.reparent(real.id, ghost.id);
    local.override(real.id, { transform: { x: 50, y: 0, width: 100, height: 100, rotation: 0 } });
    const effective = local.getEffectiveNode(real.id);
    expect(effective?.components.transform?.x).toBe(50);
    expect(local.getEffectiveParentId(real.id)).toBe(ghost.id);
  });

  it('releaseOverride removes only the matching owner layer and restores the previous same-node preview', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', { appearance: { opacity: 1 } });
    graph.addNode(real);
    const local = new LocalScene(graph);
    const firstOwner = Symbol('first-preview');
    const secondOwner = Symbol('second-preview');

    local.override(real.id, { appearance: { opacity: 0.3 } }, firstOwner);
    local.override(real.id, { appearance: { opacity: 0.6 } }, secondOwner);
    expect(local.getEffectiveNode(real.id)!.components.appearance.opacity).toBe(0.6);

    local.releaseOverride(real.id, secondOwner);

    expect(local.isOverridden(real.id)).toBe(true);
    expect(local.getEffectiveNode(real.id)!.components.appearance.opacity).toBe(0.3);
  });

  it('an unowned producer can release its layer without deleting an owned same-node preview', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', { appearance: { opacity: 1 } });
    graph.addNode(real);
    const local = new LocalScene(graph);
    const gestureOwner = Symbol('gesture');

    local.override(real.id, { appearance: { opacity: 0.4 } }, gestureOwner);
    local.override(real.id, { cornerRadius: { cornerRadius: 12 } });
    local.releaseOverride(real.id);

    expect(local.isOverridden(real.id)).toBe(true);
    expect(local.getEffectiveNode(real.id)!.components.appearance.opacity).toBe(0.4);
    expect(local.getEffectiveNode(real.id)!.components.cornerRadius?.cornerRadius).toBe(0);
  });

  it('removeNode on a real id releases all overlay state keyed on it', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect');
    graph.addNode(real);
    const local = new LocalScene(graph);
    const ghost = createNode('frame');
    local.addNode(ghost, null);
    local.reparent(real.id, ghost.id);
    local.override(real.id, { appearance: { opacity: 0.5, visible: true, locked: false, blendMode: 'normal' } });
    local.hide(real.id);
    local.reorder(real.id, 'z0');
    local.removeNode(real.id);
    expect(local.isReparented(real.id)).toBe(false);
    expect(local.isOverridden(real.id)).toBe(false);
    expect(local.isHidden(real.id)).toBe(false);
    expect(local.isReordered(real.id)).toBe(false);
  });

  it('removeNode of ghost with descendants fires exactly one subscriber notification', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const parent = createNode('frame');
    local.addNode(parent, null);
    for (let i = 0; i < 5; i++) {
      const child = createNode('rect');
      local.addNode(child, parent.id);
    }
    let fires = 0;
    local.subscribe(() => { fires++; });
    local.removeNode(parent.id);
    expect(fires).toBe(1);
    expect(local.isEmpty()).toBe(true);
  });
});

describe('LocalScene — enable/disable short-circuits', () => {
  it('getEffectiveChildEntries falls back to mainScene when disabled', () => {
    const graph = createStandaloneSceneGraph();
    const parent = createNode('frame');
    const real = createNode('rect');
    graph.addNode(parent);
    graph.addNode(real, parent.id);
    const local = new LocalScene(graph);
    const ghost = createNode('rect');
    local.addNode(ghost, parent.id);
    local.setEnabled(false);
    expect(local.getEffectiveChildEntries(parent.id).map((e) => e.id)).toEqual([real.id]);
  });

  it('getEffectiveParentId falls back to mainScene when disabled', () => {
    const graph = createStandaloneSceneGraph();
    const oldParent = createNode('frame');
    const real = createNode('rect');
    graph.addNode(oldParent);
    graph.addNode(real, oldParent.id);
    const local = new LocalScene(graph);
    const ghost = createNode('frame');
    local.addNode(ghost, null);
    local.reparent(real.id, ghost.id);
    local.setEnabled(false);
    expect(local.getEffectiveParentId(real.id)).toBe(oldParent.id);
  });

  it('writes after setEnabled(false) still record state for later setEnabled(true)', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect');
    graph.addNode(real);
    const local = new LocalScene(graph);
    local.setEnabled(false);
    local.hide(real.id);
    expect(local.size().hidden).toBe(1);
    // Still hidden even though effective view ignores it
    expect(local.getEffectiveNode(real.id)?.id).toBe(real.id);
    local.setEnabled(true);
    expect(local.getEffectiveNode(real.id)).toBeUndefined();
  });
});

describe('LocalScene — rebind (page switch)', () => {
  it('resolves the effective view against the new scene after rebind', () => {
    const sceneA = createStandaloneSceneGraph();
    const sceneB = createStandaloneSceneGraph();
    const a = createNode('rect');
    const b = createNode('rect');
    sceneA.addNode(a);
    sceneB.addNode(b);

    const local = new LocalScene(sceneA);
    expect(local.getEffectiveChildEntries(null).map((e) => e.id)).toEqual([a.id]);

    local.rebind(sceneB);
    expect(local.getEffectiveChildEntries(null).map((e) => e.id)).toEqual([b.id]);
    expect(local.getEffectiveNode(b.id)?.id).toBe(b.id);
    expect(local.getEffectiveNode(a.id)).toBeUndefined();
  });

  it('drops overlay state keyed on the previous scene and resets enabled', () => {
    const sceneA = createStandaloneSceneGraph();
    const sceneB = createStandaloneSceneGraph();
    const a = createNode('rect');
    sceneA.addNode(a);

    const local = new LocalScene(sceneA);
    local.addNode(createNode('frame'), null);     // ghost
    local.hide(a.id);                              // real-keyed hide
    local.setEnabled(false);                       // soft-dismiss on old page
    expect(local.isEmpty()).toBe(false);

    local.rebind(sceneB);
    expect(local.isEmpty()).toBe(true);
    expect(local.isEnabled()).toBe(true);
  });

  it('rebind to the same scene is a no-op (no subscriber notification)', () => {
    const sceneA = createStandaloneSceneGraph();
    const local = new LocalScene(sceneA);
    let fires = 0;
    local.subscribe(() => { fires++; });
    local.rebind(sceneA);
    expect(fires).toBe(0);
  });

  it('rebind notifies subscribers so the renderer re-pulls', () => {
    const sceneA = createStandaloneSceneGraph();
    const sceneB = createStandaloneSceneGraph();
    const local = new LocalScene(sceneA);
    let fires = 0;
    local.subscribe(() => { fires++; });
    local.rebind(sceneB);
    expect(fires).toBe(1);
  });
});
