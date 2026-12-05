import { describe, expect, it } from 'vitest';
import { carrySubtrees } from '../../src/selection/carrySubtrees';
import { resolveScopes } from '../../src/selection/resolveScopes';
import { createNode } from '../../src/nodes/factory';
import type { BaseNode, NodeType } from '../../src/nodes/types';
import { createStandaloneSceneGraph } from '../../src/testing';

/** A node of `type` at a named id, sized so nothing is square and nothing is
 *  symmetric — a symmetric layout collapses distinct candidate points onto one
 *  and lets a wrong answer pass. */
function node(type: NodeType, id: string, x: number, y: number): BaseNode {
  return {
    ...createNode(type, {
      transform: { x, y, width: 137, height: 61, rotation: 0 },
    }),
    id,
  };
}

describe('carrySubtrees', () => {
  it('carries only scaling subtrees without changing the selected scope measurements', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(node('frame', 'f', 10, 20));
    graph.addNode(node('frame', 'inner', 3, 7), 'f');
    graph.addNode(node('rect', 'deep', 5, 9), 'inner');
    graph.addNode(node('rect', 'overflowing', 500, 400), 'f');
    graph.addNode(node('section', 's', 0, 0));
    graph.addNode(node('rect', 'section-child', 4, 6), 's');
    graph.addNode(node('rect', 'r', 0, 0));

    const selection = resolveScopes(['f', 's', 'r'], graph);
    const [before] = selection;
    const bounds = { ...before!.bounds };
    const orientation = before!.orientation;
    const members = before!.members.map(({ id, transform }) => ({
      id,
      transform: { ...transform },
    }));
    const carried = carrySubtrees(selection, graph);
    const [scope] = carried;

    const expectedCarried = [
      ['inner', 'f'],
      ['deep', 'inner'],
      ['overflowing', 'f'],
    ];
    expect(
      scope!.carried.map(({ id, containerId }) => [id, containerId]),
    ).toEqual(expectedCarried);
    expect(scope!.bounds).toEqual(bounds);
    expect(scope!.orientation).toBe(orientation);
    expect(scope!.members).toEqual(members);

    const [again] = carrySubtrees(carried, graph);
    expect(
      [scope, again].map((current) =>
        current!.carried.map(({ id, containerId }) => [id, containerId]),
      ),
    ).toEqual([expectedCarried, expectedCarried]);
    for (const id of ['s', 'r']) {
      const [alone] = carrySubtrees(resolveScopes([id], graph), graph);
      expect(alone!.carried, id).toEqual([]);
    }
    graph.destroy();
  });

  it('gives a selected descendant and its subtree exactly one owning scope', () => {
    // Selecting a container AND something inside it puts the inner node in its
    // own scope (a different parent). Carrying it as well would apply two
    // answers to one node, and carrying what is under it would apply two to
    // those too.
    const graph = createStandaloneSceneGraph();
    graph.addNode(node('frame', 'f', 0, 0));
    graph.addNode(node('frame', 'inner', 3, 7), 'f');
    graph.addNode(node('rect', 'deep', 5, 9), 'inner');
    graph.addNode(node('rect', 'sibling', 40, 50), 'f');

    const scopes = carrySubtrees(resolveScopes(['inner', 'f'], graph), graph);

    expect(
      scopes.map((scope) => ({
        parentId: scope.parentId,
        members: scope.members.map(({ id }) => id),
        carried: scope.carried.map(({ id }) => id),
      })),
    ).toEqual([
      { parentId: 'f', members: ['inner'], carried: ['deep'] },
      { parentId: null, members: ['f'], carried: ['sibling'] },
    ]);

    const ownership = scopes.flatMap((scope) => [
      ...scope.members.map(({ id }) => ({ id, owner: 'selected' })),
      ...scope.carried.map(({ id }) => ({ id, owner: 'carried' })),
    ]);
    expect(ownership).toEqual([
      { id: 'inner', owner: 'selected' },
      { id: 'deep', owner: 'carried' },
      { id: 'f', owner: 'selected' },
      { id: 'sibling', owner: 'carried' },
    ]);
    expect(
      Object.fromEntries(
        ['f', 'inner', 'deep', 'sibling'].map((id) => [
          id,
          ownership.filter((entry) => entry.id === id).length,
        ]),
      ),
    ).toEqual({ f: 1, inner: 1, deep: 1, sibling: 1 });

    const captured = scopes[0]!.carried[0]!.transform;
    expect(captured).not.toBe(graph.getNode('deep')!.components.transform);
    graph.updateComponent('deep', 'transform', { x: 999 });
    expect(captured.x).toBe(5);
    expect(
      carrySubtrees(resolveScopes(['inner'], graph), graph)[0]!.carried[0]!
        .transform.x,
    ).toBe(999);
    graph.destroy();
  });
});
