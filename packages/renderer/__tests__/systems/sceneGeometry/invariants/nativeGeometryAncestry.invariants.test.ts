import { it, fc } from '@fast-check/vitest';
import { expect } from 'vitest';
import * as Y from 'yjs';
import { createTestNode } from '@repo/engine/testing';
import { SceneGraph, SYS_ID, SYS_PARENT_ID } from '@repo/engine/scene';
import {
  SceneGeometryProjection,
  type GeometryReadView,
} from '../../../../src/systems/SceneGeometryProjection';
import {
  collectGeometryInvalidation,
  graphGeometryRead,
} from '../../../../src/systems/sceneGeometry/readPlan';

it.prop({
  parents: fc.array(fc.nat(), { minLength: 1, maxLength: 40 }),
  seeds: fc.array(fc.nat(), { maxLength: 80 }),
  reversed: fc.boolean(),
  damaged: fc.constantFrom('none', 'missing-parent', 'header-alias'),
})(
  'matches the scalar reader for affected order and scope across forests and raw headers',
  ({ parents, seeds, reversed, damaged }) => {
    const doc = new Y.Doc();
    const nodes = doc.getMap<Y.Map<unknown>>('nodes');
    const graph = new SceneGraph(doc, nodes, {});
    const ids = parents.map((_, index) => `node-${index}`);
    try {
      graph.batchUpdate(() => {
        for (let index = 0; index < ids.length; index++) {
          const node = createTestNode('frame');
          node.id = ids[index]!;
          const choice = parents[index]! % (index + 1);
          graph.addNode(node, choice === index ? null : ids[choice]!);
        }
      });
      if (damaged !== 'none') {
        const id = ids[parents[0]! % ids.length]!;
        nodes
          .get(id)!
          .set(damaged === 'header-alias' ? SYS_ID : SYS_PARENT_ID, 'missing');
      }
      const selected = seeds.map((seed) => ids[seed % ids.length]!);
      if (reversed) selected.reverse();
      const native = graphGeometryRead(graph);
      // Same reader answers, no construction provenance: the original scalar
      // traversal remains an independent oracle, including Set insertion order.
      const scalar: GeometryReadView = { ...native };
      expect([...collectGeometryInvalidation(native, selected)]).toEqual([
        ...collectGeometryInvalidation(scalar, selected),
      ]);
      const project = (read: GeometryReadView) => {
        const stages: string[][] = [];
        const result = new SceneGeometryProjection({
          stages: [
            {
              name: 'observe-scope',
              project({ affectedIds }) {
                stages.push([...affectedIds]);
                return new Map();
              },
            },
          ],
        }).project(read, { invalidatedIds: selected });
        return { result, stages };
      };
      expect(project(native)).toEqual(project(scalar));
    } finally {
      graph.destroy();
      doc.destroy();
    }
  },
);
