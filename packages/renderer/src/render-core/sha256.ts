const SHA256_PATTERN = /^sha256:[a-f0-9]{64}$/;

/** Hash exact bytes through the Web Crypto API shared by browsers and modern Node. */
export async function sha256(bytes: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error('SHA-256 requires the Web Crypto API');

  const owned = Uint8Array.from(bytes);
  const digest = new Uint8Array(await subtle.digest('SHA-256', owned));
  let hex = '';
  for (const byte of digest) hex += byte.toString(16).padStart(2, '0');
  return `sha256:${hex}`;
}

export function isSha256(value: unknown): value is string {
  return typeof value === 'string' && SHA256_PATTERN.test(value);
}
