import { describe, it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { LocalScene } from '@repo/engine/scene';
import { createNode } from '@repo/engine/nodes';
import { mergedEntries } from '../../src/render-core/mergeLocalScene';

/** Ids of the merged node list, in DFS order. */
function ids(graph: ReturnType<typeof createStandaloneSceneGraph>, local: LocalScene): string[] {
  return mergedEntries(graph, local).map((n) => n.id);
}

describe('mergedEntries', () => {
  it('passes through the committed scene when the overlay is empty', () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame');
    g.addNode(frame, null);
    const rect = createNode('rect');
    g.addNode(rect, frame.id);

    const local = new LocalScene(g);
    expect(ids(g, local)).toEqual([frame.id, rect.id]);
  });

  it('addNode: a ghost appears in the merged output', () => {
    const g = createStandaloneSceneGraph();
    const local = new LocalScene(g);
    const ghost = createNode('rect');
    local.addNode(ghost, null);

    expect(ids(g, local)).toContain(ghost.id);
  });

  it('hide: a hidden real node is excluded', () => {
    const g = createStandaloneSceneGraph();
    const a = createNode('rect');
    const b = createNode('rect');
    g.addNode(a, null);
    g.addNode(b, null);

    const local = new LocalScene(g);
    local.hide(a.id);

    const result = ids(g, local);
    expect(result).not.toContain(a.id);
    expect(result).toContain(b.id);
  });

  it('override: a real node appears with its components merged', () => {
    const g = createStandaloneSceneGraph();
    const rect = createNode('rect', { transform: { x: 0, y: 0, width: 10, height: 10 } });
    g.addNode(rect, null);

    const local = new LocalScene(g);
    local.override(rect.id, { transform: { x: 99 } });

    const merged = mergedEntries(g, local).find((n) => n.id === rect.id);
    expect(merged?.components.transform.x).toBe(99);
    // Untouched fields survive the merge.
    expect(merged?.components.transform.width).toBe(10);
  });

  it("reparent: a node's effective parent is the ghost parent", () => {
    const g = createStandaloneSceneGraph();
    const originalParent = createNode('frame');
    g.addNode(originalParent, null);
    const child = createNode('rect');
    g.addNode(child, originalParent.id);

    const local = new LocalScene(g);
    const ghostParent = createNode('frame');
    local.addNode(ghostParent, null);
    local.reparent(child.id, ghostParent.id);

    // The child now surfaces as a descendant of the ghost parent, not the
    // committed parent.
    expect(local.getEffectiveParentId(child.id)).toBe(ghostParent.id);
    const result = ids(g, local);
    expect(result).toContain(ghostParent.id);
    expect(result).toContain(child.id);
    // Child appears AFTER the ghost parent (DFS, parents-before-children).
    expect(result.indexOf(child.id)).toBeGreaterThan(result.indexOf(ghostParent.id));
  });

  it("reorder: sibling order follows the LocalScene reorder", () => {
    const g = createStandaloneSceneGraph();
    const parent = createNode('frame');
    g.addNode(parent, null);
    const first = createNode('rect');
    const second = createNode('rect');
    g.addNode(first, parent.id);
    g.addNode(second, parent.id);

    // Sanity: committed order is first, then second.
    const local = new LocalScene(g);
    const beforeChildren = mergedEntries(g, local)
      .map((n) => n.id)
      .filter((id) => id === first.id || id === second.id);
    expect(beforeChildren).toEqual([first.id, second.id]);

    // Reorder `first` to a fractional index after `second` (committed indices
    // are jittered fractional keys; a large literal sorts last).
    local.reorder(first.id, 'zzz');

    const afterChildren = mergedEntries(g, local)
      .map((n) => n.id)
      .filter((id) => id === first.id || id === second.id);
    expect(afterChildren).toEqual([second.id, first.id]);
  });
});
