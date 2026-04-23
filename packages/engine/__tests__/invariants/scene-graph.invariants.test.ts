/**
 * Invariant-based test suite for `@repo/workspace`'s `SceneGraph`.
 *
 * Philosophy — test the rules that must ALWAYS hold regardless of input
 * order or size, not individual scenarios. Every test title reads as a
 * rule ("I-H4: frame.childrenIds equals getChildIds(frame.id)") so a
 * failure tells you exactly which invariant broke.
 *
 * Three tiers:
 *   1. Explicit invariant tests — each I-* rule in its own `it`.
 *   2. Property-based suites (fast-check) — random op sequences, idempotence,
 *      version monotonicity, undo roundtrip.
 *   3. Regression-labeled tests — one per historical bug described in the
 *      plan (`changedNodeIds` drain, moveNode shadow sync, `childrenIds`
 *      projection on add).
 *
 * Arbitraries + command classes live in `_arbitraries.ts` (underscore
 * prefix keeps Vitest from auto-discovering it). Reusable invariant
 * assertions live in `_invariantChecks.ts`.
 */
// NOTE: we intentionally use vanilla `fc.assert(fc.property(...))` instead of
// `@fast-check/vitest`'s `test.prop([...])` helper — the installed version of
// `@fast-check/vitest` declares `vitest ^4.1.0` as a peer dep and imports
// internals (`TestRunner`) that don't exist in the 3.x line this workspace
// pins. Vanilla `fc` + vitest's `it` gives us the same property semantics
// (including shrinking + seeded repro logging) without the version clash.
import { describe, expect, it, vi } from 'vitest';
import fc from 'fast-check';
import * as Y from 'yjs';

import {
  AddFrameCommand,
  AddRectCommand,
  MoveCommand,
  RemoveCommand,
  ReorderCommand,
  UpdateTransformCommand,
  applyOps,
  arbCommand,
  arbOpSequence,
  freshGraph,
  freshModel,
  makeFrame,
  makeRect,
  TEST_ORIGIN,
} from './_arbitraries';
import {
  assertHierarchyInvariants,
  assertIdUniqueness,
  assertRequiredComponents,
} from './_invariantChecks';
import { SceneGraph } from '../../src/scene/SceneGraph';

// ---------------------------------------------------------------------------
// Explicit invariant tests — one `it` per rule, scenarios chosen to force the
// rule into a concrete observable state. No property-based randomness here;
// that tier lives below.
// ---------------------------------------------------------------------------

