/** Standard base64 (padding optional, ASCII whitespace ignored) to bytes; throws on invalid input like `atob`. */
export function base64ToBytes(value: string): Uint8Array {
  const native = (
    Uint8Array as unknown as { fromBase64?(value: string): Uint8Array }
  ).fromBase64;
  if (typeof native === 'function') return native.call(Uint8Array, value);

  // Older WebViews expose atob only. Decode in 4-character-aligned chunks so the
  // intermediate binary string stays bounded for multi-megabyte payloads.
  const clean = value.replace(/[\t\n\f\r ]+/g, '');
  const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  const bytes = new Uint8Array(Math.floor(((clean.length - padding) * 3) / 4));
  const chunkSize = 32_768;
  let offset = 0;
  for (let start = 0; start < clean.length; start += chunkSize) {
    const binary = atob(clean.slice(start, start + chunkSize));
    for (let index = 0; index < binary.length; index++)
      bytes[offset++] = binary.charCodeAt(index);
  }
  if (offset !== bytes.length)
    throw new DOMException('Invalid base64', 'InvalidCharacterError');
  return bytes;
}
