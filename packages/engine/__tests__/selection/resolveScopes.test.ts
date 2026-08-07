import { describe, expect, it } from 'vitest';
import { resolveScopes } from '../../src/selection/resolveScopes';
import { getSelectionBehavior } from '../../src/selection/behavior';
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
  it('groups members sharing a parent into one scope', () => {
    const graph = sceneWith([
      { id: 'a', parent: 'f1', x: 100, y: 100 },
      { id: 'b', parent: 'f1', x: 400, y: 100 },
    ]);
    const scopes = resolveScopes(['a', 'b'], graph);
    expect(scopes).toHaveLength(1);
    expect(scopes[0]!.parentId).toBe('f1');
    expect(scopes[0]!.members.map((m) => m.id)).toEqual(['a', 'b']);
  });

  it('splits members with different parents into one scope each', () => {
    const graph = sceneWith([
      { id: 'a', parent: 'f1', x: 100, y: 100 },
      { id: 'd', parent: 'f2', x: 150, y: 150 },
    ]);
    const scopes = resolveScopes(['a', 'd'], graph);
    expect(scopes).toHaveLength(2);
    expect(scopes.map((s) => s.parentId)).toEqual(['f1', 'f2']);
  });

  it('orders scopes by the parent first seen in the selection', () => {
    const graph = sceneWith([
      { id: 'a', parent: 'f1', x: 100, y: 100 },
      { id: 'd', parent: 'f2', x: 150, y: 150 },
    ]);
    expect(resolveScopes(['d', 'a'], graph).map((s) => s.parentId)).toEqual([
      'f2',
      'f1',
    ]);
  });

  it('measures bounds as the union of members, in parent space', () => {
    const graph = sceneWith([
      { id: 'a', parent: 'f1', x: 100, y: 100 },
      { id: 'b', parent: 'f1', x: 400, y: 100 },
    ]);
    const [scope] = resolveScopes(['a', 'b'], graph);
    expect(scope!.bounds).toEqual({ x: 100, y: 100, width: 400, height: 100 });
  });

  it('measures a rotated member by its corners, not by its unrotated box', () => {
    const graph = sceneWith([{ id: 'a', parent: 'f1', x: 100, y: 100, rotation: 45 }]);
    const [scope] = resolveScopes(['a'], graph);
    // A 100×100 square turned 45° about its centre (150,150) spans its own
    // diagonal, 100·√2 ≈ 141.421, centred there: 150 ± 70.711.
    const half = (100 * Math.SQRT2) / 2;
    expect(scope!.bounds.x).toBeCloseTo(150 - half, 6);
    expect(scope!.bounds.y).toBeCloseTo(150 - half, 6);
    expect(scope!.bounds.width).toBeCloseTo(2 * half, 6);
    expect(scope!.bounds.height).toBeCloseTo(2 * half, 6);
  });

  it('carries the parent world affine — the bridge out of scope space', () => {
    const graph = sceneWith([{ id: 'd', parent: 'f2', x: 150, y: 150 }]);
    const [scope] = resolveScopes(['d'], graph);
    // 'f2' sits at x=600 unrotated, so its world affine is that translation.
    expect(scope!.parentWorld).toEqual({ ...IDENTITY_AFFINE, tx: 600, ty: 0 });
  });

  it('gives a root-level selection a null parent and the identity affine', () => {
    const graph = sceneWith([{ id: 'a', parent: null, x: 100, y: 100 }]);
    const [scope] = resolveScopes(['a'], graph);
    expect(scope!.parentId).toBeNull();
    expect(scope!.parentWorld).toEqual(IDENTITY_AFFINE);
  });

  it('reports the shared rotation as the scope orientation', () => {
    const graph = sceneWith([
      { id: 'a', parent: 'f1', x: 100, y: 100, rotation: 30 },
      { id: 'b', parent: 'f1', x: 400, y: 100, rotation: 30 },
    ]);
    const [scope] = resolveScopes(['a', 'b'], graph);
    expect(scope!.orientation).toBe(30);
  });

  it('reports orientation zero when members disagree', () => {
    const graph = sceneWith([
      { id: 'a', parent: 'f1', x: 100, y: 100, rotation: 22 },
      { id: 'b', parent: 'f1', x: 400, y: 100, rotation: 23 },
    ]);
    const [scope] = resolveScopes(['a', 'b'], graph);
    expect(scope!.orientation).toBe(0);
  });

  it('treats rotations within the epsilon as the same orientation', () => {
    // Rotations come out of floating-point maths, so identically turned members
    // can differ in the last bits. The gap is derived from the configured
    // tolerance rather than hardcoded, so retuning it cannot make this vacuous.
    const gap = getSelectionBehavior().orientationEpsilonDeg / 1000;
    const graph = sceneWith([
      { id: 'a', parent: 'f1', x: 100, y: 100, rotation: 30 },
      { id: 'b', parent: 'f1', x: 400, y: 100, rotation: 30 + gap },
    ]);
    const [scope] = resolveScopes(['a', 'b'], graph);
    expect(scope!.orientation).toBe(30);
  });

  it('gives a single member scope its own rotation as orientation', () => {
    const graph = sceneWith([{ id: 'a', parent: 'f1', x: 100, y: 100, rotation: 7 }]);
    const [scope] = resolveScopes(['a'], graph);
    expect(scope!.orientation).toBe(7);
  });

  it('snapshots member transforms — later graph edits do not change the scope', () => {
    const graph = sceneWith([{ id: 'a', parent: 'f1', x: 100, y: 100 }]);
    const [scope] = resolveScopes(['a'], graph);
    graph.updateComponent('a', 'transform', { x: 999 });
    expect(scope!.members[0]!.transform.x).toBe(100);
  });

  it('copies each member transform, so a graph editing one in place cannot reach it', () => {
    const node = rect({ id: 'a', parent: null, x: 100, y: 100 });
    const [scope] = resolveScopes(['a'], graphOfNodes([node]));
    node.components.transform.x = 999;
    expect(scope!.members[0]!.transform.x).toBe(100);
  });

  it('skips ids missing from the graph', () => {
    const graph = sceneWith([{ id: 'a', parent: 'f1', x: 100, y: 100 }]);
    const scopes = resolveScopes(['a', 'ghost'], graph);
    expect(scopes).toHaveLength(1);
    expect(scopes[0]!.members).toHaveLength(1);
  });

  it('resolves an empty selection to no scopes', () => {
    expect(resolveScopes([], sceneWith([]))).toEqual([]);
  });
});
