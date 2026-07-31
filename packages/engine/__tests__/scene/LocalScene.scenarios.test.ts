/**
 * Behavior-driven scenario tests for LocalScene.
 *
 * Where the existing LocalScene.test.ts is organized by mechanic (Ghost CRUD /
 * Reparent / Override / Hide / Reorder), this file is organized by SCENARIO —
 * each test names the BEHAVIOR a consumer of the API would care about, and
 * walks through the relevant combination of API calls end-to-end.
 *
 * Test names describe behavior, not implementation. Size-of-internal-Map
 * assertions are used only as sanity checks alongside the behavioral
 * assertion they corroborate.
 */
import { describe, it, expect, vi } from 'vitest';
import { LocalScene } from '../../src/scene/LocalScene';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { createNode } from '../../src/nodes/factory';
import { indexAfter, indexBefore } from '../../src/crdt/FractionalIndex';

/** Deep-clone snapshot of every node currently in the graph, sorted by id, so
 *  we can prove that no LocalScene mutation reaches into the SceneGraph. */
function snapshotGraph(graph: ReturnType<typeof createStandaloneSceneGraph>): string {
  const entries = [...graph.getAllNodes().entries()]
    .map(([id, node]) => [id, JSON.stringify(node)] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return JSON.stringify(entries);
}

// ───────────────────────────────────────────────────────────────────────────
// Scenario family 1 — Hierarchy: parent/child relationship combinations
// ───────────────────────────────────────────────────────────────────────────

describe('Scenario: hierarchy combinations of real and ghost nodes', () => {
  it('an empty overlay over a populated SceneGraph is a perfect passthrough — real parent + real children render unchanged', () => {
    const graph = createStandaloneSceneGraph();
    const parent = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const childA = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const childB = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(parent);
    graph.addNode(childA, parent.id);
    graph.addNode(childB, parent.id);

    const local = new LocalScene(graph);

    const realEntries = graph.getChildEntries(parent.id);
    const merged = local.getEffectiveChildEntries(parent.id);
    expect(merged.map((e) => e.id)).toEqual(realEntries.map((e) => e.id));
    expect(local.getEffectiveParentId(childA.id)).toBe(parent.id);
    expect(local.getEffectiveNode(childA.id)).toEqual(graph.getNode(childA.id));
    expect(local.isEmpty()).toBe(true);
  });

  it('a real parent with ghost children renders both real and ghost children together — real children unchanged, ghosts inserted', () => {
    const graph = createStandaloneSceneGraph();
    const parent = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const realChild = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(parent);
    graph.addNode(realChild, parent.id);

    const local = new LocalScene(graph);
    const ghostChild = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const realIndex = graph.getChildEntries(parent.id)[0]!.index;
    local.forOwner('test').addGhost(ghostChild, parent.id, realIndex + 'z');

    const merged = local.getEffectiveChildEntries(parent.id);
    expect(merged.map((e) => e.id)).toEqual([realChild.id, ghostChild.id]);
    // Real child untouched
    expect(local.getEffectiveNode(realChild.id)).toEqual(graph.getNode(realChild.id));
    // Ghost addressable as child
    expect(local.getEffectiveParentId(ghostChild.id)).toBe(parent.id);
  });

  it('a ghost parent at the root with only ghost children produces a pure overlay subtree the renderer can walk', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);

    const ghostParent = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const ghostA = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const ghostB = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    local.forOwner('test').addGhost(ghostParent, null);
    local.forOwner('test').addGhost(ghostA, ghostParent.id, 'a0');
    local.forOwner('test').addGhost(ghostB, ghostParent.id, 'a1');

    // Root contains the ghost parent
    expect(local.getEffectiveChildEntries(null).map((e) => e.id)).toEqual([ghostParent.id]);
    // Ghost parent contains both ghost children in fractional-index order
    expect(local.getEffectiveChildEntries(ghostParent.id).map((e) => e.id)).toEqual([ghostA.id, ghostB.id]);
    // SceneGraph still has zero nodes
    expect(graph.getAllNodes().size).toBe(0);
  });

  it('reparent accepts a ghost source: the ghost moves under the new parent in place (parentId is rewritten, no real entry created)', () => {
    // Mirrors what createComponent/wrapInContainer do when the caller's
    // selection mixes ghost ids and real ids — both should end up under
    // the new ghost container.
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(real);

    const local = new LocalScene(graph);
    const ghostChild = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const ghostParent = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    local.forOwner('test').addGhost(ghostChild, null); // starts at root
    local.forOwner('test').addGhost(ghostParent, null);

    // Selection mixes one ghost and one real — both should land under ghostParent
    local.forOwner('test').reparent(ghostChild.id, ghostParent.id);
    local.forOwner('test').reparent(real.id, ghostParent.id);

    expect(local.getEffectiveParentId(ghostChild.id)).toBe(ghostParent.id);
    expect(local.getEffectiveParentId(real.id)).toBe(ghostParent.id);

    // Ghost source: parentId rewritten in place, NOT recorded in the
    // reparents map (that's for reals only — the map is what the renderer
    // uses to override a real node's committed parent).
    expect(local.isReparented(ghostChild.id)).toBe(false);
    expect(local.isReparented(real.id)).toBe(true);

    // Merged child view shows both under the ghost parent
    const childIds = local.getEffectiveChildEntries(ghostParent.id).map((e) => e.id);
    expect(childIds).toContain(ghostChild.id);
    expect(childIds).toContain(real.id);
  });

  it('a ghost frame with reparented real children renders as if it owned them — real node parentId in SceneGraph stays unchanged', () => {
    const graph = createStandaloneSceneGraph();
    const oldParent = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const realA = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const realB = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(oldParent);
    graph.addNode(realA, oldParent.id);
    graph.addNode(realB, oldParent.id);

    const before = snapshotGraph(graph);

    const local = new LocalScene(graph);
    const ghostFrame = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    local.forOwner('test').addGhost(ghostFrame, null);
    local.forOwner('test').reparent(realA.id, ghostFrame.id, 'a0');
    local.forOwner('test').reparent(realB.id, ghostFrame.id, 'a1');

    // Visual view: realA and realB live under the ghost
    expect(local.getEffectiveParentId(realA.id)).toBe(ghostFrame.id);
    expect(local.getEffectiveParentId(realB.id)).toBe(ghostFrame.id);
    expect(local.getEffectiveChildEntries(ghostFrame.id).map((e) => e.id)).toEqual([realA.id, realB.id]);
    // Old parent is now empty in the visual view
    expect(local.getEffectiveChildEntries(oldParent.id).map((e) => e.id)).toEqual([]);
    // SceneGraph: realA and realB still have parentId === oldParent.id
    expect(graph.getNode(realA.id)?.parentId).toBe(oldParent.id);
    expect(graph.getNode(realB.id)?.parentId).toBe(oldParent.id);
    expect(snapshotGraph(graph)).toBe(before);
  });

  it('a ghost parent nested under a real grandparent merges three levels — real grandparent, ghost middle, real (reparented) leaf', () => {
    const graph = createStandaloneSceneGraph();
    const grandparent = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const realLeaf = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(grandparent);
    graph.addNode(realLeaf, grandparent.id);

    const local = new LocalScene(graph);
    const ghostMiddle = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const ghostSibling = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    local.forOwner('test').addGhost(ghostMiddle, grandparent.id, 'a5');
    local.forOwner('test').addGhost(ghostSibling, ghostMiddle.id, 'm0');
    local.forOwner('test').reparent(realLeaf.id, ghostMiddle.id, 'm5');

    // Grandparent visually has the ghost middle (real leaf no longer there)
    expect(local.getEffectiveChildEntries(grandparent.id).map((e) => e.id)).toEqual([ghostMiddle.id]);
    // Ghost middle has both the ghost sibling and the reparented real leaf
    expect(local.getEffectiveChildEntries(ghostMiddle.id).map((e) => e.id)).toEqual([ghostSibling.id, realLeaf.id]);
    expect(local.getEffectiveParentId(realLeaf.id)).toBe(ghostMiddle.id);
    expect(local.getEffectiveParentId(ghostMiddle.id)).toBe(grandparent.id);
  });

  it('a real parent with the full overlay mix — some children hidden, some overridden, some reordered, plus ghost siblings and a reparented-out child — produces the correct merged child list', () => {
    const graph = createStandaloneSceneGraph();
    const parent = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const stayPut = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const willHide = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const willOverride = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const willReorder = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const willReparentOut = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(parent);
    graph.addNode(stayPut, parent.id);
    graph.addNode(willHide, parent.id);
    graph.addNode(willOverride, parent.id);
    graph.addNode(willReorder, parent.id);
    graph.addNode(willReparentOut, parent.id);

    const local = new LocalScene(graph);
    const realEntries = graph.getChildEntries(parent.id);
    const firstIndex = realEntries[0]!.index;
    const lastIndex = realEntries[realEntries.length - 1]!.index;

    const ghostSibling = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const ghostElsewhere = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    local.forOwner('test').addGhost(ghostElsewhere, null);
    // Append ghost AFTER the last real child by using a strictly-greater
    // fractional index — uses the same generator as the SceneGraph itself.
    local.forOwner('test').addGhost(ghostSibling, parent.id, indexAfter(lastIndex));
    local.forOwner('test').setHidden(willHide.id, true);
    local.forOwner('test').overrideNode(willOverride.id, {
      appearance: {
        opacity: 0.5,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
    });
    // Move willReorder to the very front by giving it an index lower than the
    // first existing sys:index.
    local.forOwner('test').reorder(willReorder.id, indexBefore(firstIndex));
    local.forOwner('test').reparent(willReparentOut.id, ghostElsewhere.id, 'a0');

    const ids = local.getEffectiveChildEntries(parent.id).map((e) => e.id);
    // willHide and willReparentOut are gone
    expect(ids).not.toContain(willHide.id);
    expect(ids).not.toContain(willReparentOut.id);
    // willReorder is first (lowest fractional index); ghostSibling is last
    expect(ids[0]).toBe(willReorder.id);
    expect(ids[ids.length - 1]).toBe(ghostSibling.id);
    // stayPut and willOverride still present in between
    expect(ids).toContain(stayPut.id);
    expect(ids).toContain(willOverride.id);
    // willOverride's effective opacity changed
    expect(local.getEffectiveNode(willOverride.id)?.components.appearance?.opacity).toBe(0.5);
    // The reparented-out real renders under ghostElsewhere
    expect(local.getEffectiveChildEntries(ghostElsewhere.id).map((e) => e.id)).toEqual([willReparentOut.id]);
  });

  it('a ghost parent placed under a hidden real grandparent is still walkable as a subtree — hide affects only the parent itself', () => {
    // Hide makes a real node skipped by the renderer; the overlay still
    // records ghost parentIds underneath. getEffectiveChildEntries of a
    // hidden parent returns empty because the renderer wouldn't walk into a
    // node it won't paint. The ghost subtree below the hidden parent is
    // preserved by LocalScene and reappears on unhide().
    const graph = createStandaloneSceneGraph();
    const grandparent = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(grandparent);

    const local = new LocalScene(graph);
    const ghostMiddle = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const ghostLeaf = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    local.forOwner('test').addGhost(ghostMiddle, grandparent.id);
    local.forOwner('test').addGhost(ghostLeaf, ghostMiddle.id);
    local.forOwner('test').setHidden(grandparent.id, true);

    // Hidden grandparent is skipped (returns undefined from getEffectiveNode)
    expect(local.getEffectiveNode(grandparent.id)).toBeUndefined();
    // The ghost subtree is preserved internally
    expect(local.getNode(ghostMiddle.id)).toBeDefined();
    expect(local.getNode(ghostLeaf.id)).toBeDefined();
    // After unhide, the ghost subtree is fully reachable
    local.forOwner('test').setHidden(grandparent.id, false);
    expect(local.getEffectiveChildEntries(grandparent.id).map((e) => e.id)).toEqual([ghostMiddle.id]);
    expect(local.getEffectiveChildEntries(ghostMiddle.id).map((e) => e.id)).toEqual([ghostLeaf.id]);
  });
});

