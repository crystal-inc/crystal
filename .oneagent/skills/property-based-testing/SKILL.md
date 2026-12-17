---
name: property-based-testing
description: Provides guidance for property-based testing in this TypeScript monorepo using fast-check + vitest. Use when writing tests, reviewing code with serialization/validation/parsing patterns, designing features, or when property-based testing would provide stronger coverage than example-based tests.
---

# Property-Based Testing Guide

Use this skill proactively during development when you encounter patterns where PBT provides stronger coverage than example-based tests.

**This monorepo's stack: `fast-check` + `vitest`.** New invariant suites use `it.prop` from `@fast-check/vitest` — that is what `.oneagent/rules/testing-conventions.md` asks for, and what the suites under `packages/renderer/__tests__/**/invariants/` do. Reach for raw `fc.assert(fc.property(...))` when you need explicit shrink configuration, seed handling, or a stateful `fc.commands` run. See [references/libraries.md]({baseDir}/references/libraries.md) for both shapes and the version constraint.

## When to Invoke (Automatic Detection)

**Invoke this skill when you detect:**

- **Serialization pairs**: `encode`/`decode`, `serialize`/`deserialize`, `toJSON`/`fromJSON`, `pack`/`unpack` (e.g. `serializeTokenStore` / `prepareTokenStoreImport`, `graph.snapshot()` / `graph.restore()`)
- **Parsers**: expression parsers, DTCG flattening/unflattening, color space conversion
- **Normalization**: `normalize`, `sanitize`, `canonicalize`, `format`
- **Validators**: `canAcceptChild`, `canBindToken`, `isInertContainer`, `hasComponent`
- **Data structures**: `SceneGraph` CRUD, `TokenStore` mutations, observer pipelines
- **Geometry / algorithms**: `resizeScope`, `rotateScope`, `hitTest`, `findInsertionTarget`, coordinate conversions
- **State machines**: any stateful object with invariants (`SceneGraph`, selection store, renderer shape map)

**Priority by pattern:**

| Pattern                                                          | Property                              | Priority |
| ---------------------------------------------------------------- | ------------------------------------- | -------- |
| encode/decode pair (`serialize`/`deserialize`, snapshot/restore) | Roundtrip                             | HIGH     |
| Pure function (geometry, coordinate conversion)                  | Multiple                              | HIGH     |
| Stateful mutation sequence (`SceneGraph` ops, `TokenStore`)      | Invariants after every step           | HIGH     |
| Validator (`canAcceptChild`, `canBindToken`)                     | Monotone / composable                 | MEDIUM   |
| Sorting / reorder                                                | Idempotence + membership preservation | MEDIUM   |
| Normalization (color spaces, path resolution)                    | Idempotence                           | MEDIUM   |
| Factory (`createNode`, `createInstance`)                         | Output invariants                     | LOW      |

## When NOT to Use

Do NOT use this skill for:

- Simple getters/setters without transformation logic
- One-off scripts or throwaway code
- Side-effectful code that cannot be isolated (rendering into a real GPU context, network calls)
- Tests where specific example cases are sufficient and edge cases are well-understood
- Integration or end-to-end testing (PBT is best for unit/component testing)

## Property Catalog (Quick Reference)

| Property           | Formula                           | When to Use                                                    |
| ------------------ | --------------------------------- | -------------------------------------------------------------- |
| **Roundtrip**      | `decode(encode(x)) === x`         | `graph.snapshot()`/`graph.restore()`, DTCG serialization, undo |
| **Idempotence**    | `f(f(x)) === f(x)`                | Normalization, `reorderChildren` with same order, `normalize`  |
| **Invariant**      | Property holds before/after       | Any `SceneGraph` op sequence                                   |
| **Commutativity**  | `f(a, b) === f(b, a)`             | Binary/set operations                                          |
| **Associativity**  | `f(f(a,b), c) === f(a, f(b,c))`   | Combining transforms                                           |
| **Identity**       | `f(x, identity) === x`            | Operations with neutral element                                |
| **Inverse**        | `f(g(x)) === x`                   | `worldToScreen`/`screenToWorld`, `rgbaToHsva`/`hsvaToRgba`     |
| **Oracle**         | `newImpl(x) === referenceImpl(x)` | Refactoring, optimizations                                     |
| **Easy to Verify** | `isSorted(sort(x))`               | Complex algorithms                                             |
| **No Exception**   | No throw on valid input           | Baseline — weakest property                                    |

