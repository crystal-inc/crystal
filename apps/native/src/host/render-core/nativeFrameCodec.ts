export const FRAME_MAGIC = 0x465a4c47;
import {
  encodeCompactFrameContextV2,
  type CompactFrameContextV2,
  type TraceRefV2,
} from '@repo/renderer/render-core/trace';
import type { PresentedVisualIdentity } from '@repo/renderer/render-core/latency';

export const FRAME_VERSION_V1 = 1;
export const FRAME_VERSION = 2;
export const FRAME_HEADER_SIZE = 12;
export const FRAME_RECORD_TAG_SIZE = 8;
export const FRAME_REPLY_MAGIC = 0x3150464e; // ASCII `NFP1`, little-endian.
export const FRAME_REPLY_SIZE = 52;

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
  CONTEXT: -25,
} as const;

export const FRAME_ERROR_STATUSES = new Set<number>(Object.values(FRAME_ERROR));

export interface NativeFrameRecord {
  tag: number;
  body: Uint8Array;
}

export interface EncodedNativeFrame {
  readonly bytes: Uint8Array;
  readonly commitRef: TraceRefV2 | null;
}

export type FrameCommitOutcome =
  | 'status-only'
  | 'presented'
  | 'superseded'
  | 'unpainted'
  | 'unsupported';

export interface DecodedFrameCommitReply {
  readonly status: number;
  readonly outcome: FrameCommitOutcome;
  readonly presented?: PresentedVisualIdentity;
}

const REPLY_OUTCOMES: readonly FrameCommitOutcome[] = [
  'status-only',
  'presented',
  'superseded',
  'unpainted',
  'unsupported',
];

/** Decode the native acknowledgement emitted only after `end_frame` returns. */
export function decodeFrameCommitReply(
  reply: unknown,
): DecodedFrameCommitReply | null {
  if (typeof reply === 'number' && Number.isInteger(reply)) {
    return { status: reply, outcome: 'status-only' };
  }
  const bytes = decodeNativeBytes(reply);
  if (!bytes || bytes.byteLength !== FRAME_REPLY_SIZE) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== FRAME_REPLY_MAGIC) return null;
  if (view.getUint16(4, true) !== 1) return null;
  const outcome = REPLY_OUTCOMES[view.getUint8(6)];
  if (outcome === undefined) return null;
  const status = view.getInt32(8, true);
  if (outcome !== 'presented') return { status, outcome };
  const values = [12, 20, 28, 36].map((offset) =>
    Number(view.getBigUint64(offset, true)),
  );
  // Frame/input IDs are positive; graph and viewport revisions start at zero.
  if (
    values.some(
      (value, index) =>
        !Number.isSafeInteger(value) || value < (index < 2 ? 1 : 0),
    )
  )
    return null;
  const presentedAtMs = view.getFloat64(44, true);
  if (!Number.isFinite(presentedAtMs) || presentedAtMs < 0) return null;
  return {
    status,
    outcome,
    presented: {
      frameId: values[0]!,
      inputSeq: values[1]!,
      sceneRevision: values[2]!,
      viewportRevision: values[3]!,
      presentedAtMs,
    },
  };
}

export function decodeNativeBytes(result: unknown): Uint8Array | null {
  if (result instanceof Uint8Array) return result;
  if (result instanceof ArrayBuffer) return new Uint8Array(result);
  if (ArrayBuffer.isView(result)) {
    return new Uint8Array(result.buffer, result.byteOffset, result.byteLength);
  }
  if (
    Array.isArray(result) &&
    result.every((value) => typeof value === 'number')
  ) {
    return Uint8Array.from(result as number[]);
  }
  return null;
}

export function frameReplyStatus(reply: unknown): number | null {
  return decodeFrameCommitReply(reply)?.status ?? null;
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
  values.forEach((value, index) =>
    view.setUint32(index * 4, value >>> 0, true),
  );
  return out;
}

export function withHeader(
  header: readonly number[],
  body: Uint8Array,
): Uint8Array {
  const out = new Uint8Array(header.length * 4 + body.length);
  const view = new DataView(out.buffer);
  header.forEach((value, index) =>
    view.setUint32(index * 4, value >>> 0, true),
  );
  out.set(body, header.length * 4);
  return out;
}

export function encodeFrame(
  records: readonly NativeFrameRecord[],
  context?: CompactFrameContextV2,
): EncodedNativeFrame {
  if (records.length > 0xffff) {
    throw new RangeError('frame record count exceeds u16');
  }
  for (const record of records) {
    if (
      !Number.isSafeInteger(record.tag) ||
      record.tag < 0 ||
      record.tag > 0xff
    ) {
      throw new RangeError('frame record tag must fit u8');
    }
    if (record.body.byteLength > 0xffff_ffff) {
      throw new RangeError('frame record body length exceeds u32');
    }
  }
  const contextBytes =
    context === undefined
      ? new Uint8Array()
      : encodeCompactFrameContextV2(context);
  const total = records.reduce(
    (size, record) => size + FRAME_RECORD_TAG_SIZE + record.body.length,
    FRAME_HEADER_SIZE + contextBytes.byteLength,
  );
  if (!Number.isSafeInteger(total))
    throw new RangeError('encoded frame is too large');
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, FRAME_MAGIC, true);
  view.setUint16(
    4,
    context === undefined ? FRAME_VERSION_V1 : FRAME_VERSION,
    true,
  );
  view.setUint16(6, records.length, true);
  view.setUint32(8, contextBytes.byteLength, true);
  out.set(contextBytes, FRAME_HEADER_SIZE);
  let offset = FRAME_HEADER_SIZE + contextBytes.byteLength;
  for (const record of records) {
    view.setUint8(offset, record.tag);
    view.setUint32(offset + 4, record.body.length, true);
    out.set(record.body, offset + FRAME_RECORD_TAG_SIZE);
    offset += FRAME_RECORD_TAG_SIZE + record.body.length;
  }
  return { bytes: out, commitRef: context?.commitRef ?? null };
}
