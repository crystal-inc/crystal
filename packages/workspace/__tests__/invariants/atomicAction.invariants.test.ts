/**
 * Property-based invariant tests for `doc.atomic`.
 *
 * NOTE: we use vanilla `fc.assert(fc.asyncProperty(...))` instead of
 * `@fast-check/vitest`'s `it.prop` helper because `@fast-check/vitest ^0.3.0`
 * declares `vitest ^4.1.0` as a peer dep and imports internal APIs
 * (`TestRunner`) that don't exist in the 3.x line pinned by this workspace.
 * Vanilla `fc` + vitest's `it` gives the same property semantics — including
 * shrinking and seeded reproduction — without the version clash.
 * (Same pattern used in packages/engine/__tests__/scene/invariants/.)
 *
 * Invariants checked:
 *  I-A1: every top-level `doc.atomic(label, fn)` adds AT MOST one undo stack
 *        item (it may add zero when the body writes nothing at all).
 *  I-A2: `activeAtomic` is falsy after every top-level atomic resolves,
 *        regardless of nesting depth or sync/async mix.
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { WorkspaceTesting } from '../../src/testing';
import { atomicOp, type AtomicOp } from './_atomicArbitraries';
import type { WorkspaceDoc } from '../../src/design-document/WorkspaceDoc';
import type { BaseNode } from '@repo/engine/nodes';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function rect(id: string): BaseNode {
  return {
    id,
    type: 'rect',
    name: 'R',
    parentId: null,
    components: {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
    },
  };
}

/** Apply one AtomicOp against the doc. Nested ops are run inside doc.atomic. */
async function runOp(doc: WorkspaceDoc, op: AtomicOp): Promise<void> {
  const page = doc.getPages()[0]!;
  if (op.kind === 'sync-write') {
    // Use a per-op prefix to avoid id collisions across parallel fuzz cases.
    try {
      page.sceneGraph.addNode(rect(op.nodeId));
    } catch {
      // Ignore duplicate-id errors — the fuzz generator may repeat nodeIds.
    }
  } else if (op.kind === 'async-write') {
    await Promise.resolve();
    try {
      page.sceneGraph.addNode(rect(op.nodeId));
    } catch {
      // Ignore duplicate-id errors.
    }
  } else {
    // nested — reentrant atomic (inner label is a no-op; outer wins)
    await doc.atomic(op.label, async () => {
      for (const inner of op.inner) {
        await runOp(doc, inner);
      }
    });
  }
}

// ---------------------------------------------------------------------------
// Invariant tests
// ---------------------------------------------------------------------------

describe('atomic — invariants', () => {
  it(
    'I-A1: every top-level atomic adds ≤1 undo stack item; I-A2: activeAtomic resets',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.array(atomicOp, { maxLength: 5 }),
          async (ops) => {
            const doc = await WorkspaceTesting.open({
              workspaceId: `inv-${Math.random()}`,
            });

            try {
              const baseline = doc.undo.undoStackLength;
              let topLevelAtomicCount = 0;

              for (const op of ops) {
                if (op.kind === 'nested') {
                  // Top-level atomic: record baseline before, check delta after.
                  const before = doc.undo.undoStackLength;
                  await doc.atomic(op.label, async () => {
                    for (const inner of op.inner) {
                      await runOp(doc, inner);
                    }
                  });
                  const delta = doc.undo.undoStackLength - before;
                  // I-A1: at most one stack item per atomic call.
                  expect(delta).toBeLessThanOrEqual(1);
                  topLevelAtomicCount++;
                }
                // Non-nested ops are bare writes outside any atomic — they may
                // or may not produce stack items depending on the UndoManager's
                // capture timeout, so we don't constrain their delta.
              }

              // I-A1 (global): total undo delta never exceeds top-level atomic count.
              const totalDelta = doc.undo.undoStackLength - baseline;
              expect(totalDelta).toBeLessThanOrEqual(topLevelAtomicCount);

              // I-A2: after all top-level atomics resolve, no lingering active context.
              // We probe this indirectly: a second atomic on the same doc must still
              // work (it would deadlock or throw if activeAtomic were stuck).
              let probeRan = false;
              await doc.atomic('probe', () => {
                probeRan = true;
              });
              expect(probeRan).toBe(true);
            } finally {
              await doc.destroy();
            }
          },
        ),
        { numRuns: 100 },
      );
    },
  );
});
