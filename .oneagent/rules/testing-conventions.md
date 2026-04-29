---
name: "Testing conventions"
description: "File-name suffixes, co-location rules, and helper naming for test files across the monorepo"
globs: "**/*.test.{ts,tsx}, **/__tests__/**/_*.ts"
applyTo: "**/*.test.{ts,tsx}, **/__tests__/**/_*.ts"
---

# Testing conventions

## File-name suffixes

| Suffix | Use | Tooling |
|---|---|---|
| `*.test.ts` / `*.test.tsx` | Plain unit tests (default) | vitest |
| `*.invariants.test.ts` | Property-based invariant tests | vitest + `fc.assert(fc.property(...))` |
| `*.dom.test.tsx` | Component DOM tests | vitest + React Testing Library |
| `*.types.test.ts` | Compile-time type tests (typecheck only, no runtime) | vitest `expectTypeOf` via `typecheck.include` |

One test category per file. Never mix `fc.assert` property tests into a plain `*.test.ts`, and never import `@testing-library/react` in a file that isn't `*.dom.test.tsx`.

## Co-location rule

**Invariant tests (`*.invariants.test.ts`) live per-feature**, next to the plain unit tests for the same source code.

```
packages/engine/__tests__/
├── scene/
│   ├── SceneGraph.test.ts              ← plain unit
│   └── scene-graph.invariants.test.ts  ← property-based, co-located
├── variables/
│   └── ...
```

**Shared invariant helpers** (used by two or more feature test files) live at the `__tests__/` root of the package:

```
apps/web/__tests__/
├── _appArbitraries.ts            ← shared helper (used by selection + component-system suites)
├── editor/core/stores/
│   └── selection.invariants.test.ts
└── editor/core/operations/component-nodes/
    └── component-system.invariants.test.ts
```

Single-consumer helpers move alongside their test (no shared root needed).

## Helper naming

Underscore-prefix (`_arbitraries.ts`, `_invariantChecks.ts`, `_rendererArbitraries.ts`) keeps Vitest's test-discovery glob from auto-running them as test suites. This is the single naming convention for all non-runnable support files under `__tests__/`.

```
__tests__/scene/
├── scene-graph.invariants.test.ts  ← discovered + run by vitest
├── _arbitraries.ts                 ← NOT discovered (underscore prefix)
└── _invariantChecks.ts             ← NOT discovered (underscore prefix)
```

## Types-only tests (`*.types.test.ts`)

These files contain only `expectTypeOf` assertions and run exclusively under `typecheck.include` in the package's `vitest.config.ts`. They must NOT be matched by the normal `include` glob — add them to `exclude` if the default glob would catch them at runtime.

Reference config pattern (packages/engine/vitest.config.ts):

```ts
typecheck: {
  include: ['**/__tests__/**/*.types.test.ts'],
},
exclude: [...configDefaults.exclude, '**/*.types.test.ts'],
```

## Property-based test details

For guidance on `fc.property`, `fc.commands`, shrinking, seed-based reproduction, and the `@fast-check/vitest` helper, see the `superpowers:property-based-testing` skill.
