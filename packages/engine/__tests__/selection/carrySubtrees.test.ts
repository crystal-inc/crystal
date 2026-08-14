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
  it('carries a frame subtree, parents before children', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(node('frame', 'f', 10, 20));
    graph.addNode(node('frame', 'inner', 3, 7), 'f');
    graph.addNode(node('rect', 'deep', 5, 9), 'inner');

    const [scope] = carrySubtrees(resolveScopes(['f'], graph), graph);

    expect(scope!.carried.map((m) => m.id)).toEqual(['inner', 'deep']);
    expect(scope!.carried.map((m) => m.containerId)).toEqual(['f', 'inner']);
  });

  it('carries nothing for a type whose descendants do not scale with it', () => {
    // The rule is the existing `parenting.scalesDescendants` flag, read through
    // its accessor — a section keeps its children put while its own box grows.
    const graph = createStandaloneSceneGraph();
    graph.addNode(node('section', 's', 0, 0));
    graph.addNode(node('rect', 'child', 4, 6), 's');

    const [scope] = carrySubtrees(resolveScopes(['s'], graph), graph);

    expect(scope!.carried).toEqual([]);
  });

  it('carries nothing for a leaf', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(node('rect', 'r', 0, 0));

    const [scope] = carrySubtrees(resolveScopes(['r'], graph), graph);

    expect(scope!.carried).toEqual([]);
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
  });

  it('snapshots each carried transform — a later graph edit does not reach it', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(node('frame', 'f', 0, 0));
    graph.addNode(node('rect', 'k', 3, 7), 'f');

    const [scope] = carrySubtrees(resolveScopes(['f'], graph), graph);
    graph.updateComponent('k', 'transform', { x: 999 });

    expect(scope!.carried[0]!.transform.x).toBe(3);
  });

  it('leaves the scope measurements to the SELECTED members alone', () => {
    // The box the handles ride is the selection's, not the subtree's: a child
    // hanging outside its container must not move the handles.
    const graph = createStandaloneSceneGraph();
    graph.addNode(node('frame', 'f', 0, 0));
    graph.addNode(node('rect', 'overflowing', 500, 400), 'f');

    const [before] = resolveScopes(['f'], graph);
    const [after] = carrySubtrees([before!], graph);

    expect(after!.bounds).toEqual(before!.bounds);
    expect(after!.orientation).toBe(before!.orientation);
    expect(after!.members).toEqual(before!.members);
  });

  it('is idempotent — carrying twice carries once', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(node('frame', 'f', 0, 0));
    graph.addNode(node('rect', 'k', 3, 7), 'f');

    const once = carrySubtrees(resolveScopes(['f'], graph), graph);
    const twice = carrySubtrees(once, graph);

    expect(twice[0]!.carried.map((m) => m.id)).toEqual(['k']);
  });
});
