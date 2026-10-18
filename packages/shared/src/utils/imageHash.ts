import { sha256 } from '../canonicalJson';

/**
 * The content address of image bytes: their SHA-256, 64 lowercase hex.
 *
 * Every producer (paste, drop, plugin `createImage`, importers, the clipboard)
 * hashes through this function, so identical bytes always meet under one key.
 * The key is also where the bytes live outside the document: the server stores
 * a document's images under exactly this digest and refuses bytes that do not
 * hash to it, so a key can be shared without trusting whoever minted it.
 *
 * Synchronous because a content address has to be computable inside a Yjs
 * transaction; it costs about twice the FNV handle it replaced (~96 ms for
 * 5 MB in Node).
 */
export function computeImageHash(data: Uint8Array): string {
  return sha256(data);
}

/** A key minted by {@link computeImageHash}: bytes that may live outside the document. */
export function isStoredImageKey(key: string): boolean {
  return /^[a-f0-9]{64}$/.test(key);
}

/**
 * The 40-hex FNV-1a handle documents were keyed by before SHA-256. Such keys
 * stay readable from the document's own `images` map; nothing mints them.
 */
export function isLegacyImageHash(key: string): boolean {
  return /^[a-f0-9]{40}$/.test(key);
}
