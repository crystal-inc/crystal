/**
 * `CDS1` — the first snapshot encoding, kept so stored CDS1 snapshots still
 * decode. New snapshots are CDS2 (`./v2`).
 *
 *   "CDS1" | u32 LE header length | UTF-8 JSON header | text body bytes
 *
 *   header = { v, seq, kinds: EntityKind[], keys: string[],
 *              entities: [kindIndex, id, keyIndex, value, keyIndex, value, …][],
 *              text: [nodeId, length, length, …][] }
 *
 * A CDS1 snapshot is the settled live view: every cell decodes at `(seq, -1)`.
 */
import { CompactDocumentState } from '../state';
import { ENTITY_KINDS, type EntityKind, type JsonValue } from '../types';
import { CompactSnapshotError } from './errors';

export const CDS1_MAGIC = [0x43, 0x44, 0x53, 0x31]; // "CDS1"
const CDS1_VERSION = 1;

interface SnapshotHeader {
  readonly v: number;
  readonly seq: number;
  readonly kinds: readonly EntityKind[];
  readonly keys: readonly string[];
  readonly entities: readonly (readonly (string | number | JsonValue)[])[];
  readonly text: readonly (readonly (string | number)[])[];
}

/** The CDS1 bytes of a state's live view — for compatibility tests and measurement only. */
export function encodeSnapshotV1(state: CompactDocumentState): Uint8Array {
  const kinds: EntityKind[] = [];
  const keys: string[] = [];
  const keyIndex = new Map<string, number>();
  const entities: (string | number | JsonValue)[][] = [];
  for (const kind of ENTITY_KINDS) {
    let k = -1;
    for (const id of state.ids(kind)) {
      if (k === -1) k = kinds.push(kind) - 1;
      const row: (string | number | JsonValue)[] = [k, id];
      for (const [key, value] of state.props(kind, id)) {
        let index = keyIndex.get(key);
        if (index === undefined) {
          index = keys.push(key) - 1;
          keyIndex.set(key, index);
        }
        row.push(index, value);
      }
      entities.push(row);
    }
  }
  const bodies: Uint8Array[] = [];
  const text: (string | number)[][] = [];
  for (const [id, updates] of state.text) {
    if (updates.length === 0) continue;
    const row: (string | number)[] = [id];
    for (const update of updates) {
      row.push(update.bytes.byteLength);
      bodies.push(update.bytes);
    }
    text.push(row);
  }
  const header: SnapshotHeader = {
    v: CDS1_VERSION,
    seq: state.headSeq,
    kinds,
    keys,
    entities,
    text,
  };
  const json = new TextEncoder().encode(JSON.stringify(header));
  const bodyLength = bodies.reduce((sum, body) => sum + body.byteLength, 0);
  const out = new Uint8Array(8 + json.byteLength + bodyLength);
  out.set(CDS1_MAGIC, 0);
  new DataView(out.buffer).setUint32(4, json.byteLength, true);
  out.set(json, 8);
  let at = 8 + json.byteLength;
  for (const body of bodies) {
    out.set(body, at);
    at += body.byteLength;
  }
  return out;
}

export function decodeSnapshotV1(bytes: Uint8Array): CompactDocumentState {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerLength = view.getUint32(4, true);
  if (8 + headerLength > bytes.byteLength)
    throw new CompactSnapshotError('truncated header');
  let header: SnapshotHeader;
  try {
    header = JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(
        bytes.subarray(8, 8 + headerLength),
      ),
    );
  } catch {
    throw new CompactSnapshotError('malformed header');
  }
  if (header.v !== CDS1_VERSION)
    throw new CompactSnapshotError(`unsupported version ${header.v}`);
  if (!Number.isSafeInteger(header.seq) || header.seq < 0)
    throw new CompactSnapshotError('invalid seq');
  const state = new CompactDocumentState();
  state.headSeq = header.seq;
  const clock = { seq: header.seq, op: -1 };
  for (const row of header.entities) {
    const kind = header.kinds[row[0] as number];
    const id = row[1];
    if (
      typeof id !== 'string' ||
      kind === undefined ||
      state.entities[kind].has(id)
    ) {
      throw new CompactSnapshotError('invalid entity row');
    }
    const record = state.mergeCreate(kind, id, clock);
    for (let i = 2; i + 1 < row.length; i += 2) {
      const key = header.keys[row[i] as number];
      if (key === undefined)
        throw new CompactSnapshotError('invalid key index');
      record.props.set(key, {
        value: row[i + 1] as JsonValue,
        seq: clock.seq,
        op: clock.op,
      });
    }
  }
  let at = 8 + headerLength;
  for (const row of header.text) {
    const id = row[0];
    if (typeof id !== 'string')
      throw new CompactSnapshotError('invalid text row');
    for (let i = 1; i < row.length; i++) {
      const length = row[i] as number;
      if (
        !Number.isSafeInteger(length) ||
        length < 0 ||
        at + length > bytes.byteLength
      ) {
        throw new CompactSnapshotError('invalid text body length');
      }
      // A copy: the snapshot buffer must not stay pinned by one body.
      state.mergeText(id, bytes.slice(at, at + length), {
        seq: clock.seq,
        op: i - row.length,
      });
      at += length;
    }
  }
  if (at !== bytes.byteLength) throw new CompactSnapshotError('trailing bytes');
  return state;
}
