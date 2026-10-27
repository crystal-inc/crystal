import fc from 'fast-check';
import { expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { nodeWorldAffine, mapAffinePoint } from '@repo/engine/geometry';
import { createFrameLockStore } from '@/features/editor/core/stores/frameLock';
import {
  setEscapeLock,
  setEnterLock,
  tryReleaseFrameLock,
} from '@/features/editor/core/operations/locks';

it('cursor boundary crossings preserve both lock directions under affine parent placement', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.integer({ min: -180, max: 180 }),
      fc.integer({ min: -60, max: 60 }),
      fc.boolean(),
      async (rotation, skew, flipHorizontal) => {
        const graph = createStandaloneSceneGraph();
        graph.addNode({
          ...createNode('frame', {
            transform: {
              x: 175,
              y: -250,
              width: 1000,
              height: 1000,
              rotation: 37,
              skew: 15,
            },
          }),
          id: 'parent',
        });
        graph.addNode(
          {
            ...createNode('frame', {
              transform: {
                x: 100,
                y: 150,
                width: 200,
                height: 100,
                rotation,
                skew,
                flipHorizontal,
              },
            }),
            id: 'frame',
          },
          'parent',
        );
        graph.addNode({ ...createNode('rect'), id: 'node' });
        const store = createFrameLockStore();
        const world = nodeWorldAffine(graph, 'frame');
        const inside = mapAffinePoint(world, { x: 100, y: 50 });
        const outside = mapAffinePoint(world, { x: -10, y: 50 });
        for (const kind of ['escape', 'enter'] as const) {
          const operation = kind === 'escape' ? setEscapeLock : setEnterLock;
          await operation(
            { nodeId: 'node', parentId: 'frame' },
            graph,
            store.getState(),
          );
          const retainAt = kind === 'escape' ? inside : outside;
          const releaseAt = kind === 'escape' ? outside : inside;
          tryReleaseFrameLock('node', store.getState(), graph, retainAt);
          expect(store.getState().isLocked('node', 'frame', kind)).toBe(true);
          tryReleaseFrameLock('node', store.getState(), graph, releaseAt);
          expect(store.getState().locks.size).toBe(0);
        }
      },
    ),
    { numRuns: 100 },
  );
});
