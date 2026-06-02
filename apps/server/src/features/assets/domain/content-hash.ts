import type { ContentHash } from './asset.types'

/**
 * Pure content-addressing helper for the assets feature. Computing the SHA-256 of the upload bytes is
 * the dedup primitive — identical bytes → identical {@link ContentHash} → one stored object. Kept as a
 * pure function (no IO) so it's trivially unit-testable and shared by both the server-proxied upload
 * path and the presigned-URL contract (which signs against this hash).
 *
 * SKELETON: function shape only; the body throws `not implemented`. No hashing is performed yet (the
 * real impl uses `node:crypto` `createHash('sha256')` — no new dependency).
 */
export function computeContentHash(_bytes: Uint8Array): ContentHash {
  throw new Error('contentHash.computeContentHash: not implemented')
}