// ───────────────────────────────────────────────────────────────────────────
// Scenario family 2 — Cascade & lifecycle: real node disappears mid-overlay
// ───────────────────────────────────────────────────────────────────────────

describe('Scenario: cascade cleanup when a real node disappears from SceneGraph', () => {
  it('handleRealNodeRemoved drops every flavour of overlay state keyed on the removed id', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(real);

    const local = new LocalScene(graph);
    const ghostParent = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    local.forOwner('test').addGhost(ghostParent, null);
    local.forOwner('test').reparent(real.id, ghostParent.id, 'a0');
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
    // The ghost parent itself is untouched
    expect(local.hasGhost(ghostParent.id)).toBe(true);
  });

  it('handleRealNodeRemoved cascade-removes ghosts whose parentId was the disappeared real', () => {
    const graph = createStandaloneSceneGraph();
    const realParent = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(realParent);

    const local = new LocalScene(graph);
    const ghostA = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const ghostB = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    local.forOwner('test').addGhost(ghostA, realParent.id);
    local.forOwner('test').addGhost(ghostB, realParent.id);

    local.handleRealNodeRemoved(realParent.id);
    expect(local.hasGhost(ghostA.id)).toBe(false);
    expect(local.hasGhost(ghostB.id)).toBe(false);
  });

  it('handleRealNodeRemoved cleans both overlay state keyed on the id AND ghost children of the id in a single call', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(real);

    const local = new LocalScene(graph);
    // Real is overridden and has a ghost child
    local.forOwner('test').overrideNode(real.id, {
      appearance: {
        opacity: 0.5,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
    });
    const ghostChild = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    local.forOwner('test').addGhost(ghostChild, real.id);

    local.handleRealNodeRemoved(real.id);
    expect(local.isOverridden(real.id)).toBe(false);
    expect(local.hasGhost(ghostChild.id)).toBe(false);
    expect(local.isEmpty()).toBe(true);
  });

  it('removing a ghost parent cascades to its ghost children AND releases any reparent claims that targeted it', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(real);

    const local = new LocalScene(graph);
    const ghostParent = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const ghostChild = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    local.forOwner('test').addGhost(ghostParent, null);
    local.forOwner('test').addGhost(ghostChild, ghostParent.id);
    local.forOwner('test').reparent(real.id, ghostParent.id, 'a0');

    local.forOwner('test').remove(ghostParent.id);

    expect(local.hasGhost(ghostParent.id)).toBe(false);
    expect(local.hasGhost(ghostChild.id)).toBe(false);
    expect(local.isReparented(real.id)).toBe(false);
    expect(local.isEmpty()).toBe(true);
  });

  it('removing a ghost parent cascades two levels — grandchildren ghosts also go', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const top = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const middle = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const leaf = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    local.forOwner('test').addGhost(top, null);
    local.forOwner('test').addGhost(middle, top.id);
    local.forOwner('test').addGhost(leaf, middle.id);

    local.forOwner('test').remove(top.id);
    expect(local.hasGhost(top.id)).toBe(false);
    expect(local.hasGhost(middle.id)).toBe(false);
    expect(local.hasGhost(leaf.id)).toBe(false);
    expect(local.isEmpty()).toBe(true);
  });

  it('handleRealNodeRemoved coalesces N cleanup operations into exactly ONE subscriber notification', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(real);

    const local = new LocalScene(graph);
    // Stack lots of state: overrides, hide, reorder, and 10 ghost children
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
    for (let i = 0; i < 10; i++) {
      local.forOwner('test').addGhost(createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } }), real.id);
    }

    const fires = vi.fn();
    local.subscribe(fires);
    local.handleRealNodeRemoved(real.id);
    expect(fires).toHaveBeenCalledTimes(1);
  });
});

