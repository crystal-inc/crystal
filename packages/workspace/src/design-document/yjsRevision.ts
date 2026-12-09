import * as Y from 'yjs';
import { sha256, type CacheScope } from '@repo/shared';

const digest = (snapshot: Y.Snapshot) => sha256(Y.encodeSnapshot(snapshot));

/** Unread transactions are folded into one change; past this many ranges a rebuild is cheaper. */
const MAX_UNREAD_RANGES = 1 << 16;
/** Ranges are encoded in windows of clocks by start, so an edit re-encodes one window. */
const WINDOW_CLOCKS = 4096;
const windowOf = (clock: number) => Math.floor(clock / WINDOW_CLOCKS);

interface Range {
  clock: number;
  len: number;
}

/** One client's canonical deletion ranges (sorted, touching ones coalesced) and their encoding. */
interface ClientRanges {
  ranges: Range[];
  readonly windows: Map<number, Uint8Array>;
}

interface Identity {
  readonly clients: Map<number, ClientRanges>;
  sv: Map<number, number>;
  hash?: string;
  unread?: {
    ranges: Map<number, Range[]>;
    size: number;
    sv: Map<number, number>;
  };
}

/**
 * The exact Yjs snapshot identity, `sha256(encodeSnapshot(snapshot(doc)))`.
 * Owner: one document. Once read, it retains that snapshot's canonical ranges
 * and windowed encodings, folds unread transactions into one bounded change
 * and re-encodes only windows whose deletions moved. Reads during a
 * transaction use its authoritative state.
 */
export function createYjsRevision(doc: Y.Doc, scope: CacheScope) {
  const current = scope.slot<Identity | null>(null);
  let pending = 0;
  let opening = false;
  let observing = true;
  const beginBatch = () => {
    opening = true;
  };
  const begin = () => {
    opening = false;
    pending++;
  };
  const publish = (tx: Y.Transaction) => {
    pending--;
    if (pending !== 0) {
      // Queued observer writes can already be integrated before their individual
      // clocks are published. Re-establish one authoritative snapshot at rest.
      current.current = null;
      return;
    }
    const identity = current.current;
    if (!identity) return;
    if (!tx.deleteSet.clients.size && !clocksAdvanced(tx)) return;
    delete identity.hash;
    // Capture only this transaction's deletions and clocks. Do not retain the
    // transaction, which also owns changed types and observer metadata.
    const unread = (identity.unread ??= {
      ranges: new Map(),
      size: 0,
      sv: identity.sv,
    });
    unread.sv = tx.afterState;
    for (const [client, ranges] of tx.deleteSet.clients) {
      let target = unread.ranges.get(client);
      if (!target) unread.ranges.set(client, (target = []));
      for (const { clock, len } of ranges) target.push({ clock, len });
      unread.size += ranges.length;
    }
    if (unread.size > MAX_UNREAD_RANGES) current.current = null;
  };
  doc.on('beforeAllTransactions', beginBatch);
  doc.on('beforeTransaction', begin);
  doc.on('beforeObserverCalls', publish);
  return {
    read(): string {
      if (opening || pending || !observing || scope.disposed)
        return digest(Y.snapshot(doc));
      const identity = (current.current ??= fromSnapshot(Y.snapshot(doc)));
      if (identity.unread) {
        advance(doc, identity, identity.unread);
        delete identity.unread;
      }
      return (identity.hash ??= sha256(encode(identity)));
    },
    dispose() {
      if (!observing) return;
      observing = false;
      doc.off('beforeAllTransactions', beginBatch);
      doc.off('beforeTransaction', begin);
      doc.off('beforeObserverCalls', publish);
      current.current = null;
    },
  };
}

function clocksAdvanced(tx: Y.Transaction): boolean {
  for (const [client, end] of tx.afterState)
    if (end !== (tx.beforeState.get(client) ?? 0)) return true;
  return false;
}

function fromSnapshot(snapshot: Y.Snapshot): Identity {
  const clients = new Map<number, ClientRanges>();
  for (const [client, items] of snapshot.ds.clients)
    clients.set(client, {
      ranges: items.map(({ clock, len }) => ({ clock, len })),
      windows: new Map(),
    });
  return { clients, sv: snapshot.sv };
}

function advance(
  doc: Y.Doc,
  identity: Identity,
  unread: NonNullable<Identity['unread']>,
): void {
  const added = unread.ranges;
  for (const [client, end] of unread.sv) {
    const start = identity.sv.get(client) ?? 0;
    if (start === end) continue;
    // A peer can send an already garbage-collected struct. It is born
    // deleted and need not occur in the transaction's delete set.
    const structs = doc.store.clients.get(client)!;
    let ranges = added.get(client);
    for (let i = Y.findIndexSS(structs, start); i < structs.length; i++) {
      const item = structs[i]!;
      if (item.id.clock >= end) break;
      if (!item.deleted) continue;
      if (!ranges) added.set(client, (ranges = []));
      const clock = Math.max(start, item.id.clock);
      ranges.push({
        clock,
        len: Math.min(end, item.id.clock + item.length) - clock,
      });
    }
  }
  for (const [client, ranges] of added) {
    let target = identity.clients.get(client);
    if (!target)
      identity.clients.set(
        client,
        (target = { ranges: [], windows: new Map() }),
      );
    merge(target, ranges);
  }
  identity.sv = unread.sv;
}

