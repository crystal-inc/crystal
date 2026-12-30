export const FRAME_MAGIC = 0x465a4c47;
import {
  encodeCompactFrameContextV2,
  type CompactFrameContextV2,
  type TraceRefV2,
} from '@repo/renderer/render-core/trace';
import type { PresentedVisualIdentity } from '@repo/renderer/render-core/latency';
import type { ScreenStill } from '@repo/renderer/render-core/RenderCoreHost';

export const FRAME_VERSION_V1 = 1;
export const FRAME_VERSION = 2;
export const FRAME_HEADER_SIZE = 12;
export const FRAME_RECORD_TAG_SIZE = 8;
export const FRAME_REPLY_MAGIC = 0x3150464e; // ASCII `NFP1`, little-endian.
/** v2 appends the frame composition (bytes 52..64); v1 is the 52-byte prefix. */
export const FRAME_REPLY_VERSION = 2;
export const FRAME_REPLY_SIZE = 64;
const FRAME_REPLY_V1_SIZE = 52;
/**
 * Reply flags (byte 7): a pointer-reading program was on screen at the render
 * thread's last render before the frame was applied. Mirrors the Rust
 * `FRAME_COMMIT_REPLY_FLAG_PROGRAM_POINTER_LIVE`.
 */
export const FRAME_REPLY_FLAG_PROGRAM_POINTER_LIVE = 1;

