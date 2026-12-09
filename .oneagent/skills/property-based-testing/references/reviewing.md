# Reviewing Property-Based Tests

Evaluate quality of existing property-based tests (fast-check + vitest) and suggest improvements.

## Quick Reference

| Issue                  | Severity | Detection                                | Fix                                          |
| ---------------------- | -------- | ---------------------------------------- | -------------------------------------------- |
| Tautological           | CRITICAL | Assertion compares the same expression   | Rewrite with actual property                 |
| Vacuous                | CRITICAL | Contradictory `.filter(...)` calls       | Remove or redesign arbitrary                 |
| Weak (no assertion)    | HIGH     | Test body has no `expect(...)`           | Add meaningful assertion                     |
| Reimplementation       | HIGH     | Assertion mirrors function logic         | Use algebraic property instead               |
| Over-filtered          | MEDIUM   | Many `.filter(...)` calls on arbitraries | Constrain in-arbitrary (`{ min, max }`)      |
| Missing edge cases     | MEDIUM   | No explicit `it('edge: ...', ...)`       | Add explicit example tests                   |
| Poor `numRuns`         | LOW      | Default 100 for heavy stateful tests     | Lower for `fc.commands`, raise for CI        |
| No seed in regressions | LOW      | Past failure not captured as repro       | Copy `{ seed, path }` into a named `it(...)` |

## Quality Issues

### Issue: Tautological Properties (CRITICAL)

Properties always true regardless of implementation.

```ts
// BAD — compares function to itself
it('test_sort_tautology', () => {
  fc.assert(
    fc.property(fc.array(fc.integer()), (xs) => {
      expect([...xs].sort()).toEqual([...xs].sort()); // always true
    }),
  );
});

// BAD — doesn't use function result
it('test_useless', () => {
  fc.assert(
    fc.property(fc.integer(), (x) => {
      const result = compute(x);
      expect(result).toBe(result); // always true
    }),
  );
});
```

**Detection**: assertions comparing the same expression, or not using the function result meaningfully.

### Issue: Vacuous Tests (CRITICAL)

Tests where arbitrary filters reject most/all inputs. fast-check throws "failed to generate a value" after too many rejections — if you see `fc.preconditionFailure` or a `PRE-CONDITION FAILED` message, the arbitrary is probably over-filtered.

```ts
// VACUOUS — impossible condition
fc.integer().filter((x) => x > 100 && x < 50);

// VACUOUS — single value
fc.integer().filter((x) => x === 42);
```

**Detection**: multiple chained `.filter(...)` calls; narrow `fc.pre(condition)` inside the property body.

### Issue: Weak Properties (HIGH)

Properties that test only minimal guarantees.

```ts
// WEAK — only tests no crash
it('does not throw', () => {
  fc.assert(
    fc.property(fc.string(), (s) => {
      process(s); // no assertion
    }),
  );
});

// WEAK — only type (which TS already guarantees!)
it('returns a number', () => {
  fc.assert(
    fc.property(fc.integer(), (x) => {
      expect(typeof compute(x)).toBe('number');
    }),
  );
});
```

In TS, type-preservation is already checked by the compiler — don't waste a property on it.

### Issue: Reimplementing the Function (HIGH)

```ts
// BAD — just reimplements addition
fc.assert(
  fc.property(fc.integer(), fc.integer(), (a, b) => {
    expect(add(a, b)).toBe(a + b);
  }),
);
```

Instead test algebraic properties:

```ts
// GOOD
fc.assert(fc.property(fc.integer(), (a) => expect(add(a, 0)).toBe(a))); // identity
fc.assert(
  fc.property(fc.integer(), fc.integer(), (a, b) => {
    // commutativity
    expect(add(a, b)).toBe(add(b, a));
  }),
);
```

### Issue: Over-Filtered Arbitraries (MEDIUM)

```ts
// BAD — high rejection rate, poor shrinking
fc.integer().filter((x) => x >= 1 && x <= 100);

// GOOD — built into the arbitrary
fc.integer({ min: 1, max: 100 });
```

### Issue: Missing Edge Cases (MEDIUM)

fast-check biases toward small values but can't guess your domain's edges. Pair the property with explicit `it(...)` tests:

```ts
// Property test
it('I-H4: childrenIds projection mirrors index', () => { fc.assert(...); });

// Explicit edges
it('edge: empty graph', () => { /* ... */ });
it('edge: single root node', () => { /* ... */ });
it('edge: deep nested frame chain', () => { /* ... */ });
```

