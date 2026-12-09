# Generating Property-Based Tests

How to create complete, runnable property-based tests in this monorepo.

Stack: **`fast-check` + `vitest`**, using raw `fc.assert(fc.property(...))`. See [libraries.md](libraries.md) for why we don't use `@fast-check/vitest`.

## Process

### 1. Analyze Target Function

- Read function signature, types, and TSDoc
- Understand input types and constraints (TS types already document most of it)
- Identify output type and expected behavior
- Note preconditions or invariants
- Check existing example-based tests as hints

### 2. Design Input Arbitraries

Create appropriate fast-check arbitraries for each input parameter.

**Principles**:

- Build constraints INTO the arbitrary, not via `.filter(...)` (high rejection rate is slow and shrinks poorly)
- Use realistic size limits (`maxLength`, `max`) to prevent slow tests
- Match real-world constraints — don't generate inputs the function will never see

### 3. Identify Applicable Properties

| Property             | When to Use            | Test Pattern                                     |
| -------------------- | ---------------------- | ------------------------------------------------ |
| Roundtrip            | encode/decode pairs    | `expect(decode(encode(x))).toEqual(x)`           |
| Idempotence          | normalization, sorting | `expect(f(f(x))).toEqual(f(x))`                  |
| Invariant            | any transformation     | `assertInvariants(f(x))`                         |
| No exception         | all functions (weak)   | `expect(() => f(x)).not.toThrow()`               |
| Type preservation    | typed functions        | use TS — if it typechecks, the type is preserved |
| Length preservation  | collections            | `expect(f(xs).length).toBe(xs.length)`           |
| Element preservation | sorting, shuffling     | `expect(new Set(f(xs))).toEqual(new Set(xs))`    |
| Ordering             | sorting                | `for (i) expect(f(xs)[i] <= f(xs)[i+1])`         |
| Oracle               | when reference exists  | `expect(f(x)).toEqual(referenceImpl(x))`         |
| Commutativity        | binary ops             | `expect(f(a, b)).toEqual(f(b, a))`               |

### 4. Generate Test Code

Create test functions with:

- Descriptive titles — the title IS the property ("I-H4: frame.childrenIds mirrors getChildIds(frame.id)")
- Appropriate `numRuns` for the context
- Explicit example tests alongside the property for critical edge cases

### 5. Include Edge Cases

fast-check biases toward small values automatically, but always add explicit examples as normal `it(...)` tests:

```ts
it('edge: empty array', () => expect(sort([])).toEqual([]));
it('edge: single element', () => expect(sort([1])).toEqual([1]));
it('edge: duplicates', () => expect(sort([1, 1, 1])).toEqual([1, 1, 1]));
```

## Settings Recommendations

```ts
// Dev (fast feedback) — defaults (100) are usually fine.

// CI (thorough)
fc.assert(fc.property(...), { numRuns: 200 });

// Nightly / release (exhaustive)
fc.assert(fc.property(...), { numRuns: 1000 });

// Slow arbitraries (e.g. stateful op sequences) — keep lower
fc.assert(fc.property(fc.commands([arbCommand], { maxCommands: 50 }), ...), {
  numRuns: 50,
});
```

## Example Test Patterns

### Roundtrip (Encode/Decode)

```ts
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  serializeTokenStore,
  deserializeTokenStore,
} from '@repo/engine/tokens';

it('roundtrip: deserialize(serialize(store)) === store', () => {
  fc.assert(
    fc.property(arbTokenStore(), (store) => {
      const serialized = serializeTokenStore(store);
      const back = deserializeTokenStore(serialized);
      expect(back).toEqual(store);
    }),
  );
});
```

### Idempotence

```ts
it('reorderChildren with same order is a no-op', () => {
  fc.assert(
    fc.property(
      arbFrameWithNKids({ min: 2, max: 8 }),
      ({ graph, parentId }) => {
        const order = graph.getChildIds(parentId);
        graph.reorderChildren(parentId, [...order]);
        graph.reorderChildren(parentId, [...order]);
        expect(graph.getChildIds(parentId)).toEqual(order);
      },
    ),
  );
});
```

### Invariant After Random Op Sequence

The bread-and-butter pattern in this monorepo — generate a sequence of ops, apply to a fresh `SceneGraph`, assert invariants.

