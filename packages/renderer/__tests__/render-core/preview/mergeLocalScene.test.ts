import { describe, it, expect } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { LocalScene } from '@repo/engine/scene';
import { createNode } from '@repo/engine/nodes';

import { mergedEntries } from '../../../src/render-core/preview/mergeLocalScene';

/** Ids of the merged node list, in DFS order. */
function ids(local: LocalScene): string[] {
  return mergedEntries(local).map((e) => e.node.id);
}

describe('mergedEntries', () => {
  it('passes through the committed scene when the overlay is empty', () => {
    const g = createStandaloneSceneGraph();
    const frame = createTestNode('frame');
    g.addNode(frame, null);
    const rect = createTestNode('rect');
    g.addNode(rect, frame.id);

    const local = new LocalScene(g);
    expect(ids(local)).toEqual([frame.id, rect.id]);
    // Entries carry the effective parent: root for the frame, frame for the rect.
    const entries = mergedEntries(local);
    expect(entries[0]?.parentId).toBeNull();
    expect(entries[1]?.parentId).toBe(frame.id);
  });

  it('addNode: a ghost appears in the merged output', () => {
    const g = createStandaloneSceneGraph();
    const local = new LocalScene(g);
    const ghost = createTestNode('rect');
    local.forOwner('test').addGhost(ghost, null);

    expect(ids(local)).toContain(ghost.id);
  });

  it('hide: a hidden real node is excluded', () => {
    const g = createStandaloneSceneGraph();
    const a = createTestNode('rect');
    const b = createTestNode('rect');
    g.addNode(a, null);
    g.addNode(b, null);

    const local = new LocalScene(g);
    local.forOwner('test').setHidden(a.id, true);

    const result = ids(local);
    expect(result).not.toContain(a.id);
    expect(result).toContain(b.id);
  });

  it('override: a real node appears with its components merged', () => {
    const g = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    });
    g.addNode(rect, null);

    const local = new LocalScene(g);
    local.forOwner('test').overrideNode(rect.id, { transform: { x: 99 } });

    const merged = mergedEntries(local).find((e) => e.node.id === rect.id)?.node;
    expect(merged?.components.transform.x).toBe(99);
    // Untouched fields survive the merge.
    expect(merged?.components.transform.width).toBe(10);
  });

  it('reparent: the merged ENTRY carries the ghost parent (not the committed one)', () => {
    const g = createStandaloneSceneGraph();
    const originalParent = createTestNode('frame');
    g.addNode(originalParent, null);
    const child = createTestNode('rect');
    g.addNode(child, originalParent.id);

    const local = new LocalScene(g);
    const ghostParent = createTestNode('frame');
    local.forOwner('test').addGhost(ghostParent, null);
    local.forOwner('test').reparent(child.id, ghostParent.id);

    // The OUTPUT must carry the effective parent — `node.parentId` still holds
    // the committed parent (LocalScene never rewrites it), so a serializer that
    // read it would emit the child under the wrong parent.
    const childEntry = mergedEntries(local).find((e) => e.node.id === child.id);
    expect(childEntry?.parentId).toBe(ghostParent.id);
    expect(childEntry?.node.parentId).toBe(originalParent.id);

    const result = ids(local);
    expect(result).toContain(ghostParent.id);
    expect(result).toContain(child.id);
    // Child appears AFTER the ghost parent (DFS, parents-before-children).
    expect(result.indexOf(child.id)).toBeGreaterThan(result.indexOf(ghostParent.id));
  });

  it('reorder: sibling order follows the LocalScene reorder', () => {
    const g = createStandaloneSceneGraph();
    const parent = createTestNode('frame');
    g.addNode(parent, null);
    const first = createTestNode('rect');
    const second = createTestNode('rect');
    g.addNode(first, parent.id);
    g.addNode(second, parent.id);

    // Sanity: committed order is first, then second.
    const local = new LocalScene(g);
    const beforeChildren = ids(local).filter((id) => id === first.id || id === second.id);
    expect(beforeChildren).toEqual([first.id, second.id]);

    // Reorder `first` to a fractional index after `second` (committed indices
    // are jittered fractional keys; a large literal sorts last).
    local.forOwner('test').reorder(first.id, 'zzz');

    const afterChildren = ids(local).filter((id) => id === first.id || id === second.id);
    expect(afterChildren).toEqual([second.id, first.id]);
  });
});
