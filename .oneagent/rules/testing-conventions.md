---
name: "Testing conventions"
description: "File-name suffixes, folder layout, and helper naming for test files across the monorepo"
globs: "**/*.test.{ts,tsx}, **/__tests__/**/_*.ts"
applyTo: "**/*.test.{ts,tsx}, **/__tests__/**/_*.ts"
---

# Testing conventions

## File-name suffixes

| Suffix | Use | Tooling |
|---|---|---|
| `*.test.ts` / `*.test.tsx` | Plain unit tests (default) | vitest |
| `*.invariants.test.ts` | Property-based invariant tests | vitest + `@fast-check/vitest` (`it.prop`) — fall back to `fc.assert(fc.property(...))` only when you need finer control |
| `*.dom.test.tsx` | Component DOM tests | vitest + React Testing Library |
| `*.types.test.ts` | Compile-time type tests (typecheck only, no runtime) | vitest `expectTypeOf` via `typecheck.include` |

**One test category per file.** Never mix `fc.property`/`it.prop` into a plain `*.test.ts`, and never import `@testing-library/react` in a file that isn't `*.dom.test.tsx`.

## Folder layout

**Invariant code lives in a dedicated `invariants/` folder per feature** — never loose alongside plain unit tests. The folder bundles the invariant test file with its arbitraries and assertion helpers so the whole property-based suite for one feature sits together.

```
packages/engine/__tests__/
├── scene/
│   ├── SceneGraph.test.ts                  ← plain unit (sibling)
│   ├── traversal.test.ts
│   └── invariants/                          ← all invariant code for this feature
│       ├── scene-graph.invariants.test.ts
│       ├── _arbitraries.ts
│       └── _invariantChecks.ts
└── variables/
    └── ...
```

Same shape for the renderer:

```
packages/renderer/__tests__/rendering/
├── GradientPatternCache.test.ts
└── invariants/
    ├── node-sync.invariants.test.ts
    ├── _rendererArbitraries.ts
    └── _rendererChecks.ts
```

**Shared invariant helpers** — when two or more features use the same arbitraries — live at the test root in a top-level `invariants/` folder:

```
apps/web/__tests__/
├── invariants/
│   └── _appArbitraries.ts                   ← shared by selection + component-system suites
├── editor/core/stores/
│   └── invariants/
│       └── selection.invariants.test.ts
└── editor/core/operations/component-nodes/
    └── invariants/
        └── component-system.invariants.test.ts
```

Single-consumer helpers stay inside their feature's `invariants/` folder. Promote a helper to the root only when a second consumer appears.

## Helper naming

**Files prefixed with `_`** (`_arbitraries.ts`, `_invariantChecks.ts`, `_rendererArbitraries.ts`, `_appArbitraries.ts`) are non-runnable support modules — fast-check arbitraries, custom assertion helpers, fixture builders.

The underscore is a contract:
- **Vitest's test-discovery glob ignores them** — they are never run as test suites.
- **It signals "support code, not a test"** to readers scanning a folder.
- **Anything in `__tests__/` without the underscore is expected to be a runnable spec.**

```
__tests__/scene/invariants/
├── scene-graph.invariants.test.ts   ← discovered + run by vitest
├── _arbitraries.ts                  ← support code (underscore prefix)
└── _invariantChecks.ts              ← support code (underscore prefix)
```

## Types-only tests (`*.types.test.ts`)

These files contain only `expectTypeOf` assertions and run exclusively under `typecheck.include` in the package's `vitest.config.ts`. They must NOT be matched by the normal `include` glob — add them to `exclude` if the default glob would catch them at runtime.

Reference config pattern (`packages/engine/vitest.config.ts`):

```ts
test: {
  include: ['__tests__/**/*.test.ts'],
  exclude: ['**/node_modules/**', '**/dist/**', '__tests__/**/*.types.test.ts'],
  typecheck: {
    enabled: true,
    include: ['__tests__/**/*.types.test.ts'],
  },
}
```

The file-name stem must match the source file under test, e.g. `types.ts` → `types.types.test.ts` (`<source-stem>.<category>.test.ts`).

## Property-based testing

Prefer `@fast-check/vitest` `it.prop` (and `test.prop`) when writing new invariants — the sugar collapses the boilerplate of `fc.assert(fc.property(...))` and integrates with vitest's test reporter. We pin `^0.3.0` which supports vitest 3.x.

```ts
import { it, fc } from '@fast-check/vitest';

it.prop([fc.integer(), fc.integer()])('addition is commutative', (a, b) => {
  expect(add(a, b)).toBe(add(b, a));
});
```

Use plain `fc.assert(fc.property(...))` only when you need explicit shrink configuration, custom seed handling, or stateful command runs that don't fit the `it.prop` shape.

For deeper guidance on arbitraries, shrinking, seed-based reproduction, and stateful command testing, see the `property-based-testing` skill in `.oneagent/skills/`.
