---
name: 'Cache lifecycle'
description: 'Ownership, invalidation, bounds, and teardown for TypeScript in-memory caches'
globs: '**/*.{ts,tsx}'
applyTo: '**/*.{ts,tsx}'
paths:
  - '**/*.{ts,tsx}'
---

# Cache lifecycle

Use `createCacheScope` from `@repo/shared` for every TypeScript in-memory cache
whose derived data survives the current call. Create one scope at the actual
owner, then allocate its cache data through `map`, `set`, `slot`, or
`boundedMap`. Register a specialized cache with `own` rather than wrapping its
hot read path.

State the cache contract at its declaration: owner, validity/invalidation
signal, and capacity. A module/process cache uses `boundedMap` unless its key
space is demonstrably finite. Call `clear` when an owner remains usable but its
answers are invalid, and `dispose` from the owner's terminal teardown. For an
async fill, call `capture` before the await and require `isCurrent` immediately
before publishing the result, so clear/dispose cannot be followed by a stale
write.

Keep canonical state, indexes, listener registries, queues, and in-flight work
registries in their owning modules; they are not caches merely because they use
`Map` or `Set`. Call-local scratch/memoization needs no lifecycle scope.
`WeakMap`/`WeakSet` caches whose weak key is the owner already release with that
owner and stay weak. Fixed finite lookup/memo arrays and test-fixture caches
whose finite catalogue deliberately lives until process exit need no lifecycle
scope. Browser persistence, HTTP caches, and query caches keep the lifecycle of
the subsystem that owns them.

When adding or changing an owned cache, test its invalidation and teardown at
the owning interface. Cover stale async completion when the cache fills across
an asynchronous boundary.