### Issue: Poor `numRuns` (LOW)

```ts
// TOO MANY for a stateful test — takes minutes
fc.assert(fc.property(fc.commands([arbCmd], { maxCommands: 50 }), run), {
  numRuns: 200,
});

// TOO FEW — misses bugs
fc.assert(fc.property(fc.integer(), pred), { numRuns: 5 });
```

Guideline:

- Default (100) — simple properties
- 50 — `fc.commands` stateful tests (each run executes up to `maxCommands` ops)
- 200–500 — CI / critical invariants
- 1000 — nightly

## Review Process

### 1. Locate PBT Tests

```bash
# All property-based tests across the monorepo
rg "fc\.(assert|property|commands|modelRun)" --type ts

# fast-check imports
rg "from 'fast-check'" --type ts

# Arbitrary helper files (underscore-prefixed)
rg --files -g "_*arbitraries*.ts" -g "_*Arbitraries*.ts"
```

### 2. Analyze Each Test

Walk the quick-reference table above, starting with critical then high severity.

### 3. Evaluate Shrinking Quality

Does the arbitrary shrink to a useful minimum? If you see a shrunk counterexample like `{ ops: [{ kind: 'addRect', id: 'z-q-w-e-k', parentHint: 17 }, ...] }` with 30 live ops, the shrinker isn't finding the minimum — usually because of `.filter(...)` or because the `check(...)` in an `fc.Command` rejects too much.

### 4. Check Determinism

- No `Date.now()` or `Math.random()` inside properties — use fast-check's arbitraries or a seeded PRNG (see `ReorderCommand` in `_arbitraries.ts` for the `seed * 1664525 + 1013904223` linear congruential pattern)
- No real timers (use `vi.useFakeTimers()` if the code under test schedules work)
- No ambient global state that persists between runs (reset stores in `beforeEach`)

### 5. Suggest Stronger Properties

Compare against the property catalog in [SKILL.md](../SKILL.md) — are stronger properties available but not tested?

## Test Health Score

| Category          | Score | What to Check                                          |
| ----------------- | ----- | ------------------------------------------------------ |
| Property Strength | X/5   | Roundtrip > Idempotence > Invariant > Type > No crash  |
| Input Coverage    | X/5   | Edge cases via explicit `it(...)`, arbitrary breadth   |
| Assertions        | X/5   | Meaningful, not tautological, uses the result          |
| Runs / shrinking  | X/5   | `numRuns` fits the test's cost; counterexamples shrink |

## Mutation Verification

Suggest specific mutations to verify tests catch bugs:

```
To verify the hierarchy-invariants property catches bugs, try these mutations
to SceneGraph and re-run:

1. In `removeNode`, skip cascading to descendants:
     // orphans children → I-H1 fires (dangling parentId).
   Expected: `I-H1` test fails.

2. In `moveNode`, update parentId but not byParent:
     // byParent/parentId disagree → I-H3 fires.
   Expected: `I-H3` test fails.

3. In `reorderChildren`, skip the shadow update:
     // childrenIds stale → I-H4 fires (the regression bug).
   Expected: `I-H4` test fails.
```

If a mutation doesn't fail any test, the property suite has a blind spot.

## Quality Checklist

For each test, verify:

- [ ] Not tautological (assertion doesn't compare same expression)
- [ ] Strong assertion (not just "no crash" or type checks TS already enforces)
- [ ] Not vacuous (arbitrary not over-filtered; `numRuns` actually runs)
- [ ] Good coverage (edge cases in explicit `it(...)` alongside the property)
- [ ] No reimplementation of function logic
- [ ] `numRuns` fits the test's cost
- [ ] Deterministic (seeded PRNG, no `Date.now()`, no leaky global state)
- [ ] Known-broken invariants marked with `it.fails(...)` not commented out — see [scene-graph-patterns.md](scene-graph-patterns.md)

## Red Flags

- **Accepting tautologies as "fine"**: `expect(x).toBe(x)` is never a valid test
- **Accepting "no crash" as sufficient**: always push for a stronger property; in TS the compiler already catches type errors
- **Ignoring vacuous tests**: chained `.filter` calls give false confidence — fast-check will eventually log warnings about rejection rates
- **Not checking for reimplementation**: `expect(add(a,b)).toBe(a + b)` tests nothing if `add` is just `a + b`
- **Commenting out a failing property** instead of `it.fails(...)`: bugs vanish from the test harness and regress silently