// ───────────────────────────────────────────────────────────────────────────
// Scenario family 3 — Variable bindings & component overrides
// ───────────────────────────────────────────────────────────────────────────

describe('Scenario: value sources and component overrides', () => {
  it('a ghost node carrying valueSources is returned verbatim by getEffectiveNode — sources preserved untouched', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);

    const ghost = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      valueSources: {
        sources: {
          'fills[0].color': { source: '{brand.primary}' },
        },
      },
    });
    local.forOwner('test').addGhost(ghost, null);

    const effective = local.getEffectiveNode(ghost.id);
    expect(effective?.components.valueSources?.sources['fills[0].color']?.source).toBe('{brand.primary}');
  });

  it('an override that patches valueSources on a real node surfaces the new source through getEffectiveNode while the SceneGraph node is unchanged', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      valueSources: {
        sources: {
          'fills[0].color': { source: '{brand.primary}' },
        },
      },
    });
    graph.addNode(real);

    const before = snapshotGraph(graph);
    const local = new LocalScene(graph);
    local.forOwner('test').overrideNode(real.id, {
      valueSources: {
        sources: {
          'fills[0].color': { source: '{brand.secondary}' },
        },
      },
    });

    expect(local.getEffectiveNode(real.id)?.components.valueSources?.sources['fills[0].color']?.source).toBe(
      '{brand.secondary}',
    );
    // SceneGraph unchanged
    expect(graph.getNode(real.id)?.components.valueSources?.sources['fills[0].color']?.source).toBe('{brand.primary}');
    expect(snapshotGraph(graph)).toBe(before);
  });

  it('an override patching only transform.x preserves the other transform fields untouched in the effective view', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', {
      transform: { x: 10, y: 20, width: 300, height: 400, rotation: 45 },
    });
    graph.addNode(real);

    const local = new LocalScene(graph);
    // Sub-field merge follows `SceneGraph.updateComponent` semantics — the
    // patch type allows partial component values, so we can write just `{ x }`.
    local.forOwner('test').overrideNode(real.id, { transform: { x: 999 } });

    const transform = local.getEffectiveNode(real.id)?.components.transform;
    expect(transform?.x).toBe(999);
    expect(transform?.y).toBe(20);
    expect(transform?.width).toBe(300);
    expect(transform?.height).toBe(400);
    expect(transform?.rotation).toBe(45);
  });

  it('an override that patches one component preserves the unrelated components on the real node', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', {
      transform: { x: 10, y: 20, width: 300, height: 400, rotation: 0 },
    });
    graph.addNode(real);

    const local = new LocalScene(graph);
    local.forOwner('test').overrideNode(real.id, {
      appearance: {
        opacity: 0.5,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
    });

    const effective = local.getEffectiveNode(real.id);
    expect(effective?.components.appearance?.opacity).toBe(0.5);
    // Transform untouched
    expect(effective?.components.transform?.x).toBe(10);
    expect(effective?.components.transform?.width).toBe(300);
  });

  it('a second override deep-merges with the first — both patches survive', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(real);

    const local = new LocalScene(graph);
    local.forOwner('test').overrideNode(real.id, { transform: { x: 100 } });
    local.forOwner('test').overrideNode(real.id, {
      appearance: {
        opacity: 0.25,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
    });

    const effective = local.getEffectiveNode(real.id);
    // First override
    expect(effective?.components.transform?.x).toBe(100);
    // Second override
    expect(effective?.components.appearance?.opacity).toBe(0.25);
  });
});

