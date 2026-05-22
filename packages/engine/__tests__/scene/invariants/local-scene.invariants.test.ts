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
      fc.record({ kind: fc.constant('addGhost' as const), parentSlot: fc.integer({ min: -1, max: 5 }) }),
      fc.record({ kind: fc.constant('hide' as const), realSlot: fc.integer({ min: 0, max: 5 }) }),
      fc.record({ kind: fc.constant('unhide' as const), realSlot: fc.integer({ min: 0, max: 5 }) }),
      fc.record({ kind: fc.constant('override' as const), realSlot: fc.integer({ min: 0, max: 5 }) }),
      fc.record({ kind: fc.constant('releaseOverride' as const), realSlot: fc.integer({ min: 0, max: 5 }) }),
      fc.record({ kind: fc.constant('reorder' as const), realSlot: fc.integer({ min: 0, max: 5 }), idx: fc.string({ minLength: 1, maxLength: 4 }) }),
      fc.record({ kind: fc.constant('releaseReorder' as const), realSlot: fc.integer({ min: 0, max: 5 }) }),
      fc.record({ kind: fc.constant('clear' as const) }),
      fc.record({ kind: fc.constant('setEnabled' as const), value: fc.boolean() }),
    ),
    { maxLength: 20 },
  ),
});

function snapshotGraph(graph: ReturnType<typeof createStandaloneSceneGraph>): string {
  const nodes = [...graph.getAllNodes().entries()]
    .map(([id, node]) => [id, JSON.stringify(node)] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return JSON.stringify(nodes);
}

describe('LocalScene invariants (property-based)', () => {
  it.prop([setupArb])('every LocalScene write leaves the underlying SceneGraph byte-for-byte unchanged', (setup) => {
    const graph = createStandaloneSceneGraph();
    const reals: BaseNode[] = [];
    for (let i = 0; i < setup.realCount; i++) {
      const n = createNode('rect');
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
            const g = createNode('rect');
            const parent = op.parentSlot >= 0 && op.parentSlot < reals.length ? reals[op.parentSlot]!.id : null;
            local.addNode(g, parent);
            ghosts.push(g);
            break;
          }
          case 'hide': if (op.realSlot < reals.length) local.hide(reals[op.realSlot]!.id); break;
          case 'unhide': if (op.realSlot < reals.length) local.unhide(reals[op.realSlot]!.id); break;
          case 'override': if (op.realSlot < reals.length) local.override(reals[op.realSlot]!.id, { appearance: { opacity: 0.5, visible: true, locked: false, blendMode: 'normal' } }); break;
          case 'releaseOverride': if (op.realSlot < reals.length) local.releaseOverride(reals[op.realSlot]!.id); break;
          case 'reorder': if (op.realSlot < reals.length) local.reorder(reals[op.realSlot]!.id, op.idx); break;
          case 'releaseReorder': if (op.realSlot < reals.length) local.releaseReorder(reals[op.realSlot]!.id); break;
          case 'clear': local.clear(); break;
          case 'setEnabled': local.setEnabled(op.value); break;
        }
      } catch {
        // Some ops intentionally throw — that's a spec'd behavior
      }
    }

    const afterSnapshot = snapshotGraph(graph);
    if (beforeSnapshot !== afterSnapshot) {
      throw new Error('LocalScene mutated SceneGraph');
    }
  });

  it.prop([setupArb])('clear() returns LocalScene to isEmpty()', (setup) => {
    const graph = createStandaloneSceneGraph();
    const reals: BaseNode[] = [];
    for (let i = 0; i < setup.realCount; i++) {
      const n = createNode('rect');
      graph.addNode(n);
      reals.push(n);
    }
    const local = new LocalScene(graph);
    for (const op of setup.ops) {
      try {
        switch (op.kind) {
          case 'addGhost': {
            const g = createNode('rect');
            const parent = op.parentSlot >= 0 && op.parentSlot < reals.length ? reals[op.parentSlot]!.id : null;
            local.addNode(g, parent);
            break;
          }
          case 'hide': if (op.realSlot < reals.length) local.hide(reals[op.realSlot]!.id); break;
          case 'override': if (op.realSlot < reals.length) local.override(reals[op.realSlot]!.id, { appearance: { opacity: 0.5, visible: true, locked: false, blendMode: 'normal' } }); break;
          case 'reorder': if (op.realSlot < reals.length) local.reorder(reals[op.realSlot]!.id, op.idx); break;
        }
      } catch { /* ignore */ }
    }
    local.clear();
    if (!local.isEmpty()) throw new Error('LocalScene not empty after clear()');
  });
});
