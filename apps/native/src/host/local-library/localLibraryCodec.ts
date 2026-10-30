export const LIBRARY_FRAME_MAX_BODY = 8 * 1024 * 1024;
const MAX_HEADER = 16 * 1024;
const PREFIX = 12;
const MAGIC = 0x314a4c43;
export function isLibraryRecord(
  value: unknown,
): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
export function libraryString(value: unknown, maximum = 256): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > maximum)
    throw new Error('INVALID_LIBRARY_FRAME');
  return value;
}
export function librarySequence(value: unknown): string {
  const sequence = libraryString(value, 20);
  if (!/^(0|[1-9][0-9]*)$/.test(sequence))
    throw new Error('INVALID_LIBRARY_SEQUENCE');
  return sequence;
}
export function encodeLibraryFrame(
  header: Readonly<Record<string, unknown>>,
  body: Uint8Array = new Uint8Array(),
): Uint8Array<ArrayBuffer> {
  if (!isLibraryRecord(header) || body.byteLength > LIBRARY_FRAME_MAX_BODY)
    throw new Error('INVALID_LIBRARY_FRAME');
  const metadata = new TextEncoder().encode(JSON.stringify(header));
  if (metadata.byteLength === 0 || metadata.byteLength > MAX_HEADER)
    throw new Error('INVALID_LIBRARY_FRAME');
  const frame = new Uint8Array(PREFIX + metadata.byteLength + body.byteLength);
  const view = new DataView(frame.buffer);
  view.setUint32(0, MAGIC, true);
  view.setUint32(4, metadata.byteLength, true);
  view.setUint32(8, body.byteLength, true);
  frame.set(metadata, PREFIX);
  frame.set(body, PREFIX + metadata.byteLength);
  return frame;
}
export function decodeLibraryFrame(value: unknown): {
  header: Record<string, unknown>;
  body: Uint8Array;
} {
  const bytes =
    value instanceof Uint8Array
      ? value
      : value instanceof ArrayBuffer
        ? new Uint8Array(value)
        : null;
  if (!bytes || bytes.byteLength < PREFIX)
    throw new Error('INVALID_LIBRARY_FRAME');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerLength = view.getUint32(4, true),
    bodyLength = view.getUint32(8, true);
  if (
    view.getUint32(0, true) !== MAGIC ||
    headerLength === 0 ||
    headerLength > MAX_HEADER ||
    bodyLength > LIBRARY_FRAME_MAX_BODY ||
    PREFIX + headerLength + bodyLength !== bytes.byteLength
  )
    throw new Error('INVALID_LIBRARY_FRAME');
  const header: unknown = JSON.parse(
    new TextDecoder('utf-8', { fatal: true }).decode(
      bytes.subarray(PREFIX, PREFIX + headerLength),
    ),
  );
  if (!isLibraryRecord(header)) throw new Error('INVALID_LIBRARY_FRAME');
  return { header, body: bytes.subarray(PREFIX + headerLength) };
}
