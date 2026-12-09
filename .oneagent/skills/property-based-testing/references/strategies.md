# Input Generation Strategies (fast-check)

Reference for building fast-check arbitraries in this monorepo.

## Core Arbitraries

| Type                | Arbitrary                                                         |
| ------------------- | ----------------------------------------------------------------- |
| `number` (int)      | `fc.integer({ min, max })`                                        |
| `number` (float)    | `fc.float({ min, max, noNaN: true })`                             |
| `string`            | `fc.string({ minLength, maxLength })`                             |
| `boolean`           | `fc.boolean()`                                                    |
| `T[]`               | `fc.array(itemArb, { minLength, maxLength })`                     |
| `Record<K, V>`      | `fc.dictionary(keyArb, valueArb)`                                 |
| Set of `T`          | `fc.uniqueArray(itemArb)` (then wrap in `new Set(...)` in `.map`) |
| Tuple               | `fc.tuple(arbA, arbB, ...)`                                       |
| `T \| null`         | `fc.option(arb, { nil: null })`                                   |
| `A \| B`            | `fc.oneof(arbA, arbB)`                                            |
| One of fixed values | `fc.constantFrom('a', 'b', 'c')`                                  |
| Fixed value         | `fc.constant(value)`                                              |
| Object shape        | `fc.record({ field: arb, ... })`                                  |
| UUID                | `fc.uuid()`                                                       |
| Date                | `fc.date()`                                                       |
| Regex match         | `fc.stringMatching(regex)`                                        |

## Combinators

| Method                        | Purpose                                                                       |
| ----------------------------- | ----------------------------------------------------------------------------- |
| `arb.map(f)`                  | Post-process (e.g. turn a string into a `BaseNode`)                           |
| `arb.filter(pred)`            | Reject values — prefer NOT using this; build constraints into the arbitrary   |
| `arb.chain(f)`                | Draw one value, use it to pick the next arbitrary                             |
| `arb.noShrink()`              | Disable shrinking on this arbitrary (rare — see [libraries.md](libraries.md)) |
| `fc.letrec(tie => ({ ... }))` | Mutually-recursive arbitraries — for tree-shaped data                         |

## Monorepo-Specific Arbitraries

### `BaseNode` factories

We keep node factories small and explicit rather than deriving from `fc.record`, because the shape matters:

```ts
import fc from 'fast-check';
import type { BaseNode } from '@repo/engine/nodes';

export function makeRect(id: string, parentId: string | null = null): BaseNode {
  return {
    id,
    type: 'rect',
    name: `Rect-${id}`,
    parentId,
    components: {
      transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
      appearance: {
        opacity: 1,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
    },
  };
}

export const arbRect = fc
  .string({ minLength: 1, maxLength: 4 })
  .map((s) => makeRect(`r-${s}`));
```

Same pattern used in `packages/workspace/__tests__/invariants/_arbitraries.ts` and `apps/web/__tests__/invariants/_appArbitraries.ts`.

### Op-sequence arbitraries

For stateful tests, encode user actions as a tagged union:

```ts
export type Op =
  | { kind: 'addRect'; id: string; parentHint: number | null }
  | { kind: 'addFrame'; id: string; parentHint: number | null }
  | { kind: 'remove'; targetHint: number }
  | { kind: 'move'; targetHint: number; parentHint: number | null };

const opArb = fc.oneof(
  fc.record({
    kind: fc.constant('addRect' as const),
    id: fc.string({ minLength: 1, maxLength: 4 }).map((s) => `r-${s}`),
    parentHint: fc.option(fc.integer({ min: 0, max: 20 }), { nil: null }),
  }),
  fc.record({
    kind: fc.constant('addFrame' as const),
    id: fc.string({ minLength: 1, maxLength: 4 }).map((s) => `f-${s}`),
    parentHint: fc.option(fc.integer({ min: 0, max: 20 }), { nil: null }),
  }),
  fc.record({
    kind: fc.constant('remove' as const),
    targetHint: fc.integer({ min: 0, max: 20 }),
  }),
  fc.record({
    kind: fc.constant('move' as const),
    targetHint: fc.integer({ min: 0, max: 20 }),
    parentHint: fc.option(fc.integer({ min: 0, max: 20 }), { nil: null }),
  }),
);

export const arbOpSequence = (maxLen = 40) =>
  fc.array(opArb, { maxLength: maxLen });
```

