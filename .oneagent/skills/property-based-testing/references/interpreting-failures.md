# Interpreting Property-Based Test Failures

How to analyze fast-check failures and determine if they represent genuine bugs.

## The Self-Reflection Problem

Property-based testing generates many failing examples. Not all failures are bugs:

- **Test bugs**: property is wrong, arbitrary generates invalid inputs
- **Ambiguous specs**: behavior undefined for edge cases
- **Genuine bugs**: code violates a documented guarantee

Before reporting a bug, **validate the failure** through systematic analysis.

## fast-check Failure Output

A typical failure looks like:

```
Property failed after 12 tests
{ seed: -1743210188, path: "11:2:1:0", endOnFailure: true }
Counterexample: [[ {kind:"addRect",id:"r-a",parentHint:null},
                   {kind:"remove",targetHint:0} ]]
Shrunk 6 time(s)

Got error: Error: I-H4: frame 'src' shadow childrenIds ["a"] != authoritative []
```

The important pieces:

- **`seed`** and **`path`** — paste these into `fc.assert(..., { seed, path })` to re-run exactly this failing case during debugging. fast-check shrinks before replaying, so `path` pins the already-minimised counterexample.
- **Counterexample** — the shrunk input. For `fc.commands`, each command's `toString()` is printed (e.g. `AddRect('r-a', parent#root) Remove(#0)`), so naming commands clearly pays off.
- **Error message** — the message from `expect(...)` or a thrown `Error`. Our `assertHierarchyInvariants` prefixes invariant IDs (`I-H4: …`) so a failure immediately tells you which rule broke.

## Failure Analysis Workflow

### 1. Reproduce with the Seed

Paste `seed` and `path` into a regression test:

```ts
import fc from 'fast-check';

it('regression: I-H4 violated by add-then-remove (seed -1743210188)', () => {
  fc.assert(
    fc.property(arbOpSequence(30), (ops) => {
      const { graph } = freshGraph();
      applyOps(graph, ops);
      assertHierarchyInvariants(graph);
    }),
    { seed: -1743210188, path: '11:2:1:0', endOnFailure: true },
  );
});
```

This re-runs the _exact_ shrunk counterexample. Keep it while you debug. Once the bug is fixed, delete the `{ seed, path }` options so the test returns to random sampling.

If the seed reproduces reliably, the failure is deterministic (good — not flakiness).

### 2. Ground the Property

Before assuming a bug, verify your property against authoritative sources:

| Source                        | What it tells you                                                                                                                             |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| **Type signatures**           | Return type, nullability, narrowing guards (`hasComponent`)                                                                                   |
| **TSDoc**                     | Explicit guarantees, preconditions                                                                                                            |
| **Function / invariant name** | `canAcceptChild` implies yes/no, nothing more                                                                                                 |
| **Error handling**            | What inputs should throw vs be accepted silently                                                                                              |
| **Existing unit tests**       | Implicit contracts — if `scene-graph.test.ts` already covers `moveNode(id, id)` and expects `void`, your property should not assume it throws |
| **Architecture docs**         | `.oneagent/rules/packages-engine-architecture.md` etc. — these are auto-synced from package READMEs                                           |

**Example**: you write `expect(graph.getNode(removedId)).toBeUndefined()` and it fails. Before reporting: `SceneGraph.removeNode` TSDoc says "recursive — removes descendants". Does the counterexample hit a removed descendant? Yes → property is correct, report bug. Descendants were NOT in the subtree of `removedId`? Your property mis-reads the spec.

### 3. Check Arbitrary Realism

Does the arbitrary generate inputs the function should actually handle?

**Red flags**:

- Generating `BaseNode` shapes without required components (`transform`, `appearance`) — our tests always use `makeRect`/`makeFrame` factories that build valid nodes
- Floats outside a realistic range (`rotation: 1e308`)
- Op sequences that reference ids which never existed — our "hint modulo live list" pattern avoids this; if your arbitrary hardcodes ids, double-check

**Questions to ask**:

- Would production code ever pass this input?
- Does the TSDoc exclude this case?
- Is this a precondition violation, not a bug?

### 4. Classify the Failure

| Symptom                                               | Likely cause               | Action                                                        |
| ----------------------------------------------------- | -------------------------- | ------------------------------------------------------------- |
| Fails on an edge case not mentioned in TSDoc          | Ambiguous spec             | Clarify with a teammate / open discussion                     |
| Fails on input that violates documented preconditions | Over-constrained arbitrary | Fix the arbitrary                                             |
| Property contradicts type signature or TSDoc          | Wrong property             | Fix the property                                              |
| Clear violation of documented guarantee               | Genuine bug                | Fix it, or mark with `it.fails(...)` if a fix is out of scope |
| Behavior differs from a sibling function              | Possible inconsistency     | Investigate — might be a design decision                      |

### 5. Decide Action

