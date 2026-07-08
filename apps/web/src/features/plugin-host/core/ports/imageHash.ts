/**
 * Deterministic content hash for image bytes — a 5-lane FNV-1a producing a
 * 40-hex-char digest. BYTE-FOR-BYTE identical to the render-agent's
 * `computeImageHash` (`@repo/ai` render-agent), so a plugin-added image and a
 * render-agent-added image with the SAME bytes collide to the SAME registry key
 * — the `WorkspaceDoc` image registry dedups on the caller-computed hash.
 *
 * Replicated here (not imported) on purpose: the render-agent's copy is a deep
 * internal of the `@repo/ai` submodule, not surfaced on its public barrel — a
 * deep cross-workspace import would violate import hygiene and pin apps/web to a
 * submodule's private path. Sync by design (Web Crypto's `subtle.digest` is
 * async and can't back a sync content-address).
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
