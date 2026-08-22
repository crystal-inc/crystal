# Native Binary Resource Performance Design

## Problem

Live-draft revisions replace four-byte font authority handles with resident font files. The current resource schema requires `readonly number[]`, so `resolveBundleFonts` expands every resident `Uint8Array` with `Array.from`. Roughly 3.5 MB of font data therefore becomes millions of individually represented JavaScript numbers. The resource codec then clones those arrays and builds canonical JSON strings to compute entry and bundle hashes. Every complete candidate revision repeats that work.

On WebKit/JSC this creates a large object graph, long critical garbage collections, and multi-gigabyte WebContent growth. The resulting freeze can remain visible after leaving the editor because the same WebContent process owns the dashboard.

## Goals

- Keep binary resource payloads compact as `Uint8Array` after they cross the JSON wire boundary.
- Preserve the exact existing canonical JSON representation and SHA-256 identities. A typed byte array must hash exactly like the equivalent JSON number array.
- Prepare resident font substitutions once per distinct resource bundle in one live-draft run.
- Reuse the same prepared resource bundle object for projected revisions and final acceptance.
- Preserve all existing validation limits and refusal behavior.
- Do not change the server contract or introduce base64.

## Non-goals

- Changing candidate revision semantics or making revisions incremental.
- Disabling live revisions on native.
- General-purpose binary tags in persisted JSON.
- Changing snapshot hashing.

## Canonical binary values

`CanonicalJsonValue` will accept an exact `Uint8Array` as a binary shorthand for a JSON array of byte values. The shorthand has one canonical meaning:

```text
Uint8Array.of(0, 17, 255) == [0,17,255]
```

`assertCanonicalJsonValue`, `cloneCanonicalJson`, `canonicalJsonByteLength`, `canonicalJsonStringify`, and `hashCanonicalJsonValue` will all honor that equivalence. Typed arrays with an unexpected prototype, detached storage, or extra enumerable properties remain invalid.

Cloning a typed byte array produces another `Uint8Array`, never `number[]`. Canonical serialization writes the ordinary JSON array form so network and persisted output remain compatible. Canonical hashing feeds the same tokens into an incremental SHA-256 sink instead of first materializing one giant string. Ordinary callers keep the same API and digest values.

The incremental hasher uses bounded UTF-8 chunks. It must not allocate an array or string element per byte. The existing `sha256(string | Uint8Array)` public function remains source-compatible.

## Native scene resource representation

`NativeSceneFontResourceV1.bytes` and `NativeSceneImageResourceV1.bytes` become `Uint8Array`. Bundle factory inputs accept either JSON byte arrays or `Uint8Array`, while decoded/trusted bundles always expose `Uint8Array`.

The resource decoder continues to validate count, per-entry byte, total byte, hash, ordering, and relation limits. Its deep-freeze helper freezes containers but treats a typed byte buffer as an owned leaf because JavaScript cannot freeze a non-empty typed array. No mutable byte buffer received from an untrusted caller is retained without a copy.

Decoded bundles are registered in a module-private `WeakMap` with their binary count, binary byte total, and canonical bundle hash. Passing the same trusted bundle back through the decoder returns that object after enforcing any stricter per-call limits from the stored summary. Hashing that object returns the cached digest. Untrusted objects still take the complete validation path.

This identity fast path is required because candidate materialization and validation intentionally call the decoder more than once.

## Live-draft preparation cache

A `DraftResourcePreparationCacheV1` is created with each `Session` in `createLiveDraftRun`. It is passed to both `DraftProjectionV1.show` and `applyCandidate`.

For every candidate revision:

1. Decode the incoming resource bundle. Authority handles are only a few bytes, so this remains cheap.
2. Hash that compact, unresolved bundle.
3. Look up a promise for the repaired bundle by the unresolved bundle hash.
4. On a miss, ensure resident fonts, substitute their `Uint8Array` buffers, rebuild and validate the resource bundle once, then cache the promise.
5. On a hit, reuse the exact prepared bundle object, including the exact font byte buffers and cached hashes.

Caching the promise coalesces overlapping preparations. A rejected promise is removed so a transient residency failure does not poison the session. The cache dies with the session and therefore cannot retain font buffers across unrelated drafts.

If a later revision changes resources, its compact unresolved bundle hash changes and it receives a separate prepared entry. Operations and snapshots are still parsed per revision because they are allowed to grow.

## Data flow

```text
candidate revision JSON
  -> decode compact authority bundle
  -> unresolved bundle hash
  -> session preparation cache
       miss: resident Uint8Array substitution -> trusted prepared bundle
       hit:  same trusted prepared bundle object
  -> immutable candidate context
  -> projection or final Keep
```

## Error handling

- Missing resident font tuples keep the current explicit rejection.
- Invalid or mismatched resource hashes keep the current decoder errors.
- Decode limits apply equally to JSON arrays and typed arrays.
- Cache rejection removes only the failed key; subsequent revisions may retry.
- No fallback converts a resident font to `number[]`.

## Verification constraint

At the user's request, this implementation session will not add or run tests. The handoff will include focused commands for a fresh dependency build and manual native verification. Existing test files will not be modified solely for this change.

