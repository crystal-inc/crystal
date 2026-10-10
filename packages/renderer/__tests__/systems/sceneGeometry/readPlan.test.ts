import { expect, it } from 'vitest';
import * as Y from 'yjs';
import { SceneGraph, TRANSFORM_X } from '@repo/engine/scene';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { markCurrentFlexFractionalTransform } from '../../../src/systems/sceneGeometry/types';
import {
  graphGeometryRead,
  mergeDesiredGeometry,
  writeGeometryPlan,
} from '../../../src/systems/sceneGeometry/readPlan';

it('publishes a geometry plan once, with every sibling already at its final position', () => {
  const graph = createStandaloneSceneGraph();
  try {
    const ids = Array.from({ length: 32 }, (_, i) => `rect-${i}`);
    graph.batchUpdate(() => {
      ids.forEach((id) => {
        const node = createTestNode('rect');
        node.id = id;
        graph.addNode(node);
      });
    });
    const snapshots: number[][] = [];
    const unsubscribe = graph.subscribeAll(() => {
      snapshots.push(
        ids.map((id) => graph.getNode(id)!.components.transform.x),
      );
    });
    const final = ids.map((_, i) => 100 + i);
    writeGeometryPlan(
      graph,
      new Map(
        ids.map((id, i) => [
          id,
          {
            transform: {
              ...graph.getNode(id)!.components.transform,
              x: final[i]!,
              y: 200 + i,
            },
          },
        ]),
      ),
    );
    unsubscribe();
    expect(snapshots).toEqual([final]);
    expect(ids.map((id) => graph.getNode(id)!.components.transform.y)).toEqual(
      ids.map((_, i) => 200 + i),
    );
  } finally {
    graph.destroy();
  }
});

it('reconciles a desired geometry transform without rewriting its unchanged fields', () => {
  const doc = new Y.Doc();
  const nodes = doc.getMap<Y.Map<unknown>>('nodes');
  const graph = new SceneGraph(doc, nodes, {});
  try {
    const node = createTestNode('rect');
    graph.addNode(node);
    const changes: string[][] = [];
    nodes
      .get(node.id)!
      .observe((event) => changes.push([...event.keysChanged]));
    const plan = new Map([
      [node.id, { transform: { ...node.components.transform, x: 200 } }],
    ]);
    graph.batchUpdate(() => {
      writeGeometryPlan(graph, plan);
      // Reconciliation must read the preceding same-transaction write.
      writeGeometryPlan(graph, plan);
    });
    expect(changes).toEqual([[TRANSFORM_X]]);
    expect(graph.getNode(node.id)!.components.transform.x).toBe(200);
    writeGeometryPlan(graph, plan);
    expect(changes).toHaveLength(1);
    // Authored setters keep their explicit-write contract.
    graph.updateComponent(node.id, 'transform', { x: 200 });
    expect(changes).toHaveLength(2);
  } finally {
    graph.destroy();
    doc.destroy();
  }
});

it.each([false, true])(
  'reconciles using canonical precision (preserve fraction: %s)',
  (preserve) => {
    const graph = createStandaloneSceneGraph();
    try {
      const node = createTestNode('rect', {
        transform: {
          x: 0.25,
          y: 10.5,
          width: 12.5,
          height: 0.2,
          rotation: 30,
          skew: 3,
          flipHorizontal: true,
        },
      });
      graph.addNode(node);
      const exact = {
        ...node.components.transform,
        x: 0.25,
        y: 10.5,
        width: 12.5,
        height: 0.2,
      };
      graph.updateComponent(node.id, 'transform', exact, {
        preserveFractionalTransform: true,
      });
      const patch = { transform: { ...exact, rotation: 390 } };
      writeGeometryPlan(
        graph,
        new Map([
          [
            node.id,
            preserve ? markCurrentFlexFractionalTransform(patch) : patch,
          ],
        ]),
      );
      expect(graph.getNode(node.id)!.components.transform).toEqual({
        ...exact,
        x: preserve ? 0.25 : 0,
        y: preserve ? 10.5 : 11,
        width: preserve ? 12.5 : 13,
        height: preserve ? 0.2 : 1,
      });
      const before = graph.getNode(node.id);
      expect(() =>
        writeGeometryPlan(
          graph,
          new Map([
            [
              node.id,
              {
                transform: { ...node.components.transform, x: 200, skew: 90 },
              },
            ],
          ]),
        ),
      ).toThrow();
      expect(graph.getNode(node.id)).toEqual(before);
    } finally {
      graph.destroy();
    }
  },
);

it.each([
  [false, true, 12.25],
  [true, false, 12],
] as const)(
  'honors same-number Flex precision changes (%s → %s)',
  (previousFraction, desiredFraction, persistedWidth) => {
    const graph = createStandaloneSceneGraph();
    try {
      const node = createTestNode('rect', { transform: { width: 10 } });
      graph.addNode(node);
      const current = {
        transform: { ...node.components.transform, width: 12.25 },
      };
      const desired = {
        transform: { ...node.components.transform, width: 12.25 },
      };
      const result = mergeDesiredGeometry(
        graphGeometryRead(graph),
        new Map([
          [
            node.id,
            previousFraction
              ? markCurrentFlexFractionalTransform(current)
              : current,
          ],
        ]),
        new Map([
          [
            node.id,
            desiredFraction
              ? markCurrentFlexFractionalTransform(desired)
              : desired,
          ],
        ]),
      );
      writeGeometryPlan(graph, result);
      expect(graph.getNode(node.id)!.components.transform.width).toBe(
        persistedWidth,
      );
    } finally {
      graph.destroy();
    }
  },
);
