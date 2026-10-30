/** Extensions identify candidates; only valid text is rendered as source. */
export function decodePreviewText(bytes: ArrayBuffer): string | null {
  const prefix = new Uint8Array(bytes, 0, Math.min(2, bytes.byteLength));
  const encoding =
    prefix[0] === 0xff && prefix[1] === 0xfe
      ? 'utf-16le'
      : prefix[0] === 0xfe && prefix[1] === 0xff
        ? 'utf-16be'
        : 'utf-8';
  try {
    const text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
    return text.includes('\0') ? null : text;
  } catch {
    return null;
  }
}
