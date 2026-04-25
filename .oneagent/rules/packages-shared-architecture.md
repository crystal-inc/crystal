---
name: "@repo/shared architecture"
description: "Architecture and API docs for @repo/shared"
globs: "packages/shared/**"
applyTo: "packages/shared/**"
---

# @repo/shared

Small shared utilities used by multiple packages. Zero-dependency TypeScript.

## What's in here

**`utils/id`** — id generator with a swappable strategy:

```ts
import { generateId, setIdGenerator } from '@repo/shared/utils/id';
```

`setIdGenerator` lets tests inject a deterministic sequence; production leaves the default incrementing counter.

**`utils/refCountedPool`** — generic ref-counted resource pool that coalesces concurrent acquirers per key and defers teardown briefly so a release-then-reacquire (the React 19 StrictMode unmount→remount sequence) reuses the same instance:

```ts
import { createRefCountedPool } from '@repo/shared/utils/refCountedPool';

const pool = createRefCountedPool<MyResource>();
pool.acquire(key, () => buildResource());  // share one instance per key
pool.release(key, () => resource.teardown());  // teardown deferred ~100ms
```

Used by `@repo/workspace` for `WorkspaceDoc` and `WorkspaceIndex`. Anything whose construction touches IDB / network / heavy computation is a candidate.

## When to add something here

If a helper is needed by two or more packages and has no domain or framework baggage, it belongs here. If it's specific to scene graphs, colors, rendering, or the web app, put it in that package instead.

## Testing

```bash
pnpm shared:test
```