- **Test bug** → fix the property or arbitrary; don't open an issue
- **Ambiguous spec** → discuss and update the docstring / invariants list
- **Genuine bug + can fix now** → fix and remove the regression repro's `{ seed, path }`
- **Genuine bug + can't fix in this pass** → convert to `it.fails(...)` (see below) so it documents itself

## Marking Known Bugs with `it.fails(...)`

**Pattern**: vitest's `it.fails(name, fn)` passes iff the body throws. Use it to capture invariants that are currently violated by production code.

```ts
// Live example from apps/web/__tests__/invariants/selection.invariants.test.ts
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

Why this is better than a TODO or a commented-out test:

- The bug is visible in the test run output (`✓ 1 expected to fail`)
- The second someone fixes the prune hook, the body stops throwing → `.fails()` inverts → the test FAILS the build → the committer is forced to flip `.fails` back to `.it`
- No silent regression window

**Convention** — include "(EXPECTED FAIL — \<cause\>)" in the title so future maintainers don't misread it.

## Property Grounding Checklist

Before reporting a failure as a genuine bug, verify:

- [ ] Property matches the documented return type
- [ ] Property matches TSDoc guarantees
- [ ] Input is within the documented domain (preconditions met)
- [ ] No `.filter(...)` unintentionally generates the failing case
- [ ] Checked existing tests don't contradict your property
- [ ] Behavior contradicts docs, not just personal expectations
- [ ] You can reproduce with the printed `{ seed, path }`

## Bug Report Template

````markdown
## Summary

[One-line description]

## Minimal Reproducer

```ts
import fc from 'fast-check';
import { freshGraph, makeRect } from './path/_arbitraries';

it('regression: I-H4 violated by …', () => {
  fc.assert(
    fc.property(arbOpSequence(30), (ops) => {
      // ...
    }),
    { seed: -1743210188, path: '11:2:1:0' },
  );
});
```
````

## Expected

According to [TSDoc / invariant spec / architecture doc], `<function>` must [specific guarantee].

## Actual

`<error message from expect()>`

## Evidence

- TSDoc: "[relevant quote]"
- Invariant list: `I-H4` in `_invariantChecks.ts`

## Environment

- Package: `@repo/workspace`
- Vitest version: X.Y
- Node version: X.Y

```

## Real-World Failure Patterns

### Observer-pipeline drain race (I-O family)

Property: `getRecentChangedNodeIds` returns all nodes modified since the last drain.

Observed failure: after adding a node and immediately polling, the id is missing. Grounding: the observer's `finally` clears `changedNodeIds` before the DirtyTracker polls. Fix: introduce a `pendingChangedNodeIds` accumulator that survives the finally. See regression test `regression: getRecentChangedNodeIds survives observer clear (pending accumulator)` in `scene-graph.invariants.test.ts`.

### Shadow / index disagreement (I-H4)

Property: `frame.components.children.childrenIds === graph.getChildIds(frame.id)`.

Observed failure: after `moveNode(a, dst)`, `src.children.childrenIds` still contains `a`. Grounding: Yjs-backed hierarchy uses `parentId + sys:index`; the shadow `childrenIds` on the frame must be re-projected on every mutation. Fix: re-project on add/move/remove. Regression test: `regression: moveNode updates old AND new parent childrenIds in one batch`.

### Selection-prune on delete (I-Sel1)

Property: `selectedIds ⊆ existingNodeIds`.

Observed failure: after `removeNode(selected)`, the id lingers in `selectedIds`. Grounding: the selection store has no subscription to node removal. Status: currently marked `it.fails(...)` — the missing prune hook is a known open bug.

### Roundtrip on edge cases

Property: `deserialize(serialize(store)) === store`.

Observed failure: a `TypedValue<'color'>` with `{ kind: 'expression', expr: '' }` roundtrips to `undefined`. Grounding: DTCG format requires non-empty expressions — empty strings should be rejected at construction. Action: either tighten the arbitrary (`fc.string({ minLength: 1 })`) if the domain forbids empty expressions, or fix serialize to preserve them.

## When NOT to Report

Do not report as bugs:

1. **Precondition violations**: if TSDoc says "positive integer" and your arbitrary yielded `-1`
2. **Undefined behavior**: spec explicitly says "result undefined when `clipContent: false` and descendants extend outside bounds"
3. **Implementation details**: relying on undocumented internal behavior (ordering of map iteration, etc.)
4. **Flakiness disappears with a realistic arbitrary**: probably a test-only artifact

## Confidence Threshold

Report only when you can answer YES to all:

1. Did you reproduce with the printed `{ seed, path }`?
2. Did you verify the property against types / TSDoc / architecture docs?
3. Can you cite a specific documented guarantee that's violated?
4. Is the failing input within the documented domain?
5. Have you ruled out arbitrary bugs and ambiguous specs?

If uncertain on any point, open a discussion or mark the test `it.fails(...)` with a clear "(EXPECTED FAIL — why)" — don't file a ghost bug.
```
