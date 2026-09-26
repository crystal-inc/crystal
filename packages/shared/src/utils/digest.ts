/** Lower-case hex of raw bytes; a view hashes only its own window. */
export function bytesToHex(bytes: Uint8Array | ArrayBuffer): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let hex = '';
  for (const byte of view) hex += byte.toString(16).padStart(2, '0');
  return hex;
}

/**
 * Native Web Crypto SHA-256, as lower-case hex in the same format as `sha256`.
 * A missing `crypto.subtle` (insecure context) is deterministic, not transient.
 */
export async function sha256Async(
  bytes: Uint8Array<ArrayBuffer> | ArrayBuffer,
): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error('SHA256_DIGEST_UNAVAILABLE');
  return bytesToHex(await subtle.digest('SHA-256', bytes));
}
