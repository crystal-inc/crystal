import { describe, expect, it } from 'vitest';
import { resolveScopes } from '../../src/selection/resolveScopes';
import { SELECTION_ORIENTATION_EPSILON_DEG } from '../../src/selection/measured';
import { IDENTITY_AFFINE } from '../../src/geometry';
import { createNode } from '../../src/nodes/factory';
import type { BaseNode } from '../../src/nodes/types';
import type { SceneGraphLike } from '../../src/scene/SceneGraphLike';
import { createStandaloneSceneGraph } from '../../src/testing';

interface ChildSpec {
  readonly id: string;
  readonly parent: string | null;
  readonly x: number;
  readonly y: number;
  readonly rotation?: number;
}

function rect(spec: ChildSpec): BaseNode {
  return {
    ...createNode('rect', {
      transform: {
        x: spec.x,
        y: spec.y,
        width: 100,
        height: 100,
        rotation: spec.rotation ?? 0,
      },
    }),
    id: spec.id,
  };
}

/** A scene with frames 'f1' at the origin and 'f2' offset by 600, plus the
 *  described children. `parent: null` places a child at the page root. */
function sceneWith(children: readonly ChildSpec[]) {
  const graph = createStandaloneSceneGraph();
  const frame = (id: string, x: number): BaseNode => ({
    ...createNode('frame', {
      transform: { x, y: 0, width: 500, height: 500, rotation: 0 },
    }),
    id,
  });
  graph.addNode(frame('f1', 0));
  graph.addNode(frame('f2', 600));
  for (const child of children) {
    graph.addNode(rect(child), child.parent);
  }
  return graph;
}

/**
 * A graph holding the very node objects passed in, so a test can mutate one IN
 * PLACE. The real `SceneGraph` replaces a node's transform object on every
 * write, which hides the difference between a scope that copied its members'
 * transforms and one that merely aliased them — this double exposes it.
 */
function graphOfNodes(nodes: readonly BaseNode[]): SceneGraphLike {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  return {
    getNode: (id: string) => byId.get(id),
  } as unknown as SceneGraphLike;
}

describe('resolveScopes', () => {
  it('groups a mixed selection in input order and measures each parent space', () => {
    const graph = sceneWith([
      { id: 'a', parent: 'f1', x: 100, y: 100 },
      { id: 'b', parent: 'f1', x: 400, y: 100 },
      { id: 'd', parent: 'f2', x: 150, y: 150 },
      { id: 'root', parent: null, x: 50, y: 75 },
    ]);
    const scopes = resolveScopes(['d', 'missing', 'b', 'root', 'a'], graph);
    expect(
      scopes.map((scope) => ({
        parent: scope.parentId,
        members: scope.members.map(({ id }) => id),
        bounds: scope.bounds,
        parentWorld: scope.parentWorld,
      })),
    ).toEqual([
      {
        parent: 'f2',
        members: ['d'],
        bounds: { x: 150, y: 150, width: 100, height: 100 },
        parentWorld: { ...IDENTITY_AFFINE, tx: 600, ty: 0 },
      },
      {
        parent: 'f1',
        members: ['b', 'a'],
        bounds: { x: 100, y: 100, width: 400, height: 100 },
        parentWorld: IDENTITY_AFFINE,
      },
      {
        parent: null,
        members: ['root'],
        bounds: { x: 50, y: 75, width: 100, height: 100 },
        parentWorld: IDENTITY_AFFINE,
      },
    ]);
    expect(resolveScopes([], graph)).toEqual([]);
    graph.destroy();
  });

  it('snapshots a rotated single member and measures its full corner placement', () => {
    const graph = sceneWith([
      { id: 'a', parent: 'f1', x: 100, y: 100, rotation: 45 },
    ]);
    const [scope] = resolveScopes(['a'], graph);
    // A 100px square turned 45° about (150, 150) spans its diagonal.
    const half = (100 * Math.SQRT2) / 2;
    expect(scope!.bounds.x).toBeCloseTo(150 - half, 6);
    expect(scope!.bounds.y).toBeCloseTo(150 - half, 6);
    expect(scope!.bounds.width).toBeCloseTo(2 * half, 6);
    expect(scope!.bounds.height).toBeCloseTo(2 * half, 6);
    expect(scope!.orientation).toBe(45);

    graph.updateComponent('a', 'transform', { x: 999 });
    expect(scope!.members[0]!.transform.x).toBe(100);
    expect(resolveScopes(['a'], graph)[0]!.members[0]!.transform.x).toBe(999);
    graph.destroy();
  });

  it('uses the first shared angle inside the tolerance and zero for mixed angles', () => {
    const graph = sceneWith([
      { id: 'a', parent: 'f1', x: 100, y: 100, rotation: 30 },
      { id: 'b', parent: 'f1', x: 400, y: 100, rotation: 30 },
    ]);
    expect(resolveScopes(['a', 'b'], graph)[0]!.orientation).toBe(30);
    graph.updateComponent('b', 'transform', {
      rotation: 30 + SELECTION_ORIENTATION_EPSILON_DEG / 1000,
    });
    expect(resolveScopes(['a', 'b'], graph)[0]!.orientation).toBe(30);
    graph.updateComponent('b', 'transform', { rotation: 31 });
    expect(resolveScopes(['a', 'b'], graph)[0]!.orientation).toBe(0);
    graph.destroy();
  });

  it('copies each member transform, so a graph editing one in place cannot reach it', () => {
    const node = rect({ id: 'a', parent: null, x: 100, y: 100 });
    const [scope] = resolveScopes(['a'], graphOfNodes([node]));
    node.components.transform.x = 999;
    expect(scope!.members[0]!.transform.x).toBe(100);
  });
});
