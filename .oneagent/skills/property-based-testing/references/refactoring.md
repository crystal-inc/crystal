# Refactoring for Property-Based Testing

Identify code that could be refactored to enable or improve property-based testing.

## Quick Reference

| Pattern                            | Problem                                               | Solution                                  | Properties Enabled    |
| ---------------------------------- | ----------------------------------------------------- | ----------------------------------------- | --------------------- |
| I/O mixed with logic               | Can't test without mocks / a real renderer / real Yjs | Extract pure core                         | Multiple              |
| Encode without decode              | No roundtrip possible                                 | Add inverse operation                     | Roundtrip             |
| Hardcoded config                   | Can't test edge cases                                 | Inject dependencies                       | Full coverage         |
| In-place mutation returning `void` | Hard to verify before/after                           | Keep mutation, also expose a pure reducer | Comparison properties |
| String building                    | Can't verify structure                                | Structured + render                       | Roundtrip             |
| Implicit invariants                | Can't test constraints                                | Make explicit via validator               | Invariant             |

## The monorepo pattern: pure core / stateful shell

This is already the dominant pattern in the repo — `@repo/engine` is pure TS (no Yjs, renderer, or stores); `@repo/workspace` wraps it with Yjs persistence; `@repo/renderer` projects the same engine types into render-core; `apps/web` wires everything through Zustand. **Property tests almost always target the pure-core layer, or stub the shell.**

When a new module is hard to test, ask: _which layer does this belong in?_ If the answer is "pure" but the file currently imports a renderer host, `Y.Doc`, or a store — extract the pure core.

## Refactoring Patterns

### 1. Extract Pure Core from Impure Functions (High Impact)

**Pattern**: A function mixes domain logic with I/O (Yjs, renderer host, DOM, network).

```ts
// BEFORE — hard to test; needs a real Y.Doc + Yjs observer + fake timers
function handleDrop(event: DragEvent, graph: SceneGraph): void {
  const target = findDropTargetFrame(graph, eventToBounds(event), [], 0.5);
  if (target) {
    graph.moveNode(getDraggedId(event), target.id);
  }
}

// AFTER — pure helper; stateful caller stays thin.
// Pure: returns the decision, doesn't mutate.
export function resolveDropTarget(
  graph: SceneGraph,
  bounds: Bounds,
  excludeIds: string[],
  threshold = 0.5,
): { moveTo: string | null } {
  const target = findDropTargetFrame(graph, bounds, excludeIds, threshold);
  return { moveTo: target?.id ?? null };
}

// Thin shell — property tests skip this.
function handleDrop(event: DragEvent, graph: SceneGraph): void {
  const { moveTo } = resolveDropTarget(graph, eventToBounds(event), [], 0.5);
  if (moveTo) graph.moveNode(getDraggedId(event), moveTo);
}
```

**Detection**: Grep for functions that take `DragEvent`, `PointerEvent`, `Y.Doc`, or call `useXStore.getState()` — these are shell functions. Their pure logic can usually be extracted.

### 2. Add Missing Inverse Operations (High Impact)

**Pattern**: One-way operations that should have pairs.

```ts
// BEFORE — only export
export function serializeTokenStore(store: TokenStore): SerializedTokenStoreV1 {
  // ...
}

// AFTER — parse also, roundtrip testable
export function serializeTokenStore(store: TokenStore): SerializedTokenStoreV1 {
  // ...
}
export function deserializeTokenStore(
  data: SerializedTokenStoreV1,
): TokenStore {
  // ...
}
```

**Detection**: serialize/encode/pack/toJSON functions without a matching inverse; `SceneGraph.snapshot()` already has `SceneGraph.restore()` — make sure new additions follow suit.

### 3. Replace Hardcoded Dependencies (Medium Impact)

**Pattern**: Functions read config from a module-level constant or a store.

```ts
// BEFORE
import { useThemeStore } from '@/features/editor/core/stores/theme';
function renderDotGrid(ctx: CanvasRenderingContext2D): void {
  const { color } = useThemeStore.getState();
  // ...
}

// AFTER — the color is just a parameter
export function renderDotGrid(
  ctx: CanvasRenderingContext2D,
  color: RGBA,
): void {
  // ...
}
// Zustand wiring happens at the call site, not inside the pure-ish render fn.
```

