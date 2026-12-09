# Property-Driven Development

Design features by declaring properties upfront as executable specifications, before implementation.

## When to Use

- Designing a new feature from scratch
- Building something with clear algebraic properties (serialization, validation, transformations)
- Stateful objects whose invariants must hold under **any** op sequence (`SceneGraph`, `TokenStore`, selection store)
- Complex domain where edge cases are likely
- User wants to think through requirements rigorously before coding

## Process

### Phase 1: Understand the Feature

Gather:

- **Purpose**: what problem does this solve?
- **Inputs**: what data does it accept? What makes inputs valid? (TS types already document a lot — read them.)
- **Outputs**: what does it produce? What guarantees?
- **Constraints / invariants**: what must always be true? (Great candidates for property assertions.)
- **Edge cases**: boundary conditions?
- **Relationships**: does it have an inverse? compositions?

### Phase 2: Identify Candidate Properties

Work through these discovery questions:

| Question                               | Property Type | Example                                                                  |
| -------------------------------------- | ------------- | ------------------------------------------------------------------------ |
| Does it have an inverse operation?     | Roundtrip     | `deserialize(serialize(store)) === store`                                |
| Is applying it twice the same as once? | Idempotence   | `reorderChildren(p, o); reorderChildren(p, o)` is a no-op                |
| What quantities are preserved?         | Invariants    | Hierarchy invariants I-H1..I-H7 hold after any op                        |
| Is order of arguments irrelevant?      | Commutativity | `fc.oneof(a, b) == fc.oneof(b, a)` for sampling (care with shrinking!)   |
| Can operations be regrouped?           | Associativity | matrix composition                                                       |
| Is there a neutral element?            | Identity      | `moveNode(id, id.parentId)` is a no-op (same parent)                     |
| Is there an oracle / reference impl?   | Oracle        | new `findDropTargetFrame` == old `findDropTargetFrame` during a refactor |
| Can output be easily verified?         | Hard/Easy     | `isSorted(sort(xs))`                                                     |

### Phase 3: Define the Input Domain

Specify valid inputs as arbitraries. **The arbitrary IS the specification.**

**Key principle**: build constraints INTO the arbitrary, not via `.filter(...)`.

```ts
import fc from 'fast-check';
import type { BaseNode } from '@repo/engine/nodes';

// Valid rect input — documents "what a rect looks like".
export const arbValidRect = fc
  .record({
    id: fc.string({ minLength: 1, maxLength: 6 }),
    x: fc.integer({ min: -10_000, max: 10_000 }),
    y: fc.integer({ min: -10_000, max: 10_000 }),
    width: fc.integer({ min: 1, max: 4000 }),
    height: fc.integer({ min: 1, max: 4000 }),
    rotation: fc.float({ min: 0, max: 360, noNaN: true }),
    opacity: fc.float({ min: 0, max: 1, noNaN: true }),
  })
  .map(
    ({ id, x, y, width, height, rotation, opacity }): BaseNode => ({
      id,
      type: 'rect',
      name: `Rect-${id}`,
      parentId: null,
      components: {
        transform: { x, y, width, height, rotation },
        appearance: {
          opacity,
          visible: true,
          locked: false,
          blendMode: 'normal',
        },
      },
    }),
  );
```

For stateful features, the "input" is an op sequence — the arbitrary documents the user-visible vocabulary:

```ts
export type Op =
  | { kind: 'addRect'; id: string; parentHint: number | null }
  | { kind: 'addFrame'; id: string; parentHint: number | null }
  | { kind: 'remove'; targetHint: number }
  | { kind: 'move'; targetHint: number; parentHint: number | null };
```

### Phase 4: Write Property Tests BEFORE Implementation

Tests fail until the feature exists — that's the point:

```ts
describe('Feature: <name>', () => {
  it('property: <guarantee>', () => {
    fc.assert(
      fc.property(arbValidInput(), (x) => {
        const result = featureUnderTest(x);
        expect(propertyHolds(result)).toBe(true);
      }),
    );
  });
});
```

