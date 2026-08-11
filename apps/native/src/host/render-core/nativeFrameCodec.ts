export const FRAME_MAGIC = 0x465a4c47;
export const FRAME_VERSION = 1;
export const FRAME_HEADER_SIZE = 12;
export const FRAME_RECORD_TAG_SIZE = 8;

export const FRAME_RECORD = {
  APPLY_DELTAS: 1,
  SET_VIEWPORT: 2,
  SET_CHROME: 3,
  SET_BACKGROUND: 4,
  SET_MODIFIER: 5,
  SET_MODIFIER_BOX: 6,
  SET_MODIFIER_CORNER: 7,
  CLEAN_MODIFIERS: 8,
} as const;

export const FRAME_ERROR = {
  MAGIC: -20,
  VERSION: -21,
  TRUNCATED: -22,
  UNKNOWN_TAG: -23,
  BODY_LEN: -24,
} as const;

export const FRAME_ERROR_STATUSES = new Set<number>(Object.values(FRAME_ERROR));

export interface NativeFrameRecord {
  tag: number;
  body: Uint8Array;
}

export function decodeNativeBytes(result: unknown): Uint8Array | null {
  if (result instanceof Uint8Array) return result;
  if (result instanceof ArrayBuffer) return new Uint8Array(result);
  if (ArrayBuffer.isView(result)) {
    return new Uint8Array(result.buffer, result.byteOffset, result.byteLength);
  }
  if (Array.isArray(result) && result.every((value) => typeof value === 'number')) {
    return Uint8Array.from(result as number[]);
  }
  return null;
}

export function frameReplyStatus(reply: unknown): number | null {
  return typeof reply === 'number' && Number.isInteger(reply) ? reply : null;
}

export function f32Body(values: readonly number[]): Uint8Array {
  const out = new Uint8Array(values.length * 4);
  const view = new DataView(out.buffer);
  values.forEach((value, index) => view.setFloat32(index * 4, value, true));
  return out;
}

export function idF32Body(id: number, values: readonly number[]): Uint8Array {
  const out = new Uint8Array(4 + values.length * 4);
  const view = new DataView(out.buffer);
  view.setUint32(0, id >>> 0, true);
  values.forEach((value, index) => view.setFloat32(4 + index * 4, value, true));
  return out;
}

export function u32Body(values: readonly number[]): Uint8Array {
  const out = new Uint8Array(values.length * 4);
  const view = new DataView(out.buffer);
  values.forEach((value, index) => view.setUint32(index * 4, value >>> 0, true));
  return out;
}

export function withHeader(header: readonly number[], body: Uint8Array): Uint8Array {
  const out = new Uint8Array(header.length * 4 + body.length);
  const view = new DataView(out.buffer);
  header.forEach((value, index) => view.setUint32(index * 4, value >>> 0, true));
  out.set(body, header.length * 4);
  return out;
}

export function encodeFrame(records: readonly NativeFrameRecord[]): Uint8Array {
  const total = records.reduce(
    (size, record) => size + FRAME_RECORD_TAG_SIZE + record.body.length,
    FRAME_HEADER_SIZE,
  );
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, FRAME_MAGIC, true);
  view.setUint16(4, FRAME_VERSION, true);
  view.setUint16(6, records.length, true);
  let offset = FRAME_HEADER_SIZE;
  for (const record of records) {
    view.setUint8(offset, record.tag);
    view.setUint32(offset + 4, record.body.length, true);
    out.set(record.body, offset + FRAME_RECORD_TAG_SIZE);
    offset += FRAME_RECORD_TAG_SIZE + record.body.length;
  }
  return out;
}
