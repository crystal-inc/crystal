/**
 * Edge-case coverage for `doc.atomic`.
 *
 * Tests are grouped by category:
 *   A — Deep nesting (N levels of reentrant inner atomics)
 *   B — Error paths (throws at various depths, async rejection)
 *   C — Queue serialization (ordering, failure isolation, undo interplay)
 *   D — Observer / subscriber behavior
 *   E — Rollback fidelity (exact prior-state restoration)
 *   F — ActionQueue stress (high-volume sequential and burst)
 */

import { describe, it, expect } from 'vitest';
import { WorkspaceTesting } from '../src/testing';
import { AtomicError } from '../src/atomic/AtomicError';
import type { BaseNode } from '@repo/engine/nodes';
import { maybeAbsorbAfterPlace } from '@repo/engine/operations';
import { WorkspaceActionRunner } from '../src/mutations';

// ---------------------------------------------------------------------------
// Shared fixture helper
// ---------------------------------------------------------------------------

function rect(id: string): BaseNode {
  return {
    id,
    type: 'rect',
    name: 'R',
    parentId: null,
    components: {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
      appearance: {
        opacity: 1,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
    },
  };
}

function section(id: string): BaseNode {
  return {
    ...rect(id),
    type: 'section',
    name: 'Section',
  };
}

// ---------------------------------------------------------------------------
// Category A — Deep nesting
// ---------------------------------------------------------------------------

describe('doc.atomic — Category A: Deep nesting', () => {
  it('A1: N=10 sync-nested reentrant atomics produce exactly 1 stack item labeled "A"', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'edge-a1' });
    const page = doc.getPages()[0]!;

    // Recursively nest 10 levels deep, each writing a node.
    async function nest(depth: number, label: string): Promise<void> {
      page.sceneGraph.addNode(rect(`a1-node-${depth}`));
      if (depth < 10) {
        await doc.atomic(`level-${depth + 1}`, () => nest(depth + 1, label));
      }
    }

    await doc.atomic('A', () => nest(1, 'A'));

    expect(doc.undo.undoStackLength).toBe(1);
    expect(doc.undo.peekUndoLabel()).toBe('A');
    // All 10 nodes should be present
    for (let i = 1; i <= 10; i++) {
      expect(page.sceneGraph.getNode(`a1-node-${i}`)).toBeDefined();
    }
    await doc.destroy();
  });

  it('A2: N=10 async-nested reentrant atomics (await at each level) produce exactly 1 stack item labeled "A"', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'edge-a2' });
    const page = doc.getPages()[0]!;

    async function nest(depth: number): Promise<void> {
      await Promise.resolve(); // async yield at each level
      page.sceneGraph.addNode(rect(`a2-node-${depth}`));
      if (depth < 10) {
        await doc.atomic(`level-${depth + 1}`, () => nest(depth + 1));
      }
    }

    await doc.atomic('A', () => nest(1));

    expect(doc.undo.undoStackLength).toBe(1);
    expect(doc.undo.peekUndoLabel()).toBe('A');
    for (let i = 1; i <= 10; i++) {
      expect(page.sceneGraph.getNode(`a2-node-${i}`)).toBeDefined();
    }
    await doc.destroy();
  });

  it('A3: mixed sync/async nesting (alternating) produces exactly 1 stack item labeled "A"', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'edge-a3' });
    const page = doc.getPages()[0]!;

    // Level 1: async, Level 2: sync, Level 3: async, Level 4: sync, Level 5: async
    async function nestLevel1(): Promise<void> {
      await Promise.resolve();
      page.sceneGraph.addNode(rect('a3-n1'));
      await doc.atomic('level-2', () => nestLevel2());
    }
    function nestLevel2(): void {
      page.sceneGraph.addNode(rect('a3-n2'));
      void doc.atomic('level-3', () => nestLevel3());
    }
    async function nestLevel3(): Promise<void> {
      await Promise.resolve();
      page.sceneGraph.addNode(rect('a3-n3'));
      await doc.atomic('level-4', () => nestLevel4());
    }
    function nestLevel4(): void {
      page.sceneGraph.addNode(rect('a3-n4'));
      void doc.atomic('level-5', async () => {
        await Promise.resolve();
        page.sceneGraph.addNode(rect('a3-n5'));
      });
    }

    await doc.atomic('A', () => nestLevel1());

    expect(doc.undo.undoStackLength).toBe(1);
    expect(doc.undo.peekUndoLabel()).toBe('A');
    expect(page.sceneGraph.getNode('a3-n1')).toBeDefined();
    expect(page.sceneGraph.getNode('a3-n2')).toBeDefined();
    expect(page.sceneGraph.getNode('a3-n3')).toBeDefined();
    expect(page.sceneGraph.getNode('a3-n4')).toBeDefined();
    expect(page.sceneGraph.getNode('a3-n5')).toBeDefined();
    await doc.destroy();
  });
});

// ---------------------------------------------------------------------------
// Category B — Error paths
// ---------------------------------------------------------------------------

