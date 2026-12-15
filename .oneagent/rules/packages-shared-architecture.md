---
name: "@repo/shared architecture"
description: "Architecture and API docs for @repo/shared"
globs: "packages/shared/**"
applyTo: "packages/shared/**"
paths:
  - "packages/shared/**"
---

# @repo/shared

Small shared utilities used by multiple packages. Zero-dependency TypeScript.

## Entry points

```
@repo/shared          # framework-agnostic utilities, distributed values, canonical JSON / hashing
@repo/shared/react    # React hooks (useDebouncedCallback, useKeyDown, useMountEffect, useWindowEvent, useHoverIntent)
@repo/shared/compatibility # pure version-path planning for data owners
```

The React subpath is opt-in: `react` is an optional peer dependency, so consumers that only use the framework-agnostic utilities don't pull React in.

## What's in here

**Version-path planning.** `planVersionMigration(storedVersion, registry)` from
`@repo/shared/compatibility` validates the full supported path before returning
the original step objects in version order. Registries declare `family`,
`minimumVersion`, `currentVersion` and adjacent immutable steps. It does no IO or
data conversion; the owner retains validation, transactions and recovery.
Workspace's existing document planner delegates here while preserving its public
errors. See [compatibility authoring](../../docs/compatibility/frontend.md).

**id generator with a swappable strategy:**

```ts
import { generateId, setIdGenerator } from '@repo/shared';
```

`setIdGenerator` lets tests inject a deterministic sequence; production leaves the default incrementing counter.

**Ref-counted resource pool**: coalesces concurrent acquirers per key and defers teardown briefly so a release-then-reacquire (the React 19 StrictMode unmount→remount sequence) reuses the same instance:

```ts
import { createRefCountedPool } from '@repo/shared';

const pool = createRefCountedPool<MyResource>();
pool.acquire(key, () => buildResource()); // share one instance per key
pool.release(key, () => resource.teardown()); // teardown deferred ~100ms
```

Used by `@repo/workspace` for `WorkspaceDoc` and the local workspace catalog. Anything whose construction touches IDB / network / heavy computation is a candidate.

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

**Canonical JSON: the ONE canonicalizer.** Deterministic, key-sorted JSON plus
the content hash derived from it. Every content-addressed identity in the
product (engine scene snapshots, resource bundles, backend run-event chains)
goes through these functions, so a value has exactly one canonical byte string
and exactly one digest across the whole monorepo:

```ts
import {
  canonicalJsonStringify,
  canonicalJsonByteLength,
  hashCanonicalJsonValue,
  sha256,
  assertCanonicalJsonValue,
  cloneCanonicalJson,
  type CanonicalJsonValue,
} from '@repo/shared';

canonicalJsonStringify({ b: 1, a: 2 }); // '{"a":2,"b":1}'
hashCanonicalJsonValue({ a: 2, b: 1 }); // 'sha256:…', same digest either way
```

`assertCanonicalJsonValue` rejects anything that cannot round-trip through JSON
(cycles, non-finite numbers, symbol keys, exotic prototypes, sparse arrays,
getters), and `canonicalJsonByteLength` measures the canonical encoding against
a byte budget without materializing the string. `sha256` is hand-rolled, so the
module has zero imports; that is what lets it live in the zero-dependency
package and be used by a backend that must not pull in the design engine.

**Image keys.** `computeImageHash(bytes)` is the content address of image
bytes: their SHA-256, 64 hex, computed synchronously so it can run inside a Yjs
transaction. The server stores a document's images under exactly this digest.
`isStoredImageKey` recognizes it; `isLegacyImageHash` recognizes the 40-hex FNV
handle older documents still carry.

**Font faces.** `validateSfnt`, `readVariationAxes` and `readWeightClass` read
a TrueType/OpenType face's table directory, `fvar` axes and OS/2 weight class,
throwing on malformed bytes; `inspectFontFace(bytes)` answers
`{ weightAxis, weightClass }` or `null` for bytes it cannot read. What a face's
own bytes say decides whether it may draw a weight it is not stored at.

**Async SHA-256 and hex.** `sha256Async(bytes)` is the native Web Crypto
digest for large binary content (document updates, blobs, fonts, evidence),
returning the same lower-case hex as `sha256`, without a prefix: callers add
`sha256:` where their wire format needs it. It throws
`SHA256_DIGEST_UNAVAILABLE` when `crypto.subtle` is missing (insecure
context). `bytesToHex(bytes)` is the one bytes → lower-case hex encoder:

```ts
import { bytesToHex, sha256Async } from '@repo/shared';

await sha256Async(bytes); // 'ba7816bf…': equal to sha256(bytes)
bytesToHex(new Uint8Array([0, 255])); // '00ff'
```

**React hooks:**

```ts
import {
  useDebouncedCallback,
  useKeyDown,
  useMountEffect,
  useWindowEvent,
  useHoverIntent,
} from '@repo/shared/react';
```

## When to add something here

If a helper is needed by two or more packages and has no domain or framework baggage, it belongs here. If it's specific to scene graphs, colors, rendering, or the web app, put it in that package instead.

## Testing

```bash
pnpm shared:test
```
