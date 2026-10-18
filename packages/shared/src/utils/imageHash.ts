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

const STORED_IMAGE_REF_PREFIX = 'crystal-stored-image:sha256:';
const REF_ENCODER = new TextEncoder();
const REF_DECODER = new TextDecoder();

/**
 * The value a document's `images` entry holds once its bytes moved to the
 * document's image store: a short marker naming their SHA-256. References to
 * the entry's key are unchanged, so moving the bytes rewrites no scene node.
 */
export function encodeStoredImageRef(sha256Key: string): Uint8Array {
  if (!isStoredImageKey(sha256Key))
    throw new Error('A stored image reference names a SHA-256 key');
  return REF_ENCODER.encode(STORED_IMAGE_REF_PREFIX + sha256Key);
}

/** The SHA-256 a marker from {@link encodeStoredImageRef} names, or `null` for image bytes. */
export function decodeStoredImageRef(bytes: Uint8Array): string | null {
  const length = STORED_IMAGE_REF_PREFIX.length + 64;
  if (bytes.byteLength !== length || bytes[0] !== 0x63) return null;
  const text = REF_DECODER.decode(bytes);
  if (!text.startsWith(STORED_IMAGE_REF_PREFIX)) return null;
  const key = text.slice(STORED_IMAGE_REF_PREFIX.length);
  return isStoredImageKey(key) ? key : null;
}