describe('Hierarchy invariants (I-H*)', () => {
  it('I-H1: every node.parentId is null or resolves to an existing node', () => {
    const { graph } = freshGraph();
    graph.addNode(makeFrame('f'));
    graph.addNode(makeRect('a'), 'f');
    graph.addNode(makeRect('b'));
    assertHierarchyInvariants(graph);
    // getParent(root) is null (not undefined)
    expect(graph.getParent('b')).toBeNull();
    // getParent(child) returns the parent node, not undefined
    expect(graph.getParent('a')?.id).toBe('f');
  });

  it('I-H2: no node is its own ancestor (no cycles)', () => {
    const { graph } = freshGraph();
    graph.addNode(makeFrame('f1'));
    graph.addNode(makeFrame('f2'), 'f1');
    graph.addNode(makeFrame('f3'), 'f2');
    for (const n of graph.getAllNodes().values()) {
      const ancestors = graph.getAncestors(n.id).map((a) => a.id);
      expect(ancestors).not.toContain(n.id);
    }
  });

  it('I-H3: parentId and getChildIds agree (bijection)', () => {
    const { graph } = freshGraph();
    graph.addNode(makeFrame('f'));
    graph.addNode(makeRect('a'), 'f');
    graph.addNode(makeRect('b'), 'f');
    graph.addNode(makeRect('c'));

    // Forward: every child claimed by a parent reports that parentId.
    for (const cid of graph.getChildIds('f')) {
      expect(graph.getNode(cid)?.parentId).toBe('f');
    }
    // Reverse: every node ends up in exactly one parent bucket.
    for (const n of graph.getAllNodes().values()) {
      expect(graph.getChildIds(n.parentId).includes(n.id)).toBe(true);
    }
  });

  it('I-H4: frame.components.children.childrenIds === getChildIds(frame.id)', () => {
    // THE REGRESSION BUG. After every structural mutation the shadow's
    // projected list must mirror the authoritative byParent index.
    const { graph } = freshGraph();
    graph.addNode(makeFrame('f'));
    graph.addNode(makeRect('a'), 'f');
    graph.addNode(makeRect('b'), 'f');
    graph.addNode(makeRect('c'), 'f');

    const checkFrame = (id: string) => {
      const frame = graph.getNode(id)!;
      const projected = frame.components.children?.childrenIds ?? [];
      const authoritative = graph.getChildIds(id);
      expect(projected).toEqual([...authoritative]);
    };

    checkFrame('f');
    graph.removeNode('b');
    checkFrame('f');
    graph.addNode(makeFrame('f2'));
    graph.moveNode('a', 'f2');
    checkFrame('f');
    checkFrame('f2');
  });

  it('I-H5: getRootIds() === all nodes with parentId === null', () => {
    const { graph } = freshGraph();
    graph.addNode(makeRect('r1'));
    graph.addNode(makeRect('r2'));
    graph.addNode(makeFrame('f'));
    graph.addNode(makeRect('child'), 'f');

    const roots = [...graph.getRootIds()].sort();
    const byScan: string[] = [];
    for (const n of graph.getAllNodes().values()) {
      if (n.parentId === null) byScan.push(n.id);
    }
    expect(roots).toEqual(byScan.sort());
  });

  it('I-H6: removeNode(id) cascades — id and all descendants gone', () => {
    const { graph } = freshGraph();
    graph.addNode(makeFrame('f'));
    graph.addNode(makeFrame('f2'), 'f');
    graph.addNode(makeRect('a'), 'f2');
    graph.addNode(makeRect('b'), 'f');

    const preDescendants = ['f', 'f2', 'a', 'b'];
    graph.removeNode('f');
    for (const id of preDescendants) {
      expect(graph.getNode(id)).toBeUndefined();
    }
    expect(graph.getAllNodes().size).toBe(0);
  });

  it('I-H7: moveNode(id, target) updates both old and new parent atomically', () => {
    const { graph } = freshGraph();
    graph.addNode(makeFrame('src'));
    graph.addNode(makeFrame('dst'));
    graph.addNode(makeRect('a'), 'src');

    graph.moveNode('a', 'dst');
    expect(graph.getParent('a')?.id).toBe('dst');
    expect(graph.getChildIds('dst').includes('a')).toBe(true);
    expect(graph.getChildIds('src').includes('a')).toBe(false);
    // Shadow frames also in sync (I-H4).
    expect(graph.getNode('src')!.components.children?.childrenIds).toEqual([]);
    expect(graph.getNode('dst')!.components.children?.childrenIds).toEqual(['a']);
  });
});

describe('Identity & required-component invariants (I-I*, I-C*)', () => {
  it('I-I1: getAllNodes() never contains duplicate ids', () => {
    const { graph } = freshGraph();
    graph.addNode(makeRect('a'));
    graph.addNode(makeRect('b'));
    graph.addNode(makeRect('c'));
    assertIdUniqueness(graph);
  });

  it('I-I1: addNode with an existing id throws in dev', () => {
    const { graph } = freshGraph();
    graph.addNode(makeRect('dup'));
    expect(() => graph.addNode(makeRect('dup'))).toThrow(/already exists/);
  });

  it('I-I2: for every entry (k, node) in getAllNodes(), node.id === k', () => {
    const { graph } = freshGraph();
    graph.addNode(makeFrame('f'));
    graph.addNode(makeRect('a'), 'f');
    for (const [key, node] of graph.getAllNodes()) {
      expect(node.id).toBe(key);
    }
  });

  it('I-C1: every node has transform and appearance components', () => {
    const { graph } = freshGraph();
    graph.addNode(makeRect('a'));
    graph.addNode(makeFrame('f'));
    graph.addNode(makeRect('b'), 'f');
    assertRequiredComponents(graph);
  });
});