export const FRAME_RECORD = {
  APPLY_DELTAS: 1,
  SET_VIEWPORT: 2,
  SET_CHROME: 3,
  SET_BACKGROUND: 4,
  SET_MODIFIER: 5,
  SET_MODIFIER_BOX: 6,
  SET_MODIFIER_CORNER: 7,
  CLEAN_MODIFIERS: 8,
  SET_MODIFIER_GROUP: 9,
  UPDATE_MODIFIER_GROUP: 10,
  SET_PROGRAM_POINTER: 11,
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

interface DecodedNativeFrame {
  readonly version: number;
  readonly context: Uint8Array;
  readonly records: readonly NativeFrameRecord[];
}

export type FrameCommitOutcome =
  | 'status-only'
  | 'presented'
  | 'superseded'
  | 'unpainted'
  | 'unsupported'
  | 'pending';

/** Why the native loop rendered a presented frame (`null`: a read-back drain). */
export type NativeFrameDemand = Exclude<
  PresentedVisualIdentity['demand'],
  undefined
>;
export type NativePresentedFrame = PresentedVisualIdentity;

const FRAME_DEMANDS: readonly NativeFrameDemand[] = [
  null,
  'fresh',
  'clock',
  'continuation',
];

export interface DecodedFrameCommitReply {
  readonly status: number;
  readonly outcome: FrameCommitOutcome;
  readonly presented?: NativePresentedFrame;
  /** On `pending`: the ticket `frame_presentation` resolves to the final reply. */
  readonly ticket?: number;
  /**
   * A pointer-reading program was on screen at the last render before the
   * frame was applied (always false on a bare status reply).
   */
  readonly programPointerLive: boolean;
}

const REPLY_OUTCOMES: readonly FrameCommitOutcome[] = [
  'status-only',
  'presented',
  'superseded',
  'unpainted',
  'unsupported',
  'pending',
];

/** A `read_screen_still` reply: `[u32 width, u32 height]` LE ++ RGBA pixels. */
export function decodeScreenStill(reply: unknown): ScreenStill | null {
  const bytes = decodeNativeBytes(reply);
  if (!bytes || bytes.byteLength <= 8) return null;
  const header = new DataView(bytes.buffer, bytes.byteOffset, 8);
  const width = header.getUint32(0, true);
  const height = header.getUint32(4, true);
  const pixels = bytes.slice(8);
  return pixels.byteLength === width * height * 4
    ? { width, height, pixels }
    : null;
}

/** Decode the native acknowledgement emitted only after `end_frame` returns. */
export function decodeFrameCommitReply(
  reply: unknown,
): DecodedFrameCommitReply | null {
  if (typeof reply === 'number' && Number.isInteger(reply)) {
    return { status: reply, outcome: 'status-only', programPointerLive: false };
  }
  const bytes = decodeNativeBytes(reply);
  if (!bytes) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = bytes.byteLength >= 6 ? view.getUint16(4, true) : 0;
  const size = version === 1 ? FRAME_REPLY_V1_SIZE : FRAME_REPLY_SIZE;
  if (version < 1 || version > FRAME_REPLY_VERSION || bytes.byteLength !== size)
    return null;
  if (view.getUint32(0, true) !== FRAME_REPLY_MAGIC) return null;
  if (version === 2 && bytes.subarray(53, 56).some((byte) => byte !== 0))
    return null;
  const outcome = REPLY_OUTCOMES[view.getUint8(6)];
  if (outcome === undefined) return null;
  const flags = view.getUint8(7);
  if ((flags & ~FRAME_REPLY_FLAG_PROGRAM_POINTER_LIVE) !== 0) return null;
  const programPointerLive =
    (flags & FRAME_REPLY_FLAG_PROGRAM_POINTER_LIVE) !== 0;
  const status = view.getInt32(8, true);
  if (
    version === 2 &&
    outcome !== 'presented' &&
    bytes.subarray(52, 64).some((byte) => byte !== 0)
  )
    return null;
  if (outcome === 'pending') {
    const ticket = Number(view.getBigUint64(12, true));
    if (!Number.isSafeInteger(ticket) || ticket < 1) return null;
    return { status, outcome, ticket, programPointerLive };
  }
  if (outcome !== 'presented') return { status, outcome, programPointerLive };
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
  const identity = {
    frameId: values[0]!,
    inputSeq: values[1]!,
    sceneRevision: values[2]!,
    viewportRevision: values[3]!,
    presentedAtMs,
  };
  if (version === 1)
    return { status, outcome, programPointerLive, presented: identity };
  const demand = FRAME_DEMANDS[view.getUint8(52)];
  const containedInputSeq = Number(view.getBigUint64(56, true));
  if (
    demand === undefined ||
    !Number.isSafeInteger(containedInputSeq) ||
    containedInputSeq < identity.inputSeq
  )
    return null;
  return {
    status,
    outcome,
    programPointerLive,
    presented: { ...identity, demand, containedInputSeq },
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

export function f32Body(values: readonly number[]): Uint8Array {
  const out = new Uint8Array(values.length * 4);
  const view = new DataView(out.buffer);
  values.forEach((value, index) => view.setFloat32(index * 4, value, true));
  return out;
}

/** Private native viewport record, optionally stamped for the camera presenter. */
export function viewportBody(
  camera: readonly number[],
  activation: bigint,
  intent: number,
  eventTimeMs: number | undefined,
): Uint8Array {
  if (activation === 0n || intent === 0) return f32Body(camera);
  const body = new Uint8Array(48);
  const view = new DataView(body.buffer);
  camera.forEach((value, index) => view.setFloat32(index * 4, value, true));
  view.setBigUint64(24, BigInt(intent), true);
  view.setFloat64(32, eventTimeMs ?? 0, true);
  view.setBigUint64(40, activation, true);
  return body;
}

export function idF32Body(id: number, values: readonly number[]): Uint8Array {
  const out = new Uint8Array(4 + values.length * 4);
  const view = new DataView(out.buffer);
  view.setUint32(0, id >>> 0, true);
  values.forEach((value, index) => view.setFloat32(4 + index * 4, value, true));
  return out;
}

/**
 * `SET_PROGRAM_POINTER` body: `f32 worldX | f32 worldY | u32 flags` (bit 0 a
 * pointer is over the canvas, bit 1 the primary button is held). The Rust
 * decoder is `native_api/frame_commit.rs` (`TAG_SET_PROGRAM_POINTER`).
 */
export function programPointerBody(
  worldX: number,
  worldY: number,
  flags: number,
): Uint8Array {
  const out = new Uint8Array(12);
  const view = new DataView(out.buffer);
  view.setFloat32(0, worldX, true);
  view.setFloat32(4, worldY, true);
  view.setUint32(8, flags >>> 0, true);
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

const STATE_RECORD_TAGS = new Set<number>([
  FRAME_RECORD.SET_VIEWPORT,
  FRAME_RECORD.SET_CHROME,
  FRAME_RECORD.SET_BACKGROUND,
  FRAME_RECORD.SET_MODIFIER,
  FRAME_RECORD.SET_MODIFIER_BOX,
  FRAME_RECORD.SET_MODIFIER_CORNER,
  FRAME_RECORD.CLEAN_MODIFIERS,
  FRAME_RECORD.SET_MODIFIER_GROUP,
  FRAME_RECORD.UPDATE_MODIFIER_GROUP,
  FRAME_RECORD.SET_PROGRAM_POINTER,
]);

function decodeOwnedFrame(bytes: Uint8Array): DecodedNativeFrame {
  if (bytes.byteLength < FRAME_HEADER_SIZE) {
    throw new RangeError('encoded frame header is truncated');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== FRAME_MAGIC) {
    throw new RangeError('encoded frame magic is invalid');
  }
  const version = view.getUint16(4, true);
  if (version !== FRAME_VERSION_V1 && version !== FRAME_VERSION) {
    throw new RangeError('encoded frame version is invalid');
  }
  const recordCount = view.getUint16(6, true);
  const contextLength = view.getUint32(8, true);
  let offset = FRAME_HEADER_SIZE + contextLength;
  if (offset > bytes.byteLength) {
    throw new RangeError('encoded frame context is truncated');
  }
  const context = bytes.subarray(FRAME_HEADER_SIZE, offset);
  const records: NativeFrameRecord[] = [];
  for (let index = 0; index < recordCount; index++) {
    if (offset + FRAME_RECORD_TAG_SIZE > bytes.byteLength) {
      throw new RangeError('encoded frame record header is truncated');
    }
    const tag = view.getUint8(offset);
    const bodyLength = view.getUint32(offset + 4, true);
    const bodyStart = offset + FRAME_RECORD_TAG_SIZE;
    const bodyEnd = bodyStart + bodyLength;
    if (bodyEnd > bytes.byteLength) {
      throw new RangeError('encoded frame record body is truncated');
    }
    records.push({ tag, body: bytes.subarray(bodyStart, bodyEnd) });
    offset = bodyEnd;
  }
  if (offset !== bytes.byteLength) {
    throw new RangeError('encoded frame has trailing bytes');
  }
  return { version, context, records };
}

function encodeOwnedFrame(frame: DecodedNativeFrame): Uint8Array {
  const total = frame.records.reduce(
    (size, record) => size + FRAME_RECORD_TAG_SIZE + record.body.byteLength,
    FRAME_HEADER_SIZE + frame.context.byteLength,
  );
  const bytes = new Uint8Array(total);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, FRAME_MAGIC, true);
  view.setUint16(4, frame.version, true);
  view.setUint16(6, frame.records.length, true);
  view.setUint32(8, frame.context.byteLength, true);
  bytes.set(frame.context, FRAME_HEADER_SIZE);
  let offset = FRAME_HEADER_SIZE + frame.context.byteLength;
  for (const record of frame.records) {
    view.setUint8(offset, record.tag);
    view.setUint32(offset + 4, record.body.byteLength, true);
    bytes.set(record.body, offset + FRAME_RECORD_TAG_SIZE);
    offset += FRAME_RECORD_TAG_SIZE + record.body.byteLength;
  }
  return bytes;
}

function modifierKey(record: NativeFrameRecord): number {
  if (
    record.tag === FRAME_RECORD.SET_MODIFIER_GROUP ||
    record.tag === FRAME_RECORD.UPDATE_MODIFIER_GROUP
  ) {
    return record.tag * 0x1_0000_0000;
  }
  if (record.body.byteLength < 4) {
    throw new RangeError('modifier record is missing its id');
  }
  const id = new DataView(
    record.body.buffer,
    record.body.byteOffset,
    record.body.byteLength,
  ).getUint32(0, true);
  return record.tag * 0x1_0000_0000 + id;
}

function sameStateSlots(
  queued: readonly NativeFrameRecord[],
  incoming: readonly NativeFrameRecord[],
): boolean {
  if (queued.length !== incoming.length) return false;
  for (let index = 0; index < queued.length; index++) {
    const previous = queued[index]!;
    const next = incoming[index]!;
    if (previous.tag !== next.tag) return false;
    if (
      previous.tag === FRAME_RECORD.SET_MODIFIER ||
      previous.tag === FRAME_RECORD.SET_MODIFIER_BOX ||
      previous.tag === FRAME_RECORD.SET_MODIFIER_CORNER
    ) {
      if (modifierKey(previous) !== modifierKey(next)) return false;
    }
  }
  return true;
}

function sameStateWireLayout(
  queuedBytes: Uint8Array,
  incomingBytes: Uint8Array,
): boolean {
  const views = [queuedBytes, incomingBytes].map((bytes) => {
    if (bytes.byteLength < FRAME_HEADER_SIZE) {
      throw new RangeError('encoded frame header is truncated');
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (view.getUint32(0, true) !== FRAME_MAGIC) {
      throw new RangeError('encoded frame magic is invalid');
    }
    const version = view.getUint16(4, true);
    if (version !== FRAME_VERSION_V1 && version !== FRAME_VERSION) {
      throw new RangeError('encoded frame version is invalid');
    }
    const offset = FRAME_HEADER_SIZE + view.getUint32(8, true);
    if (offset > bytes.byteLength) {
      throw new RangeError('encoded frame context is truncated');
    }
    return { bytes, view, count: view.getUint16(6, true), offset };
  });
  const [queued, incoming] = views as [
    (typeof views)[number],
    (typeof views)[number],
  ];
  if (queued.count !== incoming.count) return false;

  for (let index = 0; index < queued.count; index++) {
    const entries = [queued, incoming].map((frame) => {
      if (frame.offset + FRAME_RECORD_TAG_SIZE > frame.bytes.byteLength) {
        throw new RangeError('encoded frame record header is truncated');
      }
      const tag = frame.view.getUint8(frame.offset);
      if (!STATE_RECORD_TAGS.has(tag)) {
        throw new RangeError('only state frame commits can be merged');
      }
      const bodyLength = frame.view.getUint32(frame.offset + 4, true);
      const bodyStart = frame.offset + FRAME_RECORD_TAG_SIZE;
      const bodyEnd = bodyStart + bodyLength;
      if (bodyEnd > frame.bytes.byteLength) {
        throw new RangeError('encoded frame record body is truncated');
      }
      frame.offset = bodyEnd;
      const modifier =
        tag === FRAME_RECORD.SET_MODIFIER ||
        tag === FRAME_RECORD.SET_MODIFIER_BOX ||
        tag === FRAME_RECORD.SET_MODIFIER_CORNER;
      if (modifier && bodyLength < 4) {
        throw new RangeError('modifier record is missing its id');
      }
      return {
        tag,
        id: modifier ? frame.view.getUint32(bodyStart, true) : 0,
      };
    });
    if (entries[0]!.tag !== entries[1]!.tag) return false;
    if (entries[0]!.id !== entries[1]!.id) return false;
  }
  if (
    queued.offset !== queued.bytes.byteLength ||
    incoming.offset !== incoming.bytes.byteLength
  ) {
    throw new RangeError('encoded frame has trailing bytes');
  }
  return true;
}

/**
 * Compose two queued state-only frame logs into the one log with the same final
 * state. Incremental scene deltas are deliberately rejected: they are ordering
 * barriers and must be delivered verbatim.
 */
export function mergeStateFrameCommits(
  queuedBytes: Uint8Array,
  incomingBytes: Uint8Array,
): Uint8Array {
  if (sameStateWireLayout(queuedBytes, incomingBytes)) return incomingBytes;
  const queued = decodeOwnedFrame(queuedBytes);
  const incoming = decodeOwnedFrame(incomingBytes);
  if (
    [...queued.records, ...incoming.records].some(
      (record) => !STATE_RECORD_TAGS.has(record.tag),
    )
  ) {
    throw new RangeError('only state frame commits can be merged');
  }
  // This is also useful after a non-canonical producer order caused the wire
  // fast path above to fall back to the semantic representation.
  if (sameStateSlots(queued.records, incoming.records)) return incomingBytes;
  const globals = new Map<number, NativeFrameRecord>();
  const modifiers = new Map<number, NativeFrameRecord>();
  let clean: NativeFrameRecord | null = null;

  for (const record of [...queued.records, ...incoming.records]) {
    switch (record.tag) {
      case FRAME_RECORD.SET_VIEWPORT:
      case FRAME_RECORD.SET_CHROME:
      case FRAME_RECORD.SET_BACKGROUND:
      case FRAME_RECORD.SET_PROGRAM_POINTER:
        globals.set(record.tag, record);
        break;
      case FRAME_RECORD.CLEAN_MODIFIERS:
        clean = record;
        modifiers.clear();
        break;
      case FRAME_RECORD.SET_MODIFIER_GROUP:
        modifiers.delete(FRAME_RECORD.UPDATE_MODIFIER_GROUP * 0x1_0000_0000);
        modifiers.set(modifierKey(record), record);
        break;
      default:
        modifiers.set(modifierKey(record), record);
    }
  }

  const records: NativeFrameRecord[] = [];
  for (const tag of [
    FRAME_RECORD.SET_VIEWPORT,
    FRAME_RECORD.SET_CHROME,
    FRAME_RECORD.SET_BACKGROUND,
    FRAME_RECORD.SET_PROGRAM_POINTER,
  ]) {
    const record = globals.get(tag);
    if (record) records.push(record);
  }
  if (clean) records.push(clean);
  records.push(...modifiers.values());
  return encodeOwnedFrame({
    version: incoming.version,
    context: incoming.context,
    records,
  });
}
