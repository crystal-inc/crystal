import { hexDigest } from './hexDigest';

/** Native SHA-256; off the main thread on WebKit. Requires a secure context. */
export async function digestSha256(
  bytes: Uint8Array<ArrayBuffer>,
): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  // Deterministic, so a plain Error: it surfaces as `failed`, never a retry.
  if (!subtle) throw new Error('DOCUMENT_DIGEST_UNAVAILABLE');
  return `sha256:${hexDigest(await subtle.digest('SHA-256', bytes))}`;
}