describe('Ordering invariants (I-O*)', () => {
  it('I-O1: reorderChildren only affects the given parent (foreign ids skipped)', () => {
    const { graph } = freshGraph();
    graph.addNode(makeFrame('p1'));
    graph.addNode(makeFrame('p2'));
    graph.addNode(makeRect('a'), 'p1');
    graph.addNode(makeRect('b'), 'p1');
    graph.addNode(makeRect('x'), 'p2'); // foreign

    const membershipBefore = new Set(graph.getChildIds('p1'));
    // Request the reorder with a foreign id mixed in; only our own children
    // should be written.
    graph.reorderChildren('p1', ['b', 'x', 'a']);

    const after = [...graph.getChildIds('p1')];
    expect(new Set(after)).toEqual(membershipBefore);
    // Foreign child did not migrate.
    expect(graph.getParent('x')?.id).toBe('p2');
    expect(graph.getChildIds('p2')).toEqual(['x']);
  });

  it('I-O2: getChildIds is reference-stable when no mutation happens', () => {
    const { graph } = freshGraph();
    graph.addNode(makeFrame('f'));
    graph.addNode(makeRect('a'), 'f');
    graph.addNode(makeRect('b'), 'f');

    const first = graph.getChildIds('f');
    const second = graph.getChildIds('f');
    expect(Object.is(first, second)).toBe(true);

    // After a mutation the cache invalidates — new reference.
    graph.addNode(makeRect('c'), 'f');
    const third = graph.getChildIds('f');
    expect(Object.is(first, third)).toBe(false);
  });
});

