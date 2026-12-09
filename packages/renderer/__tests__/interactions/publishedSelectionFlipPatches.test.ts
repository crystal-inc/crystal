import { describe, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import {
  getNodeWorldCorners,
  type FlipAxis,
  type Point,
} from '@repo/engine/geometry';
import { publishedSelectionFlipPatches } from '../../src';

type Graph = ReturnType<typeof createStandaloneSceneGraph>;

function addRect(
  graph: Graph,
  id: string,
  transform: {
    x: number;
    y: number;
    width: number;
    height: number;
    rotation?: number;
  },
  parentId?: string,
): void {
  graph.addNode(
    {
      ...createNode('rect', {
        transform: { ...transform, rotation: transform.rotation ?? 0 },
      }),
      id,
    },
    parentId,
  );
}

function centre(graph: Graph, id: string): Point {
  const corners = getNodeWorldCorners(graph, id);
  if (!corners) throw new Error(`Expected finite corners for '${id}'`);
  return {
    x: (corners[0].x + corners[2].x) / 2,
    y: (corners[0].y + corners[2].y) / 2,
  };
}

function patchedCentre(
  graph: Graph,
  id: string,
  patches: NonNullable<ReturnType<typeof publishedSelectionFlipPatches>>,
): Point {
  graph.batchUpdate(() => {
    for (const [nodeId, patch] of patches) {
      graph.updateComponent(nodeId, 'transform', patch);
    }
  });
  return centre(graph, id);
}

describe.each(['horizontal', 'vertical'] as const)(
  'publishedSelectionFlipPatches %s',
  (axis: FlipAxis) => {
    it('reflects both same-parent and cross-parent selections around the published world pivot', () => {
      const graph = createStandaloneSceneGraph();
      addRect(graph, 'root-a', { x: 10, y: 20, width: 20, height: 30 });
      expect(
        publishedSelectionFlipPatches({
          selectedIds: new Set(['root-a', 'missing']),
          graph,
          presence: null,
          axis,
        }),
      ).toBeNull();
      addRect(graph, 'root-b', { x: 90, y: 110, width: 40, height: 50 });
      const before = new Map([
        ['root-a', centre(graph, 'root-a')],
        ['root-b', centre(graph, 'root-b')],
      ]);

      const patches = publishedSelectionFlipPatches({
        selectedIds: new Set(['root-a', 'root-b']),
        graph,
        presence: null,
        axis,
      });

      expect(patches).not.toBeNull();
      expect([...patches!.keys()].sort()).toEqual(['root-a', 'root-b']);
      const afterA = patchedCentre(graph, 'root-a', patches!);
      const movedAxis = axis === 'horizontal' ? 'x' : 'y';
      expect(afterA[movedAxis]).not.toBeCloseTo(
        before.get('root-a')![movedAxis],
        8,
      );

      graph.addNode({
        ...createNode('frame', {
          transform: { x: 100, y: 200, width: 300, height: 200, rotation: 0 },
        }),
        id: 'p1',
      });
      graph.addNode({
        ...createNode('frame', {
          transform: { x: 600, y: -100, width: 300, height: 200, rotation: 0 },
        }),
        id: 'p2',
      });
      addRect(graph, 'a', { x: 10, y: 20, width: 20, height: 30 }, 'p1');
      addRect(graph, 'a2', { x: 90, y: 110, width: 40, height: 50 }, 'p1');
      addRect(graph, 'b', { x: 0, y: 30, width: 30, height: 20 }, 'p2');
      addRect(graph, 'b2', { x: 150, y: 160, width: 50, height: 40 }, 'p2');

      const crossParentPatches = publishedSelectionFlipPatches({
        selectedIds: new Set(['a', 'a2', 'b', 'b2']),
        graph,
        presence: null,
        axis,
      });

      expect(crossParentPatches).not.toBeNull();
      expect([...crossParentPatches!.keys()].sort()).toEqual([
        'a',
        'a2',
        'b',
        'b2',
      ]);
      graph.batchUpdate(() => {
        for (const [id, patch] of crossParentPatches!) {
          graph.updateComponent(id, 'transform', patch);
        }
      });
      // World hull: (110,-70)..(800,360), centre (455,145). Reflect
      // each box in that hull, then subtract its own parent's world origin.
      const expected =
        axis === 'horizontal'
          ? { a: 680, a2: 580, b: -320, b2: -490 }
          : { a: -160, a2: -270, b: 440, b2: 290 };
      const coordinate = axis === 'horizontal' ? 'x' : 'y';
      for (const id of ['a', 'a2', 'b', 'b2'] as const) {
        expect(graph.getNode(id)!.components.transform[coordinate]).toBeCloseTo(
          expected[id],
          8,
        );
      }
    });
  },
);