**Strength hierarchy** (weakest to strongest):
No Exception → Type Preservation → Invariant → Idempotence → Roundtrip

## Decision Tree

Based on the current task, read the appropriate section:

```
TASK: Writing new tests
  → Read [{baseDir}/references/generating.md]({baseDir}/references/generating.md) (test generation patterns and examples)
  → Then [{baseDir}/references/strategies.md]({baseDir}/references/strategies.md) if input generation is complex

TASK: Designing a new feature
  → Read [{baseDir}/references/design.md]({baseDir}/references/design.md) (Property-Driven Development approach)

TASK: Code is difficult to test (mixed I/O, missing inverses)
  → Read [{baseDir}/references/refactoring.md]({baseDir}/references/refactoring.md) (refactoring patterns for testability)

TASK: Reviewing existing PBT tests
  → Read [{baseDir}/references/reviewing.md]({baseDir}/references/reviewing.md) (quality checklist and anti-patterns)

TASK: Test failed, need to interpret
  → Read [{baseDir}/references/interpreting-failures.md]({baseDir}/references/interpreting-failures.md) (failure analysis, reproducing with seed + path)

TASK: Canvas / scene-graph / renderer / selection invariants
  → Read [{baseDir}/references/scene-graph-patterns.md]({baseDir}/references/scene-graph-patterns.md) (monorepo-specific patterns with live references)

TASK: Need library reference
  → Read [{baseDir}/references/libraries.md]({baseDir}/references/libraries.md) (fast-check + vitest; why no `@fast-check/vitest`)
```

## How to Suggest PBT

When you detect a high-value pattern while writing tests, **offer PBT as an option**:

> "I notice `serializeTokenStore` / `prepareTokenStoreImport` is a serialization pair. Property-based testing with a roundtrip property would provide stronger coverage than example tests. Want me to use that approach?"

**This codebase already uses fast-check** — be direct rather than asking:

> "This codebase uses fast-check. I'll write property-based tests for this pair using a roundtrip property, following the pattern in `packages/workspace/__tests__/invariants/`."

**If user declines**, write good example-based tests without further prompting.

## Red Flags

- Recommending trivial getters/setters
- Missing paired operations (encode without decode)
- Ignoring types — in TS the strategies write themselves from the signature
- Overwhelming the user with candidates (limit to top 5–10)
- Being pushy after user declines

## Rationalizations to Reject

Do not accept these shortcuts:

- **"Example tests are good enough"** — if serialization/parsing/normalization is involved, PBT finds edge cases examples miss
- **"The function is simple"** — simple functions with complex input domains (strings, floats, nested `BaseNode`s) benefit most from PBT
- **"We don't have time"** — PBT tests are often shorter than comprehensive example suites, and `fc.commands` lets a single ~30-line property replace dozens of scenarios
- **"It's too hard to write generators"** — fast-check has excellent built-in arbitraries; our `_arbitraries.ts` files are ~200 lines and cover a whole surface
- **"The test failed, so it's a bug"** — failures require validation; see [interpreting-failures.md]({baseDir}/references/interpreting-failures.md)
- **"No crash means it works"** — "no exception" is the weakest property; always push for stronger guarantees
- **"We'll fix the bug later"** — mark it with `it.fails(...)` so the moment it's fixed the test forces you to upgrade back to `it(...)`. See [scene-graph-patterns.md]({baseDir}/references/scene-graph-patterns.md).