**Detection**: `useXStore.getState()` inside non-shell code; module-level `const CONFIG = ...`.

### 4. Return Values Instead of `void` (Medium Impact)

**Pattern**: Methods that mutate in place without returning a useful signal.

```ts
// BEFORE
function reparent(graph: SceneGraph, id: string, parentId: string): void {
  graph.moveNode(id, parentId);
}

// AFTER — explicit result makes properties easier to write
function reparent(
  graph: SceneGraph,
  id: string,
  parentId: string,
): { oldParentId: string | null } {
  const oldParentId = graph.getNode(id)?.parentId ?? null;
  graph.moveNode(id, parentId);
  return { oldParentId };
}
```

**Note**: we don't forbid `void` methods — `SceneGraph` is stateful and its CRUD methods return `void` on purpose. Add pure reducers **alongside** the mutation when a property would benefit.

### 5. Convert String Building to Structured + Render (Medium Impact)

**Pattern**: Ad-hoc string concatenation.

```ts
// BEFORE
function pathFor(...parts: string[]): string {
  return parts.filter((p) => p.length > 0).join('.');
}

// AFTER — structured + render/parse pair
export type TokenPath = readonly string[];
export const renderPath = (p: TokenPath): string =>
  p.filter((s) => s.length > 0).join('.');
export const parsePath = (s: string): TokenPath =>
  s.split('.').filter((s) => s.length > 0);
// Now roundtrip testable: parsePath(renderPath(p)) === p (for normalized p)
```

### 6. Add Generators for Predicates (Lower Impact)

**Pattern**: `canXxx()` validator exists but no way to generate valid inputs.

```ts
// BEFORE — only a checker
canBindToken(token, target);

// AFTER — export an arbitrary of valid pairs
export const arbValidTokenBinding = fc
  .tuple(arbToken(), arbBindingTarget())
  .filter(([v, t]) => canBindToken(v, t));
// Property: any valid (v, t) actually binds without throwing.
```

Prefer: construct valid pairs directly (the arbitrary knows the compatibility matrix) rather than filtering.

### 7. Make Implicit Invariants Explicit (Lower Impact)

**Pattern**: Rules live in TSDoc comments but are not enforced.

```ts
// BEFORE — rule only in a comment
/** `size` must be positive and ≤ MAX_BUFFER_SIZE. */
function allocateBuffer(size: number): Uint8Array { ... }

// AFTER — enforced + testable
const MAX_BUFFER_SIZE = 1024 * 1024;
export function allocateBuffer(size: number): Uint8Array {
  if (!(size > 0 && size <= MAX_BUFFER_SIZE)) {
    throw new RangeError(`size must be in (0, ${MAX_BUFFER_SIZE}], got ${size}`);
  }
  return new Uint8Array(size);
}
```

## Evaluation Criteria

For each refactoring opportunity:

| Factor             | Questions                                                                                |
| ------------------ | ---------------------------------------------------------------------------------------- |
| Properties enabled | What tests become possible? Roundtrip > Idempotence > No crash                           |
| Effort             | Low/Medium/High — how much code change?                                                  |
| Risk               | Breaking public API? Touching a store?                                                   |
| Layer fit          | Does the change move logic into the correct layer (engine / workspace / renderer / web)? |

## Prioritization

1. Strength of properties enabled (roundtrip > idempotence > no crash)
2. Layer fit — refactors that push logic down toward `@repo/engine` give the most long-term value
3. Effort required (prefer low-effort wins)
4. Risk level (prefer safe changes)

## Red Flags

- **Breaking public API without warning**: flag breaking changes clearly and offer backwards-compatible alternatives
- **Over-engineering**: not every function needs to be perfectly testable — prioritize high-value code (geometry, serialization, scene-graph ops, resolution)
- **Ignoring existing tests**: run `pnpm test` after refactoring to verify behavior unchanged
- **Refactoring into the wrong layer**: a new helper that imports a renderer host does not belong in `@repo/engine`
- **Not considering effort vs value**: a complex refactor that only enables "no crash" is rarely worth it
