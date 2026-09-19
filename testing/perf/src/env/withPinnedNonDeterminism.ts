import { setIdGenerator } from '@repo/shared';

/** A fixed timestamp `Date.now()` resolves to while pinned. Arbitrary but
 *  stable — only ever compared byte-for-byte against another pinned run. */
const PINNED_TIMESTAMP_MS = 1_700_000_000_000;

/** Deterministic, syntactically-valid-looking UUID so any caller that
 *  happens to shape-check a pinned id (a v4-UUID regex, a length check)
 *  still sees something UUID-shaped rather than an arbitrary short string. */
function fixedUuid(counter: number): `${string}-${string}-${string}-${string}-${string}` {
  return `00000000-0000-4000-8000-${counter.toString(16).padStart(12, '0')}`;
}

/**
 * Run `fn` with every known non-clientId source of Yjs BYTE non-determinism
 * pinned — everything a raw `doc.captureSnapshot().update` is sensitive to
 * besides the Yjs client id itself (which the caller pins separately via
 * `WorkspaceDocOptions.clientId`):
 *
 *  - `generateId()` (`@repo/shared`) is a module-global incrementing counter,
 *    so two sequential calls in one process would otherwise assign different
 *    node-id sequences ("1".."50" the first time, "51".."100" the second)
 *    purely from call order. Reset via the documented test seam,
 *    `setIdGenerator`.
 *  - `sys:index` values come from `jittered-fractional-indexing`
 *    (`@repo/engine`'s `FractionalIndex.ts`), which defaults to
 *    `getRandomBit: () => Math.random() < 0.5` with 30 bits of jitter —
 *    i.e. randomly variable-length keys by design, for real-world collision
 *    avoidance. Pinning `Math.random` makes that jitter repeatable for the
 *    duration of the call.
 *  - `crypto.randomUUID()` — `WorkspaceDoc`'s own bootstrap
 *    (`seedFreshWorkspace` in `@repo/workspace`) mints the default page's id
 *    this way. MEASURED: without pinning this, two otherwise-identical
 *    `generateScenes.ts` runs produced a byte-different committed file on
 *    every regeneration, purely from the page id.
 *  - `Date.now()` — the same bootstrap stamps `meta.createdAt` /
 *    `meta.updatedAt` with it. Not caught by a byte-LENGTH check (a
 *    contemporary millisecond timestamp varint-encodes to the same width
 *    whether it's captured a millisecond or a minute later), which is why
 *    `clientIdDeterminism.test.ts` — which only ever compared
 *    `.byteLength` — never needed this pinned; a byte-for-byte diff of a
 *    committed FILE does.
 *
 * All four matter here specifically because the artifact this pins is a RAW
 * Yjs update (`WorkspaceDoc.captureSnapshot()`), which embeds node id
 * strings, `sys:index` key bytes, the bootstrapped page id, and the
 * bootstrap timestamps directly — unlike `@repo/renderer`'s delta protocol,
 * which interns node ids to small integers and carries none of the rest (see
 * the engine README's "What is deliberately not reset" note). A generator
 * producing that OTHER kind of artifact would not need this helper; one
 * producing raw Yjs bytes for a byte-identical committed file does.
 *
 * No override reaches production code paths outside this call, and all four
 * are undone before this function returns. `Math.random`, `Date.now`, and
 * `crypto.randomUUID` are each restored to the exact function they were.
 * `@repo/shared` exposes no way to read back the id generator it had before
 * this call (no `getIdGenerator`), so it cannot be literally restored —
 * instead it is reset to a FRESH instance of its own documented default (an
 * incrementing counter starting at 0; see `generateId`'s doc comment in
 * `@repo/shared`), which is behaviorally equivalent to what a caller outside
 * this helper would already be relying on before its first `generateId()`
 * call in a given process.
 */
export async function withPinnedNonDeterminism<T>(
  fn: () => Promise<T>,
): Promise<T> {
  const originalRandom = Math.random;
  // Captured WITHOUT `.bind(crypto)`, deliberately, matching how
  // `originalRandom`/`originalDateNow` are captured: every caller invokes it
  // as `crypto.randomUUID()` (a normal method call, with `crypto` already
  // the receiver), so nothing here needs a bound copy to call safely. A
  // bound copy would also be the WRONG thing to restore — it is a distinct
  // function object from whatever `crypto.randomUUID` held beforehand, so
  // restoring it doesn't put back the original; it replaces the original
  // with a wrapper around it, and a SECOND pin/restore cycle would capture
  // and rebind THAT wrapper, accumulating "bound bound randomUUID" nesting
  // one layer per cycle. MEASURED: the round-trip test below failed with
  // exactly that identity mismatch before this was fixed.
  const originalRandomUUID = crypto.randomUUID;
  const originalDateNow = Date.now;
  let idCounter = 0;
  let uuidCounter = 0;
  // Non-numeric prefix, deliberately: the DEFAULT production id generator
  // this replaces (`@repo/shared`'s `utils/id.ts`) emits bare digit strings
  // ("1", "2", …) from its own counter. A caller that loads a scene this
  // pinning produced and THEN creates a new node through the ordinary,
  // unpinned `generateId()` — the exact shape a perf scenario script that
  // "loads a scene, then clicks to create a rect" takes — would collide with
  // a scene node of the same bare-digit id the moment its own counter has not
  // yet advanced past the scene's highest used id. MEASURED: an unprefixed
  // pin reproduced exactly this — `SceneGraph.addNode: node id "1" already
  // exists` the first time a post-load write ran in a fresh process. The
  // prefix makes the two id spaces disjoint by construction, independent of
  // either counter's current value.
  setIdGenerator(() => `pin-${++idCounter}`);
  Math.random = () => 0.5;
  crypto.randomUUID = () => fixedUuid(++uuidCounter);
  Date.now = () => PINNED_TIMESTAMP_MS;
  try {
    return await fn();
  } finally {
    Math.random = originalRandom;
    crypto.randomUUID = originalRandomUUID;
    Date.now = originalDateNow;
    let restoredCounter = 0;
    setIdGenerator(() => `${++restoredCounter}`);
  }
}
