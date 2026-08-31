# Task C5 Report: Mechanical Implementation Coverage Gate

## Result

- Status: implementable scope complete; exhaustive delivery-slice closure is
  blocked by two frozen contract conflicts recorded below.
- Inventory contains exactly 4,784 composite physical rows:
  1,313 nodes, 3,253 edges, 201 loops, and 17 passive contracts.
- All 17 `NODE`/`PASSIVE_CONTRACT` pairs remain distinct. Coverage is never
  keyed only by raw algorithm ID; ambiguous raw IDs fail closed.
- The current verified registration inventory contains 13 registrations,
  14 algorithm bindings, and 14 unique active test IDs. The current expected
  gap is 1,685 rows: 484 nodes, 1,132 edges, 52 loops, and 17 passive
  contracts; 1,644 are executable and 41 are contract-asserted.
- No partial implementation-coverage JSON is emitted.

## Implemented gate

- Re-runs the exact catalog projection before CLI inventory construction.
- Uses the frozen TypeScript 5.9.2 compiler through the isolated
  `typescript-task6` alias and never imports or executes product modules.
- Scans only exact registration and sibling-test allowlists, rejects symlink
  escapes and noncanonical paths, and requires module contracts to remain
  inside an allowlisted repository root.
- Discovers only exported `const Object.freeze([... ] satisfies readonly
  ImplementationCoverageRegistrationV1[])` declarations resolving to the
  frozen shared contract. Mutable, shadowed, wrapped, dynamic, additive, and
  non-static declarations fail closed.
- Requires executable registrations to resolve to emitted value declarations;
  type aliases, interfaces, ambient declarations, and erased const enums do
  not count as executable symbols.
- Requires nonempty unique algorithm and test IDs. Each test ID must occur
  exactly once in its sibling test root and belong to an active, non-skipped
  direct `test`/`it` call or a direct static-array `test.each`/`it.each` table
  whose title is exactly `$testId` and whose callback is not a generator.
- Treats each evidence module atomically. Only exact runner value imports,
  whole-clause `import type` declarations, erased type declarations, and
  recognized test calls are allowed; any executable setup, nested suite,
  side-effect import, named table, trailing mutation, or unknown statement
  discards every active ID and case row discovered in that module.
- Keeps product imports inside test callbacks, after synchronous test
  registration. This prevents import effects or writable runner properties
  from manufacturing a green but unregistered coverage title.
- Decision evidence binds the exact algorithm ID, guard, target node, and test
  ID in one active case row. Loop evidence binds exact counter, limit,
  deadline, stop targets, exhaustion results, and reachable value assertions
  in the same active table callback.
- Staged validation accepts only an opaque evidence object minted by successful
  AST discovery. User-supplied `symbolExists`/`testEvidenceExists` callbacks
  cannot forge provenance.
- Inventory mode also enforces exact evidence for the four WAIT nodes, M
  terminal, paused-delivery sink, five profile adapters through their replaced
  physical edges, and the single `alg2_m_intent` runtime ingress.
- Four package gates exist: inventory, through Plan 43, through Plan 44, and
  complete.

## TDD and verification

The attack suite was written and extended before each repair. It covers stale
topology, duplicate composite identity, missing authorization, missing adapter
edge, missing ingress evidence, disabled registrations, path/symbol attacks,
dynamic AST values, mutable/shadowed declarations, duplicate test literals,
dead/skipped/fake test APIs, poisoned runner and freeze globals, import-side
effects, non-exact placeholders, generator callbacks, decoy decision rows, and
incomplete, incorrect, or unreachable loop assertions.

Final focused evidence:

```text
C5 coverage tests:       12/12 PASS
inventory rows:          4784/4784 PASS
inventory dispositions: 1656 executable, 42 contract-asserted, 3086 disabled
API contracts:           152/152 PASS (148 frontier-run/v2)
runtime + registry:      144/144 PASS
Prettier / syntax:       PASS
```

Freeze/checkpoint evidence:

```text
dossier:                 6 documents, 1313 nodes, 3253 edges, 514 tests
authorization addendum:  4 waits, 5 adapters, 1 ingress, alg2_m_terminal
catalog:                  byte-identical, 3035102-byte profile,
                          3345783-byte TypeScript catalog
full validator:           514/514 PASS
```

Full server typecheck retains the same 55 unrelated baseline diagnostics and
has zero diagnostics under `frontier-run/v2`.

Two independent final audits passed the implementable C5 scope with no
Critical or Important findings: one adversarial quality/security review and
one frozen-spec/plan compliance review. Both reran the 12-test gate, exact
4,784-row inventory, and focused server evidence/runtime/registry matrix.

## Expected staged failure

Both `through-plan43` and `complete` run full AST discovery and then stop with
the single stable error:

```text
DELIVERY_SLICE_ASSIGNMENT_UNRESOLVED:
docs/research/design-frontier/algorithm-v0.2-implementation-coverage.generated.json was not written
```

The output file remains absent. This is an intentional fail-closed result, not
a green completion claim.

## Frozen dependent conflicts

1. `ImplementationCoverageRegistrationV1` has no evidence-facet discriminator,
   while the physical inventory contains 17 raw IDs shared by `NODE` and
   `PASSIVE_CONTRACT` rows. A raw registration therefore cannot be assigned to
   either composite row without ambiguity.
2. Plans 42 and 45 do not freeze one exact exhaustive `PLAN_45` delivery-slice
   assignment. The Task 6 registration/test allowlists also omit
   `packages/client/product` and `e2e`, even though Plan 45 requires coverage
   there.

These conflicts block only delivery-slice assignment, generated exhaustive
JSON, and staged/complete closure. Inventory, discovery, current C4 evidence,
and independent Plan 43/44 implementation work remain executable. The freeze
and dossier were not weakened to manufacture a passing artifact.