describe('Observer / reactivity invariants (I-R*)', () => {
  it('I-R1: getVersion() strictly increases after every mutation', () => {
    const { graph } = freshGraph();
    let prev = graph.getVersion();
    const bump = () => {
      const cur = graph.getVersion();
      expect(cur).toBeGreaterThan(prev);
      prev = cur;
    };
    graph.addNode(makeRect('a'));
    bump();
    graph.updateComponent('a', 'transform', { x: 5 });
    bump();
    graph.addNode(makeFrame('f'));
    bump();
    graph.moveNode('a', 'f');
    bump();
    graph.removeNode('a');
    bump();
  });

  it('I-R2: structural counter bumps only on add/remove/reparent, not pure updateComponent', () => {
    const { graph } = freshGraph();
    graph.addNode(makeRect('a'));
    const afterAdd = graph.getStructuralVersion();
    graph.updateComponent('a', 'transform', { x: 10 });
    // updateComponent on a field NOT touching hierarchy = no structural bump.
    expect(graph.getStructuralVersion()).toBe(afterAdd);
    // Version counter (every mutation) DID bump.
    expect(graph.getVersion()).toBeGreaterThan(0);

    graph.addNode(makeFrame('f'));
    expect(graph.getStructuralVersion()).toBeGreaterThan(afterAdd);
    const afterAddFrame = graph.getStructuralVersion();

    graph.moveNode('a', 'f');
    expect(graph.getStructuralVersion()).toBeGreaterThan(afterAddFrame);
    const afterMove = graph.getStructuralVersion();

    graph.removeNode('a');
    expect(graph.getStructuralVersion()).toBeGreaterThan(afterMove);
  });

  it('I-R3: getRecentChangedNodeIds survives the observer batch (pending accumulator)', () => {
    // THE REGRESSION BUG. A consumer like DirtyTracker polls on the next rAF
    // tick — AFTER the observer's `finally` clears `changedNodeIds`. The
    // pending accumulator must still carry the mutation ids.
    const { graph } = freshGraph();
    graph.addNode(makeRect('a'));
    graph.addNode(makeRect('b'));
    const seen = new Set(graph.getRecentChangedNodeIds());
    expect(seen.has('a')).toBe(true);
    expect(seen.has('b')).toBe(true);
    // Drain semantics: second read is empty.
    const second = graph.getRecentChangedNodeIds();
    expect(second.size).toBe(0);
  });

  it('I-R3: pending ids accumulate across multiple observer batches until drained', () => {
    const { graph } = freshGraph();
    graph.addNode(makeRect('a'));
    // Do NOT drain here — simulate a consumer that polls less often than
    // mutations happen.
    graph.addNode(makeRect('b'));
    graph.updateComponent('a', 'transform', { x: 1 });
    const seen = new Set(graph.getRecentChangedNodeIds());
    expect(seen.has('a')).toBe(true);
    expect(seen.has('b')).toBe(true);
  });

  it('I-R4: subscribeNode fires exactly once per updateComponent call', () => {
    const { graph } = freshGraph();
    graph.addNode(makeRect('a'));
    const cb = vi.fn();
    graph.subscribeNode('a', cb);
    graph.updateComponent('a', 'transform', { x: 10 });
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it('I-R5: structure listener silent on component-only change; fires on add/remove', () => {
    // SceneGraph.fanOut only emits `{ added, removed }` when either array is
    // non-empty. moveNode produces neither — it's a pure reparent — so
    // structure listeners are silent on move. Consumers that need move-aware
    // notifications subscribe to `subscribeChildren(parentId)` or
    // `subscribeStructure` is used ONLY for set-membership deltas.
    const { graph } = freshGraph();
    graph.addNode(makeRect('a'));
    const cb = vi.fn();
    graph.subscribeStructure(cb);

    graph.updateComponent('a', 'transform', { x: 5 });
    expect(cb).not.toHaveBeenCalled();

    graph.addNode(makeFrame('f'));
    expect(cb).toHaveBeenCalledTimes(1);
    expect(cb).toHaveBeenLastCalledWith({ added: ['f'], removed: [] });

    // moveNode is a pure reparent — no add/remove — so structure stays silent.
    graph.moveNode('a', 'f');
    expect(cb).toHaveBeenCalledTimes(1);

    graph.removeNode('a');
    expect(cb).toHaveBeenCalledTimes(2);
    expect(cb).toHaveBeenLastCalledWith({ added: [], removed: ['a'] });
  });
});

// ---------------------------------------------------------------------------
// Property-based suites — random inputs, shrinking to a minimal failing case.
// Each property checks an invariant that must hold for ALL inputs.
// ---------------------------------------------------------------------------

describe('Property: hierarchy invariants hold after any sequence of ops', () => {
  it('applyOps(fresh, ops) preserves I-H1..I-H7, I-I1..I-I2, I-C1', () => {
    fc.assert(
      fc.property(arbOpSequence(30), (ops) => {
        const { graph } = freshGraph();
        applyOps(graph, ops);
        assertHierarchyInvariants(graph);
      }),
    );
  });
});

describe('Property: fc.commands stateful driver asserts invariants after every step', () => {
  it('random mix of Add/Remove/Move/Reorder/UpdateTransform preserves invariants', () => {
    fc.assert(
      fc.property(fc.commands([arbCommand], { maxCommands: 50 }), (cmds) => {
        const setup = () => ({ model: freshModel(), real: freshGraph().graph });
        // fc.modelRun wraps each command's `run` with pre/post glue — we
        // re-assert invariants from within a custom wrapper command so any
        // violation surfaces at the earliest-offending step (the shrinker
        // then minimizes the sequence).
        const instrumented = [...cmds].map((cmd) => {
          return {
            check: (m: Parameters<typeof cmd.check>[0]) => cmd.check(m),
            run: (m: Parameters<typeof cmd.run>[0], r: SceneGraph) => {
              cmd.run(m, r);
              // Assert after every step — fast fail with descriptive msgs.
              assertHierarchyInvariants(r);
              assertIdUniqueness(r);
              assertRequiredComponents(r);
            },
            toString: () => cmd.toString(),
          };
        });
        fc.modelRun(setup, instrumented);
      }),
      { numRuns: 50 },
    );
  });
});

describe('Property: reorderChildren is idempotent and preserves membership', () => {
  it('reorder twice == reorder once; set of children unchanged', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 2, max: 8 }),
        fc.integer({ min: 0, max: 1_000_000 }),
        (n, seed) => {
          const { graph } = freshGraph();
          graph.addNode(makeFrame('p'));
          for (let i = 0; i < n; i++) graph.addNode(makeRect(`c${i}`), 'p');

          const deterministicShuffle = (input: readonly string[]): string[] => {
            const arr = [...input];
            let s = seed;
            for (let i = arr.length - 1; i > 0; i--) {
              s = (s * 1664525 + 1013904223) >>> 0;
              const j = s % (i + 1);
              [arr[i], arr[j]] = [arr[j]!, arr[i]!];
            }
            return arr;
          };

          const membershipBefore = new Set(graph.getChildIds('p'));
          const shuffled = deterministicShuffle(graph.getChildIds('p'));

          graph.reorderChildren('p', shuffled);
          const afterFirst = [...graph.getChildIds('p')];
          graph.reorderChildren('p', shuffled);
          const afterSecond = [...graph.getChildIds('p')];

          // Idempotent — two applications == one.
          expect(afterSecond).toEqual(afterFirst);
          // Membership preserved — only order changed.
          expect(new Set(afterFirst)).toEqual(membershipBefore);
        },
      ),
    );
  });
});

