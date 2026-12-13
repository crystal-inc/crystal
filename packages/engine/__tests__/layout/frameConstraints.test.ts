import { describe, it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '../../src/testing';
import { createNode } from '../../src/nodes/factory';
import type { ConstraintValue, TransformComponent } from '../../src/nodes/types';
import {
  collectConstraintParticipants,
  constraintFrameOf,
  resolveFrameConstraints,
  resolveNodeConstraints,
} from '../../src/layout/frameConstraints';
import { resolveConstraints } from '../../src/layout/resolveConstraints';

type Graph = ReturnType<typeof createStandaloneSceneGraph>;
const MODES: readonly ConstraintValue[] = [
  'min',
  'max',
  'center',
  'stretch',
  'scale',
];
const OLD = { width: 200, height: 100 };
const NEW = { width: 500, height: 260 };

function add(
  graph: Graph,
  type: 'frame' | 'group' | 'rect' | 'path',
  id: string,
  parentId: string | undefined,
  transform: Partial<TransformComponent>,
  constraints?: { horizontal: ConstraintValue; vertical: ConstraintValue },
) {
  graph.addNode(
    {
      ...createNode(type, {
        transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0, ...transform },
        ...(constraints ? { constraints } : {}),
      }),
      id,
    },
    parentId,
  );
}

/** A frame holding `leaf` two groups deep: frame ⊃ outer(20,10) ⊃ inner(5,4) ⊃ leaf. */
function nested(mode: ConstraintValue): Graph {
  const graph = createStandaloneSceneGraph();
  add(graph, 'frame', 'f', undefined, OLD);
  add(graph, 'group', 'outer', 'f', { x: 20, y: 10, width: 120, height: 60 });
  add(graph, 'group', 'inner', 'outer', { x: 5, y: 4, width: 80, height: 40 });
  add(graph, 'rect', 'leaf', 'inner', { x: 7, y: 6, width: 30, height: 20 }, {
    horizontal: mode,
    vertical: mode,
  });
  return graph;
}

describe('resolveFrameConstraints: groups pass constraints through', () => {
  it.each(MODES)(
    'a %s child two groups deep reflows as if it sat in the frame directly',
    (mode) => {
      const graph = nested(mode);
      const participants = collectConstraintParticipants(graph, 'f');
      expect(participants.map((p) => [p.id, p.parentId, p.via])).toEqual([
        ['leaf', 'inner', ['outer', 'inner']],
      ]);

      // The leaf's box in the frame's own space: 20+5+7, 10+4+6.
      const direct = resolveConstraints(OLD, NEW, [
        {
          id: 'leaf',
          transform: { x: 32, y: 20, width: 30, height: 20 },
          constraints: { horizontal: mode, vertical: mode },
        },
      ]).get('leaf');
      const patch = resolveFrameConstraints(OLD, NEW, participants).get('leaf');
      const offset = { x: 25, y: 14 };
      expect(patch).toEqual(
        direct && {
          ...direct,
          ...(direct.x !== undefined ? { x: direct.x - offset.x } : {}),
          ...(direct.y !== undefined ? { y: direct.y - offset.y } : {}),
        },
      );
    },
  );

  it('reflows each child of a group by its own constraint', () => {
    const graph = createStandaloneSceneGraph();
    add(graph, 'frame', 'f', undefined, OLD);
    add(graph, 'group', 'g', 'f', { x: 10, y: 10, width: 180, height: 80 });
    add(graph, 'rect', 'left', 'g', { x: 0, y: 0, width: 20, height: 20 });
    add(graph, 'rect', 'right', 'g', { x: 160, y: 0, width: 20, height: 20 }, {
      horizontal: 'max',
      vertical: 'min',
    });
    add(graph, 'rect', 'bar', 'g', { x: 0, y: 60, width: 180, height: 20 }, {
      horizontal: 'stretch',
      vertical: 'max',
    });

    const patches = resolveFrameConstraints(
      OLD,
      NEW,
      collectConstraintParticipants(graph, 'f'),
    );
    expect(patches).toEqual(
      new Map([
        ['right', { x: 460 }],
        ['bar', { width: 480, y: 220 }],
      ]),
    );
  });

  it('scales a turned group as one unit, its contents with it', () => {
    const graph = createStandaloneSceneGraph();
    add(graph, 'frame', 'f', undefined, OLD);
    add(
      graph,
      'group',
      'g',
      'f',
      { x: 20, y: 10, width: 100, height: 50, rotation: 30 },
      { horizontal: 'scale', vertical: 'scale' },
    );
    add(graph, 'rect', 'a', 'g', { x: 10, y: 5, width: 40, height: 20 }, {
      horizontal: 'max',
      vertical: 'max',
    });

    const participants = collectConstraintParticipants(graph, 'f');
    expect(participants.map((p) => p.id)).toEqual(['g']);
    const patches = resolveFrameConstraints(OLD, NEW, participants);
    expect(patches.get('g')).toEqual({ x: 50, y: 26, width: 250, height: 130 });
    // Its child keeps its place in the group, scaled with it: 2.5 × 2.6.
    expect(patches.get('a')).toEqual({ x: 25, y: 13, width: 100, height: 52 });
  });

  it('applies the filter to the frame’s own children only', () => {
    const graph = nested('max');
    expect(
      collectConstraintParticipants(graph, 'f', (child) => child.id !== 'outer'),
    ).toEqual([]);
  });

  it('gives a group’s own constraints to every child that sets none', () => {
    const graph = createStandaloneSceneGraph();
    add(graph, 'frame', 'f', undefined, OLD);
    add(
      graph,
      'group',
      'g',
      'f',
      { x: 150, y: 10, width: 40, height: 20 },
      { horizontal: 'max', vertical: 'min' },
    );
    add(graph, 'rect', 'plain', 'g', { x: 0, y: 0, width: 10, height: 10 });
    add(graph, 'rect', 'own', 'g', { x: 30, y: 0, width: 10, height: 10 }, {
      horizontal: 'min',
      vertical: 'min',
    });

    const read = (id: string) => graph.getNode(id);
    expect(resolveNodeConstraints(graph.getNode('plain')!, read)).toEqual({
      horizontal: 'max',
      vertical: 'min',
    });
    expect(
      resolveFrameConstraints(OLD, NEW, collectConstraintParticipants(graph, 'f')),
    ).toEqual(new Map([['plain', { x: 300 }]]));
  });

  it('finds the frame a node is constrained by, through groups only', () => {
    const graph = nested('scale');
    const read = (id: string) => graph.getNode(id);
    const found = constraintFrameOf(graph.getNode('leaf')!, read);
    expect([found?.frame.id, found?.child.id]).toEqual(['f', 'outer']);
    graph.updateComponent('outer', 'transform', { rotation: 15 });
    // A turned group is the unit its frame reflows; its children are not.
    expect(constraintFrameOf(graph.getNode('leaf')!, read)).toBeNull();
    expect(constraintFrameOf(graph.getNode('outer')!, read)?.frame.id).toBe('f');
  });
});