describe('doc.atomic — Category B: Error paths', () => {
  it('B4: inner throws (not caught by outer) — all writes from outer AND inner are reverted', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'edge-b4' });
    const page = doc.getPages()[0]!;

    await expect(
      doc.atomic('outer', async () => {
        // Outer writes BEFORE calling inner
        page.sceneGraph.addNode(rect('b4-outer-pre'));
        // Inner throws — since inner is reentrant, no separate rollback;
        // the throw propagates to outer's runAtomic which does ctx.rollback()
        await doc.atomic('inner', () => {
          page.sceneGraph.addNode(rect('b4-inner'));
          throw new Error('inner-boom');
        });
        // This line is never reached
        page.sceneGraph.addNode(rect('b4-outer-post'));
      }),
    ).rejects.toBeInstanceOf(AtomicError);

    expect(page.sceneGraph.getNode('b4-outer-pre')).toBeUndefined();
    expect(page.sceneGraph.getNode('b4-inner')).toBeUndefined();
    expect(page.sceneGraph.getNode('b4-outer-post')).toBeUndefined();
    expect(doc.undo.undoStackLength).toBe(0);
    await doc.destroy();
  });

  it('B5: inner throws but outer catches — inner writes are NOT reverted (they belong to outer context)', async () => {
    /**
     * DOCUMENTED CURRENT BEHAVIOR:
     * When a reentrant inner atomic throws and the outer catches it,
     * the inner's writes are NOT rolled back — they flow into the outer atomic's
     * context. Only if the outer also throws do all writes get rolled back.
     * This is because reentrant inner calls bypass the queue and run fn()
     * directly with no separate AtomicContext — so their writes are part of
     * the outer's Yjs transaction window.
     */
    const doc = await WorkspaceTesting.open({ workspaceId: 'edge-b5' });
    const page = doc.getPages()[0]!;

    await doc.atomic('outer', async () => {
      page.sceneGraph.addNode(rect('b5-outer-pre'));
      try {
        await doc.atomic('inner', () => {
          page.sceneGraph.addNode(rect('b5-inner'));
          throw new Error('inner-boom');
        });
      } catch {
        // Swallow the error — outer continues
      }
      // Outer continues after catching
      page.sceneGraph.addNode(rect('b5-outer-post'));
    });

    // Outer committed: all nodes (including inner's) should be present
    expect(page.sceneGraph.getNode('b5-outer-pre')).toBeDefined();
    expect(page.sceneGraph.getNode('b5-inner')).toBeDefined();
    expect(page.sceneGraph.getNode('b5-outer-post')).toBeDefined();
    expect(doc.undo.undoStackLength).toBe(1);
    expect(doc.undo.peekUndoLabel()).toBe('outer');
    await doc.destroy();
  });

  it('B5b: rollback installs a stopCapturing boundary — subsequent tracked write does NOT coalesce into the pre-atomic stack item', async () => {
    // Contract: after ANY atomic rolls back, the next tracked write that
    // lands inside Y.UndoManager's `captureTimeout` window must open its
    // own undo stack item — NOT merge into whatever was the top of stack
    // BEFORE the rolled-back atomic ran. The bug class this guards against
    // is "rollback leaves `lastChange` pointing at the rolled-back writes,
    // so the merge-with-last-change window stays open and the next tracked
    // write coalesces into the old pre-atomic top-of-stack item".
    //
    // The check is intentionally agnostic about *what* fails the atomic or
    // *what* the surrounding writes look like — it asserts only the
    // boundary invariant: rollback ⇒ subsequent stack-item is distinct.
    const doc = await WorkspaceTesting.open({ workspaceId: 'edge-b5b' });
    const page = doc.getPages()[0]!;

    // Establish a pre-atomic stack item via an unrelated successful action.
    await doc.atomic('pre-rollback action', () => {
      page.sceneGraph.addNode(rect('b5b-pre'));
    });
    const preDepth = doc.undo.undoStackLength;
    expect(preDepth).toBeGreaterThan(0);

    // Run an atomic that rolls back (any failure path — using an explicit
    // throw to keep the test focused on the boundary contract, not on the
    // failure source). Wrapped in expect().rejects so the failure is the
    // test path, not a test crash.
    await expect(
      doc.atomic('rolled-back action', () => {
        page.sceneGraph.addNode(rect('b5b-rolled'));
        throw new Error('rollback-trigger');
      }),
    ).rejects.toBeInstanceOf(AtomicError);

    // After rollback the rolled-back writes are gone, stack depth is back
    // to `preDepth`. This is the existing rollback contract (covered by B6).
    expect(doc.undo.undoStackLength).toBe(preDepth);

    // Now the boundary check: an immediate tracked write (well within
    // Y.UndoManager's 500ms captureTimeout window) MUST produce a new
    // stack item, not coalesce into the pre-atomic action.
    await doc.atomic('post-rollback action', () => {
      page.sceneGraph.addNode(rect('b5b-post'));
    });

    expect(doc.undo.undoStackLength).toBe(preDepth + 1);

    // And the previous undo entry is still recoverable in isolation:
    // undoing the post-rollback action should leave the pre-atomic node
    // alive (proof the two writes did NOT merge into one stack item).
    doc.undo.undo();
    expect(page.sceneGraph.getNode('b5b-post')).toBeUndefined();
    expect(page.sceneGraph.getNode('b5b-pre')).toBeDefined();
    await doc.destroy();
  });

  it('B6: multiple writes then mid-fn throw — ALL writes reverted on rollback', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'edge-b6' });
    const page = doc.getPages()[0]!;

    await expect(
      doc.atomic('multi-write-throw', async () => {
        page.sceneGraph.addNode(rect('b6-nodeA'));
        page.sceneGraph.addNode(rect('b6-nodeB'));
        throw new Error('mid-fn boom');
      }),
    ).rejects.toBeInstanceOf(AtomicError);

    expect(page.sceneGraph.getNode('b6-nodeA')).toBeUndefined();
    expect(page.sceneGraph.getNode('b6-nodeB')).toBeUndefined();
    expect(doc.undo.undoStackLength).toBe(0);
    await doc.destroy();
  });

  it('B7: async fn rejects before any write — AtomicError thrown, no writes on stack', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'edge-b7' });

    await expect(
      doc.atomic('reject-early', async () => {
        await Promise.reject(new Error('boom'));
        // unreachable
      }),
    ).rejects.toBeInstanceOf(AtomicError);

    expect(doc.undo.undoStackLength).toBe(0);
    await doc.destroy();
  });

  it('B8: AtomicError.cause is the original thrown error', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'edge-b8' });
    const originalError = new Error('original cause');

    let caught: unknown;
    try {
      await doc.atomic('labeled', () => {
        throw originalError;
      });
    } catch (e) {
      caught = e;
    }

    expect(caught).toBeInstanceOf(AtomicError);
    expect((caught as AtomicError).cause).toBe(originalError);
    expect((caught as AtomicError).label).toBe('labeled');
    expect((caught as AtomicError).rolledBack).toBe(true);
    await doc.destroy();
  });
});