/** Fold additions into canonical ranges in place; a few interior ones only move memory. */
function merge(target: ClientRanges, additions: Range[]): void {
  additions.sort((a, b) => a.clock - b.clock);
  const { ranges } = target;
  const last = ranges[ranges.length - 1];
  if (!last || last.clock <= additions[0]!.clock) {
    for (const range of additions) push(target, ranges, range);
  } else if (additions.length * 32 < ranges.length) {
    for (const range of additions) insert(target, range);
  } else {
    const merged: Range[] = [];
    let i = 0;
    let j = 0;
    while (i < ranges.length || j < additions.length)
      push(
        null,
        merged,
        j >= additions.length ||
          (i < ranges.length && ranges[i]!.clock <= additions[j]!.clock)
          ? ranges[i++]!
          : additions[j++]!,
      );
    target.ranges = merged;
    target.windows.clear();
  }
}

function push(
  target: ClientRanges | null,
  ranges: Range[],
  range: Range,
): void {
  const last = ranges[ranges.length - 1];
  if (last && last.clock + last.len >= range.clock) {
    last.len = Math.max(last.len, range.clock + range.len - last.clock);
    target?.windows.delete(windowOf(last.clock));
  } else {
    ranges.push({ clock: range.clock, len: range.len });
    target?.windows.delete(windowOf(range.clock));
  }
}

/** Replace every range touching `range` with their union. */
function insert(target: ClientRanges, range: Range): void {
  const { ranges, windows } = target;
  let clock = range.clock;
  let end = clock + range.len;
  // First range whose end reaches `clock`; ends ascend with clocks.
  let lo = 0;
  let hi = ranges.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const other = ranges[mid]!;
    if (other.clock + other.len < clock) lo = mid + 1;
    else hi = mid;
  }
  let count = 0;
  for (let i = lo; i < ranges.length && ranges[i]!.clock <= end; i++, count++) {
    const other = ranges[i]!;
    clock = Math.min(clock, other.clock);
    end = Math.max(end, other.clock + other.len);
  }
  // Every replaced range starts within [clock, end].
  const first = windowOf(clock);
  const final = windowOf(end);
  if (final - first < windows.size)
    for (let window = first; window <= final; window++) windows.delete(window);
  else
    for (const window of windows.keys())
      if (window >= first && window <= final) windows.delete(window);
  ranges.splice(lo, count, { clock, len: end - clock });
}

/** `Y.encodeSnapshot` (DSEncoderV1), reusing every unchanged window's bytes. */
function encode(identity: Identity): Uint8Array {
  const clients = [...identity.clients].sort((a, b) => b[0] - a[0]);
  const sv = [...identity.sv].sort((a, b) => b[0] - a[0]);
  const parts: Uint8Array[] = [];
  const header = new VarUintWriter(1);
  header.write(clients.length);
  parts.push(header.bytes());
  for (const [client, target] of clients) {
    const head = new VarUintWriter(2);
    head.write(client);
    head.write(target.ranges.length);
    parts.push(head.bytes());
    encodeWindows(target, parts);
  }
  const tail = new VarUintWriter(1 + sv.length * 2);
  tail.write(sv.length);
  for (const [client, clock] of sv) {
    tail.write(client);
    tail.write(clock);
  }
  parts.push(tail.bytes());
  let length = 0;
  for (const part of parts) length += part.length;
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }
  return bytes;
}

function encodeWindows(
  { ranges, windows }: ClientRanges,
  parts: Uint8Array[],
): void {
  let start = 0;
  while (start < ranges.length) {
    const window = windowOf(ranges[start]!.clock);
    const next = (window + 1) * WINDOW_CLOCKS;
    let end = start + 1;
    let hi = ranges.length;
    while (end < hi) {
      const mid = (end + hi) >>> 1;
      if (ranges[mid]!.clock < next) end = mid + 1;
      else hi = mid;
    }
    let bytes = windows.get(window);
    if (!bytes) {
      const writer = new VarUintWriter((end - start) * 2);
      for (let i = start; i < end; i++) {
        writer.write(ranges[i]!.clock);
        writer.write(ranges[i]!.len);
      }
      windows.set(window, (bytes = writer.bytes()));
    }
    parts.push(bytes);
    start = end;
  }
}

/** lib0 `writeVarUint` for non-negative safe integers (at most 8 bytes each). */
class VarUintWriter {
  private readonly buffer: Uint8Array;
  private offset = 0;

  constructor(values: number) {
    this.buffer = new Uint8Array(values * 8);
  }

  write(value: number): void {
    const buffer = this.buffer;
    while (value > 0x7f) {
      buffer[this.offset++] = 0x80 | (value & 0x7f);
      value = value < 0x80000000 ? value >>> 7 : Math.floor(value / 128);
    }
    buffer[this.offset++] = value;
  }

  /** A compact copy: cached windows must not pin the worst-case buffer. */
  bytes(): Uint8Array {
    return this.buffer.slice(0, this.offset);
  }
}
