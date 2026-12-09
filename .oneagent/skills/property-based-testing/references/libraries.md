# PBT Libraries — This Monorepo

## Our Stack

**`fast-check` + `vitest`**. Both are already installed (see the root
`pnpm-workspace.yaml` catalog). Two shapes are in use; `it.prop` is the default
for new invariant suites (see below), and raw `fc.assert(fc.property(...))` is
what you reach for when you need explicit control:

```ts
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

it('property name', () => {
  fc.assert(
    fc.property(arbSomething, (x) => {
      expect(f(x)).toEqual(g(x));
    }),
    { numRuns: 100 },
  );
});
```

See `packages/engine/__tests__/scene/invariants/scene-graph.invariants.test.ts`
for that shape.

## `@fast-check/vitest` — the default for new suites

`@fast-check/vitest@^0.3.0` adds `it.prop([...])` / `test.prop` sugar over
`fc.assert(fc.property(...))`, and integrates with vitest's reporter so a
failing property names itself and prints its seed.

```ts
import { fc, it } from '@fast-check/vitest';

it.prop([fc.integer(), fc.integer()])('addition commutes', (a, b) => {
  expect(add(a, b)).toBe(add(b, a));
});
```

It WORKS here, and this is worth stating plainly because an older note in this
repo claimed the opposite: the 0.3.x line declares its vitest peer as
`^1 || ^2 || ^3 || ^4`, so it runs on our vitest 3.x. (0.4.0 tightened that peer
to `^4.1.0`, which would break us — hence the 0.3.0 pin in the workspace
catalog.) Several suites under `packages/renderer/__tests__/**/invariants/`
already import it.

Prefer it for new invariants — `.oneagent/rules/testing-conventions.md` asks for
it. Keep raw `fc.assert` where you need explicit shrink configuration, seed
handling, or a stateful `fc.commands` run.

## When to Use `fc.commands` (Stateful / Model-Based)

Reach for `fc.commands` + `fc.modelRun` when:

- The thing under test is **stateful** (mutable `SceneGraph`, `TokenStore`, observer pipeline)
- Bugs surface **mid-sequence**, not just on final state
- You want a lightweight `Model` that tracks only enough to _know_ which ops are legal, letting the shrinker work effectively

Live example: `packages/engine/__tests__/scene/_arbitraries.ts` — each command class (`AddRectCommand`, `RemoveCommand`, `MoveCommand`, `ReorderCommand`, `UpdateTransformCommand`) implements `fc.Command<Model, SceneGraph>`:

- `check(model)` — is this command legal in the current model state? (Keeps the shrinker from wasting time on impossible ops.)
- `run(model, real)` — apply to both; property assertions run inside `run`.
- `toString()` — what appears in the shrunk counterexample output.

Driver:

```ts
fc.assert(
  fc.property(fc.commands([arbCommand], { maxCommands: 50 }), (cmds) => {
    const setup = () => ({ model: freshModel(), real: freshGraph().graph });
    fc.modelRun(setup, cmds);
  }),
  { numRuns: 50 },
);
```

The `Model` holds only what `check()` needs: a `Set<string>` of live ids, a `Set<string>` of frame ids, and a `Map<string, string | null>` from id to parent. The real `SceneGraph` holds everything — **the assertion runs on the real object inside each `run()`**, so any broken invariant surfaces at the earliest command.

## Shrinking

fast-check automatically shrinks counterexamples toward minimality — for `fc.commands`, that means dropping individual ops and trying smaller hints. Every arbitrary in our suites shrinks well because:

- Op hints are integers (`fc.integer({ min, max })`), not hardcoded ids — the shrinker can try smaller indices
- Ids come from `fc.string({ minLength: 1, maxLength: 4 })` — bias toward short ids
- `check()` in command classes rejects impossible ops so the shrinker explores valid sequences only

### When to disable shrinking

Rare. Use `arb.noShrink()` only when:

- A `.map(...)` transformation is **non-monotonic** (smaller input → larger or equally-surprising output), so shrinking returns misleading counterexamples
- The arbitrary wraps a true-random resource (a fresh `Y.Doc`) that can't be meaningfully shrunk

For the vast majority of our tests, leave shrinking on.

## Reproducing Failures

fast-check prints `{ seed, path }` on failure. Paste into `fc.assert`:

```ts
fc.assert(fc.property(arbOpSequence(30), prop), {
  seed: -1743210188,
  path: '11:2:1:0',
  endOnFailure: true,
});
```

- `seed` re-seeds the PRNG
- `path` pins the _shrunk_ counterexample so you replay exactly the minimised failing case
- `endOnFailure: true` prevents trying additional runs after the first reproducer succeeds

Once fixed, **delete** `{ seed, path }` from the regression test so it returns to random sampling — but keep the explanatory test name ("regression: I-H4 violated by add-then-remove").

## Configuration

Per-call:

```ts
fc.assert(fc.property(arb, pred), {
  numRuns: 200,
  seed: 42,
  verbose: fc.VerbosityLevel.Verbose,
});
```

Global (apply once, e.g. in `vitest.setup.ts`):

```ts
import fc from 'fast-check';
fc.configureGlobal({ numRuns: 200 }); // raise the default from 100
```

We don't currently set global config — tests opt in per-suite.

## Installation

Already installed. Root `package.json`:

```json
"devDependencies": {
  "@fast-check/vitest": "^0.3.0",
  "fast-check": "^4.7.0",
  ...
}
```

Any workspace that wants PBT can just import — no extra install.

## Detection in the Codebase

```bash
# Find property-based tests
rg "fc\.(assert|property|commands|modelRun)" --type ts

# fast-check imports
rg "from 'fast-check'" --type ts

# Shared arbitrary modules (underscore-prefixed so Vitest skips them)
rg --files -g "_*arbitraries*.ts" -g "_*Arbitraries*.ts"
```

## If You Work on Other Stacks

Brief pointer only — the rest of this skill assumes TS:

| Language | Library          | One-line usage                                   |
| -------- | ---------------- | ------------------------------------------------ |
| Python   | Hypothesis       | `from hypothesis import given, strategies as st` |
| Rust     | proptest         | `proptest! { #[test] fn ... {} }`                |
| Solidity | Echidna / Medusa | property functions named `echidna_*`             |

These are **not** used in this monorepo. If you're touching a non-TS project (rare), see the upstream docs; this skill file is the single source of truth for our TS work.
