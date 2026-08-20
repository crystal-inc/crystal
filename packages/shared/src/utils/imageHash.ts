/**
 * Deterministic content hash for image bytes — a 5-lane FNV-1a producing a
 * 40-hex-char digest. The one content-address for image bytes: every producer
 * (plugin `createImage`, importers, candidate resource bundles) hashes through
 * this function, so identical bytes from different producers collide to the same
 * key and the `WorkspaceDoc` image registry dedups them.
 *
 * Hand-rolled rather than Web Crypto because `subtle.digest` is async and a
 * content-address has to be computable synchronously at the call site that is
 * already inside a Yjs transaction.
 *
 * It no longer carries any cross-repository compatibility contract — it used to
 * be pinned byte-for-byte to a second copy in the `@repo/ai` render agent, and
 * that agent is gone. Changing the digest now only invalidates existing
 * registry keys, which is still a migration, but nothing outside this repo
 * needs to agree with it.
 */
export function computeImageHash(data: Uint8Array): string {
  let h1 = 0x811c9dc5 >>> 0;
  let h2 = 0x811c9dc5 >>> 0;
  let h3 = 0x811c9dc5 >>> 0;
  let h4 = 0x811c9dc5 >>> 0;
  let h5 = 0x811c9dc5 >>> 0;
  for (let i = 0; i < data.length; i++) {
    const b = data[i]!;
    switch (i % 5) {
      case 0:
        h1 ^= b;
        h1 = Math.imul(h1, 0x01000193) >>> 0;
        break;
      case 1:
        h2 ^= b;
        h2 = Math.imul(h2, 0x01000193) >>> 0;
        break;
      case 2:
        h3 ^= b;
        h3 = Math.imul(h3, 0x01000193) >>> 0;
        break;
      case 3:
        h4 ^= b;
        h4 = Math.imul(h4, 0x01000193) >>> 0;
        break;
      case 4:
        h5 ^= b;
        h5 = Math.imul(h5, 0x01000193) >>> 0;
        break;
    }
  }
  return [h1, h2, h3, h4, h5].map((h) => h.toString(16).padStart(8, '0')).join('');
}