```ts
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { applyOps, arbOpSequence, freshGraph } from './_arbitraries';
import { assertHierarchyInvariants } from './_invariantChecks';

it('applyOps(fresh, ops) preserves I-H1..I-H7, I-I1..I-I2, I-C1', () => {
  fc.assert(
    fc.property(arbOpSequence(30), (ops) => {
      const { graph } = freshGraph();
      applyOps(graph, ops);
      assertHierarchyInvariants(graph);
    }),
  );
});
```

### Stateful (`fc.commands`)

For stateful systems where the order of operations matters and bugs surface mid-sequence, use `fc.commands` + `fc.modelRun`. See [scene-graph-patterns.md](scene-graph-patterns.md) for the full pattern.

```ts
it('random Add/Remove/Move/Reorder preserves invariants at every step', () => {
  fc.assert(
    fc.property(fc.commands([arbCommand], { maxCommands: 50 }), (cmds) => {
      const setup = () => ({ model: freshModel(), real: freshGraph().graph });
      fc.modelRun(setup, cmds);
    }),
    { numRuns: 50 },
  );
});
```

## Complete Example: BaseNode factory

```ts
// _arbitraries.ts
import fc from 'fast-check';
import type { BaseNode } from '@repo/engine/nodes';

export const arbRect = fc
  .record({
    id: fc.string({ minLength: 1, maxLength: 6 }),
    x: fc.integer({ min: -1000, max: 1000 }),
    y: fc.integer({ min: -1000, max: 1000 }),
    width: fc.integer({ min: 1, max: 1000 }),
    height: fc.integer({ min: 1, max: 1000 }),
  })
  .map(
    ({ id, x, y, width, height }): BaseNode => ({
      id,
      type: 'rect',
      name: `Rect-${id}`,
      parentId: null,
      components: {
        transform: { x, y, width, height, rotation: 0 },
        appearance: {
          opacity: 1,
          visible: true,
          locked: false,
          blendMode: 'normal',
        },
      },
    }),
  );

// graph.test.ts
it('addNode then removeNode restores the empty graph', () => {
  fc.assert(
    fc.property(arbRect, (node) => {
      const { graph } = freshGraph();
      graph.addNode(node);
      graph.removeNode(node.id);
      expect(graph.getAllNodes().size).toBe(0);
    }),
  );
});
```

## Running Tests

```bash
# Run all invariant tests in a package
pnpm --filter=@repo/workspace test

# Watch mode
pnpm workspace:test:watch

# From the root
pnpm test
```

fast-check automatically prints a `seed` and `path` on failure — copy them into a regression test to reproduce. See [interpreting-failures.md](interpreting-failures.md).

## Checklist Before Finishing

- [ ] Tests are not tautological (don't reimplement the function)
- [ ] At least one strong property (not just "no crash")
- [ ] Edge cases covered with explicit `it(...)` alongside the property
- [ ] Arbitraries are not over-filtered with `.filter(...)` — constraints built in
- [ ] `numRuns` appropriate for context (50 for stateful, 100 default, 200+ for CI)
- [ ] Titles describe the property ("I-H4: ..." not "test sort")
- [ ] Tests actually run and pass (or fail for a documented reason with `it.fails(...)`)

## Red Flags

- **Reimplementing the function under test**:
  ```ts
  // BAD — tests nothing
  expect(add(a, b)).toBe(a + b);
  ```
- **Only testing "no crash"**: the weakest property. Always look for stronger ones first.
- **Overly filtered arbitraries**: if you're using `.filter(...)` in several places, redesign the arbitrary instead — `fc.integer({ min, max })` beats `fc.integer().filter(...)`.
- **No edge cases**: fast-check biases small values but can't guess domain edges. Add `it('edge: empty')`, `it('edge: single')` etc.
- **Running with default `numRuns` for stateful tests**: default of 100 is often too many for `fc.commands`-based tests with `maxCommands: 50`. Explicit `{ numRuns: 50 }` keeps CI time reasonable.

## When Tests Fail

See [interpreting-failures.md](interpreting-failures.md) for how to interpret failures and determine if they represent genuine bugs vs test errors vs ambiguous specifications.