// ───────────────────────────────────────────────────────────────────────────
// Scenario family 4 — Z-order & merge resolution
// ───────────────────────────────────────────────────────────────────────────

describe('Scenario: z-order and merge resolution among siblings', () => {
  it('a ghost inserted between two real siblings with an explicit fractional index renders in the correct position', () => {
    const graph = createStandaloneSceneGraph();
    const parent = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const realA = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const realB = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(parent);
    graph.addNode(realA, parent.id);
    graph.addNode(realB, parent.id);

    const local = new LocalScene(graph);
    const [first, second] = graph.getChildEntries(parent.id);
    const between = first!.index + 'm';
    expect(between > first!.index && between < second!.index).toBe(true);

    const ghost = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    local.forOwner('test').addGhost(ghost, parent.id, between);

    expect(local.getEffectiveChildEntries(parent.id).map((e) => e.id)).toEqual([realA.id, ghost.id, realB.id]);
  });

  it('a ghost inserted with an empty-string index renders before every real sibling — empty string sorts lowest', () => {
    const graph = createStandaloneSceneGraph();
    const parent = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const real = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(parent);
    graph.addNode(real, parent.id);

    const local = new LocalScene(graph);
    const ghost = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    local.forOwner('test').addGhost(ghost, parent.id); // no index → defaults to '' inside merger

    const ids = local.getEffectiveChildEntries(parent.id).map((e) => e.id);
    expect(ids[0]).toBe(ghost.id);
    expect(ids).toContain(real.id);
  });

  it('two ghosts in the same parent with distinct indices render in index order', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const parent = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const first = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const second = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    local.forOwner('test').addGhost(parent, null);
    local.forOwner('test').addGhost(first, parent.id, 'a1');
    local.forOwner('test').addGhost(second, parent.id, 'a0'); // inserted second but sorts first

    expect(local.getEffectiveChildEntries(parent.id).map((e) => e.id)).toEqual([second.id, first.id]);
  });

  it('multiple reparented real children sort under the ghost parent by their reparent index — not by SceneGraph sys:index', () => {
    const graph = createStandaloneSceneGraph();
    const oldParent = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const r1 = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const r2 = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const r3 = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(oldParent);
    graph.addNode(r1, oldParent.id);
    graph.addNode(r2, oldParent.id);
    graph.addNode(r3, oldParent.id);

    const local = new LocalScene(graph);
    const ghostParent = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    local.forOwner('test').addGhost(ghostParent, null);
    // Reverse the order via reparent indices
    local.forOwner('test').reparent(r1.id, ghostParent.id, 'c');
    local.forOwner('test').reparent(r2.id, ghostParent.id, 'b');
    local.forOwner('test').reparent(r3.id, ghostParent.id, 'a');

    expect(local.getEffectiveChildEntries(ghostParent.id).map((e) => e.id)).toEqual([r3.id, r2.id, r1.id]);
  });

  it('reorder on a real child overrides its sys:index — it sorts at the reorder position among siblings', () => {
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
    // Move `a` after `c` by giving it an index higher than c's
    const cIndex = graph.getChildEntries(parent.id)[2]!.index;
    local.forOwner('test').reorder(a.id, cIndex + 'z');
    expect(local.getEffectiveChildEntries(parent.id).map((e) => e.id)).toEqual([b.id, c.id, a.id]);
  });

  it('reorder on a reparented real is IGNORED while the reparent is active — reparent index wins', () => {
    const graph = createStandaloneSceneGraph();
    const oldParent = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const real = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(oldParent);
    graph.addNode(real, oldParent.id);

    const local = new LocalScene(graph);
    const ghost = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    local.forOwner('test').addGhost(ghost, null);
    local.forOwner('test').reorder(real.id, 'ZZZZ');
    local.forOwner('test').reparent(real.id, ghost.id, 'a0');

    expect(local.getEffectiveParentId(real.id)).toBe(ghost.id);
    expect(local.getEffectiveChildEntries(ghost.id).map((e) => e.id)).toEqual([real.id]);
    // The single ghost entry must have used the reparent index, not the reorder one
    const entry = local.getEffectiveChildEntries(ghost.id)[0]!;
    expect(entry.index).toBe('a0');
  });

  it('under a GHOST parent, ghost children and reparented-in reals all sort by their effective indices', () => {
    // `reparent(realId, ghostParentId)` requires the parent to be a ghost.
    // So the only way "ghost children + reparented reals" can sit under the
    // same parent is under a GHOST container. (Real parents can mix plain
    // reals + hidden / overridden / reordered reals + ghost children, but
    // never reparented-in reals.)
    const graph = createStandaloneSceneGraph();
    const elsewhere = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const reparentedA = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const reparentedB = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(elsewhere);
    graph.addNode(reparentedA, elsewhere.id);
    graph.addNode(reparentedB, elsewhere.id);

    const local = new LocalScene(graph);
    const ghostParent = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const ghostChildEarly = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const ghostChildLate = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    local.forOwner('test').addGhost(ghostParent, null);
    // Order: ghostChildEarly ('a0'), reparentedA ('a5'), ghostChildLate ('a9'),
    // reparentedB ('z9') — all using fractional-index-style keys so the sort
    // is predictable.
    local.forOwner('test').addGhost(ghostChildEarly, ghostParent.id, 'a0');
    local.forOwner('test').reparent(reparentedA.id, ghostParent.id, 'a5');
    local.forOwner('test').addGhost(ghostChildLate, ghostParent.id, 'a9');
    local.forOwner('test').reparent(reparentedB.id, ghostParent.id, 'z9');

    const ids = local.getEffectiveChildEntries(ghostParent.id).map((e) => e.id);
    expect(ids).toEqual([ghostChildEarly.id, reparentedA.id, ghostChildLate.id, reparentedB.id]);
  });
});

