export function sparseByteArray(byteLength: number): number[] {
  const bytes: number[] = [];
  // Extending by index and deleting it keeps the declared length with no entries.
  bytes[byteLength - 1] = 0;
  delete bytes[byteLength - 1];
  return bytes;
}
