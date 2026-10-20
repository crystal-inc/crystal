/**
 * Byte encodings of the compact model.
 *
 * SNAPSHOT — the live view of a state at its head: every created entity and
 * its present properties (ABSENT cells and clocks are dropped: a snapshot's
 * cells all predate any batch that follows it), plus the text-body updates.
 *
 *   "CDS1" | u32 LE header length | UTF-8 JSON header | text body bytes
 *
 *   header = { v, seq, kinds: EntityKind[], keys: string[],
 *              entities: [kindIndex, id, keyIndex, value, keyIndex, value, …][],
 *              text: [nodeId, length, length, …][] }
 *
 * Keys are interned: a 100k-node document repeats ~40 key names per node, and
 * the table turns each into a small integer. Text bodies stay binary after the
 * header, in header order, so they are never base64-inflated.
 *
 * BATCH — a `ClientBatch` as UTF-8 JSON, which is also its wire form inside a
 * realtime frame. Decoding yields `unknown`: the transport validates structure
 * (`@repo/api-contracts` document-ops schemas) and `applyOps` the semantics.
 */
import { CompactDocumentState } from './state';
import { ENTITY_KINDS, type ClientBatch, type EntityKind, type JsonValue } from './types';

const MAGIC = [0x43, 0x44, 0x53, 0x31]; // "CDS1"
export const COMPACT_SNAPSHOT_VERSION = 1;

interface SnapshotHeader {
  readonly v: number;
  readonly seq: number;
  readonly kinds: readonly EntityKind[];
  readonly keys: readonly string[];
  readonly entities: readonly (readonly (string | number | JsonValue)[])[];
  readonly text: readonly (readonly (string | number)[])[];
}

export class CompactSnapshotError extends Error {
  override readonly name = 'CompactSnapshotError';
}

export function encodeSnapshot(state: CompactDocumentState): Uint8Array {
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
  const header: SnapshotHeader = { v: COMPACT_SNAPSHOT_VERSION, seq: state.headSeq, kinds, keys, entities, text };
  const json = new TextEncoder().encode(JSON.stringify(header));
  const bodyLength = bodies.reduce((sum, body) => sum + body.byteLength, 0);
  const out = new Uint8Array(8 + json.byteLength + bodyLength);
  out.set(MAGIC, 0);
  new DataView(out.buffer).setUint32(4, json.byteLength, true);
  out.set(json, 8);
  let at = 8 + json.byteLength;
  for (const body of bodies) {
    out.set(body, at);
    at += body.byteLength;
  }
  return out;
}

export function isCompactSnapshot(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 8 && MAGIC.every((byte, i) => bytes[i] === byte);
}

/** Decode a snapshot. Its cells get clock `(seq, -1)`: older than any later batch. */
export function decodeSnapshot(bytes: Uint8Array): CompactDocumentState {
  if (!isCompactSnapshot(bytes)) throw new CompactSnapshotError('not a compact snapshot');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerLength = view.getUint32(4, true);
  if (8 + headerLength > bytes.byteLength) throw new CompactSnapshotError('truncated header');
  let header: SnapshotHeader;
  try {
    header = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(8, 8 + headerLength)));
  } catch {
    throw new CompactSnapshotError('malformed header');
  }
  if (header.v !== COMPACT_SNAPSHOT_VERSION) throw new CompactSnapshotError(`unsupported version ${header.v}`);
  if (!Number.isSafeInteger(header.seq) || header.seq < 0) throw new CompactSnapshotError('invalid seq');
  const state = new CompactDocumentState();
  state.headSeq = header.seq;
  const clock = { seq: header.seq, op: -1 };
  for (const row of header.entities) {
    const kind = header.kinds[row[0] as number];
    const id = row[1];
    if (typeof id !== 'string' || kind === undefined || state.entities[kind].has(id)) {
      throw new CompactSnapshotError('invalid entity row');
    }
    const record = state.mergeCreate(kind, id, clock);
    for (let i = 2; i + 1 < row.length; i += 2) {
      const key = header.keys[row[i] as number];
      if (key === undefined) throw new CompactSnapshotError('invalid key index');
      record.props.set(key, { value: row[i + 1] as JsonValue, seq: clock.seq, op: clock.op });
    }
  }
  let at = 8 + headerLength;
  for (const row of header.text) {
    const id = row[0];
    if (typeof id !== 'string') throw new CompactSnapshotError('invalid text row');
    for (let i = 1; i < row.length; i++) {
      const length = row[i] as number;
      if (!Number.isSafeInteger(length) || length < 0 || at + length > bytes.byteLength) {
        throw new CompactSnapshotError('invalid text body length');
      }
      // A copy: the snapshot buffer must not stay pinned by one body.
      state.mergeText(id, bytes.slice(at, at + length), { seq: clock.seq, op: i - row.length });
      at += length;
    }
  }
  if (at !== bytes.byteLength) throw new CompactSnapshotError('trailing bytes');
  return state;
}

export function encodeBatch(batch: ClientBatch): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(batch));
}

/** The parsed JSON of a batch's bytes — NOT yet validated — or `null`. */
export function decodeBatch(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return null;
  }
}
