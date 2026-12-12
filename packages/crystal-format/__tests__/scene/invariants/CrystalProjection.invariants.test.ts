import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { documentEquals } from '../../../src/model/document';
import { CrystalProjection } from '../../../src/scene/CrystalProjection';
import { fromWorkspace } from '../../../src/scene/fromWorkspace';

let counter = 0;

/**
 * One structural edit. `node` / `target` pick among the ids alive at that point of the batch
 * (modulo their count), so every generated op names a real node; `target` past the end is the
 * page root.
 */
const opArb = fc.oneof(
  fc.record({
    kind: fc.constant('move' as const),
    node: fc.nat(),
    target: fc.nat(),
    first: fc.boolean(),
  }),
  fc.record({ kind: fc.constant('remove' as const), node: fc.nat() }),
  fc.record({ kind: fc.constant('insert' as const), target: fc.nat() }),
  fc.record({ kind: fc.constant('update' as const), node: fc.nat() }),
);

/** A batch of edits that the scene graph raises as one change batch. */
const batchesArb = fc.array(fc.array(opArb, { minLength: 1, maxLength: 8 }), {
  minLength: 1,
  maxLength: 4,
});

function addFrame(
  graph: SceneGraphLike,
  parents: Map<string, string | null>,
  id: string,
  parentId: string | null,
  first = false,
): void {
  const node = createNode('frame', {
    transform: { x: 0, y: 0, width: 10, height: 10 },
  });
  node.id = id;
  node.name = id;
  graph.addNode(node, parentId, first ? 0 : undefined);
  parents.set(id, parentId);
}

/** `id` and every node below it, read from the test's own parent map. */
function subtree(parents: Map<string, string | null>, id: string): Set<string> {
  const ids = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const [child, parent] of parents)
      if (parent !== null && ids.has(parent) && !ids.has(child)) {
        ids.add(child);
        grew = true;
      }
  }
  return ids;
}

it.prop([batchesArb], { numRuns: 60 })(
  'after any batched moves, removes and inserts the projection equals a fresh projection of the doc',
  async (batches) => {
    for (const backend of ['yjs', 'compact'] as const) {
      const doc = await WorkspaceTesting.open({
        workspaceId: `projection-inv-${counter++}`,
        backend,
      });
      const projection = CrystalProjection.attach(doc);
      try {
        const graph = doc.getPages()[0]!.sceneGraph;
        // The page as the test sees it, current even mid-batch (when the graph's own child
        // lists may still be pre-batch).
        const parents = new Map<string, string | null>();
        // a(b(c(d)), e), f(g): deep enough for a subtree to escape a removed ancestor.
        for (const [id, parent] of [
          ['a', null],
          ['b', 'a'],
          ['c', 'b'],
          ['d', 'c'],
          ['e', 'a'],
          ['f', null],
          ['g', 'f'],
        ] as const)
          addFrame(graph, parents, id, parent);
        let fresh = 0;
        for (const batch of batches) {
          graph.batchUpdate(() => {
            for (const op of batch) {
              const ids = [...parents.keys()];
              if (op.kind === 'insert') {
                const parent = ids[op.target % (ids.length + 1)] ?? null;
                addFrame(graph, parents, `n${fresh++}`, parent);
                continue;
              }
              if (ids.length === 0) continue;
              const id = ids[op.node % ids.length]!;
              if (op.kind === 'update') {
                graph.updateComponent(id, 'transform', { x: fresh++ });
              } else if (op.kind === 'remove') {
                graph.removeNode(id);
                for (const gone of subtree(parents, id)) parents.delete(gone);
              } else {
                const target = ids[op.target % (ids.length + 1)] ?? null;
                if (target !== null && subtree(parents, id).has(target))
                  continue;
                graph.moveNode(id, target, op.first ? 0 : undefined);
                parents.set(id, target);
              }
            }
          });
          expect(documentEquals(projection.current(), fromWorkspace(doc))).toBe(
            true,
          );
        }
      } finally {
        projection.destroy();
        await doc.destroy();
      }
    }
  },
);
