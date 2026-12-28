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
          // Some ops intentionally throw. That's a spec'd behavior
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

  it.prop([
    fc.array(
      fc.record({
        kind: fc.constantFrom(
          'ghost',
          'remove',
          'hide',
          'unhide',
          'override',
          'replace',
          'releaseOverride',
          'reparent',
          'releaseReparent',
          'clear',
          'edit',
          'delete',
        ),
        owner: fc.constantFrom('layout', 'preview', 'remote'),
        node: fc.integer({ min: 0, max: 7 }),
        parent: fc.integer({ min: 0, max: 7 }),
        width: fc.integer({ min: 1, max: 9 }),
        batched: fc.boolean(),
      }),
      { maxLength: 40 },
    ),
  ])(
    'a remembered read is the read made afresh, after any change by any owner',
    (ops) => {
      const graph = createStandaloneSceneGraph();
      // The last two never enter the graph: they exist only as ghosts.
      const nodes = Array.from({ length: 8 }, () => createNode('frame'));
      for (const node of nodes.slice(0, 6)) graph.addNode(node);
      const local = new LocalScene(graph);
      const fresh = Symbol('no owner: this read merges every time');
      const check = (when: string) => {
        for (const { id } of nodes) {
          const seen = [
            local.getEffectiveNode(id),
            local.getEffectiveParent(id),
          ];
          const wanted = [
            local.getEffectiveNodeExcluding(id, fresh),
            local.getEffectiveParentExcluding(id, fresh),
          ];
          if (JSON.stringify(seen) !== JSON.stringify(wanted))
            throw new Error(`stale read of ${id} after ${when}`);
        }
      };
      for (const { kind, owner, batched, width, ...at } of ops) {
        const { id } = nodes[at.node]!;
        const parentId = nodes[at.parent]!.id;
        const view = local.forOwner(
          owner,
          owner === 'layout' ? { role: 'derived-background' } : undefined,
        );
        const run = () => {
          const patch = { transform: { width } };
          if (kind === 'ghost') view.addGhost(nodes[at.node]!, parentId);
          else if (kind === 'remove') view.remove(id);
          else if (kind === 'hide') view.setHidden(id, true);
          else if (kind === 'unhide') view.setHidden(id, false);
          else if (kind === 'override') view.overrideNode(id, patch);
          else if (kind === 'replace') view.replaceOverride(id, patch);
          else if (kind === 'releaseOverride') view.releaseOverride(id);
          else if (kind === 'reparent' && local.getEffectiveNode(parentId))
            view.reparent(id, parentId);
          else if (kind === 'releaseReparent') view.releaseReparent(id);
          else if (kind === 'edit' && graph.getNode(id))
            graph.updateComponent(id, 'transform', { height: width });
          else if (kind === 'delete' && graph.getNode(id)) graph.removeNode(id);
          check(kind);
        };
        if (kind === 'clear') view.clear();
        else if (batched) view.batch(run);
        else run();
        check(kind);
      }
    },
  );
});