// ---------------------------------------------------------------------------
// Category C — Queue serialization
// ---------------------------------------------------------------------------

describe('doc.atomic — Category C: Queue serialization', () => {
  it('C9: Promise.all with N=5 atomics — all complete, each its own stack item, undoStackLength === 5', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'edge-c9' });
    const page = doc.getPages()[0]!;

    await Promise.all([
      doc.atomic('c9-A', async () => {
        page.sceneGraph.addNode(rect('c9-a'));
      }),
      doc.atomic('c9-B', async () => {
        page.sceneGraph.addNode(rect('c9-b'));
      }),
      doc.atomic('c9-C', async () => {
        page.sceneGraph.addNode(rect('c9-c'));
      }),
      doc.atomic('c9-D', async () => {
        page.sceneGraph.addNode(rect('c9-d'));
      }),
      doc.atomic('c9-E', async () => {
        page.sceneGraph.addNode(rect('c9-e'));
      }),
    ]);

    expect(doc.undo.undoStackLength).toBe(5);
    expect(page.sceneGraph.getNode('c9-a')).toBeDefined();
    expect(page.sceneGraph.getNode('c9-b')).toBeDefined();
    expect(page.sceneGraph.getNode('c9-c')).toBeDefined();
    expect(page.sceneGraph.getNode('c9-d')).toBeDefined();
    expect(page.sceneGraph.getNode('c9-e')).toBeDefined();
    await doc.destroy();
  });

  it('C10: undo requested behind an atomic runs after that atomic', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'edge-c10' });
    const page = doc.getPages()[0]!;

    await doc.atomic('setup', () => {
      page.sceneGraph.addNode(rect('c10-prior'));
    });

    const atomicPromise = doc.atomic('later', () => {
      page.sceneGraph.addNode(rect('c10-later'));
    });
    const undoPromise = doc.undo.undoAsync();

    await Promise.all([atomicPromise, undoPromise]);

    expect(doc.undo.undoStackLength).toBe(1);
    expect(page.sceneGraph.getNode('c10-prior')).toBeDefined();
    expect(page.sceneGraph.getNode('c10-later')).toBeUndefined();
    await doc.destroy();
  });

  it('C10b: undo queued behind a cancelled atomic applies to prior history', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'edge-c10b' });
    const page = doc.getPages()[0]!;
    await doc.atomic('setup', () => {
      page.sceneGraph.addNode(rect('c10b-prior'));
    });

    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let started!: () => void;
    const startedPromise = new Promise<void>((resolve) => {
      started = resolve;
    });
    const atomicPromise = doc.atomic('cancelled', async () => {
      page.sceneGraph.addNode(rect('c10b-cancelled'));
      started();
      await gate;
      throw new Error('cancel');
    });
    await startedPromise;

    const undoPromise = doc.undo.undoAsync();
    release();

    await expect(atomicPromise).rejects.toBeInstanceOf(AtomicError);
    await undoPromise;
    expect(page.sceneGraph.getNode('c10b-cancelled')).toBeUndefined();
    expect(page.sceneGraph.getNode('c10b-prior')).toBeUndefined();
    expect(doc.undo.undoStackLength).toBe(0);
    await doc.destroy();
  });

  it('C11: failing atomic followed by another atomic — only the successful one is on stack', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'edge-c11' });
    const page = doc.getPages()[0]!;

    const promiseA = doc.atomic('failing', async () => {
      page.sceneGraph.addNode(rect('c11-a'));
      throw new Error('A fails');
    });
    const promiseB = doc.atomic('succeeds', async () => {
      page.sceneGraph.addNode(rect('c11-b'));
    });

    await expect(promiseA).rejects.toBeInstanceOf(AtomicError);
    await promiseB;

    expect(doc.undo.undoStackLength).toBe(1);
    expect(doc.undo.peekUndoLabel()).toBe('succeeds');
    expect(page.sceneGraph.getNode('c11-a')).toBeUndefined(); // rolled back
    expect(page.sceneGraph.getNode('c11-b')).toBeDefined(); // committed
    await doc.destroy();
  });
});

// ---------------------------------------------------------------------------
// Category D — Observer / subscriber behavior
// ---------------------------------------------------------------------------