// ───────────────────────────────────────────────────────────────────────────
// Scenario family 5 — Owner release
// ───────────────────────────────────────────────────────────────────────────

describe('Scenario: owner release', () => {
  it('clears one complete owner projection without affecting canonical state', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(real);

    const local = new LocalScene(graph);
    const ghostParent = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    local.forOwner('test').addGhost(ghostParent, null);
    local.forOwner('test').reparent(real.id, ghostParent.id, 'a0');
    local.forOwner('test').overrideNode(real.id, {
      appearance: {
        opacity: 0.5,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
    });
    // A second real for reorder
    const anotherReal = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(anotherReal);
    local.forOwner('test').reorder(anotherReal.id, 'z0');
    // A hidden real
    const hiddenReal = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(hiddenReal);
    local.forOwner('test').setHidden(hiddenReal.id, true);

    const sizes = local.size();
    expect(sizes.ghosts).toBe(1);
    expect(sizes.reparents).toBe(1);
    expect(sizes.overrides).toBe(1);
    expect(sizes.hidden).toBe(1);
    expect(sizes.reorders).toBe(1);
    local.forOwner('test').clear();
    expect(local.isEmpty()).toBe(true);
    expect(graph.getNode(real.id)).toBeDefined();
  });
});

// ───────────────────────────────────────────────────────────────────────────
// Scenario family 6 — Safety invariants (SceneGraph stays untouched)
// ───────────────────────────────────────────────────────────────────────────

