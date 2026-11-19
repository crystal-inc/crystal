/** Standard padded base64 for the supplied view, including its offset and length. */
export function bytesToBase64(
  bytes: Uint8Array & { toBase64?(): string },
): string {
  if (typeof bytes.toBase64 === 'function') return bytes.toBase64();

  // Older WebViews expose btoa only. Align chunks to three input bytes so
  // padding appears only at the very end, and keep argument lists bounded.
  const chunkSize = 8190;
  const chunks: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += chunkSize)
    chunks.push(
      btoa(String.fromCharCode(...bytes.subarray(offset, offset + chunkSize))),
    );
  return chunks.join('');
}