describe('doc.atomic — Category D: Observer / subscriber behavior', () => {
  it('D12: stack-item-added fires once per top-level atomic (DOCUMENTED CURRENT BEHAVIOR)', async () => {
    /**
     * DOCUMENTED CURRENT BEHAVIOR:
     * Each top-level atomic may produce 1 or more stack-item-added events,
     * depending on how many Yjs transactions the async fn creates
     * (each await boundary can produce a new Yjs txn).
     * Currently the atomic context does NOT merge multi-txn into one item
     * (the UndoManager's captureTimeout merging is the only coalescing).
     * stopCapturing() at open() forces a boundary before the atomic starts,
     * but writes WITHIN the async fn that span multiple awaits may fire
     * multiple stack-item-added events.
     *
     * For a single sync write: exactly 1 event.
     * For async with 2 sequential awaited writes: may be 1 or 2 events
     *   (UndoManager's 500ms captureTimeout coalesces items within the window).
     */
    const doc = await WorkspaceTesting.open({ workspaceId: 'edge-d12' });
    const page = doc.getPages()[0]!;

    let addedCount = 0;
    const unsub = doc.undo.on('stack-item-added', () => {
      addedCount++;
    });

    // Single sync write: should fire exactly 1 event
    await doc.atomic('sync-write', () => {
      page.sceneGraph.addNode(rect('d12-sync'));
    });

    expect(addedCount).toBe(1);
    unsub();
    await doc.destroy();
  });

  it('D13: stack-item-added subscriber label ordering — DOCUMENTED CURRENT BEHAVIOR', async () => {
    /**
     * DOCUMENTED CURRENT BEHAVIOR:
     * Labels are stamped by two sequential handlers registered on the Yjs
     * UndoManager's 'stack-item-added' event:
     *   1. Undo constructor handler (first, stamps from LocalOrigin if present)
     *   2. AtomicContext handler (second, stamps when item still unlabeled)
     *
     * Writes via `sceneGraph.addNode` use the WorkspaceDoc as their Yjs
     * transaction origin, NOT a LocalOrigin. So the built-in Undo handler
     * (registered first) cannot extract a label from the origin. AtomicContext's
     * handler (registered second) stamps the label.
     *
     * A user-subscriber registered BEFORE an atomic runs fires BEFORE
     * AtomicContext stamps the label — so the label is NOT yet on the meta
     * when the user handler fires. After the atomic resolves, the stack item's
     * meta DOES have the label (AtomicContext committed).
     *
     * This test verifies the post-commit state (labels are correct on the stack)
     * and also documents that reading labels inside the event handler yields
     * empty (not yet stamped by AtomicContext).
     */
    const doc = await WorkspaceTesting.open({ workspaceId: 'edge-d13' });
    const page = doc.getPages()[0]!;

    // Labels collected inside the event handler (fires before AtomicContext stamps)
    const labelsInsideHandler: Array<string | undefined> = [];
    const stackItems: Map<string, unknown>[] = [];
    const unsub = doc.undo.on('stack-item-added', (event) => {
      labelsInsideHandler.push(
        event.stackItem.meta.get('label') as string | undefined,
      );
      stackItems.push(event.stackItem.meta);
    });

    await doc.atomic('first', () => {
      page.sceneGraph.addNode(rect('d13-a'));
    });
    await doc.atomic('second', () => {
      page.sceneGraph.addNode(rect('d13-b'));
    });
    await doc.atomic('third', () => {
      page.sceneGraph.addNode(rect('d13-c'));
    });

    // Inside-handler labels are empty (AtomicContext hasn't stamped yet when handler runs)
    // Each is undefined (the built-in Undo handler didn't find a LocalOrigin label)
    expect(labelsInsideHandler).toEqual([undefined, undefined, undefined]);

    // After commit, the stack items DO have the labels
    expect(stackItems[0]?.get('label')).toBe('first');
    expect(stackItems[1]?.get('label')).toBe('second');
    expect(stackItems[2]?.get('label')).toBe('third');

    // And the undo stack reflects the labels correctly
    expect(doc.undo.peekUndoLabel()).toBe('third');

    unsub();
    await doc.destroy();
  });

  it('D14: no stack-item-added fires when atomic fn writes nothing', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'edge-d14' });

    let addedCount = 0;
    const unsub = doc.undo.on('stack-item-added', () => {
      addedCount++;
    });

    // No writes — no stack item should be created
    await doc.atomic('empty', () => {
      /* no writes */
    });

    expect(addedCount).toBe(0);
    expect(doc.undo.undoStackLength).toBe(0);
    unsub();
    await doc.destroy();
  });
});

// ---------------------------------------------------------------------------
// Category E — Rollback fidelity
// ---------------------------------------------------------------------------

