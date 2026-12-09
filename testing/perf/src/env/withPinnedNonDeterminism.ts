import { setIdGenerator } from '@repo/shared';

/** A fixed timestamp `Date.now()` resolves to while pinned. Arbitrary but
 *  stable — only ever compared byte-for-byte against another pinned run. */
const PINNED_TIMESTAMP_MS = 1_700_000_000_000;

/** Deterministic, syntactically-valid-looking UUID so any caller that
 *  happens to shape-check a pinned id (a v4-UUID regex, a length check)
 *  still sees something UUID-shaped rather than an arbitrary short string. */
function fixedUuid(
  counter: number,
): `${string}-${string}-${string}-${string}-${string}` {
  return `00000000-0000-4000-8000-${counter.toString(16).padStart(12, '0')}`;
}

/**
 * Pins every non-clientId source of Yjs BYTE non-determinism, needed because the artifact
 * this protects — a raw Yjs update (`captureSnapshot()`) — embeds node ids, `sys:index`
 * bytes, the bootstrap page id, and timestamps directly (unlike the renderer's delta
 * protocol, which interns ids). Pinned: `generateId()`, `Math.random` (drives
 * `jittered-fractional-indexing`'s jitter), `crypto.randomUUID` (bootstrap page id), and
 * `Date.now` (`meta.createdAt`/`updatedAt` — not caught by a byte-LENGTH check).
 *
 * All four restored before returning: the first three to the exact function they were; the
 * id generator has no getter, so it's reset to a fresh default counter instead.
 */
export async function withPinnedNonDeterminism<T>(
  fn: () => Promise<T>,
): Promise<T> {
  const originalRandom = Math.random;
  // NOT bound to `crypto`: every caller invokes it as `crypto.randomUUID()`, and a bound
  // copy would be a NEW function identity — restoring it would leave a wrapper in place
  // instead of the original, accumulating on repeated pin/restore cycles.
  const originalRandomUUID = crypto.randomUUID;
  const originalDateNow = Date.now;
  let idCounter = 0;
  let uuidCounter = 0;
  // Non-numeric prefix: the default id generator emits bare digit strings ("1", "2", …), so
  // an unprefixed pin collides with a loaded scene's own ids until a post-load counter
  // advances past the scene's highest used id.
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
