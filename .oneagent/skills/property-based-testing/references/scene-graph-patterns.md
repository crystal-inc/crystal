# Canvas / Scene-Graph Property Patterns

Patterns specific to this monorepo. Each one points to a live example you can read and copy.

These complement — not replace — the library-agnostic docs: start with [generating.md](generating.md) and [strategies.md](strategies.md) for the core fast-check patterns, then use this file to find a working precedent.

## 1. Scene-Graph Invariants After Any Op Sequence

**Pattern**: After any sequence of user-visible ops on a `SceneGraph`, a fixed set of hierarchy invariants must hold.

**Live reference**: `packages/workspace/__tests__/invariants/_invariantChecks.ts` (the `assertHierarchyInvariants` helper) and `scene-graph.invariants.test.ts` (the suite that calls it).

**Shape**:

```ts
// assertHierarchyInvariants checks I-H1..I-H5, I-I1..I-I2, I-C1:
//   I-H1: every parentId is null or resolves to an existing node
//   I-H2: no cycles (getAncestors never revisits)
//   I-H3: byParent index ↔ parentId bijection
//   I-H4: frame.children.childrenIds === getChildIds(frame.id)  ← regression bug
//   I-H5: getRootIds === getChildIds(null)
//   I-I1/I-I2: unique ids, map keys match node.id
//   I-C1: every node has transform + appearance components

it('applyOps(fresh, ops) preserves hierarchy invariants', () => {
  fc.assert(
    fc.property(arbOpSequence(30), (ops) => {
      const { graph } = freshGraph();
      applyOps(graph, ops);
      assertHierarchyInvariants(graph);
    }),
  );
});
```

**Why it works**: `applyOps` skips ops whose preconditions fail (stale id, would-cycle move) silently — so the shrinker converges on minimal invariant-breaking sequences, not "the remove op referenced an already-deleted id" noise.

## 2. Model-Based Testing with `fc.commands`

**Pattern**: Maintain a minimal `Model` that mirrors only what's needed to check command legality. Drive both Model and real `SceneGraph` through `fc.Command<Model, SceneGraph>` instances; assert invariants inside each `run()`.

**Live reference**: `packages/workspace/__tests__/invariants/_arbitraries.ts` — classes `AddRectCommand`, `AddFrameCommand`, `RemoveCommand`, `MoveCommand`, `ReorderCommand`, `UpdateTransformCommand`.

**Model**:

```ts
export interface Model {
  readonly ids: Set<string>; // every live id
  readonly frames: Set<string>; // ids with ChildrenComponent
  readonly parentOf: Map<string, string | null>;
}
```

The model doesn't need to track transforms, siblings ordering, or shadow projections — only what `check()` needs to decide legality. The real graph holds the full state; assertions run against it.

**Driver**:

```ts
it('random Add/Remove/Move/Reorder preserves invariants', () => {
  fc.assert(
    fc.property(fc.commands([arbCommand], { maxCommands: 50 }), (cmds) => {
      const setup = () => ({ model: freshModel(), real: freshGraph().graph });
      const instrumented = [...cmds].map((cmd) => ({
        check: (m: Parameters<typeof cmd.check>[0]) => cmd.check(m),
        run: (m: Parameters<typeof cmd.run>[0], r: SceneGraph) => {
          cmd.run(m, r);
          assertHierarchyInvariants(r); // early-fail on invariant break
          assertIdUniqueness(r);
          assertRequiredComponents(r);
        },
        toString: () => cmd.toString(),
      }));
      fc.modelRun(setup, instrumented);
    }),
    { numRuns: 50 },
  );
});
```

**Why wrap `run`**: the default `fc.modelRun` runs commands and checks `postCondition`, but we want invariants after _every_ step, with the command sequence visible in the shrunk output. Wrapping preserves `toString()` so the counterexample reads like a user-visible script.

## 3. Observer-Pipeline Properties

**Pattern**: The observer pipeline (version counter, `getRecentChangedNodeIds`, `subscribeStructure`) has its own invariants:

- **Version monotonicity**: `getVersion()` never decreases
- **Drain survives fan-out**: `getRecentChangedNodeIds` still contains ids added just before the rAF tick drained the observer (the bug fixed by the `pendingChangedNodeIds` accumulator)
- **Structural fan-out**: `subscribeStructure` fires on add / remove / move / reorder

**Live references** (in `scene-graph.invariants.test.ts`):

```ts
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
```

And the regression test that pins the drain-survives-fan-out bug:

```ts
it('regression: getRecentChangedNodeIds survives observer clear (pending accumulator)', () => {
  const { graph } = freshGraph();
  graph.addNode(makeRect('a'));
  const dirty = graph.getRecentChangedNodeIds();
  expect(dirty.has('a')).toBe(true);
});
```

## 4. Delta Projection Invariants for the Renderer

**Pattern**: the renderer serializes SceneGraph changes into render-core deltas. Core invariants:

- **I-D1**: every changed supported node produces a deterministic encoded record
- **I-D2**: transform projection preserves the engine's world-transform semantics
- **I-D3**: deleting a node produces a matching delete record and clears serializer state

**Live references**: `packages/renderer/__tests__/render-core/delta/invariants/`.