describe('doc.atomic — Category E: Rollback fidelity', () => {
  it('E15: rollback restores exact prior state — pre-existing nodes remain, added nodes gone', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'edge-e15' });
    const page = doc.getPages()[0]!;

    // Seed 3 nodes via 3 prior atomics
    await doc.atomic('pre1', () => {
      page.sceneGraph.addNode(rect('e15-prior1'));
    });
    await doc.atomic('pre2', () => {
      page.sceneGraph.addNode(rect('e15-prior2'));
    });
    await doc.atomic('pre3', () => {
      page.sceneGraph.addNode(rect('e15-prior3'));
    });
    expect(doc.undo.undoStackLength).toBe(3);

    // Failing atomic adds 2 more then throws
    await expect(
      doc.atomic('doomed', async () => {
        page.sceneGraph.addNode(rect('e15-new1'));
        page.sceneGraph.addNode(rect('e15-new2'));
        throw new Error('rollback me');
      }),
    ).rejects.toBeInstanceOf(AtomicError);

    // After rollback: stack is back to 3, only prior nodes present
    expect(doc.undo.undoStackLength).toBe(3);
    expect(doc.undo.peekUndoLabel()).toBe('pre3');
    expect(page.sceneGraph.getNode('e15-prior1')).toBeDefined();
    expect(page.sceneGraph.getNode('e15-prior2')).toBeDefined();
    expect(page.sceneGraph.getNode('e15-prior3')).toBeDefined();
    expect(page.sceneGraph.getNode('e15-new1')).toBeUndefined();
    expect(page.sceneGraph.getNode('e15-new2')).toBeUndefined();
    await doc.destroy();
  });

  it('E16: rollback of nested writes — inner and outer writes both reverted', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'edge-e16' });
    const page = doc.getPages()[0]!;

    await expect(
      doc.atomic('outer', async () => {
        // Inner writes node A via reentrant inner atomic
        await doc.atomic('inner', () => {
          page.sceneGraph.addNode(rect('e16-inner-A'));
        });
        // Outer writes node B directly
        page.sceneGraph.addNode(rect('e16-outer-B'));
        // Outer throws — both A and B should roll back
        throw new Error('outer throws');
      }),
    ).rejects.toBeInstanceOf(AtomicError);

    expect(page.sceneGraph.getNode('e16-inner-A')).toBeUndefined();
    expect(page.sceneGraph.getNode('e16-outer-B')).toBeUndefined();
    expect(doc.undo.undoStackLength).toBe(0);
    await doc.destroy();
  });

  it('E17: rollback with zero writes is a no-op (no undo stack pollution)', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'edge-e17' });
    const page = doc.getPages()[0]!;

    // Seed a prior item
    await doc.atomic('pre', () => {
      page.sceneGraph.addNode(rect('e17-pre'));
    });
    expect(doc.undo.undoStackLength).toBe(1);

    // Atomic reads but does not write, then throws
    await expect(
      doc.atomic('read-then-throw', () => {
        const _node = page.sceneGraph.getNode('e17-pre'); // read-only
        throw new Error('abort');
      }),
    ).rejects.toBeInstanceOf(AtomicError);

    // Stack unchanged — the failing atomic added nothing to revert
    expect(doc.undo.undoStackLength).toBe(1);
    expect(doc.undo.peekUndoLabel()).toBe('pre');
    expect(page.sceneGraph.getNode('e17-pre')).toBeDefined();
    await doc.destroy();
  });

  it('E18: a failed action without writes preserves unrelated redo history', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'edge-e18' });
    const page = doc.getPages()[0]!;

    // Seed and undo so there is a redo entry
    await doc.atomic('add', () => {
      page.sceneGraph.addNode(rect('e18-node'));
    });
    doc.undo.undo();
    expect(doc.undo.canRedo()).toBe(true);

    await expect(
      doc.atomic('failing', () => {
        throw new Error('boom');
      }),
    ).rejects.toBeInstanceOf(AtomicError);

    expect(doc.undo.canRedo()).toBe(true);
    await doc.undo.redoAsync();
    expect(page.sceneGraph.getNode('e18-node')).toBeDefined();
    await doc.destroy();
  });

  it('E18b: rollback after writes restores unrelated redo history', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'edge-e18b' });
    const page = doc.getPages()[0]!;
    await doc.atomic('add', () => {
      page.sceneGraph.addNode(rect('e18b-prior'));
    });
    await doc.undo.undoAsync();

    await expect(
      doc.atomic('failing', () => {
        page.sceneGraph.addNode(rect('e18b-failed'));
        throw new Error('boom');
      }),
    ).rejects.toBeInstanceOf(AtomicError);

    expect(page.sceneGraph.getNode('e18b-failed')).toBeUndefined();
    expect(doc.undo.canRedo()).toBe(true);
    await doc.undo.redoAsync();
    expect(page.sceneGraph.getNode('e18b-prior')).toBeDefined();
    await doc.destroy();
  });
});

// ---------------------------------------------------------------------------
// Category F — ActionQueue stress
// ---------------------------------------------------------------------------

