---
name: 'Testing conventions'
description: 'What a test must check, when a test is redundant, and the file naming, layout and helper rules for tests across the monorepo'
globs: '**/*.test.{ts,tsx}, **/__tests__/**/_*.ts, **/tests/**/*.rs'
applyTo: '**/*.test.{ts,tsx}, **/__tests__/**/_*.ts, **/tests/**/*.rs'
paths:
  - '**/*.test.{ts,tsx}'
  - '**/__tests__/**/_*.ts'
  - '**/tests/**/*.rs'
---

# Testing conventions

## What a test is for

A test earns its place by failing when behaviour someone relies on breaks.
These rules apply to every unit, integration, invariant and DOM test, in
TypeScript and in Rust. E2E specs have their own rules in `testing/e2e`.

**Test behaviour at its owner, through its public surface.** Call the function,
class, hook, module or crate API the rest of the code calls, and assert on what
it returns, the state it leaves, or what a user sees. A test that reaches into
private fields, counts internal calls or asserts the order of internal steps
breaks on every refactor and catches nothing the behavioural test would miss.
Test a rule once, at the module that owns it; callers that only pass it through
do not test it again.

**Every test must be able to fail for a real defect.** Before keeping a test,
name the bug it would catch. A test is redundant when:

- it asserts nothing a defect could change: only that a call does not throw,
  that a value is defined, or that a mock was called with what the test just
  passed it;
- it tests the compiler, the framework or a dependency: a TypeScript type, a
  Rust signature, a constant equal to itself, a re-export, a getter returning a
  field, React rendering a prop;
- it repeats another test: same behaviour, same boundary, different literal
  values. Fold such cases into one table-driven test or one property;
- it pins incidental output: a large snapshot or a full object compared field by
  field when the behaviour is one field;
- its mocks replace the code under test, so it only checks the mock.

**Prefer fewer, stronger tests.**

- One table-driven test over many near-copies.
- A property (`*.invariants.test.ts`) over a list of examples when a rule holds
  for every input.
- One integration test through the real collaborators over unit tests of each
  layer with the others mocked. Mock only at I/O boundaries: network, file
  system, platform host, time.

**Keep these even when coverage would not drop without them:**

- a regression test for a bug that shipped, named for the behaviour it protects;
- an invariant or property test that guards a documented rule;
- an architecture or boundary test that enforces a rule from a README or a
  `.oneagent/rules` file (import boundaries, layering);
- a contract test at a wire, file-format or released-client boundary (see
  `shipped-client-compatibility.md`).

**How redundancy is measured.** A test may be removed when the package keeps at
least 90% of its line and branch coverage AND the mutants it kills are killed
by another test. Mutation testing runs Stryker for TypeScript and
`cargo-mutants` for Rust: each makes small deliberate defects and reports which
tests catch them. A test that catches no defect another test does not catch
adds run time and maintenance but no protection.

## File-name suffixes

| Suffix                     | Use                                                  | Tooling                                                                                                                 |
| -------------------------- | ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `*.test.ts` / `*.test.tsx` | Plain unit tests (default)                           | vitest                                                                                                                  |
| `*.invariants.test.ts`     | Property-based invariant tests                       | vitest + `@fast-check/vitest` (`it.prop`) — fall back to `fc.assert(fc.property(...))` only when you need finer control |
| `*.dom.test.tsx`           | Component DOM tests                                  | vitest + React Testing Library                                                                                          |
| `*.types.test.ts`          | Compile-time type tests (typecheck only, no runtime) | vitest `expectTypeOf` via `typecheck.include`                                                                           |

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
└── tokens/
    └── ...
```

Same shape for the renderer delta layer:

```
packages/renderer/__tests__/render-core/delta/
├── DeltaSerializerV2.test.ts
└── invariants/
    ├── delta.invariants.test.ts
    ├── transformEquivalence.invariants.test.ts
    └── _arbitraries.ts
```

**Shared invariant helpers** — when two or more features use the same arbitraries — live at the test root in a top-level `invariants/` folder:

```
packages/client/product/__tests__/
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

These files contain only `expectTypeOf` assertions and run exclusively under `typecheck.include`. They must NOT be matched by the normal runtime `include` glob. `@repo/vitest-config` holds the shared options, as `@repo/eslint-config` does for lint:

```ts
import { testTimeouts, typecheckOnlyTests } from '@repo/vitest-config';

test: {
  ...testTimeouts,
  include: ['__tests__/**/*.test.ts'],
  ...typecheckOnlyTests,
}
```

The file-name stem must match the source file under test, e.g. `types.ts` → `types.types.test.ts` (`<source-stem>.<category>.test.ts`).

## Property-based testing

Prefer `@fast-check/vitest` `it.prop` (and `test.prop`) when writing new invariants — the sugar collapses the boilerplate of `fc.assert(fc.property(...))` and integrates with vitest's test reporter. The `testing` catalog pins it alongside `vitest`, so the two move together.

```ts
import { it, fc } from '@fast-check/vitest';

it.prop([fc.integer(), fc.integer()])('addition is commutative', (a, b) => {
  expect(add(a, b)).toBe(add(b, a));
});
```