**Key trick — "hints" vs concrete ids.** `targetHint` / `parentHint` are **indices into the live-node list at apply time**, not ids chosen up front. This keeps the shrinker useful: failing sequences shrink to minimal counterexamples instead of getting stuck on "invalid op" noise (e.g. `move` referring to an id a previous op already deleted).

### Recursive structures with `fc.letrec`

For generating tree-shaped scenes directly (alternative to op sequences):

```ts
const { tree } = fc.letrec<{ tree: BaseNode }>((tie) => ({
  leaf: fc
    .string({ minLength: 1, maxLength: 4 })
    .map((s) => makeRect(`r-${s}`)),
  tree: fc.oneof(
    { maxDepth: 3 },
    tie('leaf'),
    fc
      .tuple(
        fc.string({ minLength: 1, maxLength: 4 }),
        fc.array(tie('tree'), { maxLength: 3 }),
      )
      .map(([id, kids]): BaseNode => {
        const frame = makeFrame(`f-${id}`);
        // return a frame with the subtree prepared; caller wires via addNode
        frame.components.children = {
          childrenIds: kids.map((k) => k.id),
          clipContent: false,
        };
        return frame;
      }),
  ),
}));
```

For invariant tests we prefer op sequences — they generate more realistic histories and shrink better. `fc.letrec` is useful when you need a tree as input to a pure function (e.g. a flattener).

### `TypedValue<T>` variants

The Token system's `TypedValue` is a discriminated union of `raw | reference | expression | modifier`. An arbitrary per type:

```ts
import fc from 'fast-check';
import type { TypedValue } from '@repo/engine/tokens';
import type { RGBA } from '@repo/paint';

const arbRGBA: fc.Arbitrary<RGBA> = fc.record({
  r: fc.float({ min: 0, max: 1, noNaN: true }),
  g: fc.float({ min: 0, max: 1, noNaN: true }),
  b: fc.float({ min: 0, max: 1, noNaN: true }),
  a: fc.float({ min: 0, max: 1, noNaN: true }),
});

export const arbColorValue: fc.Arbitrary<TypedValue<'color'>> = fc.oneof(
  fc.record({ kind: fc.constant('raw' as const), value: arbRGBA }),
  fc.record({
    kind: fc.constant('reference' as const),
    path: fc.stringMatching(/^[a-z]+(\.[a-z]+)*$/),
    expectedType: fc.constant('color' as const),
  }),
  fc.record({
    kind: fc.constant('expression' as const),
    expr: fc.string({ minLength: 1, maxLength: 20 }),
    expectedType: fc.constant('color' as const),
  }),
);
```

## Best Practices

### 1. Constrain early, don't filter

```ts
// GOOD — built into the arbitrary
fc.integer({ min: 1, max: 100 });

// BAD — high rejection rate, degrades shrinking
fc.integer().filter((x) => x >= 1 && x <= 100);
```

### 2. Size limits on collections

```ts
fc.array(fc.integer(), { maxLength: 100 });
fc.string({ maxLength: 1000 });
fc.commands([arbCommand], { maxCommands: 50 });
```

### 3. Match real-world constraints

```ts
// Real rotation is degrees in [0, 360); don't generate 1e308
fc.float({ min: 0, max: 360, noNaN: true });

// Widths are positive integers in a realistic range
fc.integer({ min: 1, max: 4000 });
```

### 4. Reuse arbitraries

Define once in `_arbitraries.ts` (underscore-prefixed — vitest's `__tests__/**/*.test.ts` glob skips it), then import in several `*.test.ts` files. Pattern used across `packages/workspace`, `packages/renderer`, `apps/web`.

### 5. Prefer `fc.oneof` over `fc.constantFrom` for objects

`fc.constantFrom('a', 'b')` is great for picking an enum value, but generates the **same reference** each draw. For objects, use `fc.record` inside `fc.oneof` so each draw is a fresh object — safer with mutating test code.

## When to Use `.chain`

Use when one arbitrary depends on the value of another:

```ts
// Generate an array, then pick an in-bounds index
const arbWithIndex = fc
  .array(fc.integer(), { minLength: 1, maxLength: 20 })
  .chain((xs) =>
    fc.tuple(fc.constant(xs), fc.integer({ min: 0, max: xs.length - 1 })),
  );
```

For op-sequence tests we avoid this — the "hint modulo live-list length" pattern achieves the same effect without coupling arbitraries.
