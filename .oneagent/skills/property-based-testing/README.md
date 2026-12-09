# Property-Based Testing Skill

A Claude Code skill tailored to this monorepo's stack: **`fast-check` + `vitest`** with raw `fc.assert(fc.property(...))`.

## What This Skill Does

When activated, this skill helps Claude:

- **Detect PBT opportunities** — recognises patterns like encode/decode pairs, validators, normalizers, pure functions, stateful invariants, and scene-graph ops
- **Generate property-based tests** — creates tests with appropriate arbitraries, properties, and edge cases, matching the monorepo's conventions
- **Review existing PBT tests** — identifies tautologies, vacuous tests, weak assertions, over-filtered arbitraries, and missing `it.fails(...)` markers
- **Design with properties** — uses property-driven development to define invariants before implementation
- **Refactor for testability** — pushes impure logic down toward `@repo/engine`, extracts pure cores, adds missing inverse operations

## Stack

| Layer       | What we use                                                                                                                                     |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| PBT library | `fast-check` ^4.7                                                                                                                               |
| Test runner | `vitest` 3.x                                                                                                                                    |
| Sugar       | **None** — raw `fc.assert(fc.property(...))`. See [references/libraries.md](references/libraries.md) for why we don't use `@fast-check/vitest`. |

## File Structure

```
property-based-testing/
├── SKILL.md                            # Entry point — detection patterns + routing
├── README.md                           # This file
└── references/
    ├── generating.md                   # How to write property-based tests
    ├── reviewing.md                    # How to evaluate test quality
    ├── strategies.md                   # fast-check arbitrary patterns
    ├── design.md                       # Property-Driven Development workflow
    ├── refactoring.md                  # Making code more testable
    ├── libraries.md                    # fast-check + vitest setup + why no `@fast-check/vitest`
    ├── interpreting-failures.md        # Analysing fast-check failures, seed/path repros, `it.fails()`
    └── scene-graph-patterns.md         # Monorepo-specific patterns with live references
```

## Usage

The skill activates automatically when Claude detects relevant patterns:

- Serialization pairs (`serializeTokenStore` / `deserializeTokenStore`, `graph.snapshot()` / `graph.restore()`)
- Validators (`canAcceptChild`, `canBindToken`, `hasComponent`)
- Pure functions with clear input/output types (geometry, coordinate conversion)
- Stateful ops whose invariants must hold under any op sequence
- Observer-pipeline properties (version monotonicity, drain, fan-out)

You can also invoke it explicitly by asking Claude to use property-based testing.

### Example Prompts

```
"Write property-based tests for this serializer pair"
"Review this fast-check property for quality issues"
"Help me design this feature using properties first"
"This function mixes Yjs and domain logic — how should I refactor it?"
"Generate invariants for the new component-set operation"
```

## Live References

The skill points to concrete examples in the repo:

| Pattern                                            | File                                                                     |
| -------------------------------------------------- | ------------------------------------------------------------------------ |
| Hierarchy invariants + `assertHierarchyInvariants` | `packages/workspace/__tests__/invariants/_invariantChecks.ts`            |
| `fc.commands` stateful driver for `SceneGraph`     | `packages/workspace/__tests__/invariants/_arbitraries.ts`                |
| Renderer projection invariants + fake host         | `packages/renderer/__tests__/invariants/_rendererChecks.ts`              |
| Selection invariants with `it.fails(...)`          | `apps/web/__tests__/invariants/selection.invariants.test.ts`             |
| Undo roundtrip property                            | `packages/workspace/__tests__/invariants/scene-graph.invariants.test.ts` |

## Property Quick Reference

| Property      | Pattern                           | Use Case                                |
| ------------- | --------------------------------- | --------------------------------------- |
| Roundtrip     | `decode(encode(x)) === x`         | Serialization, undo                     |
| Idempotence   | `f(f(x)) === f(x)`                | Normalization, reorder-with-same-order  |
| Invariant     | `property(f(x))` holds            | `SceneGraph` ops, Token-store mutations |
| Commutativity | `f(a,b) === f(b,a)`               | Binary operations                       |
| Oracle        | `newImpl(x) === referenceImpl(x)` | Refactoring                             |