describe('Property: version counter monotonicity under arbitrary op mixes', () => {
  it('getVersion never decreases after any op sequence', () => {
    fc.assert(
      fc.property(arbOpSequence(25), (ops) => {
        const { graph } = freshGraph();
        let prev = graph.getVersion();
        for (const op of ops) {
          applyOps(graph, [op]);
          const cur = graph.getVersion();
          expect(cur).toBeGreaterThanOrEqual(prev);
          prev = cur;
        }
      }),
    );
  });
});

describe('Property: undo() restores pre-mutation state (roundtrip)', () => {
  // We drive undo via Y.UndoManager scoped to the same yNodes map the
  // SceneGraph observes, with TEST_ORIGIN as the tracked origin. Every
  // SceneGraph mutation goes through `transact(ydoc, TEST_ORIGIN, fn)` so
  // the manager records each one as its own stack item (captureTimeout
  // default aggregates within 500ms — we call `stopCapturing()` explicitly
  // between ops to force a boundary).
  function snapshot(graph: SceneGraph): string {
    const entries: Array<[string, string | null, string]> = [];
    for (const n of graph.getAllNodes().values()) {
      // Include transform.x to detect updateComponent roundtrips, and
      // parentId to detect move/remove roundtrips. Serialize canonically so
      // a `.toBe` comparison is unambiguous.
      entries.push([n.id, n.parentId, `${n.components.transform.x}`]);
    }
    entries.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    return JSON.stringify(entries);
  }

  it('state0 -> op -> undo -> state1 and state1 == state0', () => {
    const arbAnyCommand = fc.oneof(
      fc
        .string({ minLength: 1, maxLength: 3 })
        .map((s) => new AddRectCommand(`r-${s}`, null)),
      fc
        .string({ minLength: 1, maxLength: 3 })
        .map((s) => new AddFrameCommand(`f-${s}`, null)),
      fc.integer({ min: 0, max: 20 }).map((h) => new RemoveCommand(h)),
      fc
        .tuple(
          fc.integer({ min: 0, max: 20 }),
          fc.option(fc.integer({ min: 0, max: 10 }), { nil: null }),
        )
        .map(([t, p]) => new MoveCommand(t, p)),
      fc
        .tuple(fc.integer({ min: 0, max: 10 }), fc.integer({ min: 0, max: 1_000_000 }))
        .map(([p, s]) => new ReorderCommand(p, s)),
      fc
        .tuple(fc.integer({ min: 0, max: 20 }), fc.integer({ min: -1000, max: 1000 }))
        .map(([t, x]) => new UpdateTransformCommand(t, x)),
    );

    fc.assert(
      fc.property(arbAnyCommand, (cmd) => {
        const { ydoc, graph } = freshGraph();
        const yNodes = ydoc.getMap<Y.Map<unknown>>('nodes');
        const undo = new Y.UndoManager(yNodes, {
          trackedOrigins: new Set([TEST_ORIGIN]),
          captureTimeout: 0,
        });

        // Seed — give the graph enough live nodes that commands with hints
        // often find valid targets. Seeding is NOT tracked by undo (we
        // clear the manager right after).
        graph.addNode(makeFrame('seed-f'));
        graph.addNode(makeRect('seed-a'), 'seed-f');
        graph.addNode(makeRect('seed-b'));
        undo.clear();

        const model = freshModel();
        model.ids.add('seed-f');
        model.ids.add('seed-a');
        model.ids.add('seed-b');
        model.frames.add('seed-f');
        model.parentOf.set('seed-f', null);
        model.parentOf.set('seed-a', 'seed-f');
        model.parentOf.set('seed-b', null);

        // Some commands are no-ops on this state (e.g. Remove when empty).
        // In those cases `check()` returns false and we just skip — nothing
        // to undo, state unchanged, property trivially holds.
        if (!cmd.check(model)) {
          undo.destroy();
          return;
        }

        const before = snapshot(graph);

        cmd.run(model, graph);
        undo.stopCapturing();

        // Some ops are no-ops in the real graph even if the model accepted
        // them (e.g. move to same parent with same child ordering). The
        // roundtrip still must hold: state === state after undo.
        undo.undo();

        const after = snapshot(graph);
        expect(after).toBe(before);

        undo.destroy();
      }),
    );
  });
});