Use plain `fc.assert(fc.property(...))` only when you need explicit shrink configuration, custom seed handling, or stateful command runs that don't fit the `it.prop` shape.

For deeper guidance on arbitraries, shrinking, seed-based reproduction, and stateful command testing, see the `property-based-testing` skill in `.oneagent/skills/`.

## DOM tests (`*.dom.test.tsx`)

### Use `userEvent`, not `fireEvent`

Always reach for `@testing-library/user-event` (`v14+`). `fireEvent` dispatches a single low-level DOM event — `userEvent.type` simulates the full keyboard sequence (`keyDown` → `keyPress` → `input` → `keyUp`) per character, mirroring what a real user does. Tests built on `fireEvent` regularly pass while the same flow is broken in the browser, because the component never sees `keyDown`/`keyUp` and skips logic that depends on them.

```ts
// Bad — single event, easy to write tests that pass on broken UI
fireEvent.change(input, { target: { value: '10' } });

// Good — full keystroke sequence, matches real user behaviour
const user = userEvent.setup();
await user.click(input);
await user.clear(input);
await user.type(input, '10');
```

`fireEvent` stays valid for the rare cases where you need to dispatch a specific synthetic event that `userEvent` doesn't model (custom events, scroll, programmatic submit). Reserve it for those — start every test with `userEvent`.

### Query priority — no `data-testid` in production

```
1. getByRole({ name })           ← preferred
2. getByLabelText                ← form fields
3. getByPlaceholderText
4. getByText
5. getByDisplayValue             ← avoid as primary (couples to current state)
6. getByAltText / getByTitle
7. getByTestId                   ← LAST RESORT
```

Do **not** add `data-testid` attributes (or `id`/`aria-label` props existing only for tests) to production components. If a component cannot be queried by role or label, fix the component — almost always the missing piece is a real accessibility gap.

The idiomatic way to give an input an accessible name without a prop API is to wrap the input in a `<label>` at the call site:

```tsx
// In the component or modal
<label className="...">
  <span>Value</span>
  <ValueInputSwitch ... />
</label>

// In the test
const input = screen.getByLabelText('Value');
```

HTML implicitly associates the wrapped input with the label — RTL's `getByLabelText` finds it. No prop pollution, full a11y win.

### Custom render with providers

Each `@repo/product` DOM test goes through a `renderWithDoc` helper in `packages/client/product/__tests__/_test-utils.tsx`. It opens a fresh in-memory `WorkspaceDoc`, wraps the UI in `WorkspaceDocProvider`, returns the underlying `doc` plus a pre-configured `userEvent` instance. The `setup` callback seeds sets/modes before render.

```tsx
const { user, doc } = await renderWithDoc(<EditTokenModal ... />, {
  setup: (doc) => doc.tokenStore.addSet({ id: 's', name: 'X', tokens: {} }),
});
```

### `findBy` for appearance, `waitFor + getBy` for state changes

`findBy*` is `getBy* + waitFor` for "wait until it appears". Use it when an element doesn't exist yet. For an element that's already in the DOM and you're waiting for it to change (gain a `disabled` attribute, change text), use `waitFor(() => expect(...))` with `getBy*` — `findBy*` resolves on appearance, not on state changes.

### Vitest setup

DOM tests run under `jsdom`, not `happy-dom`. happy-dom drops keystroke events when combined with `@testing-library/user-event` + React 19 controlled inputs (only the first character lands), making it unusable for typing-into-input flows.

In `packages/client/product/vitest.config.ts` we use the `projects` API to assign `environment: 'jsdom'` for files matching `*.dom.test.tsx`, leaving everything else on `node`. (Replaces the deprecated `environmentMatchGlobs`, removed in vitest 4.)

```ts
test: {
  projects: [
    { test: { name: 'unit', environment: 'node', exclude: ['**/*.dom.test.tsx'], ... } },
    { test: { name: 'dom',  environment: 'jsdom', include: ['**/*.dom.test.tsx'] } },
  ],
}
```

An inline project inherits the root config (Vitest 5), and its arrays (`plugins`, `setupFiles`, `exclude`) are appended to the root's. Put what every project shares (`resolve`, `plugins`, `testTimeouts`) at the root once, and give a project only its additions: repeating a root plugin in a project runs it twice.

Mock cleanup: `vi.restoreAllMocks()` restores only `vi.spyOn` spies; it no longer resets `vi.fn()` or module mocks. A file that queues answers on module mocks (`mockResolvedValue`, `mockRejectedValueOnce`) resets them after each test (`mockReset()` or `vi.resetAllMocks()`), or an unused answer reaches the next test. `vi.spyOn` on a method that is already a mock returns that same mock, history included.

### What to test (Trophy, not Pyramid)

Lean on **integration-style** DOM tests over isolated component tests: render a full feature (modal, panel, picker) with a real `WorkspaceDoc`, drive it the way a user does (click/type/Enter), assert against the resulting store state. These catch the broadest range of bugs — focus traps, controlled-input ordering, debounce races, provider wiring — that pure unit tests miss. Keep mocks minimal; mock only at I/O boundaries (network, external plugin bridges), never internal modules of the feature you're testing.
