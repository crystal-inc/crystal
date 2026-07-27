---
name: "@repo/shared architecture"
description: "Architecture and API docs for @repo/shared"
globs: "packages/shared/**"
applyTo: "packages/shared/**"
---

# @repo/shared

Small shared utilities used by multiple packages. Zero-dependency TypeScript.

## Entry points

```
@repo/shared          — framework-agnostic utilities and distributed values
@repo/shared/react    — React hooks (useDebouncedCallback, useKeyDown, useMountEffect, useWindowEvent, useHoverIntent)
```

The React subpath is opt-in — `react` is an optional peer dependency, so consumers that only use the framework-agnostic utilities don't pull React in.

## What's in here

**id generator with a swappable strategy:**

```ts
import { generateId, setIdGenerator } from '@repo/shared';
```

`setIdGenerator` lets tests inject a deterministic sequence; production leaves the default incrementing counter.

**Ref-counted resource pool** — coalesces concurrent acquirers per key and defers teardown briefly so a release-then-reacquire (the React 19 StrictMode unmount→remount sequence) reuses the same instance:

```ts
import { createRefCountedPool } from '@repo/shared';

const pool = createRefCountedPool<MyResource>();
pool.acquire(key, () => buildResource());  // share one instance per key
pool.release(key, () => resource.teardown());  // teardown deferred ~100ms
```

Used by `@repo/workspace` for `WorkspaceDoc` and `WorkspaceIndex`. Anything whose construction touches IDB / network / heavy computation is a candidate.

**Distributed values** model a value that is uniform or independently assigned
to named sides/corners:

```ts
import {
  uniformValue,
  perSideValue,
  perCornerValue,
  type SideValue,
  type CornerValue,
} from '@repo/shared';
```

`SideValues<T>` and `CornerValues<T>` are the canonical named structures.
Tuples exist only at real external or wire boundaries through
`cornersFromTuple` / `cornersToTuple`. Domain packages may define aliases such
as `StrokeWeight`, but structural reads, writes, mapping, cloning, expansion,
and equality stay here.

**React hooks:**

```ts
import { useDebouncedCallback, useKeyDown, useMountEffect, useWindowEvent, useHoverIntent } from '@repo/shared/react';
```

## When to add something here

If a helper is needed by two or more packages and has no domain or framework baggage, it belongs here. If it's specific to scene graphs, colors, rendering, or the web app, put it in that package instead.

## Testing

```bash
pnpm shared:test
```
