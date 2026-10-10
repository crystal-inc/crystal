import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '../../../src/testing';

const operation = fc.record({
  kind: fc.constantFrom('move', 'recreate', 'reverse'),
  id: fc.integer({ min: 0, max: 15 }),
  parent: fc.constantFrom(null, 'a', 'b'),
  index: fc.option(fc.integer({ min: 0, max: 20 }), { nil: undefined }),
});

it.prop([fc.array(operation, { minLength: 1, maxLength: 120 })], {
  numRuns: 80,
})(
  'batched sibling edits preserve the same order as individually observed edits',
  (ops) => {
    const direct = createStandaloneSceneGraph();
    const batched = createStandaloneSceneGraph();
    const parents = [null, 'a', 'b'];
    const node = (type: 'frame' | 'rect', id: string) => {
      const value = createTestNode(type);
      value.id = id;
      return value;
    };
    try {
      for (const graph of [direct, batched]) {
        graph.batchUpdate(() => {
          for (const id of ['a', 'b']) graph.addNode(node('frame', id));
          for (let id = 0; id < 16; id++)
            graph.addNode(node('rect', `r-${id}`));
        });
      }
      // Multiple transactions also exercise invalidation of the previous bucket.
      for (let start = 0; start < ops.length; start += 20) {
        const apply: ((graph: typeof direct) => void)[] = [];
        for (const op of ops.slice(start, start + 20)) {
          const id = `r-${op.id}`;
          const parent = op.parent;
          if (op.kind === 'reverse' && parent !== null) {
            const order = [...direct.getChildIds(parent)].reverse();
            apply.push((graph) => graph.reorderChildren(parent, order));
          } else if (op.kind === 'recreate') {
            apply.push((graph) => {
              graph.removeNodeOnly(id);
              graph.addNode(node('rect', id), parent, op.index);
            });
          } else {
            apply.push((graph) => graph.moveNode(id, parent, op.index));
          }
          apply[apply.length - 1]!(direct);
        }
        batched.batchUpdate(() => {
          for (const edit of apply) edit(batched);
        });
        for (const parent of parents) {
          expect(batched.getChildIds(parent)).toEqual(
            direct.getChildIds(parent),
          );
        }
        for (let id = 0; id < 16; id++) {
          expect(batched.getNode(`r-${id}`)?.parentId).toBe(
            direct.getNode(`r-${id}`)?.parentId,
          );
        }
      }
    } finally {
      direct.destroy();
      batched.destroy();
    }
  },
);
