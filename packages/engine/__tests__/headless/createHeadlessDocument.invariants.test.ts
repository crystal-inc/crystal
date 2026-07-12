import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { createHeadlessDocument } from '@repo/engine/headless';
import { createNode } from '@repo/engine/nodes';
import { arbHeadlessMutationBatch } from './_arbitraries';

describe('HeadlessDocument invariants', () => {
  it('two documents never share graph, variables, observers, or disposal', () => {
    fc.assert(
      fc.property(arbHeadlessMutationBatch, ({ leftNodeId, rightNodeId, leftSetId, rightSetId }) => {
        const left = createHeadlessDocument();
        let right: ReturnType<typeof createHeadlessDocument> | undefined;
        const leftGraphObserver = vi.fn();
        const rightGraphObserver = vi.fn();
        const leftVariablesObserver = vi.fn();
        const rightVariablesObserver = vi.fn();

        try {
          right = createHeadlessDocument();
          left.graph.subscribeAll(leftGraphObserver);
          right.graph.subscribeAll(rightGraphObserver);
          left.variables.subscribe(leftVariablesObserver);
          right.variables.subscribe(rightVariablesObserver);
          left.graph.addNode({ ...createNode('rect'), id: leftNodeId });
          left.variables.addSet({ id: leftSetId, name: leftSetId, variables: {} });

          expect(left.graph).not.toBe(right.graph);
          expect(left.variables).not.toBe(right.variables);
          expect(right.graph.getNode(leftNodeId)).toBeUndefined();
          expect(right.variables.getSet(leftSetId)).toBeUndefined();
          expect(leftGraphObserver).toHaveBeenCalledOnce();
          expect(leftVariablesObserver).toHaveBeenCalledOnce();
          expect(rightGraphObserver).not.toHaveBeenCalled();
          expect(rightVariablesObserver).not.toHaveBeenCalled();

          left.dispose();
          right.graph.addNode({ ...createNode('rect'), id: rightNodeId });
          right.variables.addSet({ id: rightSetId, name: rightSetId, variables: {} });

          expect(left.disposed).toBe(true);
          expect(right.disposed).toBe(false);
          expect(right.graph.getNode(rightNodeId)).toBeDefined();
          expect(right.variables.getSet(rightSetId)).toBeDefined();
          expect(leftGraphObserver).toHaveBeenCalledOnce();
          expect(leftVariablesObserver).toHaveBeenCalledOnce();
          expect(rightGraphObserver).toHaveBeenCalledOnce();
          expect(rightVariablesObserver).toHaveBeenCalledOnce();
        } finally {
          try {
            left.dispose();
          } finally {
            right?.dispose();
          }
        }
      }),
    );
  });
});
