import { describe } from 'vitest';
import { it, fc } from '@fast-check/vitest';
import { LocalScene } from '../../../src/scene/LocalScene';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '../../../src/nodes/factory';
import type { BaseNode } from '../../../src/nodes/types';

const setupArb = fc.record({
  realCount: fc.integer({ min: 1, max: 6 }),
  opCount: fc.integer({ min: 0, max: 20 }),
  ops: fc.array(
    fc.oneof(
      fc.record({
        kind: fc.constant('addGhost' as const),
        parentSlot: fc.integer({ min: -1, max: 5 }),
      }),
      fc.record({
        kind: fc.constant('hide' as const),
        realSlot: fc.integer({ min: 0, max: 5 }),
      }),
      fc.record({
        kind: fc.constant('unhide' as const),
        realSlot: fc.integer({ min: 0, max: 5 }),
      }),
      fc.record({
        kind: fc.constant('override' as const),
        realSlot: fc.integer({ min: 0, max: 5 }),
      }),
      fc.record({
        kind: fc.constant('releaseOverride' as const),
        realSlot: fc.integer({ min: 0, max: 5 }),
      }),
      fc.record({
        kind: fc.constant('reorder' as const),
        realSlot: fc.integer({ min: 0, max: 5 }),
        idx: fc.string({ minLength: 1, maxLength: 4 }),
      }),
      fc.record({
        kind: fc.constant('releaseReorder' as const),
        realSlot: fc.integer({ min: 0, max: 5 }),
      }),
      fc.record({ kind: fc.constant('clear' as const) }),
    ),
    { maxLength: 20 },
  ),
});

function snapshotGraph(
  graph: ReturnType<typeof createStandaloneSceneGraph>,
): string {
  const nodes = [...graph.getAllNodes().entries()]
    .map(([id, node]) => [id, JSON.stringify(node)] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return JSON.stringify(nodes);
}

describe('LocalScene invariants (property-based)', () => {
  it.prop([setupArb])(
    'every LocalScene write leaves the underlying SceneGraph byte-for-byte unchanged',
    (setup) => {
      const graph = createStandaloneSceneGraph();
      const reals: BaseNode[] = [];
      for (let i = 0; i < setup.realCount; i++) {
        const n = createNode('rect', {
          transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
        });
        graph.addNode(n);
        reals.push(n);
      }
      const beforeSnapshot = snapshotGraph(graph);

      const local = new LocalScene(graph);
      const ghosts: BaseNode[] = [];
      for (const op of setup.ops) {
        try {
          switch (op.kind) {
            case 'addGhost': {
              const g = createNode('rect', {
                transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
              });
              const parent =
                op.parentSlot >= 0 && op.parentSlot < reals.length
                  ? reals[op.parentSlot]!.id
                  : null;
              local.forOwner('test').addGhost(g, parent);
              ghosts.push(g);
              break;
            }
            case 'hide':
              if (op.realSlot < reals.length)
                local.forOwner('test').setHidden(reals[op.realSlot]!.id, true);
              break;
            case 'unhide':
              if (op.realSlot < reals.length)
                local.forOwner('test').setHidden(reals[op.realSlot]!.id, false);
              break;
            case 'override':
              if (op.realSlot < reals.length)
                local.forOwner('test').overrideNode(reals[op.realSlot]!.id, {
                  appearance: {
                    opacity: 0.5,
                    visible: true,
                    locked: false,
                    blendMode: 'normal',
                  },
                });
              break;
            case 'releaseOverride':
              if (op.realSlot < reals.length)
                local.forOwner('test').releaseOverride(reals[op.realSlot]!.id);
              break;
            case 'reorder':
              if (op.realSlot < reals.length)
                local.forOwner('test').reorder(reals[op.realSlot]!.id, op.idx);
              break;
            case 'releaseReorder':
              if (op.realSlot < reals.length)
                local.forOwner('test').releaseReorder(reals[op.realSlot]!.id);
              break;
            case 'clear':
              local.forOwner('test').clear();
              break;
          }
        } catch {
          // Some ops intentionally throw — that's a spec'd behavior
        }
        // The map is the stream, keyed: same nodes (by identity), same order.
        const streamed = [...local.getEffectiveNodes()];
        const mapped = [...local.getEffectiveNodeMap()];
        if (
          mapped.length !== streamed.length ||
          mapped.some(
            ([id, node], index) =>
              node !== streamed[index] || id !== streamed[index]!.id,
          )
        )
          throw new Error('getEffectiveNodeMap differs from getEffectiveNodes');
      }

      const afterSnapshot = snapshotGraph(graph);
      if (beforeSnapshot !== afterSnapshot) {
        throw new Error('LocalScene mutated SceneGraph');
      }
    },
  );

  it.prop([setupArb])('clear() returns LocalScene to isEmpty()', (setup) => {
    const graph = createStandaloneSceneGraph();
    const reals: BaseNode[] = [];
    for (let i = 0; i < setup.realCount; i++) {
      const n = createNode('rect', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      });
      graph.addNode(n);
      reals.push(n);
    }
    const local = new LocalScene(graph);
    for (const op of setup.ops) {
      try {
        switch (op.kind) {
          case 'addGhost': {
            const g = createNode('rect', {
              transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
            });
            const parent =
              op.parentSlot >= 0 && op.parentSlot < reals.length
                ? reals[op.parentSlot]!.id
                : null;
            local.forOwner('test').addGhost(g, parent);
            break;
          }
          case 'hide':
            if (op.realSlot < reals.length)
              local.forOwner('test').setHidden(reals[op.realSlot]!.id, true);
            break;
          case 'override':
            if (op.realSlot < reals.length)
              local.forOwner('test').overrideNode(reals[op.realSlot]!.id, {
                appearance: {
                  opacity: 0.5,
                  visible: true,
                  locked: false,
                  blendMode: 'normal',
                },
              });
            break;
          case 'reorder':
            if (op.realSlot < reals.length)
              local.forOwner('test').reorder(reals[op.realSlot]!.id, op.idx);
            break;
        }
      } catch {
        /* ignore */
      }
    }
    local.forOwner('test').clear();
    if (!local.isEmpty()) throw new Error('LocalScene not empty after clear()');
  });
});
