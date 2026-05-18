/**
 * fast-check arbitraries for the `doc.atomic` invariant tests.
 * Underscore-prefixed so Vitest doesn't pick it up as a runnable test suite.
 *
 * The `AtomicOp` type encodes three shapes of write:
 *  - `sync-write`  — adds a node synchronously; no async boundary.
 *  - `async-write` — adds a node after one microtask tick (Promise.resolve()).
 *  - `nested`      — wraps inner ops in a `doc.atomic(...)` call, exercising
 *                    the re-entrant / nested-atomic path.
 *
 * Used by the invariant test to fuzz random nesting + interleaving patterns
 * and verify the undo-stack count invariant holds under all inputs.
 */
import fc from 'fast-check';

export type AtomicOp =
  | { kind: 'sync-write'; nodeId: string }
  | { kind: 'async-write'; nodeId: string }
  | { kind: 'nested'; label: string; inner: AtomicOp[] };

export const atomicOp: fc.Arbitrary<AtomicOp> = fc.letrec((tie) => ({
  op: fc.oneof(
    { depthSize: 'small', withCrossShrink: true },
    fc.record({
      kind: fc.constant('sync-write' as const),
      nodeId: fc.string({ minLength: 1, maxLength: 4 }),
    }),
    fc.record({
      kind: fc.constant('async-write' as const),
      nodeId: fc.string({ minLength: 1, maxLength: 4 }),
    }),
    fc.record({
      kind: fc.constant('nested' as const),
      label: fc.string({ minLength: 1, maxLength: 6 }),
      inner: fc.array(tie('op') as fc.Arbitrary<AtomicOp>, { maxLength: 3 }),
    }),
  ),
})).op;