describe('Scenario: safety — every LocalScene write leaves the SceneGraph byte-for-byte unchanged', () => {
  it('addNode, removeNode (ghost branch), reparent, override, hide, reorder all leave SceneGraph identical', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(real);
    const before = snapshotGraph(graph);

    const local = new LocalScene(graph);
    const ghost = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    local.forOwner('test').addGhost(ghost, null);
    local.forOwner('test').reparent(real.id, ghost.id, 'a0');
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
    local.forOwner('test').remove(ghost.id);

    expect(snapshotGraph(graph)).toBe(before);
  });

  it('release operations (releaseReparent, releaseOverride, unhide, releaseReorder) and clear() leave SceneGraph identical', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(real);
    const before = snapshotGraph(graph);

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

    local.forOwner('test').releaseReparent(real.id);
    local.forOwner('test').releaseOverride(real.id);
    local.forOwner('test').setHidden(real.id, false);
    local.forOwner('test').releaseReorder(real.id);
    local.forOwner('test').clear();

    expect(snapshotGraph(graph)).toBe(before);
  });

  it('handleRealNodeRemoved leaves the SceneGraph identical — it is a LocalScene-only cleanup', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(real);
    const before = snapshotGraph(graph);

    const local = new LocalScene(graph);
    local.forOwner('test').overrideNode(real.id, {
      appearance: {
        opacity: 0.5,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
    });
    local.handleRealNodeRemoved(real.id);

    expect(snapshotGraph(graph)).toBe(before);
  });

  it('removeNode on a real id only releases overlay state — never touches the SceneGraph', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(real);
    const before = snapshotGraph(graph);

    const local = new LocalScene(graph);
    local.forOwner('test').setHidden(real.id, true);
    local.forOwner('test').remove(real.id); // real-id branch: releases hidden, etc.

    expect(snapshotGraph(graph)).toBe(before);
    expect(local.isHidden(real.id)).toBe(false);
    // Real is still in the graph
    expect(graph.getNode(real.id)).toBeDefined();
  });
});

// ───────────────────────────────────────────────────────────────────────────
// Scenario family 7 — Subscriber semantics
// ───────────────────────────────────────────────────────────────────────────