```ts
export function assertShapeTreeInvariants(
  renderer: NodeSyncRenderer,
  graph: SceneGraph,
  rootContainer: FakeContainer,
): void {
  const shapes = collectShapes(renderer, graph);
  const allNodes = graph.getAllNodes();

  // I-S1: every shape's id is in the graph (no orphans)
  for (const id of shapes.keys()) {
    expect(allNodes.has(id), `I-S1: orphan shape '${id}'`).toBe(true);
  }
  // I-S1.a: every graph node has a shape (no missed sync)
  for (const id of allNodes.keys()) {
    expect(shapes.has(id), `I-S1: missed sync for '${id}'`).toBe(true);
  }
  // I-S2: parent container matches the parent shape's expected container
  // ... see _rendererChecks.ts for the full rule
}
```

The renderer suite installs a **fake renderer surface** (`FakeContainer`, `FakeShape` — see `_rendererArbitraries.ts`) so the tests run in Node without a real GPU context. Invariants read from the fake hierarchy directly.

## 5. Selection Invariants

**Pattern**: Selection state in `apps/web` holds foreign ids — it must always be a subset of the live graph.

- **I-Sel1**: `selectedIds ⊆ existingNodeIds`
- **I-Sel2**: `selectedIds` is a `Set` (no duplicates)
- **I-Sel3**: `hoveredId` is `null` or in the graph
- **I-Sel4**: `editingPathId` is `null` or in the graph
- **I-Sel5**: `clearSelection()` leaves an empty Set, never null/undefined

**Live reference**: `apps/web/__tests__/invariants/selection.invariants.test.ts`.

**Status**: I-Sel1 / I-Sel3 / I-Sel4 are currently **violated** by production code — `removeNode` in the scene store doesn't notify the selection store, so removed ids linger. The invariant tests for those rules are marked `it.fails(...)` to document the blind spot:

```ts
// Current state — the test PASSES while the bug exists.
it.fails(
  'I-Sel1: after removeNode, the removed id is NOT in selectedIds (EXPECTED FAIL — prune hook missing)',
  () => {
    graph.addNode(makeRect('a'));
    useSelectionStore.getState().setSelection(['a']);
    graph.removeNode('a');
    expect([...useSelectionStore.getState().selectedIds]).not.toContain('a');
  },
);
```

See ["Using `it.fails(...)` as a bug-documentation device"](#using-itfails-as-a-bug-documentation-device) below.

## 6. Undo Roundtrip

**Pattern**: For any single op tracked by `Y.UndoManager`, `state0 → apply(op) → undo() → state1` satisfies `state1 === state0`.

**Live reference**: `scene-graph.invariants.test.ts` — the `'state0 -> op -> undo -> state1 and state1 == state0'` property.

```ts
it('state0 -> op -> undo -> state1 and state1 == state0', () => {
  fc.assert(
    fc.property(arbAnyCommand, (cmd) => {
      const { ydoc, graph } = freshGraph();
      const undo = new Y.UndoManager(ydoc.getMap('nodes'), {
        trackedOrigins: new Set([TEST_ORIGIN]),
        captureTimeout: 0,
      });
      // seed with a few nodes so commands with hints have targets
      graph.addNode(makeFrame('seed-f'));
      undo.clear();

      if (!cmd.check(model)) {
        undo.destroy();
        return;
      }
      const before = snapshot(graph);
      cmd.run(model, graph);
      undo.stopCapturing();
      undo.undo();
      const after = snapshot(graph);
      expect(after).toBe(before);
      undo.destroy();
    }),
  );
});
```

`snapshot(graph)` produces a canonical JSON string of (id, parentId, transform.x) — enough to detect move / remove / updateComponent roundtrips. `captureTimeout: 0` + `stopCapturing()` forces one stack item per op so each test iteration undoes exactly one mutation.

## Using `it.fails(...)` as a Bug-Documentation Device

When an invariant FAILS because of a real production bug and you can't fix the code in this pass:

```ts
it.fails('I-Sel1: <name> (EXPECTED FAIL — <cause>)', () => {
  // body that SHOULD pass once the bug is fixed
});
```

**Semantics**: `it.fails(name, fn)` passes iff `fn` throws. So:

- While the bug is present → body throws → `.fails()` accepts → green
- When someone fixes the bug → body stops throwing → `.fails()` inverts → RED → the fixer is forced to flip `.fails` back to `.it` and upgrade the status

**Why this beats TODOs and commented-out tests**:

- The invariant is visible in test-run output (`✓ 1 expected to fail`) — not buried in a text file
- The moment the production code is fixed, the test harness demands explicit acknowledgment
- No silent-regression window where a "fix" accidentally gets reverted

**Convention**: title includes `(EXPECTED FAIL — <cause>)` so future maintainers don't misread a passing `it.fails` as a genuine negative test.

See [interpreting-failures.md](interpreting-failures.md) for the full workflow around known bugs.

## Where to Add New Property Tests

Follow the existing structure — each package has its own invariants directory:

| Package / App     | Invariants dir                             | Shared arbitraries                              |
| ----------------- | ------------------------------------------ | ----------------------------------------------- |
| `@repo/workspace` | `packages/workspace/__tests__/invariants/` | `_arbitraries.ts`, `_invariantChecks.ts`        |
| `@repo/renderer`  | `packages/renderer/__tests__/invariants/`  | `_rendererArbitraries.ts`, `_rendererChecks.ts` |
| `apps/web`        | `apps/web/__tests__/invariants/`           | `_appArbitraries.ts`                            |

Underscore-prefixed files are NOT auto-discovered by Vitest (the `__tests__/**/*.test.ts` glob skips them). Tests go in `*.test.ts`; reusable arbitraries and invariant helpers go in `_*.ts`.