// ---------------------------------------------------------------------------
// Regression-labeled tests — one per historical bug described in the plan.
// Kept example-based on purpose; they pin the exact scenario that broke
// before. Property-based suites above catch GENERAL violations; these lock
// the SPECIFIC repro.
// ---------------------------------------------------------------------------

describe('Regression tests', () => {
  it('regression: getRecentChangedNodeIds survives observer clear (pending accumulator)', () => {
    // Bug: observer's `finally` cleared `changedNodeIds` before DirtyTracker
    // (running on next rAF tick) could read it — the renderer never saw new
    // nodes. Fix was to introduce `pendingChangedNodeIds` that survives the
    // finally clear.
    const { graph } = freshGraph();
    graph.addNode(makeRect('a'));
    // Simulate the rAF-tick delay: the renderer polls AFTER the synchronous
    // observer fan-out has finished. `getRecentChangedNodeIds` must still
    // have the id.
    const dirty = graph.getRecentChangedNodeIds();
    expect(dirty.has('a')).toBe(true);
  });

  it('regression: moveNode updates old AND new parent childrenIds in one batch', () => {
    // Bug: a reparented shape stayed in its old parent container because
    // `syncTargeted` didn't reparent on `parentId` change — the shadow of
    // the OLD parent still listed the child under its `childrenIds`.
    const { graph } = freshGraph();
    graph.addNode(makeFrame('src'));
    graph.addNode(makeFrame('dst'));
    graph.addNode(makeRect('a'), 'src');

    graph.moveNode('a', 'dst');
    expect(graph.getNode('src')!.components.children?.childrenIds).toEqual([]);
    expect(graph.getNode('dst')!.components.children?.childrenIds).toEqual(['a']);
    expect(graph.getChildIds('src')).toEqual([]);
    expect(graph.getChildIds('dst')).toEqual(['a']);
  });

  it('regression: addNode under a frame populates frame.children.childrenIds immediately', () => {
    // Bug: Yjs stored hierarchy via `parentId + sys:index`; the shadow's
    // `childrenIds` was never re-projected on add, so consumers that read it
    // directly (layers tree, renderer clip) saw an empty list. Fix was to
    // project from `byParent` into the shadow after every structural change.
    const { graph } = freshGraph();
    graph.addNode(makeFrame('f'));
    graph.addNode(makeRect('a'), 'f');
    graph.addNode(makeRect('b'), 'f');
    graph.addNode(makeRect('c'), 'f');

    const frame = graph.getNode('f')!;
    expect(frame.components.children?.childrenIds).toEqual(['a', 'b', 'c']);
    // And the projection matches the authoritative index order.
    expect(frame.components.children?.childrenIds).toEqual([...graph.getChildIds('f')]);
  });
});
