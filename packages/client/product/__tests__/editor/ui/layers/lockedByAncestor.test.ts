import { describe, expect, it } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import { sceneTargetKey, nodeSceneTarget } from '@repo/engine/scene';
import { rowsLockedByAncestor } from '@/features/editor/ui/layers/lockedByAncestor';

const row = (id: string, depth: number, locked = false) => ({
  key: sceneTargetKey(nodeSceneTarget(id)),
  node: createTestNode('frame', { appearance: { locked } }),
  depth,
});

describe('rowsLockedByAncestor', () => {
  it('holds every row inside a locked row, and nothing after its subtree', () => {
    const rows = [
      row('page-frame', 0),
      row('locked', 1, true),
      row('child', 2),
      row('grandchild', 3, true),
      row('deeper', 4),
      row('sibling', 1),
      row('cousin', 2),
    ];
    expect(
      [...rowsLockedByAncestor(rows)].sort(),
    ).toEqual(
      ['child', 'grandchild', 'deeper']
        .map((id) => sceneTargetKey(nodeSceneTarget(id)))
        .sort(),
    );
  });
});