describe('Scenario: subscriber semantics — when, how often, and with what isolation', () => {
  it('subscribe fires once per state-changing mutation', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(real);

    const local = new LocalScene(graph);
    const fires = vi.fn();
    local.subscribe(fires);

    local.forOwner('test').addGhost(createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } }), null);
    local.forOwner('test').setHidden(real.id, true);
    local.forOwner('test').overrideNode(real.id, {
      appearance: {
        opacity: 0.5,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
    });
    local.forOwner('test').reorder(real.id, 'z0');

    expect(fires).toHaveBeenCalledTimes(4);
  });

  it('subscribe does NOT fire on idempotent owner no-ops', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(real);

    const local = new LocalScene(graph);
    local.forOwner('test').setHidden(real.id, true);

    const fires = vi.fn();
    local.subscribe(fires);

    local.forOwner('test').setHidden(real.id, true); // already hidden — idempotent
    local.forOwner('test').releaseOverride(real.id); // no override exists — no-op
    local.forOwner('test').releaseReparent(real.id); // no reparent exists — no-op
    local.forOwner('test').releaseReorder(real.id); // no reorder exists — no-op
    local.forOwner('test').setHidden('nonexistent-id', false); // unknown — no-op
    local.forOwner('test').remove('not-here-either'); // unknown — no-op

    expect(fires).not.toHaveBeenCalled();
  });

  it('subscribe does NOT fire on clear() when the overlay is already empty', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const fires = vi.fn();
    local.subscribe(fires);
    local.forOwner('test').clear();
    expect(fires).not.toHaveBeenCalled();
  });

  it('multiple subscribers all fire on every mutation', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const fires1 = vi.fn();
    const fires2 = vi.fn();
    local.subscribe(fires1);
    local.subscribe(fires2);

    local.forOwner('test').addGhost(createTestNode('rect'), null);
    expect(fires1).toHaveBeenCalledTimes(1);
    expect(fires2).toHaveBeenCalledTimes(1);

    local.forOwner('test').clear();
    expect(fires1).toHaveBeenCalledTimes(2);
    expect(fires2).toHaveBeenCalledTimes(2);
  });

  it('the unsubscribe function returned by subscribe stops further fires for that callback only', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const fires1 = vi.fn();
    const fires2 = vi.fn();
    const off1 = local.subscribe(fires1);
    local.subscribe(fires2);

    local.forOwner('test').addGhost(createTestNode('rect'), null);
    off1();
    local.forOwner('test').addGhost(createTestNode('rect'), null);

    expect(fires1).toHaveBeenCalledTimes(1);
    expect(fires2).toHaveBeenCalledTimes(2);
  });

  it('a throwing subscriber does not prevent later subscribers from firing — subscribers are isolated', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);

    const consoleErr = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const thrower = vi.fn(() => {
        throw new Error('boom');
      });
      const good = vi.fn();
      local.subscribe(thrower);
      local.subscribe(good);

      expect(() =>
        local.forOwner('test').addGhost(createTestNode('rect'), null),
      ).not.toThrow();
      expect(thrower).toHaveBeenCalledTimes(1);
      expect(good).toHaveBeenCalledTimes(1);
    } finally {
      consoleErr.mockRestore();
    }
  });

  it('removeNode of a ghost subtree with many descendants fires the subscriber exactly ONCE — cascade is coalesced', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const parent = createTestNode('frame');
    local.forOwner('test').addGhost(parent, null);
    for (let i = 0; i < 8; i++) {
      local.forOwner('test').addGhost(createTestNode('rect'), parent.id);
    }

    const fires = vi.fn();
    local.subscribe(fires);
    local.forOwner('test').remove(parent.id);
    expect(fires).toHaveBeenCalledTimes(1);
  });
});

// ───────────────────────────────────────────────────────────────────────────
// Scenario family 8 — Edge cases
// ───────────────────────────────────────────────────────────────────────────