Red until the implementation lands — then your property suite guards against regression.

### Phase 5: Iterate on the Design

Properties surface design questions:

- "What if a Token references itself?" → cycle detection
- "Case-sensitive path resolution?"
- "Which mode wins when two are active?"
- "Stable sort for sibling reorder, or any permutation?"

Raise these early, before implementation. The invariant list in `.../invariants/_invariantChecks.ts` is often written by thinking through "what must never break" BEFORE writing any feature code.

## Property Strength Hierarchy

Build from weak to strong:

### Level 1: No Exception (weakest)

```ts
fc.assert(
  fc.property(arbValidInput(), (x) => {
    expect(() => featureUnderTest(x)).not.toThrow();
  }),
);
```

### Level 2: Type Preservation

Usually checked by the TS compiler — skip this level in a TS codebase.

### Level 3: Invariants

```ts
fc.assert(
  fc.property(arbOpSequence(30), (ops) => {
    const { graph } = freshGraph();
    applyOps(graph, ops);
    assertHierarchyInvariants(graph); // I-H1..I-H7 etc.
  }),
);
```

### Level 4: Full Specification (strongest)

```ts
it('roundtrip: deserialize(serialize(store)) === store', () => {
  fc.assert(
    fc.property(arbTokenStore(), (store) => {
      expect(deserializeTokenStore(serializeTokenStore(store))).toEqual(store);
    }),
  );
});
```

## Arbitrary Design Principles

### 1. Build Constraints Into Arbitraries

```ts
// GOOD
fc.integer({ min: 1, max: 100 });

// BAD — high rejection rate
fc.integer().filter((x) => x >= 1 && x <= 100);
```

### 2. Match Real-World Constraints

Widths are positive integers in a realistic range, not arbitrary `number`s. Rotations are in `[0, 360)`. Opacities are in `[0, 1]`.

### 3. Include Explicit Edges Alongside the Property

fast-check biases small, but some edges need to be asserted explicitly:

```ts
// Property run with random inputs
it('property: hierarchy invariants hold', () => { fc.assert(...); });

// Explicit edges — each its own `it` so names are crisp
it('edge: empty graph', () => assertHierarchyInvariants(freshGraph().graph));
it('edge: single root rect', () => { /* ... */ });
it('edge: frame with 100 children', () => { /* ... */ });
```

## Common Design Questions Surfaced

| Property attempt           | Question raised                                                                                  |
| -------------------------- | ------------------------------------------------------------------------------------------------ |
| Roundtrip for `TokenStore` | Are empty expressions (`{ kind: 'expression', expr: '' }`) valid?                                |
| Hierarchy invariants       | What happens when `moveNode(id, descendantOfId)`? (Cycle — reject.)                              |
| ComponentSet integrity     | Can a ComponentSet contain a nested ComponentSet? (No — `canAcceptChild` rules.)                 |
| Reorder idempotence        | Is stable-sort required? (Yes — fractional indices in Yjs.)                                      |
| Observer pipeline          | Does `getRecentChangedNodeIds` survive rAF-tick delay? (That's the whole bug it guards against.) |

## Red Flags

- **Writing tautological properties**: don't reimplement the function in the test

  ```ts
  // BAD — tests nothing
  expect(add(a, b)).toBe(a + b);

  // GOOD — algebraic
  expect(add(a, 0)).toBe(a); // identity
  expect(add(a, b)).toBe(add(b, a)); // commutativity
  ```

- **Starting too strong**: build from no-crash → invariant → roundtrip
- **Ignoring design questions**: properties that feel awkward to write often reveal design gaps — surface them
- **Overly complex arbitraries**: if the arbitrary is 50 lines, the domain model may need simplification
- **Not involving humans**: design questions should be discussed, not assumed

## Checklist

- [ ] Properties are not tautological
- [ ] At least one strong property defined (invariant / roundtrip / idempotence)
- [ ] Input arbitrary documents the valid-input domain
- [ ] Design questions have been surfaced and answered
- [ ] Tests will actually FAIL before the implementation lands (red phase verified)