describe('doc.atomic — Category F: ActionQueue stress', () => {
  it('F19: 100 sequential atomics complete without deadlock', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'edge-f19' });
    const page = doc.getPages()[0]!;

    for (let i = 0; i < 100; i++) {
      await doc.atomic(`a${i}`, () => {
        page.sceneGraph.addNode(rect(`f19-n${i}`));
      });
    }

    // All nodes present
    expect(page.sceneGraph.getNode('f19-n0')).toBeDefined();
    expect(page.sceneGraph.getNode('f19-n99')).toBeDefined();
    // Stack is capped at UNDO_STACK_LIMIT = 100, so exactly 100 items
    expect(doc.undo.undoStackLength).toBe(100);
    await doc.destroy();
  });

  it('F20: fire-and-forget burst of 20 atomics — all complete in order', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'edge-f20' });
    const page = doc.getPages()[0]!;
    const order: number[] = [];

    // Fire all without awaiting (fire-and-forget burst)
    const promises = Array.from({ length: 20 }, (_, i) =>
      doc.atomic(`burst-${i}`, async () => {
        await Promise.resolve(); // yield to allow queue interleaving
        page.sceneGraph.addNode(rect(`f20-n${i}`));
        order.push(i);
      }),
    );

    await Promise.all(promises);

    // All nodes added
    for (let i = 0; i < 20; i++) {
      expect(page.sceneGraph.getNode(`f20-n${i}`)).toBeDefined();
    }
    // Serialized order preserved: 0, 1, 2, ..., 19
    expect(order).toEqual(Array.from({ length: 20 }, (_, i) => i));
    expect(doc.undo.undoStackLength).toBe(20);
    await doc.destroy();
  });

  it('F21: alternating failing and succeeding atomics — only succeeding ones land on stack', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'edge-f21' });
    const page = doc.getPages()[0]!;
    const N = 10;

    const promises = Array.from({ length: N }, (_, i) => {
      if (i % 2 === 0) {
        // Even: fails
        return doc
          .atomic(`fail-${i}`, async () => {
            page.sceneGraph.addNode(rect(`f21-fail-${i}`));
            throw new Error(`fail ${i}`);
          })
          .catch(() => {
            /* expected */
          });
      } else {
        // Odd: succeeds
        return doc.atomic(`ok-${i}`, async () => {
          page.sceneGraph.addNode(rect(`f21-ok-${i}`));
        });
      }
    });

    await Promise.all(promises);

    // 5 even (failed), 5 odd (succeeded)
    const successCount = Math.ceil(N / 2); // 5 (indices 1,3,5,7,9)
    expect(doc.undo.undoStackLength).toBe(successCount);

    // Failed nodes are rolled back
    for (let i = 0; i < N; i += 2) {
      expect(page.sceneGraph.getNode(`f21-fail-${i}`)).toBeUndefined();
    }
    // Succeeded nodes remain
    for (let i = 1; i < N; i += 2) {
      expect(page.sceneGraph.getNode(`f21-ok-${i}`)).toBeDefined();
    }
    await doc.destroy();
  });

  // ---------------------------------------------------------------------------
  // Category G: distinct atomic actions never merge by time proximity (regression markers)
  // ---------------------------------------------------------------------------
  //
  // User-reported bug: two consecutive drag commits collapse into one undo
  // entry, so Cmd+Z reverts to the pre-FIRST-drag state instead of the post-
  // first-drag state.
  //
  // Mechanism: Yjs UndoManager's captureTimeout (default 500 ms) merges
  // consecutive tracked transactions by time. Production drag gestures
  // (NodeDragInteraction) additionally write ephemeral Y.Map values during
  // pointermove — those interact with undo in a separate Yjs-level issue
  // documented in the .skip test below. See the two TODO blocks in
  // `packages/workspace/src/undo/Undo.ts` for fix direction.
  //
  // For the SIMPLE case below (two atomic Moves, no ephemerals between),
  // `AtomicContext.open` already calls `stopCapturing()` which forces a
  // boundary regardless of captureTimeout — so two sequential atomics
  // produce two separate stack items today. Keep this test green as a
  // regression marker.

  it('two consecutive atomic Moves produce two separate undo entries', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'g-two-moves' });
    const page = doc.getPages()[0]!;
    await doc.atomic('seed', () => page.sceneGraph.addNode(rect('m1')));

    // Two atomic commits back-to-back.
    await doc.atomic('Move', () =>
      page.sceneGraph.updateComponent('m1', 'transform', {
        x: 100,
        y: 0,
        width: 10,
        height: 10,
        rotation: 0,
      }),
    );
    await doc.atomic('Move', () =>
      page.sceneGraph.updateComponent('m1', 'transform', {
        x: 200,
        y: 0,
        width: 10,
        height: 10,
        rotation: 0,
      }),
    );

    expect(doc.undo.undoStackLength).toBe(3); // seed + 2 moves
    expect(page.sceneGraph.getNode('m1')!.components.transform.x).toBe(200);

    doc.undo.undo();
    expect(page.sceneGraph.getNode('m1')!.components.transform.x).toBe(100);

    doc.undo.undo();
    expect(page.sceneGraph.getNode('m1')!.components.transform.x).toBe(0);

    await doc.destroy();
  });

  it('async atomic with multiple awaits collapses inner writes into one stack item', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'g-async-merge' });
    const page = doc.getPages()[0]!;
    const baseline = doc.undo.undoStackLength;

    await doc.atomic('multi-write async', async () => {
      page.sceneGraph.addNode(rect('a1'));
      await Promise.resolve();
      page.sceneGraph.addNode(rect('a2'));
      await Promise.resolve();
      page.sceneGraph.addNode(rect('a3'));
    });

    // All three writes collapse into ONE stack item (the inner Yjs txns
    // happen within the global captureTimeout window).
    expect(doc.undo.undoStackLength).toBe(baseline + 1);

    doc.undo.undo();
    expect(page.sceneGraph.getNode('a1')).toBeUndefined();
    expect(page.sceneGraph.getNode('a2')).toBeUndefined();
    expect(page.sceneGraph.getNode('a3')).toBeUndefined();

    await doc.destroy();
  });

  it('restores final creation geometry when an authored insertion is followed by one live settlement', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'creation-insert-live-settle',
    });
    const page = doc.getPages()[0]!;
    const graph = page.sceneGraph;
    const baseline = doc.undo.undoStackLength;

    await doc.atomic('Create rect', () => graph.addNode(rect('created')));
    doc.ephemeralLive(() =>
      graph.updateComponent('created', 'transform', {
        x: 10,
        y: 20,
        width: 120,
        height: 80,
        rotation: 0,
      }),
    );

    expect(doc.undo.undoStackLength).toBe(baseline + 1);
    expect(graph.getNode('created')?.components.transform).toMatchObject({
      x: 10,
      y: 20,
      width: 120,
      height: 80,
    });

    doc.undo.undo();
    expect(graph.getNode('created')).toBeUndefined();

    doc.undo.redo();
    expect(graph.getNode('created')?.components.transform).toMatchObject({
      x: 10,
      y: 20,
      width: 120,
      height: 80,
    });

    await doc.destroy();
  });

  it('amends an exact creation receipt with reversible late section absorption', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'section-creation-history-amendment',
    });
    const page = doc.getPages()[0]!;
    const graph = page.sceneGraph;
    const runner = new WorkspaceActionRunner(doc, { ownerId: 'test' });
    const sibling = {
      ...rect('sibling'),
      components: {
        ...rect('sibling').components,
        transform: {
          x: 80,
          y: 80,
          width: 20,
          height: 20,
          rotation: 0,
        },
      },
    };
    await doc.atomic('Seed sibling', () => graph.addNode(sibling));

    const creation = await runner.run('Create section', (mutation) => {
      mutation.scene(page.id).addNode(section('created-section'));
    });
    expect(creation.ok).toBe(true);
    if (!creation.ok) throw new Error('creation failed');
    const receipt = doc.createHistoryReceipt(creation.origin);

    doc.ephemeralLive(() => {
      graph.updateComponent('created-section', 'transform', {
        x: 0,
        y: 0,
        width: 120,
        height: 120,
        rotation: 0,
      });
    });
    await doc.atomic('Unrelated', () => graph.addNode(rect('unrelated')));

    receipt.amend({
      apply: () => maybeAbsorbAfterPlace(graph, 'created-section'),
      revert: () => {
        graph.moveNode('sibling', null);
        graph.updateComponent('sibling', 'transform', sibling.components.transform);
      },
    });
    expect(graph.getNode('sibling')?.parentId).toBe('created-section');

    await doc.undo.undoAsync();
    expect(graph.getNode('unrelated')).toBeUndefined();
    expect(graph.getNode('created-section')).toBeDefined();
    expect(graph.getNode('sibling')?.parentId).toBe('created-section');

    await doc.undo.undoAsync();
    expect(graph.getNode('created-section')).toBeUndefined();
    expect(graph.getNode('sibling')?.parentId).toBeNull();
    expect(graph.getNode('sibling')?.components.transform).toEqual(
      sibling.components.transform,
    );

    await doc.undo.redoAsync();
    expect(graph.getNode('created-section')?.components.transform).toMatchObject({
      width: 120,
      height: 120,
    });
    expect(graph.getNode('sibling')?.parentId).toBe('created-section');

    await doc.undo.redoAsync();
    expect(graph.getNode('unrelated')).toBeDefined();

    await doc.destroy();
  });

  // KNOWN-LIMITATION DOCUMENTATION (test left skipped — see comment below):
  //
  // When ephemeralLive writes interleave between two atomic Moves on the
  // SAME field, Yjs's `popStackItem` may skip past the intended stack item.
  // Mechanism: each ephemeral write creates a Y.Map Item that "shadows" the
  // atomic's inserted Item. When undo tries to revert atomic-2, the inserted
  // Item has been shadowed and its inverse has "no effect"; Yjs's loop
  // `while (stack.length > 0 && currStackItem === null)` then pops the NEXT
  // item (atomic-1, or earlier — even the seed) until something has an effect.
  //
  // This is a pre-existing Yjs-level interaction, NOT caused by `doc.atomic`.
  // Production NodeDragInteraction does commitEphemeral(revert) before
  // commit(reapply), which mitigates but doesn't fully eliminate the issue
  // when fields are written many times during the live drag.
  //
  // Fix paths (none in scope here):
  //   • Move drag preview from ephemeralLive (Y.Map writes) to presence-
  //     only overlays (no Y.Map writes during drag).
  //   • Patch Yjs to NOT skip empty undo items.
  //   • Snapshot+restore Y.Doc state at atomic boundaries (heavy).
  //
  // Remove `.skip` once one of the fix paths lands.
  it.skip('KNOWN-LIMITATION: ephemeral writes between atomics may skip the intended atomic on undo (Yjs popStackItem behavior)', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'g-eph-bleed' });
    const page = doc.getPages()[0]!;
    const g = page.sceneGraph;
    await doc.atomic('seed', () => g.addNode(rect('e1')));

    // Drag 1: x=0 → ephemeral 50, 80 → revert to 0 → atomic apply 100
    doc.ephemeralLive(() =>
      g.updateComponent('e1', 'transform', {
        x: 50,
        y: 0,
        width: 10,
        height: 10,
        rotation: 0,
      }),
    );
    doc.ephemeralLive(() =>
      g.updateComponent('e1', 'transform', {
        x: 80,
        y: 0,
        width: 10,
        height: 10,
        rotation: 0,
      }),
    );
    doc.ephemeralLive(() =>
      g.updateComponent('e1', 'transform', {
        x: 0,
        y: 0,
        width: 10,
        height: 10,
        rotation: 0,
      }),
    );
    await doc.atomic('Move', () =>
      g.updateComponent('e1', 'transform', {
        x: 100,
        y: 0,
        width: 10,
        height: 10,
        rotation: 0,
      }),
    );

    // Drag 2 immediately: x=100 → ephemeral 150, 180 → revert to 100 → atomic apply 200
    doc.ephemeralLive(() =>
      g.updateComponent('e1', 'transform', {
        x: 150,
        y: 0,
        width: 10,
        height: 10,
        rotation: 0,
      }),
    );
    doc.ephemeralLive(() =>
      g.updateComponent('e1', 'transform', {
        x: 180,
        y: 0,
        width: 10,
        height: 10,
        rotation: 0,
      }),
    );
    doc.ephemeralLive(() =>
      g.updateComponent('e1', 'transform', {
        x: 100,
        y: 0,
        width: 10,
        height: 10,
        rotation: 0,
      }),
    );
    await doc.atomic('Move', () =>
      g.updateComponent('e1', 'transform', {
        x: 200,
        y: 0,
        width: 10,
        height: 10,
        rotation: 0,
      }),
    );

    expect(g.getNode('e1')!.components.transform.x).toBe(200);

    doc.undo.undo();
    expect(g.getNode('e1')!.components.transform.x).toBe(100); // not 0, not 180

    doc.undo.undo();
    expect(g.getNode('e1')!.components.transform.x).toBe(0);

    await doc.destroy();
  });

  // ---------------------------------------------------------------------------
  // Category H: activeAtomic flag must be cleared on every exit path
  // ---------------------------------------------------------------------------
  //
  // PR review (Copilot) caught: if anything in the runAtomic flow throws
  // outside the catch handler — e.g. ctx.open() throws before the try block,
  // or ctx.rollback() throws after entering the catch — the `activeAtomic`
  // flag would be left pointing at the unopened/half-rolled context. Every
  // subsequent doc.atomic call would then take the reentrant branch
  // indefinitely, bypassing the queue and network buffer (i.e. all future
  // user actions would land outside their own atomic context).
  //
  // These tests inject a throw at the relevant moment and verify that the
  // doc remains usable for follow-up atomic actions.

  it('H1: a throw inside fn does not leak activeAtomic — next atomic still works', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'h1-throw-in-fn' });
    const page = doc.getPages()[0]!;

    await expect(
      doc.atomic('failing', () => {
        page.sceneGraph.addNode(rect('h1-pre'));
        throw new Error('boom');
      }),
    ).rejects.toBeInstanceOf(AtomicError);

    // After the failed atomic, the next one must run cleanly — a new stack
    // item appears, the node lands, and a follow-up undo reverts ONLY it.
    expect(page.sceneGraph.getNode('h1-pre')).toBeUndefined();
    const baseline = doc.undo.undoStackLength;

    await doc.atomic('healthy', () => {
      page.sceneGraph.addNode(rect('h1-post'));
    });

    expect(doc.undo.undoStackLength).toBe(baseline + 1);
    expect(page.sceneGraph.getNode('h1-post')).toBeDefined();
    expect(doc.undo.peekUndoLabel()).toBe('healthy');

    doc.undo.undo();
    expect(page.sceneGraph.getNode('h1-post')).toBeUndefined();
    await doc.destroy();
  });

  it('H2: thrown inside async fn after an await — same guarantees', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'h2-async-throw' });
    const page = doc.getPages()[0]!;

    await expect(
      doc.atomic('failing async', async () => {
        page.sceneGraph.addNode(rect('h2-pre'));
        await Promise.resolve();
        throw new Error('boom');
      }),
    ).rejects.toBeInstanceOf(AtomicError);

    expect(page.sceneGraph.getNode('h2-pre')).toBeUndefined();
    const baseline = doc.undo.undoStackLength;

    await doc.atomic('healthy', () => {
      page.sceneGraph.addNode(rect('h2-post'));
    });

    expect(doc.undo.undoStackLength).toBe(baseline + 1);
    expect(page.sceneGraph.getNode('h2-post')).toBeDefined();
    await doc.destroy();
  });

  it('H3: Promise.all of failing + succeeding atomics — both settle, neither leaks the flag', async () => {
    // Beyond just verifying both paths cleanup: this ensures the queue
    // advances past a failing task even when the failure happens AFTER
    // activeAtomic was set, and that the next task can fully open its own
    // context (would be impossible if the flag stayed set).
    const doc = await WorkspaceTesting.open({ workspaceId: 'h3-mixed' });
    const page = doc.getPages()[0]!;

    const results = await Promise.allSettled([
      doc.atomic('A-fail', () => {
        page.sceneGraph.addNode(rect('h3-a'));
        throw new Error('boom');
      }),
      doc.atomic('B-ok', () => {
        page.sceneGraph.addNode(rect('h3-b'));
      }),
      doc.atomic('C-ok', () => {
        page.sceneGraph.addNode(rect('h3-c'));
      }),
    ]);

    expect(results[0]!.status).toBe('rejected');
    expect(results[1]!.status).toBe('fulfilled');
    expect(results[2]!.status).toBe('fulfilled');
    expect(page.sceneGraph.getNode('h3-a')).toBeUndefined(); // rolled back
    expect(page.sceneGraph.getNode('h3-b')).toBeDefined();
    expect(page.sceneGraph.getNode('h3-c')).toBeDefined();
    await doc.destroy();
  });
});