describe('Scenario: edge cases — explicit semantics', () => {
  it('addNode with an unknown parentId accepts the ghost — it becomes addressable but rendered as an orphan', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const ghost = createTestNode('rect');
    expect(() => local.forOwner('test').addGhost(ghost, 'never-existed')).not.toThrow();
    expect(local.hasGhost(ghost.id)).toBe(true);
    // It is NOT found under root (its parentId is "never-existed")
    expect(local.getEffectiveChildEntries(null).map((e) => e.id)).not.toContain(ghost.id);
    // ...nor under any known parent
    expect(local.getEffectiveChildEntries('never-existed').map((e) => e.id)).toContain(ghost.id);
  });

  it('addNode with a duplicate ghost id replaces the previous entry (last-write-wins)', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const first = createNode('rect', {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    });
    const replacement = {
      ...first,
      components: {
        ...first.components,
        transform: { ...first.components.transform, x: 999 },
      },
    };
    local.forOwner('test').addGhost(first, null);
    local.forOwner('test').addGhost(replacement, null);

    expect(local.size().ghosts).toBe(1);
    expect(local.getEffectiveNode(first.id)?.components.transform?.x).toBe(999);
  });

  it('reparent with an unknown ghost parent THROWS — strict contract', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(real);
    const local = new LocalScene(graph);
    expect(() => local.forOwner('test').reparent(real.id, 'not-a-ghost')).toThrowError(/unknown parent/);
  });

  it('reparent with an unknown real id is a silent no-op — different from the ghost-parent error case', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const ghost = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    local.forOwner('test').addGhost(ghost, null);

    const fires = vi.fn();
    local.subscribe(fires);
    expect(() => local.forOwner('test').reparent('does-not-exist', ghost.id)).not.toThrow();
    expect(local.size().reparents).toBe(0);
    expect(fires).not.toHaveBeenCalled();
  });

  it('override on an unknown real id is a silent no-op (caller need not check existence)', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const fires = vi.fn();
    local.subscribe(fires);
    local.forOwner('test').overrideNode('does-not-exist', {
      appearance: {
        opacity: 0.5,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
    });
    expect(local.size().overrides).toBe(0);
    expect(fires).not.toHaveBeenCalled();
  });

  it('hide on an unknown real id is a silent no-op', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const fires = vi.fn();
    local.subscribe(fires);
    local.forOwner('test').setHidden('not-here', true);
    expect(local.size().hidden).toBe(0);
    expect(fires).not.toHaveBeenCalled();
  });

  it('hide on an already-hidden real id is idempotent — no extra notification', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(real);
    const local = new LocalScene(graph);
    local.forOwner('test').setHidden(real.id, true);

    const fires = vi.fn();
    local.subscribe(fires);
    local.forOwner('test').setHidden(real.id, true);
    expect(local.size().hidden).toBe(1);
    expect(fires).not.toHaveBeenCalled();
  });

  it('hide on a ghost id is a silent no-op — hide is only for real nodes', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const ghost = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    local.forOwner('test').addGhost(ghost, null);

    const fires = vi.fn();
    local.subscribe(fires);
    local.forOwner('test').setHidden(ghost.id, true);
    expect(local.size().hidden).toBe(0);
    expect(local.isHidden(ghost.id)).toBe(false);
    // Ghost still visible
    expect(local.getEffectiveNode(ghost.id)).toBeDefined();
    expect(fires).not.toHaveBeenCalled();
  });

  // Reparent always wins over reorder — call order does not matter. Reorder
  // and reparent indices live in separate maps so a reorder call after a
  // reparent cannot clobber the reparent's index.
  it('reorder on a reparented real is RECORDED but IGNORED by the merger regardless of call order', () => {
    const graph = createStandaloneSceneGraph();
    const oldParent = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const real = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(oldParent);
    graph.addNode(real, oldParent.id);

    const local = new LocalScene(graph);
    const ghostParent = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    local.forOwner('test').addGhost(ghostParent, null);
    // Reparent first with its own index, then reorder afterwards. The reorder
    // MUST be ignored (the reparent's index wins).
    local.forOwner('test').reparent(real.id, ghostParent.id, 'a0');
    local.forOwner('test').reorder(real.id, 'ZZZZ');

    expect(local.isReordered(real.id)).toBe(true);
    const entry = local.getEffectiveChildEntries(ghostParent.id).find((e) => e.id === real.id);
    expect(entry?.index).toBe('a0');
  });

  // Calling getEffectiveChildEntries on a hidden parent returns an empty
  // array — a hidden node's whole subtree is dark to the renderer.
  it('getEffectiveChildEntries on a HIDDEN parent returns an empty array — the subtree of a hidden node is dark', () => {
    const graph = createStandaloneSceneGraph();
    const parent = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const child = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(parent);
    graph.addNode(child, parent.id);

    const local = new LocalScene(graph);
    local.forOwner('test').setHidden(parent.id, true);
    expect(local.getEffectiveChildEntries(parent.id)).toEqual([]);
  });

  it('clear() on an empty LocalScene is a no-op — no subscriber notification', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const fires = vi.fn();
    local.subscribe(fires);
    local.forOwner('test').clear();
    expect(fires).not.toHaveBeenCalled();
    expect(local.isEmpty()).toBe(true);
  });

  it('removeNode on a ghost cascades AND cleans reparent claims that targeted that ghost', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(real);

    const local = new LocalScene(graph);
    const ghostParent = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const ghostChild = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    local.forOwner('test').addGhost(ghostParent, null);
    local.forOwner('test').addGhost(ghostChild, ghostParent.id);
    local.forOwner('test').reparent(real.id, ghostParent.id, 'a0');

    local.forOwner('test').remove(ghostParent.id);
    expect(local.hasGhost(ghostParent.id)).toBe(false);
    expect(local.hasGhost(ghostChild.id)).toBe(false);
    expect(local.isReparented(real.id)).toBe(false);
    expect(local.isEmpty()).toBe(true);
  });
});
